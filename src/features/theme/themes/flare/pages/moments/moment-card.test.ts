// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { JSONContent } from "@tiptap/react";
import {
  type ChangeEvent,
  type ComponentProps,
  createElement,
  type ReactNode,
  useState,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MomentDeleteReceipt,
  MomentUpdateReceipt,
} from "@/features/moments/moment-management";
import type { MomentWithStats } from "@/features/moments/moments.schema";

vi.setConfig({ testTimeout: 15_000 });

const probe = vi.hoisted(() => ({
  search: {} as { momentId?: number; highlightCommentId?: number },
  error: vi.fn(),
  success: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@/features/moments/api/moments.admin.api", () => ({
  getMomentForEditFn: probe.read,
}));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  useSearch: () => probe.search,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("sonner", () => ({
  toast: { error: probe.error, success: probe.success },
}));
vi.mock("@/features/moments/utils/moment-images", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/features/moments/utils/moment-images")
  >()),
  collectImageUrls: () => ["https://example.test/draft.png"],
}));
vi.mock("@/features/moments/components/moment-render", () => ({
  renderMomentReact: () => null,
}));
vi.mock("@/features/moments/components/moment-video", () => ({
  MomentVideo: () => null,
}));
vi.mock("../../components/comments/view/comment-render", () => ({
  renderCommentReact: () => null,
}));
vi.mock("../../components/comments/view/comment-section", () => ({
  CommentSection: ({ momentId }: { momentId: number }) =>
    createElement("section", { "aria-label": `comments-${momentId}` }),
}));
vi.mock(
  "@/features/theme/themes/default/components/comments/view/comment-section",
  () => ({ CommentSection: () => null }),
);
vi.mock(
  "@/features/theme/themes/fuwari/components/comments/view/comment-section",
  () => ({ FuwariCommentSection: () => null }),
);
vi.mock("@/features/moments/components/moment-editor", () => ({
  MomentEditor: ({
    initialContent,
    onSubmit,
    onSaved,
    onCancel,
    isSubmitting,
  }: {
    initialContent: JSONContent;
    onSubmit: (content: JSONContent) => Promise<boolean>;
    onSaved: () => void;
    onCancel: () => void;
    isSubmitting: boolean;
  }) => {
    const [draft, setDraft] = useState(JSON.stringify(initialContent));
    return createElement(
      "div",
      null,
      createElement("textarea", {
        "aria-label": "Editor draft",
        value: draft,
        onChange: (event: ChangeEvent<HTMLTextAreaElement>) =>
          setDraft(event.currentTarget.value),
      }),
      createElement(
        "button",
        {
          type: "button",
          disabled: isSubmitting,
          onClick: async () => {
            if (await onSubmit(JSON.parse(draft))) onSaved();
          },
        },
        "Save draft",
      ),
      createElement(
        "button",
        { type: "button", onClick: onCancel },
        "Cancel draft",
      ),
    );
  },
}));

import { MomentCard as DefaultCard } from "../../../default/pages/moments/moment-card";
import { MomentCard as FuwariCard } from "../../../fuwari/pages/moments/moment-card";
import { MomentCard as FlareCard } from "./moment-card";

type CardProps = ComponentProps<typeof FlareCard>;
const originalContent: JSONContent = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Cached original" }] },
  ],
};
const freshContent: JSONContent = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "Authorized current body" }],
    },
  ],
};
const draftContent: JSONContent = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Unsaved draft" }] },
  ],
};
// The public list deliberately has no saveToken. Only the explicit management read provides it.
const moment: MomentWithStats = {
  id: 7,
  content: originalContent,
  images: [],
  videoUrl: null,
  authorUserId: "owner",
  author: { id: "owner", name: "Owner", image: null },
  createdAt: new Date("2026-12-01"),
  updatedAt: new Date("2026-12-01"),
  likeCount: 3,
  commentCount: 2,
  isLiked: false,
};
type EditBaseline = MomentWithStats & { saveToken: string | undefined };
function baseline(overrides: Partial<EditBaseline> = {}): EditBaseline {
  return {
    ...moment,
    content: freshContent,
    saveToken: "starting-token",
    ...overrides,
  };
}
type ReadResult = {
  error: { reason: string } | null;
  data: EditBaseline | null;
};
function result(overrides: Partial<EditBaseline> = {}): ReadResult {
  return { error: null, data: baseline(overrides) };
}
function props(overrides: Partial<CardProps> = {}): CardProps {
  return {
    moment,
    isAdmin: true,
    isSuperAdmin: false,
    currentUserId: "owner",
    onToggleLike: vi.fn(async () => true),
    onDelete: vi.fn(async () => ({ deleted: true as const })),
    onUpdate: vi.fn(async () => ({
      saved: true as const,
      saveToken: "saved-token",
    })),
    ...overrides,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function control(action: "edit" | "delete") {
  return screen.getByRole("button", {
    name: `announcements_actions_${action}`,
  }) as HTMLButtonElement;
}
async function startEditing() {
  fireEvent.click(control("edit"));
  return (await screen.findByRole("textbox", {
    name: "Editor draft",
  })) as HTMLTextAreaElement;
}
async function openDelete() {
  const opener = control("delete");
  act(() => opener.focus());
  fireEvent.click(opener);
  return await screen.findByRole("dialog");
}
function saveDraft() {
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
}
async function confirmDelete() {
  fireEvent.click(
    await screen.findByRole("button", { name: "moments_delete_confirm_btn" }),
  );
}
beforeEach(() => {
  probe.search = {};
  probe.read.mockReset().mockResolvedValue(result());
  probe.error.mockReset();
  probe.success.mockReset();
});
afterEach(cleanup);

describe.each([
  ["Default", DefaultCard],
  ["Flare", FlareCard],
  ["Fuwari", FuwariCard],
] as const)("%s moment management", (_theme, MomentCard) => {
  describe("moment owner permissions", () => {
    it.each([
      [false, false, "owner", "owner", false],
      [false, true, "other", "owner", false],
      [true, false, "owner", "owner", true],
      [true, false, "other", "owner", false],
      [true, false, null, null, false],
      [true, true, "other", "owner", true],
      [true, true, "other", null, true],
    ])("management controls respect admin=%s super=%s current=%s author=%s", (isAdmin, isSuperAdmin, currentUserId, authorUserId, allowed) => {
      render(
        createElement(
          MomentCard,
          props({
            isAdmin,
            isSuperAdmin,
            currentUserId,
            moment: { ...moment, authorUserId },
          }),
        ),
      );
      expect(
        screen.queryByRole("button", { name: "announcements_actions_edit" }) !==
          null,
      ).toBe(allowed);
      expect(
        screen.queryByRole("button", {
          name: "announcements_actions_delete",
        }) !== null,
      ).toBe(allowed);
      expect(
        screen.getByRole("button", {
          name:
            _theme === "Flare" ? "flare_moment_like" : String(moment.likeCount),
        }),
      ).toBeDefined();
      expect(
        screen.getByRole("button", {
          name:
            _theme === "Flare"
              ? "flare_moment_comments"
              : String(moment.commentCount),
        }),
      ).toBeDefined();
      expect(probe.read).not.toHaveBeenCalled();
    });

    it("closes editing and forbids new writes when ownership changes", async () => {
      const initial = props();
      const view = render(createElement(MomentCard, initial));
      await startEditing();
      view.rerender(
        createElement(MomentCard, { ...initial, currentUserId: "other" }),
      );
      expect(
        screen.queryByRole("textbox", { name: "Editor draft" }),
      ).toBeNull();
      expect(
        screen.queryByRole("button", { name: "announcements_actions_edit" }),
      ).toBeNull();
      expect(initial.onUpdate).not.toHaveBeenCalled();
    });

    it("closes an outstanding delete confirmation when the admin session is revoked", async () => {
      const initial = props();
      const view = render(createElement(MomentCard, initial));
      await openDelete();
      view.rerender(createElement(MomentCard, { ...initial, isAdmin: false }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(initial.onDelete).not.toHaveBeenCalled();
    });
  });

  describe("Flare authorized moment baseline reads", () => {
    it("does not read management data on mount and starts with the authorized body, images and video", async () => {
      probe.read.mockResolvedValue(
        result({
          images: ["https://example.test/current.png"],
          videoUrl: "https://example.test/current.mp4",
        }),
      );
      const view = render(createElement(MomentCard, props()));
      expect(moment).not.toHaveProperty("saveToken");
      expect(probe.read).not.toHaveBeenCalled();
      expect(view.container.textContent).not.toContain("starting-token");
      const editor = await startEditing();
      expect(probe.read).toHaveBeenCalledExactlyOnceWith({ data: { id: 7 } });
      expect(editor.value).toContain("Authorized current body");
      expect(editor.value).toContain("https://example.test/current.png");
      expect(editor.value).not.toContain("Cached original");
      expect(
        (
          screen.getByRole("textbox", {
            name: "moments_video_input_label",
          }) as HTMLInputElement
        ).value,
      ).toBe("https://example.test/current.mp4");
    });

    it("deduplicates management reads and prevents writes while the baseline is pending", async () => {
      const pending = deferred<ReadResult>();
      probe.read.mockReturnValue(pending.promise);
      const initial = props();
      render(createElement(MomentCard, initial));
      fireEvent.click(control("edit"));
      fireEvent.click(control("edit"));
      fireEvent.click(control("delete"));
      await waitFor(() => expect(probe.read).toHaveBeenCalledOnce());
      expect(control("edit").disabled).toBe(true);
      expect(control("edit").getAttribute("aria-busy")).toBe("true");
      expect(control("delete").disabled).toBe(true);
      expect(
        screen.queryByRole("textbox", { name: "Editor draft" }),
      ).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(initial.onUpdate).not.toHaveBeenCalled();
      expect(initial.onDelete).not.toHaveBeenCalled();
      await act(async () => pending.resolve(result()));
      expect(
        await screen.findByRole("textbox", { name: "Editor draft" }),
      ).toBeDefined();
    });

    it.each([
      "edit",
      "delete",
    ] as const)("recovers a rejected %s read without opening or writing and permits a deliberate retry", async (action) => {
      probe.read
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(result());
      const initial = props();
      render(createElement(MomentCard, initial));
      fireEvent.click(control(action));
      await waitFor(() =>
        expect(probe.error).toHaveBeenCalledWith("error_retry_failed"),
      );
      expect(control(action).disabled).toBe(false);
      expect(
        screen.queryByRole("textbox", { name: "Editor draft" }),
      ).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(initial.onUpdate).not.toHaveBeenCalled();
      expect(initial.onDelete).not.toHaveBeenCalled();
      if (action === "edit") await startEditing();
      else await openDelete();
      expect(probe.read).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["denied", { error: { reason: "PERMISSION_DENIED" }, data: null }],
      ["missing", { error: null, data: null }],
      ["tokenless", result({ saveToken: undefined })],
      ["blank token", result({ saveToken: " " })],
      ["different card", result({ id: 8 })],
      ["different owner", result({ authorUserId: "other" })],
    ])("refuses an unusable authorized baseline: %s", async (_, response) => {
      probe.read.mockResolvedValue(response);
      const initial = props();
      render(createElement(MomentCard, initial));
      fireEvent.click(control("edit"));
      await waitFor(() =>
        expect(probe.error).toHaveBeenCalledWith("error_retry_failed"),
      );
      expect(
        screen.queryByRole("textbox", { name: "Editor draft" }),
      ).toBeNull();
      expect(initial.onUpdate).not.toHaveBeenCalled();
      expect(control("edit").disabled).toBe(false);
    });

    it("lets a super administrator read another author's current baseline", async () => {
      probe.read.mockResolvedValue(result({ authorUserId: "other" }));
      render(createElement(MomentCard, props({ isSuperAdmin: true })));
      await startEditing();
      expect(probe.error).not.toHaveBeenCalled();
    });

    it.each([
      "edit",
      "delete",
    ] as const)("ignores an in-flight %s response after permission revocation", async (action) => {
      const pending = deferred<ReadResult>();
      probe.read.mockReturnValue(pending.promise);
      const initial = props();
      const view = render(createElement(MomentCard, initial));
      fireEvent.click(control(action));
      await waitFor(() => expect(probe.read).toHaveBeenCalledOnce());
      view.rerender(createElement(MomentCard, { ...initial, isAdmin: false }));
      await act(async () => pending.resolve(result()));
      expect(
        screen.queryByRole("textbox", { name: "Editor draft" }),
      ).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(initial.onUpdate).not.toHaveBeenCalled();
      expect(initial.onDelete).not.toHaveBeenCalled();
      expect(probe.error).not.toHaveBeenCalled();
    });

    it("discards an old session response after revoke/regrant while keeping the newer read", async () => {
      const old = deferred<ReadResult>();
      const current = deferred<ReadResult>();
      probe.read
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(current.promise);
      const initial = props({ isSuperAdmin: true });
      const view = render(createElement(MomentCard, initial));
      fireEvent.click(control("edit"));
      await waitFor(() => expect(probe.read).toHaveBeenCalledTimes(1));
      view.rerender(
        createElement(MomentCard, { ...initial, currentUserId: "new-super" }),
      );
      fireEvent.click(control("edit"));
      await waitFor(() => expect(probe.read).toHaveBeenCalledTimes(2));
      await act(async () => old.resolve(result({ saveToken: "old-session" })));
      expect(
        screen.queryByRole("textbox", { name: "Editor draft" }),
      ).toBeNull();
      expect(control("edit").disabled).toBe(true);
      await act(async () =>
        current.resolve(result({ saveToken: "current-session" })),
      );
      expect(
        await screen.findByRole("textbox", { name: "Editor draft" }),
      ).toBeDefined();
      saveDraft();
      await waitFor(() =>
        expect(initial.onUpdate).toHaveBeenLastCalledWith(
          7,
          expect.any(Object),
          ["https://example.test/draft.png"],
          null,
          "current-session",
        ),
      );
    });

    it("ignores a management read that settles after the card unmounts", async () => {
      const pending = deferred<ReadResult>();
      probe.read.mockReturnValue(pending.promise);
      const view = render(createElement(MomentCard, props()));
      fireEvent.click(control("delete"));
      await waitFor(() => expect(probe.read).toHaveBeenCalledOnce());
      view.unmount();
      await act(async () => pending.reject(new Error("late read")));
      expect(probe.error).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("moment late write receipts", () => {
    it.each([
      "identity",
      "object",
    ] as const)("does not apply an old update receipt after a %s switch and reopen", async (change) => {
      const pending = deferred<MomentUpdateReceipt>();
      const onUpdate = vi
        .fn()
        .mockImplementationOnce(() => pending.promise)
        .mockResolvedValue({ saved: false });
      const initial = props({ onUpdate });
      const view = render(createElement(MomentCard, initial));
      await startEditing();
      saveDraft();
      await waitFor(() => expect(onUpdate).toHaveBeenCalledOnce());
      view.rerender(
        createElement(MomentCard, {
          ...initial,
          ...(change === "identity"
            ? { isAdmin: false }
            : { moment: { ...moment, id: 8 } }),
        }),
      );
      expect(
        screen.queryByRole("textbox", { name: "Editor draft" }),
      ).toBeNull();
      view.rerender(createElement(MomentCard, initial));
      probe.read.mockResolvedValue(result({ saveToken: "new-session-token" }));
      const editor = await startEditing();
      fireEvent.change(editor, {
        target: { value: JSON.stringify(draftContent) },
      });
      await act(async () =>
        pending.resolve({ saved: true, saveToken: "old-write-token" }),
      );
      expect(editor.isConnected).toBe(true);
      expect(editor.value).toBe(JSON.stringify(draftContent));
      saveDraft();
      await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2));
      expect(onUpdate).toHaveBeenLastCalledWith(
        7,
        draftContent,
        ["https://example.test/draft.png"],
        null,
        "new-session-token",
      );
    });
  });

  describe("moment captured save tokens and draft recovery", () => {
    it("freezes the edit token and draft across cache refresh and failed saves, then reads again on reopen", async () => {
      const onUpdate = vi.fn(async () => ({ saved: false as const }));
      const initial = props({ onUpdate });
      const view = render(createElement(MomentCard, initial));
      const editor = await startEditing();
      fireEvent.change(editor, {
        target: { value: JSON.stringify(draftContent) },
      });
      probe.read.mockResolvedValue(result({ saveToken: "refreshed-token" }));
      view.rerender(
        createElement(MomentCard, {
          ...initial,
          moment: {
            ...moment,
            content: null,
            ...{ saveToken: "untrusted-list-token" },
          },
        }),
      );
      saveDraft();
      await waitFor(() =>
        expect(onUpdate).toHaveBeenCalledExactlyOnceWith(
          7,
          draftContent,
          ["https://example.test/draft.png"],
          null,
          "starting-token",
        ),
      );
      expect(editor.value).toBe(JSON.stringify(draftContent));
      expect(
        (
          screen.getByRole("button", {
            name: "Save draft",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false);
      saveDraft();
      await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2));
      expect(onUpdate).toHaveBeenLastCalledWith(
        7,
        draftContent,
        ["https://example.test/draft.png"],
        null,
        "starting-token",
      );
      expect(probe.read).toHaveBeenCalledOnce();
      fireEvent.click(screen.getByRole("button", { name: "Cancel draft" }));
      await startEditing();
      saveDraft();
      await waitFor(() =>
        expect(onUpdate).toHaveBeenLastCalledWith(
          7,
          expect.any(Object),
          ["https://example.test/draft.png"],
          null,
          "refreshed-token",
        ),
      );
      expect(probe.read).toHaveBeenCalledTimes(2);
    });

    it("takes a fresh token on every successful edit session and closes on save", async () => {
      const onUpdate = vi.fn(async () => ({
        saved: true as const,
        saveToken: "saved-token",
      }));
      probe.read
        .mockResolvedValueOnce(result({ saveToken: "fresh-before-open" }))
        .mockResolvedValueOnce(result({ saveToken: "rotated-after-save" }));
      render(createElement(MomentCard, props({ onUpdate })));
      await startEditing();
      saveDraft();
      await waitFor(() =>
        expect(
          screen.queryByRole("textbox", { name: "Editor draft" }),
        ).toBeNull(),
      );
      expect(onUpdate).toHaveBeenLastCalledWith(
        7,
        expect.any(Object),
        ["https://example.test/draft.png"],
        null,
        "fresh-before-open",
      );
      await startEditing();
      saveDraft();
      await waitFor(() =>
        expect(onUpdate).toHaveBeenLastCalledWith(
          7,
          expect.any(Object),
          ["https://example.test/draft.png"],
          null,
          "rotated-after-save",
        ),
      );
      expect(probe.read).toHaveBeenCalledTimes(2);
    });

    it("retains a failed delete dialog and its starting token until cancelled/reopened", async () => {
      const onDelete = vi.fn(async () => ({ deleted: false as const }));
      const initial = props({ onDelete });
      const view = render(createElement(MomentCard, initial));
      const opener = control("delete");
      const dialog = await openDelete();
      await waitFor(() => expect(document.activeElement).toBe(dialog));
      probe.read.mockResolvedValue(result({ saveToken: "refreshed-token" }));
      view.rerender(
        createElement(MomentCard, {
          ...initial,
          moment: { ...moment, ...{ saveToken: "untrusted-list-token" } },
        }),
      );
      await confirmDelete();
      await waitFor(() =>
        expect(onDelete).toHaveBeenCalledExactlyOnceWith(7, "starting-token"),
      );
      expect(screen.getByRole("dialog")).toBeDefined();
      await confirmDelete();
      await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(2));
      expect(onDelete).toHaveBeenLastCalledWith(7, "starting-token");
      expect(probe.read).toHaveBeenCalledOnce();
      fireEvent.click(screen.getByRole("button", { name: "common_cancel" }));
      expect(document.activeElement).toBe(opener);
      await openDelete();
      await confirmDelete();
      await waitFor(() =>
        expect(onDelete).toHaveBeenLastCalledWith(7, "refreshed-token"),
      );
      expect(probe.read).toHaveBeenCalledTimes(2);
    });

    it("prevents repeated delete requests while pending and restores focus on success", async () => {
      const pending = deferred<MomentDeleteReceipt>();
      const onDelete = vi.fn(() => pending.promise);
      render(createElement(MomentCard, props({ onDelete })));
      const opener = control("delete");
      await openDelete();
      await confirmDelete();
      const processing = screen.getByRole("button", {
        name: "common_processing",
      }) as HTMLButtonElement;
      expect(processing.disabled).toBe(true);
      fireEvent.click(processing);
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      expect(onDelete).toHaveBeenCalledOnce();
      expect(screen.getByRole("dialog")).toBeDefined();
      await act(async () => pending.resolve({ deleted: true }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(opener);
    });

    it("keeps the body, video and token when delete preparation fails during editing", async () => {
      const onUpdate = vi.fn(async () => ({ saved: false as const }));
      probe.read
        .mockResolvedValueOnce(result())
        .mockRejectedValueOnce(new Error("offline"));
      render(createElement(MomentCard, props({ onUpdate })));
      const editor = await startEditing();
      fireEvent.change(editor, {
        target: { value: JSON.stringify(draftContent) },
      });
      fireEvent.change(
        screen.getByRole("textbox", { name: "moments_video_input_label" }),
        { target: { value: "https://example.test/draft.mp4" } },
      );
      fireEvent.click(control("delete"));
      await waitFor(() =>
        expect(probe.error).toHaveBeenCalledWith("error_retry_failed"),
      );
      expect(editor.value).toBe(JSON.stringify(draftContent));
      expect(
        (
          screen.getByRole("textbox", {
            name: "moments_video_input_label",
          }) as HTMLInputElement
        ).value,
      ).toBe("https://example.test/draft.mp4");
      saveDraft();
      await waitFor(() =>
        expect(onUpdate).toHaveBeenLastCalledWith(
          7,
          draftContent,
          ["https://example.test/draft.png"],
          "https://example.test/draft.mp4",
          "starting-token",
        ),
      );
    });

    it("preserves the edit draft and token if the save callback throws", async () => {
      const onUpdate = vi
        .fn()
        .mockRejectedValueOnce(new Error("write offline"))
        .mockResolvedValue({ saved: false });
      render(createElement(MomentCard, props({ onUpdate })));
      const editor = await startEditing();
      fireEvent.change(editor, {
        target: { value: JSON.stringify(draftContent) },
      });
      saveDraft();
      await waitFor(() =>
        expect(probe.error).toHaveBeenCalledWith("error_retry_failed"),
      );
      expect(editor.value).toBe(JSON.stringify(draftContent));
      saveDraft();
      await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2));
      expect(onUpdate).toHaveBeenLastCalledWith(
        7,
        draftContent,
        ["https://example.test/draft.png"],
        null,
        "starting-token",
      );
      expect(probe.read).toHaveBeenCalledOnce();
    });

    it("preserves the delete confirmation and token if the delete callback throws", async () => {
      const onDelete = vi
        .fn()
        .mockRejectedValueOnce(new Error("write offline"))
        .mockResolvedValue({ deleted: false });
      render(createElement(MomentCard, props({ onDelete })));
      await openDelete();
      await confirmDelete();
      await waitFor(() =>
        expect(probe.error).toHaveBeenCalledWith("error_retry_failed"),
      );
      expect(screen.getByRole("dialog")).toBeDefined();
      await confirmDelete();
      await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(2));
      expect(onDelete).toHaveBeenLastCalledWith(7, "starting-token");
      expect(probe.read).toHaveBeenCalledOnce();
    });

    it("rejects an invalid video locally without discarding the editor draft", async () => {
      const initial = props();
      render(createElement(MomentCard, initial));
      const editor = await startEditing();
      fireEvent.change(editor, {
        target: { value: JSON.stringify(draftContent) },
      });
      fireEvent.change(
        screen.getByRole("textbox", { name: "moments_video_input_label" }),
        { target: { value: "not a video url" } },
      );
      saveDraft();
      await waitFor(() =>
        expect(probe.error).toHaveBeenCalledWith("moments_video_invalid_url"),
      );
      expect(initial.onUpdate).not.toHaveBeenCalled();
      expect(editor.value).toBe(JSON.stringify(draftContent));
    });
  });

  if (_theme === "Flare")
    it("keeps like and comment controls semantic and follows a later matching deep link", async () => {
      const initial = props({ isAdmin: false });
      const view = render(createElement(MomentCard, initial));
      const like = screen.getByRole("button", { name: "flare_moment_like" });
      expect(like.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(like);
      await waitFor(() =>
        expect(initial.onToggleLike).toHaveBeenCalledExactlyOnceWith(7),
      );
      const comments = screen.getByRole("button", {
        name: "flare_moment_comments",
      });
      expect(comments.getAttribute("aria-expanded")).toBe("false");
      const panel = document.getElementById(
        comments.getAttribute("aria-controls") ?? "",
      );
      expect(panel?.hidden).toBe(true);
      probe.search = { momentId: 7, highlightCommentId: 20 };
      view.rerender(createElement(MomentCard, initial));
      expect(comments.getAttribute("aria-expanded")).toBe("true");
      expect(panel?.hidden).toBe(false);
      expect(screen.getByRole("region", { name: "comments-7" })).toBeDefined();
      expect(probe.read).not.toHaveBeenCalled();
    });
});
