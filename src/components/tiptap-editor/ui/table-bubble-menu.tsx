import type { Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import type { LucideIcon } from "lucide-react";
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Columns,
  Rows,
  Table as TableIcon,
  Trash2,
} from "lucide-react";
import type React from "react";
import { isFlare } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";

interface TableBubbleMenuProps {
  editor: Editor | null;
}

interface MenuButtonProps {
  onClick: () => void;
  icon: LucideIcon;
  label: string;
  isActive?: boolean;
  isDestructive?: boolean;
  disabled?: boolean;
}

const MenuButton: React.FC<MenuButtonProps> = ({
  onClick,
  icon: Icon,
  label,
  isActive,
  isDestructive,
  disabled,
}) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className={cn(
      isFlare
        ? "h-11 w-11 shrink-0 flex items-center justify-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-primary"
        : "h-7 w-7 shrink-0 flex items-center justify-center rounded-sm transition-all duration-200",
      disabled && "opacity-30 cursor-not-allowed",
      !disabled &&
        !isActive &&
        !isDestructive &&
        "text-muted-foreground/70 hover:text-foreground hover:bg-muted/50",
      isActive &&
        (isFlare
          ? "bg-primary/10 text-primary"
          : "bg-foreground text-background shadow-sm"),
      isDestructive &&
        (isFlare
          ? "text-destructive hover:bg-destructive/10"
          : "text-muted-foreground/70 hover:text-red-500 hover:bg-red-500/10"),
    )}
    title={label}
    aria-label={isFlare ? label : undefined}
    aria-pressed={isFlare ? isActive : undefined}
    type="button"
  >
    <Icon size={isFlare ? 18 : 14} strokeWidth={isActive ? 2.5 : 2} />
  </button>
);

const Separator = () => (
  <div className="h-3.5 w-px shrink-0 bg-border/40 mx-1" />
);

export const TableBubbleMenu: React.FC<TableBubbleMenuProps> = ({ editor }) => {
  if (!editor) return null;

  return (
    <BubbleMenu
      editor={editor}
      pluginKey="tableBubbleMenu"
      shouldShow={({ editor: currentEditor }: { editor: Editor }) =>
        currentEditor.isActive("table")
      }
      options={{
        placement: "top",
        offset: 8,
      }}
      className={cn(
        "flex max-w-[calc(100vw-1rem)] items-center gap-0.5 overflow-x-auto overscroll-x-contain border p-1 shadow-lg",
        isFlare
          ? "rounded-2xl border-border bg-card font-sans"
          : "rounded-md border-border/60 bg-background/95 backdrop-blur-md",
      )}
    >
      {/* Column Operations */}
      <div className="flex items-center gap-0.5">
        <MenuButton
          onClick={() => editor.chain().focus().addColumnBefore().run()}
          icon={ArrowLeftToLine}
          label={m.editor_table_add_col_before()}
        />
        <MenuButton
          onClick={() => editor.chain().focus().addColumnAfter().run()}
          icon={ArrowRightToLine}
          label={m.editor_table_add_col_after()}
        />
        <MenuButton
          onClick={() => editor.chain().focus().deleteColumn().run()}
          icon={Columns}
          label={m.editor_table_delete_col()}
          isDestructive
        />
      </div>

      <Separator />

      {/* Row Operations */}
      <div className="flex items-center gap-0.5">
        <MenuButton
          onClick={() => editor.chain().focus().addRowBefore().run()}
          icon={ArrowUpToLine}
          label={m.editor_table_add_row_before()}
        />
        <MenuButton
          onClick={() => editor.chain().focus().addRowAfter().run()}
          icon={ArrowDownToLine}
          label={m.editor_table_add_row_after()}
        />
        <MenuButton
          onClick={() => editor.chain().focus().deleteRow().run()}
          icon={Rows}
          label={m.editor_table_delete_row()}
          isDestructive
        />
      </div>

      <Separator />

      {/* Header Toggles */}
      <div className="flex items-center gap-0.5">
        <MenuButton
          onClick={() => editor.chain().focus().toggleHeaderColumn().run()}
          isActive={editor.isActive("tableHeader")}
          icon={TableIcon}
          label={m.editor_table_toggle_header_col()}
        />
        <MenuButton
          onClick={() => editor.chain().focus().toggleHeaderRow().run()}
          disabled={!editor.can().toggleHeaderRow()}
          icon={TableIcon}
          label={m.editor_table_toggle_header_row()}
        />
      </div>

      <Separator />

      {/* Delete Table */}
      <MenuButton
        onClick={() => editor.chain().focus().deleteTable().run()}
        icon={Trash2}
        label={m.editor_table_delete_table()}
        isDestructive
      />
    </BubbleMenu>
  );
};
