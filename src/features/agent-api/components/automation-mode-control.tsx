import { RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { m } from "@/paraglide/messages";
import type { AutomationMode, AutomationPolicy } from "../automation";
import {
  connectionButton,
  connectionPanel,
  connectionPrimaryButton,
  connectionRequest,
} from "./browser-client";

export function automationModeLabel(mode: AutomationMode) {
  return {
    off: m.automation_mode_off,
    api: m.automation_mode_api,
    mcp: m.automation_mode_mcp,
    skill: m.automation_mode_skill,
  }[mode]();
}

export function AutomationModeControl({
  onPolicyChange,
}: {
  onPolicyChange?: (policy: AutomationPolicy) => void;
}) {
  const groupId = useId();
  const [policy, setPolicy] = useState<AutomationPolicy | null>(null);
  const [selected, setSelected] = useState<AutomationMode>("off");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unknown, setUnknown] = useState(false);
  const refresh = useCallback(async () => {
    const current = await connectionRequest<AutomationPolicy>(
      "/connections/policy",
    );
    setPolicy(current);
    setSelected(current.mode);
    onPolicyChange?.(current);
  }, [onPolicyChange]);

  useEffect(() => {
    void refresh().catch(() => setError(m.automation_policy_load_error()));
  }, [refresh]);

  const review = async () => {
    setBusy(true);
    setError("");
    try {
      await refresh();
      setUnknown(false);
    } catch {
      setError(m.automation_policy_load_error());
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    if (!policy || busy || unknown || selected === policy.mode) return;
    if (
      !window.confirm(
        m.automation_mode_confirm({ mode: automationModeLabel(selected) }),
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const current = await connectionRequest<AutomationPolicy>(
        "/connections/policy",
        "PUT",
        {
          mode: selected,
          expectedGeneration: policy.generation,
        },
      );
      setPolicy(current);
      setSelected(current.mode);
      onPolicyChange?.(current);
    } catch {
      // A timeout can follow a successful CAS. Read the persisted policy before another PUT.
      setUnknown(true);
      setError(m.automation_mode_unknown());
    } finally {
      setBusy(false);
    }
  };
  const choices: { value: AutomationMode; description: string }[] = [
    { value: "off", description: m.automation_mode_off_desc() },
    { value: "api", description: m.automation_mode_api_desc() },
    { value: "mcp", description: m.automation_mode_mcp_desc() },
    { value: "skill", description: m.automation_mode_skill_desc() },
  ];
  return (
    <section className={connectionPanel} aria-busy={busy}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-semibold">
            <ShieldCheck size={18} className="text-primary" />
            {m.automation_mode_title()}
          </h3>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {m.automation_mode_description()}
          </p>
        </div>
        <button
          type="button"
          className={connectionButton}
          disabled={busy}
          onClick={() => void review()}
        >
          <RefreshCw size={15} />
          {m.connections_refresh()}
        </button>
      </div>
      <fieldset
        className="mt-5 grid gap-3 sm:grid-cols-2"
        disabled={!policy || busy || unknown}
      >
        <legend className="sr-only">{m.automation_mode_title()}</legend>
        {choices.map(({ value, description }) => (
          <label
            key={value}
            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 ${selected === value ? "border-primary bg-primary/5" : "border-border/60"}`}
          >
            <input
              type="radio"
              name={groupId}
              value={value}
              checked={selected === value}
              onChange={() => setSelected(value)}
              className="mt-1 h-4 w-4 accent-primary"
            />
            <span>
              <strong className="block text-sm">
                {automationModeLabel(value)}
              </strong>
              <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                {description}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
        {m.automation_mode_warning()}
      </p>
      {policy ? (
        <p className="mt-2 text-sm" role="status">
          {m.automation_current_mode({
            mode: automationModeLabel(policy.mode),
            generation: policy.generation,
          })}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        className={`${connectionPrimaryButton} mt-4`}
        disabled={!policy || busy || unknown || selected === policy.mode}
        onClick={() => void apply()}
      >
        {m.automation_apply_mode()}
      </button>
    </section>
  );
}
