import {MatrixOwnerProvider} from './matrixOwner';
import { connectRealtime } from './realtimeConnection';
import { monitorConnection } from './connectionMonitor';
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LiveMediaProvider } from "./LiveMediaProvider";
import { useNavigate } from "react-router";
import { App } from "../App";
import { SessionProvider, type LiveSessionSnapshot } from "../app/SessionProvider";
import { PlayerProvider } from "../app/PlayerProvider";
import { previewAdapter } from "../fixtures/previewAdapter";
import { liveAuthApi, type AuthenticatedAccount } from "./liveAuthApi";
import { liveModuleAvailability } from "./liveModuleAvailability";
import { autoLockTimeoutMs, getAppLockStatus, removeAppLockPasscode, setAppLockPasscode, verifyAppLockPasscode } from "./appLock";
import { signInWithPasskey } from "./passkeyClient";
import type { LocatUiAdapter, PlatformInfo, SessionUserView } from "../contracts";

const origin = window.location.origin;
const disconnected = { mode: "server" as const, server: "disconnected" as const, origin, pendingOutbox: 0 };

function view(account: AuthenticatedAccount): SessionUserView {
  return { id: account.id, username: account.username, displayName: account.displayName, lcCode: account.lcCode ?? "", bio: account.bio ?? "", avatarUrl: account.avatarUrl, mfaEnabled: account.mfaEnabled === true, globalIdentity:account.globalIdentity, isAdmin: account.isAdmin === true, mustChangePassword: account.mustChangePassword === true, serverOrigin: origin };
}

async function loadSession(): Promise<LiveSessionSnapshot|null> {
  const result=await liveAuthApi.inspectSession();
  if(result.status==='unavailable')return null;
  return {authStatus:result.status,user:result.status==='ready'?view(result.user):null,connection:{...disconnected,server:'connected'}};
}

const standalone = window.location.origin === "https://offline.locat.invalid";
export function LiveLocatRoot({ platform }: { platform: PlatformInfo }) {
  const nav = useNavigate();
  const [session, setSession] = useState<LiveSessionSnapshot>(standalone ? {authStatus:"local",user:null,connection:{mode:"local-only",server:"not-configured",pendingOutbox:0}} : { authStatus: "loading", user: null, connection: disconnected });
  const [appLocked, setAppLocked] = useState(false);
  const [appLockRev, setAppLockRev] = useState(0);
  const sessionMode = useRef(session.authStatus);
  useEffect(() => { sessionMode.current = session.authStatus; }, [session.authStatus]);
  const refresh = useCallback(async () => { const snapshot=await loadSession();if(snapshot)setSession(snapshot);else setSession(old=>({...old,connection:{...old.connection,server:'unreachable'}})); }, []);
  useEffect(() => {
    if(standalone)return;
    let active = true;
    void loadSession().then(snapshot => { if (active && sessionMode.current !== "local") setSession(snapshot??{authStatus:"signedOut",user:null,connection:{...disconnected,server:"unreachable"}}); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (session.authStatus === "local") return;
    return monitorConnection(server => setSession(old => ({...old,connection:{...old.connection,server}})));
  }, [session.authStatus]);

  useEffect(() => {
    if(session.authStatus!=='ready')return;
    let active=true,pending=false;
    const stop=connectRealtime(realtime=>{
      setSession(old=>({...old,connection:{...old.connection,realtime}}));
      if(!pending&&(realtime==='connected'||realtime==='reconnecting')){
        pending=true;
        void loadSession().then(snapshot=>{if(active&&snapshot)setSession(old=>({...snapshot,connection:{...old.connection,server:'connected'}}));}).finally(()=>{pending=false;});
      }
    },()=>{
      if(active){active=false;setSession({authStatus:'signedOut',user:null,connection:{...disconnected,realtime:'session-expired'}});}
    });
    return()=>{active=false;stop();};
  },[session.authStatus,session.user?.id]);

  useEffect(() => {
    let active=true;
    const update=()=>{if(sessionMode.current==='ready')void loadSession().then(snapshot=>{if(active&&snapshot&&sessionMode.current==='ready')setSession(snapshot);});};
    window.addEventListener('locat-account-profile-updated',update);
    const lockNow = () => { if (session.user?.id && getAppLockStatus(session.user.id).configured) setAppLocked(true); };
    const lockChanged = () => { setAppLockRev(r => r + 1); };
    window.addEventListener('locat-app-lock-now', lockNow);
    window.addEventListener('locat-app-lock-changed', lockChanged);
    return()=>{active=false;window.removeEventListener('locat-account-profile-updated',update);window.removeEventListener('locat-app-lock-now', lockNow);window.removeEventListener('locat-app-lock-changed', lockChanged);};
  }, [session.user?.id]);

  const effectiveAppLocked = appLocked && session.authStatus === "ready" && !!session.user?.id &&
    getAppLockStatus(session.user.id).configured;

  useEffect(() => {
    const accountId = session.authStatus === "ready" ? session.user?.id ?? "" : "";
    if (!accountId) return;
    const cfg = getAppLockStatus(accountId);
    if (!cfg.configured) return;
    const timeout = autoLockTimeoutMs(cfg.autoLock);
    let timer: number | undefined;
    const arm = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (timeout !== null && timeout > 0) timer = window.setTimeout(() => setAppLocked(true), timeout);
    };
    const onVis = () => {
      if (document.visibilityState === "hidden" && cfg.autoLock === "immediate") setAppLocked(true);
    };
    arm();
    window.addEventListener("pointerdown", arm, { passive: true });
    window.addEventListener("keydown", arm, { passive: true });
    document.addEventListener("visibilitychange", onVis);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener("pointerdown", arm);
      window.removeEventListener("keydown", arm);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [session.authStatus, session.user?.id, appLockRev]);

  const adapter = useMemo<LocatUiAdapter>(() => ({
    ...previewAdapter,
    mode: "live",
    moduleAvailability: (id, ctx) => {
      if (ctx.connection.mode === "local-only") return ["home", "cinema", "music", "equalizer", "photos", "search", "modules", "settings", "offline", "diagnostics", "gallery"].includes(id) ? { availability: "available" } : { availability: "offline", reason: "Requires an authenticated account and live backend integration" };
      if (id === "remote") return { availability: "beta", reason: "Paired viewing and preview pointers. Native input control is unavailable." };
      if (id === "devices") return { availability: "beta", reason: "Browser key proof, pairing and encrypted Link payloads; native acceptance pending" };
      if (id === "messages") return { availability: "beta", reason: "Live contacts; private messaging awaits verified E2EE" };
      if (["vault", "secrets"].includes(id)) return { availability: "beta", reason: "Experimental client-encrypted private storage; native storage and independent review pending" };
      if (["home", "cinema", "music", "equalizer", "photos", "search", "modules", "diagnostics", "offline", "gallery", "files", "share", "calendar", "automate", "workspace", "extensions"].includes(id)) return { availability: "available" };
      if (id === "admin" || id === "hub") {
        if (!ctx.authenticated) return { availability: "locked", reason: "Sign in to Locat" };
        return ctx.isAdmin ? { availability: "available" } : { availability: "admin-only", reason: "Administrator access required" };
      }
      if (id !== "settings" && id !== "profile" && id !== "home") return { availability: "planned", reason: "Live backend module not yet implemented" };
      return liveModuleAvailability(id, ctx);
    },
    auth: {
      ...previewAdapter.auth,
      signIn: async (input) => {
        const result = await liveAuthApi.signIn(input);
        if (result.status === "ok") {
          const snapshot = await loadSession();
          if (snapshot?.authStatus !== "ready" || !snapshot.user) {
            return { status: "error", code: "SESSION_UNAVAILABLE", message: "Sign-in succeeded but this browser could not open the session. Check the server address and cookie settings." };
          }
          if (input.adminOnly && !snapshot.user.isAdmin) {
            return { status: "error", code: "ADMIN_REQUIRED", message: "This session does not have administrator access." };
          }
          // Commit session and route together so the index redirect cannot win the race.
          startTransition(() => {
            nav(input.adminOnly ? "/admin" : "/home", { replace: true });
            setSession(snapshot);
          });
        }
        return result;
      },
      signInWithPasskey: async (input) => {
        const result = await signInWithPasskey(input);
        if (result.status === "ok") {
          const snapshot = await loadSession();
          if (snapshot?.authStatus !== "ready" || !snapshot.user) {
            return { status: "error", code: "SESSION_UNAVAILABLE", message: "Passkey sign-in succeeded but this browser could not open the session." };
          }
          startTransition(() => {
            nav(input?.adminOnly ? "/admin" : "/home", { replace: true });
            setSession(snapshot);
          });
        }
        return result;
      },
      register: async (input) => {
        const created = await liveAuthApi.register(input);
        if (created.status !== "ok") return created;
        if (created.value.pendingApproval) {
          return { status: "error", code: "PENDING_APPROVAL", message: "Account created and awaiting administrator approval. Once allowed, you can sign in." };
        }
        const signedIn = await liveAuthApi.signIn({ username: input.username, password: input.password });
        if (signedIn.status === "ok") { await refresh(); nav("/home"); }
        return signedIn;
      },
      enterLocalMode: async () => {
        sessionMode.current = "local";
        nav("/home");
        setSession({ authStatus: "local", user: null, connection: { mode: "local-only", server: "not-configured", pendingOutbox: 0 } });
        return { status: "ok", value: undefined };
      },
      signOut: async () => {
        if (sessionMode.current === "local") {
          if(standalone){window.location.href="locat-action://modes";return {status:"ok",value:undefined};}
          setSession({ authStatus: "signedOut", user: null, connection: disconnected });
          return { status: "ok", value: undefined };
        }
        const result = await liveAuthApi.signOut();
        if (result.status === "ok") { await refresh(); nav("/home"); }
        return result;
      },
      savedAccounts: () => [],
    },
    appLock: {
      unlock: async (passcode) => {
        const accountId = session.user?.id ?? "";
        const res = await verifyAppLockPasscode(accountId, passcode);
        if (res.status === "ok") setAppLocked(false);
        return res;
      },
      setPasscode: async (passcode) => {
        const res = await setAppLockPasscode(session.user?.id ?? "", passcode);
        if (res.status === "ok") setAppLockRev(r => r + 1);
        return res;
      },
      removeLock: async (passcode) => {
        const res = await removeAppLockPasscode(session.user?.id ?? "", passcode);
        if (res.status === "ok") { setAppLocked(false); setAppLockRev(r => r + 1); }
        return res;
      },
    },
  }), [nav, refresh, session.user?.id]);

  return <SessionProvider key={session.authStatus === "local" ? "local-device" : session.user?.id ?? "signed-out"} adapter={adapter} initialUser={null} initialConnection={disconnected} platform={platform} liveSession={{ ...session, appLocked: effectiveAppLocked }}>
    <MatrixOwnerProvider accountId={session.authStatus==='ready'&&!effectiveAppLocked?(session.user?.id??''):''}><LiveMediaProvider key={session.user?.id ?? (session.authStatus === "local" ? "local-device" : "signed-out")}><PlayerProvider><App /></PlayerProvider></LiveMediaProvider></MatrixOwnerProvider>
  </SessionProvider>;
}
