import { m } from "@/paraglide/messages";

export function ImageLoadFailure({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex min-h-32 flex-col items-center justify-center gap-3 rounded-md bg-muted/30 p-6 text-center text-sm text-muted-foreground">
      <p role="status">{m.flare_image_load_failed()}</p>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-11 rounded-md border border-border px-4 text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {m.error_retry()}
      </button>
    </div>
  );
}
