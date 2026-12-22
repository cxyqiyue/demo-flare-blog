// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
const mock = vi.hoisted(() => ({
  updateUser: vi.fn().mockResolvedValue({ error: null }),
  invalidateQueries: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => mock }));
vi.mock("@/features/auth/queries", () => ({
  AUTH_KEYS: { session: ["auth", "session"] },
}));
vi.mock("@/features/comments/queries", () => ({
  COMMENTS_KEYS: { all: ["comments"] },
}));
vi.mock("@/features/moments/queries", () => ({
  MOMENTS_KEYS: { publicPage: ["moments", "public-page"] },
}));
vi.mock("@/features/friend-links/queries", () => ({
  FRIEND_LINKS_KEYS: { approved: ["friend-links", "approved"] },
}));
vi.mock("@/lib/auth/auth.client", () => ({
  authClient: mock,
}));
vi.mock("@/lib/auth/auth-errors", () => ({
  getProfileAuthErrorMessage: vi.fn(),
}));

import { useProfileForm } from "./use-profile-form";

const user = { name: "Reader", image: "https://example.test/saved.png" };
function DraftPreview() {
  const form = useProfileForm({ user });
  return createElement(
    "form",
    { onSubmit: form.handleSubmit },
    createElement("button", { type: "submit" }, "Save"),
    form.errors.image?.message,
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
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it.each([
  "/images/profile.png",
  "/media/file/s3/images%2Fa.png",
  "https://cdn.test/me.png",
  "",
])("saves %s and refreshes profile consumers", async (image) => {
  render(createElement(DraftPreview));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: image } });
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() =>
    expect(mock.updateUser).toHaveBeenCalledWith({ name: user.name, image }),
  );
  expect(
    mock.invalidateQueries.mock.calls.map(([arg]) => arg.queryKey),
  ).toEqual([
    ["auth", "session"],
    ["comments"],
    ["moments", "public-page"],
    ["friend-links", "approved"],
  ]);
});
it.each([
  "//external.test/a.png",
  "/media/file/s3/",
  "/images/../a",
  "/images/%ZZ",
  "javascript:alert(1)",
])("rejects %s", async (value) => {
  render(createElement(DraftPreview));
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });
  fireEvent.click(screen.getByText("Save"));
  await screen.findByText("profile_validation_avatar_invalid");
  expect(mock.updateUser).not.toHaveBeenCalled();
});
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
