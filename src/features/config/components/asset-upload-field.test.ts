// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { createElement, type ReactNode, useState } from "react";
import {
  FormProvider,
  type UseFieldArrayReturn,
  type UseFormReturn,
  useFieldArray,
  useForm,
} from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssetUploadField } from "./asset-upload-field";
import { SocialLinksEditor } from "./social-links-editor";

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  theme: "default",
}));
vi.mock("@/features/config/api/config.api", () => ({
  uploadSiteAssetFn: mocks.upload,
}));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, error: mocks.error },
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return mocks.theme === "flare";
  },
  get isFuwari() {
    return mocks.theme === "fuwari";
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));

type SocialRow = {
  platform: string;
  url: string;
  icon?: string;
  label?: string;
};
type Values = { site: { logo: string; other: string; social: SocialRow[] } };
const original = "/images/original.png";
const initialRows: SocialRow[] = [
  {
    platform: "custom",
    url: "https://a.example",
    icon: "/images/a.png",
    label: "A",
  },
  {
    platform: "custom",
    url: "https://b.example",
    icon: "/images/b.png",
    label: "B",
  },
];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const clients: QueryClient[] = [];
function wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    const next = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    clients.push(next);
    return next;
  });
  return createElement(QueryClientProvider, { client }, children);
}

function provideForm(form: UseFormReturn<Values>, content: ReactNode) {
  const props = { ...form, children: content };
  return createElement(FormProvider<Values>, props);
}

function assetHarness() {
  let form!: UseFormReturn<Values>;
  function Harness({
    name = "site.logo",
    identity = "logo",
    visible = true,
  }: {
    name?: string;
    identity?: string;
    visible?: boolean;
  }) {
    form = useForm<Values>({
      defaultValues: {
        site: { logo: original, other: original, social: initialRows },
      },
    });
    const { dirtyFields } = form.formState;
    void dirtyFields;
    return provideForm(
      form,
      visible
        ? createElement(AssetUploadField, {
            name,
            identity,
            assetPath: "logo",
            accept: ".png",
            label: "Asset",
          })
        : null,
    );
  }
  const view = render(createElement(Harness), { wrapper });
  return {
    ...view,
    get form() {
      return form;
    },
    Harness,
  };
}

function rowHarness() {
  let form!: UseFormReturn<Values>;
  let array!: UseFieldArrayReturn<Values, "site.social">;
  function Harness() {
    form = useForm<Values>({
      defaultValues: {
        site: { logo: original, other: original, social: initialRows },
      },
    });
    array = useFieldArray({ control: form.control, name: "site.social" });
    return provideForm(
      form,
      createElement(
        "div",
        null,
        ...array.fields.map((field, index) =>
          createElement(AssetUploadField, {
            key: field.id,
            name: `site.social.${index}.icon`,
            identity: field.id,
            assetPath: `social/custom-${field.id}`,
            accept: ".png",
            label: field.label ?? "Icon",
          }),
        ),
      ),
    );
  }
  const view = render(createElement(Harness), { wrapper });
  return {
    ...view,
    get form() {
      return form;
    },
    get array() {
      return array;
    },
  };
}

function startUpload(container: HTMLElement, index = 0) {
  const input =
    container.querySelectorAll<HTMLInputElement>("input[type=file]")[index];
  expect(input).toBeDefined();
  fireEvent.change(input, {
    target: { files: [new File(["image"], "icon.png", { type: "image/png" })] },
  });
}
async function finish(
  request: ReturnType<typeof deferred<{ url: string }>>,
  url = "/images/uploaded.png",
  pending = 0,
) {
  await act(async () => {
    request.resolve({ url });
    await request.promise;
  });
  await waitFor(() =>
    expect(
      clients.reduce((count, client) => count + client.isMutating(), 0),
    ).toBe(pending),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.theme = "default";
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("AssetUploadField request ownership", () => {
  it.each([
    "default",
    "flare",
    "fuwari",
  ])("applies an unchanged mounted field and marks it dirty in %s", async (theme) => {
    mocks.theme = theme;
    const request = deferred<{ url: string }>();
    mocks.upload.mockReturnValueOnce(request.promise);
    const view = assetHarness();
    startUpload(view.container);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    await finish(request);
    await waitFor(() =>
      expect(view.form.getValues("site.logo")).toBe("/images/uploaded.png"),
    );
    expect(view.form.getFieldState("site.logo").isDirty).toBe(true);
    expect(mocks.success).toHaveBeenCalledTimes(1);
  });

  it.each([
    "default",
    "flare",
    "fuwari",
  ])("keeps editable URL changes, including a revert, while pending in %s", async (theme) => {
    mocks.theme = theme;
    const request = deferred<{ url: string }>();
    mocks.upload.mockReturnValueOnce(request.promise);
    const view = assetHarness();
    startUpload(view.container);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    const input = view.container.querySelector<HTMLInputElement>(
      `input[name="site.logo"]`,
    )!;
    expect(input.disabled).toBe(false);
    expect(input.readOnly).toBe(false);
    fireEvent.change(input, {
      target: { value: "https://manual.example/icon.png" },
    });
    expect(view.form.getValues("site.logo")).toBe(
      "https://manual.example/icon.png",
    );
    fireEvent.change(input, { target: { value: original } });
    await finish(request);
    expect(view.form.getValues("site.logo")).toBe(original);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("preserves a newer programmatic value when the old upload completes", async () => {
    const request = deferred<{ url: string }>();
    mocks.upload.mockReturnValueOnce(request.promise);
    const view = assetHarness();
    startUpload(view.container);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    act(() =>
      view.form.setValue("site.logo", "https://new.example/logo.png", {
        shouldDirty: true,
      }),
    );
    await finish(request);
    expect(view.form.getValues("site.logo")).toBe(
      "https://new.example/logo.png",
    );
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("invalidates a request after a field identity changes even with the same launch value", async () => {
    const request = deferred<{ url: string }>();
    mocks.upload.mockReturnValueOnce(request.promise);
    const view = assetHarness();
    startUpload(view.container);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    view.rerender(
      createElement(view.Harness, { identity: "replacement-logo" }),
    );
    await finish(request);
    expect(view.form.getValues("site.logo")).toBe(original);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("does not write through an old name after the mounted field is retargeted", async () => {
    const request = deferred<{ url: string }>();
    mocks.upload.mockReturnValueOnce(request.promise);
    const view = assetHarness();
    startUpload(view.container);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    view.rerender(
      createElement(view.Harness, { name: "site.other", identity: "other" }),
    );
    await finish(request);
    expect(view.form.getValues("site.logo")).toBe(original);
    expect(view.form.getValues("site.other")).toBe(original);
  });

  it("ignores a completion after switching away and mounting the same field again", async () => {
    const request = deferred<{ url: string }>();
    mocks.upload.mockReturnValueOnce(request.promise);
    const view = assetHarness();
    startUpload(view.container);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    view.rerender(createElement(view.Harness, { visible: false }));
    view.rerender(createElement(view.Harness));
    await finish(request);
    expect(view.form.getValues("site.logo")).toBe(original);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("does not recreate a deleted row or overwrite a replacement at the same index", async () => {
    const request = deferred<{ url: string }>();
    mocks.upload.mockReturnValueOnce(request.promise);
    const view = rowHarness();
    startUpload(view.container, 1);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    act(() => view.array.remove(1));
    act(() => view.array.append({ ...initialRows[1], label: "replacement" }));
    await finish(request);
    expect(view.form.getValues("site.social")).toEqual([
      initialRows[0],
      { ...initialRows[1], label: "replacement" },
    ]);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("does not write a stale indexed name after deleting a preceding row", async () => {
    const request = deferred<{ url: string }>();
    mocks.upload.mockReturnValueOnce(request.promise);
    const view = rowHarness();
    startUpload(view.container, 1);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    act(() => view.array.remove(0));
    await finish(request);
    expect(view.form.getValues("site.social")).toEqual([initialRows[1]]);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("preserves both rows when an uploading row moves", async () => {
    const request = deferred<{ url: string }>();
    mocks.upload.mockReturnValueOnce(request.promise);
    const view = rowHarness();
    startUpload(view.container);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    act(() => view.array.move(0, 1));
    await finish(request);
    expect(view.form.getValues("site.social")).toEqual([
      initialRows[1],
      initialRows[0],
    ]);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("does not write or toast after the entire form unmounts", async () => {
    const request = deferred<{ url: string }>();
    mocks.upload.mockReturnValueOnce(request.promise);
    const view = assetHarness();
    startUpload(view.container);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => {
      request.resolve({ url: "/images/late.png" });
      await request.promise;
    });
    expect(view.form.getValues("site.logo")).toBe(original);
    expect(mocks.success).not.toHaveBeenCalled();
  });
});

describe("SocialLinksEditor asset storage identity", () => {
  it.each([
    "default",
    "flare",
    "fuwari",
  ])("does not reuse another row key after deletion, append or reopen in %s", async (theme) => {
    mocks.theme = theme;
    const oldRequest = deferred<{ url: string }>();
    const newRequest = deferred<{ url: string }>();
    const reopenRequest = deferred<{ url: string }>();
    mocks.upload
      .mockReturnValueOnce(oldRequest.promise)
      .mockReturnValueOnce(newRequest.promise)
      .mockReturnValueOnce(reopenRequest.promise);
    let form!: UseFormReturn<Values>;
    function Harness({ rows }: { rows: SocialRow[] }) {
      form = useForm<Values>({
        defaultValues: {
          site: { logo: original, other: original, social: rows },
        },
      });
      return provideForm(form, createElement(SocialLinksEditor));
    }
    const view = render(createElement(Harness, { rows: initialRows }), {
      wrapper,
    });
    expect(
      view.getByRole("combobox", {
        name: "settings_site_section_social_title 1",
      }),
    ).toBeTruthy();
    expect(
      view.getByRole("combobox", {
        name: "settings_site_section_social_title 2",
      }),
    ).toBeTruthy();
    startUpload(view.container, 1);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    const oldPath = (mocks.upload.mock.calls[0][0].data as FormData).get(
      "assetPath",
    );
    expect(String(oldPath).startsWith("social/custom-")).toBe(true);
    expect(oldPath).not.toBe("social/custom-1");
    const firstDelete = view.container
      .querySelector("svg.lucide-trash-2")!
      .closest("button")!;
    fireEvent.click(firstDelete);
    expect(form.getValues("site.social.0.icon")).toBe(initialRows[1].icon);
    fireEvent.click(view.getByText("settings_social_add"));
    const selects = view.container.querySelectorAll("select");
    fireEvent.change(selects[1], { target: { value: "custom" } });
    startUpload(view.container, 1);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(2));
    const newPath = (mocks.upload.mock.calls[1][0].data as FormData).get(
      "assetPath",
    );
    expect(newPath).not.toBe(oldPath);
    await finish(newRequest, "/images/c.png", 1);
    await finish(oldRequest, "/images/late-b.png");
    expect(form.getValues("site.social.0.icon")).toBe(initialRows[1].icon);
    expect(form.getValues("site.social.1.icon")).toBe("/images/c.png");
    const savedRows = structuredClone(form.getValues("site.social"));
    view.unmount();
    const reopened = render(createElement(Harness, { rows: savedRows }), {
      wrapper,
    });
    expect(form.getValues("site.social.0.icon")).toBe(initialRows[1].icon);
    startUpload(reopened.container);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(3));
    const reopenedPath = (mocks.upload.mock.calls[2][0].data as FormData).get(
      "assetPath",
    );
    expect(reopenedPath).not.toBe(oldPath);
    expect(reopenedPath).not.toBe(newPath);
    await finish(reopenRequest, "/images/new-b.png");
    await waitFor(() =>
      expect(form.getValues("site.social.0.icon")).toBe("/images/new-b.png"),
    );
    expect(form.getValues("site.social.1.icon")).toBe("/images/c.png");
  });
});

describe.each([
  "default",
  "flare",
  "fuwari",
])("asset preview recovery (%s)", (theme) => {
  beforeEach(() => {
    mocks.theme = theme;
  });
  it.each([
    "manual",
    "upload",
    "reset",
  ])("replaces a failed image after a %s URL change", async (change) => {
    const view = assetHarness();
    const oldImage = view.container.querySelector("img")!;
    fireEvent.error(oldImage);
    expect(
      oldImage.style.display === "none" ||
        oldImage.style.visibility === "hidden",
    ).toBe(true);
    if (change === "manual") {
      fireEvent.change(
        view.container.querySelector('input[name="site.logo"]')!,
        { target: { value: "/images/recovered.png" } },
      );
    } else if (change === "reset") {
      act(() =>
        view.form.reset({
          site: {
            logo: "/images/recovered.png",
            other: original,
            social: initialRows,
          },
        }),
      );
    } else {
      const request = deferred<{ url: string }>();
      mocks.upload.mockReturnValueOnce(request.promise);
      startUpload(view.container);
      await waitFor(() => expect(mocks.upload).toHaveBeenCalledOnce());
      await finish(request, "/images/recovered.png");
    }
    const image = view.container.querySelector("img")!;
    expect(image).not.toBe(oldImage);
    expect(image.getAttribute("src")).toBe("/images/recovered.png");
    fireEvent.load(image);
    expect(image.style.display).toBe("");
    expect(image.style.visibility).toBe("");
  });
});
