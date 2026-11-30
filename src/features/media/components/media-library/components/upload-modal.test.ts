// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
const theme = vi.hoisted(() => ({ isFlare: false, isFuwari: false }));
vi.mock("@/lib/theme-mode", () => theme);
vi.mock("@tanstack/react-router", () => ({ ClientOnly: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/ui/flare-dialog", () => ({ FlareDialog: ({children}: { children: ReactNode }) => children }));
vi.mock("./folder-dropdown", () => ({ FolderDropdown: () => null }));
vi.mock("@/paraglide/messages", () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));
import { UploadModal } from "./upload-modal";
afterEach(cleanup);
it.each(["default", "flare", "fuwari"])("distinguishes background from cancellation in %s", (name) => {
  theme.isFlare = name === "flare"; theme.isFuwari = name === "fuwari";
  const onClose = vi.fn(); const onBackground = vi.fn();
  render(createElement(UploadModal, { isOpen: true, queue: [{ id: "one", name: "one.png", size: "1KB", progress: 10, status: "UPLOADING", log: "sending" }], isDragging: false, onClose, onBackground, onFileSelect: vi.fn(), onDragOver: vi.fn(), onDragLeave: vi.fn(), onDrop: vi.fn() }));
  fireEvent.click(screen.getByRole("button", { name: "media_upload_btn_background" }));
  expect(onBackground).toHaveBeenCalledOnce(); expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "media_upload_btn_cancel" }));
  expect(onClose).toHaveBeenCalledOnce();
});
