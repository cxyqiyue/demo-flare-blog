// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: {
    skills_manager_col_name: () => "Name",
    skills_manager_col_desc: () => "Description",
    skills_manager_inline_confirm: () => "Save",
    skills_manager_inline_cancel: () => "Cancel",
    skills_manager_inline_desc_placeholder: () => "Description",
  },
}));
vi.mock("@/features/skills/api/skills.api", () => ({
  createSkillFn: vi.fn(),
  deleteSkillFn: vi.fn(),
  getSkillsFn: vi.fn(),
  importSkillsFn: vi.fn(),
  updateSkillFn: vi.fn(),
}));

import { InlineSkillEditForm } from "./skill-manager";

afterEach(cleanup);

describe("default mobile inline skill editor", () => {
  it("trims and submits both fields from the visible save action", () => {
    const onSubmit = vi.fn();
    render(
      createElement(InlineSkillEditForm, {
        initialName: "Old",
        initialDescription: "Old desc",
        isSubmitting: false,
        onCancel: vi.fn(),
        onSubmit,
      }),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "  New name  " },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "  New description  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith({
      name: "New name",
      description: "New description",
    });
  });

  it("cancels without submitting and keeps save disabled for a blank name", () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    render(
      createElement(InlineSkillEditForm, {
        initialName: "Old",
        initialDescription: "Old desc",
        isSubmitting: false,
        onCancel,
        onSubmit,
      }),
    );
    const name = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "   " } });
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
