// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ui/flare-dialog", () => ({
  FlareDialog: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { BookmarkFormModal, EngineFormModal } from "./navigation-modals";

afterEach(cleanup);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
const engine = {
  id: 1,
  name: "First",
  urlTemplate: "https://example.com?q={query}",
  domain: "example.com",
  iconUrl: "",
  sortOrder: 0,
  enabled: true,
  isDefault: false,
};
describe("navigation form sessions", () => {
  it("submits edited Sort as a number and rejects empty or fractional input", async () => {
    const onSubmit = vi.fn().mockResolvedValue(false);
    render(
      createElement(EngineFormModal, {
        isOpen: true,
        onClose: vi.fn(),
        onSubmit,
        hasExisting: true,
        initialData: engine,
      }),
    );
    fireEvent.change(screen.getByLabelText("Sort"), {
      target: { value: "42" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "navigation_admin_edit" }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sortOrder: 42 }),
      engine.id,
    );
    fireEvent.change(screen.getByLabelText("Sort"), { target: { value: "" } });
    fireEvent.click(
      screen.getByRole("button", { name: "navigation_admin_edit" }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText("Sort"), {
      target: { value: "1.5" },
    });
    fireEvent.submit(screen.getByLabelText("Sort").closest("form")!);
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledOnce();
  });
  it("uses the newly persisted ID when more input remains after create", async () => {
    const pending = deferred<boolean | { id: number }>();
    const onClose = vi.fn();
    const onSubmit = vi
      .fn()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValue({ id: 40 });
    render(
      createElement(EngineFormModal, {
        isOpen: true,
        onClose,
        onSubmit,
        hasExisting: true,
      }),
    );
    fireEvent.change(screen.getByLabelText("navigation_field_name"), {
      target: { value: "First" },
    });
    fireEvent.change(screen.getByLabelText("navigation_field_url"), {
      target: { value: "https://example.com?q={query}" },
    });
    fireEvent.change(screen.getByLabelText("navigation_field_domain"), {
      target: { value: "example.com" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "navigation_admin_edit" }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.change(screen.getByLabelText("navigation_field_name"), {
      target: { value: "Next draft" },
    });
    await act(async () => {
      pending.resolve({ id: 40 });
    });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "navigation_admin_edit" }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "Next draft" }),
      40,
    );
  });
  it("does not let an old target response close a newly opened target", async () => {
    const pending = deferred<boolean>();
    const onClose = vi.fn();
    const onSubmit = vi.fn(() => pending.promise);
    const view = render(
      createElement(EngineFormModal, {
        isOpen: true,
        onClose,
        onSubmit,
        hasExisting: true,
        initialData: engine,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "navigation_admin_edit" }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledOnce();
    view.rerender(
      createElement(EngineFormModal, {
        isOpen: true,
        onClose,
        onSubmit,
        hasExisting: true,
        initialData: { ...engine, id: 2, name: "Second" },
      }),
    );
    await act(async () => {
      pending.resolve(true);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(
      (screen.getByLabelText("navigation_field_name") as HTMLInputElement)
        .value,
    ).toBe("Second");
  });
  it("preserves edits made during folder creation and reuses the created folder on retry", async () => {
    const folder = deferred<number | null>();
    const save = deferred<boolean>();
    const onClose = vi.fn();
    const onSubmit = vi.fn(() => save.promise);
    const onCreateFolder = vi.fn(() => folder.promise);
    render(
      createElement(BookmarkFormModal, {
        isOpen: true,
        onClose,
        onSubmit,
        onCreateFolder,
        folders: [],
        initialData: {
          id: 5,
          name: "Old",
          url: "https://example.com",
          folderId: null,
          sortOrder: 0,
        },
      }),
    );
    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(
      screen.getByRole("option", {
        name: "navigation_admin_folder_modal_add…",
      }),
    );
    fireEvent.change(
      screen.getByPlaceholderText("navigation_field_folder_name"),
      { target: { value: "New folder" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "navigation_admin_edit" }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onCreateFolder).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText("navigation_field_bookmark_name"), {
      target: { value: "New input" },
    });
    await act(async () => {
      folder.resolve(99);
    });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Old", folderId: 99 }),
      5,
    );
    await act(async () => {
      save.resolve(true);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(
      (
        screen.getByLabelText(
          "navigation_field_bookmark_name",
        ) as HTMLInputElement
      ).value,
    ).toBe("New input");
    fireEvent.click(
      screen.getByRole("button", { name: "navigation_admin_edit" }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onCreateFolder).toHaveBeenCalledOnce();
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "New input", folderId: 99 }),
      5,
    );
  });
});
