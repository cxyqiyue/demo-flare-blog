import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { reconcileLegacyS3Fn } from "@/features/media/api/legacy-s3.api";
import { getLocale } from "@/paraglide/runtime";

type Batch = Awaited<ReturnType<typeof reconcileLegacyS3Fn>>;

export function LegacyS3Panel() {
  const zh = getLocale() === "zh";
  const labels: Record<string, string> = {
    ready: zh ? "可关联" : "Ready to link",
    blocked: zh ? "记录受限" : "Blocked",
    "missing-config": zh
      ? "缺少有效的 S3 配置"
      : "Missing valid S3 configuration",
    unavailable: zh ? "无法读取对象" : "Object unavailable",
    mismatch: zh ? "大小或类型不匹配" : "Size or type mismatch",
  };
  const [after, setAfter] = useState(0);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [connectionConfirmed, setConnectionConfirmed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [phase, setPhase] = useState<
    "idle" | "checking" | "preview" | "writing" | "done" | "failed"
  >("idle");
  const lock = useRef(false);
  const pending = phase === "checking" || phase === "writing";
  const ready = batch?.rows.filter((row) => row.status === "ready").length ?? 0;
  const canLink =
    phase === "preview" && !batch?.stale && ready > 0 && !!batch?.confirmation;

  async function run(cursor: number, write = false) {
    if (
      !connectionConfirmed ||
      lock.current ||
      (write && (!canLink || !confirmed))
    )
      return;
    lock.current = true;
    const confirm = write ? batch?.confirmation : null;
    setAfter(cursor);
    setBatch(null);
    setConfirmed(false);
    setPhase(write ? "writing" : "checking");
    try {
      const result = await reconcileLegacyS3Fn({
        data: confirm ? { after: cursor, confirm } : { after: cursor },
      });
      if (result.stale) setConnectionConfirmed(false);
      setBatch(result);
      setPhase(write ? "done" : "preview");
    } catch {
      setPhase("failed");
    } finally {
      lock.current = false;
    }
  }

  return (
    <Card className="mt-6 space-y-4 p-4 text-sm sm:p-6">
      <CardTitle>{zh ? "关联旧 S3 图片" : "Link legacy S3 images"}</CardTitle>
      <p className="text-muted-foreground">
        {zh
          ? "每批最多 10 条。预览使用已保存的 S3 配置，不使用未保存的修改。关联只更新本批可关联的媒体记录，不移动文件。"
          : "Up to 10 images per batch. Preview uses saved S3 settings and ignores unsaved changes. Linking updates only eligible records in this batch and does not move files."}
      </p>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          disabled={pending}
          checked={connectionConfirmed}
          onChange={(event) => {
            setConnectionConfirmed(event.target.checked);
            setBatch(null);
            setConfirmed(false);
            setPhase("idle");
          }}
        />
        {zh
          ? "我确认已保存的 S3 账户、端点和存储桶自上传以来未变。"
          : "I confirm the original S3 account, endpoint and bucket are unchanged."}
      </label>
      {pending && (
        <p role="status">
          {phase === "writing"
            ? zh
              ? "正在关联…"
              : "Linking…"
            : zh
              ? "正在检查…"
              : "Checking…"}
        </p>
      )}
      {phase === "failed" && (
        <p role="alert" className="text-destructive">
          {zh
            ? "请求失败，无法确认结果。请重新检查本批。"
            : "Request failed. The result is unknown. Recheck this batch."}
        </p>
      )}
      {batch && (
        <>
          {batch.stale ? (
            <p role="alert" className="text-destructive">
              {zh
                ? `预览已失效，已更新 ${batch.updated} 条。请重新检查本批。`
                : `Preview expired. Updated ${batch.updated}. Recheck this batch.`}
            </p>
          ) : (
            <p role="status">
              {phase === "done"
                ? zh
                  ? `已更新 ${batch.updated} 条，跳过 ${batch.rows.length - batch.updated} 条。`
                  : `Updated ${batch.updated}. Skipped ${batch.rows.length - batch.updated}.`
                : zh
                  ? `本批 ${batch.rows.length} 条，可关联 ${ready} 条。`
                  : `${batch.rows.length} in this batch. ${ready} ready to link.`}
            </p>
          )}
          {batch.rows.length > 0 && (
            <ul className="divide-y divide-border">
              {batch.rows.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap justify-between gap-2 py-2"
                >
                  <span className="min-w-0 break-all">
                    #{row.id} {row.fileName}
                  </span>
                  <span className="text-muted-foreground">
                    {phase === "done" &&
                    !batch.stale &&
                    row.status === "ready" &&
                    batch.updated === ready
                      ? zh
                        ? "已关联"
                        : "Linked"
                      : (labels[row.status] ??
                        (zh ? "未知状态" : "Unknown status"))}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {canLink && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              {zh
                ? "我确认已保存的 S3 连接仍指向这些图片原来的存储账户、端点和存储桶。"
                : "I confirm that the saved S3 connection still points to the original account, endpoint and bucket for these images."}
            </label>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={pending || !connectionConfirmed}
          onClick={() => run(after)}
        >
          {phase === "idle"
            ? zh
              ? "预览旧图片"
              : "Preview images"
            : zh
              ? "重新检查本批"
              : "Recheck batch"}
        </Button>
        {canLink && (
          <Button
            type="button"
            disabled={!confirmed}
            onClick={() => run(after, true)}
          >
            {zh ? `关联本批 ${ready} 条` : `Link batch (${ready})`}
          </Button>
        )}
        {batch && !batch.stale && batch.next !== null && (
          <Button
            type="button"
            variant="outline"
            onClick={() => run(batch.next ?? 0)}
          >
            {zh ? "下一批" : "Next batch"}
          </Button>
        )}
        {connectionConfirmed && after > 0 && (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => run(0)}
          >
            {zh ? "从头检查" : "Start over"}
          </Button>
        )}
      </div>
    </Card>
  );
}
