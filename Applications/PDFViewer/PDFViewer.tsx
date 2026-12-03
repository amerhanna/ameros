"use client";

import { useState, useEffect } from "react";
import { useFileSystem } from "@/hooks/useFileSystem";
import { toast } from "sonner";

interface PDFViewerProps {
  filePath?: string;
  url?: string; // Support for web URLs as well, though emphasis is on VFS
}

export default function PDFViewer({ filePath, url }: PDFViewerProps) {
  const fs = useFileSystem();
  const [pdfUrl, setPdfUrl] = useState<string | null>(url || null);
  const [isLoading, setIsLoading] = useState(!!filePath && !url);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!filePath) return;

    let cancelled = false;
    let objectUrl: string | null = null;

    const loadPdf = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const content = await fs.readFile(filePath);
        if (cancelled) return;

        // Convert to Blob with proper PDF MIME type for the browser to handle it correctly
        const blob = new Blob([content], { type: "application/pdf" });
        const nextUrl = URL.createObjectURL(blob);

        if (cancelled) {
          URL.revokeObjectURL(nextUrl);
          return;
        }

        objectUrl = nextUrl;
        setPdfUrl(nextUrl);
      } catch (err) {
        if (cancelled) return;
        console.error("Failed to load PDF:", err);
        setError("Failed to load PDF file. Please ensure the file exists and is a valid PDF.");
        toast.error("Failed to load PDF file.");
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    loadPdf();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [filePath, fs]);

  if (!filePath && !url) {
    return (
      <div className="flex items-center justify-center h-full bg-slate-100 text-slate-500 italic">
        No PDF source provided.
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-full bg-slate-50 p-6 text-center">
        <div className="text-red-500 text-4xl mb-4">⚠️</div>
        <div className="text-slate-800 font-medium mb-2">{error}</div>
        <div className="text-slate-500 text-sm">{filePath}</div>
      </div>
    );
  }

  return (
    <div className="w-full h-full bg-slate-300 flex flex-col relative overflow-hidden">
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-100/80 z-10">
          <div className="flex flex-col items-center">
            <div className="w-8 h-8 border-4 border-slate-400 border-t-slate-800 rounded-full animate-spin mb-3"></div>
            <span className="text-sm text-slate-600 font-medium">Loading PDF...</span>
          </div>
        </div>
      )}
      
      {pdfUrl && (
        <iframe
          src={pdfUrl}
          className="w-full h-full border-none bg-white shadow-inner"
          title={`PDF Viewer - ${filePath || url}`}
          {...(!filePath && url && /^https?:\/\//i.test(url)
            ? ({ credentialless: true } as Record<string, unknown>)
            : {})}
        />
      )}
    </div>
  );
}
