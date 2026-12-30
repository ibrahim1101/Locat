export type BiometricModuleKey = "app" | "vault" | "secrets" | "files" | "messages" | "remote";

export const BIOMETRIC_MODULES: Array<{ key: BiometricModuleKey; label: string; detail: string }> = [
  { key: "app", label: "App launch", detail: "Require fingerprint or device lock when opening Locat" },
  { key: "vault", label: "Vault", detail: "Protect IDs, cards, licenses, and tickets" },
  { key: "secrets", label: "Secrets", detail: "Protect saved keys, passwords, and notes" },
  { key: "files", label: "Files & Drop", detail: "Protect shared files and private transfers" },
  { key: "messages", label: "Chats & Messages", detail: "Protect encrypted conversations" },
  { key: "remote", label: "Remote", detail: "Protect remote screen & device access" },
];

export type BiometricConfig = Record<BiometricModuleKey, boolean>;

const DEFAULT_CONFIG: BiometricConfig = {
  app: false,
  vault: false,
  secrets: false,
  files: false,
  messages: false,
  remote: false,
};

const STORAGE_PREFIX = "locat.biometric.locks.";
const UNLOCK_TTL_MS = 10 * 60 * 1000;
const unlockedUntil = new Map<string, number>();

declare global {
  interface Window {
    LocatBiometric?: {
      isAvailable?: () => boolean;
      authenticate?: (requestId: string, reason: string) => void;
    };
    __locatBiometricResult?: (requestId: string, ok: boolean, error?: string) => void;
  }
}

export function getBiometricConfig(accountId?: string | null): BiometricConfig {
  const key = STORAGE_PREFIX + (accountId || "default");
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<BiometricConfig>;
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function setBiometricModuleEnabled(accountId: string | undefined | null, mod: BiometricModuleKey, enabled: boolean): BiometricConfig {
  const next = { ...getBiometricConfig(accountId), [mod]: enabled };
  const key = STORAGE_PREFIX + (accountId || "default");
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  if (!enabled) {
    unlockedUntil.delete(`${accountId || "default"}:${mod}`);
  }
  return next;
}

export function isModuleBiometricEnabled(accountId: string | undefined | null, mod: BiometricModuleKey): boolean {
  return Boolean(getBiometricConfig(accountId)[mod]);
}

export function isModuleUnlocked(accountId: string | undefined | null, mod: BiometricModuleKey): boolean {
  const until = unlockedUntil.get(`${accountId || "default"}:${mod}`) ?? 0;
  return Date.now() < until;
}

export function markModuleUnlocked(accountId: string | undefined | null, mod: BiometricModuleKey) {
  unlockedUntil.set(`${accountId || "default"}:${mod}`, Date.now() + UNLOCK_TTL_MS);
}

export function lockAllBiometricModules() {
  unlockedUntil.clear();
}

export async function isNativeBiometricAvailable(): Promise<boolean> {
  if (typeof window !== "undefined" && typeof window.LocatBiometric?.isAvailable === "function") {
    try {
      return Boolean(window.LocatBiometric.isAvailable());
    } catch {
      return false;
    }
  }
  if (typeof window !== "undefined" && window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable) {
    try {
      return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch {
      return false;
    }
  }
  return false;
}

export function requestBiometricUnlock(reason: string): Promise<void> {
  if (typeof window !== "undefined" && typeof window.LocatBiometric?.authenticate === "function") {
    return new Promise<void>((resolve, reject) => {
      const reqId = `bio_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const prev = window.__locatBiometricResult;
      const timer = window.setTimeout(() => {
        window.__locatBiometricResult = prev;
        reject(new Error("Biometric prompt timed out."));
      }, 60_000);
      window.__locatBiometricResult = (id, ok, err) => {
        if (id !== reqId) {
          prev?.(id, ok, err);
          return;
        }
        window.clearTimeout(timer);
        window.__locatBiometricResult = prev;
        if (ok) resolve();
        else reject(new Error(err || "Authentication cancelled"));
      };
      try {
        window.LocatBiometric!.authenticate!(reqId, reason);
      } catch (e) {
        window.clearTimeout(timer);
        window.__locatBiometricResult = prev;
        reject(e instanceof Error ? e : new Error("Biometric prompt unavailable"));
      }
    });
  }
  return Promise.reject(new Error("Fingerprint / device lock is only available on Android or when a platform authenticator is configured."));
}

export function recentUnlock(account:string|undefined,mod:BiometricModuleKey){
 return (unlockedUntil.get(`${account||"default"}:${mod}`)??0)>Date.now()+UNLOCK_TTL_MS-10000;
}
