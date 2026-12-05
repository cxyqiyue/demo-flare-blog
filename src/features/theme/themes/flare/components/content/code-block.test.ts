// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeBlock } from "./code-block";

vi.mock("@/paraglide/messages", () => ({
  m: {
    common_copied: () => "Copied",
    common_copy_code: () => "Copy code",
    common_plain_text: () => "Plain text",
    flare_copy_failed: () =>
      "Copy failed. Select the code and copy it manually.",
  },
}));

const clipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);
const failureMessage = "Copy failed. Select the code and copy it manually.";

function mockClipboard(writeText?: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: writeText ? { writeText } : undefined,
  });
}

function deferredCopy() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { promise, resolve, reject };
}

async function copyCode() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
  });
}

afterEach(() => {
  cleanup();
  if (clipboardDescriptor) {
    Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  } else {
    Reflect.deleteProperty(navigator, "clipboard");
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Flare code block copy feedback", () => {
  it("announces successful copy without submitting its surrounding form", async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockResolvedValue(undefined);
    const submit = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault(),
    );
    mockClipboard(writeText);
    render(
      createElement(
        "form",
        { onSubmit: submit },
        createElement(CodeBlock, {
          code: "const answer = 42;",
          language: "ts",
        }),
      ),
    );
    const button = screen.getByRole("button", { name: "Copy code" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.className).toContain("size-11");
    expect(screen.getByRole("status").textContent).toBe("");

    await copyCode();

    expect(screen.getByRole("status").textContent).toBe("Copied");
    expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite");
    expect(writeText).toHaveBeenCalledExactlyOnceWith("const answer = 42;");
    expect(screen.getByText("const answer = 42;")).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("announces rejection while keeping code available for manual copying", async () => {
    mockClipboard(vi.fn().mockRejectedValue(new Error("permission denied")));
    render(createElement(CodeBlock, { code: "print('hi')", language: "py" }));

    await copyCode();

    expect(screen.getByRole("status").textContent).toBe(failureMessage);
    expect(screen.getByText("print('hi')")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("handles browsers without a clipboard API", async () => {
    mockClipboard();
    render(createElement(CodeBlock, { code: "plain text", language: null }));

    await copyCode();

    expect(screen.getByRole("status").textContent).toBe(failureMessage);
    expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
  });

  it.each([
    true,
    false,
  ])("keeps the latest request result when a stale request settles later (latest succeeds=%s)", async (latestSucceeds) => {
    const first = deferredCopy();
    const second = deferredCopy();
    mockClipboard(
      vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise),
    );
    render(createElement(CodeBlock, { code: "latest wins", language: "text" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));

    await act(async () => {
      if (latestSucceeds) second.resolve();
      else second.reject(new Error("latest failure"));
    });
    const expected = latestSucceeds ? "Copied" : failureMessage;
    expect(screen.getByRole("status").textContent).toBe(expected);

    await act(async () => {
      if (latestSucceeds) first.reject(new Error("stale failure"));
      else first.resolve();
    });
    expect(screen.getByRole("status").textContent).toBe(expected);
  });

  it("cancels the previous feedback timer when another copy is pending", async () => {
    vi.useFakeTimers();
    const pending = deferredCopy();
    mockClipboard(
      vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockReturnValueOnce(pending.promise),
    );
    render(createElement(CodeBlock, { code: "retry", language: "text" }));
    await copyCode();
    expect(vi.getTimerCount()).toBe(1);
    await copyCode();
    expect(vi.getTimerCount()).toBe(0);
    expect(screen.getByRole("status").textContent).toBe("");

    await act(async () => pending.reject(new Error("retry failed")));
    expect(screen.getByRole("status").textContent).toBe(failureMessage);
    act(() => vi.advanceTimersByTime(4999));
    expect(screen.getByRole("status").textContent).toBe(failureMessage);
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("clears feedback timers on unmount", async () => {
    vi.useFakeTimers();
    mockClipboard(vi.fn().mockResolvedValue(undefined));
    const view = render(
      createElement(CodeBlock, { code: "cleanup", language: "text" }),
    );
    await copyCode();
    expect(vi.getTimerCount()).toBe(1);

    view.unmount();

    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not create feedback timers after an in-flight copy outlives the component", async () => {
    vi.useFakeTimers();
    const pending = deferredCopy();
    mockClipboard(() => pending.promise);
    const view = render(
      createElement(CodeBlock, { code: "pending", language: null }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    view.unmount();

    await act(async () => pending.resolve());

    expect(vi.getTimerCount()).toBe(0);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
