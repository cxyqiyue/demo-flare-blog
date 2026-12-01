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
import { uploadEditorImage } from "@/features/image-hosting/utils/upload-editor-image";
import { AboutMarkdownEditor } from "./about-markdown-editor";

vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));
vi.mock("@/features/about/components/markdown-content", () => ({
  MarkdownContent: () => null,
}));
vi.mock("@/features/image-hosting/utils/upload-editor-image", () => ({
  uploadEditorImage: vi.fn(),
}));
vi.mock("@/lib/upload-progress-toast", () => ({
  showUploadProgressToast: () => ({ update: vi.fn(), done: vi.fn() }),
}));
vi.mock("@/lib/errors/error-handler", () => ({ handleServerError: vi.fn() }));
afterEach(cleanup);

describe("About editor draft lifecycle", () => {
  it("waits for pending images and inserts them into the latest draft before saving", async () => {
    let resolve!: (value: { url: string }) => void;
    vi.mocked(uploadEditorImage).mockImplementationOnce(() => new Promise(yes => { resolve = yes; }));
    const onSubmit = vi.fn().mockResolvedValue(true);
    const view = render(createElement(AboutMarkdownEditor, { initialTitle: "title", initialMarkdown: "before", onSubmit }));
    const input = view.container.querySelector('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["image"], "photo.png", { type: "image/png" })] } });
    const save = screen.getByRole("button", { name: "about_save" });
    expect(save.hasAttribute("disabled")).toBe(true);
    fireEvent.click(save);
    expect(onSubmit).not.toHaveBeenCalled();
    const textarea = screen.getByPlaceholderText("about_editor_placeholder") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "new input" } }); textarea.setSelectionRange(0, 9);
    await act(async () => { resolve({ url: "https://image.example/photo.png" }); });
    expect(textarea.value).toContain("new input"); expect(textarea.value).toContain("https://image.example/photo.png");
    await act(async () => { fireEvent.click(save); });
    expect(onSubmit).toHaveBeenCalledWith("title", expect.stringContaining("https://image.example/photo.png"));
  }, 15000);
  it("keeps a line prefix when inserting a Markdown template mid-line", () => {
    render(
      createElement(AboutMarkdownEditor, {
        initialTitle: "title",
        initialMarkdown: "prefix suffix",
        onSubmit: async () => true,
      }),
    );
    const textarea = screen.getByPlaceholderText(
      "about_editor_placeholder",
    ) as HTMLTextAreaElement;
    textarea.setSelectionRange(7, 7);
    fireEvent.click(screen.getByTitle("about_editor_link"));
    expect(textarea.value.startsWith("prefix [")).toBe(true);
    expect(textarea.value.endsWith("suffix")).toBe(true);
  });
  it("keeps editing when the user types after save starts", async () => {
    let finish!: (saved: boolean) => void;
    const onSubmit = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const onCancel = vi.fn();
    render(
      createElement(AboutMarkdownEditor, {
        initialTitle: "title",
        initialMarkdown: "submitted",
        onSubmit,
        onCancel,
      }),
    );
    fireEvent.click(screen.getByText("about_save"));
    fireEvent.change(screen.getByPlaceholderText("about_editor_placeholder"), {
      target: { value: "next draft" },
    });
    await act(async () => {
      finish(true);
    });
    expect(onCancel).not.toHaveBeenCalled();
    expect(
      (
        screen.getByPlaceholderText(
          "about_editor_placeholder",
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("next draft");
  });
});
