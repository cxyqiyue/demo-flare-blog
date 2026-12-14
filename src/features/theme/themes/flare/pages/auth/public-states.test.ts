// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { type ComponentProps, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ForgotPasswordFormData,
  RegisterFormData,
  ResetPasswordFormData,
} from "@/features/theme/contract/pages";
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, ...props }: ComponentProps<"a"> & { to: string }) =>
    createElement("a", { ...props, href: to }),
}));
import { RegisterPage } from "./register/page";
import { ForgotPasswordPage } from "./forgot-password/page";
import { ResetPasswordPage } from "./reset-password/page";
import { RegisterForm } from "./register/form";

const register: RegisterFormData["register"] = (name) => ({
  name,
  onChange: vi.fn(),
  onBlur: vi.fn(),
  ref: vi.fn(),
});
const registerForm: RegisterFormData = {
  register,
  errors: {},
  handleSubmit: vi.fn(async () => {}),
  isSubmitting: false,
  isSendingOtp: false,
  challengePending: false,
  isSuccess: false,
  registerStep: "IDLE",
  otpEmail: null,
  resendSecondsLeft: 0,
  handleResendCode: vi.fn(async () => {}),
  handleBackToCredentials: vi.fn(),
};
const forgotForm: ForgotPasswordFormData = {
  register: (name) => ({
    name,
    onChange: vi.fn(),
    onBlur: vi.fn(),
    ref: vi.fn(),
  }),
  errors: {},
  handleSubmit: vi.fn(async () => {}),
  isSubmitting: false,
  isSent: true,
  sentEmail: "reader@example.test",
};
const resetForm: ResetPasswordFormData = {
  register: (name) => ({
    name,
    onChange: vi.fn(),
    onBlur: vi.fn(),
    ref: vi.fn(),
  }),
  errors: {},
  handleSubmit: vi.fn(async () => {}),
  isSubmitting: false,
};
afterEach(cleanup);
describe("Flare auth state accessibility", () => {
  it("retains a main heading after registration and password email success", () => {
    const view = render(
      createElement(RegisterPage, {
        registerForm: { ...registerForm, isSuccess: true },
        isEmailConfigured: true,
        challengeElement: null,
      }),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "register_success_title",
    );
    view.unmount();
    render(
      createElement(ForgotPasswordPage, { forgotPasswordForm: forgotForm }),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "forgot_password_success_title",
    );
  });
  it.each([
    undefined,
    "invalid_token",
  ])("gives reset link errors a main heading (%s)", (error) => {
    render(
      createElement(ResetPasswordPage, {
        resetPasswordForm: resetForm,
        token: undefined,
        error,
      }),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "reset_password_title",
    );
    expect(screen.getByRole("alert")).toBeTruthy();
  });
  it("associates every credential error and OTP error with its field", () => {
    const errors = {
      name: { type: "required", message: "Name error" },
      email: { type: "validate", message: "Email error" },
      password: { type: "validate", message: "Password error" },
      confirmPassword: { type: "validate", message: "Confirmation error" },
      otp: { type: "validate", message: "OTP error" },
    };
    const view = render(
      createElement(RegisterForm, { form: { ...registerForm, errors } }),
    );
    for (const field of ["name", "email", "password", "confirmPassword"]) {
      const control = view.container.querySelector<HTMLInputElement>(
        `input[name="${field}"]`,
      );
      expect(control?.getAttribute("aria-invalid")).toBe("true");
      expect(
        document
          .getElementById(control?.getAttribute("aria-describedby") ?? "")
          ?.getAttribute("role"),
      ).toBe("alert");
    }
    view.rerender(
      createElement(RegisterForm, {
        form: { ...registerForm, registerStep: "OTP", errors },
      }),
    );
    const otp = screen.getByRole("textbox", { name: "otp_code_label" });
    expect(
      document.getElementById(otp.getAttribute("aria-describedby") ?? "")
        ?.textContent,
    ).toBe("OTP error");
  });
});
