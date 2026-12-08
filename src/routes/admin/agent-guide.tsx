import { createFileRoute } from "@tanstack/react-router";
import { MarkdownContent } from "@/features/about/components/markdown-content";
import { m } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import chineseGuide from "../../../docs/agent-skill.md?raw";
import englishGuide from "../../../docs/agent-api.md?raw";

export const Route = createFileRoute("/admin/agent-guide")({
  component: AgentGuide,
  loader: () => ({ title: m.connections_guide_title() }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }] }),
});

export function AgentGuide() {
  return (
    <section className="mx-auto w-full min-w-0 max-w-4xl rounded-2xl border border-border bg-card p-5 font-sans text-foreground shadow-sm sm:p-8">
      <nav className="mb-6 flex flex-wrap gap-4 text-sm">
        <a
          href="/admin/connections"
          className="text-primary underline underline-offset-4"
        >
          {m.connections_title()}
        </a>
        <a
          href="/api/v1/spec"
          className="text-primary underline underline-offset-4"
        >
          OpenAPI JSON
        </a>
      </nav>
      <MarkdownContent
        markdown={getLocale() === "zh" ? chineseGuide : englishGuide}
        className="prose max-w-none break-words text-base leading-7 dark:prose-invert [&_code]:font-mono [&_pre]:overflow-x-auto [&_table]:block [&_table]:overflow-x-auto"
      />
    </section>
  );
}
