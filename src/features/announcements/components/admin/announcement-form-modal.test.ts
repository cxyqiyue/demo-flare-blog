// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({ ClientOnly: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/ui/flare-dialog", () => ({ FlareDialog: ({children}: { children: ReactNode }) => createElement("div", null, children) }));
vi.mock("@/paraglide/messages", () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));
vi.mock("@/features/announcements/hooks/use-announcement-actions", () => ({ useCreateAnnouncement: () => ({ isPending: false, mutateAsync: api.create }), useUpdateAnnouncement: () => ({ isPending: false, mutateAsync: api.update }) }));
import AnnouncementFormModal from "./announcement-form-modal";
afterEach(cleanup); beforeEach(() => vi.clearAllMocks());
function fill() { fireEvent.change(screen.getByLabelText("announcements_create_label_title"), { target: { value: "Title" } }); fireEvent.change(screen.getByLabelText("announcements_create_label_subject"), { target: { value: "Subject" } }); fireEvent.change(screen.getByLabelText("announcements_create_label_body"), { target: { value: "Body" } }); }
describe("announcement draft sessions", () => {
  it("retains business failures", async () => {
    api.create.mockResolvedValue({ error: { reason: "FAILED" } }); const onClose = vi.fn();
    render(createElement(AnnouncementFormModal, { isOpen: true, onClose })); fill();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "announcements_create_submit" })); });
    expect(onClose).not.toHaveBeenCalled(); expect(screen.getByText("announcements_send_error")).toBeTruthy();
  });
  it("updates the created record when newer input remains after create finishes", async () => {
    let resolve!: (value: { data: { id: number } }) => void;
    api.create.mockImplementation(() => new Promise(yes => { resolve = yes; })); api.update.mockResolvedValue({ data: { id: 12 } }); const onClose = vi.fn();
    render(createElement(AnnouncementFormModal, { isOpen: true, onClose })); fill();
    fireEvent.click(screen.getByRole("button", { name: "announcements_create_submit" }));
    fireEvent.change(screen.getByLabelText("announcements_create_label_body"), { target: { value: "Next draft" } });
    await act(async () => { resolve({ data: { id: 12 } }); });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "announcements_create_submit" })); });
    expect(api.create).toHaveBeenCalledOnce(); expect(api.update).toHaveBeenCalledWith({ data: { id: 12, title: "Title", subject: "Subject", bodyHtml: "Next draft" } });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
