import * as React from "react";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";

const TooltipProvider = ({ children }: { children: React.ReactNode }) => {
  return <>{children}</>;
};

const TooltipContext = React.createContext<{
  isVisible: boolean;
  setIsVisible: (visible: boolean) => void;
  anchorRef: React.RefObject<HTMLDivElement | null>;
  contentId: string;
} | null>(null);

const Tooltip = ({ children }: { children: React.ReactNode }) => {
  const [isVisible, setIsVisible] = React.useState(false);
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const contentId = React.useId();

  return (
    <TooltipContext.Provider
      value={{ isVisible, setIsVisible, anchorRef, contentId }}
    >
      <div
        ref={anchorRef}
        className="relative inline-block"
        onMouseEnter={() => setIsVisible(true)}
        onMouseLeave={() => setIsVisible(false)}
        onFocus={() => setIsVisible(true)}
        onBlur={() => setIsVisible(false)}
        onKeyDown={(event) => {
          if (isVisible && event.key === "Escape" && !event.defaultPrevented) {
            setIsVisible(false);
            event.stopPropagation();
          }
        }}
      >
        {children}
      </div>
    </TooltipContext.Provider>
  );
};

const TooltipTrigger = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement> & { asChild?: boolean }
>(({ className, children, asChild, ...props }, ref) => {
  const context = React.useContext(TooltipContext);
  const describe = (existing?: string) =>
    [existing, context?.isVisible ? context.contentId : undefined]
      .filter(Boolean)
      .join(" ") || undefined;
  if (asChild) {
    if (!React.isValidElement(children)) {
      throw new Error(
        "TooltipTrigger with asChild requires one valid React element",
      );
    }
    const child = children as React.ReactElement<{
      className?: string;
      onBlur?: React.FocusEventHandler<HTMLElement>;
      onClick?: React.MouseEventHandler<HTMLElement>;
      onFocus?: React.FocusEventHandler<HTMLElement>;
      onMouseEnter?: React.MouseEventHandler<HTMLElement>;
      onMouseLeave?: React.MouseEventHandler<HTMLElement>;
      ref?: React.Ref<HTMLElement>;
      "aria-describedby"?: string;
    }>;
    const childProps = child.props;
    const mergedRef = (node: HTMLElement | null) => {
      for (const childRef of [
        childProps.ref,
        ref as React.Ref<HTMLElement> | undefined,
      ]) {
        if (typeof childRef === "function") childRef(node);
        else if (childRef) {
          (childRef as React.MutableRefObject<HTMLElement | null>).current =
            node;
        }
      }
    };
    return React.cloneElement(child, {
      ...props,
      className: cn(className, childProps.className),
      ref: mergedRef,
      "aria-describedby": describe(
        [childProps["aria-describedby"], props["aria-describedby"]]
          .filter(Boolean)
          .join(" "),
      ),
      onBlur: (event) => {
        childProps.onBlur?.(event);
        props.onBlur?.(event);
      },
      onClick: (event) => {
        childProps.onClick?.(event);
        props.onClick?.(event);
      },
      onFocus: (event) => {
        childProps.onFocus?.(event);
        props.onFocus?.(event);
      },
      onMouseEnter: (event) => {
        childProps.onMouseEnter?.(event);
        props.onMouseEnter?.(event);
      },
      onMouseLeave: (event) => {
        childProps.onMouseLeave?.(event);
        props.onMouseLeave?.(event);
      },
    });
  }

  return (
    <button
      ref={ref as React.Ref<HTMLButtonElement>}
      className={cn(className)}
      type="button"
      {...props}
      aria-describedby={describe(props["aria-describedby"])}
    >
      {children}
    </button>
  );
});
TooltipTrigger.displayName = "TooltipTrigger";

const TooltipContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & {
    side?: "top" | "bottom" | "auto";
    sideOffset?: number;
  }
>(({ className, side = "auto", sideOffset = 8, ...props }, ref) => {
  const context = React.useContext(TooltipContext);
  const [computedSide, setComputedSide] = React.useState<"top" | "bottom">(
    "bottom",
  );
  const internalRef = React.useRef<HTMLDivElement>(null);

  if (!context) throw new Error("TooltipContent must be used within Tooltip");

  React.useLayoutEffect(() => {
    if (
      !context.isVisible ||
      !context.anchorRef.current ||
      !internalRef.current
    )
      return;

    if (side !== "auto") {
      setComputedSide(side);
      return;
    }

    const anchorRect = context.anchorRef.current.getBoundingClientRect();
    const contentHeight = internalRef.current.offsetHeight;
    const viewportHeight = window.innerHeight;

    const spaceBelow = viewportHeight - anchorRect.bottom;
    const spaceAbove = anchorRect.top;

    // Logic: Flip if bottom space is not enough AND top has more space
    if (spaceBelow < contentHeight + sideOffset && spaceAbove > spaceBelow) {
      setComputedSide("top");
    } else {
      setComputedSide("bottom");
    }
  }, [context.isVisible, side, sideOffset]);

  if (!context.isVisible) return null;

  return (
    <div
      ref={(node) => {
        // Handle both the forwarded ref and the internal ref
        if (typeof ref === "function") ref(node);
        else if (ref)
          (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
        internalRef.current = node;
      }}
      className={cn(
        isFuwari
          ? "absolute z-50 rounded-lg border border-(--fuwari-input-border)/70 bg-(--fuwari-card-bg) px-2.5 py-1.5 text-xs font-medium fuwari-text-75 shadow-lg animate-in fade-in zoom-in-95 duration-200"
          : isFlare
            ? "absolute z-50 max-w-xs rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs font-sans leading-5 text-popover-foreground shadow-lg animate-in fade-in zoom-in-95 duration-200"
            : "absolute z-50 overflow-hidden border border-border/30 bg-popover px-2 py-1 text-[9px] font-mono uppercase tracking-widest text-popover-foreground shadow-xl animate-in fade-in zoom-in-95 duration-200",
        computedSide === "bottom" ? "top-full" : "bottom-full",
        "left-1/2 -translate-x-1/2",
        className,
      )}
      style={{
        marginTop: computedSide === "bottom" ? `${sideOffset}px` : undefined,
        marginBottom: computedSide === "top" ? `${sideOffset}px` : undefined,
      }}
      {...props}
      id={context.contentId}
      role="tooltip"
    />
  );
});
TooltipContent.displayName = "TooltipContent";

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
