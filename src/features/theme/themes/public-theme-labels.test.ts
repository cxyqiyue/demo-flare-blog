// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { afterEach, expect, it, vi } from "vitest";
import type { SubmitFriendLinkInput } from "@/features/friend-links/friend-links.schema";
import type { RegisterFormData, RegisterSchema } from "../contract/pages";

vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  Link: ({ children }: { children: ReactNode }) =>
    createElement("a", { href: "/friend-links" }, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
import { RegisterForm } from "./flare/pages/auth/register/form";
import { SubmitFriendLinkPage } from "./fuwari/pages/submit-friend-link/page";

afterEach(cleanup);
function Register({
  step = "IDLE",
}: {
  step?: RegisterFormData["registerStep"];
}) {
  const form = useForm<RegisterSchema>();
  return createElement(RegisterForm, {
    form: {
      register: form.register,
      errors: {},
      handleSubmit: async () => {},
      isSubmitting: false,
      isSendingOtp: false,
      challengePending: false,
      isSuccess: false,
      registerStep: step,
      otpEmail: null,
      resendSecondsLeft: 0,
      handleResendCode: async () => {},
      handleBackToCredentials: () => {},
    },
  });
}
function FriendForm() {
  const form = useForm<SubmitFriendLinkInput>();
  return createElement(SubmitFriendLinkPage, {
    myLinks: [],
    form: {
      register: form.register,
      errors: {},
      handleSubmit: async () => {},
      isSubmitting: false,
    },
  });
}
it("Flare associates all registration labels and gives separate form instances unique IDs", () => {
  render(
    createElement(
      "div",
      null,
      createElement(Register),
      createElement(Register),
    ),
  );
  for (const label of [
    "register_nickname",
    "login_email_address",
    "register_password",
    "register_confirm_password",
  ]) {
    const inputs = screen.getAllByLabelText(label);
    expect(inputs).toHaveLength(2);
    expect(
      inputs.every((input) => input.tagName === "INPUT" && input.id.length > 0),
    ).toBe(true);
    expect(inputs[0].id).not.toBe(inputs[1].id);
  }
});
it("Flare retains the OTP label association", () => {
  render(createElement(Register, { step: "OTP" }));
  const input = screen.getByLabelText("otp_code_label");
  expect(input.getAttribute("name")).toBe("otp");
});
it("Fuwari associates all five friend-link fields and keeps IDs unique between forms", () => {
  render(
    createElement(
      "div",
      null,
      createElement(FriendForm),
      createElement(FriendForm),
    ),
  );
  for (const label of [
    "friend_link_field_site_name",
    "friend_link_field_site_url_fuwari",
    "friend_link_field_description",
    "friend_link_field_logo_url",
    "friend_link_field_contact_email",
  ]) {
    const inputs = screen.getAllByLabelText(new RegExp(label));
    expect(inputs).toHaveLength(2);
    expect(
      inputs.every(
        (input) =>
          ["INPUT", "TEXTAREA"].includes(input.tagName) && input.id.length > 0,
      ),
    ).toBe(true);
    expect(inputs[0].id).not.toBe(inputs[1].id);
  }
});
