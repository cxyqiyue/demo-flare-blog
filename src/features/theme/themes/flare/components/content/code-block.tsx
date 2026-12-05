import { Check, Copy } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { m } from "@/paraglide/messages";

// Map short codes to display labels
const LANGUAGE_MAP: Record<string, string> = {
  ts: "TypeScript",
  typescript: "TypeScript",
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JSX",
  tsx: "TSX",
  py: "Python",
  python: "Python",
  rb: "Ruby",
  ruby: "Ruby",
  go: "Go",
  rs: "Rust",
  rust: "Rust",
  java: "Java",
  cpp: "C++",
  c: "C",
  php: "PHP",
  css: "CSS",
  html: "HTML",
  json: "JSON",
  yaml: "YAML",
  xml: "XML",
  sql: "SQL",
  sh: "Shell",
  bash: "Bash",
  md: "Markdown",
};

interface CodeBlockProps {
  code: string;
  language: string | null;
  highlightedHtml?: string;
}

type CopyStatus = "success" | "failure" | null;

export const CodeBlock = memo(
  ({ code, language, highlightedHtml }: CodeBlockProps) => {
    const [copyStatus, setCopyStatus] = useState<CopyStatus>(null);
    const mountedRef = useRef(true);
    const copyRequestRef = useRef(0);
    const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        copyRequestRef.current++;
        if (feedbackTimerRef.current !== null) {
          clearTimeout(feedbackTimerRef.current);
          feedbackTimerRef.current = null;
        }
      };
    }, []);

    // Helper to get display label
    const normalizedLanguage = language?.toLowerCase();
    const displayLanguage = normalizedLanguage
      ? normalizedLanguage === "text" || normalizedLanguage === "txt"
        ? m.common_plain_text()
        : LANGUAGE_MAP[normalizedLanguage] || language
      : m.common_plain_text();

    const handleCopy = async () => {
      const requestId = ++copyRequestRef.current;
      if (feedbackTimerRef.current !== null) {
        clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
      setCopyStatus(null);

      let nextStatus: Exclude<CopyStatus, null>;
      try {
        await navigator.clipboard.writeText(code);
        nextStatus = "success";
      } catch {
        nextStatus = "failure";
      }

      if (!mountedRef.current || requestId !== copyRequestRef.current) return;
      setCopyStatus(nextStatus);
      feedbackTimerRef.current = setTimeout(
        () => {
          feedbackTimerRef.current = null;
          if (mountedRef.current && requestId === copyRequestRef.current) {
            setCopyStatus(null);
          }
        },
        nextStatus === "success" ? 2000 : 5000,
      );
    };

    return (
      <div className="my-6 group relative min-w-0 max-w-full">
        <div className="relative rounded-xl overflow-hidden border border-border/60 bg-muted/25">
          {/* Minimal Header */}
          <div className="flex items-center justify-between px-4 py-2 border-b border-zinc-200/10 dark:border-zinc-800/10 bg-zinc-100 dark:bg-zinc-800 select-none rounded-t-sm">
            <div className="flex items-center gap-4">
              <span className="text-xs font-mono font-medium text-muted-foreground/80">
                {displayLanguage}
              </span>
            </div>

            <div
              className="min-w-0 flex-1 px-2 text-right text-xs text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              {copyStatus === "success"
                ? m.common_copied()
                : copyStatus === "failure"
                  ? m.flare_copy_failed()
                  : null}
            </div>

            <button
              type="button"
              onClick={handleCopy}
              aria-label={m.common_copy_code()}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {copyStatus === "success" ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <Copy size={16} aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Code Area */}
          <div className="relative p-0 overflow-x-auto custom-scrollbar rounded-b-sm">
            <div className="text-sm font-mono leading-relaxed transition-opacity duration-300">
              {highlightedHtml ? (
                <div
                  className="[&>pre]:p-6 [&>pre]:m-0 [&>pre]:min-w-full [&>pre]:w-fit [&>pre]:rounded-b-sm [&>pre>code]:p-0"
                  dangerouslySetInnerHTML={{ __html: highlightedHtml }}
                />
              ) : (
                <pre className="m-0 w-fit min-w-full whitespace-pre p-4 sm:p-6">
                  <code>{code}</code>
                </pre>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  },
);
