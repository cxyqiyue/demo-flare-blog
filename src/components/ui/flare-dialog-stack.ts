interface DialogEntry {
  overlay: HTMLElement;
  panel: HTMLElement;
  parentPanel: HTMLElement | null;
  restoreFocus: HTMLElement | null;
  zIndex: number;
}

const stack: DialogEntry[] = [];
const originalInert = new Map<HTMLElement, boolean>();
let restoreOverflow: (() => void) | undefined;

function setInert(element: HTMLElement, inert: boolean) {
  element.inert = inert;
  element.toggleAttribute("inert", inert);
}

function updateLayers() {
  const top = stack.at(-1);
  if (!top) return;

  for (const element of document.body.children) {
    if (!(element instanceof HTMLElement)) continue;
    if (!originalInert.has(element)) {
      originalInert.set(element, element.inert || element.hasAttribute("inert"));
    }
    setInert(element, element !== top.overlay);
  }

  let zIndex = 0;
  for (const entry of stack) {
    zIndex = Math.max(zIndex + 1, entry.zIndex);
    entry.overlay.style.zIndex = String(zIndex);
    if (entry === top) entry.overlay.removeAttribute("aria-hidden");
    else entry.overlay.setAttribute("aria-hidden", "true");
  }
}

function canRestoreFocus(element: HTMLElement | null): element is HTMLElement {
  return !!(
    element?.isConnected &&
    !element.closest("[inert], [hidden]") &&
    !element.matches(":disabled")
  );
}

export function isTopFlareDialog(panel: HTMLElement | null) {
  return !!panel && stack.at(-1)?.panel === panel;
}

export function registerFlareDialog({
  overlay,
  panel,
  parentPanel,
  initialFocus,
}: {
  overlay: HTMLElement;
  panel: HTMLElement;
  parentPanel: HTMLElement | null;
  initialFocus?: HTMLElement | null;
}) {
  if (stack.length === 0) {
    const overflow = document.body.style.getPropertyValue("overflow");
    const priority = document.body.style.getPropertyPriority("overflow");
    document.body.style.setProperty("overflow", "hidden", "important");
    restoreOverflow = () => {
      if (overflow) document.body.style.setProperty("overflow", overflow, priority);
      else document.body.style.removeProperty("overflow");
    };
  }

  // Child effects run before parent effects when both dialogs mount together.
  const descendantIndex = stack.findIndex((entry) => entry.parentPanel === panel);
  const entry: DialogEntry = {
    overlay,
    panel,
    parentPanel,
    restoreFocus:
      descendantIndex >= 0
        ? stack[descendantIndex].restoreFocus
        : document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null,
    zIndex: Number.parseInt(getComputedStyle(overlay).zIndex, 10) || 100,
  };
  if (descendantIndex >= 0) stack.splice(descendantIndex, 0, entry);
  else stack.push(entry);
  updateLayers();
  if (isTopFlareDialog(panel)) {
    (initialFocus && panel.contains(initialFocus) ? initialFocus : panel).focus();
  }

  return () => {
    const index = stack.indexOf(entry);
    if (index === -1) return;
    const wasTop = index === stack.length - 1;
    stack.splice(index, 1);

    // A surviving dialog must not restore focus into a dialog already closed.
    for (const remaining of stack) {
      if (remaining.restoreFocus && overlay.contains(remaining.restoreFocus)) {
        remaining.restoreFocus = entry.restoreFocus;
      }
    }

    if (stack.length > 0) {
      updateLayers();
    } else {
      for (const [element, inert] of originalInert) setInert(element, inert);
      originalInert.clear();
      restoreOverflow?.();
      restoreOverflow = undefined;
    }

    if (!wasTop) return;
    const top = stack.at(-1);
    if (
      canRestoreFocus(entry.restoreFocus) &&
      (!top || top.panel.contains(entry.restoreFocus))
    ) {
      entry.restoreFocus.focus();
    } else {
      top?.panel.focus();
    }
  };
}
