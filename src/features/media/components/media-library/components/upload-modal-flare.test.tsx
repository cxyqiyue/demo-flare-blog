// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaProvider } from "@/features/media/media.schema";
import type { XhrUploadOptions, XhrUploadResult } from "@/lib/xhr-upload";

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  queryClient: { invalidateQueries: vi.fn() },
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => mocks.queryClient,
}));
vi.mock("@/features/media/queries", () => ({
  MEDIA_KEYS: { all: ["media"] },
}));
vi.mock("@/lib/xhr-upload", () => ({ xhrUpload: mocks.upload }));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, error: mocks.error },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy(
    {},
    {
      get: (_, key) => (params?: Record<string, unknown>) =>
        params
          ? `${String(key)}:${Object.values(params).join(",")}`
          : String(key),
    },
  ),
}));

import { useMediaUpload } from "../hooks/use-media-upload";
import { UploadModal } from "./upload-modal";

const provider: MediaProvider = {
  id: "first",
  name: "First",
  type: "s3",
  canList: true,
  canDelete: true,
  canUpload: true,
  canCreateFolder: true,
};

// Match MediaLibrary's wiring while keeping the real dialog and upload queue.
function UploadSession({
  source = provider,
  folder = "albums/original",
}: {
  source?: MediaProvider;
  folder?: string;
}) {
  const upload = useMediaUpload({ provider: source });
  return (
    <>
      <button type="button" onClick={() => upload.setIsOpen(true)}>
        Open uploads
      </button>
      <UploadModal
        isOpen={upload.isOpen}
        queue={upload.queue}
        isDragging={upload.isDragging}
        onClose={upload.reset}
        onBackground={() => upload.setIsOpen(false)}
        onFileSelect={(files) => upload.processFiles(files, folder)}
        onDragOver={upload.handleDragOver}
        onDragLeave={upload.handleDragLeave}
        onDrop={(event) => upload.handleDrop(event, folder)}
      />
    </>
  );
}

function deferred() {
  let resolve!: (value: XhrUploadResult<{ url: string }>) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<XhrUploadResult<{ url: string }>>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function openUploads() {
  fireEvent.click(screen.getByRole("button", { name: "Open uploads" }));
  return screen.getByRole("dialog", { name: "media_upload_modal_title" });
}

function chooseFiles(files: File[]) {
  const input = screen
    .getByRole("dialog")
    .querySelector<HTMLInputElement>(
      'input[type="file"]:not([webkitdirectory])',
    );
  if (!input) throw new Error("Upload file input is missing");
  // jsdom does not give a file input a nonempty value for synthetic changes.
  // Observe the setter so removing the reset cannot pass vacuously.
  const clearValue = vi.spyOn(input, "value", "set");
  fireEvent.change(input, { target: { files } });
  expect(clearValue).toHaveBeenLastCalledWith("");
  clearValue.mockRestore();
}

function request(index: number) {
  return mocks.upload.mock.calls[index][0] as XhrUploadOptions;
}

function file(name: string) {
  return new File([name], name, { type: "image/png" });
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe("Flare nonempty upload sessions", () => {
  it.each([
    "Escape",
    "overlay",
    "close",
    "cancel",
  ] as const)("%s cancels the active request, clears waiting files, and ignores a late response", async (dismissal) => {
    const pending = deferred();
    mocks.upload.mockReturnValueOnce(pending.promise);
    render(<UploadSession />);
    const dialog = openUploads();
    chooseFiles([file("active.png"), file("waiting.png")]);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(
      within(dialog).getByText("media_upload_status_waiting"),
    ).toBeTruthy();
    const active = request(0);

    if (dismissal === "Escape") fireEvent.keyDown(dialog, { key: "Escape" });
    else if (dismissal === "overlay") fireEvent.click(dialog.parentElement!);
    else {
      fireEvent.click(
        within(dialog).getByRole("button", {
          name:
            dismissal === "close" ? "common_close" : "media_upload_btn_cancel",
        }),
      );
    }

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(active.signal?.aborted).toBe(true);
    await act(async () => {
      active.onProgress?.(0.8);
      pending.resolve({ ok: true, data: { url: "active" } });
    });
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.queryClient.invalidateQueries).not.toHaveBeenCalled();
    openUploads();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByText("waiting.png")).toBeNull();
  });

  it("background keeps queued provider and folder identities and reopens the completed queue", async () => {
    const first = deferred();
    const second = deferred();
    mocks.upload
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const view = render(<UploadSession />);
    openUploads();
    chooseFiles([file("one.png"), file("two.png")]);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", { name: "media_upload_btn_background" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(request(0).signal?.aborted).toBe(false);

    view.rerender(
      <UploadSession
        source={{ ...provider, id: "different" }}
        folder="other"
      />,
    );
    await act(async () => {
      first.resolve({ ok: true, data: { url: "one" } });
    });
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(request(1).url).toBe("/api/media/upload/provider");
    expect(request(1).formData.get("providerId")).toBe("first");
    expect(request(1).formData.get("folder")).toBe("albums/original");
    expect(request(1).signal?.aborted).toBe(false);
    await act(async () => {
      second.resolve({ ok: true, data: { url: "two" } });
    });

    const dialog = openUploads();
    expect(
      within(dialog).getAllByText("media_upload_status_complete"),
    ).toHaveLength(2);
    expect(
      within(dialog)
        .getAllByRole("progressbar")
        .map((bar) => bar.getAttribute("value")),
    ).toEqual(["100", "100"]);
    expect(
      within(dialog).queryByRole("button", {
        name: "media_upload_btn_background",
      }),
    ).toBeNull();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "media_upload_btn_complete" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    openUploads();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(mocks.success).toHaveBeenCalledTimes(2);
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledTimes(2);
  });

  it.each([
    "response",
    "exception",
  ] as const)("a failed %s advances the queue and allows an explicit same-file submission without automatic retries", async (failure) => {
    const failed = deferred();
    const next = deferred();
    const retry = deferred();
    mocks.upload
      .mockReturnValueOnce(failed.promise)
      .mockReturnValueOnce(next.promise)
      .mockReturnValueOnce(retry.promise);
    render(<UploadSession />);
    const dialog = openUploads();
    const sameFile = file("failed.png");
    chooseFiles([sameFile, file("next.png")]);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    await act(async () => {
      if (failure === "response")
        failed.resolve({ ok: false, message: "Provider unavailable" });
      else failed.reject(new Error("Provider unavailable"));
    });

    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(within(dialog).getByText("media_upload_status_error")).toBeTruthy();
    expect(
      within(dialog).getByText("media_upload_log_error:Provider unavailable"),
    ).toBeTruthy();
    expect(
      within(dialog).getByText("media_upload_status_uploading"),
    ).toBeTruthy();
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith(
      "media_upload_fail:failed.png",
      { description: "Provider unavailable" },
    );
    expect(mocks.queryClient.invalidateQueries).not.toHaveBeenCalled();
    await act(async () => {
      next.resolve({ ok: true, data: { url: "next" } });
    });

    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(
      within(dialog).queryByRole("button", {
        name: "media_upload_btn_background",
      }),
    ).toBeNull();
    expect(
      within(dialog).getByRole("button", {
        name: "media_upload_btn_confirm_errors",
      }),
    ).toBeTruthy();
    chooseFiles([sameFile]);
    expect(mocks.upload).toHaveBeenCalledTimes(3);
    expect((request(2).formData.get("image") as File).name).toBe("failed.png");
    expect(
      within(dialog).getAllByRole("progressbar", { name: "failed.png" }),
    ).toHaveLength(2);
    expect(
      within(dialog).queryByRole("button", {
        name: "media_upload_btn_confirm_errors",
      }),
    ).toBeNull();
    await act(async () => {
      retry.resolve({ ok: true, data: { url: "retried" } });
    });

    expect(
      within(dialog).getAllByText("media_upload_status_complete"),
    ).toHaveLength(2);
    expect(
      within(dialog).getAllByText("media_upload_status_error"),
    ).toHaveLength(1);
    expect(mocks.error).toHaveBeenCalledTimes(1);
    expect(mocks.success).toHaveBeenCalledTimes(2);
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledTimes(2);
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "media_upload_btn_confirm_errors",
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    openUploads();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(mocks.upload).toHaveBeenCalledTimes(3);
  });
});
