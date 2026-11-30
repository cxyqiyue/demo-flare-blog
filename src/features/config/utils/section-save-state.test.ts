import { describe, expect, it } from "vitest";
import { formSaveState, sectionSaveState } from "./section-save-state";

const original = { site: { title: "原站名" }, email: { host: "old.example" } };

describe("section save state", () => {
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
