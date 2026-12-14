// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { FormProvider, type UseFormReturn, useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemConfig } from "@/features/config/config.schema";
import { SiteSettingsSection } from "./site-settings-section";

const theme = vi.hoisted(() => ({ isFlare: true, isFuwari: false }));
vi.mock("@/lib/theme-mode", () => theme);
vi.mock("@/features/config/components/asset-upload-field", () => ({
  AssetUploadField: () => null,
}));
vi.mock("@/features/config/components/social-links-editor", () => ({
  SocialLinksEditor: () => null,
}));
vi.mock("@/features/config/components/themes/default-theme-settings", () => ({
  DefaultThemeSettings: () => null,
}));
vi.mock("@/features/config/components/themes/flare-theme-settings", () => ({
  FlareThemeSettings: () => null,
}));
vi.mock("@/features/config/components/themes/fuwari-theme-settings", () => ({
  FuwariThemeSettings: () => null,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

const fields = [
  {
    name: "title",
    label: "settings_site_field_title",
    hint: "settings_site_field_title_hint",
  },
  { name: "author", label: "settings_site_field_author", hint: undefined },
  {
    name: "description",
    label: "settings_site_field_description",
    hint: "settings_site_field_description_hint",
  },
] as const;

function mount() {
  let form!: UseFormReturn<SystemConfig>;
  function Harness() {
    form = useForm<SystemConfig>({
      defaultValues: {
        site: {
          title: "Saved title",
          author: "Saved author",
          description: "Saved description",
        },
      },
    });
    return (
      <FormProvider {...form}>
        <SiteSettingsSection />
      </FormProvider>
    );
  }
  const view = render(<Harness />);
  return {
    ...view,
    get form() {
      return form;
    },
  };
}

beforeEach(() => {
  theme.isFlare = true;
  theme.isFuwari = false;
  vi.stubGlobal("__THEME_NAME__", "flare");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Flare site basic-field accessibility", () => {
  it("keeps exact field names and stable control IDs while errors appear and recover", () => {
    const view = mount();
    const controls = fields.map(({ label, hint }) => {
      const control = screen.getByRole("textbox", { name: label }) as
        | HTMLInputElement
        | HTMLTextAreaElement;
      expect(control.id).not.toBe("");
      expect(control.getAttribute("aria-invalid")).toBeNull();
      expect(control.getAttribute("aria-describedby")).toBe(
        hint ? `${control.id}-hint` : null,
      );
      if (hint)
        expect(document.getElementById(`${control.id}-hint`)?.textContent).toBe(
          hint,
        );
      return { control, id: control.id };
    });
    expect(new Set(controls.map(({ id }) => id)).size).toBe(3);

    act(() => {
      for (const { name } of fields) {
        view.form.setError(`site.${name}`, {
          type: "manual",
          message: `${name} is invalid`,
        });
      }
    });
    fields.forEach(({ name, label, hint }, index) => {
      const { control, id } = controls[index];
      expect(screen.getByRole("textbox", { name: label })).toBe(control);
      expect(control.id).toBe(id);
      expect(control.getAttribute("aria-invalid")).toBe("true");
      const ids = control.getAttribute("aria-describedby")?.split(" ");
      expect(ids).toEqual(
        hint ? [`${id}-hint`, `${id}-error`] : [`${id}-error`],
      );
      const error = document.getElementById(`${id}-error`);
      expect(error?.getAttribute("role")).toBe("alert");
      expect(error?.textContent).toBe(`${name} is invalid`);
    });

    act(() => view.form.clearErrors("site"));
    fields.forEach(({ label, hint }, index) => {
      const { control, id } = controls[index];
      expect(screen.getByRole("textbox", { name: label })).toBe(control);
      expect(control.id).toBe(id);
      expect(control.getAttribute("aria-invalid")).toBeNull();
      expect(control.getAttribute("aria-describedby")).toBe(
        hint ? `${id}-hint` : null,
      );
      expect(document.getElementById(`${id}-error`)).toBeNull();
    });
  });

  it("preserves all edited drafts and dirty state through validation error recovery", () => {
    const view = mount();
    for (const { name, label } of fields) {
      fireEvent.change(screen.getByRole("textbox", { name: label }), {
        target: { value: `Unsaved ${name}` },
      });
    }
    act(() => {
      for (const { name } of fields) {
        view.form.setError(`site.${name}`, {
          type: "manual",
          message: "Correct this draft",
        });
      }
    });
    act(() => view.form.clearErrors("site"));
    for (const { name, label } of fields) {
      expect(
        (screen.getByRole("textbox", { name: label }) as HTMLInputElement)
          .value,
      ).toBe(`Unsaved ${name}`);
      expect(view.form.getValues(`site.${name}`)).toBe(`Unsaved ${name}`);
      expect(view.form.getFieldState(`site.${name}`).isDirty).toBe(true);
    }
    expect(view.form.formState.submitCount).toBe(0);
  });

  it("assigns distinct IDs when two Flare sections are mounted", () => {
    const first = mount();
    const second = mount();
    const firstIds = Array.from(
      first.container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        "input[name],textarea[name]",
      ),
    ).map((element) => element.id);
    const secondIds = Array.from(
      second.container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        "input[name],textarea[name]",
      ),
    ).map((element) => element.id);
    expect(firstIds).toHaveLength(3);
    expect(secondIds).toHaveLength(3);
    expect(new Set([...firstIds, ...secondIds]).size).toBe(6);
  });

  it("leaves the existing default basic-field markup without the Flare-only attributes", () => {
    theme.isFlare = false;
    const view = mount();
    act(() =>
      view.form.setError("site.title", {
        type: "manual",
        message: "Title error",
      }),
    );
    for (const { name } of fields) {
      const control = view.container.querySelector(`[name="site.${name}"]`);
      expect(control?.getAttribute("id")).toBeNull();
      expect(control?.getAttribute("aria-invalid")).toBeNull();
      expect(control?.getAttribute("aria-describedby")).toBeNull();
    }
  });
});
