import type { JSONContent } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { m } from "@/paraglide/messages";
import type { MomentManagementCallbacks } from "../moment-management";
import { MomentVideoUrlSchema, type MomentWithStats } from "../moments.schema";
import {
  buildMomentEditorContent,
  collectImageUrls,
} from "../utils/moment-images";

type Action = "edit" | "delete";
interface ManagementSession {
  identity: string;
  token: string;
}
interface MomentManagementOptions extends MomentManagementCallbacks {
  moment: MomentWithStats;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  currentUserId?: string | null;
}

/** Themes only present these sessions; public list rows are never write baselines. */
export function useMomentManagement({
  moment,
  isAdmin,
  isSuperAdmin,
  currentUserId,
  onUpdate,
  onDelete,
}: MomentManagementOptions) {
  const canManage =
    isAdmin &&
    (isSuperAdmin ||
      Boolean(currentUserId && moment.authorUserId === currentUserId));
  const identity = JSON.stringify([
    moment.id,
    moment.authorUserId,
    currentUserId,
    isSuperAdmin,
    canManage,
  ]);
  const identityRef = useRef(identity);
  const editSessionRef = useRef<ManagementSession | null>(null);
  const deleteSessionRef = useRef<ManagementSession | null>(null);
  const preparationRef = useRef<object | null>(null);
  const writeRef = useRef<object | null>(null);
  const activeRef = useRef(true);
  if (identityRef.current !== identity) {
    identityRef.current = identity;
    editSessionRef.current = null;
    deleteSessionRef.current = null;
    preparationRef.current = null;
    writeRef.current = null;
  }

  const [editing, setEditing] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [preparingAction, setPreparingAction] = useState<Action | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editContent, setEditContent] = useState<JSONContent | null>(null);
  const [videoUrl, setVideoUrl] = useState("");

  useEffect(() => {
    setEditing(false);
    setShowDeleteModal(false);
    setPreparingAction(null);
    setIsSubmitting(false);
    setDeleting(false);
    setEditContent(null);
    setVideoUrl("");
  }, [identity]);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      editSessionRef.current = null;
      deleteSessionRef.current = null;
      preparationRef.current = null;
      writeRef.current = null;
    };
  }, []);

  const prepareManagement = async (action: Action) => {
    if (
      !canManage ||
      identityRef.current !== identity ||
      preparationRef.current ||
      writeRef.current
    )
      return;
    const request = {};
    const requestedIdentity = identityRef.current;
    preparationRef.current = request;
    setPreparingAction(action);
    const isCurrent = () =>
      activeRef.current &&
      identityRef.current === requestedIdentity &&
      preparationRef.current === request;
    try {
      const { getMomentForEditFn } = await import("../api/moments.admin.api");
      if (!isCurrent()) return;
      const result = await getMomentForEditFn({ data: { id: moment.id } });
      if (!isCurrent()) return;
      if (
        result.error ||
        !result.data ||
        result.data.id !== moment.id ||
        !result.data.saveToken?.trim() ||
        (!isSuperAdmin && result.data.authorUserId !== currentUserId)
      ) {
        toast.error(m.error_retry_failed());
        return;
      }
      const session = {
        identity: requestedIdentity,
        token: result.data.saveToken,
      };
      if (action === "edit") {
        editSessionRef.current = session;
        setEditContent(
          buildMomentEditorContent(result.data.content, result.data.images),
        );
        setVideoUrl(result.data.videoUrl ?? "");
        setEditing(true);
      } else {
        deleteSessionRef.current = session;
        setShowDeleteModal(true);
      }
    } catch {
      if (isCurrent()) toast.error(m.error_retry_failed());
    } finally {
      if (isCurrent()) {
        preparationRef.current = null;
        setPreparingAction(null);
      }
    }
  };

  const closeEdit = () => {
    editSessionRef.current = null;
    setEditing(false);
  };
  const closeDelete = () => {
    if (deleting) return;
    deleteSessionRef.current = null;
    setShowDeleteModal(false);
  };

  const handleEditSubmit = async (content: JSONContent): Promise<boolean> => {
    const session = editSessionRef.current;
    if (
      !canManage ||
      identityRef.current !== identity ||
      !session ||
      session.identity !== identityRef.current ||
      writeRef.current ||
      preparationRef.current
    )
      return false;
    const parsed = MomentVideoUrlSchema.safeParse(videoUrl.trim() || null);
    if (!parsed.success) {
      toast.error(m.moments_video_invalid_url());
      return false;
    }
    const request = {};
    writeRef.current = request;
    setIsSubmitting(true);
    const isCurrent = () =>
      activeRef.current &&
      identityRef.current === session.identity &&
      editSessionRef.current === session;
    try {
      const receipt = await onUpdate(
        moment.id,
        content,
        collectImageUrls(content),
        parsed.data ?? null,
        session.token,
      );
      if (!isCurrent() || !receipt.saved) return false;
      if (!receipt.saveToken.trim()) {
        toast.error(m.error_retry_failed());
        return false;
      }
      // Acknowledge our own write, never GET a newer external baseline here.
      // The editor independently decides whether its submitted draft may clear.
      session.token = receipt.saveToken;
      return true;
    } catch {
      if (isCurrent()) toast.error(m.error_retry_failed());
      return false;
    } finally {
      if (activeRef.current && writeRef.current === request) {
        writeRef.current = null;
        setIsSubmitting(false);
      }
    }
  };

  const handleConfirmDelete = async () => {
    const session = deleteSessionRef.current;
    if (
      !canManage ||
      identityRef.current !== identity ||
      !session ||
      session.identity !== identityRef.current ||
      writeRef.current ||
      preparationRef.current
    )
      return;
    const request = {};
    writeRef.current = request;
    setDeleting(true);
    const isCurrent = () =>
      activeRef.current &&
      identityRef.current === session.identity &&
      deleteSessionRef.current === session;
    try {
      const receipt = await onDelete(moment.id, session.token);
      if (isCurrent() && receipt.deleted) {
        deleteSessionRef.current = null;
        setShowDeleteModal(false);
      }
    } catch {
      if (isCurrent()) toast.error(m.error_retry_failed());
    } finally {
      if (activeRef.current && writeRef.current === request) {
        writeRef.current = null;
        setDeleting(false);
      }
    }
  };

  return {
    canManage,
    editing: editing && editSessionRef.current !== null,
    showDeleteModal: showDeleteModal && deleteSessionRef.current !== null,
    preparingAction,
    isSubmitting,
    deleting,
    editContent,
    videoUrl,
    setVideoUrl,
    prepareManagement,
    closeEdit,
    closeDelete,
    handleEditSubmit,
    handleConfirmDelete,
  };
}
