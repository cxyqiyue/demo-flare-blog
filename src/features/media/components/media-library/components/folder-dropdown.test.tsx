// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { FolderDropdown } from "./folder-dropdown";

const state = vi.hoisted(() => ({ isFlare: false, isFuwari: false }));
vi.mock("@/lib/theme-mode", () => state);
vi.mock("./portal-panel", () => ({
  PortalPanel: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
afterEach(cleanup);
it.each([
  "default",
  "flare",
  "fuwari",
])("%s distinguishes failed directory from empty and retries", async (theme) => {
  state.isFlare = theme === "flare";
  state.isFuwari = theme === "fuwari";
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce([]);
  render(
    <FolderDropdown
      value=""
      labelPrefix="Destination"
      folders={[{ key: "sub/", name: "sub" }]}
      loadFolders={load}
      onChange={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText(/Destination/));
  fireEvent.click(screen.getByText("/sub"));
  await screen.findByRole("alert");
  expect(screen.queryByText("media_empty_provider")).toBeNull();
  fireEvent.click(screen.getByText("error_retry"));
  await screen.findByText("media_empty_provider");
  expect(load.mock.calls).toEqual([["sub/"], ["sub/"]]);
});
