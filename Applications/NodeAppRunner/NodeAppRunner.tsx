"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  RotateCw,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWindowActions } from "@/hooks/useWindowActions";
import { useSystemActions } from "@/hooks/useSystemActions";
import { useNodeAppRuntime } from "@/hooks/useNodeApps";
import { toast } from "sonner";

export interface NodeAppRunnerProps {
  projectId?: string;
  title?: string;
  icon?: string;
  srcPath?: string;
  startCommand?: string;
  framework?: string;
  width?: number;
  height?: number;
}

function stripAnsi(input: string): string {
  return input.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "0 KB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function NodeAppRunner({
  projectId,
  title,
  srcPath,
  startCommand,
  framework,
  width,
  height,
}: NodeAppRunnerProps) {
  const { id: windowId, setTitle, setMenuBar, resize, close } = useWindowActions();
  const { launchApp } = useSystemActions();
  const {
    runtime,
    start,
    restart,
    scheduleCleanup,
    cancelScheduledCleanup,
    isCrossOriginIsolated,
  } = useNodeAppRuntime(windowId);

  const [showTerminal, setShowTerminal] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const logEndRef = useRef<HTMLDivElement>(null);
  const sizedOnceRef = useRef(false);

  const actionsRef = useRef({ setTitle, setMenuBar, resize, close });
  useEffect(() => {
    actionsRef.current = { setTitle, setMenuBar, resize, close };
  });

  const displayTitle = title || projectId || "Node.js App";

  useEffect(() => {
    actionsRef.current.setTitle(displayTitle);
  }, [displayTitle]);

  useEffect(() => {
    if (!sizedOnceRef.current && width && height) {
      sizedOnceRef.current = true;
      actionsRef.current.resize(undefined, width, height);
    }
  }, [width, height]);

  useEffect(() => {
    if (!projectId) return;
    cancelScheduledCleanup();
    start(projectId);

    return () => {
      scheduleCleanup();
    };
  }, [projectId, start, cancelScheduledCleanup, scheduleCleanup]);

  useEffect(() => {
    if (logEndRef.current) {
      logEndRef.current.scrollIntoView({ behavior: "auto" });
    }
  }, [runtime?.logs.length, showTerminal]);

  const handleReloadPreview = () => {
    setReloadNonce((n) => n + 1);
    toast.info("Reloaded app preview");
  };

  const handleRestartServer = () => {
    if (!projectId) return;
    restart(projectId);
  };

  const handleReinstallCold = () => {
    if (!projectId) return;
    restart(projectId, { forceColdBoot: true });
    toast.info("Cleared snapshot cache — running clean reinstall");
  };

  const handleOpenSourceFolder = () => {
    const targetPath = srcPath || (projectId ? `/System/NodeApps/${projectId}/src` : "/System/NodeApps");
    launchApp("FileExplorer", {
      title: `${displayTitle} - Source Files`,
      launchArgs: { initialPath: targetPath },
    });
  };

  const actionsLatestRef = useRef({
    handleReloadPreview,
    handleRestartServer,
    handleReinstallCold,
    handleOpenSourceFolder,
  });
  useEffect(() => {
    actionsLatestRef.current = {
      handleReloadPreview,
      handleRestartServer,
      handleReinstallCold,
      handleOpenSourceFolder,
    };
  });

  useEffect(() => {
    actionsRef.current.setMenuBar([
      {
        type: "submenu",
        label: "App",
        items: [
          {
            type: "item",
            label: "Reload Preview",
            action: () => actionsLatestRef.current.handleReloadPreview(),
          },
          {
            type: "item",
            label: "Restart Server",
            action: () => actionsLatestRef.current.handleRestartServer(),
          },
          {
            type: "item",
            label: "Clear Snapshot & Reinstall",
            action: () => actionsLatestRef.current.handleReinstallCold(),
          },
          { type: "separator" },
          {
            type: "item",
            label: "Browse Source Files",
            action: () => actionsLatestRef.current.handleOpenSourceFolder(),
          },
          {
            type: "item",
            label: "Toggle Terminal Drawer",
            action: () => setShowTerminal((v) => !v),
          },
          { type: "separator" },
          { type: "item", label: "Exit", action: () => actionsRef.current.close() },
        ],
      },
    ]);
  }, []);

  const cleanedLogs = useMemo(() => {
    return (runtime?.logs ?? []).map((entry) => ({
      ...entry,
      cleanText: stripAnsi(entry.text),
    }));
  }, [runtime?.logs]);

  if (!projectId) {
    return (
      <div className="w-full h-full bg-slate-950 text-slate-200 flex flex-col items-center justify-center p-6 text-center gap-3">
        <AlertTriangle className="w-10 h-10 text-amber-400" />
        <p className="text-sm font-medium">No Node.js project ID was provided to launch.</p>
      </div>
    );
  }

  const status = runtime?.status ?? "booting";
  const previewUrl = runtime?.previewUrl ?? null;
  const isRunning = status === "running" && previewUrl !== null;
  const isError = status === "error";

  const statusBadgeClass =
    status === "running"
      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
      : status === "error"
        ? "bg-red-500/15 text-red-300 border-red-500/30"
        : "bg-sky-500/15 text-sky-300 border-sky-500/30";

  return (
    <div className="flex flex-col w-full h-full bg-[#09090b] text-slate-100 overflow-hidden font-sans select-none">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#18181b] border-b border-[#27272a] text-xs shrink-0 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-medium shrink-0 ${statusBadgeClass}`}>
            {status === "running" ? (
              <CheckCircle2 className="w-3 h-3" />
            ) : status === "error" ? (
              <AlertTriangle className="w-3 h-3" />
            ) : (
              <Loader2 className="w-3 h-3 animate-spin" />
            )}
            <span>{runtime?.phaseLabel || "Booting WebContainer..."}</span>
          </span>

          {runtime?.bootMode && (
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border shrink-0 ${
                runtime.bootMode === "warm"
                  ? "bg-amber-500/10 text-amber-300 border-amber-500/30"
                  : "bg-indigo-500/10 text-indigo-300 border-indigo-500/30"
              }`}
              title={
                runtime.bootMode === "warm"
                  ? "Restored node_modules from IndexedDB snapshot"
                  : "Fresh dependency install in WebContainer"
              }
            >
              {runtime.bootMode === "warm" ? <Zap className="w-3 h-3" /> : <HardDrive className="w-3 h-3" />}
              {runtime.bootMode === "warm"
                ? `Warm Boot${runtime.snapshotBytes ? ` (${formatBytes(runtime.snapshotBytes)})` : ""}`
                : "Cold Boot"}
            </span>
          )}

          {runtime?.port && (
            <span className="font-mono text-[11px] text-slate-400 truncate">
              localhost:{runtime.port}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isRunning && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleReloadPreview}
              className="h-7 px-2 text-xs text-slate-200 hover:text-white hover:bg-[#27272a]"
              title="Reload Preview"
            >
              <RotateCw className="w-3.5 h-3.5 mr-1 text-sky-400" />
              Reload
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={handleRestartServer}
            className="h-7 px-2 text-xs text-slate-200 hover:text-white hover:bg-[#27272a]"
            title="Restart Server"
          >
            <RefreshCw className="w-3.5 h-3.5 mr-1 text-emerald-400" />
            Restart
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleReinstallCold}
            className="h-7 px-2 text-xs text-slate-200 hover:text-white hover:bg-[#27272a]"
            title="Clear IndexedDB snapshot and reinstall dependencies"
          >
            <Trash2 className="w-3.5 h-3.5 mr-1 text-amber-400" />
            Reinstall
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleOpenSourceFolder}
            className="h-7 px-2 text-xs text-slate-200 hover:text-white hover:bg-[#27272a]"
            title="Open source files in File Explorer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-slate-300" />
          </Button>
          <Button
            variant={showTerminal ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setShowTerminal((v) => !v)}
            className="h-7 px-2 text-xs text-slate-200 hover:text-white hover:bg-[#27272a]"
            title="Toggle terminal output"
          >
            <Terminal className="w-3.5 h-3.5 mr-1" />
            Logs
          </Button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 min-h-0 flex flex-col relative">
        {isRunning && previewUrl ? (
          <div className="flex-1 min-h-0 relative bg-white">
            <iframe
              key={`${previewUrl}:${reloadNonce}`}
              src={previewUrl}
              allow="cross-origin-isolated"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
              className="w-full h-full border-0 bg-white"
              title={displayTitle}
            />
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col p-4 gap-3 bg-[#09090b] overflow-hidden">
            {/* Boot Summary Header */}
            <div className="flex items-center justify-between gap-3 rounded-lg border border-[#27272a] bg-[#18181b] px-4 py-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-white truncate">{displayTitle}</span>
                  {framework && framework !== "unknown" && (
                    <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                      {framework}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-400 font-mono truncate mt-0.5">
                  {startCommand || "npm run dev"}
                </p>
              </div>

              {isError && (
                <div className="flex items-center gap-2 shrink-0">
                  <Button size="sm" onClick={handleRestartServer} className="h-7 text-xs bg-sky-600 hover:bg-sky-700">
                    <Play className="w-3 h-3 mr-1" />
                    Retry
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleReinstallCold}
                    className="h-7 text-xs border-slate-700 bg-transparent text-slate-200 hover:bg-slate-800"
                  >
                    Clean Reinstall
                  </Button>
                </div>
              )}
            </div>

            {!isCrossOriginIsolated && (
              <div className="rounded-md border border-red-500/40 bg-red-950/50 px-3 py-2 text-xs text-red-200 shrink-0">
                Cross-origin isolation is inactive (`window.crossOriginIsolated === false`). Ensure AmerOS is served with COOP/COEP headers over HTTPS or localhost in a supported browser.
              </div>
            )}

            {isError && runtime?.error && (
              <div className="rounded-md border border-red-500/40 bg-red-950/40 px-3 py-2 text-xs text-red-200 shrink-0">
                {runtime.error}
              </div>
            )}

            {/* Live Install / Server Terminal */}
            <div className="flex-1 min-h-0 rounded-lg border border-[#27272a] bg-black p-3 font-mono text-[11px] leading-relaxed overflow-y-auto select-text">
              {cleanedLogs.length === 0 ? (
                <div className="text-slate-500">Waiting for WebContainer output...</div>
              ) : (
                cleanedLogs.map((line) => (
                  <div
                    key={line.id}
                    className={
                      line.stream === "stderr"
                        ? "text-rose-300 whitespace-pre-wrap break-words"
                        : line.stream === "system"
                          ? "text-sky-300 whitespace-pre-wrap break-words"
                          : "text-slate-200 whitespace-pre-wrap break-words"
                    }
                  >
                    {line.cleanText}
                  </div>
                ))
              )}
              <div ref={logEndRef} />
            </div>
          </div>
        )}

        {/* Collapsible Terminal Drawer while App is Running */}
        {isRunning && showTerminal && (
          <div className="h-48 shrink-0 border-t border-[#27272a] bg-black p-2.5 font-mono text-[11px] leading-relaxed overflow-y-auto select-text">
            {cleanedLogs.map((line) => (
              <div
                key={line.id}
                className={
                  line.stream === "stderr"
                    ? "text-rose-300 whitespace-pre-wrap break-words"
                    : line.stream === "system"
                      ? "text-sky-300 whitespace-pre-wrap break-words"
                      : "text-slate-200 whitespace-pre-wrap break-words"
                }
              >
                {line.cleanText}
              </div>
            ))}
            <div ref={logEndRef} />
          </div>
        )}
      </div>

      {/* Status Footer */}
      <div className="h-6 bg-[#18181b] border-t border-[#27272a] text-slate-400 px-3 flex items-center justify-between text-[11px] shrink-0">
        <span className="truncate font-mono">
          {srcPath || `/System/NodeApps/${projectId}/src`}
        </span>
        <span className="shrink-0 text-slate-500">
          COI: {isCrossOriginIsolated ? "Active" : "Inactive"}
        </span>
      </div>
    </div>
  );
}
