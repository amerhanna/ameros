"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useWindowActions } from "@/hooks/useWindowActions";
import { useSystemDialogs } from "@/hooks/useSystemDialogs";
import { useAppMessage } from "@/hooks/useAppMessage";
import { useFileSystem } from "@/hooks/useFileSystem";
import { toast } from "sonner";
import { FolderOpen, RotateCw, Rocket, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface AppPreviewerProps {
  filePath?: string;
}

/**
 * Resolves a relative path against a base VFS directory.
 */
function resolveVfsPath(baseDir: string, relativePath: string): string {
  let cleanRel = relativePath.split(/[?#]/)[0].replace(/\\/g, "/");

  // If already an absolute path
  if (cleanRel.startsWith("/C:") || cleanRel.startsWith("/c:")) cleanRel = cleanRel.slice(3);
  else if (cleanRel.startsWith("C:") || cleanRel.startsWith("c:")) cleanRel = cleanRel.slice(2);
  if (cleanRel.startsWith("/")) return cleanRel;

  let cleanBase = baseDir.replace(/\\/g, "/");
  if (cleanBase.startsWith("/C:") || cleanBase.startsWith("/c:")) cleanBase = cleanBase.slice(3);
  else if (cleanBase.startsWith("C:") || cleanBase.startsWith("c:")) cleanBase = cleanBase.slice(2);
  if (!cleanBase.startsWith("/")) cleanBase = "/" + cleanBase;

  const baseParts = cleanBase.split("/").filter(Boolean);
  const relParts = cleanRel.split("/").filter(Boolean);

  for (const part of relParts) {
    if (part === ".") continue;
    if (part === "..") {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }

  return "/" + baseParts.join("/");
}

function AppPreviewerComponent({ filePath: initialFilePath }: AppPreviewerProps) {
  const fs = useFileSystem();
  const { setMenuBar, setTitle, close } = useWindowActions();
  const { showOpenFileDialog } = useSystemDialogs();

  // Stable refs for window actions to prevent re-render cascades
  const actionsRef = useRef({ setMenuBar, setTitle, close });
  useEffect(() => {
    actionsRef.current = { setMenuBar, setTitle, close };
  });

  const [currentPath, setCurrentPath] = useState<string | null>(initialFilePath || null);
  const [iframeUrl, setIframeUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Track the exact path currently rendered in the iframe to prevent reloading identical paths
  const currentLoadedPathRef = useRef<string | null>(null);
  const iframeUrlRef = useRef<string | null>(null);
  iframeUrlRef.current = iframeUrl;

  // Keep track of all created Blob URLs (HTML + linked assets) so they can be revoked on change/unmount
  const blobUrlsRef = useRef<string[]>([]);

  const loadAppFile = useCallback(
    async (path: string, forceReload = false) => {
      // Prevent unnecessary reload and state loss if file is already loaded
      if (!forceReload && currentLoadedPathRef.current === path && iframeUrlRef.current) {
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const rawBlob = await fs.readFile(path);
        const isHtml =
          path.toLowerCase().endsWith(".html") || path.toLowerCase().endsWith(".htm");

        let finalUrl: string;
        const newBlobUrls: string[] = [];

        if (isHtml) {
          const htmlText = await rawBlob.text();
          const baseDir = path.includes("/")
            ? path.substring(0, path.lastIndexOf("/"))
            : "/";

          const parser = new DOMParser();
          const doc = parser.parseFromString(htmlText, "text/html");

          // 1. Resolve relative <script src="..."> from VFS
          const scripts = Array.from(doc.querySelectorAll<HTMLScriptElement>("script[src]"));
          for (const script of scripts) {
            const src = script.getAttribute("src");
            if (
              !src ||
              src.startsWith("http://") ||
              src.startsWith("https://") ||
              src.startsWith("//") ||
              src.startsWith("data:") ||
              src.startsWith("blob:")
            ) {
              continue;
            }

            const targetVfsPath = resolveVfsPath(baseDir, src);
            if (await fs.exists(targetVfsPath)) {
              try {
                const scriptRawBlob = await fs.readFile(targetVfsPath);
                const scriptBlob = new Blob([await scriptRawBlob.arrayBuffer()], {
                  type: "application/javascript;charset=utf-8",
                });
                const scriptBlobUrl = URL.createObjectURL(scriptBlob);
                newBlobUrls.push(scriptBlobUrl);
                script.setAttribute("src", scriptBlobUrl);
              } catch (err) {
                console.warn(
                  `AppPreviewer: Failed to resolve script "${src}" at "${targetVfsPath}":`,
                  err
                );
              }
            }
          }

          // 2. Resolve relative <link rel="stylesheet" href="..."> from VFS
          const styleLinks = Array.from(
            doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')
          );
          for (const link of styleLinks) {
            const href = link.getAttribute("href");
            if (
              !href ||
              href.startsWith("http://") ||
              href.startsWith("https://") ||
              href.startsWith("//") ||
              href.startsWith("data:") ||
              href.startsWith("blob:")
            ) {
              continue;
            }

            const targetVfsPath = resolveVfsPath(baseDir, href);
            if (await fs.exists(targetVfsPath)) {
              try {
                const cssRawBlob = await fs.readFile(targetVfsPath);
                const cssBlob = new Blob([await cssRawBlob.arrayBuffer()], {
                  type: "text/css;charset=utf-8",
                });
                const cssBlobUrl = URL.createObjectURL(cssBlob);
                newBlobUrls.push(cssBlobUrl);
                link.setAttribute("href", cssBlobUrl);
              } catch (err) {
                console.warn(
                  `AppPreviewer: Failed to resolve stylesheet "${href}" at "${targetVfsPath}":`,
                  err
                );
              }
            }
          }

          // 3. Resolve relative <img src="..."> from VFS
          const images = Array.from(doc.querySelectorAll<HTMLImageElement>("img[src]"));
          for (const img of images) {
            const src = img.getAttribute("src");
            if (
              !src ||
              src.startsWith("http://") ||
              src.startsWith("https://") ||
              src.startsWith("//") ||
              src.startsWith("data:") ||
              src.startsWith("blob:")
            ) {
              continue;
            }

            const targetVfsPath = resolveVfsPath(baseDir, src);
            if (await fs.exists(targetVfsPath)) {
              try {
                const imgRawBlob = await fs.readFile(targetVfsPath);
                const ext = targetVfsPath.split(".").pop()?.toLowerCase();
                const mime =
                  ext === "svg"
                    ? "image/svg+xml"
                    : ext === "png"
                    ? "image/png"
                    : ext === "jpg" || ext === "jpeg"
                    ? "image/jpeg"
                    : ext === "gif"
                    ? "image/gif"
                    : "application/octet-stream";
                const imgBlob = new Blob([await imgRawBlob.arrayBuffer()], { type: mime });
                const imgBlobUrl = URL.createObjectURL(imgBlob);
                newBlobUrls.push(imgBlobUrl);
                img.setAttribute("src", imgBlobUrl);
              } catch (err) {
                console.warn(
                  `AppPreviewer: Failed to resolve image "${src}" at "${targetVfsPath}":`,
                  err
                );
              }
            }
          }

          const processedHtml = "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;
          const htmlBlob = new Blob([processedHtml], { type: "text/html;charset=utf-8" });
          finalUrl = URL.createObjectURL(htmlBlob);
          newBlobUrls.push(finalUrl);
        } else {
          const fileBlob = new Blob([await rawBlob.arrayBuffer()], {
            type: rawBlob.type || "text/plain",
          });
          finalUrl = URL.createObjectURL(fileBlob);
          newBlobUrls.push(finalUrl);
        }

        // Revoke previous URLs and store newly generated ones
        blobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
        blobUrlsRef.current = newBlobUrls;

        currentLoadedPathRef.current = path;
        setIframeUrl(finalUrl);
        setCurrentPath(path);

        const fileName = path.split("/").pop() || "App";
        actionsRef.current.setTitle(`${fileName} - App Previewer`);
      } catch (err) {
        console.error("AppPreviewer failed to load file:", err);
        const errorMsg = `Failed to load "${path}" from VFS.`;
        setError(errorMsg);
        toast.error(errorMsg);
      } finally {
        setLoading(false);
      }
    },
    [fs]
  );

  const handleOpenFile = useCallback(async () => {
    try {
      const selected = await showOpenFileDialog({
        fileFilter: (node) => {
          if (node.type === "dir") return true;
          const ext = node.name.split(".").pop()?.toLowerCase();
          return ext === "html" || ext === "htm";
        },
      });

      if (selected) {
        await loadAppFile(selected, true);
      }
    } catch (err) {
      toast.error("Failed to open file picker");
      console.error(err);
    }
  }, [showOpenFileDialog, loadAppFile]);

  const handleReload = useCallback(() => {
    if (currentLoadedPathRef.current) {
      loadAppFile(currentLoadedPathRef.current, true);
      toast.info("Reloaded app preview");
    }
  }, [loadAppFile]);

  // Clean up all Blob URLs on unmount
  useEffect(() => {
    return () => {
      blobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      blobUrlsRef.current = [];
    };
  }, []);

  // Initial load only once on mount if filePath is provided
  const initialLoadedRef = useRef(false);
  useEffect(() => {
    if (initialFilePath && !initialLoadedRef.current) {
      initialLoadedRef.current = true;
      loadAppFile(initialFilePath);
    } else if (!initialFilePath && !currentLoadedPathRef.current) {
      actionsRef.current.setTitle("App Previewer");
    }
  }, [initialFilePath, loadAppFile]);

  // Single-instance IPC message listener
  useAppMessage((message) => {
    if (message.type === "LAUNCH_ARGS" && message.args?.filePath) {
      loadAppFile(message.args.filePath, true);
      return true;
    }
    return false;
  });

  // OS MenuBar integration (setup once on mount)
  const handleOpenFileRef = useRef(handleOpenFile);
  handleOpenFileRef.current = handleOpenFile;
  const handleReloadRef = useRef(handleReload);
  handleReloadRef.current = handleReload;

  useEffect(() => {
    actionsRef.current.setMenuBar([
      {
        type: "submenu",
        label: "File",
        items: [
          { type: "item", label: "Open App / HTML...", action: () => handleOpenFileRef.current() },
          { type: "separator" },
          { type: "item", label: "Reload", action: () => handleReloadRef.current() },
          { type: "separator" },
          { type: "item", label: "Exit", action: () => actionsRef.current.close() },
        ],
      },
    ]);
  }, []);

  return (
    <div className="flex flex-col w-full h-full bg-[#18181b] text-slate-100 select-none overflow-hidden font-sans">
      {/* Action / Toolbar Header */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#27272a] border-b border-[#3f3f46] text-xs shrink-0 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Rocket className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="truncate font-mono text-slate-300">
            {currentPath ? currentPath : "No application loaded"}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleOpenFile}
            className="h-7 px-2.5 text-xs text-slate-200 hover:text-white hover:bg-[#3f3f46]"
            title="Open an HTML app or document"
          >
            <FolderOpen className="w-3.5 h-3.5 mr-1 text-amber-400" />
            Open
          </Button>
          {currentPath && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleReload}
              className="h-7 px-2.5 text-xs text-slate-200 hover:text-white hover:bg-[#3f3f46]"
              title="Reload preview"
            >
              <RotateCw className="w-3.5 h-3.5 mr-1 text-emerald-400" />
              Reload
            </Button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 w-full min-h-0 relative bg-[#09090b]">
        {/* Loading Overlay - Does NOT unmount the iframe */}
        {loading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#09090b]/80 z-20 gap-2 text-slate-300">
            <div className="w-6 h-6 border-2 border-sky-400 border-t-transparent rounded-full animate-spin" />
            <span className="text-xs">Loading application...</span>
          </div>
        )}

        {/* Error Overlay */}
        {error && !loading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#09090b] p-6 text-center gap-3 z-20">
            <AlertTriangle className="w-10 h-10 text-amber-500" />
            <p className="text-sm font-medium text-red-400">{error}</p>
            <Button
              size="sm"
              onClick={handleOpenFile}
              className="mt-2 bg-blue-600 hover:bg-blue-700 text-xs"
            >
              Choose Another File
            </Button>
          </div>
        )}

        {/* Empty State Overlay */}
        {!currentPath && !loading && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center gap-4 text-slate-400 z-10 bg-[#09090b]">
            <div className="w-16 h-16 rounded-2xl bg-[#27272a] border border-[#3f3f46] flex items-center justify-center shadow-lg">
              <Rocket className="w-8 h-8 text-sky-400" />
            </div>
            <div className="max-w-md space-y-1">
              <h2 className="text-base font-semibold text-white">App Previewer</h2>
              <p className="text-xs text-slate-400">
                Preview bundled single-file React apps, HTML5 games, and interactive web tools directly from your virtual filesystem.
              </p>
            </div>
            <Button
              onClick={handleOpenFile}
              className="bg-sky-600 hover:bg-sky-700 text-white text-xs h-8 px-4 font-medium"
            >
              <FolderOpen className="w-3.5 h-3.5 mr-1.5" /> Select App to Preview
            </Button>
          </div>
        )}

        {/* Iframe stays mounted at all times once an iframeUrl is assigned */}
        {iframeUrl && (
          <iframe
            key={iframeUrl}
            src={iframeUrl}
            className="w-full h-full border-0 bg-white"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
            title="Application Preview"
          />
        )}
      </div>

      {/* Status Bar */}
      <div className="h-6 bg-[#18181b] border-t border-[#27272a] text-slate-400 px-3 flex items-center justify-between text-[11px] shrink-0 font-medium">
        <span className="truncate">
          {currentPath ? "Sandbox: allow-scripts allow-same-origin allow-forms allow-popups" : "Ready"}
        </span>
        <span className="shrink-0 text-slate-500">AmerOS Previewer</span>
      </div>
    </div>
  );
}

const AppPreviewer = React.memo(AppPreviewerComponent);
export default AppPreviewer;
