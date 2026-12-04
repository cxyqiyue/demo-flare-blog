import { describe, expect, expectTypeOf, it } from "vitest";
import {
  DEFAULT_CONFIG,
  type SystemConfig,
  type UpdateSystemSettingsSectionInput,
  UpdateSystemSettingsSectionInputSchema,
} from "./config.schema";
import {
  applyConfigSecretActions,
  buildConfigSecretActions,
  configSecretSlots,
  redactConfigSecrets,
} from "./config-secrets";
import { SECRET_CLEAR_SENTINEL } from "./config-secrets.schema";

const secret = "stored-private-credential";
function fixture(): SystemConfig {
  return {
    ...structuredClone(DEFAULT_CONFIG),
    email: {
      host: "smtp.example.test",
      port: 465,
      username: "sender",
      password: secret,
      apiKey: secret,
    },
    ai: {
      providers: [
        {
          id: "a",
          name: "A",
          type: "openai-compatible",
          baseUrl: "https://ai-a.test",
          apiKey: secret,
        },
        {
          id: "b",
          name: "B",
          type: "gemini-compatible",
          baseUrl: "https://ai-b.test",
          apiKey: "second-private-key",
        },
      ],
      openaiCompatible: { apiKey: secret },
    },
    imageHosting: {
      s3: {
        endpoint: "https://s3.test",
        bucket: "bucket",
        accessKeyId: secret,
        secretAccessKey: secret,
      },
      apiProviders: [
        { id: "image-a", name: "Image", type: "imgbb", apiKey: secret },
      ],
      telegram: { botToken: secret },
      discord: { botToken: secret },
      huggingface: { token: secret, repo: "owner/repo" },
      webdav: {
        baseUrl: "https://dav.test",
        username: "user",
        password: secret,
      },
      moderation: { moderateContentApiKey: secret },
      imgbb: { apiKey: secret },
    },
    challenge: { turnstile: { siteKey: "public-key", secretKey: secret } },
    wechatVerify: { fileName: "MP_verify_fixture.txt", fileContent: secret },
    cloudflareAnalytics: { apiToken: secret },
    notification: {
      webhooks: [
        {
          id: "hook",
          name: "Hook",
          type: "generic",
          url: `https://webhook.test/${secret}`,
          secret,
          botToken: secret,
          enabled: true,
          events: [],
        },
      ],
    },
  };
}

function modernSmtpConfig(): SystemConfig {
  return {
    email: {
      host: "smtp.example.test",
      port: 465,
      username: "sender",
      password: secret,
      senderName: "Sender",
      senderAddress: "sender@example.test",
    },
  };
}

describe("settings secret contract", () => {
  it("keeps a modern SMTP password in legacy mode without creating apiKey", () => {
    const current = modernSmtpConfig();
    const draft = structuredClone(current);
    draft.email!.password = "";

    const next = applyConfigSecretActions(current, draft, "email", [], false);

    expect(next.email).toEqual(current.email);
    expect(next.email).not.toHaveProperty("apiKey");
    expect(current.email).not.toHaveProperty("apiKey");
    expect(draft.email).not.toHaveProperty("apiKey");
  });

  it("prepares and applies strict SMTP keep without creating apiKey", () => {
    const current = modernSmtpConfig();
    const draft = structuredClone(current);
    draft.email!.password = "";

    const prepared = buildConfigSecretActions(draft, "email");

    expect(prepared.config.email).not.toHaveProperty("apiKey");
    expect(prepared.secrets).toEqual([
      expect.objectContaining({ path: "email.password", action: "keep" }),
    ]);
    const next = applyConfigSecretActions(
      current,
      prepared.config,
      "email",
      prepared.secrets,
      true,
    );
    expect(next.email).toEqual(current.email);
    expect(next.email).not.toHaveProperty("apiKey");
  });

  it("redacts modern SMTP without creating an absent legacy apiKey", () => {
    const current = modernSmtpConfig();

    const dto = redactConfigSecrets(current);

    expect(dto.config.email).toEqual({ ...current.email, password: "" });
    expect(dto.config.email).not.toHaveProperty("apiKey");
    expect(dto.configuredSecrets).toEqual([
      expect.objectContaining({ path: "email.password", configured: true }),
    ]);
    expect(current.email?.password).toBe(secret);
    expect(current.email).not.toHaveProperty("apiKey");
  });

  it("redacts every credential slot and legacy containers without mutating authority", () => {
    const current = fixture();
    const dto = redactConfigSecrets(current);
    expect(JSON.stringify(dto)).not.toContain(secret);
    expect(JSON.stringify(dto)).not.toContain("second-private-key");
    expect(
      dto.configuredSecrets.filter((entry) => entry.configured),
    ).toHaveLength(18);
    expect(
      configSecretSlots(dto.config).every((slot) => slot.value === ""),
    ).toBe(true);
    expect(current.email?.password).toBe(secret);
    expect(current.email?.apiKey).toBe(secret);
    expect(dto.config.email?.apiKey).toBe("");
    expect(dto.configuredSecrets).toContainEqual(
      expect.objectContaining({ path: "email.apiKey", configured: true }),
    );
    expect(current.notification?.webhooks?.[0].url).toContain(secret);
    expect(dto.config.ai?.openaiCompatible).toBeUndefined();
    expect(dto.config.imageHosting?.imgbb).toBeUndefined();
  });

  it("encodes blank as keep, typed replacement as replace, explicit clear as clear", () => {
    const current = fixture();
    const redacted = redactConfigSecrets(current).config;
    let prepared = buildConfigSecretActions(redacted, "email");
    expect(
      prepared.secrets.find((action) => action.path === "email.password")
        ?.action,
    ).toBe("keep");
    expect(
      applyConfigSecretActions(
        current,
        prepared.config,
        "email",
        prepared.secrets,
      ).email?.password,
    ).toBe(secret);
    redacted.email!.password = "replacement";
    prepared = buildConfigSecretActions(redacted, "email");
    expect(prepared.config.email?.password).toBe("");
    expect(
      applyConfigSecretActions(
        current,
        prepared.config,
        "email",
        prepared.secrets,
      ).email?.password,
    ).toBe("replacement");
    redacted.email!.password = SECRET_CLEAR_SENTINEL;
    prepared = buildConfigSecretActions(redacted, "email");
    expect(JSON.stringify(prepared)).not.toContain(SECRET_CLEAR_SENTINEL);
    expect(
      applyConfigSecretActions(
        current,
        prepared.config,
        "email",
        prepared.secrets,
      ).email?.password,
    ).toBe("");
  });

  it("keeps reordered provider credentials by stable ID and type, never index", () => {
    const current = fixture();
    const draft = redactConfigSecrets(current).config;
    draft.ai!.providers!.reverse();
    const prepared = buildConfigSecretActions(draft, "ai");
    const next = applyConfigSecretActions(
      current,
      prepared.config,
      "ai",
      prepared.secrets,
    );
    expect(
      next.ai?.providers?.map((provider) => [provider.id, provider.apiKey]),
    ).toEqual([
      ["b", "second-private-key"],
      ["a", secret],
    ]);
    draft.ai!.providers = draft.ai!.providers!.slice(0, 1);
    const removed = buildConfigSecretActions(draft, "ai");
    expect(
      applyConfigSecretActions(current, removed.config, "ai", removed.secrets)
        .ai?.providers,
    ).toHaveLength(1);
  });

  it.each([
    "baseUrl",
    "type",
  ] as const)("rejects keep after AI %s changes and allows an explicit replacement", (field) => {
    const current = fixture();
    const draft = redactConfigSecrets(current).config;
    if (field === "baseUrl")
      draft.ai!.providers![0].baseUrl = "https://attacker.test";
    else draft.ai!.providers![0].type = "claude-compatible";
    const prepared = buildConfigSecretActions(draft, "ai");
    // A changed type has a different reference; it must never inherit the old key.
    if (field === "type")
      expect(
        applyConfigSecretActions(
          current,
          prepared.config,
          "ai",
          prepared.secrets,
        ).ai?.providers?.[0].apiKey,
      ).toBe("");
    else
      expect(() =>
        applyConfigSecretActions(
          current,
          prepared.config,
          "ai",
          prepared.secrets,
        ),
      ).toThrow("CONFIG_SECRET_PROVIDER_CHANGED");
    draft.ai!.providers![0].apiKey = "new-key";
    const replaced = buildConfigSecretActions(draft, "ai");
    expect(
      applyConfigSecretActions(current, replaced.config, "ai", replaced.secrets)
        .ai?.providers?.[0].apiKey,
    ).toBe("new-key");
  });

  it("binds SMTP, S3, WebDAV, Turnstile and verification secrets to destination identity", () => {
    const cases = [
      [
        "email",
        (d: SystemConfig) => {
          d.email!.host = "different.test";
        },
      ],
      [
        "imageHosting",
        (d: SystemConfig) => {
          d.imageHosting!.s3!.bucket = "different";
        },
      ],
      [
        "imageHosting",
        (d: SystemConfig) => {
          d.imageHosting!.webdav!.baseUrl = "https://different.test";
        },
      ],
      [
        "challenge",
        (d: SystemConfig) => {
          d.challenge!.turnstile!.siteKey = "different";
        },
      ],
      [
        "wechatVerify",
        (d: SystemConfig) => {
          d.wechatVerify!.fileName = "MP_verify_other.txt";
        },
      ],
    ] as const;
    for (const [section, change] of cases) {
      const current = fixture();
      const draft = redactConfigSecrets(current).config;
      change(draft);
      const prepared = buildConfigSecretActions(draft, section);
      expect(() =>
        applyConfigSecretActions(
          current,
          prepared.config,
          section,
          prepared.secrets,
        ),
      ).toThrow("CONFIG_SECRET_PROVIDER_CHANGED");
    }
  });

  it("resolves hidden webhook URL before signing identity and rejects reuse after URL replacement", () => {
    const current = fixture();
    const draft = redactConfigSecrets(current).config;
    const keep = buildConfigSecretActions(draft, "notification");
    expect(
      applyConfigSecretActions(
        current,
        keep.config,
        "notification",
        keep.secrets,
      ).notification?.webhooks?.[0].secret,
    ).toBe(secret);
    draft.notification!.webhooks![0].url = "https://different.test/hook";
    const changed = buildConfigSecretActions(draft, "notification");
    expect(() =>
      applyConfigSecretActions(
        current,
        changed.config,
        "notification",
        changed.secrets,
      ),
    ).toThrow("CONFIG_SECRET_PROVIDER_CHANGED");
    draft.notification!.webhooks![0].secret = "new-signing-secret";
    const replaced = buildConfigSecretActions(draft, "notification");
    expect(
      applyConfigSecretActions(
        current,
        replaced.config,
        "notification",
        replaced.secrets,
      ).notification?.webhooks?.[0].url,
    ).toBe("https://different.test/hook");
  });

  it("rejects duplicate IDs, duplicate actions, cross-section actions and plaintext wire credentials", () => {
    const current = fixture();
    const draft = redactConfigSecrets(current).config;
    const prepared = buildConfigSecretActions(draft, "email");
    expect(() =>
      applyConfigSecretActions(current, prepared.config, "email", [
        prepared.secrets[0],
        prepared.secrets[0],
      ]),
    ).toThrow("CONFIG_SECRET_INVALID_ACTION");
    expect(() =>
      applyConfigSecretActions(current, prepared.config, "email", [
        { path: "cloudflareAnalytics.apiToken", action: "keep" },
      ]),
    ).toThrow("CONFIG_SECRET_INVALID_ACTION");
    draft.ai!.providers!.push({ ...draft.ai!.providers![0] });
    expect(() => applyConfigSecretActions(current, draft, "ai")).toThrow(
      "CONFIG_SECRET_INVALID_PROVIDER_ID",
    );
    expect(() => applyConfigSecretActions(current, current, "email")).toThrow(
      "CONFIG_SECRET_EXPLICIT_ACTION_REQUIRED",
    );
  });

  it("retains section/data pairing in the strict mapped union", () => {
    expectTypeOf<
      Extract<UpdateSystemSettingsSectionInput, { section: "storage" }>["data"]
    >().toEqualTypeOf<NonNullable<SystemConfig["storage"]>>();
    const invalid: UpdateSystemSettingsSectionInput = {
      section: "storage",
      expectedRevision: 0,
      secrets: [],
      // @ts-expect-error SMTP fields cannot be paired with the storage section.
      data: { host: "smtp.test" },
    };
    expect(invalid.section).toBe("storage");
    expect(
      UpdateSystemSettingsSectionInputSchema.safeParse({
        section: "email",
        data: {},
        expectedRevision: 0,
        emailNotifications: {
          admin: { channels: { email: true } },
          user: { emailEnabled: true },
        },
      }).success,
    ).toBe(false);
    expect(
      UpdateSystemSettingsSectionInputSchema.safeParse({
        section: "notification",
        data: redactConfigSecrets(fixture()).config.notification,
        expectedRevision: 0,
      }).success,
    ).toBe(true);
  });
});
