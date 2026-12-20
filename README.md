# AmerOS

AmerOS is a Next.js and React web application that simulates a desktop operating system in the browser. It features a window manager, a ZenFS-backed virtual file system (VFS), an OS-level SQL database service, a hierarchical system registry, an in-browser Node.js runtime, and a suite of bundled desktop applications.

> **Doc Version:** 3.0.1
> **Last Updated:** 2026-12-20 18:15 (+02:00)
> **Architecture Hash:** `sha256:a7eb3aa356c8646e`
## Documentation
- [**Project Structure**](PROJECT_STRUCTURE.md): Detailed architecture map, conventions, and extension guides for developers and AI agents.

## Getting Started

1. Clone the repository.
2. Install dependencies: `pnpm install` (requires Node.js `24.x`).
3. Run the development server: `pnpm dev`
4. Open `http://localhost:3000` in your browser.

For production container builds, see [Dockerfile](Dockerfile).

## Built With
- **Next.js 16 & React 19**: App Router framework and UI runtime (`output: "standalone"` with COOP/COEP headers for WebContainer isolation).
- **Tailwind CSS & Radix UI / Shadcn UI**: Styling and accessible UI primitives (`recharts` for charts, `sonner` for toasts, `lucide-react` for icons).
- **@zenfs/core & @zenfs/dom**: Virtual File System backed by OPFS (`/`) and IndexedDB (`/System`).
- **AlaSQL**: Application-bound relational SQL database synced to `/System/AppData` in the VFS.
- **@webcontainer/api**: In-browser Node.js & React application runtime with IndexedDB dependency snapshot caching.
- **CodeMirror (`@uiw/react-codemirror`)**: Multi-language source code editor.
- **@zip.js/zip.js & jszip**: Archive operations in the VFS and project ZIP ingestion.
- **docx-preview**: Word document (`.docx`) rendering.
- **@vercel/analytics**: Web analytics integration.
