import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "../app/session";
import { accountRequest } from "./accountRequest";

export type LocatNotification = {
  id: string;
  title: string;
  body: string;
  route: string;
  createdAt: number;
};

declare global {
  interface Window {
    LocatNotify?: { show(title: string, body: string, route: string): void };
  }
}

// Keep only IDs, never notification bodies. Scope dismissals to this account and tab.
const fallback = new Map<string, string[]>();
function readIds(key: string) {
  try { return new Set<string>(JSON.parse(sessionStorage.getItem(key) || "[]")); }
  catch { return new Set<string>(fallback.get(key)); }
}
function saveIds(key: string, ids: Set<string>) {
  try { sessionStorage.setItem(key, JSON.stringify([...ids].slice(-300))); }
  catch { fallback.set(key, [...ids].slice(-300)); }
}

export function useLocatNotifications(onNavigate?: (route: string) => void) {
  const session = useSession();
  const user = session?.user;
  const adapterMode = session?.adapter?.mode;
  const connMode = session?.connection?.mode;
  const [items, setItems] = useState<LocatNotification[]>([]);
  const scope = "locat:alerts:" + (user?.id ?? "guest");
  const [owner, setOwner] = useState(scope);
  const generation = useRef(0);
  const dismiss = (ids: string[]) => {
    const hidden = readIds(scope);
    for (const id of ids) hidden.add(id);
    saveIds(scope, hidden);
    setItems(old => old.filter(item => !hidden.has(item.id)));
  };

  const pushNative = useCallback(
    (item: LocatNotification) => {
      if (typeof window === "undefined") return;
      if (window.LocatNotify?.show) {
        try {
          window.LocatNotify.show(item.title, item.body, item.route);
          return;
        } catch {
          /* ignore */
        }
      }
      if ("Notification" in window && Notification.permission === "granted") {
        try {
          const n = new Notification(item.title, { body: item.body });
          n.onclick = () => {
            window.focus();
            onNavigate?.(item.route);
            n.close();
          };
        } catch {
          /* ignore */
        }
      }
    },
    [onNavigate]
  );

  const poll = useCallback(async () => {
    if (!user || adapterMode !== "live" || connMode === "local-only") return;
    try {
      const current = ++generation.current;
      const next: LocatNotification[] = [];
      const [contactsRes, callsRes, transfersRes] = await Promise.all([
        accountRequest("/api/contacts", user.id).catch(() => null),
        accountRequest("/api/calls", user.id).catch(() => null),
        accountRequest("/api/transfers", user.id).catch(() => null),
      ]);
      const transfers = (transfersRes as { entries?: Array<{ id: string; name: string; incoming: boolean; received: number | null; peer: string }> } | null)?.entries ?? [];
      for (const t of transfers) {
        if (t.incoming && !t.received) {
          next.push({
            id: `xfer:${t.id}`,
            title: `File from ${t.peer}`,
            body: t.name,
            route: "/files",
            createdAt: Date.now(),
          });
        }
      }
      const contacts = (contactsRes as { contacts?: Array<{ status: string; direction: string; user: { id: string; displayName: string } }> } | null)?.contacts ?? [];
      for (const c of contacts) {
        if (c.status === "pending" && c.direction === "incoming") {
          next.push({
            id: `req:${c.user.id}`,
            title: "Friend request",
            body: `${c.user.displayName} sent you a friend request`,
            route: "/messages",
            createdAt: Date.now(),
          });
        }
      }
      const calls = (callsRes as { incoming?: Array<{ id: string; kind: string; callerId: string; status: string }> } | null)?.incoming ?? [];
      for (const call of calls) {
        if (call.status === "ringing") {
          next.push({
            id: `call:${call.id}`,
            title: `Incoming ${call.kind === "video" ? "video" : "voice"} call`,
            body: "Tap to answer in Chats",
            route: "/messages",
            createdAt: Date.now(),
          });
        }
      }
      if (current !== generation.current) return;
      const hidden = readIds(scope);
      const seen = readIds(scope + ":seen");
      const visible = next.filter(item => !hidden.has(item.id));
      for (const item of visible) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          pushNative(item);
        }
      }
      saveIds(scope + ":seen", seen);
      if (contactsRes && transfersRes && callsRes) {
        const present = new Set(next.map(item => item.id));
        saveIds(scope, new Set([...hidden].filter(id => present.has(id))));
      }
      setOwner(scope);
      setItems(visible);
    } catch {
      /* ignore polling errors */
    }
  }, [user, adapterMode, connMode, pushNative, scope]);

  const enabled = Boolean(user && adapterMode === "live" && connMode !== "local-only" && import.meta.env.MODE !== "test");

  useEffect(() => {
    if (!enabled) return;
    if ("Notification" in window && Notification.permission === "default") {
      void Notification.requestPermission().catch(() => {});
    }
    const invalidate = () => { generation.current++; };
    const init = setTimeout(() => void poll(), 0);
    const timer = setInterval(() => void poll(), 12000);
    return () => {
      invalidate();
      clearTimeout(init);
      clearInterval(timer);
    };
  }, [enabled, poll]);

  return { notifications: enabled && owner === scope ? items : [], dismiss, refreshNotifications: poll };
}
