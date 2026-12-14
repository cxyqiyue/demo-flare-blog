// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { PublicFriendLink } from "@/features/friend-links/friend-links.schema";
import { FriendLinkCard } from "./friend-link-card";

const link = {
  id: 1,
  siteName: "Friendly site",
  siteUrl: "https://friend.example",
  description: "A public friend link",
  logoUrl: "https://friend.example/logo.png",
  user: { image: "https://friend.example/avatar.png" },
} satisfies PublicFriendLink;
afterEach(cleanup);

describe("Flare friend link logo sources", () => {
  it("tries the logo then public user image then an accessible initial", () => {
    render(createElement(FriendLinkCard, { link }));
    expect(screen.getByRole("img").getAttribute("src")).toBe(link.logoUrl);
    fireEvent.error(screen.getByRole("img"));
    expect(screen.getByRole("img").getAttribute("src")).toBe(link.user.image);
    fireEvent.error(screen.getByRole("img"));
    const fallback = screen.getByRole("img", { name: link.siteName });
    expect(fallback.tagName).toBe("SPAN");
    expect(fallback.textContent).toBe("F");
  });

  it("starts with the user image when no logo is present and does not retry duplicates", () => {
    const view = render(
      createElement(FriendLinkCard, { link: { ...link, logoUrl: null } }),
    );
    expect(screen.getByRole("img").getAttribute("src")).toBe(link.user.image);
    view.rerender(
      createElement(FriendLinkCard, {
        link: { ...link, logoUrl: link.user.image },
      }),
    );
    fireEvent.error(screen.getByRole("img"));
    expect(screen.getByRole("img").tagName).toBe("SPAN");
  });

  it("retries from the first source when the public image inputs change", () => {
    const view = render(createElement(FriendLinkCard, { link }));
    fireEvent.error(screen.getByRole("img"));
    fireEvent.error(screen.getByRole("img"));
    view.rerender(
      createElement(FriendLinkCard, {
        link: { ...link, logoUrl: "https://friend.example/new.png" },
      }),
    );
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "https://friend.example/new.png",
    );
    view.rerender(createElement(FriendLinkCard, { link }));
    expect(screen.getByRole("img").getAttribute("src")).toBe(link.logoUrl);
  });
});
