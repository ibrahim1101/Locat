import type { OperationResult } from "../contracts/common";
import { accountRequest } from "./accountRequest";

export type PasskeySummary = {
  id: string;
  label: string;
  alg: number;
  createdAt: number;
  lastUsedAt: number | null;
};

export function isWebAuthnSupported(): boolean {
  return typeof window !== "undefined" && Boolean(window.PublicKeyCredential && navigator.credentials);
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const bin = atob(padded);
  const buf = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function toBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function listPasskeys(accountId: string): Promise<PasskeySummary[]> {
  const data = (await accountRequest("/api/auth/passkeys", accountId)) as { passkeys?: PasskeySummary[] };
  return Array.isArray(data.passkeys) ? data.passkeys : [];
}

export async function registerPasskey(accountId: string, label: string): Promise<PasskeySummary[]> {
  if (!isWebAuthnSupported()) {
    throw new Error("Passkeys require a browser supporting WebAuthn over HTTPS or localhost.");
  }
  const begin = (await accountRequest("/api/auth/passkeys/register/options", accountId, {})) as {
    challengeId: string;
    options: {
      challenge: string;
      rp: { name: string; id: string };
      user: { id: string; name: string; displayName: string };
      pubKeyCredParams: PublicKeyCredentialParameters[];
      excludeCredentials?: Array<{ type: "public-key"; id: string }>;
      authenticatorSelection?: AuthenticatorSelectionCriteria;
      timeout?: number;
      attestation?: AttestationConveyancePreference;
    };
  };

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: fromBase64Url(begin.options.challenge),
      rp: begin.options.rp,
      user: {
        id: fromBase64Url(begin.options.user.id),
        name: begin.options.user.name,
        displayName: begin.options.user.displayName,
      },
      pubKeyCredParams: begin.options.pubKeyCredParams,
      excludeCredentials: (begin.options.excludeCredentials ?? []).map((item) => ({
        type: "public-key",
        id: fromBase64Url(item.id),
      })),
      authenticatorSelection: begin.options.authenticatorSelection,
      timeout: begin.options.timeout,
      attestation: begin.options.attestation ?? "none",
    },
  })) as PublicKeyCredential | null;

  if (!credential) throw new Error("Passkey registration was cancelled.");
  const response = credential.response as AuthenticatorAttestationResponse;
  const verified = (await accountRequest("/api/auth/passkeys/register/verify", accountId, {
    challengeId: begin.challengeId,
    label,
    attestationObject: toBase64Url(response.attestationObject),
    clientDataJSON: toBase64Url(response.clientDataJSON),
  })) as { passkeys?: PasskeySummary[] };
  return Array.isArray(verified.passkeys) ? verified.passkeys : [];
}

export async function removePasskey(accountId: string, id: string): Promise<PasskeySummary[]> {
  const data = (await accountRequest("/api/auth/passkeys/delete", accountId, { id })) as { passkeys?: PasskeySummary[] };
  return Array.isArray(data.passkeys) ? data.passkeys : [];
}

export async function signInWithPasskey(input?: { username?: string; adminOnly?: boolean }): Promise<OperationResult> {
  if (!isWebAuthnSupported()) {
    return { status: "error", code: "WEBAUTHN_UNSUPPORTED", message: "Passkeys require a WebAuthn-compatible HTTPS browser." };
  }
  try {
    const optRes = await fetch("/api/auth/passkeys/login/options", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: input?.username ?? "" }),
    });
    const optData = (await optRes.json()) as {
      error?: string;
      challengeId?: string;
      options?: {
        challenge: string;
        rpId: string;
        allowCredentials?: Array<{ type: "public-key"; id: string }>;
        userVerification?: UserVerificationRequirement;
        timeout?: number;
      };
    };
    if (!optRes.ok || !optData.challengeId || !optData.options) {
      return { status: "error", code: "PASSKEY_OPTIONS_FAILED", message: optData.error ?? "Could not start passkey sign-in." };
    }

    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: fromBase64Url(optData.options.challenge),
        rpId: optData.options.rpId,
        allowCredentials: (optData.options.allowCredentials ?? []).map((item) => ({
          type: "public-key",
          id: fromBase64Url(item.id),
        })),
        userVerification: optData.options.userVerification ?? "preferred",
        timeout: optData.options.timeout,
      },
    })) as PublicKeyCredential | null;

    if (!assertion) {
      return { status: "error", code: "PASSKEY_CANCELLED", message: "Passkey sign-in was cancelled." };
    }
    const response = assertion.response as AuthenticatorAssertionResponse;
    const verifyRes = await fetch("/api/auth/passkeys/login/verify", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challengeId: optData.challengeId,
        adminOnly: input?.adminOnly === true,
        credentialId: toBase64Url(assertion.rawId),
        authenticatorData: toBase64Url(response.authenticatorData),
        clientDataJSON: toBase64Url(response.clientDataJSON),
        signature: toBase64Url(response.signature),
      }),
    });
    const verifyData = (await verifyRes.json()) as { error?: string };
    if (!verifyRes.ok) {
      return { status: "error", code: "PASSKEY_VERIFY_FAILED", message: verifyData.error ?? "Passkey sign-in failed." };
    }
    return { status: "ok", value: undefined };
  } catch (error) {
    return { status: "error", code: "PASSKEY_FAILED", message: error instanceof Error ? error.message : "Passkey sign-in failed." };
  }
}
