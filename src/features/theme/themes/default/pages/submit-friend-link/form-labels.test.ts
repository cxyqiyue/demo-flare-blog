// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ submit: vi.fn() }));
vi.mock("@/features/friend-links/hooks/use-friend-links", () => ({
  useFriendLinks: () => ({ submit: mocks.submit, isSubmitting: false }),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { useFriendLinkSubmitForm } from "@/features/friend-links/hooks/use-friend-link-submit-form";
import { FriendLinkSubmitForm } from "./form";

const labels = [
  ["siteName", "friend_link_field_site_name *"],
  ["siteUrl", "friend_link_field_site_url *"],
  ["description", "friend_link_field_description_default"],
  ["logoUrl", "friend_link_field_logo_url_default"],
  ["contactEmail", "friend_link_field_contact_email *"],
] as const;

function Caller() {
  const form = useFriendLinkSubmitForm("reader@example.com");
  return createElement(FriendLinkSubmitForm, { form });
}

beforeEach(() => mocks.submit.mockReset());
afterEach(cleanup);

describe("Default friend form real RHF labels", () => {
  it("resolves all five labels, validates errors and submits entered field values", async () => {
    mocks.submit.mockResolvedValue({ data: { id: 1 } });
    render(createElement(Caller));
    for (const [name, label] of labels) {
      const input = screen.getByLabelText(label) as HTMLInputElement;
      expect(input.tagName).toBe("INPUT");
      expect(input.name).toBe(name);
      expect(input.id).not.toBe("");
    }
    fireEvent.click(
      screen.getByRole("button", { name: "friend_link_submit_button_default" }),
    );
    const siteName = screen.getByLabelText(labels[0][1]) as HTMLInputElement;
    await waitFor(() =>
      expect(siteName.getAttribute("aria-invalid")).toBe("true"),
    );
    const errorId = siteName.getAttribute("aria-describedby");
    expect(document.getElementById(errorId ?? "")?.textContent).toBe(
      "friend_link_validation_required",
    );
    expect(document.activeElement).toBe(siteName);
    expect(mocks.submit).not.toHaveBeenCalled();
    const values = {
      siteName: "A friend's site",
      siteUrl: "https://friend.example.com",
      description: "A useful description",
      logoUrl: "https://friend.example.com/logo.png",
      contactEmail: "friend@example.com",
    };
    for (const [name, label] of labels)
      fireEvent.change(screen.getByLabelText(label), {
        target: { value: values[name] },
      });
    fireEvent.click(
      screen.getByRole("button", { name: "friend_link_submit_button_default" }),
    );
    await waitFor(() =>
      expect(mocks.submit).toHaveBeenCalledExactlyOnceWith({ data: values }),
    );
    await waitFor(() => expect(siteName.value).toBe(""));
    expect(siteName.getAttribute("aria-describedby")).toBeNull();
    expect(siteName.getAttribute("aria-invalid")).toBe("false");
  });

  it("uses distinct label targets for separate form instances", () => {
    const first = render(createElement(Caller));
    const second = render(createElement(Caller));
    for (const [, label] of labels) {
      const firstInput = within(first.container).getByLabelText(label);
      const secondInput = within(second.container).getByLabelText(label);
      expect(firstInput.id).not.toBe(secondInput.id);
      expect(firstInput.id).not.toBe("");
    }
  });
});
