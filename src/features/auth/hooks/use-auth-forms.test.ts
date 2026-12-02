// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement, type ReactNode, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UseChallengeReturn } from "@/features/challenge/hooks/use-challenge";
import type { OtpSendResult } from "@/features/email-otp/client/otp.client";
import { OTP_RESEND_COOLDOWN_SECONDS } from "@/features/email-otp/otp-constants";

const boundary = vi.hoisted(() => ({
  send: vi.fn(),
  signIn: vi.fn(),
  signUp: vi.fn(),
  navigate: vi.fn(),
  invalidate: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/features/email-otp/client/otp.client", () => ({
  requestSendOtp: boundary.send,
}));
vi.mock("@/lib/auth/auth.client", () => ({
  authClient: {
    signIn: { email: boundary.signIn },
    signUp: { email: boundary.signUp },
    sendVerificationEmail: vi.fn(),
  },
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => boundary.navigate,
  useRouter: () => ({ invalidate: boundary.invalidate }),
  Link: ({ children, to }: { children: ReactNode; to: string }) =>
    createElement("a", { href: to }, children),
}));
vi.mock("@/hooks/use-previous-location", () => ({
  usePreviousLocation: () => "/posts",
}));
vi.mock("@/features/auth/queries", () => ({
  AUTH_KEYS: { session: ["auth", "session"] },
}));
// Keep these tests at the auth-client boundary: no real session, router, or email operation.
vi.mock("@/features/auth/session-query-cache", () => ({
  runSessionTransition: (
    _client: QueryClient,
    change: () => Promise<unknown>,
  ) => change(),
  sessionQueryIdentity: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("sonner", () => ({
  toast: {
    success: boundary.success,
    error: boundary.error,
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { LoginForm as DefaultLogin } from "@/features/theme/themes/default/pages/auth/login/form";
import { RegisterForm as DefaultRegister } from "@/features/theme/themes/default/pages/auth/register/form";
import { LoginForm as FlareLogin } from "@/features/theme/themes/flare/pages/auth/login/form";
import { RegisterForm as FlareRegister } from "@/features/theme/themes/flare/pages/auth/register/form";
import { LoginPage as FuwariLogin } from "@/features/theme/themes/fuwari/pages/auth/login/page";
import { RegisterPage as FuwariRegister } from "@/features/theme/themes/fuwari/pages/auth/register/page";
import { useLoginForm } from "./use-login-form";
import { useRegisterForm } from "./use-register-form";

type Kind = "login" | "register";
type Theme = "harness" | "default" | "flare" | "fuwari";
type Controls = Pick<
  ReturnType<typeof useLoginForm>,
  | "handleSubmit"
  | "handleResendCode"
  | "handleBackToCredentials"
  | "isSubmitting"
  | "isSendingOtp"
  | "otpEmail"
  | "resendSecondsLeft"
  | "errors"
> & {
  step: "IDLE" | "OTP" | "VERIFYING" | "SUCCESS";
};
type AuthResult = { error?: { code: string }; data?: { user: { id: string } } };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function challenge() {
  const reset = vi.fn();
  const value: UseChallengeReturn = {
    mode: "none",
    active: false,
    verified: false,
    isPending: false,
    isSolving: false,
    token: "test-challenge",
    altchaSolution: null,
    altchaFailed: false,
    reset,
    turnstileProps: {
      onVerify: vi.fn(),
      onExpire: vi.fn(),
      onError: vi.fn(),
      action: "auth-test",
      widgetIdRef: { current: null },
      siteKey: undefined,
    },
  };
  return { ...value, reset };
}
function mount(kind: Kind, theme: Theme = "harness", strict = false) {
  const captcha = challenge();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let current!: Controls;
  function LoginCaller() {
    const form = useLoginForm({ challenge: captcha });
    current = { ...form, step: form.loginStep };
    if (theme === "default")
      return createElement(DefaultLogin, { form, isEmailConfigured: true });
    if (theme === "flare")
      return createElement(FlareLogin, { form, isEmailConfigured: true });
    if (theme === "fuwari")
      return createElement(FuwariLogin, {
        loginForm: form,
        isEmailConfigured: true,
        socialLogin: {
          isLoading: false,
          challengePending: false,
          handleGithubLogin: async () => {},
        },
        challengeElement: null,
      });
    return createElement(
      "form",
      { onSubmit: form.handleSubmit },
      ...(["email", "password", "otp"] as const).map((name) =>
        createElement("input", { key: name, ...form.register(name) }),
      ),
    );
  }
  function RegisterCaller() {
    const form = useRegisterForm({
      challenge: captcha,
      isEmailConfigured: true,
    });
    current = { ...form, step: form.registerStep };
    if (theme === "default") return createElement(DefaultRegister, { form });
    if (theme === "flare") return createElement(FlareRegister, { form });
    if (theme === "fuwari")
      return createElement(FuwariRegister, {
        registerForm: form,
        isEmailConfigured: true,
        challengeElement: null,
      });
    return createElement(
      "form",
      { onSubmit: form.handleSubmit },
      ...(["email", "password", "name", "confirmPassword", "otp"] as const).map(
        (name) => createElement("input", { key: name, ...form.register(name) }),
      ),
    );
  }
  const tree = () => {
    const caller = createElement(
      kind === "login" ? LoginCaller : RegisterCaller,
    );
    const provider = createElement(QueryClientProvider, { client }, caller);
    return strict ? createElement(StrictMode, null, provider) : provider;
  };
  const view = render(tree());
  const input = (name: string) =>
    view.container.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
  const change = (name: string, value: string) =>
    fireEvent.change(input(name), { target: { value } });
  function credentials(email = "reader@example.com") {
    change("email", email);
    change("password", "password123");
    if (kind === "register") {
      change("name", "Reader");
      change("confirmPassword", "password123");
    }
  }
  credentials();
  return {
    ...view,
    input,
    change,
    credentials,
    captcha,
    client,
    get current() {
      return current;
    },
    rerenderChallenge: () => view.rerender(tree()),
    verify: kind === "login" ? boundary.signIn : boundary.signUp,
  };
}
async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}
async function enterOtp(view: ReturnType<typeof mount>) {
  await act(async () => {
    await view.current.handleSubmit();
  });
  expect(view.current.step).toBe("OTP");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(OTP_RESEND_COOLDOWN_SECONDS * 1000);
  });
  expect(view.current.resendSecondsLeft).toBe(0);
  view.change("otp", "123456");
  view.captcha.reset.mockClear();
  boundary.success.mockClear();
  boundary.error.mockClear();
}
async function beginVerify(view: ReturnType<typeof mount>) {
  let request!: Promise<void>;
  await act(async () => {
    request = view.current.handleSubmit();
    await Promise.resolve();
  });
  expect(view.verify).toHaveBeenCalledTimes(1);
  return { request };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  boundary.send.mockReset().mockResolvedValue({ ok: true });
  boundary.signIn
    .mockReset()
    .mockResolvedValue({ data: { user: { id: "reader" } } });
  boundary.signUp
    .mockReset()
    .mockResolvedValue({ data: { user: { id: "reader" } } });
  boundary.navigate.mockResolvedValue(undefined);
  boundary.invalidate.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe.each([
  "login",
  "register",
] as const)("%s real OTP hook lifecycle", (kind) => {
  it("remains usable after StrictMode replays mount effects", async () => {
    const view = mount(kind, "harness", true);
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(boundary.send).toHaveBeenCalledTimes(1);
    expect(view.current.step).toBe("OTP");
  });

  it("takes a synchronous send lock before a second submission can send", async () => {
    const pending = deferred<OtpSendResult>();
    boundary.send.mockReturnValue(pending.promise);
    const view = mount(kind);
    let one!: Promise<void>;
    let two!: Promise<void>;
    await act(async () => {
      one = view.current.handleSubmit();
      two = view.current.handleSubmit();
      await Promise.resolve();
    });
    expect(boundary.send).toHaveBeenCalledTimes(1);
    expect(view.current.isSendingOtp).toBe(true);
    await act(async () => {
      pending.resolve({ ok: false, code: "NETWORK_ERROR" });
      await Promise.all([one, two]);
    });
    expect(view.current.isSendingOtp).toBe(false);
    boundary.send.mockResolvedValue({ ok: true });
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(boundary.send).toHaveBeenCalledTimes(2);
    expect(view.current.step).toBe("OTP");
  });

  it("deduplicates same-tick resends and excludes verification while sending", async () => {
    const view = mount(kind);
    await enterOtp(view);
    const pending = deferred<OtpSendResult>();
    boundary.send.mockReturnValue(pending.promise);
    const resend = view.current.handleResendCode;
    let one!: Promise<void>;
    let two!: Promise<void>;
    act(() => {
      one = resend();
      two = resend();
    });
    expect(boundary.send).toHaveBeenCalledTimes(2);
    expect(view.current.isSendingOtp).toBe(true);
    expect(view.current.isSubmitting).toBe(false);
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(view.verify).not.toHaveBeenCalled();
    expect(view.input("otp").value).toBe("123456");
    await act(async () => {
      pending.resolve({ ok: true });
      await Promise.all([one, two]);
    });
    expect(view.current.isSendingOtp).toBe(false);
    expect(view.input("otp").value).toBe("");
  });

  it("excludes a captured resend and duplicate submit while verification is pending", async () => {
    const view = mount(kind);
    await enterOtp(view);
    const resend = view.current.handleResendCode;
    const pending = deferred<AuthResult>();
    view.verify.mockReturnValue(pending.promise);
    const { request } = await beginVerify(view);
    expect(view.current.step).toBe("VERIFYING");
    await act(async () => {
      await resend();
      await view.current.handleSubmit();
    });
    expect(boundary.send).toHaveBeenCalledTimes(1);
    expect(view.verify).toHaveBeenCalledTimes(1);
    expect(view.current.isSubmitting).toBe(true);
    await act(async () => {
      pending.resolve({ error: { code: "INVALID_OTP" } });
      await request;
    });
    expect(view.current.isSubmitting).toBe(false);
    expect(view.current.step).toBe("OTP");
  });

  it.each([
    "success",
    "business",
    "throw",
  ] as const)("ignores old resend %s after back, and keeps a newer send locked", async (outcome) => {
    const view = mount(kind);
    await enterOtp(view);
    const old = deferred<OtpSendResult>();
    const fresh = deferred<OtpSendResult>();
    boundary.send
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(fresh.promise);
    let oldRequest!: Promise<void>;
    act(() => {
      oldRequest = view.current.handleResendCode();
    });
    act(() => view.current.handleBackToCredentials());
    view.credentials("new-reader@example.com");
    view.change("otp", "654321");
    let newRequest!: Promise<void>;
    await act(async () => {
      newRequest = view.current.handleSubmit();
      await Promise.resolve();
    });
    expect(boundary.send).toHaveBeenCalledTimes(3);
    expect(boundary.send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        email: "new-reader@example.com",
        purpose: kind,
      }),
    );
    view.captcha.reset.mockClear();
    boundary.success.mockClear();
    boundary.error.mockClear();
    await act(async () => {
      if (outcome === "throw") old.reject(new Error("old transport failure"));
      else
        old.resolve(
          outcome === "success"
            ? { ok: true }
            : { ok: false, code: "RATE_LIMITED", retryAfterMs: 90000 },
        );
      await oldRequest;
    });
    expect(view.current.step).toBe("IDLE");
    expect(view.current.otpEmail).toBeNull();
    expect(view.current.isSendingOtp).toBe(true);
    expect(view.current.resendSecondsLeft).toBe(0);
    expect(view.input("email").value).toBe("new-reader@example.com");
    expect(view.input("otp").value).toBe("654321");
    expect(view.captcha.reset).not.toHaveBeenCalled();
    expect(boundary.success).not.toHaveBeenCalled();
    expect(boundary.error).not.toHaveBeenCalled();
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(boundary.send).toHaveBeenCalledTimes(3);
    await act(async () => {
      fresh.resolve({ ok: true });
      await newRequest;
    });
    expect(view.current.step).toBe("OTP");
    expect(view.current.otpEmail).toBe("new-reader@example.com");
    expect(view.current.isSendingOtp).toBe(false);
  });

  it("does not reset the new OTP or challenge when an old resend finishes last", async () => {
    const view = mount(kind);
    await enterOtp(view);
    const old = deferred<OtpSendResult>();
    boundary.send.mockReturnValueOnce(old.promise);
    let oldRequest!: Promise<void>;
    act(() => {
      oldRequest = view.current.handleResendCode();
    });
    act(() => view.current.handleBackToCredentials());
    view.credentials("new@example.com");
    boundary.send.mockResolvedValue({ ok: true });
    await act(async () => {
      await view.current.handleSubmit();
    });
    view.change("otp", "654321");
    view.captcha.reset.mockClear();
    boundary.success.mockClear();
    await act(async () => {
      old.resolve({ ok: true });
      await oldRequest;
    });
    expect(view.current.step).toBe("OTP");
    expect(view.current.otpEmail).toBe("new@example.com");
    expect(view.input("otp").value).toBe("654321");
    expect(view.captcha.reset).not.toHaveBeenCalled();
    expect(boundary.success).not.toHaveBeenCalled();
  });

  it("invalidates the old session even when the same credentials are reused", async () => {
    const view = mount(kind);
    await enterOtp(view);
    const old = deferred<OtpSendResult>();
    boundary.send.mockReturnValueOnce(old.promise);
    let oldRequest!: Promise<void>;
    act(() => {
      oldRequest = view.current.handleResendCode();
    });
    act(() => view.current.handleBackToCredentials());
    view.captcha.reset.mockClear();
    boundary.success.mockClear();
    await act(async () => {
      old.resolve({ ok: true });
      await oldRequest;
    });
    expect(view.current.step).toBe("IDLE");
    expect(view.current.otpEmail).toBeNull();
    expect(view.captcha.reset).not.toHaveBeenCalled();
    expect(boundary.success).not.toHaveBeenCalled();
  });

  it.each([
    "business",
    "throw",
  ] as const)("unlocks after a resend %s failure", async (failure) => {
    const view = mount(kind);
    await enterOtp(view);
    if (failure === "throw")
      boundary.send.mockRejectedValueOnce(new Error("offline"));
    else
      boundary.send.mockResolvedValueOnce({ ok: false, code: "NETWORK_ERROR" });
    await act(async () => {
      await view.current.handleResendCode();
    });
    expect(view.current.isSendingOtp).toBe(false);
    expect(view.current.step).toBe("OTP");
    expect(view.input("otp").value).toBe("123456");
    expect(boundary.error).toHaveBeenCalledTimes(1);
    await act(async () => {
      await view.current.handleResendCode();
    });
    expect(boundary.send).toHaveBeenCalledTimes(3);
    expect(view.current.resendSecondsLeft).toBe(OTP_RESEND_COOLDOWN_SECONDS);
  });

  it.each([
    "business",
    "throw",
  ] as const)("unlocks sending after a verification %s failure", async (failure) => {
    const view = mount(kind);
    await enterOtp(view);
    if (failure === "throw")
      view.verify.mockRejectedValueOnce(new Error("offline"));
    else view.verify.mockResolvedValueOnce({ error: { code: "INVALID_OTP" } });
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(view.current.step).toBe("OTP");
    expect(view.current.isSubmitting).toBe(false);
    expect(boundary.error).toHaveBeenCalledTimes(1);
    await act(async () => {
      await view.current.handleResendCode();
    });
    expect(boundary.send).toHaveBeenCalledTimes(2);
    expect(view.current.isSendingOtp).toBe(false);
  });

  it("unlocks when the challenge is pending before sending", async () => {
    const view = mount(kind);
    view.captcha.isPending = true;
    view.rerenderChallenge();
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(boundary.send).not.toHaveBeenCalled();
    expect(view.current.isSendingOtp).toBe(false);
    view.captcha.isPending = false;
    view.rerenderChallenge();
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(boundary.send).toHaveBeenCalledTimes(1);
    expect(view.current.step).toBe("OTP");
  });

  it.each([
    "email",
    "password",
  ] as const)("rejects a send result after the %s source changes", async (field) => {
    const pending = deferred<OtpSendResult>();
    boundary.send.mockReturnValueOnce(pending.promise);
    const view = mount(kind);
    let request!: Promise<void>;
    await act(async () => {
      request = view.current.handleSubmit();
      await Promise.resolve();
    });
    view.change(
      field,
      field === "email" ? "changed@example.com" : "new-password123",
    );
    await act(async () => {
      pending.resolve({ ok: true });
      await request;
    });
    expect(view.current.step).toBe("IDLE");
    expect(view.current.otpEmail).toBeNull();
    expect(view.current.isSendingOtp).toBe(false);
    expect(view.captcha.reset).not.toHaveBeenCalled();
    expect(boundary.success).not.toHaveBeenCalled();
  });

  it.each([
    "send",
    "verify",
  ] as const)("ignores a pending %s completion after unmount", async (operation) => {
    const view = mount(kind);
    let finish!: () => void;
    let request!: Promise<void>;
    if (operation === "send") {
      const pending = deferred<OtpSendResult>();
      boundary.send.mockReturnValueOnce(pending.promise);
      await act(async () => {
        request = view.current.handleSubmit();
        await Promise.resolve();
      });
      finish = () => pending.resolve({ ok: true });
    } else {
      await enterOtp(view);
      const pending = deferred<AuthResult>();
      view.verify.mockReturnValueOnce(pending.promise);
      ({ request } = await beginVerify(view));
      finish = () => pending.resolve({ data: { user: { id: "reader" } } });
    }
    const removed = vi.spyOn(view.client, "removeQueries");
    view.unmount();
    view.captcha.reset.mockClear();
    boundary.success.mockClear();
    boundary.error.mockClear();
    await act(async () => {
      finish();
      await request;
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(view.captcha.reset).not.toHaveBeenCalled();
    expect(boundary.success).not.toHaveBeenCalled();
    expect(boundary.error).not.toHaveBeenCalled();
    expect(boundary.navigate).not.toHaveBeenCalled();
    expect(removed).not.toHaveBeenCalled();
  });

  it.each([
    "credentials",
    "otp",
  ] as const)("discards asynchronous %s validation completed after back", async (from) => {
    const view = mount(kind);
    if (from === "otp") await enterOtp(view);
    const calls = boundary.send.mock.calls.length;
    let request!: Promise<void>;
    act(() => {
      request = view.current.handleSubmit();
      view.current.handleBackToCredentials();
    });
    view.credentials("next@example.com");
    view.captcha.reset.mockClear();
    boundary.success.mockClear();
    boundary.error.mockClear();
    await act(async () => {
      await request;
    });
    expect(boundary.send).toHaveBeenCalledTimes(calls);
    expect(view.verify).not.toHaveBeenCalled();
    expect(view.current.step).toBe("IDLE");
    expect(view.input("email").value).toBe("next@example.com");
    expect(view.captcha.reset).not.toHaveBeenCalled();
    expect(boundary.success).not.toHaveBeenCalled();
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(boundary.send).toHaveBeenCalledTimes(calls + 1);
    expect(view.current.otpEmail).toBe("next@example.com");
  });

  it("does not validate an incomplete OTP during a send and unlocks invalid verification", async () => {
    const view = mount(kind);
    await enterOtp(view);
    view.change("otp", "12");
    const pending = deferred<OtpSendResult>();
    boundary.send.mockReturnValueOnce(pending.promise);
    let resend!: Promise<void>;
    act(() => {
      resend = view.current.handleResendCode();
    });
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(view.verify).not.toHaveBeenCalled();
    expect(boundary.error).not.toHaveBeenCalled();
    expect(view.current.errors.otp).toBeUndefined();
    await act(async () => {
      pending.resolve({ ok: false, code: "NETWORK_ERROR" });
      await resend;
    });
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(view.current.errors.otp?.message).toBe("otp_code_invalid_format");
    expect(view.current.isSubmitting).toBe(false);
    expect(view.current.isSendingOtp).toBe(false);
    boundary.send.mockResolvedValue({ ok: true });
    await act(async () => {
      await view.current.handleResendCode();
    });
    expect(boundary.send).toHaveBeenCalledTimes(3);
  });

  it("guards the delayed successful redirect after unmount", async () => {
    const view = mount(kind);
    await enterOtp(view);
    await act(async () => {
      await view.current.handleSubmit();
    });
    expect(view.current.step).toBe("SUCCESS");
    view.unmount();
    boundary.success.mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(boundary.navigate).not.toHaveBeenCalled();
    expect(boundary.success).not.toHaveBeenCalled();
  });

  it("still redirects a successful active form", async () => {
    const view = mount(kind);
    await enterOtp(view);
    await act(async () => {
      await view.current.handleSubmit();
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(view.current.step).toBe("SUCCESS");
    expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith({ to: "/posts" });
    expect(boundary.success).toHaveBeenCalledTimes(1);
  });
});

for (const theme of ["default", "flare", "fuwari"] as const) {
  describe.each([
    "login",
    "register",
  ] as const)(`${theme} real %s caller`, (kind) => {
    it("disables credential inputs and send while the first send is pending", async () => {
      const pending = deferred<OtpSendResult>();
      boundary.send.mockReturnValueOnce(pending.promise);
      const view = mount(kind, theme);
      fireEvent.submit(view.container.querySelector("form")!);
      await flush();
      expect(boundary.send).toHaveBeenCalledTimes(1);
      expect(view.input("email").disabled).toBe(true);
      expect(view.input("password").disabled).toBe(true);
      if (kind === "register") {
        expect(view.input("name").disabled).toBe(true);
        expect(view.input("confirmPassword").disabled).toBe(true);
      }
      expect(
        view.container.querySelector<HTMLButtonElement>(
          'button[type="submit"]',
        )!.disabled,
      ).toBe(true);
      await act(async () => {
        pending.resolve({ ok: false, code: "NETWORK_ERROR" });
      });
      expect(view.input("email").disabled).toBe(false);
      expect(view.current.isSendingOtp).toBe(false);
    });

    it("uses independent resend pending, keeps back usable, and preserves the next email session", async () => {
      const view = mount(kind, theme);
      await enterOtp(view);
      const old = deferred<OtpSendResult>();
      boundary.send.mockReturnValueOnce(old.promise);
      fireEvent.click(screen.getByRole("button", { name: "otp_resend" }));
      expect(view.current.isSubmitting).toBe(false);
      expect(view.current.isSendingOtp).toBe(true);
      expect(view.input("otp").disabled).toBe(true);
      expect(
        view.container.querySelector<HTMLButtonElement>(
          'button[type="submit"]',
        )!.disabled,
      ).toBe(true);
      const resend = screen.getByRole<HTMLButtonElement>("button", {
        name: "otp_resend",
      });
      expect(resend.disabled).toBe(true);
      expect(resend.getAttribute("aria-busy")).toBe("true");
      fireEvent.click(resend);
      expect(boundary.send).toHaveBeenCalledTimes(2);
      const back = screen.getByRole<HTMLButtonElement>("button", {
        name: /otp_back/,
      });
      expect(back.disabled).toBe(false);
      fireEvent.click(back);
      view.credentials("new-theme@example.com");
      fireEvent.submit(view.container.querySelector("form")!);
      await flush();
      expect(view.current.step).toBe("OTP");
      expect(view.current.otpEmail).toBe("new-theme@example.com");
      view.change("otp", "654321");
      view.captcha.reset.mockClear();
      boundary.success.mockClear();
      await act(async () => {
        old.resolve({ ok: true });
      });
      expect(view.current.otpEmail).toBe("new-theme@example.com");
      expect(view.input("otp").value).toBe("654321");
      expect(view.captcha.reset).not.toHaveBeenCalled();
      expect(boundary.success).not.toHaveBeenCalled();
    });

    it("blocks resend during verification and unlocks both controls on failure", async () => {
      const view = mount(kind, theme);
      await enterOtp(view);
      const pending = deferred<AuthResult>();
      view.verify.mockReturnValueOnce(pending.promise);
      fireEvent.submit(view.container.querySelector("form")!);
      await flush();
      expect(view.current.step).toBe("VERIFYING");
      const resend = screen.getByRole<HTMLButtonElement>("button", {
        name: "otp_resend",
      });
      expect(resend.disabled).toBe(true);
      expect(view.input("otp").disabled).toBe(true);
      fireEvent.click(resend);
      expect(boundary.send).toHaveBeenCalledTimes(1);
      await act(async () => {
        pending.resolve({ error: { code: "INVALID_OTP" } });
      });
      expect(view.current.step).toBe("OTP");
      expect(view.input("otp").disabled).toBe(false);
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "otp_resend" })
          .disabled,
      ).toBe(false);
    });
  });
}
