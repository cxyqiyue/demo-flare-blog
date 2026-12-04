// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  calculateReadingProgress,
  useReadingProgress,
} from "./use-reading-progress";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

class ResizeObserverMock implements ResizeObserver {
  readonly targets = new Set<Element>();
  readonly observe = vi.fn((target: Element) => {
    this.targets.add(target);
  });
  readonly unobserve = vi.fn((target: Element) => {
    this.targets.delete(target);
  });
  readonly disconnect = vi.fn();

  constructor(readonly callback: ResizeObserverCallback) {
    observers.push(this);
  }

  notify(target: Element) {
    this.callback([{ target } as ResizeObserverEntry], this);
  }
}

const originalFonts = Object.getOwnPropertyDescriptor(document, "fonts");
const originalViewport = Object.getOwnPropertyDescriptor(window, "innerHeight");
let observers: ResizeObserverMock[];
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let fontEvents: EventTarget;
let fontReady: ReturnType<typeof deferred>;
let readFontReady: ReturnType<typeof vi.fn<() => Promise<void>>>;

beforeEach(() => {
  observers = [];
  frames = new Map();
  nextFrame = 1;
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn((callback: FrameRequestCallback) => {
      const id = nextFrame++;
      frames.set(id, callback);
      return id;
    }),
  );
  vi.stubGlobal(
    "cancelAnimationFrame",
    vi.fn((id: number) => {
      frames.delete(id);
    }),
  );
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 1000,
    writable: true,
  });
  fontReady = deferred();
  fontEvents = new EventTarget();
  readFontReady = vi.fn(() => fontReady.promise);
  Object.defineProperty(fontEvents, "ready", { get: readFontReady });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: fontEvents,
  });
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalFonts) Object.defineProperty(document, "fonts", originalFonts);
  else Reflect.deleteProperty(document, "fonts");
  if (originalViewport)
    Object.defineProperty(window, "innerHeight", originalViewport);
});

function article(top = 0, height = 3000) {
  const element = document.createElement("article");
  document.body.appendChild(element);
  const geometry = { top, height };
  const measure = vi
    .spyOn(element, "getBoundingClientRect")
    .mockImplementation(
      () => new DOMRect(0, geometry.top, 600, geometry.height),
    );
  const ref: RefObject<HTMLElement | null> = { current: element };
  return { element, geometry, measure, ref };
}

function flushFrame() {
  const pending = [...frames.values()];
  frames.clear();
  act(() => {
    for (const callback of pending) callback(16);
  });
}

function scroll() {
  act(() => {
    window.dispatchEvent(new Event("scroll"));
  });
}

function resize(target: Element) {
  act(() => {
    for (const observer of observers)
      if (observer.targets.has(target)) observer.notify(target);
  });
}

describe("calculateReadingProgress", () => {
  it.each([
    [200, 3000, 1000, 0],
    [0, 3000, 1000, 0],
    [-1000, 3000, 1000, 0.5],
    [-2000, 3000, 1000, 1],
    [-5000, 3000, 1000, 1],
  ])("measures only the long article at top=%s, height=%s, viewport=%s", (top, height, viewport, expected) => {
    expect(calculateReadingProgress(top, height, viewport)).toBe(expected);
  });

  it.each([
    [601, 400, 1000, 0],
    [600, 400, 1000, 1],
    [100, 400, 1000, 1],
    [-500, 400, 1000, 1],
    [1, 1000, 1000, 0],
    [0, 1000, 1000, 1],
  ])("finishes a short article exactly when its bottom fits at top=%s, height=%s, viewport=%s", (top, height, viewport, expected) => {
    expect(calculateReadingProgress(top, height, viewport)).toBe(expected);
  });

  it.each([
    [0, 0, 1000],
    [-1000, 0, 1000],
    [0, -100, 1000],
    [-1000, 3000, 0],
    [-1000, 3000, -100],
  ])("returns zero for invalid dimensions (%s, %s, %s)", (top, height, viewport) => {
    expect(calculateReadingProgress(top, height, viewport)).toBe(0);
  });
});

describe("useReadingProgress", () => {
  it("starts unmeasured, schedules an initial frame, and measures the current rectangle", () => {
    const body = article(0);
    const { result } = renderHook(() => useReadingProgress(body.ref));
    expect(result.current).toBeNull();
    expect(body.measure).not.toHaveBeenCalled();
    expect(frames.size).toBe(1);

    body.geometry.top = -1000;
    flushFrame();
    expect(result.current).toBe(0.5);
    expect(body.measure).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
  });

  it("tracks top, middle, end, comments below the article, and reverse scrolling", () => {
    const body = article(100);
    const comments = document.createElement("section");
    comments.style.height = "10000px";
    document.body.appendChild(comments);
    const { result } = renderHook(() => useReadingProgress(body.ref));
    flushFrame();
    expect(result.current).toBe(0);

    for (const [top, expected] of [
      [-1000, 0.5],
      [-2000, 1],
      [-5000, 1],
      [-1000, 0.5],
      [100, 0],
    ]) {
      body.geometry.top = top;
      scroll();
      flushFrame();
      expect(result.current).toBe(expected);
    }
    expect(body.measure).toHaveBeenCalledTimes(6);
  });

  it("hides an empty article and resumes measuring when content appears", () => {
    const body = article(601, 0);
    const { result } = renderHook(() => useReadingProgress(body.ref));
    flushFrame();
    expect(result.current).toBeNull();

    body.geometry.height = 400;
    resize(body.element);
    flushFrame();
    expect(result.current).toBe(0);

    body.geometry.top = 600;
    scroll();
    flushFrame();
    expect(result.current).toBe(1);

    body.geometry.height = 0;
    resize(body.element);
    flushFrame();
    expect(result.current).toBeNull();
  });

  it("keeps a missing article ref unmeasured", () => {
    const ref: RefObject<HTMLElement | null> = { current: null };
    const { result } = renderHook(() => useReadingProgress(ref));
    flushFrame();
    expect(result.current).toBeNull();
    scroll();
    flushFrame();
    expect(result.current).toBeNull();
  });

  it("coalesces scroll and layout events into one passive animation-frame measurement", () => {
    const body = article();
    const add = vi.spyOn(window, "addEventListener");
    const { result } = renderHook(() => useReadingProgress(body.ref));
    expect(add).toHaveBeenCalledWith(
      "scroll",
      expect.any(Function),
      expect.objectContaining({ passive: true }),
    );
    scroll();
    scroll();
    act(() => {
      window.dispatchEvent(new Event("resize"));
      fontEvents.dispatchEvent(new Event("loadingdone"));
    });
    resize(body.element);
    expect(frames.size).toBe(1);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(body.measure).not.toHaveBeenCalled();
    body.geometry.top = -500;
    flushFrame();
    expect(result.current).toBe(0.25);

    body.geometry.top = -1500;
    scroll();
    scroll();
    resize(document.body);
    expect(frames.size).toBe(1);
    expect(body.measure).toHaveBeenCalledTimes(1);
    flushFrame();
    expect(body.measure).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(0.75);
    expect(frames.size).toBe(0);
  });

  it("observes article and document body and remeasures height and position shifts", () => {
    const body = article(-1000);
    const { result } = renderHook(() => useReadingProgress(body.ref));
    const targets = observers.flatMap((observer) => [...observer.targets]);
    expect(targets).toContain(body.element);
    expect(targets).toContain(document.body);
    flushFrame();
    expect(result.current).toBe(0.5);

    body.geometry.height = 5000;
    resize(body.element);
    expect(result.current).toBe(0.5);
    flushFrame();
    expect(result.current).toBe(0.25);
    body.geometry.top = -2000;
    resize(document.body);
    flushFrame();
    expect(result.current).toBe(0.5);
    expect(body.measure).toHaveBeenCalledTimes(3);
  });

  it("captures non-bubbling loads from images added inside the article", () => {
    const body = article(-1000);
    const { result } = renderHook(() => useReadingProgress(body.ref));
    flushFrame();
    const image = document.createElement("img");
    body.element.appendChild(image);
    body.geometry.height = 5000;
    act(() => {
      image.dispatchEvent(new Event("load", { bubbles: false }));
    });
    expect(body.measure).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(1);
    flushFrame();
    expect(result.current).toBe(0.25);
  });

  it("remeasures after font readiness without waiting for a scroll", async () => {
    const body = article(-500);
    const { result } = renderHook(() => useReadingProgress(body.ref));
    flushFrame();
    expect(result.current).toBe(0.25);
    body.geometry.top = -1000;
    await act(async () => {
      fontReady.resolve();
      await fontReady.promise;
    });
    expect(body.measure).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(1);
    flushFrame();
    expect(result.current).toBe(0.5);
  });

  it.each([
    "loadingdone",
    "loadingerror",
  ])("remeasures layout after the font %s event", (event) => {
    const body = article(-1000);
    const { result } = renderHook(() => useReadingProgress(body.ref));
    flushFrame();
    body.geometry.height = 5000;
    act(() => {
      fontEvents.dispatchEvent(new Event(event));
    });
    expect(frames.size).toBe(1);
    flushFrame();
    expect(result.current).toBe(0.25);
  });

  it("uses the latest viewport height and article rectangle after window resizing", () => {
    const body = article(-1000);
    const { result } = renderHook(() => useReadingProgress(body.ref));
    flushFrame();
    window.innerHeight = 1400;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    flushFrame();
    expect(result.current).toBe(0.625);
    body.geometry.top = -1600;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    flushFrame();
    expect(result.current).toBe(1);
  });

  it("does no measurement, scheduling, observation, or subscriptions while disabled", async () => {
    const body = article(-1000);
    const windowAdd = vi.spyOn(window, "addEventListener");
    const bodyAdd = vi.spyOn(body.element, "addEventListener");
    const fontAdd = vi.spyOn(fontEvents, "addEventListener");
    const { result } = renderHook(() => useReadingProgress(body.ref, false));
    scroll();
    act(() => {
      window.dispatchEvent(new Event("resize"));
      body.element.dispatchEvent(new Event("load"));
      fontEvents.dispatchEvent(new Event("loadingdone"));
      fontEvents.dispatchEvent(new Event("loadingerror"));
    });
    await act(async () => {
      fontReady.resolve();
      await fontReady.promise;
    });
    expect(result.current).toBeNull();
    expect(body.measure).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expect(observers).toHaveLength(0);
    expect(
      windowAdd.mock.calls.filter(([type]) =>
        ["scroll", "resize"].includes(type),
      ),
    ).toHaveLength(0);
    expect(bodyAdd).not.toHaveBeenCalled();
    expect(fontAdd).not.toHaveBeenCalled();
    expect(readFontReady).not.toHaveBeenCalled();
  });

  it("clears a measured value and cancels pending work when disabled, then measures on re-enable", () => {
    const body = article(-1000);
    const view = renderHook(
      ({ enabled }) => useReadingProgress(body.ref, enabled),
      {
        initialProps: { enabled: true },
      },
    );
    flushFrame();
    expect(view.result.current).toBe(0.5);
    scroll();
    view.rerender({ enabled: false });
    expect(view.result.current).toBeNull();
    expect(frames.size).toBe(0);
    expect(
      observers.every((observer) => observer.disconnect.mock.calls.length > 0),
    ).toBe(true);
    scroll();
    expect(frames.size).toBe(0);
    body.geometry.top = -1500;
    view.rerender({ enabled: true });
    expect(view.result.current).toBeNull();
    expect(frames.size).toBe(1);
    flushFrame();
    expect(view.result.current).toBe(0.75);
  });

  it("disconnects and removes listeners, cancels queued work, and ignores stale callbacks and late fonts", async () => {
    const body = article(-1000);
    const windowAdd = vi.spyOn(window, "addEventListener");
    const windowRemove = vi.spyOn(window, "removeEventListener");
    const bodyAdd = vi.spyOn(body.element, "addEventListener");
    const bodyRemove = vi.spyOn(body.element, "removeEventListener");
    const fontAdd = vi.spyOn(fontEvents, "addEventListener");
    const fontRemove = vi.spyOn(fontEvents, "removeEventListener");
    const view = renderHook(() => useReadingProgress(body.ref));
    flushFrame();
    scroll();
    const queued = [...frames.entries()];
    expect(queued).toHaveLength(1);
    view.unmount();
    expect(cancelAnimationFrame).toHaveBeenCalledWith(queued[0][0]);
    expect(frames.size).toBe(0);
    expect(
      observers.every((observer) => observer.disconnect.mock.calls.length > 0),
    ).toBe(true);
    for (const type of ["scroll", "resize"]) {
      const registration = windowAdd.mock.calls.find(
        ([event]) => event === type,
      );
      expect(registration).toBeDefined();
      expect(
        windowRemove.mock.calls.some(
          ([event, listener]) =>
            event === type && listener === registration?.[1],
        ),
      ).toBe(true);
    }
    const load = bodyAdd.mock.calls.find(([event]) => event === "load");
    expect(load).toBeDefined();
    const capture = load?.[2];
    expect(typeof capture === "boolean" ? capture : capture?.capture).toBe(
      true,
    );
    expect(
      bodyRemove.mock.calls.some(
        ([event, listener]) => event === "load" && listener === load?.[1],
      ),
    ).toBe(true);
    for (const type of ["loadingdone", "loadingerror"]) {
      const registration = fontAdd.mock.calls.find(([event]) => event === type);
      expect(registration).toBeDefined();
      expect(
        fontRemove.mock.calls.some(
          ([event, listener]) =>
            event === type && listener === registration?.[1],
        ),
      ).toBe(true);
    }
    const scheduled = vi.mocked(requestAnimationFrame).mock.calls.length;
    await act(async () => {
      for (const [, callback] of queued) callback(32);
      for (const observer of observers) observer.notify(body.element);
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
      body.element.dispatchEvent(new Event("load"));
      fontEvents.dispatchEvent(new Event("loadingdone"));
      fontEvents.dispatchEvent(new Event("loadingerror"));
      fontReady.resolve();
      await fontReady.promise;
    });
    expect(requestAnimationFrame).toHaveBeenCalledTimes(scheduled);
    expect(body.measure).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
  });
});
