import { Check, ChevronDown } from "lucide-react";
import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { KeyboardEvent, ReactNode, Ref, SelectHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { isFlare } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";

type Props = SelectHTMLAttributes<HTMLSelectElement> & {
  ref?: Ref<HTMLSelectElement>;
};
type Option = {
  value: string;
  label: string;
  disabled: boolean;
  group?: string;
};

function optionText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) =>
      isValidElement<{ children?: ReactNode }>(child)
        ? optionText(child.props.children)
        : String(child ?? ""),
    )
    .join("");
}

function readOptions(
  children: ReactNode,
  group?: string,
  groupDisabled = false,
): Option[] {
  return Children.toArray(children).flatMap((child): Option[] => {
    if (
      !isValidElement<{
        children?: ReactNode;
        value?: string | number;
        label?: string;
        disabled?: boolean;
      }>(child)
    )
      return [];
    if (child.type === Fragment)
      return readOptions(child.props.children, group, groupDisabled);
    if (child.type === "optgroup")
      return readOptions(
        child.props.children,
        child.props.label,
        groupDisabled || !!child.props.disabled,
      );
    if (child.type !== "option") return [];
    const text = optionText(child.props.children);
    return [
      {
        value: String(child.props.value ?? text),
        label: child.props.label ?? text,
        disabled: groupDisabled || !!child.props.disabled,
        group,
      },
    ];
  });
}

/** Native form/change semantics with an accessible Flare listbox presentation. */
export function Select(props: Props) {
  return isFlare && !props.multiple && !(props.size && props.size > 1) ? (
    <FlareSelect {...props} />
  ) : (
    <select {...props} />
  );
}

function FlareSelect({
  children,
  className,
  onChange,
  onInvalid,
  value,
  defaultValue,
  disabled,
  id,
  autoFocus,
  tabIndex,
  ref: forwardedRef,
  ...props
}: Props) {
  const options = readOptions(children);
  const nativeRef = useRef<HTMLSelectElement>(null);
  useImperativeHandle(forwardedRef, () => nativeRef.current!, []);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const listId = `${uid}-list`;
  const [localValue, setLocalValue] = useState(() =>
    String(defaultValue ?? options.find((option) => !option.disabled)?.value ?? ""),
  );
  const selectedValue = String(value ?? localValue);
  const selected = options.findIndex((option) => option.value === selectedValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(selected);
  const [position, setPosition] = useState({
    left: 0,
    top: 0,
    width: 0,
    maxHeight: 320,
  });
  const typed = useRef({ value: "", at: 0 });

  const close = (restoreFocus = false) => {
    setOpen(false);
    typed.current = { value: "", at: 0 };
    if (restoreFocus) triggerRef.current?.focus();
  };
  const move = (from: number, delta: number) => {
    for (let index = 1; index <= options.length; index++) {
      const next =
        (from + delta * index + options.length * 2) % options.length;
      if (!options[next].disabled) return next;
    }
    return -1;
  };
  const show = (next = selected) => {
    if (disabled || nativeRef.current?.matches(":disabled")) return;
    setActive(
      next >= 0 && !options[next]?.disabled ? next : move(-1, 1),
    );
    setOpen(true);
  };
  const choose = (index: number) => {
    const option = options[index];
    const native = nativeRef.current;
    if (!option || option.disabled || !native || native.matches(":disabled"))
      return;
    if (native.value !== option.value) {
      // Dispatch through the real select so event.target, name and form values
      // retain the same contract as the default/fuwari native presentation.
      native.value = option.value;
      native.dispatchEvent(new Event("change", { bubbles: true }));
    }
    close(true);
  };
  const typeAhead = (event: KeyboardEvent) => {
    if (
      event.key.length !== 1 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.nativeEvent.isComposing
    )
      return;
    event.preventDefault();
    const now = Date.now();
    const query = (
      now - typed.current.at < 700 ? typed.current.value + event.key : event.key
    ).toLocaleLowerCase();
    typed.current = { value: query, at: now };
    const repeated = [...query].every((letter) => letter === query[0]);
    const prefix = repeated ? query[0] : query;
    const start = repeated ? (open ? active : selected) : -1;
    for (let offset = 1; offset <= options.length; offset++) {
      const next = (start + offset + options.length) % options.length;
      if (
        !options[next].disabled &&
        options[next].label.toLocaleLowerCase().startsWith(prefix)
      ) {
        if (open) setActive(next);
        else show(next);
        break;
      }
    }
  };

  useLayoutEffect(() => {
    if (value === undefined && nativeRef.current)
      setLocalValue(nativeRef.current.value);
  }, [value, children]);
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = 8;
      const maxWidth = Math.max(0, window.innerWidth - margin * 2);
      const width = Math.min(Math.max(rect.width, 200), maxWidth);
      const below = window.innerHeight - rect.bottom - margin;
      const above = rect.top - margin;
      const height = Math.min(320, Math.max(below, above));
      setPosition({
        left: Math.min(
          Math.max(margin, rect.left),
          window.innerWidth - width - margin,
        ),
        width,
        top:
          below >= Math.min(320, above)
            ? rect.bottom + 4
            : Math.max(
                margin,
                rect.top - Math.min(height, popupRef.current?.scrollHeight ?? height) - 4,
              ),
        maxHeight: Math.max(80, height - 4),
      });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    popupRef.current?.focus();
    const outside = (event: PointerEvent | FocusEvent) => {
      if (
        !popupRef.current?.contains(event.target as Node) &&
        !triggerRef.current?.contains(event.target as Node)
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
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  useEffect(() => {
    if (open)
      popupRef.current
        ?.querySelector<HTMLElement>(`[data-option-index="${active}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);
  useEffect(() => {
    const native = nativeRef.current;
    const form = native?.form;
    if (!native || !form) return;
    const reset = () => {
      // The browser restores default selection after the reset event finishes.
      queueMicrotask(() => {
        if (native.isConnected) setLocalValue(native.value);
      });
      setOpen(false);
    };
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, []);

  const label = options[selected]?.label ?? "";
  return (
    <>
      <select
        {...props}
        ref={nativeRef}
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onInvalid={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
          onInvalid?.(event);
        }}
        onChange={(event) => {
          setLocalValue(event.currentTarget.value);
          onChange?.(event);
        }}
      >
        {children}
      </select>
      <button
        type="button"
        id={id ?? uid}
        ref={triggerRef}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={props["aria-label"]}
        aria-labelledby={props["aria-labelledby"]}
        aria-required={props.required}
        aria-invalid={props["aria-invalid"]}
        aria-describedby={props["aria-describedby"]}
        disabled={disabled}
        autoFocus={autoFocus}
        tabIndex={tabIndex}
        className={cn(
          "flare-select-trigger flex min-h-11 min-w-0 w-full items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-left text-sm font-medium text-foreground shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground",
          className,
        )}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
            event.preventDefault();
            show(
              event.key === "Home"
                ? move(-1, 1)
                : event.key === "End"
                  ? move(0, -1)
                  : selected >= 0
                    ? selected
                    : move(event.key === "ArrowUp" ? 0 : -1, event.key === "ArrowUp" ? -1 : 1),
            );
          } else if (event.key !== " " && event.key !== "Enter") {
            typeAhead(event);
          }
        }}
      >
        <span className="min-w-0 truncate">{label || "\u00a0"}</span>
        <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
      </button>
      {open &&
        createPortal(
          <div
            id={listId}
            ref={popupRef}
            role="listbox"
            tabIndex={-1}
            aria-label={props["aria-label"] ?? label}
            aria-labelledby={props["aria-labelledby"] ?? id}
            aria-activedescendant={active >= 0 ? `${uid}-option-${active}` : undefined}
            className="fixed z-[100] overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-1.5 text-sm text-popover-foreground shadow-xl focus:outline-none"
            style={position}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close(true);
              } else if (event.key === "Tab") {
                close(true);
              } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                choose(active);
              } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
                event.preventDefault();
                setActive(
                  event.key === "Home"
                    ? move(-1, 1)
                    : event.key === "End"
                      ? move(0, -1)
                      : move(active, event.key === "ArrowDown" ? 1 : -1),
                );
              } else {
                typeAhead(event);
              }
            }}
          >
            {options.map((option, index) => (
              <Fragment key={`${option.value}-${index}`}>
                {option.group && option.group !== options[index - 1]?.group ? (
                  <div className="px-3 py-2 font-semibold text-muted-foreground">
                    {option.group}
                  </div>
                ) : null}
                <div
                  role="option"
                  id={`${uid}-option-${index}`}
                  data-option-index={index}
                  aria-selected={option.value === selectedValue}
                  aria-disabled={option.disabled}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2",
                    option.disabled
                      ? "cursor-not-allowed text-muted-foreground"
                      : index === active
                        ? "bg-accent text-accent-foreground"
                        : "hover:bg-accent/60",
                    option.value === selectedValue && "font-semibold",
                  )}
                  onPointerMove={() => {
                    if (!option.disabled) setActive(index);
                  }}
                  onClick={() => choose(index)}
                >
                  <span className="min-w-0 flex-1 break-words">{option.label}</span>
                  {option.value === selectedValue ? <Check size={16} aria-hidden="true" /> : null}
                </div>
              </Fragment>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
