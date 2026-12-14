// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/lib/auth/auth.client", () => ({
  authClient: { updateUser: vi.fn() },
}));
vi.mock("@/lib/auth/auth-errors", () => ({
  getProfileAuthErrorMessage: vi.fn(),
}));
import { useProfileForm } from "./use-profile-form";
const user = { name: "Reader", image: "https://example.test/saved.png" };
function DraftPreview() {
  const form = useProfileForm({ user });
  return createElement(
    "div",
    null,
    createElement("input", {
      "aria-label": "Draft image",
      ...form.register("image"),
    }),
    createElement(
      "output",
      { "aria-label": "Image preview" },
      form.imagePreview,
    ),
  );
}
afterEach(cleanup);
describe("Profile draft preview hook", () => {
  it("updates the explicit preview before saving and preserves clearing", () => {
    render(createElement(DraftPreview));
    const input = screen.getByRole("textbox", { name: "Draft image" });
    expect(screen.getByLabelText("Image preview").textContent).toBe(user.image);
    fireEvent.change(input, {
      target: { value: "https://example.test/draft.png" },
    });
    expect(screen.getByLabelText("Image preview").textContent).toBe(
      "https://example.test/draft.png",
    );
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.getByLabelText("Image preview").textContent).toBe("");
  });
});
