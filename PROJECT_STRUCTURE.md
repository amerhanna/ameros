# AmerOS Project Structure

AmerOS is a Next.js (App Router) and React 19 web application that simulates a desktop operating system in the browser. It provides a window manager, a ZenFS-backed virtual file system (VFS), an AlaSQL database service, a hierarchical registry, a staged boot sequencer, an in-browser Node.js runtime via WebContainers, and a suite of bundled desktop applications.

> **Doc Version:** 3.0.1
> **Last Updated:** 2026-12-20 18:15 (+02:00)
> **Architecture Hash:** `sha256:a7eb3aa356c8646e`
## Documentation Versioning

This document carries a content-based fingerprint so staleness can be verified deterministically without relying on commit hashes.

- **Doc Version** — semantic version of this document, bumped on every regeneration.
- **Last Updated** — local date, time, and UTC offset of the last regeneration.
- **Architecture Hash** — `sha256:<16 hex>` computed by [scripts/project_docs.py](scripts/project_docs.py) from canonical `.project-docs.json` config plus the sorted paths and CRLF-normalized contents of tracked, non-ignored files in the watched paths: `Applications`, `app`, `components`, `hooks`, `lib`, `scripts/generate-vfs-defaults.js`, `styles`, `types`, `package.json`, `Dockerfile`, `empty.js`, `eslint.config.mjs`, `next.config.mjs`, `postcss.config.mjs`, `tailwind.config.ts`, `tsconfig.json`.
- **Staleness check** — run `pnpm docs:check`; it exits `0` when [PROJECT_STRUCTURE.md](PROJECT_STRUCTURE.md) and [README.md](README.md) match the live fingerprint and `1` when stale.

## Tech Stack & Commands

| Concern | Choice |
| --- | --- |
| Language / runtime | TypeScript 5 (`strict: true`), Node.js `24.x` (`package.json` `engines`) |
| Framework | Next.js `16.2.2` (App Router, `output: "standalone"`), React `19.2.4` |
| Styling / UI | Tailwind CSS `3.4`, Radix UI / Shadcn UI, `lucide-react`, `sonner` |
| Storage & DB | `@zenfs/core` + `@zenfs/dom` (OPFS `/` + IndexedDB `/System`), `alasql` |
| App runtime & files | `@webcontainer/api`, `@zip.js/zip.js`, `jszip`, `docx-preview`, `@uiw/react-codemirror` |
| Package manager | `pnpm@12.23.0` |
| Install | `pnpm install` |
| Dev / Build / Start | `pnpm dev` / `pnpm build` (both run `generate:vfs-defaults` first) / `pnpm start` |
| Lint / Typecheck | `pnpm lint` (`npx tsc --noEmit && eslint .`) |
| Generate VFS defaults | `pnpm run generate:vfs-defaults` (writes gitignored `lib/vfs-defaults/manifest.json`) |
| Docs check | `pnpm docs:check` |
| Deploy | Multi-stage [Dockerfile](Dockerfile) (`node:24-slim`, standalone server on port `3000`) |

## Directory Overview

- [**`app/`**](app): Next.js App Router entry points.
    - `layout.tsx`: Root layout wiring `ClipboardProvider`, `OSProvider`, `Toaster`, Vercel `Analytics`, and Google Analytics scripts.
    - `page.tsx`: Renders `WindowManagerDemo`.
    - `components/WindowManagerDemo.tsx`: Mounts `WindowManager` and registers additional non-bundled demo entries (currently `DeepSeekHistory`).
    - `globals.css`: App Router global styles.
- [**`Applications/`**](Applications): Individual OS applications (22 folders).
    - `AppPreviewer/`: Previews HTML documents or single-file apps from the VFS in a sandboxed iframe via `useFileSystem` and `useAppMessage`.
    - `Calculator/`: Basic calculator application.
    - `CodeEditor/`: Multi-tab source code editor powered by `@uiw/react-codemirror` with language packages, VFS I/O, and single-instance IPC.
    - `DBExplorer/`: System database explorer (exempt from the ESLint kernel-import restriction) for inspecting `.db.json` databases and running SQL queries.
    - `DeepSeekHistory/`: DeepSeek chat history viewer registered via `WindowManagerDemo.tsx`.
    - `DemoApp/`: Showcase of OS UI components and `CommonDialogDemo`.
    - `DocsViewer/`: Word document (`.docx`) viewer using `docx-preview`.
    - `FileExplorer/`: File browser with external mount support (FSA API), `FileProperties`, `NameInputDialog`, `StatusBar`, and `Toolbar`.
    - `HtmlReader/`: Sandboxed HTML viewer using `useRegistry` for settings.
    - `Installer/`: Installs URL web apps and Node.js/React projects (`.zip` or folder via `NodeAppsTab`) into `/System/NodeApps` and the Start Menu.
    - `Jampea/`: Audio/MIDI editor wrapper over an embedded iframe with VFS integration.
    - `MusicPlayer/`: Media and playlist player using `useFileSystem`, `useSystemDialogs`, and `useAppMessage`.
    - `NodeAppRunner/`: WebContainer host window showing install/server logs and live preview via `useNodeAppRuntime`.
    - `Notes/`: Notes application demonstrating per-app SQL storage via `useDatabase`.
    - `PDFViewer/`: PDF viewer supporting VFS files and URLs.
    - `Photopea/`: Image/PSD editor wrapper over an embedded iframe with VFS integration.
    - `Regedit/`: Hierarchical Registry Editor with `RegistryValueEditorWindow` and `SearchWindow`.
    - `TestCloseApp/`: Test application exercising window close behavior.
    - `TextEditor/`: Plain-text editor used as the reference pattern for VFS file open/save dialogs.
    - `Vectorpea/`: Vector editor wrapper over an embedded iframe with VFS integration.
    - `WebApp/`: Embedded web view container.
    - `Welcome/`: Interactive welcome guide introducing AmerOS systems and shortcuts.
- [**`components/`**](components): Shared OS shell and UI components.
    - `System/OSProvider.tsx`: Gates initial client hydration behind `SplashScreen`.
    - `WindowManager/`: Windowing engine (`WindowManager`, `Window`, `WindowTitleBar`, `WindowResizeHandles`, `WindowContext`, `WindowContextMenu`, `useWindowDragResize`), `Taskbar`, `StartMenu`, `MenuBar`, `Menu`, `ContextMenu`, `Settings`, and `SplashScreen`.
    - `SystemDialogs/`: Standard OS dialogs (`OpenFileDialog`, `SaveFileDialog`, `FolderChooseDialog`, `SystemDialogFrame`).
    - `layout/ResizablePanels.tsx`: Resizable split-pane layout helper.
    - `ui/`: Radix UI / Shadcn UI primitives (including `chart.tsx` using `recharts`, `sonner.tsx`, `debounced-input.tsx`).
    - `TreeView.tsx` / `FolderTreeView.tsx`, `ItemView.tsx`, `FolderView.tsx`: Generic hierarchical tree and list/grid views reused by Desktop and FileExplorer.
    - `MyButton.tsx`, `RegistryFileDetails.tsx`, `theme-provider.tsx`: Miscellaneous shared UI components.
    - Note: `FullPageWindowManager/` and `SingleAppShell/` currently exist as empty directories.
- [**`lib/`**](lib): Core OS services ("kernel" layer).
    - `vfs.ts`: Virtual File System powered by ZenFS (`@zenfs/core` + `@zenfs/dom`): `/` backed by OPFS (`WebAccess`), `/System` backed by IndexedDB, plus external mounts under `/System/mounts`. Uses `@zip.js/zip.js` for archive operations.
    - `database.ts`: Per-app SQL database service powered by `alasql`, persisting serialized database state to `/System/AppData` via `vfs`.
    - `registry.ts`: Hierarchical Windows-style registry persisted under `/System/config` with an internal async read/write lock and seeded from `default-registry.json`.
    - `boot-sequencer.ts`: Runs ordered `BootTask` entries across `HARDWARE`, `KERNEL`, `SERVICES`, `ENVIRONMENT`, and `SHELL` stages.
    - `window-store.ts`: External subscription store for persistent window bounds, focus/Z-index, and debounced persistence.
    - `clipboard.tsx`: React Context + `useSyncExternalStore` clipboard provider for copy/cut/paste operations.
    - `app-service.ts`: Loads bundled apps from the Registry, manages installed apps/Start Menu entries, and routes single-instance IPC messages.
    - `file-service.ts`: Resolves file extensions to ProgIDs, icons, and shell commands via `HKCU`/`HKLM`/`HKCR` registry keys.
    - `bundled-apps.ts`: Maps bundled application keys to their React components and non-serializable lifecycle handlers (`beforeClose`).
    - `node-app-service.ts`: Manages installed Node.js/React projects under `/System/NodeApps`, Start Menu registration (`InstalledNodeApps`), and snapshot metadata.
    - `project-ingest.ts`: Extracts ZIP (`jszip`), directory, or VFS projects; parses `package.json` and `ameros.json`; computes dependency hashes; and builds WebContainer `FileSystemTree` structures.
    - `snapshot-store.ts`: Dedicated IndexedDB (`AmerOS_WebContainerSnapshots`) store for binary `Uint8Array` WebContainer dependency snapshots.
    - `webcontainer-kernel.ts`: Singleton `@webcontainer/api` manager handling lazy boot, workspace mounting, cold/warm snapshot boot, port allocation, logs, and teardown.
    - `default-registry.json`: Default registry seed hive.
    - `vfs-defaults/`: Static seed assets plus `index.ts` exporting generated `manifest.json` (gitignored; generated by `scripts/generate-vfs-defaults.js`).
    - `utils.ts`: Shared utility helpers.
    - Note: `lib/SystemDialogs/` and `lib/WindowManager/` currently exist as empty directories.
- [**`hooks/`**](hooks): React hooks exposing OS services cleanly to userland applications.
    - `useDatabase.ts`: Window-scoped AlaSQL hook requiring `WindowContext` (`appId`).
    - `useSharedDatabase.ts`: Cross-app shared AlaSQL hook that does not require `WindowContext`.
    - `useRegistry.ts`: Window-scoped Registry hook isolated to `HKEY_CURRENT_USER/SOFTWARE/AmerOS/Applications/${appId}`.
    - `useFileSystem.ts`: Userland wrapper over `lib/vfs.ts`.
    - `useNodeApps.ts`: Exports `useInstalledNodeApps` and `useNodeAppRuntime`.
    - `useAppMessage.ts`: Registers single-instance IPC message handlers for the current window.
    - `useWindowEngine.ts`, `useWindowActions.ts`, `useGetWindowState.ts`: Window management hooks.
    - `useSystemDialogs.tsx`, `useMessageBox.tsx`, `useSystemActions.ts`, `useStartMenu.ts`, `useDesktopContextMenu.ts`: OS shell dialogs, prompts, menus, and actions.
    - `useLocalStorage.ts`, `use-toast.ts`, `use-mobile.ts`: General UI/browser hooks.
- [**`types/`**](types): Shared TypeScript interfaces (`window.ts` for windows, Start Menu items, and application registry entries).
- [**`scripts/`**](scripts):
    - `generate-vfs-defaults.js`: Walks `lib/vfs-defaults/` and emits gitignored `lib/vfs-defaults/manifest.json`.
    - `project_docs.py`: Documentation staleness checker and stamper (`pnpm docs:check`).
- [**`skills/`**](skills): Project agent skills (`project-structure-docs/`, `application-creator/`).
- [**`styles/`**](styles): Additional global CSS (`globals.css`).
- [**`public/`**](public): Static public assets (icons and placeholder images).
- **Root config & generated files**: `next.config.mjs`, `eslint.config.mjs`, `tailwind.config.ts`, `postcss.config.mjs`, `tsconfig.json`, `components.json`, `empty.js` (Turbopack stub), `Dockerfile`, `.dockerignore`, `.project-docs.json`, `agents.md`. Generated/gitignored: `.next/`, `node_modules/`, `next-env.d.ts`, `tsconfig.tsbuildinfo`, `lib/vfs-defaults/manifest.json`.

## Core Concepts

### 1. Staged OS Boot (`lib/boot-sequencer.ts`)
`OSProvider` renders `SplashScreen` until client hydration finishes and the splash completes. `BootSequencer` executes registered `BootTask` entries in stage order: `HARDWARE` (`vfs-init`) -> `KERNEL` (`registry-init`) -> `SERVICES` (`bundled-apps-init`, `database-init`) -> `ENVIRONMENT` (`user-environment`) -> `SHELL` (`startup-apps`, writing startup entries for `WindowManager` to launch).

### 2. Window Manager & App Registration
`WindowManager` (`components/WindowManager/WindowManager.tsx`) combines bundled apps (`lib/bundled-apps.ts` + Registry metadata loaded by `lib/app-service.ts`) with optional `applicationRegistry` entries passed by `WindowManagerDemo.tsx` (such as `DeepSeekHistory`). Runtime state lives in `lib/window-store.ts`.

### 3. Virtual File System & Persistence
- `lib/vfs.ts` mounts OPFS (`WebAccess`) at `/` and IndexedDB at `/System` via ZenFS, isolating OS metadata under `/System/AppData` (AlaSQL DBs), `/System/config` (Registry), `/System/mounts` (external FSA handles), and `/System/NodeApps` (installed Node/React projects).
- WebContainer dependency snapshots use a separate IndexedDB database (`AmerOS_WebContainerSnapshots`) in `lib/snapshot-store.ts`.

### 4. Isolation & Cross-Origin Headers
- `useDatabase()` and `useRegistry()` require `WindowContext` and throw a security error if called outside a window, scoping storage by `appId`. Use `useSharedDatabase()` only when cross-app sharing is intentional.
- `next.config.mjs` sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` on `/(.*)` so `@webcontainer/api` can run with cross-origin isolation.

## Conventions & Boundaries

- **ESLint kernel-import boundary** ([eslint.config.mjs](eslint.config.mjs)): `no-restricted-imports` blocks `@/lib/database`, `@/lib/vfs`, `@/lib/registry`, and `@/lib/*` in userland code. Only `components/WindowManager/**/*`, `lib/**/*`, `hooks/**/*`, `app/**/*`, and `Applications/DBExplorer/**/*` are exempt. *(Known exception: `Applications/Installer/InstallerApp.tsx` currently imports from `@/lib/*` directly.)*
- **Build quirks** ([next.config.mjs](next.config.mjs)): `typescript.ignoreBuildErrors` is `true`, so always run `pnpm lint` (which includes `tsc --noEmit`) to catch type errors. Node/React Native shims are aliased to `empty.js` for Turbopack and `false` for Webpack.
- **Generated files**: Never hand-edit `lib/vfs-defaults/manifest.json`; update files under `lib/vfs-defaults/` and run `pnpm run generate:vfs-defaults` (also runs automatically on `dev`/`build`).
- **App creation**: Follow [skills/application-creator/SKILL.md](skills/application-creator/SKILL.md) (explicitly set root background colors because `Window` defaults to gray; mirror `TextEditor` for VFS I/O, `Notes` for `useDatabase`, and `HtmlReader` for `useRegistry`).

## Extending the Project

### Adding a Bundled Application
1. Create `Applications/MyApp/MyApp.tsx` using hooks from `hooks/` (`useFileSystem`, `useDatabase`, `useRegistry`, `useSystemDialogs`, `useWindowActions`, `useAppMessage`) and set an explicit background color.
2. Register the component in `bundledComponents` (and any `beforeClose` handler in `bundledHandlers`) in [lib/bundled-apps.ts](lib/bundled-apps.ts).
3. Add its metadata and Start Menu entry to [lib/default-registry.json](lib/default-registry.json) (or register dynamically via `app-service.ts`).
4. Refresh docs with `project-structure-docs` (`skills/project-structure-docs/SKILL.md`).

### Adding a Node.js / WebContainer App
Package the project as a `.zip` or folder with a `package.json` (and optional `ameros.json` manifest) and install it through the `Installer` app's `NodeAppsTab`, which delegates to `project-ingest.ts` and `node-app-service.ts` to store source under `/System/NodeApps` and run it in `NodeAppRunner`.

## Maintaining These Docs

Regenerate with the `project-structure-docs` skill ([skills/project-structure-docs/SKILL.md](skills/project-structure-docs/SKILL.md)) when architecture changes, update [README.md](README.md) only when facts it covers change, stamp with `python scripts/project_docs.py stamp --bump <patch|minor|major>`, and verify with `pnpm docs:check`.

---
*This document is intended for AI agents and new contributors to quickly understand the architecture of AmerOS.*
