// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMarkdownMode } from "./markdown-mode";

vi.mock("@/features/import-export/utils/markdown-parser", () => ({
  markdownToJsonContent: async (text: string) => ({
    type: "doc",
    content: [{ type: "text", text }],
  }),
}));
vi.mock("@/features/import-export/utils/markdown-serializer", () => ({
  jsonContentToMarkdown: () => "rich draft",
}));
afterEach(cleanup);

describe("Markdown submission lifecycle", () => {
  it("retains source typed while submission is pending", async () => {
    let finish!: (result: boolean) => void;
    const submit = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = renderHook(() => useMarkdownMode("markdown"));
    act(() => result.current.setMarkdownText("submitted"));
    let pending!: Promise<boolean | undefined>;
    await act(async () => {
      pending = result.current.submitInMarkdown(submit);
      await Promise.resolve();
    });
    act(() => result.current.setMarkdownText("next draft"));
    await act(async () => {
      finish(true);
      await pending;
    });
    expect(result.current.markdownText).toBe("next draft");
    expect(result.current.converting).toBe(false);
  });
  it("clears unchanged source after success and prevents duplicate submission", async () => {
    let finish!: (result: boolean) => void;
    const submit = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = renderHook(() => useMarkdownMode("markdown"));
    act(() => result.current.setMarkdownText("submitted"));
    let pending!: Promise<boolean | undefined>;
    await act(async () => {
      pending = result.current.submitInMarkdown(submit);
      await Promise.resolve();
    });
    await act(async () => {
      expect(await result.current.submitInMarkdown(submit)).toBe(false);
    });
    await act(async () => {
      finish(true);
      await pending;
    });
    expect(result.current.markdownText).toBe("");
    expect(submit).toHaveBeenCalledOnce();
  });
});
