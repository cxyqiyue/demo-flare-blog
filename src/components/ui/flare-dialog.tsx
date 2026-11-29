import { X } from "lucide-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { isTopFlareDialog, registerFlareDialog } from "./flare-dialog-stack";

interface FlareDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  busy?: boolean;
  className?: string;
  classNames?: Partial<Record<"overlay" | "header" | "title" | "description" | "closeButton" | "content", string>>;
  initialFocusRef?: RefObject<HTMLElement | null>;
  children?: ReactNode;
}

const ParentDialogContext = createContext<RefObject<HTMLDivElement | null> | null>(null);

export function FlareDialog({
  open,
  onClose,
  title,
  description,
  busy = false,
  className,
  classNames,
  initialFocusRef,
  children,
}: FlareDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const parentPanelRef = useContext(ParentDialogContext);
  const titleId = useId();
  const descriptionId = useId();
  const closeRef = useRef(onClose);
  const busyRef = useRef(busy);
  closeRef.current = onClose;
  busyRef.current = busy;

  useEffect(() => {
    const panel = panelRef.current;
    const overlay = overlayRef.current;
    if (!open || !panel || !overlay) return;
    return registerFlareDialog({
      overlay,
      panel,
      parentPanel: parentPanelRef?.current ?? null,
      initialFocus: initialFocusRef?.current,
    });
  }, [open, initialFocusRef, parentPanelRef]);

  const dismiss = () => {
    if (isTopFlareDialog(panelRef.current) && !busyRef.current) closeRef.current();
  };

  if (!open) return null;
  return (
    <ParentDialogContext.Provider value={panelRef}>
      {createPortal(
        <div
          ref={overlayRef}
          className={cn(
            "fixed inset-0 z-100 flex items-center justify-center overflow-y-auto bg-black/40 p-3 backdrop-blur-sm sm:p-6",
            classNames?.overlay,
          )}
          onClick={(event) => {
            event.stopPropagation();
            if (event.target === event.currentTarget) dismiss();
          }}
          onKeyDown={(event) => {
            // A portaled popover owns its keyboard handling, including its
            // native window listener. Do not intercept that event on its way up.
            const target = event.target;
            if (target instanceof Element && target.closest("[data-flare-popover]")) return;
            event.stopPropagation();
            const panel = panelRef.current;
            if (!isTopFlareDialog(panel) || !panel || event.defaultPrevented) return;
            if (!(target instanceof Node) || !panel.contains(target)) return;
            if (event.key === "Escape") {
              event.preventDefault();
              dismiss();
              return;
            }
            if (event.key !== "Tab") return;
            const controls = Array.from(
              panel.querySelectorAll<HTMLElement>(
                "a[href],button,input,textarea,select,[tabindex]",
              ),
            ).filter((element) =>
              element.tabIndex >= 0 &&
              !element.matches(":disabled") &&
              !element.closest("[inert], [hidden]") &&
              getComputedStyle(element).visibility !== "hidden" &&
              element.getClientRects().length > 0,
            );
            const first = controls[0];
            const last = controls.at(-1);
            if (!first) {
              event.preventDefault();
              panel.focus();
            } else if (
              event.shiftKey &&
              (document.activeElement === first || document.activeElement === panel)
            ) {
              event.preventDefault();
              last?.focus();
            } else if (
              !event.shiftKey &&
              (document.activeElement === last || document.activeElement === panel)
            ) {
              event.preventDefault();
              first.focus();
            }
          }}
        >
          <div
            ref={panelRef}
            data-flare-dialog="true"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descriptionId : undefined}
            aria-busy={busy}
            tabIndex={-1}
            className={cn(
              "flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-border bg-card font-sans text-foreground shadow-2xl outline-none",
              className,
            )}
          >
            <header className={cn("flex shrink-0 items-start justify-between gap-3 border-b border-border/60 p-4 sm:px-6 sm:py-5", classNames?.header)}>
              <div className="min-w-0 space-y-2">
                <h2
                  id={titleId}
                  className={cn("break-words text-xl font-semibold leading-7", classNames?.title)}
                >
                  {title}
                </h2>
                {description ? (
                  <p
                    id={descriptionId}
                    className={cn("break-words text-sm leading-6 text-muted-foreground", classNames?.description)}
                  >
                    {description}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={dismiss}
                disabled={busy}
                aria-label={m.common_close()}
                className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40", classNames?.closeButton)}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </header>
            <div className={cn("min-h-0 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6", classNames?.content)}>
              {children}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </ParentDialogContext.Provider>
  );
}
