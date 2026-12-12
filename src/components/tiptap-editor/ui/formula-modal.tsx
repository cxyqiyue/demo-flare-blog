import { ClientOnly } from "@tanstack/react-router";
import katex from "katex";
import { Sigma, SquareFunction, X } from "lucide-react";
import type React from "react";
import { memo, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDelayUnmount } from "@/hooks/use-delay-unmount";
import { useDialogLifecycle } from "@/hooks/use-dialog-lifecycle";
import { isFlare } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";

export type FormulaMode = "inline" | "block";

export interface FormulaModalPayload {
  latex: string;
  pos: number;
  type: FormulaMode;
}

interface FormulaModalProps {
  isOpen: boolean;
  mode: FormulaMode;
  initialLatex: string;
  /** When editing existing node: { pos, type }. When inserting: null. */
  editContext: { pos: number; type: FormulaMode } | null;
  onClose: () => void;
  onApply: (
    latex: string,
    mode: FormulaMode,
    editContext: FormulaModalProps["editContext"],
  ) => void;
}

function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debouncedValue;
}

const FormulaModalInternal: React.FC<FormulaModalProps> = ({
  isOpen,
  mode,
  initialLatex,
  editContext,
  onClose,
  onApply,
}) => {
  const shouldRender = useDelayUnmount(isOpen, 300);
  const [latex, setLatex] = useState(initialLatex);
  const [activeMode, setActiveMode] = useState<FormulaMode>(mode);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const inputId = useId();
  const previewId = useId();
  const errorId = useId();

  useDialogLifecycle(
    isFlare && isOpen && shouldRender,
    panelRef,
    onClose,
    inputRef,
  );

  const debouncedLatex = useDebounce(latex, 200);

  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    if (!debouncedLatex.trim()) {
      setPreviewHtml(null);
      setPreviewError(null);
      return;
    }
    try {
      const html = katex.renderToString(debouncedLatex, {
        throwOnError: true,
        displayMode: activeMode === "block",
      });
      setPreviewHtml(html);
      setPreviewError(null);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : String(err));
      setPreviewHtml(null);
    }
  }, [debouncedLatex, activeMode]);

  useEffect(() => {
    if (isOpen) {
      setLatex(initialLatex);
      setActiveMode(mode);
      setPreviewError(null);
      setPreviewHtml(null);
      if (!isFlare) requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen, initialLatex, mode]);

  useEffect(() => {
    if (isFlare || !isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isFlare && e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
      if (!isFlare && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        if (latex.trim()) onApply(latex.trim(), activeMode, editContext);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, latex, activeMode, editContext, onClose, onApply]);

  const handleApply = useCallback(() => {
    if (isFlare && !isOpen) return;
    const trimmed = latex.trim();
    if (trimmed) onApply(trimmed, activeMode, editContext);
  }, [isOpen, latex, activeMode, editContext, onApply]);

  if (!shouldRender) return null;

  const Icon = activeMode === "inline" ? Sigma : SquareFunction;
  const Title = isFlare ? "h2" : "span";
  const PreviewLabel = isFlare ? "div" : "label";

  return createPortal(
    <div
      className={`${isFlare ? "fixed inset-0 z-100 flex items-center justify-center p-4 md:p-6" : "fixed inset-0 z-100 flex items-end sm:items-center justify-center p-0 sm:p-4 md:p-6"} transition-all duration-300 ease-out ${
        isOpen
          ? "opacity-100 pointer-events-auto"
          : "opacity-0 pointer-events-none"
      }`}
    >
      <div
        className={
          isFlare
            ? "absolute inset-0 bg-black/40 backdrop-blur-sm"
            : "absolute inset-0 bg-background/80 backdrop-blur-sm"
        }
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role={isFlare ? "dialog" : undefined}
        aria-modal={isFlare ? true : undefined}
        aria-labelledby={isFlare ? titleId : undefined}
        aria-hidden={isFlare ? !isOpen : undefined}
        inert={isFlare ? !isOpen : undefined}
        tabIndex={isFlare ? -1 : undefined}
        onKeyDown={
          isFlare
            ? (event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  handleApply();
                }
              }
            : undefined
        }
        className={`${isFlare ? "relative flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card font-sans text-foreground shadow-2xl outline-none" : "relative w-full sm:max-w-2xl bg-background border border-border shadow-2xl flex flex-col overflow-hidden rounded-t-xl sm:rounded-none max-h-[90vh] sm:max-h-[85vh]"} transition-all duration-300 ease-out transform ${
          isOpen
            ? "translate-y-0 scale-100 opacity-100"
            : "translate-y-4 scale-[0.98] opacity-0"
        }`}
      >
        <div
          className={
            isFlare
              ? "flex shrink-0 items-start justify-between gap-3 border-b border-border/60 p-4 sm:px-6 sm:py-5"
              : "flex justify-between items-start sm:items-center gap-2 p-4 sm:p-6 border-b border-border/50 bg-muted/5 shrink-0"
          }
        >
          <div
            className={
              isFlare
                ? "flex min-w-0 flex-1 flex-wrap items-center gap-3"
                : "flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0"
            }
          >
            <div
              className={
                isFlare
                  ? "flex min-w-0 items-center gap-3"
                  : "flex items-center gap-3"
              }
            >
              <div
                className={
                  isFlare
                    ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
                    : "flex items-center justify-center w-8 h-8 shrink-0 border border-border bg-background text-foreground"
                }
              >
                <Icon size={14} />
              </div>
              <div className="flex flex-col min-w-0">
                {!isFlare && (
                  <span className="text-xs uppercase tracking-widest font-mono text-muted-foreground leading-none mb-0.5">
                    FORMULA
                  </span>
                )}
                <Title
                  id={isFlare ? titleId : undefined}
                  className={
                    isFlare
                      ? "break-words text-xl font-semibold leading-7"
                      : "text-base font-bold font-mono tracking-wider text-foreground uppercase truncate"
                  }
                >
                  {editContext
                    ? m.editor_formula_edit()
                    : m.editor_formula_insert()}
                </Title>
              </div>
            </div>
            <div
              className={
                isFlare
                  ? "flex flex-wrap gap-1 rounded-xl bg-muted/50 p-1"
                  : "flex gap-1"
              }
            >
              <button
                type="button"
                onClick={() => setActiveMode("inline")}
                aria-pressed={isFlare ? activeMode === "inline" : undefined}
                className={`${isFlare ? "min-h-11 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary" : "px-2 py-1 text-xs font-mono uppercase transition-colors"} ${
                  activeMode === "inline"
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/20"
                }`}
              >
                {m.editor_formula_inline()}
              </button>
              <button
                type="button"
                onClick={() => setActiveMode("block")}
                aria-pressed={isFlare ? activeMode === "block" : undefined}
                className={`${isFlare ? "min-h-11 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary" : "px-2 py-1 text-xs font-mono uppercase transition-colors"} ${
                  activeMode === "block"
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/20"
                }`}
              >
                {m.editor_formula_block()}
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isFlare ? m.common_close() : undefined}
            className={
              isFlare
                ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
                : "p-2 shrink-0 text-muted-foreground hover:text-foreground transition-colors hover:bg-muted/10 -m-2"
            }
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex flex-col md:flex-row flex-1 min-h-0 p-4 sm:p-6 gap-4 md:gap-6 overflow-auto">
          <div className="flex flex-col min-w-0 shrink-0 md:flex-1">
            <label
              htmlFor={isFlare ? inputId : undefined}
              className={
                isFlare
                  ? "mb-2 text-sm font-medium"
                  : "text-xs uppercase tracking-widest font-mono text-muted-foreground mb-2"
              }
            >
              LaTeX
            </label>
            <textarea
              ref={inputRef}
              id={isFlare ? inputId : undefined}
              aria-invalid={isFlare && previewError ? true : undefined}
              aria-describedby={isFlare && previewError ? errorId : undefined}
              value={latex}
              onChange={(e) => setLatex(e.target.value)}
              placeholder={m.editor_formula_placeholder()}
              className={
                isFlare
                  ? "min-h-32 w-full min-w-0 resize-y rounded-xl border border-border bg-card p-3 font-mono text-base leading-7 text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:text-sm"
                  : "w-full min-h-25 sm:min-h-30 p-3 sm:p-4 font-mono text-base bg-transparent border border-border text-foreground focus:border-foreground focus:outline-none resize-y placeholder:text-muted-foreground/40"
              }
              spellCheck={false}
            />
          </div>
          <div className="flex flex-col min-w-0 shrink-0 md:flex-1 md:border-l md:border-border/50 md:pl-6">
            <PreviewLabel
              id={isFlare ? previewId : undefined}
              className={
                isFlare
                  ? "mb-2 text-sm font-medium"
                  : "text-xs uppercase tracking-widest font-mono text-muted-foreground mb-2"
              }
            >
              {m.editor_formula_preview()}
            </PreviewLabel>
            <div
              role={isFlare ? "region" : undefined}
              aria-labelledby={isFlare ? previewId : undefined}
              className={`${isFlare ? "flex min-h-32 items-center justify-center overflow-auto rounded-xl border border-border p-4 text-base leading-7" : "min-h-20 sm:min-h-30 p-3 sm:p-4 border border-border flex items-center justify-center overflow-auto"} ${
                previewError ? "bg-destructive/5" : "bg-muted/5"
              }`}
            >
              {previewError ? (
                <p
                  id={isFlare ? errorId : undefined}
                  role={isFlare ? "alert" : undefined}
                  className={
                    isFlare
                      ? "break-words text-center text-sm leading-6 text-destructive"
                      : "text-sm font-mono text-destructive wrap-break-word text-center"
                  }
                >
                  {previewError}
                </p>
              ) : previewHtml ? (
                <div
                  className="katex-preview [&_.katex]:text-inherit overflow-x-auto max-w-full"
                  dangerouslySetInnerHTML={{ __html: previewHtml }}
                />
              ) : (
                <p
                  className={
                    isFlare
                      ? "text-sm leading-6 text-muted-foreground"
                      : "text-sm font-mono text-muted-foreground/50"
                  }
                >
                  {m.editor_formula_preview_empty()}
                </p>
              )}
            </div>
          </div>
        </div>

        <div
          className={
            isFlare
              ? "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border/60 p-4 sm:px-6"
              : "flex items-center justify-end gap-0 border-t border-border/50 shrink-0"
          }
        >
          <span
            className={
              isFlare
                ? "mr-auto hidden text-sm text-muted-foreground sm:inline"
                : "hidden sm:inline px-4 text-xs font-mono text-muted-foreground/60"
            }
          >
            {m.editor_formula_shortcut()}
          </span>
          <button
            type="button"
            onClick={onClose}
            className={
              isFlare
                ? "min-h-11 rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                : "flex-1 px-4 sm:px-6 py-3 sm:py-4 text-xs font-mono font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground hover:bg-muted/10 transition-colors border-r border-border/50 active:bg-muted/20"
            }
          >
            {isFlare
              ? m.editor_formula_cancel()
              : `[ ${m.editor_formula_cancel()} ]`}
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={!latex.trim()}
            className={
              isFlare
                ? "min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground"
                : "flex-1 px-4 sm:px-6 py-3 sm:py-4 text-xs font-mono font-bold uppercase tracking-widest text-foreground hover:bg-foreground hover:text-background transition-all disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-foreground active:bg-foreground/90"
            }
          >
            {isFlare
              ? m.editor_formula_apply()
              : `[ ${m.editor_formula_apply()} ]`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export const FormulaModal: React.FC<FormulaModalProps> = memo((props) => (
  <ClientOnly>
    <FormulaModalInternal {...props} />
  </ClientOnly>
));
