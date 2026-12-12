// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement, type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  theme: "default",
  create: vi.fn(),
  update: vi.fn(),
  close: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return state.theme === "flare";
  },
  get isFuwari() {
    return state.theme === "fuwari";
  },
}));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/features/friend-links/hooks/use-friend-links", () => ({
  useAdminFriendLinks: () => ({
    createAsync: state.create,
    updateAsync: state.update,
  }),
}));

import { AddFriendLinkModal } from "./add-friend-link-modal";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function Harness() {
  const [open, setOpen] = useState(true);
  return createElement(
    "div",
    null,
    createElement("button", { onClick: () => setOpen(true) }, "reopen"),
    createElement(AddFriendLinkModal, {
      isOpen: open,
      onClose: () => {
        state.close();
        setOpen(false);
      },
    }),
  );
}
function input(name: string) {
  return document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
}
function fill(name = "Submitted") {
  fireEvent.change(input("siteName"), { target: { value: name } });
  fireEvent.change(input("siteUrl"), {
    target: { value: "https://example.com" },
  });
}
function submit() {
  fireEvent.click(
    screen.getByText("friend_links_add_modal_submit").closest("button")!,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  state.create.mockReset().mockResolvedValue({ id: 41 });
  state.update.mockReset().mockResolvedValue({ data: { id: 41 }, error: null });
});
afterEach(cleanup);

describe.each([
  "default",
  "flare",
  "fuwari",
])("friend add save sessions (%s)", (theme) => {
  beforeEach(() => {
    state.theme = theme;
  });
  it("keeps a later draft and updates its created ID instead of creating twice", async () => {
    const pending = deferred<{ id: number }>();
    state.create.mockReturnValueOnce(pending.promise);
    render(createElement(Harness));
    fill();
    submit();
    await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
    expect(input("siteName").disabled).toBe(false);
    fireEvent.change(input("siteName"), { target: { value: "Later draft" } });
    await act(async () => {
      pending.resolve({ id: 41 });
      await pending.promise;
    });
    expect(input("siteName").value).toBe("Later draft");
    expect(state.close).not.toHaveBeenCalled();
    submit();
    await waitFor(() =>
      expect(state.update).toHaveBeenCalledWith({
        data: expect.objectContaining({ id: 41, siteName: "Later draft" }),
      }),
    );
    await waitFor(() => expect(state.close).toHaveBeenCalledOnce());
    expect(state.create).toHaveBeenCalledOnce();
  });
  it("ignores an old success after close and reopen", async () => {
    const pending = deferred<{ id: number }>();
    state.create.mockReturnValueOnce(pending.promise);
    render(createElement(Harness));
    fill();
    submit();
    await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
    fireEvent.click(
      screen.getByText("friend_links_batch_cancel").closest("button")!,
    );
    expect(state.close).toHaveBeenCalledOnce();
    expect(document.querySelector('input[name="siteName"]')).toBeNull();
    fireEvent.click(screen.getByText("reopen"));
    fill("New session");
    await act(async () => {
      pending.resolve({ id: 41 });
      await pending.promise;
    });
    expect(input("siteName").value).toBe("New session");
    expect(state.close).toHaveBeenCalledOnce();
    submit();
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
    expect(state.update).not.toHaveBeenCalled();
  });
  it("keeps the draft on transport failure and on an update error receipt", async () => {
    const pending = deferred<{ id: number }>();
    state.create.mockReturnValueOnce(pending.promise);
    render(createElement(Harness));
    fill();
    submit();
    await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
    await act(async () => {
      pending.reject(new Error("synthetic failure"));
      await pending.promise.catch(() => {});
    });
    expect(input("siteName").value).toBe("Submitted");
    expect(state.close).not.toHaveBeenCalled();
    const retry = deferred<{ id: number }>();
    state.create.mockReturnValueOnce(retry.promise);
    submit();
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
    fireEvent.change(input("siteName"), { target: { value: "Later draft" } });
    await act(async () => {
      retry.resolve({ id: 41 });
      await retry.promise;
    });
    state.update.mockResolvedValueOnce({
      data: null,
      error: { reason: "NOT_FOUND" },
    });
    submit();
    await waitFor(() => expect(state.update).toHaveBeenCalledOnce());
    expect(input("siteName").value).toBe("Later draft");
    expect(state.close).not.toHaveBeenCalled();
  });
});
