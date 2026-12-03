// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LoginFormData,
  LoginSchema,
  PasswordSchema,
  ProfileSchema,
  RegisterFormData,
  RegisterSchema,
} from "../contract/pages";

vi.mock("@/features/oauth-clients/components/oauth-clients-section", () => ({
  OAuthClientsSection: () => null,
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    tabIndex,
  }: {
    children: ReactNode;
    to: string;
    tabIndex?: number;
  }) => createElement("a", { href: to, tabIndex }, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { LoginForm as DefaultLogin } from "./default/pages/auth/login/form";
import { RegisterForm as DefaultRegister } from "./default/pages/auth/register/form";
import { ProfilePage as DefaultProfile } from "./default/pages/user/profile/page";
import { LoginPage as FuwariLogin } from "./fuwari/pages/auth/login/page";
import { RegisterPage as FuwariRegister } from "./fuwari/pages/auth/register/page";
import { ProfilePage as FuwariProfile } from "./fuwari/pages/user/profile/page";

afterEach(cleanup);
function Login({ theme }: { theme: string }) {
  const form = useForm<LoginSchema>();
  const loginForm: LoginFormData = {
    register: form.register,
    errors: {},
    handleSubmit: async () => {},
    loginStep: "IDLE",
    isSubmitting: false,
    isSendingOtp: false,
    challengePending: false,
    otpEmail: null,
    resendSecondsLeft: 0,
    handleResendCode: async () => {},
    handleBackToCredentials: () => {},
  };
  return theme === "Default"
    ? createElement(DefaultLogin, { form: loginForm, isEmailConfigured: true })
    : createElement(FuwariLogin, {
        loginForm,
        isEmailConfigured: true,
        socialLogin: {
          isLoading: false,
          challengePending: false,
          handleGithubLogin: async () => {},
        },
        challengeElement: null,
      });
}
function Register({ theme }: { theme: string }) {
  const form = useForm<RegisterSchema>();
  const registerForm: RegisterFormData = {
    register: form.register,
    errors: {},
    handleSubmit: async () => {},
    isSubmitting: false,
    isSendingOtp: false,
    challengePending: false,
    isSuccess: false,
    registerStep: "IDLE",
    otpEmail: null,
    resendSecondsLeft: 0,
    handleResendCode: async () => {},
    handleBackToCredentials: () => {},
  };
  return theme === "Default"
    ? createElement(DefaultRegister, { form: registerForm })
    : createElement(FuwariRegister, {
        registerForm,
        isEmailConfigured: true,
        challengeElement: null,
      });
}
function Profile({ theme }: { theme: string }) {
  const profile = useForm<ProfileSchema>();
  const password = useForm<PasswordSchema>();
  return createElement(theme === "Default" ? DefaultProfile : FuwariProfile, {
    user: { id: "reader", name: "Reader", email: "reader@example.com" },
    profileForm: {
      register: profile.register,
      errors: {},
      handleSubmit: async () => {},
      isSubmitting: false,
    },
    passwordForm: {
      register: password.register,
      errors: {},
      handleSubmit: async () => {},
      isSubmitting: false,
    },
    notification: {
      available: false,
      enabled: false,
      isLoading: false,
      isPending: false,
      toggle: () => {},
    },
    subscription: {
      available: false,
      subscribed: false,
      isLoading: false,
      isPending: false,
      toggle: () => {},
    },
    logout: async () => {},
  });
}
describe.each(["Default", "Fuwari"])("%s form accessibility", (theme) => {
  it("keeps forgot-password keyboard focusable and labels login inputs", () => {
    render(createElement(Login, { theme }));
    const link = screen.getByRole("link", { name: /login_forgot_password/ });
    expect(link.tabIndex).toBe(0);
    link.focus();
    expect(document.activeElement).toBe(link);
    expect(
      screen.getByLabelText("login_email_address").getAttribute("type"),
    ).toBe("email");
    expect(screen.getByLabelText("login_password").getAttribute("type")).toBe(
      "password",
    );
  });
  it("associates nickname, email and both registration password labels", () => {
    render(createElement(Register, { theme }));
    for (const label of [
      "register_nickname",
      "login_email_address",
      "register_password",
      "register_confirm_password",
    ]) {
      const input = screen.getByLabelText(label);
      expect(input.tagName).toBe("INPUT");
      expect(input.id).not.toBe("");
    }
  });
  it("associates profile and password labels", () => {
    render(createElement(Profile, { theme }));
    for (const label of [
      "profile_name",
      "profile_avatar_url",
      "profile_current_password",
      "profile_new_password",
      "profile_confirm_password",
    ]) {
      expect(screen.getByLabelText(label).tagName).toBe("INPUT");
    }
  });
});
