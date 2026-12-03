"use client";

import JSZip from "jszip";
import { vfs } from "./vfs";

export interface AmerOSManifest {
  name?: string;
  icon?: string;
  startCommand?: string;
  installCommand?: string;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  env?: Record<string, string>;
}

export interface PackageJsonSummary {
  name?: string;
  version?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  overrides?: Record<string, unknown>;
  resolutions?: Record<string, unknown>;
  packageManager?: string;
  engines?: Record<string, string>;
}

export interface IngestedFile {
  /** Normalized forward-slash path relative to project root, e.g. "src/App.tsx". */
  path: string;
  data: Uint8Array;
}

export type PackageManagerName = "npm" | "pnpm" | "yarn";

export type FrameworkHint =
  | "vite"
  | "next"
  | "cra"
  | "astro"
  | "nuxt"
  | "webpack"
  | "node"
  | "unknown";

export interface IngestedProjectDraft {
  suggestedId: string;
  name: string;
  icon: string;
  sourceKind: "zip" | "directory" | "vfs" | "git";
  fileCount: number;
  totalBytes: number;
  files: IngestedFile[];
  packageJson: PackageJsonSummary | null;
  manifest: AmerOSManifest | null;
  packageManager: PackageManagerName;
  installCommand: string;
  startCommand: string;
  framework: FrameworkHint;
  depsHash: string;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  hasPackageJson: boolean;
}

export interface FileSystemTreeFileNode {
  file: {
    contents: string | Uint8Array;
  };
}

export interface FileSystemTreeDirectoryNode {
  directory: GenericFileSystemTree;
}

export type GenericFileSystemTree = {
  [name: string]: FileSystemTreeFileNode | FileSystemTreeDirectoryNode;
};

const IGNORED_SEGMENTS = new Set(["node_modules", ".git", "__MACOSX"]);
const IGNORED_FILENAMES = new Set([".DS_Store", "Thumbs.db"]);

const TEXT_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "mts",
  "cts",
  "json",
  "jsonc",
  "html",
  "htm",
  "css",
  "scss",
  "sass",
  "less",
  "md",
  "mdx",
  "txt",
  "svg",
  "xml",
  "yml",
  "yaml",
  "toml",
  "env",
  "gitignore",
  "npmrc",
  "nvmrc",
  "lock",
  "sh",
  "bash",
  "csv",
]);

function normalizeSlashes(rawPath: string): string {
  return rawPath.replace(/\\/g, "/").replace(/^\/+/, "").replace(/^\.\//, "");
}

function isSafeRelativePath(relPath: string): boolean {
  if (!relPath) return false;
  const parts = relPath.split("/").filter(Boolean);
  if (parts.length === 0) return false;
  for (const part of parts) {
    if (part === "." || part === "..") return false;
    if (IGNORED_SEGMENTS.has(part)) return false;
  }
  const fileName = parts[parts.length - 1];
  if (IGNORED_FILENAMES.has(fileName)) return false;
  return true;
}

/**
 * Strips a single redundant wrapper folder when archives/directories wrap the whole project
 * (e.g., GitHub zip downloads like "my-app-main/package.json" -> "package.json").
 */
export function normalizeProjectPaths(entries: IngestedFile[]): IngestedFile[] {
  const safeEntries = entries
    .map((entry) => ({
      path: normalizeSlashes(entry.path),
      data: entry.data,
    }))
    .filter((entry) => isSafeRelativePath(entry.path));

  if (safeEntries.length === 0) return [];

  const firstSegments = new Set<string>();
  let allNested = true;

  for (const entry of safeEntries) {
    const parts = entry.path.split("/");
    if (parts.length < 2) {
      allNested = false;
      break;
    }
    firstSegments.add(parts[0]);
  }

  if (allNested && firstSegments.size === 1) {
    const prefix = `${Array.from(firstSegments)[0]}/`;
    const hasRootPackage = safeEntries.some(
      (e) => e.path === `${prefix}package.json` || e.path === `${prefix}ameros.json`,
    );
    const hasOtherMarkers = safeEntries.length > 0;
    if (hasRootPackage || hasOtherMarkers) {
      return safeEntries.map((entry) => ({
        path: entry.path.slice(prefix.length),
        data: entry.data,
      }));
    }
  }

  return safeEntries;
}

export function slugifyAppId(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/^@[^/]+\//, "")
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || `node-app-${Date.now().toString(36)}`;
}

function isLikelyTextFile(filePath: string, data: Uint8Array): boolean {
  const fileName = filePath.split("/").pop()?.toLowerCase() || "";
  if (fileName.startsWith(".env") || fileName === "dockerfile" || fileName === "procfile") {
    return true;
  }
  const ext = fileName.includes(".") ? fileName.split(".").pop() || "" : "";
  if (TEXT_EXTENSIONS.has(ext)) {
    return true;
  }
  // Heuristic scan of prefix bytes for NUL characters.
  const limit = Math.min(data.byteLength, 4096);
  for (let i = 0; i < limit; i++) {
    if (data[i] === 0) return false;
  }
  return false;
}

function decodeUtf8(data: Uint8Array): string {
  return new TextDecoder("utf-8").decode(data);
}

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeys);
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortObjectKeys(record[key]);
    }
    return sorted;
  }
  return value;
}

export async function computeDependencyHash(params: {
  packageJson: PackageJsonSummary | null;
  lockfileBytes?: Uint8Array | null;
  lockfileName?: string | null;
  packageManager: PackageManagerName;
  installCommand: string;
}): Promise<string> {
  const depSubset = params.packageJson
    ? sortObjectKeys({
        dependencies: params.packageJson.dependencies ?? {},
        devDependencies: params.packageJson.devDependencies ?? {},
        optionalDependencies: params.packageJson.optionalDependencies ?? {},
        peerDependencies: params.packageJson.peerDependencies ?? {},
        overrides: params.packageJson.overrides ?? {},
        resolutions: params.packageJson.resolutions ?? {},
        packageManager: params.packageJson.packageManager ?? null,
        engines: params.packageJson.engines ?? null,
      })
    : {};

  const headerBytes = new TextEncoder().encode(
    JSON.stringify({
      packageManager: params.packageManager,
      installCommand: params.installCommand,
      lockfileName: params.lockfileName ?? null,
      deps: depSubset,
    }),
  );

  const lockBytes = params.lockfileBytes ?? new Uint8Array(0);
  const combined = new Uint8Array(headerBytes.byteLength + 1 + lockBytes.byteLength);
  combined.set(headerBytes, 0);
  combined[headerBytes.byteLength] = 0;
  combined.set(lockBytes, headerBytes.byteLength + 1);

  if (typeof window !== "undefined" && window.crypto?.subtle) {
    const digest = await window.crypto.subtle.digest("SHA-256", combined);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 32);
  }

  // Deterministic FNV-1a fallback if subtle crypto is unavailable.
  let hash = 2166136261;
  for (let i = 0; i < combined.length; i++) {
    hash ^= combined[i];
    hash = Math.imul(hash, 16777619);
  }
  return `fnv_${(hash >>> 0).toString(16)}`;
}

function resolveScriptBody(pkg: PackageJsonSummary | null, startCommand: string): string {
  const trimmed = startCommand.trim();
  const scripts = pkg?.scripts ?? {};
  const npmRunMatch = trimmed.match(/^(?:npm|pnpm)\s+run\s+([^\s]+)|^yarn\s+([^\s]+)|^pnpm\s+([^\s]+)|^npm\s+(start|test)$/);
  const scriptKey = npmRunMatch?.[1] || npmRunMatch?.[2] || npmRunMatch?.[3] || npmRunMatch?.[4];
  if (scriptKey && scripts[scriptKey]) {
    return scripts[scriptKey];
  }
  return trimmed;
}

function detectFramework(pkg: PackageJsonSummary | null, startCommand: string): FrameworkHint {
  const allDeps = {
    ...(pkg?.dependencies ?? {}),
    ...(pkg?.devDependencies ?? {}),
  };
  const resolvedCmd = resolveScriptBody(pkg, startCommand).toLowerCase();

  if (resolvedCmd.includes("vite")) return "vite";
  if (resolvedCmd.includes("next")) return "next";
  if (resolvedCmd.includes("react-scripts")) return "cra";
  if (resolvedCmd.includes("astro")) return "astro";
  if (resolvedCmd.includes("nuxt")) return "nuxt";
  if (resolvedCmd.includes("webpack")) return "webpack";
  if (resolvedCmd.includes("node ")) return "node";

  if ("vite" in allDeps) return "vite";
  if ("next" in allDeps) return "next";
  if ("react-scripts" in allDeps) return "cra";
  if ("astro" in allDeps) return "astro";
  if ("nuxt" in allDeps) return "nuxt";
  if ("webpack-dev-server" in allDeps) return "webpack";
  if (pkg?.scripts?.start || pkg?.scripts?.dev) return "node";
  return "unknown";
}

function detectPackageManager(
  fileMap: Map<string, Uint8Array>,
  pkg: PackageJsonSummary | null,
): { packageManager: PackageManagerName; lockfileName: string | null; lockfileBytes: Uint8Array | null } {
  if (fileMap.has("package-lock.json")) {
    return {
      packageManager: "npm",
      lockfileName: "package-lock.json",
      lockfileBytes: fileMap.get("package-lock.json") ?? null,
    };
  }
  if (fileMap.has("pnpm-lock.yaml")) {
    return {
      packageManager: "pnpm",
      lockfileName: "pnpm-lock.yaml",
      lockfileBytes: fileMap.get("pnpm-lock.yaml") ?? null,
    };
  }
  if (fileMap.has("yarn.lock")) {
    return {
      packageManager: "yarn",
      lockfileName: "yarn.lock",
      lockfileBytes: fileMap.get("yarn.lock") ?? null,
    };
  }
  const declared = pkg?.packageManager?.toLowerCase() ?? "";
  if (declared.startsWith("pnpm")) {
    return { packageManager: "pnpm", lockfileName: null, lockfileBytes: null };
  }
  if (declared.startsWith("yarn")) {
    return { packageManager: "yarn", lockfileName: null, lockfileBytes: null };
  }
  return { packageManager: "npm", lockfileName: null, lockfileBytes: null };
}

function resolveDefaultStartCommand(
  pkg: PackageJsonSummary | null,
  manifest: AmerOSManifest | null,
  pm: PackageManagerName,
): string {
  if (manifest?.startCommand?.trim()) {
    return manifest.startCommand.trim();
  }
  const scripts = pkg?.scripts ?? {};
  const runPrefix = pm === "yarn" ? "yarn" : `${pm} run`;
  if (scripts.dev) return `${runPrefix} dev`;
  if (scripts.start) return pm === "npm" ? "npm start" : `${runPrefix} start`;
  if (scripts.preview) return `${runPrefix} preview`;
  return "npm start";
}

function resolveDefaultInstallCommand(
  manifest: AmerOSManifest | null,
  pm: PackageManagerName,
): string {
  if (manifest?.installCommand?.trim()) {
    return manifest.installCommand.trim();
  }
  if (pm === "pnpm") return "pnpm install";
  if (pm === "yarn") return "yarn install";
  return "npm install";
}

export async function analyzeProjectFiles(
  rawEntries: IngestedFile[],
  options: {
    sourceKind: "zip" | "directory" | "vfs" | "git";
    fallbackName?: string;
  },
): Promise<IngestedProjectDraft> {
  const files = normalizeProjectPaths(rawEntries);
  if (files.length === 0) {
    throw new Error("The selected archive or folder contains no usable project files.");
  }

  const fileMap = new Map<string, Uint8Array>();
  let totalBytes = 0;
  for (const file of files) {
    fileMap.set(file.path, file.data);
    totalBytes += file.data.byteLength;
  }

  let packageJson: PackageJsonSummary | null = null;
  const pkgBytes = fileMap.get("package.json");
  if (pkgBytes) {
    try {
      packageJson = JSON.parse(decodeUtf8(pkgBytes)) as PackageJsonSummary;
    } catch {
      throw new Error("Invalid package.json: could not parse JSON.");
    }
  }

  let manifest: AmerOSManifest | null = null;
  const manifestBytes = fileMap.get("ameros.json");
  if (manifestBytes) {
    try {
      manifest = JSON.parse(decodeUtf8(manifestBytes)) as AmerOSManifest;
    } catch {
      throw new Error("Invalid ameros.json: could not parse JSON.");
    }
  }

  const hasPackageJson = packageJson !== null;
  if (!hasPackageJson && !manifest?.startCommand) {
    throw new Error("Missing package.json at the project root.");
  }

  const { packageManager, lockfileName, lockfileBytes } = detectPackageManager(fileMap, packageJson);
  const installCommand = resolveDefaultInstallCommand(manifest, packageManager);
  const startCommand = resolveDefaultStartCommand(packageJson, manifest, packageManager);
  const framework = detectFramework(packageJson, startCommand);

  const fallbackLabel = (options.fallbackName || "node-app").replace(/\.zip$/i, "");
  const name = manifest?.name?.trim() || packageJson?.name?.trim() || fallbackLabel;
  const suggestedId = slugifyAppId(name || fallbackLabel);
  const icon = manifest?.icon?.trim() || (framework === "vite" ? "⚡" : "📦");

  const depsHash = await computeDependencyHash({
    packageJson,
    lockfileBytes,
    lockfileName,
    packageManager,
    installCommand,
  });

  return {
    suggestedId,
    name,
    icon,
    sourceKind: options.sourceKind,
    fileCount: files.length,
    totalBytes,
    files,
    packageJson,
    manifest,
    packageManager,
    installCommand,
    startCommand,
    framework,
    depsHash,
    width: manifest?.width,
    height: manifest?.height,
    minWidth: manifest?.minWidth,
    minHeight: manifest?.minHeight,
    hasPackageJson,
  };
}

export async function extractZipProject(zipBlob: Blob, fallbackName?: string): Promise<IngestedProjectDraft> {
  const zip = await JSZip.loadAsync(zipBlob);
  const rawEntries: IngestedFile[] = [];

  const tasks: Promise<void>[] = [];
  zip.forEach((relativePath, zipEntry) => {
    if (zipEntry.dir) return;
    tasks.push(
      zipEntry.async("uint8array").then((data) => {
        rawEntries.push({ path: relativePath, data });
      }),
    );
  });

  await Promise.all(tasks);
  return analyzeProjectFiles(rawEntries, {
    sourceKind: "zip",
    fallbackName: fallbackName || (zipBlob instanceof File ? zipBlob.name : "node-app"),
  });
}

export async function extractDirectoryFiles(
  fileList: FileList | File[],
  fallbackName?: string,
): Promise<IngestedProjectDraft> {
  const filesArray = Array.from(fileList);
  const rawEntries: IngestedFile[] = await Promise.all(
    filesArray.map(async (file) => {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const buf = await file.arrayBuffer();
      return {
        path: rel,
        data: new Uint8Array(buf),
      };
    }),
  );

  const inferredFolder =
    fallbackName ||
    ((filesArray[0] as (File & { webkitRelativePath?: string }) | undefined)?.webkitRelativePath?.split("/")[0] ??
      "node-app");

  return analyzeProjectFiles(rawEntries, {
    sourceKind: "directory",
    fallbackName: inferredFolder,
  });
}

export async function readVfsProjectFiles(vfsProjectDir: string): Promise<IngestedFile[]> {
  const normalizedBase = vfsProjectDir.replace(/\\/g, "/").replace(/\/+$/, "");
  const collected: IngestedFile[] = [];

  const walk = async (currentDir: string, relPrefix: string) => {
    const entries = await vfs.ls(currentDir, { types: "all" });
    for (const entry of entries) {
      if (IGNORED_SEGMENTS.has(entry.name) || IGNORED_FILENAMES.has(entry.name)) {
        continue;
      }
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.type === "dir") {
        await walk(entry.path, relPath);
      } else {
        const blob = await vfs.readFile(entry.path);
        const data = new Uint8Array(await blob.arrayBuffer());
        collected.push({ path: relPath, data });
      }
    }
  };

  if (await vfs.exists(normalizedBase)) {
    await walk(normalizedBase, "");
  }

  return collected;
}

export async function writeProjectFilesToVfs(vfsProjectDir: string, files: IngestedFile[]): Promise<void> {
  const normalizedBase = vfsProjectDir.replace(/\\/g, "/").replace(/\/+$/, "");

  if (await vfs.exists(normalizedBase)) {
    await vfs.delete(normalizedBase);
  }
  await vfs.mkdir(normalizedBase);

  const createdDirs = new Set<string>([normalizedBase]);

  for (const file of files) {
    const cleanRel = normalizeSlashes(file.path);
    if (!isSafeRelativePath(cleanRel)) continue;

    const fullPath = `${normalizedBase}/${cleanRel}`;
    const lastSlash = fullPath.lastIndexOf("/");
    const parentDir = fullPath.slice(0, lastSlash);

    if (parentDir && !createdDirs.has(parentDir)) {
      await vfs.mkdir(parentDir);
      // Record every ancestor so repeated sibling files skip mkdir calls.
      let cursor = normalizedBase;
      const relParts = cleanRel.split("/").slice(0, -1);
      for (const part of relParts) {
        cursor = `${cursor}/${part}`;
        createdDirs.add(cursor);
      }
    }

    const arrayBuffer = new Uint8Array(file.data).buffer;
    await vfs.writeFile(fullPath, arrayBuffer);
  }
}

export function filesToFileSystemTree(files: IngestedFile[]): GenericFileSystemTree {
  const root: GenericFileSystemTree = {};

  for (const file of files) {
    const parts = normalizeSlashes(file.path).split("/").filter(Boolean);
    if (parts.length === 0) continue;

    let cursor: GenericFileSystemTree = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const dirName = parts[i];
      const existing = cursor[dirName];
      if (!existing || !("directory" in existing)) {
        cursor[dirName] = { directory: {} };
      }
      cursor = (cursor[dirName] as FileSystemTreeDirectoryNode).directory;
    }

    const leafName = parts[parts.length - 1];
    const contents = isLikelyTextFile(file.path, file.data) ? decodeUtf8(file.data) : file.data;
    cursor[leafName] = {
      file: {
        contents,
      },
    };
  }

  return root;
}
