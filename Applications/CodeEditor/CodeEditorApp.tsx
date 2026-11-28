"use client";

import { useState, useEffect, useCallback } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import { useWindowActions } from "@/hooks/useWindowActions";
import { useSystemDialogs } from "@/hooks/useSystemDialogs";
import { useAppMessage } from "@/hooks/useAppMessage";
import { useFileSystem } from "@/hooks/useFileSystem";
import { toast } from "sonner";
import { X, Plus, FileCode, FolderOpen, FilePlus } from "lucide-react";

interface TabItem {
  id: string;
  filePath?: string;
  title: string;
  content: string;
  savedContent: string;
  isDirty: boolean;
  language: string;
}

interface CodeEditorProps {
  filePath?: string;
  initialContent?: string;
}

function getLanguageExtension(filename?: string) {
  if (!filename) return [javascript({ jsx: true, typescript: true })];
  const ext = filename.split(".").pop()?.toLowerCase();

  switch (ext) {
    case "js":
    case "jsx":
      return [javascript({ jsx: true })];
    case "ts":
    case "tsx":
      return [javascript({ jsx: true, typescript: true })];
    case "json":
      return [json()];
    case "css":
      return [css()];
    case "html":
    case "htm":
    case "xml":
    case "svg":
      return [html()];
    case "md":
    case "markdown":
      return [markdown()];
    case "py":
      return [python()];
    case "sql":
      return [sql()];
    default:
      return [javascript({ jsx: true, typescript: true })];
  }
}

function getLanguageName(filename?: string): string {
  if (!filename) return "Plain Text";
  const ext = filename.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "js":
      return "JavaScript";
    case "jsx":
      return "JavaScript React";
    case "ts":
      return "TypeScript";
    case "tsx":
      return "TypeScript React";
    case "json":
      return "JSON";
    case "css":
      return "CSS";
    case "html":
    case "htm":
      return "HTML";
    case "xml":
    case "svg":
      return "XML";
    case "md":
    case "markdown":
      return "Markdown";
    case "py":
      return "Python";
    case "sql":
      return "SQL";
    default:
      return ext ? ext.toUpperCase() : "Plain Text";
  }
}

export default function CodeEditorApp({ filePath: initialFilePath, initialContent }: CodeEditorProps) {
  const fs = useFileSystem();
  const { setMenuBar, setTitle, close } = useWindowActions();
  const { showOpenFileDialog, showSaveFileDialog } = useSystemDialogs();
  
  const [tabs, setTabs] = useState<TabItem[]>(() => {
    if (initialFilePath && initialContent !== undefined) {
      const fileName = initialFilePath.split("/").pop() || "Untitled";
      return [
        {
          id: "tab-initial",
          filePath: initialFilePath,
          title: fileName,
          content: initialContent,
          savedContent: initialContent,
          isDirty: false,
          language: getLanguageName(initialFilePath),
        },
      ];
    }
    if (!initialFilePath) {
      return [
        {
          id: "tab-initial",
          title: "Untitled",
          content: "",
          savedContent: "",
          isDirty: false,
          language: "Plain Text",
        },
      ];
    }
    return [];
  });
  const [activeTabId, setActiveTabId] = useState<string | null>(() => {
    if (initialFilePath && initialContent !== undefined) return "tab-initial";
    if (!initialFilePath) return "tab-initial";
    return null;
  });
  const [wordWrap, setWordWrap] = useState(true);
  const [isDarkTheme, setIsDarkTheme] = useState(true);

  const activeTab = tabs.find((t) => t.id === activeTabId);

  // Helper to add or focus tab
  const openFileInTab = useCallback(async (path: string, contentOverride?: string) => {
    setTabs((prevTabs) => {
      const existing = prevTabs.find((t) => t.filePath === path);
      if (existing) {
        setActiveTabId(existing.id);
        return prevTabs;
      }
      return prevTabs;
    });

    try {
      let fileText = contentOverride ?? "";
      if (contentOverride === undefined && path) {
        const blob = await fs.readFile(path);
        fileText = await blob.text();
      }

      const fileName = path ? path.split("/").pop() || "Untitled" : "Untitled";
      const newTab: TabItem = {
        id: `tab-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        filePath: path,
        title: fileName,
        content: fileText,
        savedContent: fileText,
        isDirty: false,
        language: getLanguageName(path),
      };

      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
    } catch (err) {
      toast.error(`Failed to open ${path}`);
      console.error(err);
    }
  }, [fs]);

  const createNewTab = useCallback(() => {
    const newTab: TabItem = {
      id: `tab-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      title: "Untitled",
      content: "",
      savedContent: "",
      isDirty: false,
      language: "Plain Text",
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  }, []);

  const closeTab = useCallback(
    (tabIdToClose: string) => {
      setTabs((prevTabs) => {
        const nextTabs = prevTabs.filter((t) => t.id !== tabIdToClose);
        if (activeTabId === tabIdToClose) {
          if (nextTabs.length > 0) {
            setActiveTabId(nextTabs[nextTabs.length - 1].id);
          } else {
            setActiveTabId(null);
          }
        }
        return nextTabs;
      });
    },
    [activeTabId]
  );

  // Initialize first tab when path given without content
  useEffect(() => {
    let active = true;
    if (initialFilePath && initialContent === undefined) {
      fs.readFile(initialFilePath)
        .then(async (blob) => {
          if (!active) return;
          const text = await blob.text();
          const fileName = initialFilePath.split("/").pop() || "Untitled";
          setTabs([
            {
              id: "tab-initial",
              filePath: initialFilePath,
              title: fileName,
              content: text,
              savedContent: text,
              isDirty: false,
              language: getLanguageName(initialFilePath),
            },
          ]);
          setActiveTabId("tab-initial");
        })
        .catch((err) => {
          if (!active) return;
          toast.error(`Failed to open ${initialFilePath}`);
          console.error(err);
        });
    }
    return () => {
      active = false;
    };
  }, [initialFilePath, initialContent, fs]);

  // IPC single instance message handler
  useAppMessage((message) => {
    if (message.type === "LAUNCH_ARGS" && message.args?.filePath) {
      openFileInTab(message.args.filePath);
      return true;
    }
    return false;
  });

  // Update window title based on active tab
  useEffect(() => {
    if (activeTab) {
      const dirtyStar = activeTab.isDirty ? "• " : "";
      setTitle(`${dirtyStar}${activeTab.title} - Code Editor`);
    } else {
      setTitle("Code Editor");
    }
  }, [activeTab, setTitle]);

  // Handle saving
  const handleSave = useCallback(async () => {
    if (!activeTab) return;

    let targetPath = activeTab.filePath;
    if (!targetPath) {
      const selected = await showSaveFileDialog();
      if (!selected) return;
      targetPath = selected;
    }

    try {
      await fs.writeFile(targetPath, activeTab.content);
      const fileName = targetPath.split("/").pop() || "Untitled";

      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? {
                ...t,
                filePath: targetPath,
                title: fileName,
                savedContent: activeTab.content,
                isDirty: false,
                language: getLanguageName(targetPath),
              }
            : t
        )
      );
      toast.success(`Saved: ${fileName}`);
    } catch (err) {
      toast.error("Failed to save file.");
      console.error(err);
    }
  }, [activeTab, fs, showSaveFileDialog]);

  const handleSaveAs = useCallback(async () => {
    if (!activeTab) return;
    const selected = await showSaveFileDialog();
    if (!selected) return;

    try {
      await fs.writeFile(selected, activeTab.content);
      const fileName = selected.split("/").pop() || "Untitled";

      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? {
                ...t,
                filePath: selected,
                title: fileName,
                savedContent: activeTab.content,
                isDirty: false,
                language: getLanguageName(selected),
              }
            : t
        )
      );
      toast.success(`Saved as: ${fileName}`);
    } catch (err) {
      toast.error("Failed to save file.");
      console.error(err);
    }
  }, [activeTab, fs, showSaveFileDialog]);

  const handleOpenFile = useCallback(async () => {
    try {
      const selectedFile = await showOpenFileDialog();
      if (selectedFile) {
        await openFileInTab(selectedFile);
      }
    } catch (err) {
      toast.error("Failed to open file.");
      console.error(err);
    }
  }, [showOpenFileDialog, openFileInTab]);

  // Set OS MenuBar
  useEffect(() => {
    setMenuBar([
      {
        type: "submenu",
        label: "File",
        items: [
          { type: "item", label: "New File", action: createNewTab },
          { type: "item", label: "Open File...", action: handleOpenFile },
          { type: "separator" },
          { type: "item", label: "Save", action: handleSave },
          { type: "item", label: "Save As...", action: handleSaveAs },
          { type: "separator" },
          {
            type: "item",
            label: "Close Tab",
            action: () => activeTabId && closeTab(activeTabId),
          },
          { type: "item", label: "Exit", action: close },
        ],
      },
      {
        type: "submenu",
        label: "View",
        items: [
          {
            type: "item",
            label: wordWrap ? "Disable Word Wrap" : "Enable Word Wrap",
            action: () => setWordWrap((prev) => !prev),
          },
          {
            type: "item",
            label: isDarkTheme ? "Light Theme" : "Dark Theme",
            action: () => setIsDarkTheme((prev) => !prev),
          },
        ],
      },
    ]);
  }, [setMenuBar, createNewTab, handleOpenFile, handleSave, handleSaveAs, activeTabId, closeTab, close, wordWrap, isDarkTheme]);

  // Content change handler
  const handleContentChange = (val: string) => {
    if (!activeTabId) return;
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTabId
          ? {
              ...t,
              content: val,
              isDirty: val !== t.savedContent,
            }
          : t
      )
    );
  };

  return (
    <div className="flex flex-col w-full h-full bg-[#1e1e1e] text-slate-100 select-none overflow-hidden font-sans">
      {/* Top Tab Bar */}
      <div className="flex items-center bg-[#181818] border-b border-[#333333] px-1 h-9 overflow-x-auto no-scrollbar shrink-0">
        <div className="flex items-center gap-1 flex-1 min-w-0">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                onClick={() => setActiveTabId(tab.id)}
                className={`group flex items-center gap-2 px-3 py-1.5 text-xs rounded-t border-t-2 cursor-pointer transition-colors max-w-[200px] shrink-0 ${
                  isActive
                    ? "bg-[#1e1e1e] text-white border-t-blue-400 border-x border-x-[#333333] font-semibold shadow-sm"
                    : "bg-[#252526] text-slate-300 border-t-transparent border-x border-x-transparent hover:bg-[#2d2d2d] hover:text-white"
                }`}
              >
                <FileCode className={`w-3.5 h-3.5 shrink-0 ${isActive ? "text-blue-400" : "text-slate-400 group-hover:text-slate-200"}`} />
                <span className="truncate flex-1 font-medium">
                  {tab.title}
                  {tab.isDirty && <span className="text-sky-400 ml-1 font-bold">•</span>}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  className="text-slate-400 hover:text-white hover:bg-[#383838] rounded p-0.5 transition-colors"
                  title="Close Tab"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>

        <button
          onClick={createNewTab}
          className="p-1.5 text-slate-300 hover:text-white hover:bg-[#2d2d2d] rounded ml-1 transition-colors"
          title="New Tab"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {/* Editor Content Area */}
      <div className="flex-1 w-full min-h-0 relative overflow-hidden bg-[#1e1e1e]">
        {activeTab ? (
          <CodeMirror
            value={activeTab.content}
            height="100%"
            theme={isDarkTheme ? oneDark : undefined}
            extensions={getLanguageExtension(activeTab.filePath)}
            onChange={handleContentChange}
            basicSetup={{
              lineNumbers: true,
              highlightActiveLineGutter: true,
              highlightSpecialChars: true,
              history: true,
              foldGutter: true,
              drawSelection: true,
              dropCursor: true,
              allowMultipleSelections: true,
              indentOnInput: true,
              syntaxHighlighting: true,
              bracketMatching: true,
              closeBrackets: true,
              autocompletion: false, // Explicitly disabled per user preference
              rectangularSelection: true,
              crosshairCursor: false,
              highlightActiveLine: true,
              highlightSelectionMatches: true,
              closeBracketsKeymap: true,
              searchKeymap: true,
              historyKeymap: true,
              foldKeymap: true,
              completionKeymap: false,
              lintKeymap: false,
            }}
            className={`h-full text-sm font-mono ${wordWrap ? "[&_.cm-line]:[break-all] [&_.cm-content]:[white-space:pre-wrap]" : ""}`}
          />
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-slate-400 gap-3">
            <FileCode className="w-12 h-12 stroke-[1.5] text-slate-500" />
            <p className="text-sm font-semibold text-slate-300">No Open Files</p>
            <div className="flex items-center gap-2">
              <button
                onClick={createNewTab}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-[#2d2d2d] hover:bg-[#383838] text-white text-xs font-medium rounded border border-[#444444] transition-colors"
              >
                <FilePlus className="w-3.5 h-3.5 text-blue-400" /> New File
              </button>
              <button
                onClick={handleOpenFile}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-[#2d2d2d] hover:bg-[#383838] text-white text-xs font-medium rounded border border-[#444444] transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" /> Open File...
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Status Bar */}
      <div className="h-6 bg-[#0066b8] text-white px-3 flex items-center justify-between text-xs font-medium shrink-0 shadow-inner">
        <div className="flex items-center gap-4 truncate">
          <span className="truncate">{activeTab?.filePath || (activeTab ? "Untitled File" : "Code Editor")}</span>
        </div>
        <div className="flex items-center gap-4 shrink-0 font-semibold tracking-wide">
          <span>{activeTab ? activeTab.language : "UTF-8"}</span>
          <span>AmerOS Code</span>
        </div>
      </div>
    </div>
  );
}
