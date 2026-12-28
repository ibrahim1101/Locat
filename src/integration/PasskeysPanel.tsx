import { useEffect, useState, type FormEvent } from "react";
import { Fingerprint } from "lucide-react";
import { Button, TextField } from "../ui";
import {
  isWebAuthnSupported,
  listPasskeys,
  registerPasskey,
  removePasskey,
  type PasskeySummary,
} from "./passkeyClient";

export function PasskeysPanel({ accountId }: { accountId: string }) {
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>([]);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const isIpHost = typeof window !== "undefined" && (/^\d+\.\d+\.\d+\.\d+$/.test(window.location.hostname) || window.location.hostname.includes(":"));
  const isLoopbackIp = typeof window !== "undefined" && (window.location.hostname === "127.0.0.1" || window.location.hostname === "::1");
  const supported = isWebAuthnSupported() && !isIpHost;

  useEffect(() => {
    let active = true;
    void listPasskeys(accountId)
      .then((rows) => {
        if (active) setPasskeys(rows);
      })
      .catch(() => {
        if (active) setNotice("Could not load registered passkeys.");
      });
    return () => { active = false; };
  }, [accountId]);

  async function handleRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice("");
    const nextLabel = label.trim() || "Passkey";
    try {
      const updated = await registerPasskey(accountId, nextLabel);
      setPasskeys(updated);
      setLabel("");
      setNotice("Passkey registered.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not register passkey.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const updated = await removePasskey(accountId, id);
      setPasskeys(updated);
      setNotice("Passkey removed.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not remove passkey.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 pt-2">
      <p className="text-xs text-ink-3">
        Sign in without typing your password using a hardware key, Windows Hello, or device biometrics (WebAuthn).
      </p>

      {!supported && (
        <div className="space-y-2">
          <p className="text-xs text-warn">
            {isIpHost
              ? `Browser WebAuthn blocks passkeys on raw IP addresses (${window.location.hostname}). Use localhost or a domain name (e.g. Tailscale .ts.net or Cloudflare HTTPS).`
              : "WebAuthn passkeys are not supported in this browser context (requires HTTPS or localhost)."}
          </p>
          {isLoopbackIp && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => window.location.assign(`http://localhost:${window.location.port || "8787"}${window.location.pathname}`)}
            >
              Open on localhost to use Passkeys
            </Button>
          )}
        </div>
      )}

      {supported && (
        <form className="space-y-3" onSubmit={(e) => void handleRegister(e)}>
          <TextField
            label="Passkey label"
            placeholder="e.g. Windows Hello or Security Key"
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
          />
          <Button type="submit" size="sm" variant="primary" icon={Fingerprint} disabled={busy}>
            Register new passkey
          </Button>
        </form>
      )}

      {passkeys.length > 0 ? (
        <div className="space-y-2">
          {passkeys.map((pk) => (
            <div key={pk.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-s2/70 p-3 hairline">
              <div>
                <p className="text-sm font-medium">{pk.label}</p>
                <p className="text-xs text-ink-3">
                  {pk.alg === -7 ? "ES256" : "RS256"} · Added {new Date(pk.createdAt).toLocaleDateString()}
                  {pk.lastUsedAt ? ` · Last used ${new Date(pk.lastUsedAt).toLocaleDateString()}` : ""}
                </p>
              </div>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => void handleDelete(pk.id)}>
                Remove
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-3">No passkeys registered on this account yet.</p>
      )}

      {notice && <p role="status" className="text-xs text-ink-2">{notice}</p>}
    </div>
  );
}
