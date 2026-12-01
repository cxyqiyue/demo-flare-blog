import { useEffect, useRef, useState } from "react";

type BatchItemResult = { error?: unknown };

export type AdminBatchResult<Id> = {
  succeededIds: Id[];
  failedIds: Id[];
};

export async function runAdminBatch<Id>(
  ids: readonly Id[],
  action: (id: Id) => Promise<BatchItemResult>,
): Promise<AdminBatchResult<Id>> {
  const results = await Promise.allSettled(
    ids.map((id) => Promise.resolve().then(() => action(id))),
  );
  const succeededIds: Id[] = [];
  const failedIds: Id[] = [];
  ids.forEach((id, index) => {
    const result = results[index];
    if (result?.status === "fulfilled" && result.value.error == null) {
      succeededIds.push(id);
    } else {
      failedIds.push(id);
    }
  });
  return { succeededIds, failedIds };
}

/** Selection belongs to the visible page and filter, never another list scope. */
export function useAdminBatchSelection<Id extends number | string>(
  scopeKey: string,
  visibleIds: readonly Id[],
) {
  const [selection, setSelection] = useState({ scopeKey, ids: new Set<Id>() });
  const [isBatchPending, setIsBatchPending] = useState(false);
  const pendingRef = useRef(false);
  const scopeRef = useRef({ key: scopeKey });
  if (scopeRef.current.key !== scopeKey) scopeRef.current = { key: scopeKey };
  const visible = new Set(visibleIds);
  const visibleKey = JSON.stringify(visibleIds);
  useEffect(() => {
    const currentVisible = new Set<Id>(JSON.parse(visibleKey));
    setSelection((current) => {
      if (current.scopeKey !== scopeKey) {
        return { scopeKey, ids: new Set<Id>() };
      }
      const ids = new Set(
        [...current.ids].filter((id) => currentVisible.has(id)),
      );
      return ids.size === current.ids.size ? current : { scopeKey, ids };
    });
  }, [scopeKey, visibleKey]);
  const selectedIds = new Set(
    selection.scopeKey === scopeKey
      ? [...selection.ids].filter((id) => visible.has(id))
      : [],
  );
  const allSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  const setSelectedIds = (ids: Set<Id>) => {
    if (pendingRef.current) return;
    setSelection({
      scopeKey,
      ids: new Set([...ids].filter((id) => visible.has(id))),
    });
  };
  const handleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(visibleIds));
  };
  const handleSelectOne = (id: Id) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };
  const runSelectedBatch = (
    action: (id: Id) => Promise<BatchItemResult>,
  ): Promise<AdminBatchResult<Id>> | undefined => {
    if (pendingRef.current || selectedIds.size === 0) return;
    pendingRef.current = true;
    setIsBatchPending(true);
    const batchScope = scopeRef.current;
    return (async () => {
      try {
        const result = await runAdminBatch([...selectedIds], action);
        if (scopeRef.current === batchScope) {
          setSelection({ scopeKey, ids: new Set(result.failedIds) });
        }
        return result;
      } finally {
        pendingRef.current = false;
        setIsBatchPending(false);
      }
    })();
  };

  return {
    selectedIds,
    allSelected,
    setSelectedIds,
    handleSelectAll,
    handleSelectOne,
    isBatchPending,
    runSelectedBatch,
  };
}
