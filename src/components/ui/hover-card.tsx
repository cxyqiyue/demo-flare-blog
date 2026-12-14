import * as React from "react";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";

const HoverCard = ({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) => (
  <div className={cn("relative group/hovercard inline-block", className)}>
    {children}
  </div>
);

const HoverCardTrigger = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement> & { asChild?: boolean }
>(({ className, children, asChild, ...props }, ref) => {
  if (asChild) {
    if (!React.isValidElement(children)) {
      throw new Error(
        "HoverCardTrigger with asChild requires one valid React element",
      );
    }

    const child = children as React.ReactElement<{
      className?: string;
      onBlur?: React.FocusEventHandler<HTMLElement>;
      onFocus?: React.FocusEventHandler<HTMLElement>;
      onMouseEnter?: React.MouseEventHandler<HTMLElement>;
      onMouseLeave?: React.MouseEventHandler<HTMLElement>;
      ref?: React.Ref<HTMLElement>;
    }>;
    const childProps = child.props;
    const mergedRef = (node: HTMLElement | null) => {
      for (const childRef of [childProps.ref, ref]) {
        if (typeof childRef === "function") childRef(node);
        else if (childRef) {
          (childRef as React.MutableRefObject<HTMLElement | null>).current =
            node;
        }
      }
    };
    return React.cloneElement(child, {
      ...props,
      className: cn("cursor-pointer", className, childProps.className),
      ref: mergedRef,
      onMouseEnter: (event) => {
        childProps.onMouseEnter?.(event);
        props.onMouseEnter?.(event);
      },
      onMouseLeave: (event) => {
        childProps.onMouseLeave?.(event);
        props.onMouseLeave?.(event);
      },
      onFocus: (event) => {
        childProps.onFocus?.(event);
        props.onFocus?.(event);
      },
      onBlur: (event) => {
        childProps.onBlur?.(event);
        props.onBlur?.(event);
      },
    });
  }

  return (
    <div
      ref={ref as React.Ref<HTMLDivElement>}
      className={cn("cursor-pointer", className)}
      {...props}
    >
      {children}
    </div>
  );
});
HoverCardTrigger.displayName = "HoverCardTrigger";

const HoverCardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { align?: "start" | "center" | "end" }
>(({ className, align = "center", children, ...props }, ref) => {
  const alignClass = {
    start: "left-0",
    center: "left-1/2 -translate-x-1/2",
    end: "right-0",
  }[align];

  return (
    <div
      ref={ref}
      className={cn(
        isFuwari
          ? "fuwari-card-base absolute z-50 w-64 shadow-lg"
          : isFlare
            ? "absolute z-50 w-64 rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
            : "absolute z-50 w-64 border border-border/30 bg-popover text-popover-foreground",
        "invisible opacity-0 group-hover/hovercard:visible group-hover/hovercard:opacity-100 group-focus-within/hovercard:visible group-focus-within/hovercard:opacity-100 transition-all duration-200",
        "top-full mt-2",
        alignClass,
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
});
HoverCardContent.displayName = "HoverCardContent";

export { HoverCard, HoverCardTrigger, HoverCardContent };
