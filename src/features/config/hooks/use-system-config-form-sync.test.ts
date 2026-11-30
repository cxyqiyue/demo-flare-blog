// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import { formSaveState, sectionSaveState } from "../utils/section-save-state";
import { useSystemConfigFormSync } from "./use-system-config-form-sync";

type SettingsForm = {
  email: { host: string };
  notification: {
    admin: { channels: { email: boolean; webhook: boolean } };
    user: { emailEnabled: boolean };
    webhooks: Array<{ id: string }>;
  };
};

const initialSettings: SettingsForm = {
  email: { host: "old.example" },
  notification: {
    admin: { channels: { email: true, webhook: true } },
    user: { emailEnabled: true },
    webhooks: [{ id: "saved" }],
  },
};

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function useFormHarness({ settings }: { settings: SettingsForm }) {
  const methods = useForm<SettingsForm>({ defaultValues: initialSettings });
  methods.register("email.host");
  methods.register("notification.admin.channels.email");
  methods.register("notification.admin.channels.webhook");
  methods.register("notification.user.emailEnabled");
  methods.register("notification.webhooks.0.id");
  const withSaveProtection = useSystemConfigFormSync(
    settings,
    methods.reset,
    true,
  );
  const { dirtyFields, isDirty, defaultValues } = methods.formState;
  return { methods, withSaveProtection, dirtyFields, isDirty, defaultValues };
}

const refetchTimings = ["during save", "after save"] as const;

afterEach(() => cleanup());

describe("useSystemConfigFormSync", () => {
  it.each(
    refetchTimings,
  )("preserves reverted flags and unrelated edits when refetch arrives %s", async (timing) => {
    const request = deferred();
    const submitted: SettingsForm = {
      email: { host: "new.example" },
      notification: {
        ...initialSettings.notification,
        admin: { channels: { email: false, webhook: true } },
        user: { emailEnabled: false },
      },
    };
    const { result, rerender } = renderHook(useFormHarness, {
      initialProps: { settings: initialSettings },
    });

    act(() => {
      result.current.methods.setValue("email.host", "new.example", {
        shouldDirty: true,
      });
      result.current.methods.setValue(
        "notification.admin.channels.email",
        false,
        {
          shouldDirty: true,
        },
      );
      result.current.methods.setValue("notification.user.emailEnabled", false, {
        shouldDirty: true,
      });
      result.current.methods.setValue(
        "notification.webhooks.0.id",
        "in-flight",
        {
          shouldDirty: true,
        },
      );
    });

    let save!: Promise<void>;
    act(() => {
      save = result.current.withSaveProtection(async () => {
        await request.promise;
        const current = result.current.methods.getValues();
        const state = sectionSaveState(
          initialSettings,
          submitted,
          current,
          "email",
          [
            "notification.admin.channels.email",
            "notification.user.emailEnabled",
          ],
        );
        result.current.methods.reset(state.defaults);
        result.current.methods.reset(current, { keepDefaultValues: true });
      });
    });

    // A revert clears the field's dirty bit against the old baseline. It must
    // not let the save-triggered query overwrite this newer edit.
    act(() => {
      result.current.methods.setValue(
        "notification.admin.channels.email",
        true,
        {
          shouldDirty: true,
        },
      );
    });
    if (timing === "during save") rerender({ settings: submitted });
    expect(
      result.current.methods.getValues("notification.admin.channels.email"),
    ).toBe(true);

    await act(async () => {
      request.resolve();
      await save;
    });
    // In this case the first query-driven render/effect happens only after
    // the mutation callback and its guard have fully finished.
    if (timing === "after save") rerender({ settings: submitted });

    expect(
      result.current.methods.getValues("notification.admin.channels.email"),
    ).toBe(true);
    expect(
      result.current.defaultValues?.notification?.admin?.channels?.email,
    ).toBe(false);
    expect(result.current.isDirty).toBe(true);
    expect(
      result.current.dirtyFields.notification?.admin?.channels?.email,
    ).toBe(true);
    expect(result.current.dirtyFields.notification?.webhooks?.[0]?.id).toBe(
      true,
    );
    expect(result.current.methods.getValues("notification.webhooks")).toEqual([
      { id: "in-flight" },
    ]);
    expect(result.current.defaultValues?.notification?.webhooks).toEqual(
      initialSettings.notification.webhooks,
    );
  });

  it.each(
    refetchTimings,
  )("does not proceed with save-and-leave when new edits remain and refetch arrives %s", async (timing) => {
    const request = deferred();
    const submitted: SettingsForm = {
      ...initialSettings,
      email: { host: "new.example" },
    };
    const { result, rerender } = renderHook(useFormHarness, {
      initialProps: { settings: initialSettings },
    });
    act(() =>
      result.current.methods.setValue("email.host", "new.example", {
        shouldDirty: true,
      }),
    );
    let shouldProceed = false;
    let save!: Promise<void>;
    act(() => {
      save = result.current.withSaveProtection(async () => {
        await request.promise;
        const current = result.current.methods.getValues();
        const state = formSaveState(submitted, current);
        result.current.methods.reset(state.defaults);
        result.current.methods.reset(current, { keepDefaultValues: true });
        shouldProceed = state.shouldProceed;
      });
    });
    act(() =>
      result.current.methods.setValue(
        "notification.webhooks.0.id",
        "while-saving",
        { shouldDirty: true },
      ),
    );
    if (timing === "during save") rerender({ settings: submitted });
    await act(async () => {
      request.resolve();
      await save;
    });
    if (timing === "after save") rerender({ settings: submitted });
    expect(shouldProceed).toBe(false);
    expect(result.current.methods.getValues("notification.webhooks.0.id")).toBe(
      "while-saving",
    );
    expect(result.current.defaultValues?.notification?.webhooks).toEqual(
      initialSettings.notification.webhooks,
    );
    expect(result.current.dirtyFields.notification?.webhooks?.[0]?.id).toBe(
      true,
    );
    expect(result.current.dirtyFields.email?.host).toBeFalsy();
  });

  it("releases the guard and replays skipped settings after a rejected save", async () => {
    const request = deferred();
    const refetched: SettingsForm = {
      ...initialSettings,
      email: { host: "server.example" },
    };
    const { result, rerender } = renderHook(useFormHarness, {
      initialProps: { settings: initialSettings },
    });
    let save!: Promise<void>;
    act(() => {
      save = result.current.withSaveProtection(async () => {
        await request.promise;
        throw new Error("save failed");
      });
    });
    rerender({ settings: refetched });
    expect(result.current.methods.getValues("email.host")).toBe("old.example");
    await act(async () => {
      request.resolve();
      await expect(save).rejects.toThrow("save failed");
    });
    expect(result.current.methods.getValues("email.host")).toBe(
      "server.example",
    );
    rerender({ settings: { ...refetched, email: { host: "later.example" } } });
    expect(result.current.methods.getValues("email.host")).toBe(
      "later.example",
    );
  });
});
