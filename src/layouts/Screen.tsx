import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { ArrowLeft, Bell } from "lucide-react";
import { useSession } from "@/app/session";
import { useLocatNotifications } from "@/integration/useLocatNotifications";
import { Avatar } from "@/ui/Avatar";
import { IconButton } from "@/ui/Button";
import { Sheet } from "@/ui/Overlay";
import { cn } from "@/ui/util";

/**
 * Standard screen frame: sticky, safe-area-aware header + independently
 * scrolling body. `back` renders an explicit up-navigation (mirrors Android Back).
 */
export function Screen({ title, subtitle, back, actions, toolbar, children, className, bodyClassName, testId, bleed }: {
  title: ReactNode; subtitle?: ReactNode; back?: string; actions?: ReactNode; toolbar?: ReactNode; children: ReactNode;
  className?: string; bodyClassName?: string; testId?: string; bleed?: boolean;
}) {
  const nav = useNavigate();
  const user = useSession()?.user;
  const { notifications, dismiss } = useLocatNotifications(nav);
  const [notifOpen, setNotifOpen] = useState(false);
  return (
    <div className={cn("flex h-full min-h-0 flex-col", className)} data-testid={testId}>
      <header className="shrink-0 border-b border-line/60 bg-canvas/75 pt-safe backdrop-blur-2xl md:pt-0">
        <div className="flex min-h-16 flex-wrap items-center gap-3 px-4 py-2.5 md:min-h-[70px] md:flex-nowrap md:px-7">
          {back ? (
            <IconButton icon={ArrowLeft} label="Back" onClick={() => nav(back)} className="-ml-2" />
          ) : (
            user && (
              <button
                type="button"
                onClick={() => nav("/profile")}
                aria-label="Open profile"
                className="shrink-0 rounded-full ring-1 ring-line transition-transform active:scale-95 md:hidden"
              >
                <Avatar name={user.displayName || user.username || "Account"} src={user.avatarUrl} size={34} />
              </button>
            )
          )}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[21px] font-extrabold tracking-[-0.02em] md:text-[23px]">{title}</h1>
            {subtitle && <p className="truncate text-xs font-medium text-ink-3">{subtitle}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {user && (
              <button
                type="button"
                aria-label="Notifications"
                onClick={() => setNotifOpen(true)}
                className="relative grid size-9 place-items-center rounded-xl text-ink-2 transition-colors hover:bg-s2 hover:text-ink"
              >
                <Bell className="size-[19px]" aria-hidden />
                {notifications.length > 0 && (
                  <span className="absolute right-1.5 top-1.5 flex size-2 rounded-full bg-ember ring-2 ring-canvas" />
                )}
              </button>
            )}
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
          </div>
        </div>
        {toolbar && <div className="px-4 pb-3 md:px-7">{toolbar}</div>}
      </header>
      <div className={cn("animate-screen min-h-0 flex-1 overflow-y-auto overscroll-contain", !bleed && "px-4 pb-8 pt-5 md:px-7", bodyClassName)}>{children}</div>
      <Sheet open={notifOpen} onClose={() => setNotifOpen(false)} title="Notifications" size="sm">
        {!notifications.length ? (
          <p className="py-6 text-center text-sm text-ink-3">No new alerts.</p>
        ) : (
          <div className="space-y-2">
            <button type="button" className="w-full p-2 text-right text-sm font-semibold text-ink-2" onClick={()=>{dismiss(notifications.map(item=>item.id));setNotifOpen(false);}}>Clear all</button>
            {notifications.map((n) => (
              <div key={n.id} className="flex items-center gap-2"
                onTouchStart={e=>{if(e.touches.length===1){e.currentTarget.dataset.x=String(e.touches[0].clientX);e.currentTarget.dataset.y=String(e.touches[0].clientY);}}}
                onTouchEnd={e=>{const t=e.changedTouches[0],d=e.currentTarget.dataset;if(t&&Math.abs(t.clientX-Number(d.x))>75&&Math.abs(t.clientY-Number(d.y))<32){e.preventDefault();dismiss([n.id]);}delete d.x;delete d.y;}}>
              <button
                type="button"
                onClick={() => {
                  dismiss([n.id]);
                  setNotifOpen(false);
                  nav(n.route);
                }}
                className="flex w-full flex-col items-start gap-0.5 rounded-2xl bg-s2 p-3.5 text-left hairline transition-colors hover:bg-s3"
              >
                <span className="text-sm font-bold text-ink">{n.title}</span>
                <span className="text-xs text-ink-2">{n.body}</span>
              </button>
              <button type="button" aria-label={`Dismiss ${n.title}`} className="size-11 shrink-0 rounded-full text-lg hover:bg-s2" onClick={()=>dismiss([n.id])}>×</button>
              </div>
            ))}
          </div>
        )}
      </Sheet>
    </div>
  );
}

/** Readable max-width container for settings-like content on large windows. */
export const Readable = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn("mx-auto w-full max-w-3xl", className)}>{children}</div>;
