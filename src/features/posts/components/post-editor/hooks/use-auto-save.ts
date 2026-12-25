import { useCallback, useEffect, useRef, useState } from "react";
import {
  arePostEditorSnapshotsEqual,
  toPostEditorSnapshot,
} from "../post-editor-save-state";
import type { PostEditorData, SaveStatus } from "../types";

interface UseAutoSaveOptions {
  post: PostEditorData;
  onSave: (data: PostEditorData) => Promise<{ saveToken?: string } | undefined>;
  setPost?: React.Dispatch<React.SetStateAction<PostEditorData>>;
  debounceMs?: number;
}

interface UseAutoSaveReturn {
  saveStatus: SaveStatus;
  lastSaved: Date | null;
  error: string | null;
  setError: (error: string | null) => void;
  setSaveStatus: (status: SaveStatus) => void;
  isDirty: boolean;
  markSaved: (post: PostEditorData) => void;
  flushSave: () => Promise<PostEditorData>;
}

export function useAutoSave({
  post,
  onSave,
  setPost,
  debounceMs = 1500,
}: UseAutoSaveOptions): UseAutoSaveReturn {
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("SYNCED");
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isMounted = useRef(false);
  const latestPostRef = useRef(post);
  const onSaveRef = useRef(onSave);
  const setPostRef = useRef(setPost);
  const conflictRef = useRef(false);
  const saveEpoch = useRef(0);
  const lastSavedSnapshot = useRef(toPostEditorSnapshot(post));
  const pendingSave = useRef<Promise<void> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  latestPostRef.current = post;
  onSaveRef.current = onSave;
  setPostRef.current = setPost;

  const cancelTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const markSaved = useCallback(
    (savedPost: PostEditorData) => {
      cancelTimer();
      saveEpoch.current += 1;
      conflictRef.current = false;
      latestPostRef.current = savedPost;
      lastSavedSnapshot.current = toPostEditorSnapshot(savedPost);
      setError(null);
      setSaveStatus("SYNCED");
      setLastSaved(new Date());
    },
    [cancelTimer],
  );

  // Publishing shares the same queue as auto-save. Wait for any older request,
  // then save all edits that arrived while it was in flight before resolving.
  const flushSave = useCallback(async (): Promise<PostEditorData> => {
    cancelTimer();
    if (conflictRef.current) throw new Error("POST_SAVE_CONFLICT");
    try {
      while (
        pendingSave.current ||
        !arePostEditorSnapshotsEqual(
          lastSavedSnapshot.current,
          toPostEditorSnapshot(latestPostRef.current),
        )
      ) {
        if (isMounted.current) {
          setSaveStatus("SAVING");
          setError(null);
        }
        if (!pendingSave.current) {
          const savingPost = latestPostRef.current;
          const epoch = saveEpoch.current;
          pendingSave.current = Promise.resolve()
            .then(() => onSaveRef.current(savingPost))
            .then((result) => {
              if (
                epoch !== saveEpoch.current ||
                latestPostRef.current.saveToken !== savingPost.saveToken
              )
                return;
              if (result?.saveToken) {
                const saveToken = result.saveToken;
                latestPostRef.current = { ...latestPostRef.current, saveToken };
                setPostRef.current?.((current) =>
                  current.saveToken === savingPost.saveToken
                    ? { ...current, saveToken }
                    : current,
                );
              }
              lastSavedSnapshot.current = toPostEditorSnapshot(savingPost);
              if (isMounted.current) setLastSaved(new Date());
            })
            .catch((err: unknown) => {
              if (
                epoch !== saveEpoch.current ||
                latestPostRef.current.saveToken !== savingPost.saveToken
              )
                return;
              throw err;
            });
        }
        const request = pendingSave.current;
        try {
          await request;
        } finally {
          if (pendingSave.current === request) pendingSave.current = null;
        }
      }
      if (isMounted.current) setSaveStatus("SYNCED");
      return latestPostRef.current;
    } catch (err) {
      if (isMounted.current) {
        setSaveStatus("ERROR");
        const reason = err instanceof Error ? err.message : "AUTO_SAVE_FAILED";
        if (reason.includes("POST_SAVE_CONFLICT")) conflictRef.current = true;
        setError(
          conflictRef.current ? "POST_SAVE_CONFLICT" : "AUTO_SAVE_FAILED",
        );
      }
      throw err;
    }
  }, [cancelTimer]);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      cancelTimer();
    };
  }, [cancelTimer]);

  useEffect(() => {
    if (conflictRef.current) return;
    if (
      arePostEditorSnapshotsEqual(
        lastSavedSnapshot.current,
        toPostEditorSnapshot(post),
      )
    ) {
      if (!pendingSave.current) setSaveStatus("SYNCED");
      return;
    }
    setSaveStatus(pendingSave.current ? "SAVING" : "PENDING");
    cancelTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void flushSave().catch((err: unknown) => {
        console.error("Auto-save failed:", err);
      });
    }, debounceMs);
    return cancelTimer;
  }, [post, debounceMs, cancelTimer, flushSave]);

  return {
    saveStatus,
    lastSaved,
    error,
    setError,
    setSaveStatus,
    isDirty: !arePostEditorSnapshotsEqual(
      lastSavedSnapshot.current,
      toPostEditorSnapshot(post),
    ),
    markSaved,
    flushSave,
  };
}
