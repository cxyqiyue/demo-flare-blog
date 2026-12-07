import type { NavigationQueryState } from "@/features/theme/contract/pages/navigation";
import { m } from "@/paraglide/messages";

/** Small shared status boundary; each theme keeps its existing content layout. */
export function NavigationQueryStatus({
  state,
  label,
}: {
  state: NavigationQueryState;
  label: string;
}) {
  if (state.isError) {
    return (
      <div
        role="alert"
        aria-label={label}
        className="flex items-center justify-between gap-4 py-4 text-sm text-muted-foreground"
      >
        <span>{m.request_error_unknown_title()}</span>
        <button
          type="button"
          onClick={state.onRetry}
          className="shrink-0 underline underline-offset-4"
        >
          {m.error_retry()}
        </button>
      </div>
    );
  }
  if (state.isPending) {
    return (
      <p
        role="status"
        aria-label={label}
        className="py-4 text-sm text-muted-foreground"
      >
        {m.posts_loading()}
      </p>
    );
  }
  return null;
}
