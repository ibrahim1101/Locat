import { useEffect, useState } from "react";
import { Camera, CreditCard, FileBadge2, KeyRound, ShieldAlert, ShieldCheck, Ticket } from "lucide-react";
import { parseDocumentHints } from "../lib/documentScan";
import { Badge, Button, Meter, Sheet, TextField } from "../ui";
import { generateTotp } from "../lib/totp";
import { analyzePassword, findReusedPasswords } from "../lib/passwordHealth";
import {
  IDENTITY_CATEGORIES,
  isExpiringSoon,
  maskIdentifier,
  serializeWalletRecord,
  type WalletRecord,
} from "../lib/walletRecords";

type CredentialLike = { id: string; name: string; password: string };

export function SecretsToolsPanel({
  credentials,
  busy,
  onSaveWalletEntry,
}: {
  credentials: CredentialLike[];
  busy: boolean;
  onSaveWalletEntry(title: string, folder: string, serializedNote: string): Promise<void>;
}) {
  const [totpOpen, setTotpOpen] = useState(false);
  const [totpSecret, setTotpSecret] = useState("");
  const [totpState, setTotpState] = useState<{ code: string; remaining: number } | null>(null);
  const [totpError, setTotpError] = useState("");

  const [healthOpen, setHealthOpen] = useState(false);

  const [walletOpen, setWalletOpen] = useState<"card" | "pass" | "document" | null>(null);
  const [walletTitle, setWalletTitle] = useState("");
  const [walletBank, setWalletBank] = useState("");
  const [walletHolder, setWalletHolder] = useState("");
  const [walletLast4, setWalletLast4] = useState("");
  const [walletExpiry, setWalletExpiry] = useState("");
  const [walletPhone, setWalletPhone] = useState("");
  const [walletNotes, setWalletNotes] = useState("");
  const [walletCategory, setWalletCategory] = useState<string>(IDENTITY_CATEGORIES[0]);
  const [walletError, setWalletError] = useState("");
  const [scanNote, setScanNote] = useState("");

  useEffect(() => {
    if (!totpOpen || !totpSecret.trim()) return;
    let active = true;
    const tick = async () => {
      try {
        const res = await generateTotp(totpSecret);
        if (active) { setTotpState({ code: res.code, remaining: res.remainingSeconds }); setTotpError(""); }
      } catch (err) {
        if (active) { setTotpState(null); setTotpError(err instanceof Error ? err.message : "Invalid TOTP secret"); }
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 1000);
    return () => { active = false; clearInterval(timer); };
  }, [totpOpen, totpSecret]);

  const reused = findReusedPasswords(credentials);
  const weak = credentials
    .filter(c => c.password)
    .map(c => ({ ...c, health: analyzePassword(c.password) }))
    .filter(c => c.health.score <= 1);

  async function submitWallet(event: React.FormEvent) {
    event.preventDefault();
    if (!walletOpen) return;
    setWalletError("");
    try {
      let record: WalletRecord;
      if (walletOpen === "card") {
        record = {
          kind: "card",
          bank: walletBank.trim(),
          cardholder: walletHolder.trim(),
          last4: walletLast4.trim(),
          expiry: walletExpiry.trim(),
          lostCardPhone: walletPhone.trim(),
          notes: walletNotes.trim(),
        };
      } else if (walletOpen === "pass") {
        record = {
          kind: "pass",
          category: "event",
          issuer: walletBank.trim(),
          reference: walletLast4.trim(),
          validUntil: walletExpiry.trim(),
          notes: walletNotes.trim(),
        };
      } else {
        record = {
          kind: "document",
          category: walletCategory as typeof IDENTITY_CATEGORIES[number],
          maskedNumber: maskIdentifier(walletLast4),
          issuer: walletBank.trim(),
          expiry: walletExpiry.trim(),
          notes: walletNotes.trim(),
        };
      }
      const serialized = serializeWalletRecord(record);
      const folder = walletOpen === "card" ? "Wallet Cards" : walletOpen === "pass" ? "Passes & Tickets" : "Identity Documents";
      await onSaveWalletEntry(walletTitle.trim(), folder, serialized);
      setWalletOpen(null);
      setWalletTitle(""); setWalletBank(""); setWalletHolder(""); setWalletLast4(""); setWalletExpiry(""); setWalletPhone(""); setWalletNotes("");
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Could not save encrypted record");
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" icon={CreditCard} disabled={busy} onClick={() => { setWalletError(""); setWalletOpen("card"); }}>Add card record</Button>
        <Button size="sm" variant="secondary" icon={Ticket} disabled={busy} onClick={() => { setWalletError(""); setWalletOpen("pass"); }}>Add pass / ticket</Button>
        <Button size="sm" variant="secondary" icon={FileBadge2} disabled={busy} onClick={() => { setWalletError(""); setWalletOpen("document"); }}>Add identity doc</Button>
        <Button size="sm" variant="ghost" icon={KeyRound} onClick={() => { setTotpError(""); setTotpOpen(true); }}>TOTP 2FA tool</Button>
        <Button size="sm" variant="ghost" icon={reused.count > 0 || weak.length > 0 ? ShieldAlert : ShieldCheck} onClick={() => setHealthOpen(true)}>
          Password health{reused.count + weak.length > 0 ? ` (${reused.count + weak.length})` : ""}
        </Button>
      </div>

      {/* TOTP Authenticator Sheet */}
      <Sheet open={totpOpen} onClose={() => { setTotpOpen(false); setTotpSecret(""); setTotpState(null); }} title="TOTP 2FA Authenticator" description="RFC 6238 code generator — runs 100% locally in your browser." size="sm">
        <div className="space-y-4">
          <TextField label="Base32 secret key" reveal value={totpSecret} onChange={e => setTotpSecret(e.target.value)} autoComplete="off" placeholder="JBSWY3DPEHPK3PXP" />
          {totpError && <p role="alert" className="text-sm text-danger">{totpError}</p>}
          {totpState && (
            <div className="space-y-3 rounded-2xl p-5 text-center surface-card">
              <p className="font-mono text-3xl font-extrabold tracking-[0.25em] text-ember tabular">{totpState.code}</p>
              <Meter label="Code expiry countdown" value={totpState.remaining / 30} tone={totpState.remaining <= 5 ? "danger" : "ember"} />
              <p className="text-xs text-ink-3">Refreshes in {totpState.remaining}s</p>
              <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(totpState.code).catch(() => setTotpError("Clipboard unavailable in this browser"))}>Copy code</Button>
            </div>
          )}
          <p className="text-xs text-ink-3">Clearing this sheet wipes the secret from memory immediately. Never share authenticator secrets.</p>
        </div>
      </Sheet>

      {/* Password Health Sheet */}
      <Sheet open={healthOpen} onClose={() => setHealthOpen(false)} title="Password health (local only)" description="Analyzes unlocked credentials without sending data anywhere." size="md">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl p-4 surface-card">
              <p className="text-xs text-ink-3">Weak / critical</p>
              <p className="mt-1 text-2xl font-extrabold tabular text-warn">{weak.length}</p>
            </div>
            <div className="rounded-2xl p-4 surface-card">
              <p className="text-xs text-ink-3">Reused passwords</p>
              <p className="mt-1 text-2xl font-extrabold tabular text-danger">{reused.count}</p>
            </div>
          </div>
          {reused.groups.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink-3">Reused across entries</h3>
              {reused.groups.map((group, idx) => (
                <div key={idx} className="rounded-xl bg-danger/10 p-3 text-sm text-ink hairline">
                  {group.map(item => item.name).join(" · ")}
                </div>
              ))}
            </div>
          )}
          {weak.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink-3">Weak passwords</h3>
              {weak.map(item => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-s2/70 p-3 hairline">
                  <span className="text-sm font-semibold">{item.name}</span>
                  <Badge tone="warn">{item.health.label}</Badge>
                </div>
              ))}
            </div>
          )}
          {weak.length === 0 && reused.count === 0 && (
            <p className="rounded-xl bg-ok/10 p-4 text-sm text-ok hairline">No weak or reused passwords detected among unlocked entries.</p>
          )}
        </div>
      </Sheet>

      {/* Wallet Card / Pass / Identity Document Creator */}
      <Sheet
        open={!!walletOpen}
        onClose={() => setWalletOpen(null)}
        title={walletOpen === "card" ? "Add payment card record" : walletOpen === "pass" ? "Add ticket or pass" : "Add identity document"}
        description={walletOpen === "card" ? "Encrypted metadata only — NEVER enter CVV/CVC or payment PINs." : walletOpen === "document" ? "Encrypted locally in your store. Not government-verified." : "Encrypted offline booking reference or pass metadata."}
        size="sm"
      >
        <form className="space-y-3.5" onSubmit={e => void submitWallet(e)}>
          <TextField label="Title / nickname" value={walletTitle} onChange={e => setWalletTitle(e.target.value)} required maxLength={120} />
          {walletOpen === "document" && (
            <label className="block text-sm font-semibold">
              Document category
              <select className="premium-select mt-1.5 w-full" value={walletCategory} onChange={e => setWalletCategory(e.target.value)}>
                {IDENTITY_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          )}
          <TextField label={walletOpen === "card" ? "Bank / issuer" : "Issuer / provider"} value={walletBank} onChange={e => setWalletBank(e.target.value)} maxLength={80} />
          {walletOpen === "card" && <TextField label="Cardholder name" value={walletHolder} onChange={e => setWalletHolder(e.target.value)} maxLength={80} />}
          <TextField
            label={walletOpen === "card" ? "Last 4 digits only" : walletOpen === "pass" ? "Booking / ticket reference" : "Document number (auto-masked)"}
            value={walletLast4}
            onChange={e => setWalletLast4(e.target.value)}
            required
            maxLength={walletOpen === "card" ? 4 : 40}
          />
          <TextField
            label={walletOpen === "card" ? "Expiry (MM/YY)" : "Expiry / valid until (YYYY-MM-DD)"}
            value={walletExpiry}
            onChange={e => setWalletExpiry(e.target.value)}
            placeholder={walletOpen === "card" ? "08/29" : "2030-12-31"}
            maxLength={20}
          />
          {walletOpen === "card" && <TextField label="Lost-card support phone" value={walletPhone} onChange={e => setWalletPhone(e.target.value)} maxLength={40} />}
          <TextField label="Notes (no CVV/PIN)" value={walletNotes} onChange={e => setWalletNotes(e.target.value)} maxLength={1000} />
          {isExpiringSoon(walletExpiry) && walletExpiry && <Badge tone="warn">Expiring soon</Badge>}
          {walletError && <p role="alert" className="text-sm text-danger">{walletError}</p>}
          <div className="space-y-2 rounded-xl bg-s2/60 p-3">
            <label className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-s3 text-xs font-semibold text-ink hover:brightness-110">
              <Camera className="size-4 text-ember" />
              <span>Scan / upload photo to auto-fill</span>
              <input
                type="file"
                accept="image/*,.pdf"
                capture="environment"
                className="sr-only"
                onChange={async e => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  const hints = parseDocumentHints({ fileName: file.name });
                  if (hints.suggestedTitle && !walletTitle) setWalletTitle(hints.suggestedTitle);
                  if (hints.suggestedCategory && walletOpen === "document") setWalletCategory(hints.suggestedCategory);
                  if (hints.last4OrRef && !walletLast4) setWalletLast4(hints.last4OrRef);
                  if (hints.expiry && !walletExpiry) setWalletExpiry(hints.expiry);
                  if (hints.phone && !walletPhone) setWalletPhone(hints.phone);
                  if (hints.note && !walletNotes) setWalletNotes(hints.note);
                  setScanNote(`Parsed hints from "${file.name}". To keep the encrypted original photo, also import it into Vault. (Optional: run 'npm install tesseract.js' for full offline OCR text reading.)`);
                }}
              />
            </label>
            {scanNote && <p className="text-[11px] leading-snug text-ink-3">{scanNote}</p>}
            <p className="text-[11px] text-ink-3">
              Keep the <strong className="text-ink-2">original encrypted photo/PDF</strong> inside <a href="/vault" className="font-semibold text-ember hover:underline">Vault</a> (AES-256-GCM).
            </p>
          </div>
          <Button type="submit" variant="primary" block disabled={busy}>Encrypt and save</Button>
        </form>
      </Sheet>
    </>
  );
}
