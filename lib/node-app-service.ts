"use client";

import type { InstalledApp } from "@/types/window";
import { appService } from "./app-service";
import { registry } from "./registry";
import { vfs } from "./vfs";
import {
  analyzeProjectFiles,
  extractDirectoryFiles,
  extractZipProject,
  readVfsProjectFiles,
  slugifyAppId,
  writeProjectFilesToVfs,
  type FrameworkHint,
  type IngestedFile,
  type IngestedProjectDraft,
  type PackageManagerName,
} from "./project-ingest";
import {
  deleteProjectSnapshots,
  getSnapshotMetaByProject,
  listAllSnapshotMetadata,
  type SnapshotMetadata,
} from "./snapshot-store";
import { setWindowsState } from "./window-store";

export const NODE_APPS_VFS_ROOT = "/System/NodeApps";
export const NODE_APPS_SUBMENU = "InstalledNodeApps";

export interface InstalledNodeApp {
  id: string;
  label: string;
  icon: string;
  vfsRoot: string;
  srcPath: string;
  sourceKind: "zip" | "directory" | "vfs" | "git";
  sourceRef?: string;
  packageManager: PackageManagerName;
  installCommand: string;
  startCommand: string;
  framework: FrameworkHint;
  depsHash: string;
  fileCount: number;
  totalBytes: number;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  installDate: string;
  snapshot?: SnapshotMetadata | null;
}

export interface InstallNodeAppOptions {
  appId?: string;
  label?: string;
  icon?: string;
  packageManager?: PackageManagerName;
  installCommand?: string;
  startCommand?: string;
  sourceRef?: string;
  overwrite?: boolean;
}

export function getNodeAppPaths(projectId: string): { root: string; srcPath: string } {
  const safeId = slugifyAppId(projectId);
  const root = `${NODE_APPS_VFS_ROOT}/${safeId}`;
  return {
    root,
    srcPath: `${root}/src`,
  };
}

class NodeAppService {
  private readonly INSTALLED_APPS_KEY = "HKEY_LOCAL_MACHINE/SOFTWARE/AmerOS/InstalledApps";
  private readonly START_MENU_NODE_PATH = `HKEY_LOCAL_MACHINE/SOFTWARE/AmerOS/StartMenu/${NODE_APPS_SUBMENU}`;

  async ensureRootDir(): Promise<void> {
    if (!(await vfs.exists(NODE_APPS_VFS_ROOT))) {
      await vfs.mkdir(NODE_APPS_VFS_ROOT);
    }
  }

  async inspectZip(zipBlob: Blob, fallbackName?: string): Promise<IngestedProjectDraft> {
    return extractZipProject(zipBlob, fallbackName);
  }

  async inspectDirectory(files: FileList | File[], fallbackName?: string): Promise<IngestedProjectDraft> {
    return extractDirectoryFiles(files, fallbackName);
  }

  async inspectFiles(
    files: IngestedFile[],
    sourceKind: "zip" | "directory" | "vfs" | "git",
    fallbackName?: string,
  ): Promise<IngestedProjectDraft> {
    return analyzeProjectFiles(files, { sourceKind, fallbackName });
  }

  private async resolveUniqueId(baseId: string, overwrite = false): Promise<string> {
    const candidate = slugifyAppId(baseId);
    if (overwrite) return candidate;

    const existing = await this.listInstalledNodeApps();
    const existingIds = new Set(existing.map((a) => a.id.toLowerCase()));
    if (!existingIds.has(candidate.toLowerCase())) {
      return candidate;
    }

    let suffix = 2;
    while (existingIds.has(`${candidate}-${suffix}`.toLowerCase())) {
      suffix += 1;
    }
    return `${candidate}-${suffix}`;
  }

  /**
   * Installs or updates a Node.js/React application from an analyzed draft (upload or future git clone).
   * Persists source files to /System/NodeApps/<appId>/src and registers the app in Registry + Start Menu.
   */
  async installFromDraft(
    draft: IngestedProjectDraft,
    options: InstallNodeAppOptions = {},
  ): Promise<InstalledNodeApp> {
    await this.ensureRootDir();

    const projectId = await this.resolveUniqueId(
      options.appId?.trim() || draft.suggestedId,
      options.overwrite ?? false,
    );
    const label = options.label?.trim() || draft.name;
    const icon = options.icon?.trim() || draft.icon || "📦";
    const packageManager = options.packageManager || draft.packageManager;
    const installCommand = options.installCommand?.trim() || draft.installCommand;
    const startCommand = options.startCommand?.trim() || draft.startCommand;

    const { root, srcPath } = getNodeAppPaths(projectId);
    if (!(await vfs.exists(root))) {
      await vfs.mkdir(root);
    }

    await writeProjectFilesToVfs(srcPath, draft.files);

    const launchArgs: Record<string, unknown> = {
      projectId,
      title: label,
      icon,
      vfsRoot: root,
      srcPath,
      sourceKind: draft.sourceKind,
      sourceRef: options.sourceRef || "",
      packageManager,
      installCommand,
      startCommand,
      framework: draft.framework,
      depsHash: draft.depsHash,
      fileCount: draft.fileCount,
      totalBytes: draft.totalBytes,
      width: draft.width,
      height: draft.height,
      minWidth: draft.minWidth,
      minHeight: draft.minHeight,
    };

    const appRecord: Omit<InstalledApp, "installDate"> = {
      id: projectId,
      label,
      type: "node-app",
      iconUrl: icon,
      launchArgs,
    };

    await appService.installApp(appRecord);
    await appService.addToStartMenu(
      projectId,
      {
        label,
        component: "NodeAppRunner",
        launchArgs,
        icon,
      },
      NODE_APPS_SUBMENU,
    );

    const snapshot = await getSnapshotMetaByProject(projectId).catch(() => null);
    return {
      id: projectId,
      label,
      icon,
      vfsRoot: root,
      srcPath,
      sourceKind: draft.sourceKind,
      sourceRef: options.sourceRef,
      packageManager,
      installCommand,
      startCommand,
      framework: draft.framework,
      depsHash: draft.depsHash,
      fileCount: draft.fileCount,
      totalBytes: draft.totalBytes,
      width: draft.width,
      height: draft.height,
      minWidth: draft.minWidth,
      minHeight: draft.minHeight,
      installDate: new Date().toISOString(),
      snapshot,
    };
  }

  /**
   * Re-reads the project source tree from /System/NodeApps/<projectId>/src and refreshes its dependency hash
   * in case the user edited package.json inside AmerOS CodeEditor.
   */
  async syncFromVfs(projectId: string): Promise<InstalledNodeApp | null> {
    const existing = await this.getInstalledNodeApp(projectId);
    if (!existing) return null;

    const files = await readVfsProjectFiles(existing.srcPath);
    if (files.length === 0) return existing;

    const draft = await analyzeProjectFiles(files, {
      sourceKind: existing.sourceKind,
      fallbackName: existing.label,
    });

    const nextLaunchArgs = {
      ...existing,
      depsHash: draft.depsHash,
      fileCount: draft.fileCount,
      totalBytes: draft.totalBytes,
      framework: draft.framework,
    };

    const appKey = `${this.INSTALLED_APPS_KEY}/${projectId}`;
    const storedLaunchArgs = await registry.get<Record<string, unknown>>(`${appKey}/launchArgs`, {});
    const mergedLaunchArgs = {
      ...storedLaunchArgs,
      depsHash: draft.depsHash,
      fileCount: draft.fileCount,
      totalBytes: draft.totalBytes,
      framework: draft.framework,
    };
    await registry.set(`${appKey}/launchArgs`, mergedLaunchArgs);

    const startMenuItemKey = `${this.START_MENU_NODE_PATH}/${projectId}`;
    if (await registry.hasKey(startMenuItemKey)) {
      await registry.set(`${startMenuItemKey}/launchArgs`, mergedLaunchArgs);
    }

    return {
      ...existing,
      depsHash: nextLaunchArgs.depsHash,
      fileCount: nextLaunchArgs.fileCount,
      totalBytes: nextLaunchArgs.totalBytes,
      framework: nextLaunchArgs.framework,
    };
  }

  async listInstalledNodeApps(): Promise<InstalledNodeApp[]> {
    const [allApps, snapshotMetaList] = await Promise.all([
      appService.listInstalledApps(),
      listAllSnapshotMetadata().catch(() => [] as SnapshotMetadata[]),
    ]);

    const snapshotByProject = new Map(snapshotMetaList.map((m) => [m.projectId, m]));
    return allApps
      .filter((app) => app.type === "node-app")
      .map((app) => this.toInstalledNodeApp(app, snapshotByProject.get(app.id) ?? null));
  }

  async getInstalledNodeApp(projectId: string): Promise<InstalledNodeApp | null> {
    const allApps = await appService.listInstalledApps();
    const match = allApps.find((app) => app.type === "node-app" && app.id === projectId);
    if (!match) return null;
    const snapshot = await getSnapshotMetaByProject(projectId).catch(() => null);
    return this.toInstalledNodeApp(match, snapshot);
  }

  async renameNodeApp(projectId: string, newLabel: string): Promise<void> {
    const trimmed = newLabel.trim();
    if (!trimmed) return;

    const appPath = `${this.INSTALLED_APPS_KEY}/${projectId}`;
    await registry.set(`${appPath}/label`, trimmed);

    const launchArgs = await registry.get<Record<string, unknown> | null>(`${appPath}/launchArgs`, null);
    if (launchArgs) {
      launchArgs.title = trimmed;
      await registry.set(`${appPath}/launchArgs`, launchArgs);
    }

    const startMenuPath = `${this.START_MENU_NODE_PATH}/${projectId}`;
    if (await registry.hasKey(startMenuPath)) {
      await registry.set(`${startMenuPath}/label`, trimmed);
      if (launchArgs) {
        await registry.set(`${startMenuPath}/launchArgs`, launchArgs);
      }
    }
  }

  async updateStartCommand(projectId: string, startCommand: string): Promise<void> {
    const trimmed = startCommand.trim();
    if (!trimmed) return;

    const appPath = `${this.INSTALLED_APPS_KEY}/${projectId}`;
    const launchArgs = await registry.get<Record<string, unknown> | null>(`${appPath}/launchArgs`, null);
    if (launchArgs) {
      launchArgs.startCommand = trimmed;
      await registry.set(`${appPath}/launchArgs`, launchArgs);
    }

    const startMenuPath = `${this.START_MENU_NODE_PATH}/${projectId}`;
    if (await registry.hasKey(startMenuPath) && launchArgs) {
      await registry.set(`${startMenuPath}/launchArgs`, launchArgs);
    }
  }

  async clearAppSnapshot(projectId: string): Promise<void> {
    await deleteProjectSnapshots(projectId);
  }

  async uninstallNodeApp(projectId: string): Promise<void> {
    // Close any open NodeAppRunner windows for this project before wiping files.
    setWindowsState((prev) =>
      prev.filter((w) => !(w.component === "NodeAppRunner" && w.launchArgs?.projectId === projectId)),
    );

    await appService.uninstallApp(projectId, NODE_APPS_SUBMENU);
    await deleteProjectSnapshots(projectId);

    const { root } = getNodeAppPaths(projectId);
    if (await vfs.exists(root)) {
      await vfs.delete(root);
    }
  }

  private toInstalledNodeApp(app: InstalledApp, snapshot: SnapshotMetadata | null): InstalledNodeApp {
    const args = app.launchArgs || {};
    const { root, srcPath } = getNodeAppPaths(app.id);
    return {
      id: app.id,
      label: app.label || (args.title as string) || app.id,
      icon: app.iconUrl || (args.icon as string) || "📦",
      vfsRoot: (args.vfsRoot as string) || root,
      srcPath: (args.srcPath as string) || srcPath,
      sourceKind: (args.sourceKind as InstalledNodeApp["sourceKind"]) || "zip",
      sourceRef: (args.sourceRef as string) || undefined,
      packageManager: (args.packageManager as PackageManagerName) || "npm",
      installCommand: (args.installCommand as string) || "npm install",
      startCommand: (args.startCommand as string) || "npm run dev",
      framework: (args.framework as FrameworkHint) || "unknown",
      depsHash: (args.depsHash as string) || "",
      fileCount: typeof args.fileCount === "number" ? args.fileCount : 0,
      totalBytes: typeof args.totalBytes === "number" ? args.totalBytes : 0,
      width: typeof args.width === "number" ? args.width : undefined,
      height: typeof args.height === "number" ? args.height : undefined,
      minWidth: typeof args.minWidth === "number" ? args.minWidth : undefined,
      minHeight: typeof args.minHeight === "number" ? args.minHeight : undefined,
      installDate: app.installDate,
      snapshot,
    };
  }
}

export const nodeAppService = new NodeAppService();
