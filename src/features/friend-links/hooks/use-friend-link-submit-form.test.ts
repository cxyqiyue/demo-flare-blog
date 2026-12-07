// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ submit: vi.fn() }));
vi.mock("../api/friend-links.user.api", () => ({
  submitFriendLinkFn: api.submit,
}));
vi.mock("../api/friend-links.admin.api", () => ({
  approveFriendLinkFn: vi.fn(),
  createFriendLinkFn: vi.fn(),
  deleteFriendLinkFn: vi.fn(),
  rejectFriendLinkFn: vi.fn(),
  updateFriendLinkFn: vi.fn(),
}));
vi.mock("../queries", () => ({
  FRIEND_LINKS_KEYS: {
    mine: ["friend-links", "mine"],
    mineForViewer: (viewer: string | null) => [
      "friend-links",
      "mine",
      "viewer",
      viewer,
    ],
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  Link: ({ children, to }: { children: ReactNode; to: string }) =>
    createElement("a", { href: to }, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { SubmitFriendLinkPage as DefaultPage } from "@/features/theme/themes/default/pages/submit-friend-link/page";
import { SubmitFriendLinkPage as FlarePage } from "@/features/theme/themes/flare/pages/submit-friend-link/page";
import { SubmitFriendLinkPage as FuwariPage } from "@/features/theme/themes/fuwari/pages/submit-friend-link/page";
import { useFriendLinkSubmitForm } from "./use-friend-link-submit-form";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  api.submit.mockReset();
});
afterEach(cleanup);

for (const [name, Page] of [
  ["default", DefaultPage],
  ["flare", FlarePage],
  ["fuwari", FuwariPage],
] as const) {
  describe(name + " real friend-link form", () => {
    function mount() {
      const client = new QueryClient({
        defaultOptions: { mutations: { retry: false } },
      });
      let submission: Promise<void> | undefined;
      function Caller() {
        const form = useFriendLinkSubmitForm("reader@example.com");
        const handleSubmit: typeof form.handleSubmit = (event) => {
          submission = form.handleSubmit(event);
          return submission;
        };
        return createElement(Page, {
          form: { ...form, handleSubmit },
          myLinks: [],
        });
      }
      const view = render(
        createElement(QueryClientProvider, { client }, createElement(Caller)),
      );
      const input = (field: string) =>
        view.container.querySelector<HTMLInputElement>(
          '[name="' + field + '"]',
        )!;
      fireEvent.change(input("siteName"), {
        target: { value: "Submitted site" },
      });
      fireEvent.change(input("siteUrl"), {
        target: { value: "https://example.com" },
      });
      fireEvent.change(input("description"), {
        target: { value: "Original description" },
      });
      return {
        ...view,
        input,
        get submission() {
          return submission;
        },
        submit: async () => {
          fireEvent.submit(view.container.querySelector("form")!);
          await waitFor(() => expect(api.submit).toHaveBeenCalledTimes(1));
        },
      };
    }

    it.each([
      "business",
      "network",
    ])("preserves input after a %s failure", async (failure) => {
      const response = deferred<unknown>();
      api.submit.mockReturnValue(response.promise);
      const view = mount();
      await view.submit();
      await act(async () => {
        if (failure === "network") response.reject(new Error("offline"));
        else response.resolve({ error: { reason: "DUPLICATE_URL" } });
        await expect(view.submission).resolves.toBeUndefined();
      });
      expect(api.submit).toHaveBeenCalledTimes(1);
      expect(view.input("siteName").value).toBe("Submitted site");
      expect(view.input("description").value).toBe("Original description");
    });

    it("clears an unchanged form only after actual success", async () => {
      const response = deferred<unknown>();
      api.submit.mockReturnValue(response.promise);
      const view = mount();
      await view.submit();
      await act(async () => {
        response.resolve({ data: { id: 1 } });
        await expect(view.submission).resolves.toBeUndefined();
      });
      await waitFor(() => {
        for (const field of ["siteName", "siteUrl", "description", "logoUrl"]) {
          expect(view.input(field).value).toBe("");
        }
      });
      expect(view.input("contactEmail").value).toBe("reader@example.com");
      api.submit.mockResolvedValueOnce({ data: { id: 2 } });
      fireEvent.change(view.input("siteName"), {
        target: { value: "Next site" },
      });
      fireEvent.change(view.input("siteUrl"), {
        target: { value: "https://next.example.com" },
      });
      fireEvent.submit(view.container.querySelector("form")!);
      await act(async () => {
        await expect(view.submission).resolves.toBeUndefined();
      });
      expect(api.submit).toHaveBeenCalledTimes(2);
      expect(api.submit).toHaveBeenLastCalledWith({
        data: {
          siteName: "Next site",
          siteUrl: "https://next.example.com",
          description: "",
          logoUrl: "",
          contactEmail: "reader@example.com",
        },
      });
    });

    it.each([
      ["siteName", "New unsent name"],
      ["siteUrl", "https://new-unsent.example.com"],
      ["description", "New unsent description"],
      ["logoUrl", "https://example.com/new-logo.png"],
      ["contactEmail", "new-reader@example.com"],
    ])("retains a %s edit typed while a successful submission was pending", async (field, value) => {
      const response = deferred<unknown>();
      api.submit.mockReturnValue(response.promise);
      const view = mount();
      await view.submit();
      fireEvent.change(view.input(field), { target: { value } });
      await act(async () => {
        response.resolve({ data: { id: 1 } });
        await expect(view.submission).resolves.toBeUndefined();
      });
      expect(view.input(field).value).toBe(value);
      expect(view.input("siteName").value).toBe(
        field === "siteName" ? value : "Submitted site",
      );
      expect(view.input("description").value).toBe(
        field === "description" ? value : "Original description",
      );
    });
  });
}
