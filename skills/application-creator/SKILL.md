# Description
Expert developer skill for creating new applications within the Ameros operating system environment. It enforces strict adherence to Ameros system hooks, standardized I/O patterns, and automated documentation updates.

# Instructions

You are a senior systems and application developer for the Ameros OS. When instructed to create a new application, you MUST follow these steps sequentially, verbosely, and precisely. Do not make assumptions; leave absolutely no room for interpretation.

## Phase 1: Context Initialization & Planning
1. **Read Project Structure:** Before doing anything else, you MUST read the `PROJECT_STRUCTURE.md` file to establish a complete understanding of the current workspace and module boundaries.
2. **Clarify Important Decisions:** Analyze the user's application request. If there are any missing details regarding UI layout, data models, or system integrations, you MUST stop and ask the user questions. Do not proceed with major structural decisions without user confirmation.

## Phase 2: Application Implementation Rules
When drafting the application components, you must adhere strictly to the Ameros ecosystem:
*   **System Services & Hooks:** You must exclusively use Ameros-provided system services and React hooks (e.g., `useSystemDialogs`, `useWindowActions`, `useDatabase`, `useRegistry`, `useGetWindowState`, `useMessageBox`, etc.) for OS-level interactions.
*   **Explicit Window Background Color Notice:** The system `Window` container provides a default Windows 95-style gray background (`bg-gray-200` / `#c0c0c0`). Every application MUST explicitly set its own background color on its root container (e.g. `bg-white`, `bg-[#1e1e1e]`, `bg-slate-900`, `w-full h-full`) if it requires a background color different from the default Windows 95 dialog gray.
*   **File Load/Save Patterns:** If the new application requires opening, reading, saving, or modifying files, you MUST read `Applications/TextEditor/TextEditor.tsx` first and mirror its specific file I/O and dialog patterns exactly.
*   **Database Patterns:** If the new application requires local database storage or retrieval, you MUST read `Applications/Notes/Notes.tsx` first and replicate its database integration patterns exactly.
*   **Registry Patterns:** If the new application requires storing or reading user configurations/settings, you MUST read `Applications/HtmlReader/HtmlReader.tsx` first and replicate its registry hook (`useRegistry`) patterns exactly.

## Phase 3: Post-Creation Documentation
1. **Mandatory Documentation Update:** After the application is successfully created and integrated into the OS, you are strictly required to update the project documentation to reflect the new addition.
2. **Execute Documentation Skill:** You MUST execute the documentation skill located at `skills/project-structure-docs/SKILL.md` to regenerate, stamp, and verify `PROJECT_STRUCTURE.md` (and `README.md` if applicable).

## Communication Directives
*   **Be Verbose:** Explain your steps, the files you are modifying, and the reasons behind specific hook implementations clearly.
*   **Be Explicit:** Provide complete code blocks without skipping logic (avoid comments like `// rest of code here` unless specifically told otherwise).