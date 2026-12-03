import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("better-auth/minimal", () => ({ betterAuth: (options: unknown) => options }));
vi.mock("better-auth/adapters/drizzle", () => ({ drizzleAdapter: () => ({}) }));
vi.mock("@/lib/auth/auth.config", () => ({ createAuthConfig: () => ({}) }));
vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: unknown) => env }));
vi.mock("@/features/navigation/navigation.service", () => ({ seedAdminNavigationOnFirstLogin: vi.fn() }));
vi.mock("@/features/email-otp/service/otp.service", () => ({ verifyAndConsumeOtp: vi.fn() }));
vi.mock("@/features/email/templates/AuthEmail", () => ({ AuthEmail: () => "auth email" }));
vi.mock("@/paraglide/runtime", () => ({ getLocale: () => "en" }));
vi.mock("@/paraglide/messages", () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));

import { getAuth } from "./auth.server";

type MailCallback = (input: { user: { email: string }; url: string }) => Promise<void>;
const checkLimit = vi.fn();
const send = vi.fn();
const env = {
  ADMIN_EMAIL: "root@example.com",
  LOCALE: "en",
  RATE_LIMITER: { idFromName: vi.fn((name: string) => name), get: () => ({ checkLimit }) },
  QUEUE: { send },
} as unknown as Env;

beforeEach(() => { vi.clearAllMocks(); send.mockResolvedValue(undefined); });

describe.each(["reset", "verification"] as const)("%s auth mail callback", (kind) => {
  function callback() {
    const options = getAuth({ db: {} as DB, env }) as unknown as {
      emailAndPassword: { sendResetPassword: MailCallback };
      emailVerification: { sendVerificationEmail: MailCallback };
    };
    return kind === "reset" ? options.emailAndPassword.sendResetPassword : options.emailVerification.sendVerificationEmail;
  }
  it("does not enqueue when the real rate-limit helper returns a denied object", async () => {
    checkLimit.mockResolvedValue({ allowed: false, remaining: 0, retryAfterMs: 60000 });
    await callback()({ user: { email: "Reader@Example.com" }, url: "https://blog.example/auth" });
    expect(checkLimit).toHaveBeenCalledWith({ capacity: 20, interval: "1h" });
    expect(env.RATE_LIMITER.idFromName).toHaveBeenCalledWith("email-auth:reader@example.com");
    expect(send).not.toHaveBeenCalled();
  });
  it("enqueues exactly one purpose-labelled mail when allowed", async () => {
    checkLimit.mockResolvedValue({ allowed: true, remaining: 19, retryAfterMs: 0 });
    await callback()({ user: { email: "reader@example.com" }, url: "https://blog.example/auth" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ type: "EMAIL", data: {
      version: 1, purpose: "authentication", to: "reader@example.com",
      subject: kind === "reset" ? "email_auth_reset_subject" : "email_auth_verification_subject",
      html: "auth email",
    } });
  });
});
