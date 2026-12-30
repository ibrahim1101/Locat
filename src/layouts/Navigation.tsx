import {useShortcuts} from '../integration/useShortcuts';
import {useState} from 'react';
import {Sheet,Button} from '@/ui';
import { NavLink, useLocation, useNavigate } from "react-router";
import { ChevronsLeft, Command, Home, LayoutGrid, MessageCircle, Clapperboard, ShieldCheck } from "lucide-react";
import { CATEGORY_LABEL, MODULES, type ModuleCategory, type ModuleDef } from "@/app/registry";
import { useSession } from "@/app/session";
import { AvailabilityBadge, Avatar, Kbd, LocatMark, LocatWordmark, cn } from "@/ui";

const ORDER: ModuleCategory[] = ["core", "media", "connect", "protect", "organize", "system"];
const HIDDEN_FROM_SIDEBAR = new Set(["profile", "modules", "settings", "gallery"]);

function SideItem({ m, rail }: { m: ModuleDef; rail: boolean }) {
  const { availability } = useSession();
  const a = availability(m.id);
  const I = m.icon;
  return (
    <NavLink to={m.route} data-testid={`nav-${m.id}`} title={rail ? `${m.name}${a.reason ? ` — ${a.reason}` : ""}` : a.reason}
      className={({ isActive }) => cn("group relative flex h-9 items-center gap-3 rounded-xl px-2.5 text-[13px] font-medium transition-all duration-150",
        isActive ? "bg-s2/95 font-semibold text-ink shadow-[inset_0_1px_0_rgb(var(--specular)/0.06),inset_0_0_0_1px_rgb(var(--line-strong)/0.7)]" : "text-ink-2 hover:bg-s1/80 hover:text-ink", rail && "justify-center px-0", (a.availability === "planned" || a.availability === "admin-only" || a.availability === "offline") && "opacity-60 hover:opacity-85")}>
      {({ isActive }) => (<>
        {isActive && <span className="absolute -left-3 h-5 w-[3px] rounded-r-full bg-ember shadow-[0_0_10px_rgb(var(--ember)/0.8)]" aria-hidden />}
        <I className={cn("size-[17px] shrink-0 transition-colors", isActive ? "text-ember" : "text-ink-3 group-hover:text-ink-2")} aria-hidden />
        {!rail && <span className="flex-1 truncate">{m.name}</span>}
        {!rail && a.availability !== "available" && a.availability !== "beta" && <AvailabilityBadge value={a.availability} />}
      </>)}
    </NavLink>
  );
}

/** Desktop / tablet navigation. Full sidebar ≥1100px, icon rail 768–1099px. */
export function Sidebar({ rail, onToggle, onCommand }: { rail: boolean; onToggle(): void; onCommand(): void }) {
  const { user, connection } = useSession();
  const nav = useNavigate();
  const online = connection.mode === "server" && connection.server === "connected";
  return (
    <nav aria-label="Primary" className={cn("relative flex h-full shrink-0 flex-col border-r border-line/80 bg-s1/65 backdrop-blur-2xl transition-[width] duration-200", rail ? "w-[76px]" : "w-[256px]")}>
      <div className={cn("flex h-[70px] items-center px-4", rail && "justify-center px-0")}>
        {rail ? <LocatMark size={30} /> : <LocatWordmark />}
      </div>
      <div className="px-3 pb-3">
        <button onClick={onCommand} data-testid="open-command-palette" className={cn("group flex h-10 w-full items-center gap-2.5 rounded-xl bg-s2/80 px-3 text-[13px] text-ink-3 hairline transition-all hover:bg-s3/80 hover:text-ink", rail && "justify-center px-0")} aria-label="Search and jump (Ctrl+K)">
          <Command className="size-4 text-ink-3 transition-colors group-hover:text-ember" />{!rail && <><span className="flex-1 text-left">Jump to…</span><Kbd>Ctrl K</Kbd></>}
        </button>
      </div>
      <div className="no-scrollbar flex-1 overflow-y-auto px-3 pb-3">
        {ORDER.map((cat) => (
          <div key={cat} className="mt-4 first:mt-1">
            {!rail ? <p className="mb-1.5 px-2.5 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-3/90">{CATEGORY_LABEL[cat]}</p> : <div className="mx-auto mb-2 h-px w-6 bg-line" />}
            <div className="flex flex-col gap-0.5">{MODULES.filter((m) => m.category === cat && !HIDDEN_FROM_SIDEBAR.has(m.id)).map((m) => <SideItem key={m.id} m={m} rail={rail} />)}</div>
          </div>
        ))}
      </div>
      <div className="border-t border-line/80 p-3">
        <button onClick={() => nav("/profile")} data-testid="sidebar-account" className={cn("flex w-full items-center gap-3 rounded-xl p-2 text-left transition-all duration-200 hover:bg-s2/90 active:scale-[0.98]", rail && "justify-center p-1")}>
          <Avatar name={user?.displayName ?? "Local device"} size={36} presence={online ? "online" : user ? "offline" : undefined} />
          {!rail && <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5"><span className="truncate text-[13px] font-bold">{user?.displayName ?? "Local device"}</span>{user?.isAdmin && <span className="shrink-0 rounded bg-ember/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-ember">Admin</span>}</span><span className="block truncate font-mono text-2xs text-ink-3">{user?.lcCode || (connection.mode === "local-only" ? "Local only" : "No account")}</span></span>}
        </button>
        <button onClick={onToggle} aria-label={rail ? "Expand sidebar" : "Collapse sidebar"} className="mt-1 flex h-8 w-full items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-s2/80 hover:text-ink">
          <ChevronsLeft className={cn("size-4 transition-transform duration-200", rail && "rotate-180")} />
        </button>
      </div>
    </nav>
  );
}

const MEDIA = ["/cinema", "/music", "/photos"];
/** Android / phone bottom navigation: 5 destinations, 64px + system inset. */
export function MobileNav({ lastMedia }: { lastMedia: string }) {
  const { pathname } = useLocation();
  const { connection,user } = useSession();
  const {prefs,change,hold}=useShortcuts(user?.id);
  const [quick,show]=useState(false);
  const nav=useNavigate();
  const items = [
    { to: "/messages", label: "Chats", icon: MessageCircle, match: (p: string) => p.startsWith("/messages") },
    { to: lastMedia, label: "Media", icon: Clapperboard, match: (p: string) => MEDIA.some((m) => p.startsWith(m)) },
    { to: "/home", label: "Home", icon: Home, match: (p: string) => p === "/home" },
    { to: "/vault", label: "Vault", icon: ShieldCheck, match: (p: string) => p.startsWith("/vault") },
    { to: "/modules", label: "More", icon: LayoutGrid, match: (p: string) => !["/messages", "/home", "/vault", ...MEDIA].some((m) => p.startsWith(m)) },
  ];
  return (
    <><Sheet open={quick} onClose={()=>show(false)} title="Favourites" size="sm"><div className="space-y-2">
    {!Object.values(prefs).includes('star')&&<p className="text-sm text-ink-2">Hold a module on the sphere to favourite it.</p>}
    {MODULES.filter(m=>prefs[m.id]==='star').map(m=><Button key={m.id} block icon={m.icon} onClick={()=>{show(false);nav(m.route);}}>{m.name}</Button>)}
    {MODULES.filter(m=>prefs[m.id]==='hidden').map(m=><Button key={m.id} block variant="ghost" onClick={()=>change(m.id,'')}>Restore {m.name}</Button>)}
    </div></Sheet><nav aria-label="Primary" className="pointer-events-none shrink-0 px-3 pb-safe pt-1">
      <div className="floating-dock pointer-events-auto mx-auto mb-2 flex h-[62px] max-w-md items-center justify-around rounded-full px-2">
        {items.map((it) => {
          const on = it.match(pathname); const I = it.icon;
          return (
            <NavLink {...(it.label==='Home'?hold(()=>show(true)): {})} draggable={false} key={it.label} to={it.to} data-testid={`tab-${it.label.toLowerCase()}`} aria-current={on ? "page" : undefined} className="group flex flex-1 flex-col items-center justify-center gap-0.5 py-1">
              <span className={cn("relative grid h-8 w-12 place-items-center rounded-full transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-active:scale-90", on ? "bg-ember text-ember-ink shadow-ember scale-105" : "text-ink-3 group-hover:text-ink")}>
                <I className="size-[19px]" aria-hidden />
                {it.label === "Chats" && connection.pendingOutbox > 0 && <span className="absolute right-2 top-1 size-2 rounded-full bg-warn ring-2 ring-canvas" aria-label="Pending messages" />}
              </span>
              <span className={cn("text-[10px] font-semibold tracking-tight transition-colors duration-200", on ? "text-ink" : "text-ink-3")}>{it.label}</span>
            </NavLink>
          );
        })}
      </div>
    </nav></>
  );
}
