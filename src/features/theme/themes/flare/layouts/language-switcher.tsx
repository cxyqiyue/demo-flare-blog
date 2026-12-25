import { ChevronDown, Languages } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { m } from "@/paraglide/messages";
import { getLocale, setLocale } from "@/paraglide/runtime";

const languages = [
  { locale: "zh", label: "中文" },
  { locale: "en", label: "English" },
] as const;

export function LanguageSwitcher({ className = "" }: { className?: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingFocusIndex = useRef<number | null>(null);
  const menuId = useId();
  const currentLocale = getLocale();

  const closeAndRestoreFocus = () => {
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerOutside = (event: PointerEvent) => {
      if (!dropdownRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerOutside);
    return () =>
      document.removeEventListener("pointerdown", handlePointerOutside);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const index =
      pendingFocusIndex.current ??
      languages.findIndex(({ locale }) => locale === currentLocale);
    optionRefs.current[Math.max(0, index)]?.focus();
    pendingFocusIndex.current = null;
  }, [isOpen, currentLocale]);

  return (
    <div
      ref={dropdownRef}
      className={`relative flex items-center justify-center ${className}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setIsOpen(false);
      }}
      onKeyDown={(event) => {
        if (!isOpen) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeAndRestoreFocus();
        } else if (event.key === "Tab") {
          // Let the browser continue from the trigger to the next/previous control.
          closeAndRestoreFocus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          const index = event.key === "ArrowDown" ? 0 : languages.length - 1;
          if (isOpen) optionRefs.current[index]?.focus();
          else {
            pendingFocusIndex.current = index;
            setIsOpen(true);
          }
        }}
        className="flex items-center justify-center w-full h-full text-muted-foreground hover:text-foreground transition-colors group"
        aria-label={m.common_switch_language()}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
      >
        <Languages
          size={18}
          strokeWidth={1.5}
          className="group-hover:scale-110 transition-transform motion-reduce:transform-none motion-reduce:transition-none"
        />
        <ChevronDown
          size={12}
          className={`ml-1 opacity-70 transition-transform duration-200 motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {isOpen && (
        <div
          id={menuId}
          role="menu"
          aria-label={m.common_switch_language()}
          onKeyDown={(event) => {
            const activeIndex = optionRefs.current.indexOf(
              document.activeElement as HTMLButtonElement | null,
            );
            let nextIndex: number | undefined;
            if (event.key === "ArrowDown") {
              nextIndex = (activeIndex + 1) % languages.length;
            } else if (event.key === "ArrowUp") {
              nextIndex =
                (activeIndex - 1 + languages.length) % languages.length;
            } else if (event.key === "Home") {
              nextIndex = 0;
            } else if (event.key === "End") {
              nextIndex = languages.length - 1;
            }
            if (nextIndex !== undefined) {
              event.preventDefault();
              optionRefs.current[nextIndex]?.focus();
            }
          }}
          className="absolute top-full right-0 mt-2 w-32 bg-popover border border-border/30 z-50 py-1 animate-in fade-in zoom-in-95 duration-200 rounded-md shadow-lg overflow-hidden motion-reduce:animate-none motion-reduce:duration-0"
        >
          {languages.map(({ locale, label }, index) => (
            <button
              key={locale}
              ref={(element) => {
                optionRefs.current[index] = element;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={currentLocale === locale}
              tabIndex={-1}
              lang={locale}
              onClick={() => {
                closeAndRestoreFocus();
                if (locale !== currentLocale) setLocale(locale);
              }}
              className={`w-full text-left px-4 py-2 text-sm transition-colors ${
                currentLocale === locale
                  ? "text-foreground bg-accent/50 font-medium"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent/30"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
