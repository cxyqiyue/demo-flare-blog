import { useCallback, useEffect, useRef, useState } from "react";

/** External URL changes cancel pending typing; only local edits may navigate. */
export function useUrlSearchInput(
  value: string | undefined,
  commit: (value: string) => void,
  delay = 500,
) {
  const urlValue = value ?? "";
  const [draft, setDraft] = useState({ base: urlValue, text: urlValue });
  const latestUrl = useRef(urlValue);
  latestUrl.current = urlValue;
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timerRef.current != null) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  useEffect(() => {
    cancel();
    setDraft({ base: urlValue, text: urlValue });
    return cancel;
  }, [urlValue, cancel]);
  const onChange = useCallback(
    (text: string) => {
      cancel();
      const base = latestUrl.current;
      setDraft({ base, text });
      if (text === base) return;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (latestUrl.current === base) commitRef.current(text);
      }, delay);
    },
    [cancel, delay],
  );
  return [
    draft.base === urlValue ? draft.text : urlValue,
    onChange,
    cancel,
  ] as const;
}
