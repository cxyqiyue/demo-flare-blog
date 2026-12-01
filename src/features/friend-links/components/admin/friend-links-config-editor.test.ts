// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ settings: undefined as undefined | { friendLinks: { siteInfo: { name: string }; applyRules: never[] } }, save: vi.fn(), refetch: vi.fn() }));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn(), refetchQueries: state.refetch }) }));
vi.mock("@/features/config/hooks/use-system-setting", () => ({ useSystemSetting: () => ({ settings: state.settings, isLoading: false, saveSettingsSection: state.save }) }));
vi.mock("@/features/config/config.schema", () => ({ FRIEND_LINK_APPLY_RULES_MAX: 10 }));
vi.mock("@/features/config/queries", () => ({ CONFIG_KEYS: { system: ["config", "system"] } }));
vi.mock("@/features/friend-links/queries", () => ({ FRIEND_LINKS_KEYS: { config: ["friend-links", "config"] } }));
vi.mock("sonner", () => ({ toast: { loading: vi.fn(), success: vi.fn(), error: vi.fn() } }));
import { FriendLinksConfigEditor } from "./friend-links-config-editor";
beforeEach(() => { vi.clearAllMocks(); state.settings = undefined; }); afterEach(cleanup);
describe("friend-link configuration hydration", () => {
  it("offers retry and never exposes an empty-default save when loading failed", () => {
    render(createElement(FriendLinksConfigEditor));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.refetch).toHaveBeenCalledWith({ queryKey: ["config", "system"] });
    expect(state.save).not.toHaveBeenCalled();
  });
  it("hydrates the fetched config and permits saving only that draft", async () => {
    state.settings = { friendLinks: { siteInfo: { name: "Loaded site" }, applyRules: [] } }; state.save.mockResolvedValue({});
    render(createElement(FriendLinksConfigEditor));
    expect((screen.getByPlaceholderText("站点或博主名称") as HTMLInputElement).value).toBe("Loaded site");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    expect(state.save).toHaveBeenCalledWith({ data: expect.objectContaining({ section: "friendLinks", data: expect.objectContaining({ siteInfo: expect.objectContaining({ name: "Loaded site" }) }) }) });
  });
});
