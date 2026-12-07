import type { JSONContent } from "@tiptap/react";

/** A successful write acknowledges exactly the submitted editorial baseline. */
export type MomentUpdateReceipt =
  | { saved: true; saveToken: string }
  | { saved: false };

export type MomentDeleteReceipt = { deleted: true } | { deleted: false };

export interface MomentManagementCallbacks {
  onUpdate: (
    id: number,
    content: JSONContent,
    images: string[],
    videoUrl: string | null,
    saveToken: string,
  ) => Promise<MomentUpdateReceipt>;
  onDelete: (id: number, saveToken: string) => Promise<MomentDeleteReceipt>;
}
