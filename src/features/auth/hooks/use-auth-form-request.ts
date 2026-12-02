import { useCallback, useEffect, useRef, useState } from "react";

type RequestKind = "send" | "verify";
interface AuthFormRequest {
  id: number;
  kind: RequestKind;
}

/** One synchronous lock for OTP sending and verification, scoped to this form session. */
export function useAuthFormRequest() {
  const versionRef = useRef(0);
  const sessionRef = useRef(0);
  const activeRef = useRef<AuthFormRequest | null>(null);
  const mountedRef = useRef(true);
  const [pending, setPending] = useState<RequestKind | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      versionRef.current += 1;
      activeRef.current = null;
    };
  }, []);

  const begin = useCallback((kind: RequestKind) => {
    if (!mountedRef.current || activeRef.current) return null;
    const request = { id: ++versionRef.current, kind };
    activeRef.current = request;
    setPending(kind);
    return request;
  }, []);
  const isCurrent = useCallback(
    (request: AuthFormRequest) =>
      mountedRef.current && versionRef.current === request.id,
    [],
  );
  const finish = useCallback((request: AuthFormRequest) => {
    if (activeRef.current !== request) return;
    activeRef.current = null;
    if (mountedRef.current) setPending(null);
  }, []);
  const invalidate = useCallback(() => {
    versionRef.current += 1;
    sessionRef.current += 1;
    activeRef.current = null;
    if (mountedRef.current) setPending(null);
  }, []);
  const captureSession = useCallback(() => sessionRef.current, []);
  const isSessionCurrent = useCallback(
    (session: number) => mountedRef.current && sessionRef.current === session,
    [],
  );

  return {
    begin,
    isCurrent,
    finish,
    invalidate,
    captureSession,
    isSessionCurrent,
    isSendingOtp: pending === "send",
    isVerifying: pending === "verify",
  };
}
