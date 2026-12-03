"use client";

import React, { useRef, useState } from "react";
import {
  FileArchive,
  FolderOpen,
  GitBranch,
  HardDrive,
  Play,
  RefreshCw,
  Trash2,
  Upload,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { DebouncedInput } from "@/components/ui/debounced-input";
import { useInstalledNodeApps, type IngestedProjectDraft, type InstalledNodeApp } from "@/hooks/useNodeApps";
import { useSystemActions } from "@/hooks/useSystemActions";
import { useMessageBox } from "@/hooks/useMessageBox";
import { toast } from "sonner";

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function NodeAppsTab() {
  const {
    apps,
    loading,
    inspectZip,
    inspectDirectory,
    installFromDraft,
    renameApp,
    clearSnapshot,
    uninstallApp,
  } = useInstalledNodeApps();
  const { launchApp } = useSystemActions();
  const { showMessageBox } = useMessageBox();

  const zipInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [draft, setDraft] = useState<IngestedProjectDraft | null>(null);
  const [appName, setAppName] = useState("");
  const [appIcon, setAppIcon] = useState("📦");
  const [startCommand, setStartCommand] = useState("npm run dev");
  const [installCommand, setInstallCommand] = useState("npm install");

  const applyDraft = (parsed: IngestedProjectDraft) => {
    setDraft(parsed);
    setAppName(parsed.name);
    setAppIcon(parsed.icon || "📦");
    setStartCommand(parsed.startCommand);
    setInstallCommand(parsed.installCommand);
    setError(null);
  };

  const handleZipFile = async (file: File) => {
    setInspecting(true);
    setError(null);
    try {
      const parsed = await inspectZip(file, file.name);
      applyDraft(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setInspecting(false);
    }
  };

  const handleDirectorySelection = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setInspecting(true);
    setError(null);
    try {
      const parsed = await inspectDirectory(files);
      applyDraft(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setInspecting(false);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);

    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      const msg = "Please drop a .zip archive containing your Node.js/React project.";
      setError(msg);
      toast.error(msg);
      return;
    }
    await handleZipFile(file);
  };

  const launchInstalledApp = (app: InstalledNodeApp) => {
    launchApp("NodeAppRunner", {
      title: app.label,
      icon: app.icon,
      width: app.width || 960,
      height: app.height || 680,
      minWidth: app.minWidth || 420,
      minHeight: app.minHeight || 320,
      launchArgs: {
        projectId: app.id,
        title: app.label,
        icon: app.icon,
        srcPath: app.srcPath,
        startCommand: app.startCommand,
        framework: app.framework,
        width: app.width,
        height: app.height,
      },
    });
  };

  const handleInstall = async (launchAfter: boolean) => {
    if (!draft) return;
    setInstalling(true);
    setError(null);
    try {
      const installed = await installFromDraft(draft, {
        label: appName.trim() || draft.name,
        icon: appIcon.trim() || draft.icon,
        startCommand: startCommand.trim() || draft.startCommand,
        installCommand: installCommand.trim() || draft.installCommand,
      });

      toast.success(`Installed "${installed.label}" to Start Menu -> Installed node applications`);
      setDraft(null);
      setAppName("");
      setAppIcon("📦");

      if (launchAfter) {
        launchInstalledApp(installed);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setInstalling(false);
    }
  };

  const handleClearSnapshot = async (app: InstalledNodeApp) => {
    await clearSnapshot(app.id);
    toast.success(`Cleared cached snapshot for ${app.label}`);
  };

  const handleUninstall = async (app: InstalledNodeApp) => {
    const choice = await showMessageBox(
      "Uninstall Node Application",
      `Remove "${app.label}" from Start Menu, /System/NodeApps/${app.id}, and clear its cached dependency snapshot?`,
      true,
      ["Uninstall", "Cancel"],
    );
    if (choice !== "Uninstall") return;

    await uninstallApp(app.id);
    toast.success(`Uninstalled ${app.label}`);
  };

  const handleOpenSourceFolder = (app: InstalledNodeApp) => {
    launchApp("FileExplorer", {
      title: `${app.label} - Source Files`,
      launchArgs: { initialPath: app.srcPath },
    });
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Node.js / React App Installer</CardTitle>
          <CardDescription>
            Upload a `.zip` project archive (or local project folder) to install into{" "}
            <code className="font-mono text-xs">/System/NodeApps</code> and run inside WebContainers with IndexedDB dependency snapshots.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Hidden file inputs */}
          <input
            ref={zipInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleZipFile(file);
              e.target.value = "";
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            className="hidden"
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            onChange={(e) => {
              handleDirectorySelection(e.target.files);
              e.target.value = "";
            }}
          />

          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
              isDragging
                ? "border-primary bg-primary/5"
                : "border-muted-foreground/25 bg-muted/30 hover:border-muted-foreground/40"
            }`}
          >
            <div className="flex flex-col items-center gap-3">
              <div className="w-11 h-11 rounded-full bg-primary/10 text-primary flex items-center justify-center">
                <Upload className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium">
                  {inspecting ? "Inspecting archive..." : "Drop a Node.js or React project .zip here"}
                </p>
                <p className="text-xs text-muted-foreground">
                  Supports Vite, React, Next.js, and Node HTTP apps. `node_modules/` and `.git/` are automatically excluded.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  disabled={inspecting || installing}
                  onClick={() => zipInputRef.current?.click()}
                >
                  <FileArchive className="w-4 h-4 mr-1.5" />
                  Upload .zip Project
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={inspecting || installing}
                  onClick={() => folderInputRef.current?.click()}
                >
                  <FolderOpen className="w-4 h-4 mr-1.5" />
                  Select Folder
                </Button>
                <span
                  className="inline-flex items-center gap-1 rounded border border-dashed px-2.5 py-1 text-[11px] text-muted-foreground"
                  title="Project ingestion is decoupled so GitHub/GitLab repository cloning can plug into this same pipeline later"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  GitHub / GitLab Clone (Coming Soon)
                </span>
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          {/* Parsed Draft Configuration */}
          {draft && (
            <div className="rounded-lg border bg-muted/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold">Project Detected: {draft.name}</h4>
                  <p className="text-xs text-muted-foreground">
                    {draft.fileCount} files ({formatSize(draft.totalBytes)}) · Framework:{" "}
                    <span className="font-medium text-foreground">{draft.framework}</span> · Package Manager:{" "}
                    <span className="font-medium text-foreground">{draft.packageManager}</span>
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setDraft(null)} disabled={installing}>
                  Cancel
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Application Name</label>
                  <Input
                    value={appName}
                    onChange={(e) => setAppName(e.target.value)}
                    placeholder="My React App"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Icon (Emoji)</label>
                  <Input
                    value={appIcon}
                    onChange={(e) => setAppIcon(e.target.value)}
                    placeholder="📦"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Install Command</label>
                  <Input
                    value={installCommand}
                    onChange={(e) => setInstallCommand(e.target.value)}
                    placeholder="npm install"
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Start Command</label>
                  <Input
                    value={startCommand}
                    onChange={(e) => setStartCommand(e.target.value)}
                    placeholder="npm run dev"
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="text-[11px] text-muted-foreground font-mono">
                Target VFS: /System/NodeApps/{draft.suggestedId}/src · Dependency Hash: {draft.depsHash.slice(0, 12)}
              </div>
            </div>
          )}
        </CardContent>

        {draft && (
          <CardFooter className="flex flex-wrap gap-2">
            <Button onClick={() => handleInstall(true)} disabled={installing}>
              <Play className="w-4 h-4 mr-1.5" />
              {installing ? "Installing..." : "Install & Launch"}
            </Button>
            <Button variant="outline" onClick={() => handleInstall(false)} disabled={installing}>
              Install to Start Menu
            </Button>
          </CardFooter>
        )}
      </Card>

      {/* Installed Node Applications */}
      <Card>
        <CardHeader>
          <CardTitle>Installed Node Applications</CardTitle>
          <CardDescription>
            Also accessible anytime from <strong>Start → Installed node applications</strong>.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading installed Node.js apps...</p>
          ) : apps.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No Node.js applications installed yet. Upload a `.zip` project above to get started.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {apps.map((app) => {
                const hasCachedSnapshot = app.snapshot && app.snapshot.depsHash === app.depsHash;
                return (
                  <li
                    key={app.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border rounded-lg p-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-md border bg-muted flex items-center justify-center text-lg shrink-0">
                        {app.icon}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <DebouncedInput
                            value={app.label}
                            className="h-7 py-0 px-2 text-sm font-medium w-44 sm:w-56"
                            onChange={(e) => renameApp(app.id, e.target.value)}
                          />
                          {hasCachedSnapshot ? (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-medium">
                              <Zap className="w-3 h-3" />
                              Snapshot Cached ({formatSize(app.snapshot!.byteLength)})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded bg-muted text-muted-foreground border px-1.5 py-0.5 text-[10px] font-medium">
                              <HardDrive className="w-3 h-3" />
                              Cold Boot Pending
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground font-mono truncate">
                          {app.srcPath} · {app.startCommand}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <Button size="sm" onClick={() => launchInstalledApp(app)}>
                        <Play className="w-3.5 h-3.5 mr-1" />
                        Launch
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleOpenSourceFolder(app)}
                        title="Browse source files in File Explorer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </Button>
                      {app.snapshot && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleClearSnapshot(app)}
                          title="Clear cached node_modules snapshot (next launch runs clean install)"
                        >
                          <RefreshCw className="w-3.5 h-3.5 mr-1" />
                          Clear Cache
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => handleUninstall(app)}
                        title="Uninstall application"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
