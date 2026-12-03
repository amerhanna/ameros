# AmerOS

AmerOS is a React-based (Next.js) web application that simulates a desktop operating system. It features a window manager, a virtual file system (VFS), an OS-level database service, a system registry, and a suite of "Applications".

> **Doc Version:** 2.1.3
> **Last Updated:** 2026-12-01 00:38 (+02:00)
> **Architecture Hash:** `sha256:f4691c204972f731`

## Documentation
- [**Project Structure**](file:///c:/dev/personal/ameros/PROJECT_STRUCTURE.md): A detailed guide for developers and AI agents to understand the architecture.

## Getting Started

1.  Clone the repository.
2.  Install dependencies: `pnpm install`
3.  Run the development server: `pnpm dev`
4.  Open `http://localhost:3000` in your browser.

## Built With
- **Next.js**: Framework for building the OS.
- **Tailwind CSS**: Styling and layout.
- **Radix UI** / **Shadcn UI**: Accessible components primitives.
- **Lucide React**: Icons.
- **AlaSQL**: Application-bound relational database layer.
- **IndexedDB**: Persistent storage for the Virtual File System.
- **@zenfs/core & @zenfs/dom**: File system abstraction for VFS.
- **@zip.js/zip.js**: ZIP file handling.
- **docx-preview & jszip**: Word document preview functionality and project archive parsing.
- **@webcontainer/api**: In-browser Node.js & React application runtime with IndexedDB dependency snapshot caching.
