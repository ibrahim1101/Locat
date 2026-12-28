import { randomUUID } from "node:crypto";

const RING_TIMEOUT_MS = 60_000;
const MAX_SIGNALS_PER_CALL = 200;

export function createCallStore(db) {
  const activeCalls = new Map();
  const signalQueues = new Map();

  function pruneExpired(now = Date.now()) {
    for (const [id, call] of activeCalls) {
      if (call.status === "ringing" && call.expiresAt <= now) {
        call.status = "missed";
        call.endedAt = now;
        db.finishCallLog(id, "missed", now);
        activeCalls.delete(id);
        signalQueues.delete(id);
      } else if (call.status !== "ringing" && call.status !== "active") {
        activeCalls.delete(id);
        signalQueues.delete(id);
      }
    }
  }

  return {
    listForUser(userId, now = Date.now()) {
      pruneExpired(now);
      const active = [];
      const incoming = [];
      for (const call of activeCalls.values()) {
        if (call.callerId === userId || call.calleeId === userId) {
          if (call.status === "ringing" && call.calleeId === userId) {
            incoming.push({ ...call });
          } else {
            active.push({ ...call });
          }
        }
      }
      return { active, incoming, history: db.listCallLogs(userId) };
    },

    startCall(callerId, calleeId, kind, now = Date.now()) {
      pruneExpired(now);
      if (callerId === calleeId) {
        throw Object.assign(new Error("Cannot call yourself"), { status: 400 });
      }
      if (!["audio", "video"].includes(kind)) {
        throw Object.assign(new Error("Call kind must be audio or video"), { status: 400 });
      }
      if (!db.acceptedContact(callerId, calleeId) || db.blocked(callerId, calleeId)) {
        throw Object.assign(new Error("Calls are only allowed between accepted contacts"), { status: 403 });
      }
      for (const existing of activeCalls.values()) {
        if (
          (existing.callerId === callerId || existing.calleeId === callerId) &&
          ["ringing", "active"].includes(existing.status)
        ) {
          throw Object.assign(new Error("End your current call before starting another"), { status: 409 });
        }
      }
      const id = randomUUID();
      const call = {
        id,
        callerId,
        calleeId,
        kind,
        status: "ringing",
        createdAt: now,
        expiresAt: now + RING_TIMEOUT_MS,
        endedAt: null,
      };
      activeCalls.set(id, call);
      signalQueues.set(id, []);
      db.addCallLog({ id, callerId, calleeId, kind, status: "ringing", createdAt: now });
      return { ...call };
    },

    respondCall(userId, id, accept, now = Date.now()) {
      pruneExpired(now);
      const call = activeCalls.get(id);
      if (!call || call.calleeId !== userId) {
        throw Object.assign(new Error("Incoming call not found"), { status: 404 });
      }
      if (call.status !== "ringing") {
        throw Object.assign(new Error("Call is no longer ringing"), { status: 409 });
      }
      if (accept) {
        call.status = "active";
        db.finishCallLog(id, "active", null);
        return { ...call };
      }
      call.status = "declined";
      call.endedAt = now;
      db.finishCallLog(id, "declined", now);
      activeCalls.delete(id);
      signalQueues.delete(id);
      return { ...call };
    },

    endCall(userId, id, now = Date.now()) {
      pruneExpired(now);
      const call = activeCalls.get(id);
      if (!call || (call.callerId !== userId && call.calleeId !== userId)) {
        return { ok: true };
      }
      const finalStatus = call.status === "ringing" ? "cancelled" : "ended";
      call.status = finalStatus;
      call.endedAt = now;
      db.finishCallLog(id, finalStatus, now);
      activeCalls.delete(id);
      signalQueues.delete(id);
      return { ok: true, status: finalStatus };
    },

    pushSignal(userId, id, kind, payload, now = Date.now()) {
      pruneExpired(now);
      const call = activeCalls.get(id);
      if (!call || (call.callerId !== userId && call.calleeId !== userId)) {
        throw Object.assign(new Error("Call not found"), { status: 404 });
      }
      if (!["offer", "answer", "candidate"].includes(kind)) {
        throw Object.assign(new Error("Invalid call signal kind"), { status: 400 });
      }
      const queue = signalQueues.get(id) ?? [];
      if (queue.length >= MAX_SIGNALS_PER_CALL) {
        throw Object.assign(new Error("Call signal limit exceeded"), { status: 429 });
      }
      const toUserId = call.callerId === userId ? call.calleeId : call.callerId;
      const entry = {
        seq: queue.length + 1,
        fromUserId: userId,
        toUserId,
        kind,
        payload,
        createdAt: now,
      };
      queue.push(entry);
      signalQueues.set(id, queue);
      return { seq: entry.seq };
    },

    pullSignals(userId, id, since = 0, now = Date.now()) {
      pruneExpired(now);
      const call = activeCalls.get(id);
      if (!call || (call.callerId !== userId && call.calleeId !== userId)) {
        return { status: db.getCallLogStatus(id) ?? "ended", signals: [] };
      }
      const queue = signalQueues.get(id) ?? [];
      return {
        status: call.status,
        signals: queue.filter((s) => s.toUserId === userId && s.seq > since),
      };
    },
  };
}
