/**
 * 图链访问控制（防盗链）服务。
 *
 * 访问模式（设置中配置）：
 * - direct：显式选择时第三方渠道返回原始直链，R2 原生仍走 /images/*。
 * - protected（未配置时默认）：所有渠道统一经 Worker 校验来源后提供内容——
 *   · r2-native → /images/:key 直接拦截；
 *   · 其他渠道 → /media/file/:provider/:key 代理路由。
 *
 * Telegram / Discord 始终走代理（与模式无关）：Telegram 直链内嵌 Bot
 * Token 不能暴露给访客；Discord 附件直链为 ~24h 轮换的签名地址，只有
 * 经代理按 messageId 现取现用才能保证长期可用（同 ImgBed 的做法）。
 */

import { and, eq, inArray } from "drizzle-orm";
import type { SystemConfig } from "@/features/config/config.schema";
import * as ConfigService from "@/features/config/service/config.service";
import * as DiscordChannelApi from "@/features/image-hosting/channels/discord";
import * as HuggingFaceChannelApi from "@/features/image-hosting/channels/huggingface";
import * as TelegramChannelApi from "@/features/image-hosting/channels/telegram";
import * as WebDavChannelApi from "@/features/image-hosting/channels/webdav";
import {
  fetchS3ImageStream,
  resolveValidatedS3Config,
  type S3Config,
  type S3ReadOptions,
} from "@/features/image-hosting/s3/s3-upload";
import { MediaTable } from "@/lib/db/schema/media.table";
import { err, ok, type Result } from "@/lib/errors";
import { getMediaByKey } from "../data/media.data";
import { parseByteRange } from "../utils/byte-range";
import { normalizeMediaIdentity } from "../utils/post-media-access";
import {
  mediaProviderIdentity,
  registeredMediaIdentityError,
} from "./media-provider.service";

export interface LinkAccessSettings {
  mode: "direct" | "protected";
  refererAllowlist: string[];
  allowEmptyReferer: boolean;
  /**
   * 站点自身域名（归一化 hostname）：博客自己页面的引用无条件放行，
   * 不受白名单填写格式影响。包含请求 Host 与 DOMAIN / CDN_DOMAIN。
   */
  ownDomains: string[];
}

/**
 * 归一化域名条目：小写；剥离协议、路径/查询、端口与前导 www.；
 * 保留 `*.` 通配前缀。这样无论管理员填 `https://www.x.com/blog/` 还是
 * 裸域名，都能正确匹配对应主机（含其子域名）。
 */
function normalizeDomainEntry(raw: string): string {
  try {
    const value = raw.trim();
    if (!value) return "";
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password)
      return "";
    return url.hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
  } catch {
    return "";
  }
}

export function getLinkAccessSettings(
  config: SystemConfig | undefined,
  ownDomains: string[] = [],
): LinkAccessSettings {
  const linkAccess = config?.imageHosting?.linkAccess;
  return {
    mode: linkAccess?.mode === "direct" ? "direct" : "protected",
    refererAllowlist: (linkAccess?.refererAllowlist ?? [])
      .map(normalizeDomainEntry)
      .filter(Boolean),
    allowEmptyReferer: linkAccess?.allowEmptyReferer ?? true,
    ownDomains: ownDomains.map(normalizeDomainEntry).filter(Boolean),
  };
}

function hostMatchesEntry(host: string, entry: string): boolean {
  const normalized = entry.replace(/^\*\./, "");
  return host === normalized || host.endsWith(`.${normalized}`);
}

/**
 * 判断请求是否被防盗链策略放行：
 * - 同站引用（Referer 主机与请求主机一致，或命中站点自身域名集合）
 *   始终放行——博客自己的页面永远能加载自己的图；
 * - 无 Referer 的 same-origin 浏览器请求放行，cross-site 请求拒绝；
 * - 其他空 Referer 按 allowEmptyReferer（默认放行）兼容直接打开/旧客户端；
 * - 其余外站需命中白名单域名（含子域名，www 与裸域名等价）。
 */
export function isRefererAllowed(
  request: Request,
  settings: LinkAccessSettings,
): boolean {
  const referer = request.headers.get("referer")?.trim();
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (!referer) {
    if (fetchSite === "same-origin") return true;
    if (fetchSite === "cross-site") return false;
    return settings.allowEmptyReferer;
  }

  let refererHost: string;
  try {
    const url = new URL(referer);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password)
      return false;
    refererHost = normalizeDomainEntry(url.origin);
  } catch {
    return false;
  }

  const selfHost = normalizeDomainEntry(new URL(request.url).origin);
  if (!refererHost || !selfHost) return false;
  if (refererHost === selfHost) return true;

  if (
    settings.ownDomains.some((entry) => hostMatchesEntry(refererHost, entry))
  ) {
    return true;
  }

  return settings.refererAllowlist.some((entry) =>
    hostMatchesEntry(refererHost, entry),
  );
}

export const MEDIA_PROXY_PREFIX = "/media/file";

/**
 * 按当前访问模式计算对外提供的图链地址。
 * D1 中始终保存原始直链；此函数决定编辑器插入与复制链接时使用的地址。
 */
export function buildMediaAccessUrl(
  settings: LinkAccessSettings,
  providerLabel: string,
  key: string,
  directUrl: string,
): string {
  switch (providerLabel) {
    case "r2-native":
    case "r2":
      return `/images/${key.split("/").map(encodeURIComponent).join("/")}`;
    case "telegram": {
      // 键形如 telegram/{messageId}:{fileId}；fileId 用于代理回源现取直链
      const rest = key.replace(/^telegram\//, "");
      return `${MEDIA_PROXY_PREFIX}/telegram/${encodeURIComponent(rest)}`;
    }
    case "discord":
      return `${MEDIA_PROXY_PREFIX}/discord/${encodeURIComponent(key)}`;
    default: {
      // Registered API-key uploads use the same controlled route as storage-backed
      // channels. The proxy verifies the registered URL and current identity.
      if (settings.mode === "protected") {
        return `${MEDIA_PROXY_PREFIX}/${encodeURIComponent(providerLabel)}/${key
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`;
      }
      return directUrl;
    }
  }
}

// ── 代理路由的上游解析 ─────────────────────────────────────────

type ProxyResolveError = { reason: string; message: string };

function proxyError(reason: string, message: string): ProxyResolveError {
  return { reason, message };
}

/** Only these caller-owned fields may cross the media proxy boundary. */
export type MediaProxyReadOptions = S3ReadOptions;

function safeProxyReadOptions(
  options: MediaProxyReadOptions,
): MediaProxyReadOptions {
  const method = options.method === "HEAD" ? "HEAD" : "GET";
  if (method === "HEAD") return { method };
  const range =
    typeof options.range === "string" && options.range.length <= 256
      ? parseByteRange(options.range)?.header
      : undefined;
  if (!range) return { method };
  const ifRange = options.ifRange;
  if (
    ifRange != null &&
    (typeof ifRange !== "string" ||
      ifRange.length > 256 ||
      !(
        /^(?:"[\x21\x23-\x7e]*"|W\/"[\x21\x23-\x7e]*")$/.test(ifRange) ||
        Number.isFinite(Date.parse(ifRange))
      ))
  )
    return { method };
  return { method, range, ...(ifRange != null ? { ifRange } : {}) };
}

async function fetchUpstream(
  url: string,
  options: MediaProxyReadOptions,
  init?: RequestInit,
  huggingFaceRedirects = false,
): Promise<Result<Response, ProxyResolveError>> {
  try {
    const headers = new Headers(init?.headers);
    if (options.range) headers.set("range", options.range);
    if (options.range && options.ifRange)
      headers.set("if-range", options.ifRange);
    let upstream: Response;
    for (let redirects = 0; ; redirects += 1) {
      upstream = await fetch(url, {
        ...init,
        method: options.method,
        headers: new Headers(headers),
        credentials: "omit",
        redirect: huggingFaceRedirects ? "manual" : "error",
      });
      if (
        !huggingFaceRedirects ||
        ![301, 302, 303, 307, 308].includes(upstream.status)
      )
        break;
      const location = upstream.headers.get("location");
      await upstream.body?.cancel();
      if (!location || redirects >= 3)
        return err(
          proxyError("UPSTREAM_FETCH_FAILED", "Invalid download redirect"),
        );
      const target = new URL(location, url);
      if (
        target.protocol !== "https:" ||
        target.username ||
        target.password ||
        (target.port && target.port !== "443") ||
        !["huggingface.co", "hf.co"].some(
          (host) =>
            target.hostname === host || target.hostname.endsWith(`.${host}`),
        )
      )
        return err(
          proxyError("UPSTREAM_FETCH_FAILED", "Invalid download redirect"),
        );
      if (target.origin !== new URL(url).origin)
        headers.delete("authorization");
      url = target.href;
    }
    if (
      ![200, 206, 416].includes(upstream.status) ||
      (options.method !== "HEAD" && upstream.status !== 416 && !upstream.body)
    ) {
      await upstream.body?.cancel();
      return err(proxyError("UPSTREAM_FETCH_FAILED", "Upstream fetch failed"));
    }
    return ok(upstream);
  } catch (error) {
    return err(
      proxyError(
        "UPSTREAM_FETCH_FAILED",
        error instanceof Error ? error.message : String(error),
      ),
    );
  }
}

async function resolveTelegramUpstream(
  config: SystemConfig | undefined,
  rawKey: string,
  options: MediaProxyReadOptions,
): Promise<Result<Response, ProxyResolveError>> {
  const tg = config?.imageHosting?.telegram;
  if (!tg?.botToken?.trim() || !tg.chatId?.trim()) {
    return err(
      proxyError("PROVIDER_NOT_CONFIGURED", "Telegram channel not configured"),
    );
  }

  // 键形如 {messageId}:{fileId}；旧版纯 messageId 键缺少持久 file_id，
  // Bot API 无法按消息 ID 反查文件，只能提示重新上传。
  const { fileId } = TelegramChannelApi.parseTelegramKey(rawKey);
  if (!fileId) {
    return err(
      proxyError(
        "LEGACY_RECORD",
        "Legacy record without file_id — please re-upload",
      ),
    );
  }

  const result = await TelegramChannelApi.getTelegramFileUrl(tg, fileId);
  if (result.error) {
    return err(proxyError(result.error.reason, result.error.message));
  }
  return fetchUpstream(result.data.url, options);
}

async function resolveDiscordUpstream(
  config: SystemConfig | undefined,
  key: string,
  options: MediaProxyReadOptions,
): Promise<Result<Response, ProxyResolveError>> {
  const dc = config?.imageHosting?.discord;
  if (!dc?.botToken?.trim() || !dc.channelId?.trim()) {
    return err(
      proxyError("PROVIDER_NOT_CONFIGURED", "Discord channel not configured"),
    );
  }

  const [messageId, indexRaw] = key.split(":");
  if (!/^\d+$/.test(messageId)) {
    return err(proxyError("INVALID_KEY", "Invalid Discord message id"));
  }
  const index = Number.parseInt(indexRaw ?? "0", 10) || 0;

  const result = await DiscordChannelApi.getDiscordMessageAttachment(
    dc,
    messageId,
    index,
  );
  if (result.error) {
    return err(proxyError(result.error.reason, result.error.message));
  }
  return fetchUpstream(result.data.url, options);
}

function resolveS3ConfigForProxy(
  config: SystemConfig | undefined,
): S3Config | null {
  return resolveValidatedS3Config(config?.imageHosting?.s3);
}

async function resolveS3Upstream(
  config: SystemConfig | undefined,
  key: string,
  options: MediaProxyReadOptions,
): Promise<Result<Response, ProxyResolveError>> {
  const cfg = resolveS3ConfigForProxy(config);
  if (!cfg)
    return err(proxyError("PROVIDER_NOT_CONFIGURED", "S3 not configured"));
  // 私有桶及虚拟主机型端点需要 SigV4 鉴权，不依赖公开读 URL。
  const result = await fetchS3ImageStream(cfg, key, options);
  if (result.error) {
    return err(proxyError(result.error.reason, result.error.message));
  }
  return ok(result.data);
}

async function resolveHuggingFaceUpstream(
  config: SystemConfig | undefined,
  key: string,
  options: MediaProxyReadOptions,
): Promise<Result<Response, ProxyResolveError>> {
  const hf = config?.imageHosting?.huggingface;
  if (!hf?.repo?.trim()) {
    return err(
      proxyError("PROVIDER_NOT_CONFIGURED", "HuggingFace not configured"),
    );
  }

  const headers: HeadersInit = hf.token?.trim()
    ? { Authorization: `Bearer ${hf.token.trim()}` }
    : {};
  return fetchUpstream(
    HuggingFaceChannelApi.buildHfResolveUrl(hf.repo.trim(), key),
    options,
    {
      headers,
    },
    true,
  );
}

async function resolveWebDavUpstream(
  config: SystemConfig | undefined,
  key: string,
  options: MediaProxyReadOptions,
): Promise<Result<Response, ProxyResolveError>> {
  const dav = config?.imageHosting?.webdav;
  if (!dav?.baseUrl?.trim()) {
    return err(proxyError("PROVIDER_NOT_CONFIGURED", "WebDAV not configured"));
  }

  const headers: HeadersInit = {};
  if (dav.username?.trim() || dav.password) {
    const credentials = btoa(
      `${dav.username?.trim() ?? ""}:${dav.password ?? ""}`,
    );
    headers.Authorization = `Basic ${credentials}`;
  }
  return fetchUpstream(WebDavChannelApi.buildWebDavUrl(dav, key), options, {
    headers,
    redirect: "error",
  });
}

/**
 * 解析 /media/file/:provider/:key 的上游内容。
 * 返回上游 Response（body 为流），由调用方附加防盗链后的响应头。
 */
export async function resolveProxiedMedia(
  context: DbContext & { executionCtx: ExecutionContext },
  provider: string,
  key: string,
  expectedProviderIdentity?: string | null,
  readOptions: MediaProxyReadOptions = {},
): Promise<Result<Response, ProxyResolveError>> {
  const options = safeProxyReadOptions(readOptions);
  const identity = normalizeMediaIdentity(provider, key);
  if (!identity) return err(proxyError("INVALID_KEY", "Invalid media key"));
  const config = await ConfigService.getSystemConfig(context);
  // Canonical aliases (message handles and DAV slashes) must share the same identity check.
  const candidates = await context.db
    .select()
    .from(MediaTable)
    .where(
      identity.provider === "r2"
        ? inArray(MediaTable.provider, ["r2", "r2-native"])
        : ["telegram", "discord", "webdav"].includes(identity.provider)
          ? eq(MediaTable.provider, identity.provider)
          : and(
              eq(MediaTable.provider, identity.provider),
              eq(MediaTable.key, identity.key),
            ),
    );
  const registered = candidates.filter(
    (row) =>
      normalizeMediaIdentity(row.provider, row.key)?.key === identity.key,
  );
  const currentIdentity = await mediaProviderIdentity(
    context.env,
    identity.provider,
    config,
  );
  if (expectedProviderIdentity !== undefined) {
    const identityError = registeredMediaIdentityError(
      identity.provider,
      expectedProviderIdentity,
      currentIdentity,
    );
    if (identityError)
      return err(
        proxyError(
          identityError,
          "Archive media connection is unproven or changed",
        ),
      );
  }
  for (const row of registered) {
    const identityError = registeredMediaIdentityError(
      identity.provider,
      row.providerIdentity,
      currentIdentity,
    );
    // Legacy rows uploaded before provider_identity existed have no stored
    // identity. Blocking reads breaks existing public images; keep read compat
    // but still reject explicit mismatches / changed configured connections.
    if (identityError === "MEDIA_PROVIDER_CHANGED")
      return err(
        proxyError(identityError, "Media connection is unproven or changed"),
      );
    if (
      identityError === "MEDIA_REMOTE_IDENTITY_UNPROVEN" &&
      row.providerIdentity
    )
      return err(
        proxyError(identityError, "Media connection is unproven or changed"),
      );
    if (
      identityError === "MEDIA_REMOTE_IDENTITY_UNPROVEN" &&
      !row.providerIdentity &&
      !currentIdentity
    )
      return err(
        proxyError(identityError, "Media connection is unproven or changed"),
      );
  }
  if (provider !== "telegram") key = identity.key;

  switch (provider) {
    case "telegram":
      return resolveTelegramUpstream(config, key, options);
    case "discord":
      return resolveDiscordUpstream(config, key, options);
    case "s3":
      return resolveS3Upstream(config, key, options);
    case "huggingface":
      return resolveHuggingFaceUpstream(config, key, options);
    case "webdav":
      return resolveWebDavUpstream(config, key, options);
    case "r2-native":
    case "r2":
      return err(
        proxyError(
          "UNSUPPORTED_PROVIDER",
          "R2 objects are served via /images/",
        ),
      );
    default: {
      // API-key beds have no read credentials: only a registered uploaded URL
      // may be fetched, without forwarding any viewer cookies/Authorization.
      const media = await getMediaByKey(context.db, key);
      if (!media || media.provider !== provider)
        return err(proxyError("UNSUPPORTED_PROVIDER", "Unregistered media"));
      let url: URL;
      try {
        url = new URL(media.url);
      } catch {
        return err(proxyError("INVALID_URL", "Invalid upstream URL"));
      }
      if (!/^https?:$/.test(url.protocol) || url.username || url.password)
        return err(proxyError("INVALID_URL", "Invalid upstream URL"));
      return fetchUpstream(url.href, options);
    }
  }
}
