import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { forceCheckUpdateFn } from "@/features/version/api/version.api";
import { updateCheckQuery } from "@/features/version/queries";
import type {
  UpdateState,
  WorkflowStatus,
} from "@/features/version/version.schema";
import { isFlare } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";

function stateLabel(state: UpdateState) {
  const labels = {
    unconfigured: m.settings_maintenance_sync_unconfigured,
    source: m.settings_maintenance_sync_source,
    setup_required: m.settings_maintenance_sync_setup_required,
    disabled: m.settings_maintenance_sync_disabled,
    unverified: m.settings_maintenance_sync_unverified,
    syncing: m.settings_maintenance_sync_syncing,
    sync_failed: m.settings_maintenance_sync_sync_failed,
    deploying: m.settings_maintenance_sync_deploying,
    deploy_failed: m.settings_maintenance_sync_deploy_failed,
    pending_sync: m.settings_maintenance_sync_pending_sync,
    pending_deploy: m.settings_maintenance_sync_pending_deploy,
    current: m.settings_maintenance_sync_current,
    unknown: m.settings_maintenance_sync_unknown,
    unsupported: m.settings_maintenance_sync_unsupported,
    delayed: m.settings_maintenance_sync_delayed,
  };
  return labels[state]();
}

function RunEvidence({
  label,
  workflow,
}: {
  label: string;
  workflow: WorkflowStatus;
}) {
  const run = workflow.lastRun;
  return (
    <div className="text-sm text-muted-foreground">
      <a
        className="underline underline-offset-4"
        href={run?.url ?? workflow.url}
        target="_blank"
        rel="noreferrer"
      >
        {label}
      </a>{" "}
      {run
        ? `${run.status} / ${run.conclusion ?? "—"} · ${new Date(run.updatedAt).toLocaleString()}`
        : m.settings_maintenance_sync_no_run()}
    </div>
  );
}

export function VersionMaintenance() {
  const queryClient = useQueryClient();
  const query = useQuery(updateCheckQuery);
  const refresh = useMutation({
    mutationFn: forceCheckUpdateFn,
    onSuccess: (result) =>
      queryClient.setQueryData(updateCheckQuery.queryKey, result),
  });
  const result = query.data;
  const data = result && !result.error ? result.data : undefined;
  const failed =
    query.isError ||
    !!result?.error ||
    (refresh.isError && refresh.submittedAt >= query.dataUpdatedAt);
  const shortSha = (sha: string | null) => sha?.slice(0, 12) ?? "—";
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="rounded-sm bg-muted p-3">
            <Activity size={20} />
          </div>
          <div className="space-y-1">
            <h3
              className={
                isFlare
                  ? "text-lg font-semibold text-foreground"
                  : "text-lg font-serif font-medium text-foreground tracking-tight"
              }
            >
              {m.settings_maintenance_version_title()}
            </h3>
            <p className="text-sm text-muted-foreground">
              {m.settings_maintenance_version_desc({
                version: __APP_VERSION__,
              })}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => refresh.mutate({})}
          disabled={refresh.isPending || query.isPending}
        >
          <RefreshCw
            size={12}
            className={
              refresh.isPending || query.isFetching
                ? "mr-2 animate-spin"
                : "mr-2"
            }
          />
          {refresh.isPending || query.isPending
            ? m.settings_maintenance_version_checking()
            : m.settings_maintenance_version_check_btn()}
        </Button>
      </div>
      <p className="text-sm" role="status">
        {failed
          ? m.settings_maintenance_sync_unknown()
          : data
            ? stateLabel(data.state)
            : m.settings_maintenance_version_checking()}
      </p>
      {data && (
        <>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">
                {m.settings_maintenance_sync_repository()}
              </dt>
              <dd className="break-all font-mono">{data.repository ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {m.settings_maintenance_sync_deployed_sha()}
              </dt>
              <dd className="font-mono">{shortSha(data.deployedSha)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {m.settings_maintenance_sync_repository_sha()}
              </dt>
              <dd className="font-mono">{shortSha(data.repositorySha)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">
                {m.settings_maintenance_sync_upstream_sha()}
              </dt>
              <dd className="font-mono">{shortSha(data.upstreamSha)}</dd>
            </div>
          </dl>
          <div className="space-y-2">
            <RunEvidence
              label={m.settings_maintenance_sync_sync_run()}
              workflow={data.sync}
            />
            <RunEvidence
              label={m.settings_maintenance_sync_deploy_run()}
              workflow={data.deploy}
            />
            <p className="text-xs text-muted-foreground">
              {m.settings_maintenance_sync_checked_at({
                time: new Date(data.checkedAt).toLocaleString(),
              })}
            </p>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            {data.actionsUrl && (
              <a
                className="underline underline-offset-4"
                href={data.actionsUrl}
                target="_blank"
                rel="noreferrer"
              >
                {m.settings_maintenance_sync_actions()}
              </a>
            )}
            <a
              className="underline underline-offset-4"
              href={data.setupUrl}
              target="_blank"
              rel="noreferrer"
            >
              {m.settings_maintenance_sync_setup()}
            </a>
          </div>
        </>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {m.settings_maintenance_sync_limitations()}
      </p>
    </div>
  );
}
