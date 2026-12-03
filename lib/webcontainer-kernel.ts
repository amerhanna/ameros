"use client";

import { WebContainer, type FileSystemTree, type WebContainerProcess } from "@webcontainer/api";
import { nodeAppService, type InstalledNodeApp } from "./node-app-service";
import {
  filesToFileSystemTree,
  readVfsProjectFiles,
  type FrameworkHint,
} from "./project-ingest";
import { getSnapshot, saveSnapshot } from "./snapshot-store";

export type NodeAppRuntimeStatus =
  | "idle"
  | "booting"
  | "mounting"
  | "restoring"
  | "installing"
  | "snapshotting"
  | "fixing-permissions"
  | "starting"
  | "running"
  | "error"
  | "stopped";

export interface NodeAppLogLine {
  id: number;
  text: string;
  stream: "system" | "stdout" | "stderr";
  timestamp: number;
}

export interface NodeAppRuntimeState {
  instanceId: string;
  projectId: string;
  workspaceRelPath: string;
  status: NodeAppRuntimeStatus;
  phaseLabel: string;
  bootMode: "cold" | "warm" | null;
  port: number | null;
  previewUrl: string | null;
  error: string | null;
  logs: NodeAppLogLine[];
  snapshotBytes: number | null;
}

interface InternalInstance {
  state: NodeAppRuntimeState;
  process: WebContainerProcess | null;
  runGeneration: number;
  stopped: boolean;
  allocatedPort: number | null;
  boundPort: number | null;
}

const MAX_LOG_LINES = 500;
const BASE_PORT = 4100;
const STOP_GRACE_MS = 150;

function splitCommandLine(cmdLine: string): { command: string; args: string[] } {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < cmdLine.length; i++) {
    const ch = cmdLine[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);

  const [command = "npm", ...args] = tokens;
  return { command, args };
}

function buildStartInvocation(
  startCommand: string,
  framework: FrameworkHint,
  port: number,
): { command: string; args: string[] } {
  const { command, args } = splitCommandLine(startCommand);
  const lowerCmd = command.toLowerCase();
  const hasExplicitPort = args.some(
    (a) => a === "--port" || a === "-p" || a.startsWith("--port="),
  );

  if (hasExplicitPort) {
    return { command, args };
  }

  const isNpmOrPnpmRun =
    (lowerCmd === "npm" || lowerCmd === "pnpm") && args[0] === "run";
  const isNpmStart = lowerCmd === "npm" && args[0] === "start";
  const isYarnOrPnpmShortcut = lowerCmd === "yarn" || (lowerCmd === "pnpm" && args[0] !== "run");

  if (framework === "vite" || framework === "astro" || framework === "nuxt") {
    if (isNpmOrPnpmRun || isNpmStart) {
      return { command, args: [...args, "--", "--port", String(port), "--host"] };
    }
    if (isYarnOrPnpmShortcut) {
      return { command, args: [...args, "--port", String(port), "--host"] };
    }
    if (lowerCmd.includes("vite") || lowerCmd.includes("astro") || lowerCmd.includes("nuxt")) {
      return { command, args: [...args, "--port", String(port), "--host"] };
    }
  }

  if (framework === "next") {
    if (isNpmOrPnpmRun || isNpmStart) {
      return { command, args: [...args, "--", "-p", String(port), "-H", "0.0.0.0"] };
    }
    if (isYarnOrPnpmShortcut) {
      return { command, args: [...args, "-p", String(port), "-H", "0.0.0.0"] };
    }
    if (lowerCmd.includes("next")) {
      return { command, args: [...args, "-p", String(port), "-H", "0.0.0.0"] };
    }
  }

  if (framework === "webpack") {
    if (isNpmOrPnpmRun || isNpmStart) {
      return { command, args: [...args, "--", "--port", String(port), "--host", "0.0.0.0"] };
    }
    if (isYarnOrPnpmShortcut) {
      return { command, args: [...args, "--port", String(port), "--host", "0.0.0.0"] };
    }
  }

  return { command, args };
}

class WebContainerKernel {
  private wc: WebContainer | null = null;
  private bootPromise: Promise<WebContainer> | null = null;
  private instances = new Map<string, InternalInstance>();
  private instanceListeners = new Map<string, Set<(state: NodeAppRuntimeState | null) => void>>();
  private globalListeners = new Set<() => void>();
  private pendingStopTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private usedPorts = new Set<number>();
  private startupQueue: Promise<void> = Promise.resolve();
  private serverReadyListenersInstalled = false;
  private activeStartupWaiter: {
    instanceId: string;
    preferredPort: number;
    resolve: (result: { port: number; url: string }) => void;
    reject: (err: Error) => void;
  } | null = null;
  private nextLogId = 1;

  private emitInstance(instanceId: string, notifyGlobal = false) {
    const entry = this.instances.get(instanceId);
    const snapshot = entry ? entry.state : null;
    const listeners = this.instanceListeners.get(instanceId);
    if (listeners) {
      for (const fn of listeners) {
        fn(snapshot);
      }
    }
    if (notifyGlobal) {
      for (const fn of this.globalListeners) {
        fn();
      }
    }
  }

  private appendLog(
    instanceId: string,
    rawText: string,
    stream: NodeAppLogLine["stream"] = "stdout",
  ) {
    const entry = this.instances.get(instanceId);
    if (!entry || !rawText) return;

    const lines = rawText.replace(/\r\n/g, "\n").split("\n");
    const nextLogs = [...entry.state.logs];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i === lines.length - 1 && line === "") continue;
      nextLogs.push({
        id: this.nextLogId++,
        text: line,
        stream,
        timestamp: Date.now(),
      });
    }

    entry.state = {
      ...entry.state,
      logs: nextLogs.length > MAX_LOG_LINES ? nextLogs.slice(nextLogs.length - MAX_LOG_LINES) : nextLogs,
    };
    this.emitInstance(instanceId);
  }

  private updateState(instanceId: string, patch: Partial<NodeAppRuntimeState>) {
    const entry = this.instances.get(instanceId);
    if (!entry) return;
    entry.state = {
      ...entry.state,
      ...patch,
    };
    this.emitInstance(instanceId, true);
  }

  private async ensureBooted(): Promise<WebContainer> {
    if (typeof window === "undefined") {
      throw new Error("WebContainers can only boot in a browser environment.");
    }
    if (!window.crossOriginIsolated) {
      throw new Error(
        "Cross-origin isolation is not enabled (window.crossOriginIsolated === false). Serve AmerOS with COOP/COEP headers over localhost or HTTPS.",
      );
    }

    if (this.wc) return this.wc;
    if (this.bootPromise) return this.bootPromise;

    this.bootPromise = WebContainer.boot({
      coep: "credentialless",
      workdirName: "ameros",
    })
      .then((instance) => {
        this.wc = instance;
        this.installGlobalListeners(instance);
        return instance;
      })
      .catch((err) => {
        this.bootPromise = null;
        throw err;
      });

    return this.bootPromise;
  }

  private installGlobalListeners(wc: WebContainer) {
    if (this.serverReadyListenersInstalled) return;
    this.serverReadyListenersInstalled = true;

    wc.on("server-ready", (port, url) => {
      const waiter = this.activeStartupWaiter;
      if (waiter) {
        const entry = this.instances.get(waiter.instanceId);
        if (entry) {
          this.usedPorts.add(port);
          entry.boundPort = port;
        }
        this.activeStartupWaiter = null;
        waiter.resolve({ port, url });
        return;
      }

      // Handle server restarts/rebinds for already running instances matching this port.
      for (const entry of this.instances.values()) {
        if (entry.boundPort === port || entry.allocatedPort === port) {
          this.updateState(entry.state.instanceId, {
            status: "running",
            phaseLabel: `Running on :${port}`,
            port,
            previewUrl: url,
          });
          break;
        }
      }
    });

    wc.on("port", (port, type) => {
      if (type === "open") {
        this.usedPorts.add(port);
      } else if (type === "close") {
        this.usedPorts.delete(port);
      }
    });

    wc.on("error", ({ message }) => {
      console.error("[WebContainerKernel] Runtime error:", message);
    });
  }

  private allocatePort(): number {
    let candidate = BASE_PORT;
    while (this.usedPorts.has(candidate)) {
      candidate += 1;
    }
    this.usedPorts.add(candidate);
    return candidate;
  }

  private resolveWorkspaceRelPath(projectId: string, instanceId: string): string {
    const baseRel = `apps/${projectId}`;
    const conflict = Array.from(this.instances.values()).some(
      (entry) =>
        entry.state.instanceId !== instanceId &&
        !entry.stopped &&
        entry.state.workspaceRelPath === baseRel,
    );
    if (!conflict) return baseRel;

    const suffix = instanceId.replace(/[^a-zA-Z0-9_-]/g, "").slice(-6) || Date.now().toString(36);
    return `apps/${projectId}--${suffix}`;
  }

  private async runQueuedStartup<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.startupQueue;
    let release!: () => void;
    this.startupQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private async runCommandAndWait(
    wc: WebContainer,
    instanceId: string,
    generation: number,
    command: string,
    args: string[],
    cwd: string,
    env: Record<string, string> = {},
  ): Promise<number> {
    const proc = await wc.spawn(command, args, {
      cwd,
      env: {
        CI: "true",
        npm_config_fund: "false",
        npm_config_audit: "false",
        ...env,
      },
    });

    const entry = this.instances.get(instanceId);
    if (!entry || entry.stopped || entry.runGeneration !== generation) {
      proc.kill();
      throw new Error("Launch cancelled.");
    }
    entry.process = proc;

    const reader = proc.output.getReader();
    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            this.appendLog(instanceId, value, "stdout");
          }
        }
      } catch {
        // Ignore stream cancellation on kill.
      }
    })();

    const exitCode = await proc.exit;
    await pump;
    if (entry.process === proc) {
      entry.process = null;
    }
    return exitCode;
  }

  private async restoreBinaryPermissions(
    wc: WebContainer,
    instanceId: string,
    generation: number,
    workspaceRelPath: string,
  ): Promise<void> {
    await this.runCommandAndWait(
      wc,
      instanceId,
      generation,
      "chmod",
      ["-R", "+x", "node_modules/.bin"],
      workspaceRelPath,
    ).catch(() => 0);

    // Also resolve symlink targets inside node_modules/.bin so tools like vite/next never hit EACCES.
    const fixSymlinksScript = [
      "const fs=require('fs'),path=require('path');",
      "const bin=path.join(process.cwd(),'node_modules','.bin');",
      "if(fs.existsSync(bin)){",
      "for(const name of fs.readdirSync(bin)){",
      "try{const p=path.join(bin,name);fs.chmodSync(p,0o755);const real=fs.realpathSync(p);if(real!==p)fs.chmodSync(real,0o755);}catch{}",
      "}}",
    ].join("");

    await this.runCommandAndWait(
      wc,
      instanceId,
      generation,
      "node",
      ["-e", fixSymlinksScript],
      workspaceRelPath,
    ).catch(() => 0);
  }

  private ensureStillActive(instanceId: string, generation: number): InternalInstance {
    const entry = this.instances.get(instanceId);
    if (!entry || entry.stopped || entry.runGeneration !== generation) {
      throw new Error("App window closed.");
    }
    return entry;
  }

  async startApp(
    instanceId: string,
    projectId: string,
    options: { forceColdBoot?: boolean } = {},
  ): Promise<void> {
    this.cancelScheduledStop(instanceId);

    const existing = this.instances.get(instanceId);
    if (
      existing &&
      !options.forceColdBoot &&
      existing.state.projectId === projectId &&
      !existing.stopped &&
      existing.state.status !== "error" &&
      existing.state.status !== "stopped"
    ) {
      return;
    }

    if (existing?.process) {
      try {
        existing.process.kill();
      } catch {}
    }

    const generation = (existing?.runGeneration ?? 0) + 1;
    const workspaceRelPath = this.resolveWorkspaceRelPath(projectId, instanceId);

    if (existing?.allocatedPort) {
      this.usedPorts.delete(existing.allocatedPort);
    }
    if (existing?.boundPort) {
      this.usedPorts.delete(existing.boundPort);
    }

    const initialState: NodeAppRuntimeState = {
      instanceId,
      projectId,
      workspaceRelPath,
      status: "booting",
      phaseLabel: "Booting WebContainer kernel...",
      bootMode: null,
      port: null,
      previewUrl: null,
      error: null,
      logs: [],
      snapshotBytes: null,
    };

    const instanceRecord: InternalInstance = {
      state: initialState,
      process: null,
      runGeneration: generation,
      stopped: false,
      allocatedPort: null,
      boundPort: null,
    };
    this.instances.set(instanceId, instanceRecord);
    this.emitInstance(instanceId, true);

    try {
      this.appendLog(instanceId, "[AmerOS] Checking Cross-Origin Isolation & WebContainer kernel...", "system");
      const wc = await this.ensureBooted();
      this.ensureStillActive(instanceId, generation);

      const syncedApp: InstalledNodeApp | null = await nodeAppService.syncFromVfs(projectId);
      if (!syncedApp) {
        throw new Error(`Installed Node application "${projectId}" was not found.`);
      }
      this.ensureStillActive(instanceId, generation);

      const vfsFiles = await readVfsProjectFiles(syncedApp.srcPath);
      if (vfsFiles.length === 0) {
        throw new Error(`No source files found in ${syncedApp.srcPath}.`);
      }
      const sourceTree: FileSystemTree = filesToFileSystemTree(vfsFiles);

      // Prepare isolated workspace directory inside WebContainer workdir.
      await wc.fs.rm(workspaceRelPath, { recursive: true, force: true }).catch(() => undefined);
      await wc.fs.mkdir(workspaceRelPath, { recursive: true });
      this.ensureStillActive(instanceId, generation);

      let snapshotRecord = options.forceColdBoot
        ? null
        : await getSnapshot(projectId, syncedApp.depsHash).catch(() => null);
      this.ensureStillActive(instanceId, generation);

      if (snapshotRecord) {
        // WARM BOOT PATH
        this.updateState(instanceId, {
          status: "restoring",
          phaseLabel: "Restoring IndexedDB snapshot...",
          bootMode: "warm",
          snapshotBytes: snapshotRecord.byteLength,
        });
        this.appendLog(
          instanceId,
          `[AmerOS] Snapshot hit (${(snapshotRecord.byteLength / (1024 * 1024)).toFixed(2)} MB) for deps hash ${syncedApp.depsHash.slice(0, 12)}.`,
          "system",
        );

        await wc.mount(snapshotRecord.binary.slice(), { mountPoint: workspaceRelPath });
        this.ensureStillActive(instanceId, generation);

        this.updateState(instanceId, {
          status: "fixing-permissions",
          phaseLabel: "Restoring executable permissions...",
        });
        this.appendLog(instanceId, "[AmerOS] Restoring +x permissions on node_modules/.bin...", "system");
        await this.restoreBinaryPermissions(wc, instanceId, generation, workspaceRelPath);
        this.ensureStillActive(instanceId, generation);

        this.updateState(instanceId, {
          status: "mounting",
          phaseLabel: "Syncing project source files...",
        });
        await wc.mount(sourceTree, { mountPoint: workspaceRelPath });
        this.ensureStillActive(instanceId, generation);
      } else {
        // COLD BOOT PATH
        this.updateState(instanceId, {
          status: "mounting",
          phaseLabel: "Mounting project files...",
          bootMode: "cold",
        });
        this.appendLog(
          instanceId,
          `[AmerOS] Cold boot: mounting ${vfsFiles.length} file(s) into /${workspaceRelPath}...`,
          "system",
        );
        await wc.mount(sourceTree, { mountPoint: workspaceRelPath });
        this.ensureStillActive(instanceId, generation);

        this.updateState(instanceId, {
          status: "installing",
          phaseLabel: `Running ${syncedApp.installCommand}...`,
        });
        this.appendLog(instanceId, `$ ${syncedApp.installCommand}`, "system");

        const { command: installBin, args: installArgs } = splitCommandLine(syncedApp.installCommand);
        const installExitCode = await this.runCommandAndWait(
          wc,
          instanceId,
          generation,
          installBin,
          installArgs,
          workspaceRelPath,
        );
        this.ensureStillActive(instanceId, generation);

        if (installExitCode !== 0) {
          throw new Error(`Dependency installation exited with code ${installExitCode}.`);
        }

        this.updateState(instanceId, {
          status: "snapshotting",
          phaseLabel: "Saving snapshot to IndexedDB...",
        });
        this.appendLog(instanceId, "[AmerOS] Exporting installed workspace snapshot to IndexedDB...", "system");
        const binarySnapshot = await wc.export(workspaceRelPath, { format: "binary" });
        this.ensureStillActive(instanceId, generation);

        const savedMeta = await saveSnapshot({
          projectId,
          depsHash: syncedApp.depsHash,
          packageManager: syncedApp.packageManager,
          binary: binarySnapshot,
        });
        this.updateState(instanceId, {
          snapshotBytes: savedMeta.byteLength,
        });
        this.appendLog(
          instanceId,
          `[AmerOS] Cached ${(savedMeta.byteLength / (1024 * 1024)).toFixed(2)} MB snapshot in IndexedDB.`,
          "system",
        );
      }

      // START DEV / APP SERVER
      const preferredPort = this.allocatePort();
      instanceRecord.allocatedPort = preferredPort;

      this.updateState(instanceId, {
        status: "starting",
        phaseLabel: `Starting server (port ${preferredPort})...`,
        port: preferredPort,
      });

      const { command: startBin, args: startArgs } = buildStartInvocation(
        syncedApp.startCommand,
        syncedApp.framework,
        preferredPort,
      );
      this.appendLog(instanceId, `$ PORT=${preferredPort} ${startBin} ${startArgs.join(" ")}`, "system");

      const ready = await this.runQueuedStartup(async () => {
        this.ensureStillActive(instanceId, generation);

        const proc = await wc.spawn(startBin, startArgs, {
          cwd: workspaceRelPath,
          env: {
            PORT: String(preferredPort),
            BROWSER: "none",
            HOST: "0.0.0.0",
          },
        });

        const entry = this.ensureStillActive(instanceId, generation);
        entry.process = proc;

        // Stream runtime server logs continuously for the life of the process.
        const reader = proc.output.getReader();
        (async () => {
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                this.appendLog(instanceId, value, "stdout");
              }
            }
          } catch {
            // Ignore stream cancellation when killed.
          }
        })();

        return await new Promise<{ port: number; url: string }>((resolve, reject) => {
          const timeoutId = setTimeout(() => {
            if (this.activeStartupWaiter?.instanceId === instanceId) {
              this.activeStartupWaiter = null;
            }
            reject(new Error("Timed out waiting for dev server to emit server-ready."));
          }, 60_000);

          this.activeStartupWaiter = {
            instanceId,
            preferredPort,
            resolve: (res) => {
              clearTimeout(timeoutId);
              resolve(res);
            },
            reject: (err) => {
              clearTimeout(timeoutId);
              reject(err);
            },
          };

          proc.exit.then((code) => {
            if (this.activeStartupWaiter?.instanceId === instanceId) {
              clearTimeout(timeoutId);
              this.activeStartupWaiter = null;
              reject(new Error(`Server process exited early with code ${code}.`));
            } else if (!entry.stopped && entry.runGeneration === generation) {
              this.appendLog(instanceId, `[AmerOS] Server process exited with code ${code}.`, "system");
              if (entry.state.status === "running") {
                this.updateState(instanceId, {
                  status: "error",
                  phaseLabel: "Server exited",
                  error: `Process exited unexpectedly (code ${code}).`,
                });
              }
            }
          });
        });
      });

      this.ensureStillActive(instanceId, generation);

      if (ready.port !== preferredPort) {
        this.usedPorts.delete(preferredPort);
        instanceRecord.allocatedPort = ready.port;
      }

      this.appendLog(instanceId, `[AmerOS] Server ready at ${ready.url} (port ${ready.port})`, "system");
      this.updateState(instanceId, {
        status: "running",
        phaseLabel: `Running on :${ready.port}`,
        port: ready.port,
        previewUrl: ready.url,
        error: null,
      });
    } catch (err) {
      const entry = this.instances.get(instanceId);
      if (entry && !entry.stopped && entry.runGeneration === generation) {
        const message = err instanceof Error ? err.message : String(err);
        this.appendLog(instanceId, `[AmerOS Error] ${message}`, "stderr");
        this.updateState(instanceId, {
          status: "error",
          phaseLabel: "Launch failed",
          error: message,
        });
      }
    }
  }

  async restartApp(
    instanceId: string,
    projectId: string,
    options: { forceColdBoot?: boolean } = {},
  ): Promise<void> {
    await this.stopInstance(instanceId, { preserveLogs: false });
    if (options.forceColdBoot) {
      await nodeAppService.clearAppSnapshot(projectId);
    }
    await this.startApp(instanceId, projectId, options);
  }

  scheduleStopInstance(instanceId: string) {
    this.cancelScheduledStop(instanceId);
    const timer = setTimeout(() => {
      this.pendingStopTimers.delete(instanceId);
      this.stopInstance(instanceId);
    }, STOP_GRACE_MS);
    this.pendingStopTimers.set(instanceId, timer);
  }

  cancelScheduledStop(instanceId: string) {
    const timer = this.pendingStopTimers.get(instanceId);
    if (timer) {
      clearTimeout(timer);
      this.pendingStopTimers.delete(instanceId);
    }
  }

  async stopInstance(instanceId: string, options: { preserveLogs?: boolean } = {}): Promise<void> {
    this.cancelScheduledStop(instanceId);
    const entry = this.instances.get(instanceId);
    if (!entry) return;

    entry.stopped = true;
    entry.runGeneration += 1;

    if (this.activeStartupWaiter?.instanceId === instanceId) {
      const waiter = this.activeStartupWaiter;
      this.activeStartupWaiter = null;
      waiter.reject(new Error("App stopped before server became ready."));
    }

    if (entry.process) {
      try {
        entry.process.kill();
      } catch {}
      entry.process = null;
    }

    if (entry.allocatedPort !== null) {
      this.usedPorts.delete(entry.allocatedPort);
      entry.allocatedPort = null;
    }
    if (entry.boundPort !== null) {
      this.usedPorts.delete(entry.boundPort);
      entry.boundPort = null;
    }

    if (options.preserveLogs) {
      this.updateState(instanceId, {
        status: "stopped",
        phaseLabel: "Stopped",
        previewUrl: null,
        port: null,
      });
    } else {
      this.instances.delete(instanceId);
      this.emitInstance(instanceId, true);
    }
  }

  async stopProjectInstances(projectId: string): Promise<void> {
    const matchingIds = Array.from(this.instances.values())
      .filter((entry) => entry.state.projectId === projectId)
      .map((entry) => entry.state.instanceId);

    for (const id of matchingIds) {
      await this.stopInstance(id);
    }
  }

  getInstanceState(instanceId: string): NodeAppRuntimeState | null {
    const entry = this.instances.get(instanceId);
    return entry ? entry.state : null;
  }

  getInstancesByProject(projectId: string): NodeAppRuntimeState[] {
    return Array.from(this.instances.values())
      .filter((entry) => entry.state.projectId === projectId && !entry.stopped)
      .map((entry) => ({ ...entry.state, logs: [...entry.state.logs] }));
  }

  subscribeInstance(
    instanceId: string,
    listener: (state: NodeAppRuntimeState | null) => void,
  ): () => void {
    let set = this.instanceListeners.get(instanceId);
    if (!set) {
      set = new Set();
      this.instanceListeners.set(instanceId, set);
    }
    set.add(listener);
    return () => {
      const current = this.instanceListeners.get(instanceId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.instanceListeners.delete(instanceId);
      }
    };
  }

  subscribeGlobal(listener: () => void): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }
}

const globalForKernel = globalThis as unknown as {
  __amerosWebContainerKernel?: WebContainerKernel;
};

export const webContainerKernel: WebContainerKernel =
  globalForKernel.__amerosWebContainerKernel ??
  (globalForKernel.__amerosWebContainerKernel = new WebContainerKernel());
