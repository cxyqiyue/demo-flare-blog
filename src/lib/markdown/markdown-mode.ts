import type { JSONContent } from "@tiptap/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { jsonContentToMarkdown } from "@/features/import-export/utils/markdown-serializer";

export type MarkdownEditorMode = "rich" | "markdown";

export interface UseMarkdownModeResult {
  mode: MarkdownEditorMode;
  setMode: (mode: MarkdownEditorMode) => void;
  markdownText: string;
  setMarkdownText: (text: string) => void;
  converting: boolean;
  /** 从富文本切到 Markdown：把当前富文本转成 Markdown 源码 */
  switchToMarkdown: (currentContent: JSONContent | null) => void;
  /** 转换期间若源码被继续编辑，保留源码并返回 null。 */
  switchToRich: () => Promise<JSONContent | null>;
  /** 成功后仅清空已提交的源码，保留等待期间继续输入的内容。 */
  submitInMarkdown: (
    submit: (content: JSONContent) => Promise<boolean | undefined>,
  ) => Promise<boolean | undefined>;
}

export function useMarkdownMode(
  initialMode: MarkdownEditorMode = "rich",
): UseMarkdownModeResult {
  const [mode, setMode] = useState<MarkdownEditorMode>(initialMode);
  const [markdownText, updateMarkdownText] = useState("");
  const markdownTextRef = useRef("");
  const busyRef = useRef(false);
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => { activeRef.current = false; };
  }, []);
  const [converting, setConverting] = useState(false);

  const setMarkdownText = useCallback((text: string) => {
    markdownTextRef.current = text;
    updateMarkdownText(text);
  }, []);

  const switchToMarkdown = useCallback(
    (currentContent: JSONContent | null) => {
      if (busyRef.current) return;
      setMarkdownText(
        currentContent?.type === "doc" &&
          (currentContent.content?.length ?? 0) > 0
          ? jsonContentToMarkdown(currentContent).trimEnd()
          : "",
      );
      setMode("markdown");
    },
    [setMarkdownText],
  );

  const switchToRich = useCallback(async () => {
    if (busyRef.current) return null;
    const source = markdownTextRef.current;
    busyRef.current = true;
    setConverting(true);
    try {
      const { markdownToJsonContent } = await import(
        "@/features/import-export/utils/markdown-parser"
      );
      const json = await markdownToJsonContent(source);
      if (!activeRef.current || markdownTextRef.current !== source) return null;
      setMode("rich");
      return json;
    } finally {
      busyRef.current = false;
      setConverting(false);
    }
  }, []);

  const submitInMarkdown = useCallback(
    async (submit: (content: JSONContent) => Promise<boolean | undefined>) => {
      if (busyRef.current) return false;
      const source = markdownTextRef.current;
      busyRef.current = true;
      setConverting(true);
      try {
        const { markdownToJsonContent } = await import(
          "@/features/import-export/utils/markdown-parser"
        );
        const json = await markdownToJsonContent(source);
        if (!activeRef.current) return false;
        const ok = await submit(json);
        if (activeRef.current && ok !== false && markdownTextRef.current === source) {
          setMarkdownText("");
        }
        return ok;
      } finally {
        busyRef.current = false;
        setConverting(false);
      }
    },
    [setMarkdownText],
  );

  return {
    mode,
    setMode,
    markdownText,
    setMarkdownText,
    converting,
    switchToMarkdown,
    switchToRich,
    submitInMarkdown,
  };
}
