import type {
  AboutArticle,
  SaveAboutArticleInput,
} from "@/features/about/about.schema";
import * as AboutRepo from "@/features/about/data/about-article.data";
import { ABOUT_RENDER_VERSION } from "@/features/about/render-version";
import { highlightHtmlCodeBlocks } from "@/features/about/utils/highlight";
import { renderMarkdownToHtml } from "@/features/about/utils/markdown";
import { ok } from "@/lib/errors";
import { purgeCDNCache } from "@/lib/invalidate";

const DEFAULT_TITLE = "关于";

/**
 * 获取关于页文章，含服务端 Shiki 预渲染。
 *
 * 读取流程：
 * 1. 从 D1 读取原始 markdown
 * 2. 对比 renderVersion 与当前 ABOUT_RENDER_VERSION
 * 3. 版本不匹配时重新渲染（marked + KaTeX + Shiki），结果写回 D1 缓存
 * 4. 返回的 article 对象包含 renderedHtml 字段供组件直接使用
 */
export async function getAboutArticle(
  context: DbContext & { executionCtx: ExecutionContext; env: Env },
): Promise<(AboutArticle & { renderedHtml: string | null }) | null> {
  const article = await AboutRepo.findAboutArticle(context.db);
  if (!article) return null;

  // 渲染版本匹配，直接返回缓存
  if (
    article.renderVersion === ABOUT_RENDER_VERSION &&
    article.renderedHtml !== null
  ) {
    return article;
  }

  // 版本不匹配或无缓存，重新渲染并写回
  try {
    const html = renderMarkdownToHtml(article.markdown);
    const highlighted = await highlightHtmlCodeBlocks(html);

    // 异步写回缓存，不阻塞响应
    context.executionCtx.waitUntil(
      AboutRepo.updateRenderedCache(
        context.db,
        article.id,
        { renderedHtml: highlighted, renderVersion: ABOUT_RENDER_VERSION },
        article.markdown,
      ),
    );

    return { ...article, renderedHtml: highlighted };
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "about render failed, falling back to raw markdown",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    // 渲染失败时回退到原始 markdown（客户端仍可渲染）
    return article;
  }
}

/** 关于页保存后清理公开页面 CDN 缓存，让访客尽快看到新内容 */
async function invalidateAboutCache(
  context: DbContext & { executionCtx: ExecutionContext; env: Env },
) {
  try {
    await purgeCDNCache(context.env, { urls: ["/", "/about"] });
  } catch (error) {
    // CDN 清理失败不影响保存结果（未配置 Purge 凭证时为静默跳过）
    console.error(
      JSON.stringify({
        message: "about cdn purge failed",
        error: String(error),
      }),
    );
  }
}

export async function saveAboutArticle(
  context: DbContext & { executionCtx: ExecutionContext; env: Env },
  data: SaveAboutArticleInput,
) {
  const title = data.title.trim() || DEFAULT_TITLE;
  const markdown = data.markdown;

  const existing = await AboutRepo.findAboutArticle(context.db);
  if (existing) {
    const article = await AboutRepo.updateAboutArticle(
      context.db,
      existing.id,
      {
        title,
        markdown,
      },
    );
    await invalidateAboutCache(context);
    return ok(article);
  }

  const article = await AboutRepo.insertAboutArticle(context.db, {
    title,
    markdown,
  });
  await invalidateAboutCache(context);
  return ok(article);
}
