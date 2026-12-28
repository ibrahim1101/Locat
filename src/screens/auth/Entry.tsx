import { HostSetup } from "../../integration/HostSetup";
import { LiveServerSetup } from '../../integration/LiveServerSetup';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { liveAdminApi, type ServerInfo } from "../../integration/liveAdminApi";
import { ArrowLeft, ArrowRight, CheckCircle2, Delete, Fingerprint, FlaskConical, Globe, HardDrive, KeyRound, Lock, LogIn, Network, ServerCog, ShieldAlert, ShieldCheck, UserPlus, Wifi } from "lucide-react";
import type { OperationResult, ServerProbeView } from "@/contracts";
import { useSession } from "@/app/session";
import { FIXTURE_USER } from "@/fixtures/data";
import { Avatar, Banner, Button, IconButton, LocatMark, Meter, Sheet, TextField, cn, relTime } from "@/ui";

/** Entry shell: brand panel on desktop, single column on mobile. */
function Frame({ children, onBack, step }: { children: ReactNode; onBack?: () => void; step?: string }) {
  return (
    <div className="flex min-h-dvh bg-canvas" data-testid="entry-flow">
      <aside className="relative hidden w-[45%] max-w-[640px] overflow-hidden border-r border-line/80 bg-s1/80 lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="mesh absolute inset-0 opacity-70" aria-hidden />
        <div className="absolute -bottom-44 -left-36 size-[560px] rounded-full bg-ember/22 blur-[130px] animate-drift" aria-hidden />
        <div className="absolute -right-32 -top-32 size-[380px] rounded-full bg-titanium/10 blur-[110px]" aria-hidden />
        <div className="relative flex items-center gap-3">
          <LocatMark size={42} />
          <div className="leading-none">
            <span className="block text-xl font-extrabold tracking-[-0.02em]">Locat</span>
            <span className="mt-0.5 block text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-3">Private Ecosystem</span>
          </div>
        </div>
        <div className="relative">
          <p className="text-[42px] font-extrabold leading-[1.06] tracking-[-0.03em]">Your messages, media and devices.<br /><span className="text-gradient-ember">On a server you own.</span></p>
          <p className="mt-5 max-w-md text-[15px] leading-relaxed text-ink-2">A self-hosted home for your devices, streaming libraries, encrypted storage, and private communication — zero mandatory cloud.</p>
        </div>
        <ul className="relative grid grid-cols-3 gap-3 text-xs text-ink-2">
          {[[ShieldCheck, "Private tools, explicit permissions"], [Network, "Same-LAN first, remote optional"], [HardDrive, "Local tools work offline"]].map(([I, t], i) => {
            const Icon = I as typeof ShieldCheck; return <li key={i} className="rounded-2xl p-3.5 surface-card backdrop-blur"><span className="mb-2.5 grid size-8 place-items-center rounded-lg bg-ember/12"><Icon className="size-4 text-ember" /></span><span className="leading-snug block font-medium">{t as string}</span></li>;
          })}
        </ul>
      </aside>
      <div className="relative flex min-w-0 flex-1 flex-col ambient-canvas pt-safe pb-safe">
        <div className="flex h-16 items-center gap-2 px-4">
          {onBack && <IconButton icon={ArrowLeft} label="Back" onClick={onBack} />}
          {step && <span className="text-xs font-semibold text-ink-3">{step}</span>}
        </div>
        <div className="flex flex-1 items-start justify-center overflow-y-auto px-5 pb-10 sm:items-center"><div className="w-full max-w-[420px] animate-rise">{children}</div></div>
      </div>
    </div>
  );
}

/** Shown when the preview adapter declines a real auth operation. Never fakes success. */
function PendingNotice({ result, onContinue }: { result: OperationResult; onContinue(): void }) {
  if (result.status !== "integration-pending") return result.status === "error" ? (result.code === "PENDING_APPROVAL" ? <Banner tone="info" icon={CheckCircle2} title={result.message} className="mt-4" /> : <Banner tone="danger" icon={ShieldAlert} title={result.message} className="mt-4" />) : result.status === "ok" ? <Banner tone="info" icon={CheckCircle2} title="Account created" className="mt-4">You can now sign in with your new account.</Banner> : null;
  return (
    <div className="mt-5 rounded-2xl bg-planned/10 p-4" data-testid="auth-pending-notice">
      <p className="flex items-center gap-2 text-sm font-bold text-planned"><FlaskConical className="size-4" />Not signed in — this is a UI preview</p>
      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{result.reason} No credentials were sent anywhere.</p>
      <Button variant="secondary" block className="mt-3" onClick={onContinue} trailingIcon={ArrowRight} data-testid="continue-demo-button">Explore with fictional demo data</Button>
    </div>
  );
}

function Welcome({ go }: { go(s: "login" | "register" | "local-intro" | "server"): void }) {
  const { connection } = useSession();
  return (
    <Frame>
      <div className="mb-10 flex flex-col items-start lg:hidden"><LocatMark size={56} /><h1 className="mt-6 text-[32px] font-extrabold leading-tight tracking-tight">Private by<br />design. <span className="text-ember">Yours.</span></h1></div>
      <h1 className="mb-2 hidden text-3xl font-extrabold tracking-tight lg:block">Welcome to Locat</h1>
      <p className="mb-8 text-[15px] leading-relaxed text-ink-2">Sign in to your Locat server, create an account, or use this device's local tools without one.</p>
      <div className="space-y-3">
        <Button variant="primary" size="lg" block icon={LogIn} onClick={() => go("login")} data-testid="welcome-signin">Sign in</Button>
        <Button size="lg" block icon={UserPlus} onClick={() => go("register")} data-testid="welcome-register">Create an account</Button>
        {<button onClick={() => go("local-intro")} data-testid="welcome-local" className="flex min-h-[56px] w-full items-center gap-3 rounded-xl px-4 text-left hover:bg-s1">
          <HardDrive className="size-5 text-ink-3" /><span className="flex-1"><span className="block text-sm font-semibold">Use without a server</span><span className="block text-xs text-ink-3">Device media players and Photos</span></span><ArrowRight className="size-4 text-ink-3" />
        </button>}
      </div>
      {<button onClick={() => go("server")} className="mt-8 flex w-full items-center gap-3 rounded-2xl p-4 text-left surface-card surface-card-interactive" data-testid="welcome-server">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-ember/12"><ServerCog className="size-5 text-ember" /></span>
        <span className="min-w-0 flex-1"><span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-ink-3">Server</span><span className="block truncate font-mono text-[13px] font-medium">{connection.origin ?? "Not configured"}</span></span>
        <span className="text-xs font-semibold text-ember">Change</span>
      </button>}
    </Frame>
  );
}

function ServerSetup({ back }: { back(): void }) {
  const { adapter, connection, setConnection } = useSession();
  const [origin, setOrigin] = useState(connection.origin ?? "https://");
  const [probe, setProbe] = useState<ServerProbeView>({ state: "idle" });
  if(adapter.mode === "live")return <Frame onBack={back} step="Server connection"><LiveServerSetup/></Frame>;
  const check = async (e: FormEvent) => { e.preventDefault(); setProbe({ state: "checking", origin }); setProbe(await adapter.auth.probeServer(origin.trim())); };
  return (
    <Frame onBack={back} step="Server connection">
      <h1 className="text-2xl font-extrabold tracking-tight">Connect to your server</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">Locat only connects over trusted HTTPS. On the same network as your server, use its LAN address — Tailscale is optional for access from elsewhere.</p>
      <form onSubmit={check} className="mt-6 space-y-4">
        <TextField label="Server address" icon={Globe} value={origin} onChange={(e) => setOrigin(e.target.value)} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="https://locat.home.lan" data-testid="server-origin-input"
          hint="Example: https://locat.local or your Tailscale HTTPS name" />
        <Button type="submit" variant="primary" block loading={probe.state === "checking"} data-testid="server-check-button">Check connection</Button>
      </form>
      <div className="mt-4" aria-live="polite">
        {probe.state === "insecure-rejected" && <Banner tone="danger" icon={ShieldAlert} title="HTTPS is required">Plain http:// addresses are refused so your session and keys are never exposed on the network.</Banner>}
        {probe.state === "tls-error" && <Banner tone="danger" icon={ShieldAlert} title="Certificate not trusted">{probe.detail}</Banner>}
        {probe.state === "unreachable" && <Banner tone="planned" icon={FlaskConical} title="Not checked in preview">{probe.detail}</Banner>}
        {probe.state === "trusted" && <Banner tone="info" icon={CheckCircle2} title="Trusted Locat server">{probe.origin}</Banner>}
      </div>
      <div className="mt-8 grid gap-2 text-[13px] text-ink-2">
        <p className="flex gap-2.5"><Wifi className="mt-0.5 size-4 shrink-0 text-ink-3" />Same LAN: phone and server on the same Wi-Fi. No internet needed.</p>
        <p className="flex gap-2.5"><Network className="mt-0.5 size-4 shrink-0 text-ink-3" />Remote: Tailscale HTTPS names work when you're away. Optional.</p>
      </div>
      {probe.state !== "idle" && probe.state !== "checking" && <Button variant="ghost" block className="mt-6" onClick={() => { setConnection({ ...connection, origin }); back(); }}>Keep this address and continue</Button>}
    </Frame>
  );
}

function SignIn({ back, done, go, serverInfo }: { back(): void; done(): void; go(s: "register" | "local-intro" | "server"): void; serverInfo: ServerInfo | null }) {
  const { adapter, connection } = useSession();
  const [u, setU] = useState(""); const [p, setP] = useState(""); const [totpCode, setTotpCode] = useState(""); const [needsMfa, setNeedsMfa] = useState(false); const [busy, setBusy] = useState(false);
  const [adminMode, setAdminMode] = useState(location.pathname === "/server");
  const [result, setResult] = useState<OperationResult | null>(null);
  const accounts = adapter.auth.savedAccounts();
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); const res = await adapter.auth.signIn({ username: u.trim().toLowerCase(), password: p, serverOrigin: connection.origin ?? "", adminOnly: adminMode, ...(needsMfa && totpCode.trim() ? { totpCode: totpCode.trim() } : {}) }); if (res.status === "error" && (res.code === "MFA_REQUIRED" || res.code === "INVALID_MFA")) setNeedsMfa(true); setResult(res); setBusy(false); };
  return (
    <Frame onBack={back} step={adminMode ? "Administrator sign in" : "Sign in"}>
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-extrabold tracking-tight">{adminMode ? "Admin sign in" : "Sign in"}</h1>
        {adminMode && <span className="inline-flex items-center gap-1 rounded-full bg-ember/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-ember ring-1 ring-ember/40"><ShieldCheck className="size-3.5" />Admin</span>}
      </div>
      <p className="mt-1 truncate font-mono text-xs text-ink-3">{serverInfo?.serverName ? `${serverInfo.serverName} · ` : ""}{connection.origin}</p>
      {serverInfo?.maintenanceMode && <Banner tone="warn" icon={ShieldAlert} title="Maintenance mode active" className="mt-4">Only administrators can sign in right now.</Banner>}
      {serverInfo?.bannerMessage && <Banner tone="info" icon={CheckCircle2} title={serverInfo.bannerMessage} className="mt-4" />}
      {serverInfo?.hasAdmin === false && <Banner tone="info" icon={ShieldCheck} title="Set up the first administrator" className="mt-4">
        On the hosting PC, choose Locat Server from the tray menu. For a paired Pi, open Locat Pi Server on your PC. Only the host can start setup.
      </Banner>}
      {adminMode && <p className="mt-3 rounded-xl bg-ember/10 px-3 py-2 text-xs leading-relaxed text-ink-2">Unlocks <strong>Administration</strong> &amp; <strong>Hub</strong> alongside all standard user features (Messages, Cinema, Music, Vault, Devices).</p>}
      {accounts.length > 0 && (
        <div className="mt-6"><p className="mb-2 text-2xs font-bold uppercase tracking-wider text-ink-3">On this device</p>
          <div className="divide-y divide-line overflow-hidden rounded-2xl bg-s1 hairline">
            {accounts.map((a) => (
              <button type="button" key={a.id} onClick={() => setU(a.username)} className="flex w-full items-center gap-3 p-3 text-left hover:bg-s2" data-testid={`saved-account-${a.id}`}>
                <Avatar name={a.displayName} size={38} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{a.displayName}</span><span className="block truncate text-xs text-ink-3">@{a.username} · {new URL(a.serverOrigin).host} · {relTime(a.lastUsedAt)}</span></span>
              </button>))}
          </div>
        </div>)}
      <form onSubmit={submit} className="mt-6 space-y-4">
        <TextField label="Username" value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" autoCapitalize="off" autoCorrect="off" spellCheck={false} data-testid="login-username" />
        <TextField label="Password" reveal value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" data-testid="login-password" />
        {needsMfa && <TextField label="Authenticator 6-digit code" value={totpCode} onChange={(e) => setTotpCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" data-testid="login-totp" />}
        <Button type="submit" variant="primary" size="lg" block loading={busy} disabledReason={!u.trim() || !p ? "Enter username and password" : null} data-testid="login-submit">{adminMode ? "Sign in as admin" : "Sign in"}</Button>
      </form>
      {result && <PendingNotice result={result} onContinue={done} />}
      <div className="mt-4 flex flex-col gap-2">
        {adapter.auth.signInWithPasskey && <Button type="button" variant="secondary" size="sm" block icon={Fingerprint} disabled={busy} onClick={async () => { setBusy(true); setResult(await adapter.auth.signInWithPasskey!({ username: u.trim().toLowerCase(), adminOnly: adminMode })); setBusy(false); }} data-testid="login-passkey">Sign in with passkey</Button>}
        <Button type="button" variant={adminMode ? "ghost" : "secondary"} size="sm" block icon={ShieldCheck} onClick={() => { setAdminMode(!adminMode); setResult(null); }} data-testid="login-admin-toggle">
          {adminMode ? "Back to standard sign in" : "Sign in as admin"}
        </Button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Button variant="secondary" icon={UserPlus} disabledReason={serverInfo?.registrationMode === "closed" ? "Registrations closed by admin" : null} onClick={() => go("register")} data-testid="login-create-account">Create account</Button>
        {serverInfo?.allowLocalMode !== false && <Button variant="ghost" icon={HardDrive} onClick={() => go("local-intro")} data-testid="login-local-mode">Use locally</Button>}
      </div>
      <div className="mt-5 flex flex-col gap-1 border-t border-line/60 pt-4 text-sm">
        <button type="button" onClick={() => go("server")} className="flex items-center gap-2 rounded-lg px-1 py-1.5 text-left text-xs font-medium text-ink-2 hover:text-ink" data-testid="login-server-link"><ServerCog className="size-4 text-ember" />Server connection settings</button>
        <RecoveryLink />
        <p className="flex items-center gap-2 px-1 py-1.5 text-xs text-ink-3"><KeyRound className="size-4" />Passkeys (WebAuthn) and authenticator 2FA are supported when enabled in Account settings.</p>
      </div>
    </Frame>
  );
}

function RecoveryLink() {
  const [open, setOpen] = useState(false);
  return (<>
    <button type="button" onClick={() => setOpen(true)} className="rounded-lg px-1 py-2 text-left font-semibold text-ember hover:underline" data-testid="recovery-link">Messaging recovery status</button>
    <Sheet open={open} onClose={() => setOpen(false)} title="Identity recovery is planned" description="Room-history key backups and complete identity recovery have different scopes.">
      <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink-2">
        <li>Sign in with your current Locat account password.</li><li>After device setup, messaging settings can import or export encrypted room-history keys.</li><li>History keys do not restore device identity, verified trust, cross-signing or account access. Complete identity recovery is not connected yet.</li>
      </ol>
      <Banner className="mt-4" tone="warn" icon={ShieldAlert} title="Keep the original backup passphrase">Locat cannot reset that passphrase. A history-key backup alone is not a full account or device backup.</Banner>
    </Sheet>
  </>);
}

function Register({ back, done, go, serverInfo }: { back(): void; done(): void; go(s: "login"): void; serverInfo: ServerInfo | null }) {
  const { adapter, connection } = useSession();
  const [u, setU] = useState(""); const [n, setN] = useState(""); const [p, setP] = useState(""); const [c, setC] = useState(""); const [invite, setInvite] = useState(""); const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<OperationResult | null>(null);
  const minLen = serverInfo?.minPasswordLength ?? 8;
  const g = useMemo(() => {
    const base = adapter.auth.passwordGuidance(p, u);
    if (p.length > 0 && p.length < minLen) return { ...base, minCharacters: minLen, ok: false, message: `Use at least ${minLen} characters.` };
    return base;
  }, [adapter, p, u, minLen]);
  const mismatch = c.length > 0 && c !== p;
  const needsInvite = serverInfo?.registrationMode === "invite";
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setResult(await adapter.auth.register({ username: u.trim().toLowerCase(), displayName: n.trim(), password: p, serverOrigin: connection.origin ?? "", ...(needsInvite ? { inviteCode: invite.trim() } : {}) })); setBusy(false); };
  return (
    <Frame onBack={back} step="Create account">
      <h1 className="text-2xl font-extrabold tracking-tight">Create your account</h1>
      <p className="mt-2 text-sm text-ink-2">Your username and LC code are permanent. Private-tool keys are created on this device when you explicitly set those tools up.</p>
      {serverInfo?.registrationMode === "closed" && <Banner tone="warn" icon={ShieldAlert} title="Registrations are closed" className="mt-4">Ask your server administrator to create an account for you.</Banner>}
      {serverInfo?.registrationMode === "approval" && <Banner tone="info" icon={ShieldCheck} title="Admin approval enabled" className="mt-4">New accounts wait in the pending queue until an administrator allows them.</Banner>}
      <form onSubmit={submit} className="mt-6 space-y-4">
        <TextField label="Username" value={u} onChange={(e) => setU(e.target.value.toLowerCase())} autoCapitalize="off" autoCorrect="off" spellCheck={false} hint="3–32 lowercase letters, numbers or underscores. Can't be changed later." data-testid="register-username" />
        <TextField label="Display name" value={n} onChange={(e) => setN(e.target.value)} data-testid="register-display-name" />
        {needsInvite && <TextField label="Invite code" value={invite} onChange={(e) => setInvite(e.target.value.toUpperCase())} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="LCT-XXXX-XXXX" data-testid="register-invite" />}
        <div>
          <TextField label="Password" reveal value={p} onChange={(e) => setP(e.target.value)} autoComplete="new-password" data-testid="register-password" />
          <Meter className="mt-2.5" label="Password strength" value={g.strength / 4} tone={g.strength < 2 ? "danger" : g.strength < 3 ? "warn" : "ok"} />
          <p className={cn("mt-2 text-xs", g.ok ? "text-ok" : "text-ink-3")} data-testid="password-guidance">{g.ok ? "Meets the password requirement. Longer passphrases are even stronger." : g.message ?? `Use at least ${minLen} characters.`}</p>
        </div>
        <TextField label="Confirm password" reveal value={c} onChange={(e) => setC(e.target.value)} autoComplete="new-password" error={mismatch ? "Passwords don't match" : null} data-testid="register-confirm" />
        <Button type="submit" variant="primary" size="lg" block loading={busy} disabledReason={serverInfo?.registrationMode === "closed" ? "Registrations are closed" : !u.trim() || !n.trim() ? "Fill in username and display name" : needsInvite && !invite.trim() ? "Enter an invite code" : !g.ok ? "Password doesn't meet the policy yet" : mismatch || !c ? "Confirm your password" : null} data-testid="register-submit">Create account</Button>
      </form>
      {result && <PendingNotice result={result} onContinue={done} />}
      <p className="mt-5 text-center text-xs text-ink-3">Already have an account? <button type="button" onClick={() => go("login")} className="font-semibold text-ember hover:underline">Sign in</button></p>
    </Frame>
  );
}

function LocalIntro({ back, done }: { back(): void; done(): void }) {
  const { adapter } = useSession();
  return (
    <Frame onBack={back} step="Local device mode">
      <div className="mb-6 grid size-14 place-items-center rounded-2xl bg-s2"><HardDrive className="size-6 text-ember" /></div>
      <h1 className="text-2xl font-extrabold tracking-tight">Use Locat on this device only</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">No account and no server. Nothing leaves this device.</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-ok/8 p-4 hairline"><p className="mb-2 text-2xs font-bold uppercase tracking-wider text-ok">Works</p><ul className="space-y-1.5 text-[13px] text-ink-2"><li>Cinema & Music (device files)</li><li>Photos viewer & editor</li>{adapter.mode === "preview" && <li>Remote viewer</li>}<li>Browser diagnostics</li></ul></div>
        <div className="rounded-2xl bg-s1 p-4 hairline"><p className="mb-2 text-2xs font-bold uppercase tracking-wider text-ink-3">Needs an account</p><ul className="space-y-1.5 text-[13px] text-ink-3"><li>Messages & contacts</li><li>Devices / Link</li><li>Vault, Secrets</li><li>Server media libraries</li></ul></div>
      </div>
      <Button variant="primary" size="lg" block className="mt-8" onClick={done} data-testid="local-continue">Continue on this device</Button>
    </Frame>
  );
}

/** App lock (Locat #22): UI barrier only, not storage encryption. */
export function LockScreen({ onPreviewContinue }: { onPreviewContinue(): void }) {
  const { adapter, user } = useSession();
  const [code, setCode] = useState("");
  const [textMode, setTextMode] = useState(false);
  const [result, setResult] = useState<OperationResult | null>(null);
  const press = (d: string) => { setResult(null); setCode((c) => (c + d).slice(0, 128)); };
  const submit = async () => {
    if (code.length < 6) return;
    const res = await adapter.appLock.unlock(code);
    setResult(res);
    setCode("");
  };






  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-6 pt-safe pb-safe" data-testid="lock-screen">
      <Lock className="mb-4 size-7 text-ember" />
      <h1 className="text-xl font-extrabold">Locat is locked</h1>
      <p className="mt-1 text-sm text-ink-3">{user ? `Signed in as ${user.displayName}` : "Enter your app passcode"}</p>
      {textMode ? (
        <form className="my-6 w-full max-w-xs space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <TextField label="App passcode" reveal value={code} onChange={(e) => { setResult(null); setCode(e.target.value); }} autoFocus maxLength={128} data-testid="lock-text-input" />
          <Button type="submit" variant="primary" block disabled={code.length < 6} data-testid="lock-submit">Unlock</Button>
        </form>
      ) : (
        <>
      <div className="my-8 flex h-4 gap-3" aria-label={`${code.length} digits entered`}>{Array.from({ length: Math.max(6, Math.min(12, code.length)) }, (_, i) => <span key={i} className={cn("size-3 rounded-full transition-colors", i < code.length ? "bg-ember" : "bg-s3")} />)}</div>
      <div className="grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => <button key={d} onClick={() => press(d)} className="size-[72px] rounded-full bg-s1 text-2xl font-semibold hairline hover:bg-s2 active:bg-s3" data-testid={`lock-key-${d}`}>{d}</button>)}
        <button onClick={() => setCode(code.slice(0, -1))} aria-label="Delete digit" className="grid size-[72px] place-items-center rounded-full text-ink-2 hover:bg-s1"><Delete className="size-6" /></button>
        <button onClick={() => press("0")} className="size-[72px] rounded-full bg-s1 text-2xl font-semibold hairline hover:bg-s2" data-testid="lock-key-0">0</button>
        <button onClick={submit} disabled={code.length < 6} aria-label="Unlock" className="grid size-[72px] place-items-center rounded-full bg-ember text-ember-ink disabled:opacity-30" data-testid="lock-submit"><ArrowRight className="size-6" /></button>
      </div>
        </>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
        <button type="button" onClick={() => { setTextMode(!textMode); setCode(""); setResult(null); }} className="text-xs font-semibold text-ember hover:underline">
          {textMode ? "Use PIN keypad" : "Use alphanumeric passcode"}
        </button>
        {adapter.mode === "live" && user && (
          <button type="button" onClick={() => void adapter.auth.signOut()} className="text-xs font-semibold text-ink-3 hover:text-ink">
            Sign out
          </button>
        )}
      </div>
      <p className="mt-6 max-w-xs text-center text-xs text-ink-3">App lock is a UI privacy barrier on this device; it does not encrypt browser storage.</p>
      {result && <div className="w-full max-w-sm"><PendingNotice result={result} onContinue={onPreviewContinue} /></div>}
    </div>
  );
}

// Capture once before React StrictMode remounts. Never persist the launch ticket.
const hostRoute = location.pathname === "/server";
let launchTicket = hostRoute ? /^#host=([0-9a-f]{64})$/.exec(location.hash)?.[1] : undefined;
if (launchTicket) history.replaceState(history.state, "", "/server");

export function EntryFlow() {
  const [ticket,setTicket] = useState(launchTicket);
  const s = useSession();
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  useEffect(() => {
    if (s.adapter.mode !== "live") return;
    let active = true;
    void liveAdminApi.serverInfo().then(info => { if (active) setServerInfo(info); }).catch(() => {});
    return () => { active = false; };
  }, [s.adapter.mode]);
  const enterDemo = () => { if (s.adapter.mode !== "preview") return; s.setUser(FIXTURE_USER); s.setConnection({ ...s.connection, mode: "server", server: "connected", origin: s.connection.origin ?? FIXTURE_USER.serverOrigin }); s.setStage("app"); };
  const enterLocal = async () => { const result = await s.adapter.auth.enterLocalMode(); if (result.status !== "ok" || s.adapter.mode === "live") return; s.setUser(null); s.setConnection({ mode: "local-only", server: "not-configured", pendingOutbox: 0 }); s.setStage("app"); };
  if (ticket && s.adapter.mode === "live" && serverInfo?.hasAdmin === false) {
    const exit = () => {launchTicket=undefined;setTicket(undefined);s.setStage("login");};
    return <Frame step="Server setup"><HostSetup ticket={ticket} info={serverInfo} exit={exit}/></Frame>;
  }
  if (location.pathname === "/server-unavailable") return <Frame step="Locat Server"><Banner tone="warn" icon={ShieldAlert} title="Could not reach this host">Check the server and your connection. Reopen Locat Server from the tray when ready.</Banner><Button block onClick={()=>location.replace("/")}>Return to Locat</Button></Frame>;
  const home = () => s.setStage("welcome");
  switch (s.stage) {
    case "login": return <SignIn back={home} done={enterDemo} go={(x) => s.setStage(x)} serverInfo={serverInfo} />;
    case "register": return <Register back={home} done={enterDemo} go={(x) => s.setStage(x)} serverInfo={serverInfo} />;
    case "server": return <ServerSetup back={home} />;
    case "local-intro": return <LocalIntro back={home} done={enterLocal} />;
    case "locked": return <LockScreen onPreviewContinue={() => { if (s.adapter.mode === "preview") s.setStage("app"); }} />;
    default: return <Welcome go={(x) => s.setStage(x)} />;
  }
}
