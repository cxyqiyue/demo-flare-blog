// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { type ComponentProps, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProfilePageProps } from "@/features/theme/contract/pages";
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@/features/oauth-clients/components/oauth-clients-section", () => ({
  OAuthClientsSection: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, ...props }: ComponentProps<"a"> & { to: string }) =>
    createElement("a", { ...props, href: to }),
}));
import { ProfilePage } from "./page";
const props: ProfilePageProps = {
  user: {
    id: "reader",
    name: "Reader",
    email: "reader@example.test",
    image: "https://example.test/saved.png",
  },
  profileForm: {
    register: (name) => ({
      name,
      onChange: vi.fn(),
      onBlur: vi.fn(),
      ref: vi.fn(),
    }),
    errors: {},
    handleSubmit: vi.fn(async () => {}),
    isSubmitting: false,
  },
  passwordForm: null,
  notification: {
    available: false,
    enabled: false,
    isLoading: false,
    isPending: false,
    toggle: vi.fn(),
  },
  subscription: {
    available: false,
    subscribed: false,
    isLoading: false,
    isPending: false,
    toggle: vi.fn(),
  },
  logout: vi.fn(async () => {}),
};
afterEach(cleanup);
describe("Flare profile image draft contract", () => {
  it("previews the current draft and clears it without falling back to the saved image", () => {
    const view = render(createElement(ProfilePage, props));
    expect(screen.getByRole("img").getAttribute("src")).toBe(props.user.image);
    view.rerender(
      createElement(ProfilePage, {
        ...props,
        profileForm: {
          ...props.profileForm,
          imagePreview: "https://example.test/draft.png",
        },
      }),
    );
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "https://example.test/draft.png",
    );
    view.rerender(
      createElement(ProfilePage, {
        ...props,
        profileForm: { ...props.profileForm, imagePreview: "" },
      }),
    );
    expect(screen.queryByRole("img")).toBeNull();
  });
});
