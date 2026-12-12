// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { FormProvider, type UseFormReturn, useForm } from "react-hook-form";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemConfig } from "@/features/config/config.schema";
import { ImageHostingSettingsSection } from "./image-hosting-settings-section";

const theme = vi.hoisted(() => ({ isFlare: true, isFuwari: false }));
const secretAvailable = vi.hoisted(() => vi.fn(() => false));
vi.mock("@/lib/theme-mode", () => theme);
vi.mock("@/features/config/hooks/use-settings-secrets", () => ({
  useSettingsSecrets: () => secretAvailable,
}));
vi.mock("@/features/config/components/secret-input", () => ({
  SecretInput: (props: ComponentProps<"input">) => <input {...props} />,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

type TestConnection = ComponentProps<
  typeof ImageHostingSettingsSection
>["testImageHostingConnection"];

function mount() {
  const testConnection = vi.fn<TestConnection>();
  let form!: UseFormReturn<SystemConfig>;
  function Harness() {
    form = useForm<SystemConfig>({
      defaultValues: {
        imageHosting: {
          activeProvider: "r2-native",
          r2Native: { pathPrefix: "saved/r2" },
          s3: {
            bucket: "saved-bucket",
            accessKeyId: "",
            secretAccessKey: "",
          },
          apiProviders: [],
        },
      },
    });
    return (
      <FormProvider {...form}>
        <ImageHostingSettingsSection
          testImageHostingConnection={testConnection}
        />
      </FormProvider>
    );
  }
  const view = render(<Harness />);
  return {
    ...view,
    testConnection,
    get form() {
      return form;
    },
  };
}

function expandProvider() {
  const toggle = screen.getByRole("button", { name: "common_expand_all" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(
    screen
      .getByRole("button", { name: "common_collapse" })
      .getAttribute("aria-expanded"),
  ).toBe("true");
}

function editR2Draft() {
  expandProvider();
  fireEvent.change(screen.getByPlaceholderText("images/blog"), {
    target: { value: "unsaved/r2" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe.each([
  { name: "Flare", isFlare: true },
  { name: "default", isFlare: false },
])("$name local provider expansion", ({ isFlare }) => {
  beforeEach(() => {
    theme.isFlare = isFlare;
    theme.isFuwari = false;
  });

  it("collapses and reopens the active provider without losing its dirty draft", () => {
    const view = mount();
    expect(screen.queryByPlaceholderText("images/blog")).toBeNull();
    editR2Draft();

    fireEvent.click(screen.getByRole("button", { name: "common_collapse" }));
    expect(screen.queryByPlaceholderText("images/blog")).toBeNull();
    expect(view.form.getValues("imageHosting.activeProvider")).toBe(
      "r2-native",
    );
    expect(view.form.getValues("imageHosting.r2Native.pathPrefix")).toBe(
      "unsaved/r2",
    );
    expect(
      view.form.getFieldState("imageHosting.r2Native.pathPrefix").isDirty,
    ).toBe(true);

    expandProvider();
    expect(
      (screen.getByPlaceholderText("images/blog") as HTMLInputElement).value,
    ).toBe("unsaved/r2");
    expect(view.testConnection).not.toHaveBeenCalled();
  });

  it("closes the previous panel on provider switches and preserves both drafts", () => {
    const view = mount();
    editR2Draft();

    const s3 = screen.getByRole("button", { name: /^S3 Compatible Storage/ });
    fireEvent.click(s3);
    expect(s3.getAttribute("aria-pressed")).toBe("true");
    expect(view.form.getValues("imageHosting.activeProvider")).toBe("s3");
    expect(screen.queryByPlaceholderText("images/blog")).toBeNull();
    expect(screen.queryByPlaceholderText("my-bucket")).toBeNull();

    expandProvider();
    fireEvent.change(screen.getByPlaceholderText("my-bucket"), {
      target: { value: "unsaved-bucket" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^R2 Native Storage/ }));
    expect(screen.queryByPlaceholderText("my-bucket")).toBeNull();
    expect(screen.queryByPlaceholderText("images/blog")).toBeNull();
    expandProvider();
    expect(
      (screen.getByPlaceholderText("images/blog") as HTMLInputElement).value,
    ).toBe("unsaved/r2");

    fireEvent.click(s3);
    expect(screen.queryByPlaceholderText("images/blog")).toBeNull();
    expandProvider();
    expect(
      (screen.getByPlaceholderText("my-bucket") as HTMLInputElement).value,
    ).toBe("unsaved-bucket");
    expect(
      view.form.getFieldState("imageHosting.r2Native.pathPrefix").isDirty,
    ).toBe(true);
    expect(view.form.getFieldState("imageHosting.s3.bucket").isDirty).toBe(
      true,
    );
    expect(view.testConnection).not.toHaveBeenCalled();
  });

  it("closes the panel when disabling hosting and restores the draft on reselect", () => {
    const view = mount();
    editR2Draft();

    const r2 = screen.getByRole("button", { name: /^R2 Native Storage/ });
    fireEvent.click(r2);
    expect(r2.getAttribute("aria-pressed")).toBe("false");
    expect(view.form.getValues("imageHosting.activeProvider")).toBeNull();
    expect(screen.queryByPlaceholderText("images/blog")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "common_collapse" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "common_expand_all" }),
    ).toBeNull();

    fireEvent.click(r2);
    expect(view.form.getValues("imageHosting.activeProvider")).toBe(
      "r2-native",
    );
    expect(screen.queryByPlaceholderText("images/blog")).toBeNull();
    expandProvider();
    expect(
      (screen.getByPlaceholderText("images/blog") as HTMLInputElement).value,
    ).toBe("unsaved/r2");
    expect(
      view.form.getFieldState("imageHosting.r2Native.pathPrefix").isDirty,
    ).toBe(true);
    expect(view.testConnection).not.toHaveBeenCalled();
  });
});

type ConnectionResult = Awaited<ReturnType<TestConnection>>;

function deferredConnection() {
  let resolve!: (result: ConnectionResult) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<ConnectionResult>(
    (resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    },
  );
  return { promise, resolve, reject };
}

function success(url: string): ConnectionResult {
  return { data: { success: true, url }, error: null };
}

function prepareS3() {
  secretAvailable.mockReturnValue(true);
  const view = mount();
  fireEvent.click(
    screen.getByRole("button", { name: /^S3 Compatible Storage/ }),
  );
  expandProvider();
  fireEvent.change(screen.getByPlaceholderText("https://..."), {
    target: { value: "https://s3.example.test" },
  });
  fireEvent.change(screen.getByPlaceholderText("my-bucket"), {
    target: { value: "unsaved-bucket" },
  });
  fireEvent.change(screen.getByPlaceholderText("AKIA..."), {
    target: { value: "mock-replacement-id" },
  });
  return view;
}

function sendTest() {
  const button = screen.getByRole("button", {
    name: "settings_image_hosting_test_btn_send",
  }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
}

describe("S3 local connection state", () => {
  beforeEach(() => {
    theme.isFlare = true;
    theme.isFuwari = false;
    secretAvailable.mockReturnValue(false);
  });

  it.each([
    "result error",
    "thrown error",
  ])("blocks duplicate pending requests and retains drafts and synthetic credentials after %s before retry", async (failure) => {
    const view = prepareS3();
    const pending = deferredConnection();
    view.testConnection.mockReturnValueOnce(pending.promise);
    sendTest();
    const testing = screen.getByRole("button", {
      name: "settings_image_hosting_test_btn_testing",
    }) as HTMLButtonElement;
    expect(testing.disabled).toBe(true);
    fireEvent.click(testing);
    expect(view.testConnection).toHaveBeenCalledTimes(1);
    const firstRequest = view.testConnection.mock.calls[0][0];
    expect(firstRequest.data).toMatchObject({
      category: "s3",
      s3: {
        endpoint: "https://s3.example.test",
        bucket: "unsaved-bucket",
        accessKeyId: "mock-replacement-id",
        secretAccessKey: "",
      },
    });

    await act(async () => {
      if (failure === "result error") {
        pending.resolve({
          data: null,
          error: {
            reason: "IMAGE_HOSTING_TEST_FAILED",
            message: "mock failure",
          },
        });
      } else {
        pending.reject(new Error("mock failure"));
      }
    });
    expect(screen.getByText("settings_image_hosting_test_error")).toBeTruthy();
    expect(toast.error).toHaveBeenCalledWith(
      "settings_image_hosting_test_error",
      { description: "mock failure" },
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(view.form.getValues("imageHosting.s3.accessKeyId")).toBe(
      "mock-replacement-id",
    );
    expect(view.form.getValues("imageHosting.s3.secretAccessKey") ?? "").toBe(
      "",
    );
    expect(view.form.getValues("imageHosting.s3.bucket")).toBe(
      "unsaved-bucket",
    );
    expect(view.form.getFieldState("imageHosting.s3.bucket").isDirty).toBe(
      true,
    );
    expect(view.form.getFieldState("imageHosting.s3.accessKeyId").isDirty).toBe(
      true,
    );

    view.testConnection.mockResolvedValueOnce(
      success("https://mock.test/retry.png"),
    );
    await act(async () => sendTest());
    expect(view.testConnection).toHaveBeenCalledTimes(2);
    expect(view.testConnection.mock.calls[1][0]).toEqual(firstRequest);
    expect(screen.getByRole("status").textContent).toContain(
      "https://mock.test/retry.png",
    );
    expect(
      screen.getByText("settings_image_hosting_test_success"),
    ).toBeTruthy();
  });

  it("ignores a late success after editing a new S3 draft", async () => {
    const view = prepareS3();
    const pending = deferredConnection();
    view.testConnection.mockReturnValueOnce(pending.promise);
    sendTest();
    fireEvent.change(screen.getByPlaceholderText("my-bucket"), {
      target: { value: "new-draft-bucket" },
    });
    await act(async () =>
      pending.resolve(success("https://mock.test/stale.png")),
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("settings_image_hosting_test_idle")).toBeTruthy();
    expect(view.form.getValues("imageHosting.s3.bucket")).toBe(
      "new-draft-bucket",
    );
    expect(view.form.getFieldState("imageHosting.s3.bucket").isDirty).toBe(
      true,
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(
      (
        screen.getByRole("button", {
          name: "settings_image_hosting_test_btn_send",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("ignores a late error after switching S3 to another provider and back", async () => {
    const view = prepareS3();
    const pending = deferredConnection();
    view.testConnection.mockReturnValueOnce(pending.promise);
    sendTest();
    fireEvent.click(screen.getByRole("button", { name: /^R2 Native Storage/ }));
    fireEvent.click(
      screen.getByRole("button", { name: /^S3 Compatible Storage/ }),
    );
    expandProvider();
    await act(async () => {
      pending.resolve({
        data: null,
        error: {
          reason: "IMAGE_HOSTING_TEST_FAILED",
          message: "stale failure",
        },
      });
    });
    expect(screen.getByText("settings_image_hosting_test_idle")).toBeTruthy();
    expect(screen.queryByText("settings_image_hosting_test_error")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
    expect(view.form.getValues("imageHosting.s3.bucket")).toBe(
      "unsaved-bucket",
    );
  });

  it("keeps an S3 request valid when an unrelated processing field changes", async () => {
    const view = prepareS3();
    const pending = deferredConnection();
    view.testConnection.mockReturnValueOnce(pending.promise);
    sendTest();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "settings_image_hosting_compress_label",
      }),
    );
    expect(
      (
        screen.getByRole("button", {
          name: "settings_image_hosting_test_btn_testing",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await act(async () =>
      pending.resolve(success("https://mock.test/current.png")),
    );
    expect(screen.getByRole("status").textContent).toContain(
      "https://mock.test/current.png",
    );
    expect(
      view.form.getValues("imageHosting.imageProcessing.compressEnabled"),
    ).toBe(false);
  });

  it("invalidates an S3 request after a synthetic credential changes and changes back", async () => {
    const view = prepareS3();
    const pending = deferredConnection();
    view.testConnection.mockReturnValueOnce(pending.promise);
    sendTest();
    const credential = screen.getByPlaceholderText("AKIA...");
    fireEvent.change(credential, { target: { value: "mock-other-id" } });
    fireEvent.change(credential, { target: { value: "mock-replacement-id" } });
    await act(async () =>
      pending.resolve(success("https://mock.test/old-credential.png")),
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("settings_image_hosting_test_idle")).toBeTruthy();
    expect(view.form.getValues("imageHosting.s3.accessKeyId")).toBe(
      "mock-replacement-id",
    );
    expect(view.form.getFieldState("imageHosting.s3.accessKeyId").isDirty).toBe(
      true,
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps the newer success when an older S3 request rejects out of order", async () => {
    const view = prepareS3();
    const older = deferredConnection();
    const newer = deferredConnection();
    view.testConnection
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    sendTest();
    fireEvent.change(screen.getByPlaceholderText("my-bucket"), {
      target: { value: "newer-bucket" },
    });
    sendTest();
    expect(view.testConnection).toHaveBeenCalledTimes(2);
    expect(view.testConnection.mock.calls[1][0].data).toMatchObject({
      s3: { bucket: "newer-bucket" },
    });
    await act(async () =>
      newer.resolve(success("https://mock.test/newer.png")),
    );
    await act(async () => older.reject(new Error("stale rejection")));
    expect(
      screen.getByText("settings_image_hosting_test_success"),
    ).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(
      "https://mock.test/newer.png",
    );
    expect(view.form.getValues("imageHosting.s3.bucket")).toBe("newer-bucket");
    expect(toast.error).not.toHaveBeenCalled();
  });
});
