import {LibraryReview,ServerMatches} from "./LibraryReview";
import {useShortcuts} from './useShortcuts';
import {Sheet} from '../ui';
import { useRef, useState } from "react";
import { Link } from "react-router";
import {
  ArrowRight,
  ArrowUpRight,
  Clapperboard,
  CloudOff,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Music2,
  Play,
  Search as SearchIcon,
  Server,
  ShieldCheck,
  Smartphone,
  Wifi,
} from "lucide-react";
import { MODULES, type ModuleDef } from "../app/registry";
import { useSession } from "../app/session";
import { Screen } from "../layouts/Screen";
import { AvailabilityBadge, Badge, Button, SearchField, StateView, cn, formatBytes } from "../ui";
import { openLocatTour } from "./LocatQuickTour";
import { useLiveMedia } from "./liveMedia";
import type { LocalMediaKind } from "./localMediaStore";

function greeting() {
  const hour = new Date().getHours();
  if (hour < 5) return "Good night";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function kindMeta(kind: LocalMediaKind) {
  if (kind === "video") return { label: "Cinema", icon: Clapperboard, route: "/cinema", tint: "from-ember/25 via-s2 to-s1" };
  if (kind === "audio") return { label: "Music", icon: Music2, route: "/music", tint: "from-info/20 via-s2 to-s1" };
  return { label: "Photos", icon: ImageIcon, route: "/photos", tint: "from-ok/20 via-s2 to-s1" };
}

function statusIconTone(availability: string) {
  if (availability === "available") return "bg-ok/12 text-ok shadow-[inset_0_0_0_1px_rgb(var(--ok)/0.22)]";
  if (availability === "beta") return "bg-ember/14 text-ember shadow-[inset_0_0_0_1px_rgb(var(--ember)/0.25)]";
  if (availability === "experimental") return "bg-warn/12 text-warn shadow-[inset_0_0_0_1px_rgb(var(--warn)/0.24)]";
  if (availability === "planned") return "bg-planned/12 text-planned shadow-[inset_0_0_0_1px_rgb(var(--planned)/0.22)]";
  return "bg-s3 text-ink-3 shadow-[inset_0_0_0_1px_rgb(var(--line-strong)/0.45)]";
}

function ModuleTile({ module, status }: { module: ModuleDef; status: { availability: Parameters<typeof AvailabilityBadge>[0]["value"]; reason?: string } }) {
  const Icon = module.icon;
  return (
    <Link
      to={module.route}
      className={cn(
        "group relative flex flex-col justify-between overflow-hidden rounded-2xl p-5 surface-card surface-card-interactive",
        status.availability === "planned" && "opacity-75 hover:opacity-100",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl transition-transform duration-200 group-hover:scale-105", statusIconTone(status.availability))}>
          <Icon className="size-5" aria-hidden />
        </span>
        <AvailabilityBadge value={status.availability} />
      </div>
      <div className="mt-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[15px] font-bold tracking-tight text-ink">{module.name}</h3>
          <ArrowUpRight className="size-4 shrink-0 text-ink-3 opacity-0 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ember group-hover:opacity-100" aria-hidden />
        </div>
        <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-ink-2">
          {module.tagline}
        </p>
        {status.reason && (
          <p className="mt-2.5 truncate text-[11px] font-medium text-ink-3">{status.reason}</p>
        )}
      </div>
    </Link>
  );
}

export function LiveOverview({ kind }: { kind: "home" | "search" | "modules" }) {
  const { user, connection, availability } = useSession();
  const { items } = useLiveMedia();
  const [query, setQuery] = useState("");
  const [sphereRot, setSphereRot] = useState({ yaw: 0.2, pitch: -0.15 });
  const dragRef = useRef<{ active: boolean; x: number; y: number; moved: boolean }>({ active: false, x: 0, y: 0, moved: false });

  const {prefs,change,hold}=useShortcuts(user?.id);
  const [selected,select]=useState<ModuleDef|null>(null);
  const visibleModules = MODULES.filter((module) => !["gallery", "profile"].includes(module.id) && (kind!=="home"||prefs[module.id]!=="hidden"));
  const online = connection.mode === "server" && connection.server === "connected";
  const videoCount = items.filter((item) => item.kind === "video").length;
  const audioCount = items.filter((item) => item.kind === "audio").length;
  const photoCount = items.filter((item) => item.kind === "photo").length;

  if (kind === "search") {
    const q = query.trim().toLowerCase();
    const matchedMedia = items.filter((item) => !q || item.name.toLowerCase().includes(q) || item.album.toLowerCase().includes(q) || item.tags?.some(t=>t.toLowerCase().includes(q)));
    const matchedModules = q ? visibleModules.filter((m) => `${m.name} ${m.tagline} ${m.keywords ?? ""}`.toLowerCase().includes(q)) : [];
    return (
      <Screen
        title="Search"
        subtitle="Your media and Locat modules"
        toolbar={<SearchField value={query} onChange={setQuery} placeholder="Search your imported media" autoFocus />}
      >
        <div className="mx-auto max-w-5xl space-y-8">
          {online&&user&&q&&<ServerMatches account={user.id} key={user.id+q} q={q}/>}
          {!q&&<LibraryReview key={user?.id} items={items}/> }
          {matchedModules.length > 0 && (
            <section className="space-y-3 animate-rise">
              <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-ink-3">Modules</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {matchedModules.map((module) => (
                  <ModuleTile key={module.id} module={module} status={availability(module.id)} />
                ))}
              </div>
            </section>
          )}
          <section className="space-y-3 animate-rise">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-ink-3">
                Media ({matchedMedia.length})
              </h2>
            </div>
            {matchedMedia.length ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {matchedMedia.map((item) => {
                  const meta = kindMeta(item.kind);
                  const Icon = meta.icon;
                  return (
                    <Link
                      key={item.id}
                      to={meta.route}
                      className="group flex items-center gap-3.5 rounded-2xl p-4 surface-card surface-card-interactive"
                    >
                      <span className={cn("grid size-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-ink", meta.tint)}>
                        <Icon className="size-5 text-ember" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <h3 className="truncate text-sm font-bold text-ink">{item.name}</h3>
                        <p className="mt-0.5 truncate text-xs text-ink-3">
                          {item.kind} · {item.album} · {formatBytes(item.size)}
                        </p>
                      </span>
                      <ArrowRight className="size-4 shrink-0 text-ink-3 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:text-ember group-hover:opacity-100" aria-hidden />
                    </Link>
                  );
                })}
              </div>
            ) : (
              <StateView
                kind="empty"
                title="No matches"
                body="Search covers imported and server media available in this session."
              />
            )}
          </section>
        </div>
      </Screen>
    );
  }

  if (kind === "modules") {
    const setupLinks = [
      { to: "/profile", name: "Profile", subtitle: user ? `@${user.username}` : "Account profile", icon: ShieldCheck },
      { to: "/settings", name: "Settings", subtitle: "Theme, messaging, 2FA, passkeys & lock", icon: Layers },
      { to: "/spaces", name: "Private Spaces", subtitle: "Separate encrypted file stores on this device", icon: ShieldCheck },
      { to: "/devices", name: "Devices & Pairing", subtitle: "Manage linked devices", icon: Smartphone },
      { to: "/offline", name: "Offline, LAN & QR", subtitle: "Local discovery, QR join & Wake-on-LAN", icon: Wifi },
      ...(user?.isAdmin ? [{ to: "/admin", name: "Server Admin", subtitle: "Users, libraries & invitations", icon: Server }] : []),
      { to: "/diagnostics", name: "Diagnostics", subtitle: "Server health & logs", icon: HardDrive },
      { to: "/hub", name: "Hub & About", subtitle: "System overview", icon: CloudOff },
    ];
    return (
      <Screen title="More" subtitle="Locat setup, settings & server tools" testId="more-screen">
        <div className="mx-auto max-w-2xl space-y-2.5">
          <button type="button" onClick={openLocatTour} className="flex w-full items-center gap-3.5 rounded-2xl p-4 text-left surface-card surface-card-interactive">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-ok/14 text-ok"><Play className="size-5" aria-hidden /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-ink">Start App Tour</span><span className="block truncate text-xs text-ink-3">Quick 4-step walkthrough of Locat</span></span>
            <ArrowRight className="size-4 shrink-0 text-ink-3" aria-hidden />
          </button>
          {setupLinks.map((item) => {
            const Icon = item.icon;
            return (
              <Link key={item.to} to={item.to} className="flex items-center gap-3.5 rounded-2xl p-4 surface-card surface-card-interactive">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-ember/14 text-ember">
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-ink">{item.name}</span>
                  <span className="block truncate text-xs text-ink-3">{item.subtitle}</span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-ink-3" aria-hidden />
              </Link>
            );
          })}
        </div>
      </Screen>
    );
  }

  // HOME — interactive draggable 3D Fibonacci sphere
  const sphereCount = visibleModules.length;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const cosY = Math.cos(sphereRot.yaw);
  const sinY = Math.sin(sphereRot.yaw);
  const cosP = Math.cos(sphereRot.pitch);
  const sinP = Math.sin(sphereRot.pitch);
  const sphereRadius = Math.max(85,Math.min(147,(window.innerWidth-112)/2));

  const sphereNodes = visibleModules.map((module, index) => {
    const y0 = 1 - (index / Math.max(1, sphereCount - 1)) * 2;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const theta = goldenAngle * index + 0.23*Math.sin(index*17.1);
    const x0 = Math.cos(theta) * r0;
    const z0 = Math.sin(theta) * r0;
    // Rotate around Y (yaw), then X (pitch)
    const x1 = x0 * cosY - z0 * sinY;
    const z1 = x0 * sinY + z0 * cosY;
    const y2 = y0 * cosP - z1 * sinP;
    const z2 = y0 * sinP + z1 * cosP;
    const depth = (z2 + 1) / 2; // 0 (back) .. 1 (front)
    const scale = 0.72 + depth * 0.32;
    const opacity = 1;
    return { module, x: x1 * sphereRadius, y: y2 * 154, z: z2, scale, opacity, zIndex: Math.round(depth * 100), interactive: true };
  }).filter(node=>node.z>0).sort((a,b)=>b.z-a.z).reduce<Array<{module:ModuleDef;x:number;y:number;z:number;scale:number;opacity:number;zIndex:number;interactive:boolean}>>((kept,node)=>{
    if(!kept.some(n=>Math.abs(n.x-node.x)<82&&Math.abs(n.y-node.y)<74))kept.push(node);
    return kept;
  },[]);

  return (
    <Screen
      title={`${greeting()}${user ? `, ${user.displayName.split(" ")[0]}` : ""}`}
      subtitle={online ? "Server online" : connection.mode === "local-only" ? "Local device" : "Offline"}
      testId="home-screen"
      actions={
        <Link to="/search">
          <Button variant="secondary" size="sm" icon={SearchIcon}>Search</Button>
        </Link>
      }
    >
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-full px-4 py-2.5 surface-card">
          <div className="flex items-center gap-2">
            <Badge tone={online ? "ok" : connection.mode === "local-only" ? "neutral" : "warn"} dot>
              {online ? "Online" : connection.mode === "local-only" ? "Local" : "Offline"}
            </Badge>
            <span className="text-xs text-ink-3">{videoCount} videos · {audioCount} tracks · {photoCount} photos</span>
          </div>
          {user?.lcCode && <span className="font-mono text-xs text-ink-3">{user.lcCode}</span>}
        </div>

        <div
          onPointerDown={(e) => {
            dragRef.current = { active: true, x: e.clientX, y: e.clientY, moved: false };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current.active) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
            dragRef.current.x = e.clientX;
            dragRef.current.y = e.clientY;
            setSphereRot((prev) => ({ yaw: prev.yaw + dx * 0.008, pitch: Math.max(-1.3, Math.min(1.3, prev.pitch - dy * 0.008)) }));
          }}
          onPointerUp={() => { dragRef.current.active = false; }}
          onPointerCancel={() => { dragRef.current.active = false; }}
          className="relative mx-auto flex h-[360px] w-full max-w-[380px] select-none items-center justify-center touch-none sm:h-[390px]"
          style={{
            background: "radial-gradient(circle at 50% 45%, rgb(var(--ember)/0.14), transparent 68%)",
          }}
        >
          {sphereNodes.map(({ module, x, y, scale, opacity, zIndex, interactive }) => {
            const Icon = module.icon;
            const st = availability(module.id);
            return (
              <Link
                key={module.id}
                to={module.route}
                {...hold(()=>select(module))} draggable={false}
                onClick={(e) => { if (dragRef.current.moved || !interactive) e.preventDefault(); }}
                style={{
                  transform: `translate(-50%, -50%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(2)})`,
                  opacity,
                  zIndex,
                  pointerEvents: interactive ? "auto" : "none",
                }}
                className={cn(
                  "group absolute left-1/2 top-1/2 flex w-20 flex-col items-center gap-1 text-center transition-opacity duration-150",
                  st.availability === "planned" && "opacity-55",
                )}
              >
                <span
                  className={cn(
                    "grid size-11 place-items-center rounded-full bg-[#16161b] shadow-[0_8px_20px_-4px_rgba(0,0,0,0.95)] ring-1 ring-white/10 transition-shadow duration-200 group-hover:shadow-ember",
                    statusIconTone(st.availability),
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="max-w-[78px] truncate whitespace-nowrap rounded-full bg-s2 px-2 py-0.5 text-[10px] font-bold tracking-tight text-ink ring-1 ring-white/10">
                  {module.name}
                </span>
              </Link>
            );
          })}
        </div>
        <p className="text-center text-[11px] text-ink-3">Drag to rotate · Hold for options</p>
        <Sheet open={!!selected} title={selected?.name??"Module"} onClose={()=>select(null)} size="sm">{selected&&<div className="space-y-3">
          <Button block onClick={()=>{change(selected.id,prefs[selected.id]==="star"?"":"star");select(null);}}>{prefs[selected.id]==="star"?"Unfavourite":"Favourite"}</Button>
          <Button block onClick={()=>{change(selected.id,"hidden");select(null);}}>Disable on Home</Button>
          <p className="text-xs text-ink-2">Hold Home to restore hidden shortcuts. Access through More stays enabled.</p>
        </div>}</Sheet>
      </div>
    </Screen>
  );
}
