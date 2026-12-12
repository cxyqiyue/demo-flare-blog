import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { EngineFormModal } from "@/features/navigation/components/admin/navigation-modals";
import { useFaviconSource } from "@/features/navigation/components/favicon";
import {
  useAdminNavigation,
  useAdminNavigationData,
} from "@/features/navigation/hooks/use-navigation";
import type {
  CreateSearchEngineFormValues,
  NavigationPublicData,
} from "@/features/navigation/navigation.schema";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { FlareAdminState } from "@/features/theme/themes/flare/components/admin/page";
import { m } from "@/paraglide/messages";

type Engine = NavigationPublicData["engines"][number];

export function EngineManager({ ownerId }: { ownerId?: string }) {
  const { data, isPending, isError, isFetching, refetch } =
    useAdminNavigationData(ownerId);
  const { createEngine, updateEngine, deleteEngine, setDefaultEngine } =
    useAdminNavigation(ownerId);

  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<Engine | null>(null);
  const [deleting, setDeleting] = useState<Engine | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const engines = data?.engines ?? [];
  const queryError =
    isFlare && isError ? (
      <FlareAdminState
        error
        busy={isFetching}
        title={m.request_error_unknown_title()}
        action={
          <Button
            type="button"
            variant="outline"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            {m.error_retry()}
          </Button>
        }
      />
    ) : null;

  const handleSetDefault = async (id: number) => {
    setBusyId(id);
    try {
      await setDefaultEngine({ data: { id } });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (engine: Engine) => {
    setBusyId(engine.id);
    try {
      await updateEngine({ data: { id: engine.id, enabled: !engine.enabled } });
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmit = async (
    input: CreateSearchEngineFormValues,
    savedId = editing?.id,
  ): Promise<false | { id: number }> => {
    const result =
      savedId != null
        ? await updateEngine({ data: { id: savedId, ...input } })
        : await createEngine({ data: input });
    return result.data ? { id: result.data.id } : false;
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusyId(deleting.id);
    await deleteEngine({ data: { id: deleting.id } });
    setBusyId(null);
    setDeleting(null);
  };

  if (isFlare && isError && !data) return queryError;

  if (isFuwari) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex justify-end">
          <Button onClick={() => setShowAdd(true)} className="gap-2">
            <Plus size={14} strokeWidth={1.5} />
            {m.navigation_admin_add_engine()}
          </Button>
        </div>

        <div className="fuwari-card-base overflow-hidden divide-y divide-(--fuwari-input-border)">
          {isPending ? (
            <div className="py-16 flex justify-center">
              <Loader2 className="animate-spin fuwari-text-50" size={24} />
            </div>
          ) : engines.length === 0 ? (
            <div className="py-16 text-center text-sm fuwari-text-50">
              {m.navigation_admin_empty_engines()}
            </div>
          ) : (
            engines.map((engine) => (
              <EngineRow
                key={engine.id}
                engine={engine}
                busy={busyId === engine.id}
                onEdit={() => setEditing(engine)}
                onDelete={() => setDeleting(engine)}
                onSetDefault={() => handleSetDefault(engine.id)}
                onToggleEnabled={() => handleToggleEnabled(engine)}
              />
            ))
          )}
        </div>

        <EngineFormModal
          isOpen={showAdd || editing !== null}
          onClose={() => {
            setShowAdd(false);
            setEditing(null);
          }}
          onSubmit={handleSubmit}
          initialData={editing ?? undefined}
          hasExisting={engines.length > 0}
        />

        <ConfirmationModal
          isOpen={deleting !== null}
          onClose={() => setDeleting(null)}
          onConfirm={confirmDelete}
          title={m.navigation_admin_confirm_delete_title()}
          message={m.navigation_admin_confirm_delete_desc()}
          confirmLabel={m.navigation_admin_confirm_delete()}
          isDanger
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {queryError}
      <div className="flex justify-end">
        <Button
          onClick={() => setShowAdd(true)}
          className={
            isFlare
              ? "gap-2"
              : "rounded-none bg-foreground text-background hover:bg-foreground/90 font-mono text-xs uppercase tracking-widest gap-2"
          }
        >
          <Plus size={14} />
          {m.navigation_admin_add_engine()}
        </Button>
      </div>

      <div
        className={
          isFlare
            ? "overflow-hidden rounded-2xl border border-border bg-card divide-y divide-border/60"
            : "border border-border/30 divide-y divide-border/30"
        }
      >
        {isPending ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="animate-spin text-muted-foreground" size={24} />
          </div>
        ) : engines.length === 0 ? (
          <div className="py-16 text-center text-sm text-muted-foreground">
            {m.navigation_admin_empty_engines()}
          </div>
        ) : (
          engines.map((engine) => (
            <EngineRow
              key={engine.id}
              engine={engine}
              busy={busyId === engine.id}
              onEdit={() => setEditing(engine)}
              onDelete={() => setDeleting(engine)}
              onSetDefault={() => handleSetDefault(engine.id)}
              onToggleEnabled={() => handleToggleEnabled(engine)}
            />
          ))
        )}
      </div>

      <EngineFormModal
        isOpen={showAdd || editing !== null}
        onClose={() => {
          setShowAdd(false);
          setEditing(null);
        }}
        onSubmit={handleSubmit}
        initialData={editing ?? undefined}
        hasExisting={engines.length > 0}
      />

      <ConfirmationModal
        isOpen={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        title={m.navigation_admin_confirm_delete_title()}
        message={m.navigation_admin_confirm_delete_desc()}
        confirmLabel={m.navigation_admin_confirm_delete()}
        isDanger
      />
    </div>
  );
}

interface EngineRowProps {
  engine: Engine;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onSetDefault: () => void;
  onToggleEnabled: () => void;
}

function EngineRow({
  engine,
  busy,
  onEdit,
  onDelete,
  onSetDefault,
  onToggleEnabled,
}: EngineRowProps) {
  const favicon = useFaviconSource(engine.domain, engine.iconUrl);

  if (isFuwari) {
    return (
      <div className="flex items-center justify-between gap-4 px-4 py-3.5 group transition-colors">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="w-8 h-8 rounded-lg overflow-hidden border border-(--fuwari-input-border) bg-(--fuwari-btn-regular-bg) flex items-center justify-center shrink-0">
            {favicon.hasIcon ? (
              <img
                src={favicon.src}
                alt=""
                className="w-full h-full object-cover"
                onError={favicon.onError}
              />
            ) : (
              <span className="text-sm font-medium fuwari-text-50">
                {engine.name.slice(0, 1)}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium truncate fuwari-text-90">
                {engine.name}
              </span>
              {engine.isDefault && (
                <span className="shrink-0 rounded-full bg-(--fuwari-primary)/10 text-(--fuwari-primary) text-xs px-2 py-0.5 font-medium">
                  {m.navigation_admin_engine_default()}
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm truncate fuwari-text-50 font-mono">
              {engine.urlTemplate}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {busy ? (
            <Loader2 size={14} className="animate-spin fuwari-text-50" />
          ) : (
            <>
              {!engine.isDefault && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onSetDefault}
                  className="hidden md:inline-flex h-8"
                >
                  {m.navigation_admin_engine_set_default()}
                </Button>
              )}
              <Checkbox
                checked={engine.enabled}
                onCheckedChange={onToggleEnabled}
                title={m.navigation_field_enabled()}
              />
              <button
                onClick={onEdit}
                className="p-2 rounded-lg fuwari-text-75 hover:text-(--fuwari-primary) hover:bg-(--fuwari-btn-plain-bg-hover) transition-colors"
                title={m.navigation_admin_edit()}
              >
                <Pencil size={14} strokeWidth={1.5} />
              </button>
              <button
                onClick={onDelete}
                className="p-2 rounded-lg fuwari-text-75 hover:text-red-500 hover:bg-red-500/10 transition-colors"
                title={m.navigation_admin_delete()}
              >
                <Trash2 size={14} strokeWidth={1.5} />
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  if (isFlare)
    return (
      <div className="flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-words text-base font-semibold">
              {engine.name}
            </span>
            {engine.isDefault ? (
              <span className="rounded-full bg-primary/10 px-2 py-1 text-xs text-primary">
                {m.navigation_admin_engine_default()}
              </span>
            ) : null}
          </div>
          <p className="mt-1 break-all text-sm text-muted-foreground">
            {engine.urlTemplate}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {busy ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <>
              {!engine.isDefault ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onSetDefault}
                >
                  {m.navigation_admin_engine_set_default()}
                </Button>
              ) : null}
              <label className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm">
                <Checkbox
                  checked={engine.enabled}
                  onCheckedChange={onToggleEnabled}
                />
                <span>{m.navigation_field_enabled()}</span>
              </label>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onEdit}
                aria-label={m.navigation_admin_edit()}
              >
                <Pencil size={16} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onDelete}
                aria-label={m.navigation_admin_delete()}
                className="text-destructive hover:text-destructive"
              >
                <Trash2 size={16} />
              </Button>
            </>
          )}
        </div>
      </div>
    );

  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 group hover:bg-muted/40 transition-colors">
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div className="w-8 h-8 rounded-md overflow-hidden border border-border/40 flex items-center justify-center shrink-0">
          {favicon.hasIcon ? (
            <img
              src={favicon.src}
              alt=""
              className="w-full h-full object-cover"
              onError={favicon.onError}
            />
          ) : (
            <span className="text-[9px] font-medium text-muted-foreground">
              {engine.name.slice(0, 1)}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium truncate">{engine.name}</span>
            {engine.isDefault && (
              <span className="shrink-0 text-[10px] font-mono uppercase tracking-wider border border-foreground/30 text-foreground px-1.5 py-0.5">
                {m.navigation_admin_engine_default()}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground truncate font-mono">
            {engine.urlTemplate}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {busy ? (
          <Loader2 size={14} className="animate-spin text-muted-foreground" />
        ) : (
          <>
            {!engine.isDefault && (
              <button
                onClick={onSetDefault}
                className="hidden md:inline-flex text-[10px] font-mono uppercase tracking-wider text-muted-foreground hover:text-foreground px-2 py-1 transition-colors"
              >
                {m.navigation_admin_engine_set_default()}
              </button>
            )}
            <Checkbox
              checked={engine.enabled}
              onCheckedChange={onToggleEnabled}
              title={m.navigation_field_enabled()}
            />
            <button
              onClick={onEdit}
              className="p-2 text-muted-foreground hover:text-foreground transition-colors"
              title={m.navigation_admin_edit()}
            >
              <Pencil size={13} strokeWidth={1.5} />
            </button>
            <button
              onClick={onDelete}
              className="p-2 text-muted-foreground hover:text-red-500 transition-colors"
              title={m.navigation_admin_delete()}
            >
              <Trash2 size={13} strokeWidth={1.5} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
