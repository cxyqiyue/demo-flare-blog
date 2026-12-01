// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaProvider } from "@/features/media/media.schema";
import type { XhrUploadOptions, XhrUploadResult } from "@/lib/xhr-upload";
const mocks = vi.hoisted(() => ({ upload: vi.fn(), invalidate: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: mocks.invalidate }) }));
vi.mock("@/lib/xhr-upload", () => ({ xhrUpload: mocks.upload }));
vi.mock("@/features/media/queries", () => ({ MEDIA_KEYS: { all: ["media"] } }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/paraglide/messages", () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));
import { useMediaUpload } from "./use-media-upload";
const provider: MediaProvider = { id: "first", name: "First", type: "s3", canList: true, canDelete: true, canUpload: true, canCreateFolder: true };
function deferred() { let resolve!: (value: XhrUploadResult<{url: string}>) => void; const promise = new Promise<XhrUploadResult<{url: string}>>(yes => { resolve = yes; }); return { promise, resolve }; }
function file(name: string) { return new File([name], name, { type: "image/png" }); }
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);
describe("media upload sessions", () => {
  it("keeps tasks running in the background and preserves the enqueued provider", async () => {
    const first = deferred(); const second = deferred();
    mocks.upload.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    const { result, rerender } = renderHook(({ source }) => useMediaUpload({ provider: source }), { initialProps: { source: provider } });
    act(() => { result.current.setIsOpen(true); result.current.processFiles([file("one.png"), file("two.png")]); });
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    act(() => result.current.setIsOpen(false));
    rerender({ source: { ...provider, id: "different" } });
    const firstOptions = mocks.upload.mock.calls[0][0] as XhrUploadOptions;
    expect(firstOptions.signal?.aborted).toBe(false);
    await act(async () => { first.resolve({ ok: true, data: { url: "one" } }); });
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect((mocks.upload.mock.calls[1][0] as XhrUploadOptions).formData.get("providerId")).toBe("first");
    await act(async () => { second.resolve({ ok: true, data: { url: "two" } }); });
    expect(result.current.queue.map(item => item.status)).toEqual(["COMPLETE", "COMPLETE"]);
  });
  it("aborts cancellation and ignores old progress and completion without releasing a newer lock", async () => {
    const old = deferred(); const next = deferred(); const last = deferred();
    mocks.upload.mockImplementationOnce(() => old.promise).mockImplementationOnce(() => next.promise).mockImplementationOnce(() => last.promise);
    const { result } = renderHook(() => useMediaUpload({ provider }));
    act(() => result.current.processFiles([file("old.png")]));
    const oldOptions = mocks.upload.mock.calls[0][0] as XhrUploadOptions;
    act(() => result.current.reset());
    expect(oldOptions.signal?.aborted).toBe(true);
    act(() => result.current.processFiles([file("new.png"), file("waiting.png")]));
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    await act(async () => { oldOptions.onProgress?.(0.9); old.resolve({ ok: true, data: { url: "old" } }); });
    act(() => result.current.processFiles([file("extra.png")]));
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(result.current.queue.map(item => item.name)).toEqual(["new.png", "waiting.png", "extra.png"]);
    expect(result.current.queue[0].status).toBe("UPLOADING");
    expect(result.current.queue[0].progress).toBe(0);
    expect(mocks.success).not.toHaveBeenCalled();
    await act(async () => { next.resolve({ ok: true, data: { url: "new" } }); });
    expect(mocks.upload).toHaveBeenCalledTimes(3);
    act(() => result.current.reset());
    await act(async () => { last.resolve({ ok: false, message: "aborted" }); });
    expect(result.current.queue).toEqual([]);
    expect(mocks.error).not.toHaveBeenCalled();
  });
});
