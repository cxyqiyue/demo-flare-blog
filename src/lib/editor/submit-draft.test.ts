import { describe, expect, it, vi } from "vitest";
import { submitUnchangedDraft } from "./submit-draft";

describe("submitUnchangedDraft", () => {
  it("preserves edits made while a save is pending", async () => {
    let finish!: (value: boolean) => void;
    let current = { text: "submitted" };
    const clear = vi.fn();
    const pending = submitUnchangedDraft(
      current,
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
      () => current,
      clear,
    );
    current = { text: "new draft" };
    finish(true);
    await pending;
    expect(clear).not.toHaveBeenCalled();
  });
  it("clears the successfully saved unchanged draft", async () => {
    const draft = { text: "submitted" };
    const clear = vi.fn();
    await submitUnchangedDraft(
      draft,
      async () => true,
      () => draft,
      clear,
    );
    expect(clear).toHaveBeenCalledOnce();
  });
  it("preserves a failed draft", async () => {
    const clear = vi.fn();
    await submitUnchangedDraft(
      "draft",
      async () => false,
      () => "draft",
      clear,
    );
    expect(clear).not.toHaveBeenCalled();
  });
});
