import { describe, expect, it } from "vitest";
import type { SystemConfig } from "../config.schema";
import { SECRET_CLEAR_SENTINEL } from "../config-secrets.schema";
import { formSaveState, sectionSaveState } from "./section-save-state";

const original = { site: { title: "原站名" }, email: { host: "old.example" } };

describe("section save state", () => {
  it.each([
    "typed replacement",
    SECRET_CLEAR_SENTINEL,
  ])("clears acknowledged %s but keeps later secret edits", (value) => {
    const baseline: SystemConfig = {
      email: { host: "smtp.test", password: "" },
      site: { title: "old" },
    };
    const submitted: SystemConfig = {
      ...baseline,
      email: { ...baseline.email, password: value },
    };
    const confirmed: SystemConfig = {
      ...baseline,
      email: { ...baseline.email, password: "" },
    };
    const saved = sectionSaveState(
      baseline,
      submitted,
      submitted,
      "email",
      [],
      confirmed,
    );
    expect(saved.defaults.email?.password).toBe("");
    expect(saved.edits).toEqual([]);
    const newer: SystemConfig = {
      ...submitted,
      email: { ...submitted.email, password: "newer draft" },
      site: { title: "in flight" },
    };
    const pending = sectionSaveState(
      baseline,
      submitted,
      newer,
      "email",
      [],
      confirmed,
    );
    expect(pending.edits).toContainEqual(["email", newer.email]);
    expect(pending.edits).toContainEqual(["site", newer.site]);
    expect(submitted.email?.password).toBe(value);
  });

  it("keeps reordered provider arrays and unconfirmed destination edits", () => {
    const baseline: SystemConfig = {
      ai: {
        providers: [
          {
            id: "a",
            name: "A",
            type: "openai-compatible",
            baseUrl: "https://a.test",
            apiKey: "",
          },
          { id: "b", name: "B", type: "openai-compatible", apiKey: "" },
        ],
      },
    };
    const submitted = structuredClone(baseline);
    submitted.ai!.providers![0].apiKey = "replacement";
    const current = structuredClone(submitted);
    current.ai!.providers!.reverse();
    const saved = sectionSaveState(
      baseline,
      submitted,
      current,
      "ai",
      [],
      baseline,
    );
    const edited = saved.edits[0][1] as SystemConfig["ai"];
    expect(
      edited?.providers?.map((provider) => [provider.id, provider.apiKey]),
    ).toEqual([
      ["b", ""],
      ["a", ""],
    ]);
    current.ai!.providers![1].baseUrl = "https://new.test";
    const changed = sectionSaveState(
      baseline,
      submitted,
      current,
      "ai",
      [],
      baseline,
    );
    expect(
      (changed.edits[0][1] as SystemConfig["ai"])?.providers?.[1].apiKey,
    ).toBe("replacement");
  });
  it("marks only the submitted section as saved and keeps other edits", () => {
    const values = {
      site: { title: "新站名" },
      email: { host: "new.example" },
    };
    const result = sectionSaveState(original, values, values, "email");
    expect(result.defaults).toEqual({
      site: original.site,
      email: values.email,
    });
    expect(result.edits).toEqual([["site", values.site]]);
    expect(original.site.title).toBe("原站名");
  });
  it("keeps edits typed into the saved section while the request was pending", () => {
    const submitted = { ...original, site: { title: "已提交" } };
    const current = { ...submitted, site: { title: "继续编辑" } };
    const result = sectionSaveState(original, submitted, current, "site");
    expect(result.defaults.site.title).toBe("已提交");
    expect(result.edits).toEqual([["site", current.site]]);
  });
  it("advances only selected nested fields while preserving other section edits", () => {
    const baseline = {
      email: { host: "old.example" },
      notification: {
        admin: { channels: { email: true, webhook: true } },
        user: { emailEnabled: true },
        webhooks: [{ id: "saved" }],
      },
    };
    const submitted = {
      email: { host: "new.example" },
      notification: {
        admin: { channels: { email: false, webhook: true } },
        user: { emailEnabled: false },
        webhooks: [{ id: "in-flight" }],
      },
    };
    const current = {
      email: { host: "new.example" },
      notification: {
        admin: { channels: { email: true, webhook: false } },
        user: { emailEnabled: false },
        webhooks: [{ id: "in-flight" }],
      },
    };

    const result = sectionSaveState(baseline, submitted, current, "email", [
      "notification.admin.channels.email",
      "notification.user.emailEnabled",
    ]);

    expect(result.defaults.notification.admin.channels).toEqual({
      email: false,
      webhook: true,
    });
    expect(result.defaults.notification.webhooks).toEqual(
      baseline.notification.webhooks,
    );
    expect(result.edits).toEqual([["notification", current.notification]]);
  });

  it("keeps post-submit edits and blocks save-and-leave", () => {
    const submitted = {
      site: { title: "提交的标题" },
      email: { host: "saved.example" },
    };
    const current = {
      site: { title: "请求期间的新标题" },
      email: { host: "saved.example" },
    };

    const result = formSaveState(submitted, current);

    expect(result.defaults).toEqual(submitted);
    expect(result.edits).toEqual([["site", current.site]]);
    expect(result.shouldProceed).toBe(false);
  });

  it("clears dirty state when every value matches the saved baseline", () => {
    const submitted = { ...original, site: { title: "已保存" } };
    expect(
      sectionSaveState(original, submitted, submitted, "site").edits,
    ).toEqual([]);
  });
});
