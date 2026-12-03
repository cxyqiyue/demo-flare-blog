import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import type React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";

interface DatePickerProps {
  value: string;
  onChange: (date: string) => void;
  className?: string;
}

/** A date input is a local calendar day, never a UTC timestamp. */
function parseCalendarDate(value: string): Date {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (parts) {
    const [, year, month, day] = parts.map(Number);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(12, 0, 0, 0);
    if (
      date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
    )
      return date;
  }
  return new Date();
}

const DatePicker: React.FC<DatePickerProps> = ({
  value,
  onChange,
  className = "",
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const calendarId = useId();
  const [viewDate, setViewDate] = useState(() => parseCalendarDate(value));
  const localeTag = getLocale() === "zh" ? "zh-CN" : "en-US";
  const monthLabel = viewDate.toLocaleString(localeTag, {
    month: "long",
    year: "numeric",
  });
  const daysOfWeek = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(2024, 0, 7 + index, 12);
    return {
      key: index,
      short: new Intl.DateTimeFormat(localeTag, { weekday: "narrow" }).format(
        date,
      ),
      full: new Intl.DateTimeFormat(localeTag, { weekday: "long" }).format(
        date,
      ),
    };
  });

  useEffect(() => {
    setViewDate(parseCalendarDate(value));
  }, [value]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      )
        setIsOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const changeMonth = (offset: number) => {
    setViewDate(
      new Date(viewDate.getFullYear(), viewDate.getMonth() + offset, 1, 12),
    );
  };
  const handleDayClick = (day: number) => {
    const year = String(viewDate.getFullYear()).padStart(4, "0");
    const month = String(viewDate.getMonth() + 1).padStart(2, "0");
    onChange(`${year}-${month}-${String(day).padStart(2, "0")}`);
    setIsOpen(false);
    triggerRef.current?.focus();
  };
  const renderCalendar = () => {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const firstDay = new Date(year, month, 1, 12).getDay();
    const daysInMonth = new Date(year, month + 1, 0, 12).getDate();
    const today = new Date();
    const slots = [];
    for (let i = 0; i < firstDay; i++)
      slots.push(<div key={`empty-${i}`} className="w-8 h-8" />);
    for (let day = 1; day <= daysInMonth; day++) {
      const selected =
        value ===
        `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const isToday =
        today.getDate() === day &&
        today.getMonth() === month &&
        today.getFullYear() === year;
      slots.push(
        <button
          key={day}
          type="button"
          aria-label={new Date(year, month, day, 12).toLocaleDateString(
            localeTag,
            { dateStyle: "long" },
          )}
          aria-pressed={selected}
          aria-current={isToday ? "date" : undefined}
          onClick={() => handleDayClick(day)}
          className={`w-8 h-8 text-xs font-medium flex items-center justify-center transition-all rounded-full relative ${selected ? (isFuwari ? "bg-(--fuwari-primary) text-white font-bold shadow-sm active:scale-90" : "bg-foreground text-background") : isFuwari ? "fuwari-text-50 hover:bg-(--fuwari-btn-plain-bg-hover) hover:fuwari-text-90" : "text-muted-foreground hover:text-foreground hover:bg-accent/50"} ${isToday && !selected ? "font-bold fuwari-text-90" : ""}`}
        >
          {day}
          {isToday && !selected && (
            <div
              className={`absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-px ${isFuwari ? "bg-(--fuwari-primary)" : "bg-foreground"}`}
            />
          )}
        </button>,
      );
    }
    return slots;
  };

  if (isFlare)
    return (
      <input
        type="date"
        aria-label={m.common_select_date()}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`min-h-11 w-full min-w-0 rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground focus-visible:outline-2 focus-visible:outline-primary sm:text-sm ${className}`}
      />
    );

  return (
    <div
      className={`relative ${className}`}
      ref={containerRef}
      onKeyDown={(event) => {
        if (event.key === "Escape" && isOpen) {
          event.preventDefault();
          setIsOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={m.common_select_date()}
        aria-expanded={isOpen}
        aria-controls={isOpen ? calendarId : undefined}
        onClick={() => {
          if (!isOpen) setViewDate(parseCalendarDate(value));
          setIsOpen(!isOpen);
        }}
        className={`relative w-full text-left text-sm font-light pl-9 pr-4 py-3 cursor-pointer select-none transition-all ${isFuwari ? "rounded-xl border border-(--fuwari-input-border) bg-(--fuwari-input-bg) fuwari-text-75 focus-within:border-(--fuwari-primary)/50" : "bg-transparent border-b border-border/40"} ${isOpen ? "border-(--fuwari-primary)" : "hover:border-(--fuwari-primary)/50"}`}
      >
        <CalendarIcon
          className={`absolute left-3 top-1/2 -translate-y-1/2 transition-colors w-4 h-4 ${isFuwari ? "fuwari-text-30" : isOpen ? "text-foreground" : "text-muted-foreground/50"}`}
          size={14}
          strokeWidth={1.5}
        />
        <span className={value ? "opacity-100" : "opacity-40"}>
          {value || m.common_select_date()}
        </span>
      </button>
      {isOpen && (
        <div
          id={calendarId}
          role="group"
          aria-label={monthLabel}
          className={
            isFuwari
              ? "fuwari-card-base absolute top-full left-0 z-50 mt-2 p-4 w-70 shadow-lg animate-in fade-in zoom-in-95 duration-200"
              : "absolute top-full left-0 z-50 mt-2 bg-popover border border-border/30 p-4 w-70 animate-in fade-in duration-200"
          }
        >
          <div className="flex items-center justify-between mb-4">
            <h4
              className={
                isFuwari
                  ? "text-sm font-bold fuwari-text-90"
                  : "text-sm font-serif font-medium text-foreground"
              }
            >
              {monthLabel}
            </h4>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label={m.pagination_prev()}
                onClick={() => changeMonth(-1)}
                className={`transition-colors p-1 rounded-lg active:scale-90 ${isFuwari ? "fuwari-text-50 hover:text-(--fuwari-primary) hover:bg-(--fuwari-btn-regular-bg)" : "text-muted-foreground/50 hover:text-foreground"}`}
              >
                <ChevronLeft size={14} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                aria-label={m.pagination_next()}
                onClick={() => changeMonth(1)}
                className={`transition-colors p-1 rounded-lg active:scale-90 ${isFuwari ? "fuwari-text-50 hover:text-(--fuwari-primary) hover:bg-(--fuwari-btn-regular-bg)" : "text-muted-foreground/50 hover:text-foreground"}`}
              >
                <ChevronRight size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-0.5 mb-1">
            {daysOfWeek.map((day) => (
              <abbr
                key={day.key}
                title={day.full}
                className={
                  isFuwari
                    ? "w-8 text-center text-xs fuwari-text-30 no-underline"
                    : "w-8 text-center text-[9px] font-mono text-muted-foreground/40 uppercase no-underline"
                }
              >
                {day.short}
              </abbr>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5">{renderCalendar()}</div>
        </div>
      )}
    </div>
  );
};

export default DatePicker;
