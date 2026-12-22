// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LegacyS3Panel } from "./legacy-s3-panel";

const api = vi.hoisted(() => ({ reconcile: vi.fn() }));
vi.mock("@/features/media/api/legacy-s3.api", () => ({
  reconcileLegacyS3Fn: api.reconcile,
}));
vi.mock("@/paraglide/runtime", () => ({ getLocale: () => "en" }));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));

function preview(overrides: Record<string, unknown> = {}) {
  return {
    rows: [
      { id: 1, fileName: "one.png", status: "ready" },
      { id: 2, fileName: "two.png", status: "unavailable" },
    ],
    next: 2,
    confirmation: "a".repeat(64),
    updated: 0,
    stale: false,
    ...overrides,
  };
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("legacy S3 migration panel", () => {
  it("previews manually and links only after explicit original-storage confirmation", async () => {
    api.reconcile.mockResolvedValueOnce(preview()).mockResolvedValueOnce({
      ...preview({ next: null, confirmation: null }),
      updated: 1,
    });
    render(<LegacyS3Panel />);
    fireEvent.click(screen.getByText("Preview images"));
    expect(api.reconcile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(/original S3/));

    fireEvent.click(screen.getByRole("button", { name: "Preview images" }));
    await screen.findByText("2 in this batch. 1 ready to link.");
    expect(api.reconcile).toHaveBeenNthCalledWith(1, { data: { after: 0 } });
    expect(screen.getByText("Object unavailable")).toBeTruthy();

    const link = screen.getByRole("button", { name: "Link batch (1)" });
    expect((link as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(
      screen.getByLabelText(/I confirm that the saved S3 connection/),
    );
    expect((link as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(link);

    await screen.findByText("Updated 1. Skipped 1.");
    expect(api.reconcile).toHaveBeenNthCalledWith(2, {
      data: { after: 0, confirm: "a".repeat(64) },
    });
  });

  it("rechecks stale previews and offers explicit pagination", async () => {
    api.reconcile
      .mockResolvedValueOnce(preview())
      .mockResolvedValueOnce(preview({ confirmation: "b".repeat(64) }))
      .mockResolvedValueOnce(preview({ stale: true, confirmation: null }));
    render(<LegacyS3Panel />);
    fireEvent.click(screen.getByText("Preview images"));
    expect(api.reconcile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(/original S3/));
    fireEvent.click(screen.getByRole("button", { name: "Preview images" }));
    fireEvent.click(await screen.findByLabelText(/I confirm that/));
    fireEvent.click(screen.getByText("Next batch"));
    const link = await screen.findByText("Link batch (1)");
    expect(api.reconcile).toHaveBeenLastCalledWith({ data: { after: 2 } });
    expect((link as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/I confirm that/));
    fireEvent.click(link);
    expect(api.reconcile).toHaveBeenLastCalledWith({
      data: { after: 2, confirm: "b".repeat(64) },
    });
    await screen.findByText("Preview expired. Updated 0. Recheck this batch.");
    expect(screen.queryByRole("button", { name: "Link batch (1)" })).toBeNull();
  });

  it("reports request errors and permits retry without linking", async () => {
    api.reconcile.mockRejectedValueOnce(new Error("request failed"));
    render(<LegacyS3Panel />);
    fireEvent.click(screen.getByText("Preview images"));
    expect(api.reconcile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(/original S3/));
    fireEvent.click(screen.getByRole("button", { name: "Preview images" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("Request failed"),
    );
    api.reconcile.mockResolvedValueOnce(
      preview({ rows: [], confirmation: null, next: null }),
    );
    fireEvent.click(screen.getByText("Recheck batch"));
    await screen.findByText("0 in this batch. 0 ready to link.");
    expect(api.reconcile).toHaveBeenLastCalledWith({ data: { after: 0 } });
    expect(screen.queryByRole("button", { name: /Link batch/ })).toBeNull();
  });
});
