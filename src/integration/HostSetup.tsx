import { useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, ServerCog, ShieldCheck } from "lucide-react";
import { Banner, Button, TextField } from "../ui";
import { useSession } from "../app/session";
import { liveAdminApi, type ServerInfo } from "./liveAdminApi";

const policies = [
  ["closed", "Only people I add", "Create accounts yourself in Administration."],
  ["invite", "Invitation only", "Share limited-use invitations with people you trust."],
  ["approval", "Review requests", "People can register, but need your approval to sign in."],
] as const;

export function HostSetup({ info, ticket, exit }: { info: ServerInfo; ticket: string; exit(): void }) {
  const { adapter } = useSession();
  const [step, setStep] = useState(0);
  const [serverName, setName] = useState(info.serverName);
  const [username, setUsername] = useState("");
  const [displayName, setDisplay] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [policy, setPolicy] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const minimum = Math.max(info.minPasswordLength, 12);
  const handle = username.trim().replace(/^@/, "").toLowerCase();
  const steps = ["Name your server", "Create your administrator", "Choose who can join", "Review your server"];
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!serverName.trim()) return setError("Give this server a name.");
    if (step === 1) {
      if (!/^[a-z0-9_]{3,32}$/.test(handle)) return setError("Use 3–32 letters, numbers or underscores.");
      if (!password.trim() || password.length < minimum) return setError("Use at least " + minimum + " characters.");
      if (password !== confirm) return setError("The passwords do not match.");
    }
    if (step < 3) { setStep(step + 1); return; }
    setBusy(true);
    let created = false;
    try {
      await liveAdminApi.setup({ticket, username:handle, displayName, password, serverName, registrationMode:policies[policy][0]});
      created = true;
      setConfirm(""); setPassword("");
      const result = await adapter.auth.signIn({username:handle,password,adminOnly:true,serverOrigin:location.origin});
      if (result.status !== "ok") setStep(4);
    } catch (e) {
      if (created) setStep(4);
      else setError(e instanceof Error ? e.message : "Could not complete setup. Check the connection.");
    } finally { setBusy(false); }
  };
  if (step === 4) return <><Banner tone="info" icon={CheckCircle2} title="Administrator created">Sign in as @{handle} to open Administration.</Banner><Button block onClick={exit}>Sign in</Button></>;
  return <form onSubmit={submit} className="space-y-5" data-testid="host-setup">
    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ember"><ServerCog className="size-4"/>Locat Server · {step+1} of 4</div>
    <div aria-hidden className="flex gap-1.5">{steps.map((s,i)=><span key={s} className={"h-1 flex-1 rounded-full "+(i<=step?"bg-ember":"bg-s2")}/>)}</div>
    <h1 className="text-2xl font-extrabold tracking-tight">{steps[step]}</h1>
    {step===0 && <>
      <p className="text-sm text-ink-2">This name appears when people connect. Each server has its own accounts and settings.</p>
      <TextField label="Server name" maxLength={60} value={serverName} onChange={e=>setName(e.target.value)} required/>
      <Banner icon={ShieldCheck} tone="info" title="Private setup">This link expires after 15 minutes. Setup does not publish your server to the internet.</Banner>
    </>}
    {step===1 && <>
      <TextField label="Administrator username" autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} required/>
      <TextField label="Display name (optional)" maxLength={80} value={displayName} onChange={e=>setDisplay(e.target.value)}/>
      <TextField label="New password" autoComplete="new-password" reveal maxLength={256} value={password} onChange={e=>setPassword(e.target.value)} required/>
      <p className="text-xs text-ink-3">At least {minimum} characters. Use a unique passphrase.</p>
      <TextField label="Confirm password" reveal autoComplete="new-password" maxLength={256} value={confirm} onChange={e=>setConfirm(e.target.value)} required/>
    </>}
    {step===2 && <fieldset className="space-y-3">{policies.map(([value,title,description],i)=><label key={value} className={"flex cursor-pointer gap-3 rounded-2xl p-4 ring-1 "+(i===policy?"bg-ember/10 ring-ember":"bg-s1 ring-line")}>
      <input type="radio" name="registration" value={value} checked={i===policy} onChange={()=>setPolicy(i)} className="accent-ember"/>
      <span><strong className="block text-sm">{title}</strong><span className="text-xs text-ink-2">{description}</span></span>
    </label>)}</fieldset>}
    {step===3 && <>
      <dl className="divide-y divide-line rounded-2xl bg-s1 px-4 hairline">{[["Server",serverName],["Administrator","@"+handle],["Access",policies[policy][1]]].map(([k,v])=><div key={k} className="flex justify-between gap-4 py-3 text-sm"><dt className="text-ink-3">{k}</dt><dd className="min-w-0 break-words text-right font-semibold">{v}</dd></div>)}</dl>
      <p className="text-sm text-ink-2">Next, manage users, invitations, media jobs and backups from Administration.</p>
    </>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <Button type="submit" block size="lg" variant="primary" icon={ArrowRight} loading={busy}>{step===3?"Create server administrator":"Continue"}</Button>
    <Button type="button" block variant="ghost" disabled={busy} onClick={()=>{setError("");if(step)setStep(step-1);else exit();}}>{step?"Previous step":"Return to sign in"}</Button>
  </form>;
}
