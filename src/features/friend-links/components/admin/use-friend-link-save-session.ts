import { useEffect, useRef, useState } from "react";

export type FriendLinkSaveReceipt = { id: number };

/** A save only acknowledges the draft and modal session that started it. */
export function useFriendLinkSaveSession<T>({
  initialId,
  getDraft,
  onSave,
  onClose,
}: {
  initialId?: number;
  getDraft: () => T;
  onSave: (draft: T, savedId?: number) => Promise<FriendLinkSaveReceipt | null>;
  onClose: () => void;
}) {
  const activeRef = useRef(true);
  const submittingRef = useRef(false);
  const persistedIdRef = useRef(initialId);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const save = async (draft: T) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSaving(true);
    const submitted = JSON.stringify(getDraft());
    try {
      const receipt = await onSave(draft, persistedIdRef.current);
      if (!activeRef.current || !receipt) return;
      // Later edits belong to this newly persisted row, not a second create.
      persistedIdRef.current = receipt.id;
      if (JSON.stringify(getDraft()) === submitted) onClose();
    } catch {
      // Mutation error handling owns the error toast; leave this draft open.
    } finally {
      submittingRef.current = false;
      if (activeRef.current) setIsSaving(false);
    }
  };

  return { save, isSaving };
}
