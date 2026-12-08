import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";

/** Date-picker values are local calendar dates, with no UTC conversion. */
export function calendarDay(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match) {
    const [, year, month, day] = match.map(Number);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(12, 0, 0, 0);
    if (
      year > 0 &&
      date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
    )
      return date;
  }
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return today;
}

export function formatCalendarDay(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function monthEnd(date: Date): Date {
  const end = new Date(date);
  end.setDate(1);
  end.setMonth(end.getMonth() + 1);
  end.setDate(0);
  return end;
}

export function FlareDatePicker({
  value,
  onChange,
  className,
  id,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  id?: string;
  "aria-label"?: string;
}) {
  const uid = useId();
  const calendarId = `${uid}-calendar`;
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [focusDate, setFocusDate] = useState(() => calendarDay(value));
  const [position, setPosition] = useState({
    left: 8,
    top: 8,
    width: 332,
    maxHeight: 500,
  });
  const locale = getLocale() === "zh" ? "zh-CN" : "en-US";
  const zh = getLocale() === "zh";
  const close = (restore = true) => {
    setOpen(false);
    if (restore) trigger.current?.focus();
  };
  const show = () => {
    setFocusDate(calendarDay(value));
    setOpen(true);
  };
  const select = (date: Date) => {
    onChange(formatCalendarDay(date));
    close();
  };
  const focusDay = (date: Date) => {
    if (date.getFullYear() >= 1 && date.getFullYear() <= 9999)
      setFocusDate(date);
  };

  useEffect(() => {
    setFocusDate(calendarDay(value));
  }, [value]);
  useLayoutEffect(() => {
    if (!open) return;
    const locate = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(332, Math.max(0, window.innerWidth - 16));
      const height = popup.current?.offsetHeight || 396;
      const below = window.innerHeight - rect.bottom - 8;
      setPosition({
        left: Math.min(
          Math.max(8, rect.left),
          window.innerWidth - width - 8,
        ),
        top:
          below >= height || below >= rect.top - 8
            ? rect.bottom + 4
            : Math.max(8, rect.top - height - 4),
        width,
        maxHeight: Math.max(160, Math.max(below, rect.top - 8)),
      });
    };
    locate();
    window.addEventListener("resize", locate);
    window.addEventListener("scroll", locate, true);
    return () => {
      window.removeEventListener("resize", locate);
      window.removeEventListener("scroll", locate, true);
    };
  }, [open, focusDate]);
  useEffect(() => {
    if (open)
      popup.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
  }, [open, focusDate]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent | FocusEvent) => {
      if (
        !popup.current?.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  const changeMonth = (delta: number) => {
    const next = new Date(focusDate);
    next.setDate(1);
    next.setMonth(next.getMonth() + delta);
    next.setDate(Math.min(focusDate.getDate(), monthEnd(next).getDate()));
    focusDay(next);
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    // Grid navigation should not hijack the month/Today/Clear buttons.
    if (!(event.target as Element).closest('[role="grid"]')) return;
    if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      changeMonth(
        (event.key === "PageDown" ? 1 : -1) * (event.shiftKey ? 12 : 1),
      );
      return;
    }
    const delta = (
      {
        ArrowLeft: -1,
        ArrowRight: 1,
        ArrowUp: -7,
        ArrowDown: 7,
        Home: -focusDate.getDay(),
        End: 6 - focusDate.getDay(),
      } as Record<string, number>
    )[event.key];
    if (delta !== undefined) {
      event.preventDefault();
      const next = new Date(focusDate);
      next.setDate(next.getDate() + delta);
      focusDay(next);
    }
  };
  const start = new Date(focusDate);
  start.setDate(1);
  const firstDay = start.getDay();
  const count = monthEnd(focusDate).getDate();
  const monthTitle = focusDate.toLocaleDateString(locale, {
    year: "numeric",
    month: "long",
  });
  return (
    <>
      <button
        id={id}
        ref={trigger}
        type="button"
        aria-label={ariaLabel ?? m.common_select_date()}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? calendarId : undefined}
        className={cn(
          "flex min-h-11 w-full items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-left text-sm font-medium text-foreground shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          className,
        )}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show();
          }
        }}
      >
        <Calendar size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
        <span>{value || m.common_select_date()}</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={popup}
            id={calendarId}
            role="dialog"
            aria-label={ariaLabel ?? m.common_select_date()}
            className="fixed z-[100] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-popover p-3 text-popover-foreground shadow-xl"
            style={position}
            onKeyDown={keydown}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <button type="button" aria-label={m.pagination_prev()} onClick={() => changeMonth(-1)} className="grid size-11 place-items-center rounded-xl hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <span aria-live="polite" className="text-sm font-semibold">{monthTitle}</span>
              <button type="button" aria-label={m.pagination_next()} onClick={() => changeMonth(1)} className="grid size-11 place-items-center rounded-xl hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
            <div role="grid" aria-label={monthTitle}>
              <div role="row" className="grid grid-cols-7">
                {Array.from({ length: 7 }, (_, i) => (
                  <span key={i} role="columnheader" className="py-2 text-center text-sm text-muted-foreground" aria-label={new Date(2024, 0, 7 + i, 12).toLocaleDateString(locale, { weekday: "long" })}>
                    {new Date(2024, 0, 7 + i, 12).toLocaleDateString(locale, { weekday: "narrow" })}
                  </span>
                ))}
              </div>
              {Array.from({ length: Math.ceil((firstDay + count) / 7) }, (_, week) => (
                <div key={week} role="row" className="grid grid-cols-7">
                  {Array.from({ length: 7 }, (_, weekday) => {
                    const day = week * 7 + weekday - firstDay + 1;
                    if (day < 1 || day > count)
                      return <span key={weekday} role="gridcell" />;
                    const date = new Date(focusDate);
                    date.setDate(day);
                    const dateValue = formatCalendarDay(date);
                    const selected = value === dateValue;
                    return (
                      <span key={weekday} role="gridcell" aria-selected={selected}>
                        <button
                          type="button"
                          tabIndex={day === focusDate.getDate() ? 0 : -1}
                          aria-label={date.toLocaleDateString(locale, { dateStyle: "long" })}
                          aria-current={dateValue === formatCalendarDay(new Date()) ? "date" : undefined}
                          className={cn(
                            "grid min-h-11 w-full place-items-center rounded-xl text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                            selected ? "bg-primary text-primary-foreground" : "hover:bg-accent",
                          )}
                          onClick={() => select(date)}
                          onFocus={() => {
                            if (day !== focusDate.getDate()) setFocusDate(date);
                          }}
                        >
                          {day}
                        </button>
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="mt-3 flex justify-between gap-2 border-t border-border pt-2 text-sm">
              <button type="button" className="min-h-11 rounded-xl px-3 text-primary hover:bg-accent" onClick={() => select(calendarDay(""))}>
                {zh ? "今天" : "Today"}
              </button>
              <button type="button" className="min-h-11 rounded-xl px-3 text-muted-foreground hover:bg-accent" onClick={() => { onChange(""); close(); }}>
                {zh ? "清除日期" : "Clear date"}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
