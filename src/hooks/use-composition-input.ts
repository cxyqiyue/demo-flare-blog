import { useCallback, useEffect, useRef, useState } from "react";

/** Keep IME text local while the route owns committed edits and cancellation. */
export function useCompositionInput(
  value: string,
  onChange: (value: string) => void,
  cancelPending?: () => void,
) {
  const [inputValue, setInputValue] = useState(value);
  const displayValue = useRef(value);
  const composing = useRef(false);
  const latestValue = useRef(value);
  latestValue.current = value;
  const compositionBase = useRef(value);
  const compositionTail = useRef<string | null>(null);

  useEffect(() => {
    // Browser history or another route-owned edit wins over an old composition.
    composing.current = false;
    displayValue.current = value;
    setInputValue(value);
  }, [value]);

  const clear = useCallback(() => {
    composing.current = false;
    displayValue.current = "";
    setInputValue("");
    onChange("");
  }, [onChange]);

  return {
    value: inputValue,
    isInputAhead: inputValue !== value,
    onChange: (
      text: string,
      nativeInput?: { isComposing?: boolean; inputType?: string },
    ) => {
      const nativeIsComposing =
        nativeInput?.isComposing === true ||
        nativeInput?.inputType === "insertCompositionText" ||
        nativeInput?.inputType === "insertFromComposition" ||
        nativeInput?.inputType === "deleteCompositionText";
      // Some browsers emit a final input after compositionend. Explicit
      // ordinary edits (including paste) must not be mistaken for that tail.
      const isCompositionTail =
        compositionTail.current === text &&
        (nativeIsComposing || !nativeInput?.inputType);
      compositionTail.current = null;
      // Discard remaining IME input after cancellation, but allow ordinary
      // typing to resume even if the browser never emits compositionend.
      if (isCompositionTail || (nativeIsComposing && !composing.current))
        return;
      if (text === "") {
        clear();
        return;
      }
      displayValue.current = text;
      setInputValue(text);
      if (!composing.current) onChange(text);
    },
    onCompositionStart: () => {
      // Typing immediately before composition may already have a URL timer.
      cancelPending?.();
      compositionTail.current = null;
      compositionBase.current = latestValue.current;
      composing.current = true;
    },
    onCompositionEnd: (text: string): string => {
      compositionTail.current = text;
      if (
        !composing.current ||
        compositionBase.current !== latestValue.current
      ) {
        composing.current = false;
        // A composition event can mutate the DOM without a React change event.
        // Return the accepted display even when state itself has not changed.
        return compositionBase.current !== latestValue.current
          ? latestValue.current
          : displayValue.current;
      }
      composing.current = false;
      displayValue.current = text;
      setInputValue(text);
      onChange(text);
      return text;
    },
    clear,
  };
}
