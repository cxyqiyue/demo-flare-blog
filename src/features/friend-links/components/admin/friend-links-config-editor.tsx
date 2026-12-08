import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  FriendLinksConfig,
  UpdateSystemConfigSectionInput,
} from "@/features/config/config.schema";
import { FRIEND_LINK_APPLY_RULES_MAX } from "@/features/config/config.schema";
import { CONFIG_KEYS } from "@/features/config/queries";
import { useSystemSetting } from "@/features/config/hooks/use-system-setting";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { FRIEND_LINKS_KEYS } from "../../queries";

const EMPTY_SITE_INFO = {
  name: "",
  url: "",
  description: "",
  avatar: "",
  email: "",
};

function newRuleId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function FriendLinksConfigEditor() {
  const queryClient = useQueryClient();
  const { settings, isLoading, saveSettingsSection } = useSystemSetting();

  const [siteInfo, setSiteInfo] = useState({ ...EMPTY_SITE_INFO });
  const [applyRules, setApplyRules] = useState<
    Array<{ id: string; content: string }>
  >([]);
  const [saving, setSaving] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const savingRef = useRef(false);

  const config: FriendLinksConfig | undefined = settings?.friendLinks;

  const applyRulesRemaining = FRIEND_LINK_APPLY_RULES_MAX - applyRules.length;

  // Hydrate the local form once from the fetched config.
  useEffect(() => {
    if (isLoading || isLoaded || !config) return;
    setSiteInfo({ ...EMPTY_SITE_INFO, ...config.siteInfo });
    setApplyRules(
      (config.applyRules ?? []).map((rule) => ({
        id: rule.id,
        content: rule.content ?? "",
      })),
    );
    setIsLoaded(true);
  }, [isLoading, isLoaded, config]);

  const handleSiteInfoChange = (
    field: keyof typeof EMPTY_SITE_INFO,
    value: string,
  ) => {
    setSiteInfo((prev) => ({ ...prev, [field]: value }));
  };

  const handleRuleChange = (id: string, content: string) => {
    setApplyRules((prev) =>
      prev.map((rule) => (rule.id === id ? { ...rule, content } : rule)),
    );
  };

  const addRule = () => {
    setApplyRules((prev) => [...prev, { id: newRuleId(), content: "" }]);
  };

  const removeRule = (id: string) => {
    setApplyRules((prev) => prev.filter((rule) => rule.id !== id));
  };

  const handleSave = async () => {
    if (isLoading || !isLoaded || !config || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const toastId = toast.loading("Saving friend link info...");
    try {
      await saveSettingsSection({
        data: {
          section: "friendLinks",
          data: {
            siteInfo: {
              name: siteInfo.name.trim() || undefined,
              url: siteInfo.url.trim() || undefined,
              description: siteInfo.description.trim() || undefined,
              avatar: siteInfo.avatar.trim() || undefined,
              email: siteInfo.email.trim() || undefined,
            },
            applyRules: applyRules
              .filter((rule) => rule.content.trim() !== "")
              .map((rule) => ({ id: rule.id, content: rule.content.trim() })),
          },
        } as UpdateSystemConfigSectionInput,
      });
      toast.success("Saved", { id: toastId });
      void queryClient.invalidateQueries({
        queryKey: FRIEND_LINKS_KEYS.config,
      });
    } catch {
      toast.error("Save failed", { id: toastId });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div
        role="status"
        aria-busy="true"
        className={isFlare ? "flare-admin-panel flare-admin-state font-sans text-sm leading-6" : "py-24 flex items-center justify-center"}
      >
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" aria-hidden="true" />
        {isFlare && <span>正在加载友链配置…</span>}
      </div>
    );
  }

  if (!config) {
    return <div role="alert" className={isFlare ? "flare-admin-panel flare-admin-state font-sans text-sm leading-6" : "space-y-3 py-12 text-center"}>
      <p>{isFlare ? "无法加载友链配置，请重试。" : "Unable to load friend link configuration."}</p>
      <Button type="button" onClick={() => void queryClient.refetchQueries({ queryKey: CONFIG_KEYS.system })}>{isFlare ? "重试" : "Retry"}</Button>
    </div>;
  }

  if (isFuwari) {
    return (
      <div className="grid gap-6 lg:grid-cols-2 fuwari-onload-animation">
        {/* 本站信息 */}
        <section className="fuwari-card-base p-5 sm:p-6 space-y-6">
          <div className="space-y-1.5">
            <h2 className="text-xl font-bold fuwari-text-90">[ 本站信息 ]</h2>
            <p className="text-sm fuwari-text-50">
              Your blog's meta info shown to applicants.
            </p>
          </div>

          <div className="space-y-5">
            <FuwariSiteInfoField
              label="名称 / Name"
              value={siteInfo.name}
              onChange={(v) => handleSiteInfoChange("name", v)}
              placeholder="站点或博主名称"
            />
            <FuwariSiteInfoField
              label="地址 / URL"
              value={siteInfo.url}
              onChange={(v) => handleSiteInfoChange("url", v)}
              placeholder="https://example.com"
            />
            <FuwariSiteInfoField
              label="描述 / Description"
              value={siteInfo.description}
              onChange={(v) => handleSiteInfoChange("description", v)}
              placeholder="一句话介绍你的站点"
            />
            <FuwariSiteInfoField
              label="头像 / Avatar"
              value={siteInfo.avatar}
              onChange={(v) => handleSiteInfoChange("avatar", v)}
              placeholder="头像图片链接"
            />
            <FuwariSiteInfoField
              label="邮箱 / Email"
              value={siteInfo.email}
              onChange={(v) => handleSiteInfoChange("email", v)}
              placeholder="联系邮箱"
            />
          </div>
        </section>

        {/* 申请须知 */}
        <section className="fuwari-card-base p-5 sm:p-6 space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold fuwari-text-90">[ 申请须知 ]</h2>
              <p className="text-sm fuwari-text-50">
                Markdown supported. Up to {FRIEND_LINK_APPLY_RULES_MAX} rows.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addRule}
              disabled={applyRulesRemaining <= 0}
              className="fuwari-btn-regular rounded-xl h-9 px-3.5 text-sm font-medium fuwari-text-75 hover:text-(--fuwari-primary) active:scale-95 transition-all gap-2"
            >
              <Plus size={14} strokeWidth={1.5} />
              <span>Add Row ({applyRulesRemaining} left)</span>
            </Button>
          </div>

          <div className="space-y-3">
            {applyRules.length === 0 ? (
              <p className="text-sm fuwari-text-50">
                No rules yet. Add up to {FRIEND_LINK_APPLY_RULES_MAX} rows.
              </p>
            ) : (
              applyRules.map((rule, index) => (
                <div key={rule.id} className="group flex items-start gap-2.5">
                  <span className="mt-3 w-6 shrink-0 text-right text-xs fuwari-text-30 font-mono">
                    {index + 1}.
                  </span>
                  <textarea
                    value={rule.content}
                    onChange={(e) => handleRuleChange(rule.id, e.target.value)}
                    rows={2}
                    maxLength={1000}
                    placeholder="Markdown 内容，如：需先添加本站链接后再申请"
                    className="flex-1 resize-none bg-(--fuwari-input-bg) border border-(--fuwari-input-border) rounded-xl px-3 py-2 text-sm fuwari-text-75 placeholder:fuwari-text-30 focus:outline-none focus:ring-2 focus:ring-(--fuwari-primary)/30 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => removeRule(rule.id)}
                    className="mt-2 fuwari-btn-regular rounded-lg h-9 w-9 active:scale-90 hover:text-red-500 transition-colors flex items-center justify-center"
                    aria-label="Remove rule"
                  >
                    <Trash2 size={14} strokeWidth={1.5} />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Save */}
        <div className="lg:col-span-2 flex justify-end pt-2">
          <Button
            onClick={handleSave}
            disabled={isLoading || !isLoaded || saving}
            className="h-10 px-6 rounded-xl text-sm font-bold active:scale-95 transition-all gap-2"
          >
            {saving ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Save size={14} strokeWidth={1.5} />
            )}
            <span>Save</span>
          </Button>
        </div>
      </div>
    );
  }

  if (isFlare) {
    return (
      <div className="grid min-w-0 gap-4 font-sans lg:grid-cols-2">
        <section className="flare-admin-panel space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold leading-7 text-foreground">本站信息</h2>
            <p className="text-sm leading-6 text-muted-foreground">这些信息会展示给友链申请者。</p>
          </div>
          <div className="space-y-4">
            <SiteInfoField label="名称" value={siteInfo.name} onChange={(v) => handleSiteInfoChange("name", v)} placeholder="站点或博主名称" />
            <SiteInfoField label="地址" value={siteInfo.url} onChange={(v) => handleSiteInfoChange("url", v)} placeholder="https://example.com" />
            <SiteInfoField label="描述" value={siteInfo.description} onChange={(v) => handleSiteInfoChange("description", v)} placeholder="一句话介绍你的站点" />
            <SiteInfoField label="头像" value={siteInfo.avatar} onChange={(v) => handleSiteInfoChange("avatar", v)} placeholder="头像图片链接" />
            <SiteInfoField label="邮箱" value={siteInfo.email} onChange={(v) => handleSiteInfoChange("email", v)} placeholder="联系邮箱" />
          </div>
        </section>

        <section className="flare-admin-panel min-w-0 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold leading-7 text-foreground">申请须知</h2>
              <p className="text-sm leading-6 text-muted-foreground">支持 Markdown，最多 {FRIEND_LINK_APPLY_RULES_MAX} 条。</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={addRule} disabled={applyRulesRemaining <= 0}>
              <Plus size={16} aria-hidden="true" />
              添加规则（剩余 {applyRulesRemaining} 条）
            </Button>
          </div>
          {applyRules.length === 0 ? (
            <div className="flare-admin-state rounded-xl border border-dashed border-(--flare-border) text-sm leading-6">
              <p>还没有申请规则。</p>
              <p>添加规则后，申请者会在此查看要求。</p>
            </div>
          ) : (
            <div className="space-y-3">
              {applyRules.map((rule, index) => (
                <div key={rule.id} className="flex min-w-0 items-start gap-3">
                  <span className="mt-3 min-w-7 shrink-0 text-right text-sm leading-6 tabular-nums text-muted-foreground" aria-hidden="true">{index + 1}.</span>
                  <textarea
                    aria-label={`申请规则 ${index + 1}`}
                    value={rule.content}
                    onChange={(e) => handleRuleChange(rule.id, e.target.value)}
                    rows={3}
                    maxLength={1000}
                    placeholder="Markdown 内容，如：需先添加本站链接后再申请"
                    className="min-h-24 min-w-0 flex-1 resize-y rounded-xl border border-(--flare-border-strong) bg-(--flare-surface-elevated) px-3 py-2.5 text-base leading-6 text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:text-sm"
                  />
                  <Button type="button" variant="ghost" size="icon" className="mt-1" onClick={() => removeRule(rule.id)} aria-label={`删除申请规则 ${index + 1}`}>
                    <Trash2 size={16} aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="flex justify-end border-t border-(--flare-border) pt-4 lg:col-span-2">
          <Button onClick={handleSave} disabled={isLoading || !isLoaded || saving}>
            {saving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
            {saving ? "正在保存…" : "保存更改"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-10 lg:grid-cols-2">
      {/* 本站信息 */}
      <section className="space-y-6 border border-border/30 p-6">
        <div>
          <h2 className="font-serif text-lg font-medium tracking-tight">
            [ 本站信息 ]
          </h2>
          <p className="mt-1 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
            Your blog's meta info shown to applicants.
          </p>
        </div>

        <div className="space-y-4">
          <SiteInfoField
            label="名称 / Name"
            value={siteInfo.name}
            onChange={(v) => handleSiteInfoChange("name", v)}
            placeholder="站点或博主名称"
          />
          <SiteInfoField
            label="地址 / URL"
            value={siteInfo.url}
            onChange={(v) => handleSiteInfoChange("url", v)}
            placeholder="https://example.com"
          />
          <SiteInfoField
            label="描述 / Description"
            value={siteInfo.description}
            onChange={(v) => handleSiteInfoChange("description", v)}
            placeholder="一句话介绍你的站点"
          />
          <SiteInfoField
            label="头像 / Avatar"
            value={siteInfo.avatar}
            onChange={(v) => handleSiteInfoChange("avatar", v)}
            placeholder="头像图片链接"
          />
          <SiteInfoField
            label="邮箱 / Email"
            value={siteInfo.email}
            onChange={(v) => handleSiteInfoChange("email", v)}
            placeholder="联系邮箱"
          />
        </div>
      </section>

      {/* 申请须知 */}
      <section className="space-y-6 border border-border/30 p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-serif text-lg font-medium tracking-tight">
              [ 申请须知 ]
            </h2>
            <p className="mt-1 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
              Markdown supported. Up to {FRIEND_LINK_APPLY_RULES_MAX} rows.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addRule}
            disabled={applyRulesRemaining <= 0}
            className="rounded-none font-mono text-[10px] uppercase tracking-widest gap-2"
          >
            <Plus size={12} />
            <span>Add Row ({applyRulesRemaining} left)</span>
          </Button>
        </div>

        <div className="space-y-3">
          {applyRules.length === 0 ? (
            <p className="text-xs text-muted-foreground/60 font-serif italic">
              No rules yet. Add up to {FRIEND_LINK_APPLY_RULES_MAX} rows.
            </p>
          ) : (
            applyRules.map((rule, index) => (
              <div key={rule.id} className="group flex items-start gap-2">
                <span className="mt-2 w-6 shrink-0 text-right font-mono text-xs text-muted-foreground">
                  {index + 1}.
                </span>
                <textarea
                  value={rule.content}
                  onChange={(e) => handleRuleChange(rule.id, e.target.value)}
                  rows={2}
                  maxLength={1000}
                  placeholder="Markdown 内容，如：需先添加本站链接后再申请"
                  className="flex-1 resize-none bg-transparent border border-border/50 px-3 py-2 text-sm font-sans focus:border-foreground focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => removeRule(rule.id)}
                  className="mt-2 p-1 text-muted-foreground/50 hover:text-red-500 transition-colors"
                  aria-label="Remove rule"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Save */}
      <div className="lg:col-span-2 flex justify-end pt-4 border-t border-border/30">
        <Button
          onClick={handleSave}
          disabled={isLoading || !isLoaded || saving}
          className="rounded-none bg-foreground text-background hover:bg-foreground/90 font-mono text-[10px] uppercase tracking-widest gap-2 h-9 px-6"
        >
          {saving ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <Save size={12} />
          )}
          <span>Save</span>
        </Button>
      </div>
    </div>
  );
}

function FuwariSiteInfoField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="space-y-2">
      <label className="block text-sm font-bold fuwari-text-75">{label}</label>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

function SiteInfoField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  if (isFlare) {
    return (
      <label className="block space-y-2 text-sm font-medium leading-6 text-foreground">
        <span>{label}</span>
        <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      </label>
    );
  }

  return (
    <div className="space-y-1.5">
      <label className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
        {label}
      </label>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="bg-transparent border-0 border-b border-border/50 text-sm px-0 rounded-none focus-visible:ring-0 focus-visible:border-foreground transition-all shadow-none h-auto py-1.5"
      />
    </div>
  );
}
