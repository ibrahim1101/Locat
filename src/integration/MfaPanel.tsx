import { useMemo, useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
import { Badge, Button, TextField } from "../ui";
import { accountRequest } from "./accountRequest";
import { encodeQrMatrix } from "../lib/qrCode";

type MfaStatus = { enabled: boolean; pending: boolean };
type MfaSetupPayload = { secret: string; otpauthUri: string };

export function MfaPanel({ accountId, initialEnabled = false }: { accountId: string; initialEnabled?: boolean }) {
  const [status, setStatus] = useState<MfaStatus>({ enabled: initialEnabled, pending: false });
  const [setup, setSetup] = useState<MfaSetupPayload | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const qrMatrix = useMemo(() => (setup?.otpauthUri ? encodeQrMatrix(setup.otpauthUri) : null), [setup]);

  async function beginSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice("");
    const currentPassword = password;
    setPassword("");
    try {
      const data = await accountRequest("/api/auth/mfa/setup", accountId, { currentPassword }) as MfaSetupPayload;
      setSetup(data);
      setStatus({ enabled: false, pending: true });
      setNotice("Scan the QR code or enter the secret in your authenticator app, then verify a 6-digit code.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not start 2FA setup.");
    } finally {
      setBusy(false);
    }
  }

  async function verifySetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice("");
    const submittedCode = code.trim();
    setCode("");
    try {
      await accountRequest("/api/auth/mfa/verify", accountId, { code: submittedCode });
      setSetup(null);
      setStatus({ enabled: true, pending: false });
      setNotice("Two-factor authentication is now enabled.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not verify authenticator code.");
    } finally {
      setBusy(false);
    }
  }

  async function disableMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice("");
    const currentPassword = password;
    const submittedCode = code.trim();
    setPassword("");
    setCode("");
    try {
      await accountRequest("/api/auth/mfa/disable", accountId, { currentPassword, code: submittedCode });
      setSetup(null);
      setStatus({ enabled: false, pending: false });
      setNotice("Two-factor authentication disabled.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not disable 2FA.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 rounded-2xl p-5 surface-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-ember" />
          <h3 className="text-base font-bold tracking-tight">Two-factor authentication (TOTP)</h3>
        </div>
        <Badge tone={status.enabled ? "ok" : "neutral"}>{status.enabled ? "Enabled" : "Off"}</Badge>
      </div>
      <p className="text-xs text-ink-3">
        Require a 6-digit authenticator code when signing in to this account.
      </p>

      {!status.enabled && !setup && (
        <form className="space-y-3" onSubmit={(e) => void beginSetup(e)}>
          <TextField
            label="Current password to set up 2FA"
            reveal
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            maxLength={256}
          />
          <Button type="submit" size="sm" variant="primary" disabled={busy}>
            Set up authenticator 2FA
          </Button>
        </form>
      )}

      {!status.enabled && setup && (
        <div className="space-y-4 rounded-xl bg-s2/70 p-4 hairline">
          {qrMatrix && (
            <div className="inline-block rounded-xl bg-white p-2.5">
              <svg
                width={qrMatrix.length * 4}
                height={qrMatrix.length * 4}
                viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
                role="img"
                aria-label="Authenticator QR code"
              >
                {qrMatrix.map((row, y) =>
                  row.map((cell, x) =>
                    cell ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#0A0A0B" /> : null,
                  ),
                )}
              </svg>
            </div>
          )}
          <div>
            <p className="text-xs font-semibold text-ink-2">Manual setup secret</p>
            <p className="mt-1 break-all rounded-lg bg-s1 px-3 py-2 font-mono text-xs hairline">{setup.secret}</p>
          </div>
          <form className="space-y-3" onSubmit={(e) => void verifySetup(e)}>
            <TextField
              label="6-digit authenticator code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" variant="primary" disabled={busy}>
                Verify and enable 2FA
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setSetup(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </div>
      )}

      {status.enabled && (
        <form className="space-y-3 border-t border-line/60 pt-3" onSubmit={(e) => void disableMfa(e)}>
          <TextField
            label="Current password to disable 2FA"
            reveal
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            maxLength={256}
          />
          <TextField
            label="Current 6-digit authenticator code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
          <Button type="submit" size="sm" variant="danger" disabled={busy}>
            Disable two-factor authentication
          </Button>
        </form>
      )}

      {notice && <p role="status" className="text-xs text-ink-2">{notice}</p>}
    </div>
  );
}
