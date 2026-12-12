import { createFileRoute, Link } from "@tanstack/react-router";
import { type RefObject, useEffect, useRef, useState } from "react";
import { MarkdownContent } from "@/features/about/components/markdown-content";
import {
  AGENT_CONNECTIONS_HREF,
  AGENT_OPENAPI_HREF,
} from "@/features/agent-api/links";
import { isFlare } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import englishGuide from "../../../docs/agent-api.md?raw";
import chineseGuide from "../../../docs/agent-skill.md?raw";

type GuideHeading = {
  id: string;
  label: string;
  level: 2 | 3;
};

/** Keep raw HTML from bundled guide Markdown as text while preserving code samples. */
function escapeRawHtml(markdown: string) {
  const codeSamples: string[] = [];
  const saveCode = (value: string) => {
    const index = codeSamples.push(value) - 1;
    return `__AGENT_GUIDE_CODE_${index}__`;
  };
  const withProtectedBlocks = markdown.replace(
    /(`{3,}|~{3,})[\s\S]*?\1/g,
    saveCode,
  );
  const withProtectedCode = withProtectedBlocks.replace(
    /(`+)[\s\S]*?\1/g,
    saveCode,
  );
  const escaped = withProtectedCode.replace(/<(?=\/?[A-Za-z!])/g, "&lt;");
  return escaped.replace(
    /__AGENT_GUIDE_CODE_(\d+)__/g,
    (placeholder, index) => codeSamples[Number(index)] ?? placeholder,
  );
}

export const Route = createFileRoute("/admin/agent-guide")({
  component: AgentGuide,
  loader: () => ({ title: m.connections_guide_title() }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }] }),
});

function GuideTableOfContents({
  contentRef,
  mobile = false,
}: {
  contentRef: RefObject<HTMLDivElement | null>;
  mobile?: boolean;
}) {
  const [headings, setHeadings] = useState<GuideHeading[]>([]);

  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const next = Array.from(
      root.querySelectorAll<HTMLElement>("h2[id], h3[id]"),
    )
      .map<GuideHeading>((heading) => ({
        id: heading.id,
        label: heading.textContent?.trim() ?? "",
        level: heading.tagName === "H3" ? 3 : 2,
      }))
      .filter((heading) => heading.id && heading.label);
    setHeadings(next);
  }, [contentRef]);

  if (!headings.length) return null;

  const links = (
    <ul className="space-y-1.5 text-sm">
      {headings.map((heading) => (
        <li
          key={heading.id}
          className={heading.level === 3 ? "pl-3" : undefined}
        >
          <a
            href={`#${heading.id}`}
            className="block rounded-md px-2 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {heading.label}
          </a>
        </li>
      ))}
    </ul>
  );

  if (mobile) {
    return (
      <details
        className={
          isFlare
            ? "mb-5 rounded-xl border border-border bg-card/70 p-4 xl:hidden"
            : "mb-6 rounded-lg border border-border bg-muted/20 p-4"
        }
      >
        <summary className="cursor-pointer select-none text-sm font-semibold">
          {m.post_toc()}
        </summary>
        <div className="mt-3">{links}</div>
      </details>
    );
  }

  return (
    <nav
      aria-label={m.post_toc()}
      className="sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto rounded-xl border border-border bg-card/70 p-4"
    >
      <h2 className="mb-3 text-sm font-semibold">{m.post_toc()}</h2>
      {links}
    </nav>
  );
}

export function AgentGuide() {
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isFlare) return;
    contentRef.current?.querySelectorAll("table").forEach((table) => {
      table.tabIndex = 0;
    });
  }, []);
  const markdown = escapeRawHtml(
    getLocale() === "zh" ? chineseGuide : englishGuide,
  );

  return (
    <section
      className={
        isFlare
          ? "mx-auto w-full min-w-0 max-w-6xl pb-8 font-sans text-foreground"
          : "mx-auto w-full min-w-0 max-w-4xl rounded-2xl border border-border bg-card p-5 font-sans text-foreground shadow-sm sm:p-8"
      }
    >
      <header className="mb-5 flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {m.connections_guide_title()}
          </h1>
        </div>
        <nav className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <Link
            to={AGENT_CONNECTIONS_HREF}
            className="text-primary underline underline-offset-4 hover:text-primary/80"
          >
            {m.connections_title()}
          </Link>
          <Link
            to="/admin/settings"
            search={{ section: "agent-skill" }}
            className="text-primary underline underline-offset-4 hover:text-primary/80"
          >
            {m.automation_settings_skill_title()}
          </Link>
          <a
            href={AGENT_OPENAPI_HREF}
            target="_blank"
            rel="noreferrer"
            className="text-primary underline underline-offset-4 hover:text-primary/80"
          >
            OpenAPI JSON
          </a>
        </nav>
      </header>
      <GuideTableOfContents contentRef={contentRef} mobile />
      {isFlare ? (
        <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_15rem]">
          <article className="flare-surface min-w-0 overflow-hidden rounded-xl border border-border bg-card p-5 shadow-sm sm:p-8 lg:p-10">
            <div ref={contentRef} className="mx-auto min-w-0 max-w-[48rem]">
              <MarkdownContent
                markdown={markdown}
                className="flare-md text-base"
              />
            </div>
          </article>
          <aside className="hidden min-w-0 xl:block">
            <GuideTableOfContents contentRef={contentRef} />
          </aside>
        </div>
      ) : (
        // Other builds do not load flare-md; retain their existing prose/about-md contract.
        <article className="min-w-0">
          <div ref={contentRef}>
            <MarkdownContent
              markdown={markdown}
              className="prose max-w-none break-words text-base leading-7 dark:prose-invert [&_code]:font-mono [&_pre]:overflow-x-auto [&_table]:block [&_table]:overflow-x-auto"
            />
          </div>
        </article>
      )}
    </section>
  );
}
