import { useCallback, useEffect, useRef, useState } from "react";

/** Keeps an upload tied to the mounted editor that requested it. */
export function useCommentUploadGuard() {
  const pendingRef = useRef(false);
  const generationRef = useRef(0);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const generation = ++generationRef.current;
    return () => {
      if (generationRef.current === generation) generationRef.current++;
    };
  }, []);

  const run = useCallback(
    async (
      request: () => Promise<string[]>,
      accept: (urls: string[]) => void,
    ) => {
      if (pendingRef.current) return;
      const generation = generationRef.current;
      pendingRef.current = true;
      setPending(true);
      try {
        const urls = await request();
        if (generationRef.current === generation) accept(urls);
      } catch {
        // The upload dialog reports failures; retain the editor draft for retry.
      } finally {
        pendingRef.current = false;
        if (generationRef.current === generation) setPending(false);
      }
    },
    [],
  );

  return { pending, pendingRef, run };
}
