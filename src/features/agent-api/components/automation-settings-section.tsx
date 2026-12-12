import {
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { m } from "@/paraglide/messages";
import {
  AGENT_CONNECTIONS_HREF,
  AGENT_GUIDE_HREF,
  AGENT_OPENAPI_HREF,
} from "../links";
import { AutomationModeControl } from "./automation-mode-control";
import {
  connectionButton,
  connectionInput,
  connectionPanel,
  connectionPrimaryButton,
} from "./browser-client";

export const AGENT_SKILL_INSTALL =
  "npx skills add https://github.com/cxyqiyue/demo-flare-blog --skill demo-flare-blog --global";
const SKILL_SOURCE =
  "https://github.com/cxyqiyue/demo-flare-blog/tree/main/.agents/skills/demo-flare-blog";

function SkillInstallationCard() {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(AGENT_SKILL_INSTALL);
      setCopied(true);
      setError("");
    } catch {
      setError(m.automation_copy_error());
    }
  };
  return (
    <section className={connectionPanel}>
      <h3 className="flex items-center gap-2 font-semibold">
        <Download size={18} className="text-primary" />
        {m.automation_skill_install_title()}
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {m.automation_skill_install_description()}
      </p>
      <ol className="mt-5 space-y-5">
        <li className="space-y-3">
          <h4 className="text-sm font-medium">
            1. {m.automation_skill_step_install()}
          </h4>
          <div className="flex flex-col gap-3 sm:flex-row">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-xl bg-muted p-4 text-xs leading-relaxed sm:text-sm">
              {AGENT_SKILL_INSTALL}
            </code>
            <button
              type="button"
              className={`${connectionButton} shrink-0 self-start`}
              onClick={() => void copy()}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? m.connections_copied() : m.connections_copy()}
            </button>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {m.automation_skill_update_help()}
          </p>
        </li>
        <li className="space-y-2">
          <h4 className="text-sm font-medium">
            2. {m.automation_skill_step_enable()}
          </h4>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {m.automation_skill_step_enable_help()}
          </p>
        </li>
        <li className="space-y-3">
          <h4 className="text-sm font-medium">
            3. {m.automation_skill_step_pair()}
          </h4>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {m.automation_skill_step_pair_help()}
          </p>
          <a className={connectionPrimaryButton} href={AGENT_CONNECTIONS_HREF}>
            <Link2 size={16} />
            {m.automation_manage_connections()}
          </a>
        </li>
      </ol>
      <div className="mt-5 flex flex-wrap gap-3">
        <a className={connectionPrimaryButton} href={AGENT_GUIDE_HREF}>
          <BookOpen size={16} />
          {m.connections_docs()}
        </a>
        <a
          className={connectionButton}
          href={AGENT_OPENAPI_HREF}
          target="_blank"
          rel="noreferrer"
        >
          <ExternalLink size={16} />
          OpenAPI JSON
        </a>
      </div>
      <a
        href={SKILL_SOURCE}
        target="_blank"
        rel="noreferrer"
        className="mt-5 inline-flex items-center gap-2 text-sm text-primary underline-offset-4 hover:underline"
      >
        <BookOpen size={15} />
        {m.automation_skill_source()}
        <ExternalLink size={13} />
      </a>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function AutomationEndpoints() {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  return (
    <section className={connectionPanel}>
      <h3 className="font-semibold">{m.automation_endpoints_title()}</h3>
      <div className="mt-4 grid gap-5 sm:grid-cols-2">
        <label className="space-y-2 text-sm font-medium">
          HTTP API / Agent Skill
          <input
            className={`${connectionInput} font-mono`}
            readOnly
            value={`${origin}/api/v1`}
            onFocus={(event) => event.target.select()}
          />
          <span className="block text-xs font-normal leading-relaxed text-muted-foreground">
            {m.automation_http_help()}
          </span>
        </label>
        <label className="space-y-2 text-sm font-medium">
          MCP
          <input
            className={`${connectionInput} font-mono`}
            readOnly
            value={`${origin}/mcp`}
            onFocus={(event) => event.target.select()}
          />
          <span className="block text-xs font-normal leading-relaxed text-muted-foreground">
            {m.automation_mcp_help()}
          </span>
        </label>
      </div>
      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
        {m.automation_legacy_help()}
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        <a className={connectionPrimaryButton} href={AGENT_CONNECTIONS_HREF}>
          <Link2 size={16} />
          {m.automation_manage_connections()}
        </a>
        <a className={connectionPrimaryButton} href={AGENT_GUIDE_HREF}>
          <BookOpen size={16} />
          {m.connections_docs()}
        </a>
        <a
          className={connectionButton}
          href={AGENT_OPENAPI_HREF}
          target="_blank"
          rel="noreferrer"
        >
          <ExternalLink size={16} />
          OpenAPI JSON
        </a>
      </div>
    </section>
  );
}

export function AutomationSettingsSection({
  skill = false,
}: {
  skill?: boolean;
}) {
  return (
    <div className="space-y-5">
      <AutomationModeControl />
      {skill ? <SkillInstallationCard /> : <AutomationEndpoints />}
      <section className={connectionPanel}>
        <h3 className="flex items-center gap-2 font-semibold">
          <ShieldCheck size={18} className="text-primary" />
          {m.automation_protection_title()}
        </h3>
        <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li>{m.automation_protection_article()}</li>
          <li>{m.automation_protection_history()}</li>
          <li>{m.automation_protection_draft()}</li>
          <li>{m.automation_protection_unknown()}</li>
        </ul>
      </section>
    </div>
  );
}
