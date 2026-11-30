// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/paraglide/messages", () => ({
  m: { common_collapse: () => "Collapse", common_expand_all: () => "Expand" },
}));
vi.mock("./default/components/comments/view/comment-render", () => ({
  renderCommentReact: () =>
    createElement("img", {
      "data-testid": "content",
      alt: "comment",
      src: "/comment.png",
    }),
}));
vi.mock("./flare/components/comments/view/comment-render", () => ({
  renderCommentReact: () =>
    createElement("img", {
      "data-testid": "content",
      alt: "comment",
      src: "/comment.png",
    }),
}));
vi.mock("./fuwari/components/comments/view/comment-render", () => ({
  renderCommentReact: () =>
    createElement("img", {
      "data-testid": "content",
      alt: "comment",
      src: "/comment.png",
    }),
}));

import { ExpandableContent as DefaultContent } from "./default/components/comments/view/expandable-content";
import { ExpandableContent as FlareContent } from "./flare/components/comments/view/expandable-content";
import { ExpandableContent as FuwariContent } from "./fuwari/components/comments/view/expandable-content";

let fullHeight = 40;
const observers: {
  callback: ResizeObserverCallback;
  disconnect: ReturnType<typeof vi.fn>;
}[] = [];
let fontEvents: EventTarget;
let fontsReady!: () => void;
beforeEach(() => {
  fullHeight = 40;
  observers.length = 0;
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(
    () => fullHeight,
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      const lines = this.style.webkitLineClamp;
      return lines === "unset"
        ? fullHeight
        : Math.min(fullHeight, Number(lines || 3) * 20);
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect = vi.fn();
      constructor(callback: ResizeObserverCallback) {
        observers.push({ callback, disconnect: this.disconnect });
      }
      observe() {}
    },
  );
  fontEvents = new EventTarget();
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: Object.assign(fontEvents, {
      ready: new Promise<void>((resolve) => {
        fontsReady = resolve;
      }),
    }),
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "fonts");
});
function resized() {
  act(() => {
    for (const observer of [...observers])
      observer.callback([], {} as ResizeObserver);
  });
}

describe.each([
  ["Default", DefaultContent],
  ["Flare", FlareContent],
  ["Fuwari", FuwariContent],
] as const)("%s Comment expansion", (_name, Content) => {
  it("reacts to container resize and retains a collapse control while expanded", () => {
    render(createElement(Content, { content: null, maxLines: 3 }));
    expect(screen.queryByRole("button")).toBeNull();
    fullHeight = 120;
    resized();
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(
      screen
        .getByRole("button", { name: "Collapse" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    resized();
    expect(screen.getByRole("button", { name: "Collapse" })).toBeTruthy();
    fullHeight = 40;
    resized();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("remeasures when maxLines changes without a content change", () => {
    fullHeight = 120;
    const view = render(createElement(Content, { content: null, maxLines: 3 }));
    expect(screen.getByRole("button", { name: "Expand" })).toBeTruthy();
    view.rerender(createElement(Content, { content: null, maxLines: 10 }));
    expect(screen.queryByRole("button")).toBeNull();
    view.rerender(createElement(Content, { content: null, maxLines: 2 }));
    expect(screen.getByRole("button", { name: "Expand" })).toBeTruthy();
  });
  it("remeasures after an image loads and on resize fallback", () => {
    render(createElement(Content, { content: null }));
    fullHeight = 200;
    fireEvent.load(screen.getByTestId("content"));
    expect(screen.getByRole("button", { name: "Expand" })).toBeTruthy();
    fullHeight = 20;
    fireEvent(window, new Event("resize"));
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("remeasures after font readiness and later font loads", async () => {
    render(createElement(Content, { content: null }));
    fullHeight = 200;
    await act(async () => {
      fontsReady();
    });
    expect(screen.getByRole("button", { name: "Expand" })).toBeTruthy();
    fullHeight = 20;
    act(() => {
      fontEvents.dispatchEvent(new Event("loadingdone"));
    });
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("disconnects observers and ignores delayed font completion after unmount", async () => {
    const view = render(createElement(Content, { content: null }));
    view.unmount();
    expect(
      observers.every((observer) => observer.disconnect.mock.calls.length > 0),
    ).toBe(true);
    await act(async () => {
      fontsReady();
    });
    expect(screen.queryByRole("button")).toBeNull();
  });
});
