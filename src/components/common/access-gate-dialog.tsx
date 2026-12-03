import { ClientOnly } from "@tanstack/react-router";
import type React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  AccessGateError,
  AccessGateMode,
} from "@/components/common/access-gate.types";
import { DefaultGateContent } from "@/components/common/gate-dialog/gate-default";
import { FlareGateDialog } from "@/components/common/gate-dialog/gate-flare";
import { FuwariGateContent } from "@/components/common/gate-dialog/gate-fuwari";
import { gateTitle } from "@/components/common/gate-dialog/gate-messages";
import { useDialogLifecycle } from "@/hooks/use-dialog-lifecycle";

export type {
  AccessGateError,
  AccessGateMode,
} from "@/components/common/access-gate.types";

interface AccessGateDialogProps {
  open: boolean;
  mode: AccessGateMode;
  title?: string;
  channel?: string | null;
  hint?: string | null;
  error?: AccessGateError | null;
  retryAfterSeconds?: number;
  isSubmitting?: boolean;
  isSuccess?: boolean;
  loginUrl?: string;
  onSubmitPassword?: (password: string) => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
}

function AccessGateDialogInternal({
  open,
  mode,
  title,
  channel,
  hint,
  error,
  retryAfterSeconds = 0,
  isSubmitting = false,
  isSuccess = false,
  loginUrl = "/login",
  onSubmitPassword,
  onOpenChange,
}: AccessGateDialogProps) {
  const [password, setPassword] = useState("");
  const passwordId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const busy = isSubmitting || isSuccess;
  const onClose = () => {
    if (!busy) onOpenChange(false);
  };
  useDialogLifecycle(open && __THEME_NAME__ !== "flare", panelRef, onClose);

  useEffect(() => {
    if (open) setPassword("");
  }, [open, mode]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!password.trim() || busy || retryAfterSeconds > 0) return;
    void onSubmitPassword?.(password);
  };

  const handleChannelOpen = () => {
    if (!channel) return;
    const url = channel.trim();
    const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    window.open(target, "_blank", "noopener,noreferrer");
  };

  const contentProps = {
    mode,
    title,
    channel,
    hint,
    error,
    retryAfterSeconds,
    passwordId,
    isSubmitting,
    isSuccess,
    loginUrl,
    password,
    setPassword,
    onSubmit: handleSubmit,
    onClose,
    onChannelOpen: handleChannelOpen,
  };

  let dialogContent: React.ReactNode;
  switch (__THEME_NAME__) {
    case "fuwari":
      dialogContent = <FuwariGateContent {...contentProps} />;
      break;
    case "flare":
      return <FlareGateDialog {...contentProps} open={open} />;
    case "default":
      dialogContent = <DefaultGateContent {...contentProps} />;
      break;
    default:
      __THEME_NAME__ satisfies never;
      dialogContent = <DefaultGateContent {...contentProps} />;
  }

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 md:p-6">
      <div
        className="absolute inset-0 bg-background/90 backdrop-blur-md"
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-busy={busy}
        aria-label={gateTitle(mode, title)}
        tabIndex={-1}
        className="relative w-full max-w-md flex outline-none"
      >
        {dialogContent}
      </div>
    </div>,
    document.body,
  );
}

export default function AccessGateDialog(props: AccessGateDialogProps) {
  return (
    <ClientOnly>
      <AccessGateDialogInternal {...props} />
    </ClientOnly>
  );
}
