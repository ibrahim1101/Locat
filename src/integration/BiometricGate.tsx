import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Fingerprint, Lock } from "lucide-react";
import { useSession } from "../app/session";
import { Button } from "../ui";
import {
  isModuleBiometricEnabled,
  isModuleUnlocked,
  lockAllBiometricModules,
  markModuleUnlocked,
  requestBiometricUnlock,
  type BiometricModuleKey,
} from "./biometricLock";

const BACKGROUND_RELOCK_MS = 30_000;

export function BiometricGate({
  moduleKey,
  label,
  children,
}: {
  moduleKey: BiometricModuleKey;
  label: string;
  children: ReactNode;
}) {
  const { user } = useSession();
  const accountId = user?.id;
  const [, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const prompted = useRef(false);
  const hiddenAt = useRef<number | null>(null);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
      } else if (hiddenAt.current !== null) {
        const elapsed = Date.now() - hiddenAt.current;
        hiddenAt.current = null;
        if (elapsed >= BACKGROUND_RELOCK_MS && isModuleBiometricEnabled(accountId, moduleKey)) {
          lockAllBiometricModules();
          prompted.current = false;
          setRevision((n) => n + 1);
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [accountId, moduleKey]);

  const locked = isModuleBiometricEnabled(accountId, moduleKey) && !isModuleUnlocked(accountId, moduleKey);

  const unlock = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await requestBiometricUnlock(`Unlock ${label}`);
      markModuleUnlocked(accountId, moduleKey);
      setRevision((n) => n + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }, [accountId, busy, label, moduleKey]);

  useEffect(() => {
    if (!locked) {
      prompted.current = false;
      return;
    }
    if (!prompted.current) {
      prompted.current = true;
      void Promise.resolve().then(() => unlock());
    }
  }, [locked, unlock]);

  if (!locked) return <>{children}</>;

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center p-6 text-center">
      <div className="w-full max-w-sm space-y-4 rounded-3xl p-6 surface-card">
        <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-ember/15 text-ember hairline">
          <Lock className="size-7" aria-hidden />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-bold tracking-tight text-ink">{label} is locked</h2>
          <p className="text-xs text-ink-3">Verify with your fingerprint or device lock to continue.</p>
        </div>
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <Button block variant="primary" icon={Fingerprint} disabled={busy} onClick={() => void unlock()}>
          {busy ? "Waiting for verification…" : "Unlock with Fingerprint"}
        </Button>
      </div>
    </div>
  );
}
