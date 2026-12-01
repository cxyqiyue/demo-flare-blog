import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { createAltchaChallenge, encodeBase64Json } from "../pow/altcha";
import {
  getAltchaSecret,
  verifyAltchaSolutionPayload,
} from "./challenge.service";

describe("ALTCHA expiry and one-time use against local D1", () => {
  function solution() {
    return encodeBase64Json({
      ...createAltchaChallenge({
        maxNumber: 100,
        secret: getAltchaSecret(env),
        number: 7,
      }),
      number: 7,
    });
  }
  it("admits exactly one of two concurrent consumes, and rejects a sequential replay", async () => {
    const payload = solution();
    const results = await Promise.all([
      verifyAltchaSolutionPayload(env, payload),
      verifyAltchaSolutionPayload(env, payload),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await verifyAltchaSolutionPayload(env, payload)).toEqual({
      ok: false,
      reason: "used",
    });
  });
  it("rejects first use after expiry even if the replay record was never written", async () => {
    const payload = solution();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 301_000);
    try {
      expect(await verifyAltchaSolutionPayload(env, payload)).toEqual({
        ok: false,
        reason: "invalid",
      });
    } finally {
      clock.mockRestore();
    }
  });
});
