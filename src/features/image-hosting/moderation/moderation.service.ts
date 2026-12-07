/**
 * 图片审查服务（参考 CloudFlare-ImgBed 的审查渠道设计）。
 *
 * 三个可选渠道（设置中单选）：
 * - workers-ai：Cloudflare Workers AI 内置视觉模型。免费额度为每天
 *   10,000 Neurons（无需绑卡，超出当日仅报错不扣费），博客量级足够。
 * - moderatecontent.com：官方 API Key 渠道。
 * - nsfwjs：自托管审查服务地址（nsfwjs 是 TensorFlow.js 模型，无法直接
 *   跑在 Workers 里，与 ImgBed 一致通过自托管 HTTP 服务调用）。
 *
 * 失败语义：
 * - 审查服务自身异常（网络错误、额度耗尽等）→ 放行并记录日志（fail-open），
 *   避免配额耗尽导致全站无法上传。
 * - 明确判定为成人内容 → 拒绝该次上传，并尽力删除已写入远端的对象。
 */

import type {
  ImageModerationChannel,
  SystemConfig,
} from "@/features/config/config.schema";
import { cleanupRejectedUpload } from "@/features/media/service/media-cleanup.service";
import type { MediaUploadProvenance } from "@/features/media/service/media-provider.service";
import { err, ok, type Result } from "@/lib/errors";
import { m } from "@/paraglide/messages";

/** nsfwjs 分类中被封禁的类别与置信度阈值 */
const NSFW_BLOCK_CLASSES = new Set(["Porn", "Hentai"]);
const NSFW_BLOCK_PROBABILITY = 0.6;

const WORKERS_AI_MODEL = "@cf/llava-hf/llava-1.5-7b-hf";

export interface ModerationSettings {
  channel: ImageModerationChannel;
  moderateContentApiKey: string;
  nsfwApiUrl: string;
}

export interface ModerationInput {
  /** 上传后的可访问 URL；相对路径（R2）时需要 origin 才能交给外部服务 */
  url: string;
  /** 原始文件（workers-ai 直接读字节，无需公网可达） */
  file: File;
  /** 站点来源（用于把相对路径拼成绝对 URL）；缺省且外部渠道无法构造绝对地址时放行 */
  origin?: string;
  /** 上传目标渠道标识，用于拦截后清理 */
  providerLabel: string;
  /** 上传目标的持久化键，用于拦截后清理 */
  key: string;
  /** Captured before upload; never reconstructed from current settings. */
  provenance: MediaUploadProvenance;
  /** Version returned by the write, never a later HEAD of the path. */
  remoteVersion?: string;
}

function resolveSettings(
  config: SystemConfig | undefined,
): ModerationSettings | null {
  const mod = config?.imageHosting?.moderation;
  if (!mod) return null;
  const channel = mod.channel ?? "off";
  if (channel === "off") return null;
  return {
    channel,
    moderateContentApiKey: mod.moderateContentApiKey?.trim() ?? "",
    nsfwApiUrl: mod.nsfwApiUrl?.trim() ?? "",
  };
}

function toAbsoluteUrl(url: string, origin?: string): string | null {
  if (!url.startsWith("/")) return url;
  if (!origin) return null;
  return `${origin.replace(/\/+$/, "")}${url}`;
}

// ── Workers AI ─────────────────────────────────────────────────

async function moderateWithWorkersAi(env: Env, file: File): Promise<boolean> {
  const bytes = await file.arrayBuffer();
  const result = (await env.AI.run(WORKERS_AI_MODEL, {
    image: bytes,
    prompt:
      'Does this image contain adult/pornographic/NSFW content? Answer strictly "yes" or "no".',
    max_tokens: 8,
  })) as { description?: unknown };
  const description =
    typeof result?.description === "string" ? result.description : "";
  return /^\s*yes/i.test(description);
}

// ── moderatecontent.com ────────────────────────────────────────

async function moderateWithModerateContent(
  apiKey: string,
  imageUrl: string,
): Promise<boolean> {
  const endpoint = `https://api.moderatecontent.com/moderate/?key=${encodeURIComponent(apiKey)}&url=${encodeURIComponent(imageUrl)}`;
  const response = await fetch(endpoint);
  const parsed = (await response.json().catch(() => null)) as {
    rating_label?: unknown;
  } | null;
  if (!parsed) throw new Error("moderatecontent: invalid response");
  return parsed.rating_label === "adult";
}

// ── nsfwjs 自托管服务 ──────────────────────────────────────────

async function moderateWithNsfwJs(
  baseUrl: string,
  imageUrl: string,
): Promise<boolean> {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}?url=${encodeURIComponent(imageUrl)}`;
  const response = await fetch(endpoint);
  const parsed = (await response.json().catch(() => null)) as
    | Array<{ className?: unknown; probability?: unknown }>
    | Record<string, number>
    | null;

  let predictions: Array<{ className: string; probability: number }> = [];
  if (Array.isArray(parsed)) {
    predictions = parsed
      .filter(
        (p) =>
          typeof p?.className === "string" &&
          typeof p?.probability === "number",
      )
      .map((p) => ({
        className: p.className as string,
        probability: p.probability as number,
      }));
  } else if (parsed && typeof parsed === "object") {
    predictions = Object.entries(parsed)
      .filter(([, v]) => typeof v === "number")
      .map(([k, v]) => ({ className: k, probability: v as number }));
  }
  if (predictions.length === 0) throw new Error("nsfwjs: invalid response");

  return predictions.some(
    (p) =>
      NSFW_BLOCK_CLASSES.has(p.className) &&
      p.probability >= NSFW_BLOCK_PROBABILITY,
  );
}

/** Rejection cleanup keeps its original connection and write version in the ledger. */
export async function enforceImageModeration(
  context: DbContext & { executionCtx: ExecutionContext },
  args: ModerationInput,
): Promise<Result<{ allowed: true }, { reason: string; message: string }>> {
  const settings = resolveSettings(args.provenance.config);
  if (!settings) return ok({ allowed: true });
  let blocked = false;
  try {
    if (settings.channel === "workers-ai") {
      blocked = await moderateWithWorkersAi(context.env, args.file);
    } else {
      const absolute = toAbsoluteUrl(args.url, args.origin);
      if (!absolute) return ok({ allowed: true });
      if (settings.channel === "moderatecontent") {
        if (!settings.moderateContentApiKey) return ok({ allowed: true });
        blocked = await moderateWithModerateContent(
          settings.moderateContentApiKey,
          absolute,
        );
      } else {
        if (!settings.nsfwApiUrl) return ok({ allowed: true });
        blocked = await moderateWithNsfwJs(settings.nsfwApiUrl, absolute);
      }
    }
  } catch {
    console.error(
      JSON.stringify({
        message: "image moderation failed (fail-open)",
        channel: settings.channel,
      }),
    );
    return ok({ allowed: true });
  }
  if (!blocked) return ok({ allowed: true });
  try {
    await cleanupRejectedUpload(context, {
      provenance: args.provenance,
      key: args.key,
      url: args.url,
      remoteVersion: args.remoteVersion,
    });
  } catch {
    // A failed receipt must not turn a rejected image into a permitted upload.
    console.error(
      JSON.stringify({
        message: "rejected upload cleanup receipt failed",
        provider: args.provenance.provider,
      }),
    );
  }
  return err({
    reason: "CONTENT_MODERATION_BLOCKED",
    message: m.moderation_upload_blocked(),
  });
}
