import { describe, expect, it } from "vitest";
import { ImageLinkAccessConfigSchema } from "@/features/config/config.schema";
import type { SystemConfig } from "@/features/config/config.schema";
import {
  controlledMediaUrl,
  parseManagedMediaUrl,
} from "../utils/post-media-access";
import {
  buildMediaAccessUrl,
  getLinkAccessSettings,
  isRefererAllowed,
} from "./link-access.service";

const DIRECT = "https://cdn.example.com/pic.jpg";

function request(url: string, referer?: string): Request {
  const headers = new Headers();
  if (referer !== undefined) headers.set("referer", referer);
  return new Request(url, { headers });
}

describe("getLinkAccessSettings", () => {
  it("defaults to protected mode while preserving empty-source compatibility", () => {
    expect(getLinkAccessSettings(undefined)).toEqual({
      mode: "protected",
      refererAllowlist: [],
      allowEmptyReferer: true,
      ownDomains: [],
    });
  });

  it("preserves explicit direct and strict empty-source choices through schema parsing", () => {
    const config = {
      imageHosting: {
        linkAccess: ImageLinkAccessConfigSchema.parse({
          mode: "direct",
          allowEmptyReferer: false,
        }),
      },
    } as SystemConfig;
    expect(getLinkAccessSettings(config)).toMatchObject({
      mode: "direct",
      allowEmptyReferer: false,
    });
    expect(ImageLinkAccessConfigSchema.parse({}).mode).toBeUndefined();
  });

  it("normalizes exact own domains, URLs, ports and invalid entries", () => {
    expect(
      getLinkAccessSettings(undefined, [
        " https://www.Example.com:8443/blog/ ",
        "foo.test.",
        "[::1]:3000",
        "https://u:p@evil.test",
        "ftp://bad.test",
        "::bad",
      ]).ownDomains,
    ).toEqual(["example.com", "foo.test", "[::1]"]);
  });

  it("normalizes the allowlist entries", () => {
    const config = {
      imageHosting: {
        linkAccess: {
          mode: "protected",
          allowEmptyReferer: false,
          refererAllowlist: [
            " https://Blog.Example.com/ ",
            "*.foo.com",
            "",
            "https://www.mysite.com/blog/",
            "other.net:8443",
          ],
        },
      },
    } as unknown as SystemConfig;
    const settings = getLinkAccessSettings(config);
    expect(settings.mode).toBe("protected");
    expect(settings.allowEmptyReferer).toBe(false);
    // 协议/路径/端口/www 前缀都会被剥离，避免填错格式导致白名单永不命中
    expect(settings.refererAllowlist).toEqual([
      "blog.example.com",
      "*.foo.com",
      "mysite.com",
      "other.net",
    ]);
  });
});

describe("isRefererAllowed", () => {
  const base = {
    mode: "protected" as "direct" | "protected",
    refererAllowlist: ["example.com"],
    allowEmptyReferer: true,
    ownDomains: [],
  };

  it("allows same-site references unconditionally", () => {
    expect(
      isRefererAllowed(
        request("https://self.com/i.jpg", "https://self.com/post"),
        base,
      ),
    ).toBe(true);
    expect(
      isRefererAllowed(
        request("https://self.com/i.jpg", "https://self.com/post"),
        { ...base, refererAllowlist: [] },
      ),
    ).toBe(true);
  });

  it("treats own-site references as allowed even across hosts and ports", () => {
    // 经不同端口访问（如本地开发）不再被误判为外站
    expect(
      isRefererAllowed(
        request("https://self.com:8443/i.jpg", "https://self.com/post"),
        base,
      ),
    ).toBe(true);

    // DOMAIN / CDN_DOMAIN 配置的站点域名无条件放行
    const withOwn = { ...base, ownDomains: ["myblog.com"] };
    expect(
      isRefererAllowed(
        request(
          "https://cdn.other-host.net/i.jpg",
          "https://www.myblog.com/post",
        ),
        withOwn,
      ),
    ).toBe(true);
    // 子域名同样命中
    expect(
      isRefererAllowed(
        request("https://img.host.net/i.jpg", "https://blog.myblog.com/x"),
        withOwn,
      ),
    ).toBe(true);
    // 非自身域名仍走白名单
    expect(
      isRefererAllowed(
        request("https://img.host.net/i.jpg", "https://evil.com/x"),
        withOwn,
      ),
    ).toBe(false);
  });

  it("honors the empty-referer setting", () => {
    expect(isRefererAllowed(request("https://self.com/i.jpg"), base)).toBe(
      true,
    );
    expect(
      isRefererAllowed(request("https://self.com/i.jpg"), {
        ...base,
        allowEmptyReferer: false,
      }),
    ).toBe(false);
  });

  it.each([
    ["same-origin", undefined, false, true],
    ["cross-site", undefined, true, false],
    ["none", undefined, true, true],
    ["none", undefined, false, false],
    ["same-site", "https://self.com/post", false, true],
    ["cross-site", "https://example.com/post", false, true],
    ["cross-site", "https://evil.com/post", true, false],
    ["same-origin", "https://evil.com/post", true, false],
    ["cross-site", "https://self.com/post", false, true],
  ])("combines Fetch Metadata and Referer (%s, %s)", (site, referer, allowEmptyReferer, expected) => {
    const headers = new Headers({ "sec-fetch-site": site });
    if (referer) headers.set("referer", referer);
    expect(
      isRefererAllowed(new Request("https://self.com/i.jpg", { headers }), {
        ...base,
        allowEmptyReferer,
      }),
    ).toBe(expected);
  });

  it.each([
    "ftp://self.com/file",
    "https://u:p@self.com/post",
    "https://self.com.evil.test/x",
    "https://example.com@evil.test/x",
  ])("rejects invalid or deceptive Referer %s", (referer) => {
    expect(
      isRefererAllowed(request("https://self.com/i.jpg", referer), base),
    ).toBe(false);
  });

  it("matches allowlist entries including subdomains and wildcard entries", () => {
    expect(
      isRefererAllowed(
        request("https://self.com/i.jpg", "https://example.com/x"),
        base,
      ),
    ).toBe(true);
    expect(
      isRefererAllowed(
        request("https://self.com/i.jpg", "https://blog.example.com/x"),
        base,
      ),
    ).toBe(true);
    expect(
      isRefererAllowed(
        request("https://self.com/i.jpg", "https://a.foo.com/x"),
        {
          ...base,
          refererAllowlist: ["*.foo.com"],
        },
      ),
    ).toBe(true);
  });

  it("rejects unknown external referers and malformed values", () => {
    expect(
      isRefererAllowed(
        request("https://self.com/i.jpg", "https://evil.com/x"),
        base,
      ),
    ).toBe(false);
    // 前缀伪装不等于子域名匹配
    expect(
      isRefererAllowed(
        request("https://self.com/i.jpg", "https://evilexample.com/x"),
        base,
      ),
    ).toBe(false);
    expect(
      isRefererAllowed(
        request("https://self.com/i.jpg", "::not a url::"),
        base,
      ),
    ).toBe(false);
  });
});

describe("buildMediaAccessUrl", () => {
  const protectedMode = {
    mode: "protected" as const,
    refererAllowlist: [],
    allowEmptyReferer: true,
    ownDomains: [],
  };
  const directMode = {
    mode: "direct" as const,
    refererAllowlist: [],
    allowEmptyReferer: true,
    ownDomains: [],
  };

  it.each([
    "r2",
    "r2-native",
  ])("encodes %s key segments exactly like controlled URLs", (provider) => {
    const key = "folder/a b?#雪%2F.mp4";
    for (const settings of [protectedMode, directMode]) {
      const url = buildMediaAccessUrl(settings, provider, key, DIRECT);
      expect(url).toBe("/images/folder/a%20b%3F%23%E9%9B%AA%252F.mp4");
      expect(url).toBe(controlledMediaUrl({ provider, key }));
      expect(parseManagedMediaUrl(url)).toEqual({ provider: "r2", key });
    }
  });

  it("keeps r2 on its native path in every mode", () => {
    expect(
      buildMediaAccessUrl(protectedMode, "r2", "a/b.jpg", "/images/a/b.jpg"),
    ).toBe("/images/a/b.jpg");
    expect(
      buildMediaAccessUrl(
        directMode,
        "r2-native",
        "a/b.jpg",
        "/images/a/b.jpg",
      ),
    ).toBe("/images/a/b.jpg");
  });

  it("always proxies telegram and discord through the bot handles", () => {
    expect(
      buildMediaAccessUrl(
        directMode,
        "telegram",
        "telegram/4242:file-1",
        DIRECT,
      ),
    ).toBe("/media/file/telegram/4242%3Afile-1");
    expect(buildMediaAccessUrl(protectedMode, "discord", "999:0", DIRECT)).toBe(
      "/media/file/discord/999%3A0",
    );
  });

  it("proxies source-backed channels only in protected mode", () => {
    expect(buildMediaAccessUrl(protectedMode, "s3", "a/b.jpg", DIRECT)).toBe(
      "/media/file/s3/a/b.jpg",
    );
    expect(
      buildMediaAccessUrl(protectedMode, "huggingface", "a b/c.jpg", DIRECT),
    ).toBe("/media/file/huggingface/a%20b/c.jpg");
    expect(buildMediaAccessUrl(protectedMode, "webdav", "a.jpg", DIRECT)).toBe(
      "/media/file/webdav/a.jpg",
    );
    expect(buildMediaAccessUrl(directMode, "s3", "a/b.jpg", DIRECT)).toBe(
      DIRECT,
    );
  });

  it.each([
    "imgbb",
    "custom-id",
  ])("proxies registered %s instances in protected mode and preserves explicit direct mode", (provider) => {
    const key = "folder/a b?#雪.jpg";
    expect(buildMediaAccessUrl(protectedMode, provider, key, DIRECT)).toBe(
      `/media/file/${provider}/folder/a%20b%3F%23%E9%9B%AA.jpg`,
    );
    expect(buildMediaAccessUrl(directMode, provider, key, DIRECT)).toBe(DIRECT);
  });
});
