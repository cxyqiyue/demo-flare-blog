import { eq } from "drizzle-orm";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { verification } from "@/lib/db/schema";
import { getOtpIdentifier, hashOtp, verifyAndConsumeOtp } from "./otp.service";

let fixture: ReturnType<typeof createNodeD1>;
beforeEach(() => {
  fixture = createNodeD1();
});
afterEach(() => fixture.close());
const input = {
  email: "otp@example.com",
  purpose: "login" as const,
  code: "012345",
};
async function seed(expiresAt = new Date(Date.now() + 60_000)) {
  await fixture.db.insert(verification).values({
    id: "otp-single-use",
    identifier: getOtpIdentifier(input.email, input.purpose),
    value: hashOtp(input.code),
    expiresAt,
  });
}

describe("OTP real SQL consume boundary", () => {
  it("allows exactly one concurrent consumer and rejects subsequent replay", async () => {
    await seed();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => verifyAndConsumeOtp(fixture.db, input)),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await verifyAndConsumeOtp(fixture.db, input)).toEqual({
      ok: false,
      reason: "INVALID",
    });
  });
  it("rejects wrong codes and purposes without consuming the valid code", async () => {
    await seed();
    expect(
      await verifyAndConsumeOtp(fixture.db, { ...input, code: "000000" }),
    ).toEqual({ ok: false, reason: "INVALID" });
    expect(
      await verifyAndConsumeOtp(fixture.db, { ...input, purpose: "register" }),
    ).toEqual({ ok: false, reason: "INVALID" });
    expect(await verifyAndConsumeOtp(fixture.db, input)).toEqual({ ok: true });
  });
  it("removes expired codes without accepting them", async () => {
    await seed(new Date(Date.now() - 1));
    expect(await verifyAndConsumeOtp(fixture.db, input)).toEqual({
      ok: false,
      reason: "EXPIRED",
    });
    expect(
      await fixture.db
        .select()
        .from(verification)
        .where(eq(verification.id, "otp-single-use")),
    ).toEqual([]);
  });
});
