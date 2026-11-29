import { ClientOnly } from "@tanstack/react-router";
import type React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { FlareDialog } from "@/components/ui/flare-dialog";
import { m } from "@/paraglide/messages";

export type ModalType = "LINK" | "IMAGE" | null;

interface InsertModalProps {
  type: ModalType;
  initialUrl?: string;
  onClose: () => void;
  onSubmit: (url: string, attrs?: { width?: number; height?: number }) => void;
}

const InsertModalInternal: React.FC<InsertModalProps> = ({
  type,
  initialUrl = "",
  onClose,
  onSubmit,
}) => {
  const [inputUrl, setInputUrl] = useState(initialUrl);
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (type) setInputUrl(initialUrl);
  }, [type, initialUrl]);

  const handleSubmit = () => {
    const trimmed = inputUrl.trim();
    if (type === "LINK") {
      // Allow empty submit to support removing an existing link.
      if (trimmed || initialUrl.trim()) onSubmit(trimmed);
    } else if (type === "IMAGE" && trimmed) {
      onSubmit(trimmed);
    }
  };

  return (
    <FlareDialog
      open={type !== null}
      onClose={onClose}
      title={type === "LINK"
        ? m.comments_editor_modal_link_title()
        : m.comments_editor_modal_image_title()}
      initialFocusRef={inputRef}
      className="rounded-none border-border/20 bg-background"
      classNames={{
        overlay: "bg-background/90 p-4 backdrop-blur-md md:p-6",
        header: "items-center border-border/10 px-4 py-6 sm:px-8 sm:py-6",
        title: "text-xs font-mono font-normal leading-normal tracking-widest uppercase",
        content: "p-4 sm:p-8",
      }}
    >
      <div className="space-y-8">
        <div className="space-y-3 group">
          <label
            htmlFor={inputId}
            className="text-[10px] font-mono text-muted-foreground uppercase tracking-widest group-focus-within:text-foreground transition-colors"
          >
            {type === "IMAGE"
              ? m.comments_editor_modal_image_label()
              : m.comments_editor_modal_link_label()}
          </label>
          <input
            ref={inputRef}
            id={inputId}
            type="url"
            value={inputUrl}
            onChange={(event) => setInputUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                handleSubmit();
              }
            }}
            placeholder="https://..."
            className="w-full bg-transparent border-0 border-b border-border/40 text-foreground font-mono text-sm py-2 focus:border-foreground focus:outline-none transition-all placeholder:text-muted-foreground/20 rounded-none shadow-none"
          />
        </div>

        <div className="flex items-center justify-end gap-6">
          <button
            type="button"
            onClick={onClose}
            className="text-[10px] font-mono font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
          >
            {m.comments_editor_modal_cancel()}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={type === "LINK"
              ? !inputUrl.trim() && !initialUrl.trim()
              : !inputUrl.trim()}
            className="text-[10px] font-mono font-bold uppercase tracking-widest text-foreground hover:opacity-70 transition-opacity disabled:opacity-30 disabled:cursor-not-allowed"
          >
            {type === "LINK" && !inputUrl.trim() && initialUrl.trim()
              ? m.comments_editor_modal_remove_link()
              : m.comments_editor_modal_confirm()}
          </button>
        </div>
      </div>
    </FlareDialog>
  );
};

const InsertModal: React.FC<InsertModalProps> = (props) => (
  <ClientOnly>
    <InsertModalInternal {...props} />
  </ClientOnly>
);

export default InsertModal;
