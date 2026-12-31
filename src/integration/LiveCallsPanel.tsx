import {IncomingStyle} from './Personal';
import { useBackLayer } from "../app/back";
import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Phone, PhoneCall, PhoneOff, Video, VideoOff } from "lucide-react";
import { Badge, Button } from "../ui";
import { accountRequest } from "./accountRequest";

export type CallRecord = {
  id: string;
  callerId: string;
  calleeId: string;
  kind: "audio" | "video";
  status: string;
  createdAt: number;
  endedAt: number | null;
};

type CallSignal = {
  seq: number;
  kind: "offer" | "answer" | "candidate";
  payload: unknown;
};

export function LiveCallsPanel({
  accountId,
  contacts,
  pendingStart,
  onClearPendingStart,
  showHistory = true,
}: {
  accountId: string;
  contacts: Array<{ id: string; displayName: string }>;
  pendingStart: { calleeId: string; kind: "audio" | "video" } | null;
  onClearPendingStart(): void;
  showHistory?: boolean;
}) {
  const [incoming, setIncoming] = useState<CallRecord[]>([]);
  const [history, setHistory] = useState<CallRecord[]>([]);
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [compactId, setCompactId] = useState("");
  const compact = !!activeCall && compactId === activeCall.id;
  const [tile,moveTile]=useState<{left:number;top:number}>();
  const drag=useRef({x:0,y:0,moved:false});
  const minimize = () => { if (activeCall) setCompactId(activeCall.id); };
  useBackLayer(!!activeCall && !compact, minimize);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [error, setError] = useState("");
  const [statusText, setStatusText] = useState("");
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedMic, setSelectedMic] = useState("");

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteStream = useRef<MediaStream | null>(null);
  useEffect(() => {
    if (!activeCall) return;
    if (localVideoRef.current) localVideoRef.current.srcObject = localStreamRef.current;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream.current;
  }, [activeCall]);
  const signalSeqRef = useRef(0);
  const candidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const mediaGeneration = useRef(0);
  const mounted = useRef(false);
  const requestedStart = useRef<typeof pendingStart>(null);
  const activeCallRef = useRef<CallRecord | null>(null);
  useEffect(() => { activeCallRef.current = activeCall; }, [activeCall]);

  const contactName = useCallback(
    (id: string) => contacts.find((c) => c.id === id)?.displayName ?? id.slice(0, 8),
    [contacts],
  );

  const cleanupMedia = useCallback(() => {
    mediaGeneration.current++;
    if (pcRef.current) {
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.ontrack = null;
      pcRef.current.onicecandidate = null;
      pcRef.current.close();
    }
    remoteStream.current = null;
    pcRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    signalSeqRef.current = 0;
    candidatesRef.current = [];
    setMicMuted(false);
    setCamOff(false);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const call = activeCallRef.current;
      const hasLocalMedia = pcRef.current || localStreamRef.current;
      cleanupMedia();
      if (call && hasLocalMedia) void accountRequest("/api/calls/end", accountId, { id: call.id }).catch(() => {});
    };
  }, [accountId, cleanupMedia]);

  const setupPeerConnection = useCallback(
    async (call: CallRecord, isCaller: boolean) => {
      if (!mounted.current) throw new Error("Call setup cancelled.");
      cleanupMedia();
      const generation = mediaGeneration.current;
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
        throw new Error("WebRTC media calls are not supported in this browser.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: selectedMic ? { deviceId: { exact: selectedMic } } : true,
        video: call.kind === "video",
      });
      if (generation !== mediaGeneration.current) {
        stream.getTracks().forEach(track => track.stop());
        throw new Error("Call setup cancelled.");
      }
      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;

      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        setAudioInputs(devices.filter((d) => d.kind === "audioinput"));
      } catch {
        /* ignore enumerate failure */
      }

      const ice = (await accountRequest("/api/calls/ice", accountId)) as { iceServers?: RTCIceServer[] };
      if (generation !== mediaGeneration.current) throw new Error("Call setup cancelled.");
      const pc = new RTCPeerConnection({ iceServers: ice.iceServers ?? [] });
      pcRef.current = pc;
      pc.onconnectionstatechange = () => {
        if (pcRef.current !== pc) return;
        if (pc.connectionState === "connected") setStatusText("Connected");
        else if (pc.connectionState === "failed") setStatusText("Media connection failed");
        else if (pc.connectionState === "disconnected") setStatusText("Media connection interrupted");
      };

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      pc.ontrack = (event) => {
        remoteStream.current = event.streams[0] ?? null;
        if (remoteVideoRef.current && event.streams[0]) {
          remoteVideoRef.current.srcObject = event.streams[0];
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void accountRequest("/api/calls/signal", accountId, {
            id: call.id,
            kind: "candidate",
            payload: event.candidate.toJSON(),
          }).catch(() => {});
        }
      };

      if (isCaller) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await accountRequest("/api/calls/signal", accountId, {
          id: call.id,
          kind: "offer",
          payload: offer,
        });
      }
    },
    [accountId, cleanupMedia, selectedMic],
  );

  // Poll incoming calls and history
  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const data = (await accountRequest("/api/calls", accountId)) as {
          active?: CallRecord[];
          incoming?: CallRecord[];
          history?: CallRecord[];
        };
        if (!active) return;
        setIncoming(data.incoming ?? []);
        setHistory(data.history ?? []);
        if (!activeCallRef.current) {
          const ongoing = (data.active ?? []).find((c) => c.status === "active" || c.status === "ringing" && c.callerId === accountId);
          if (ongoing) {
            setActiveCall(ongoing);
            setStatusText(pcRef.current ? "Connecting…" : "Media unavailable on this page. Hang up to start a new call.");
          }
        }
      } catch {
        /* ignore transient poll error */
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [accountId]);

  // Poll WebRTC signals while a call is active/ringing
  useEffect(() => {
    if (!activeCall) return;
    let live = true;
    let polling = false;
    const pollSignals = async () => {
      if (polling) return;
      polling = true;
      try {
        const data = (await accountRequest(
          `/api/calls/signals?id=${encodeURIComponent(activeCall.id)}&since=${signalSeqRef.current}`,
          accountId,
        )) as { status: string; signals: CallSignal[] };
        if (!live) return;
        if (["ended", "declined", "missed", "cancelled"].includes(data.status)) {
          cleanupMedia();
          setActiveCall(null);
          setStatusText(`Call ${data.status}.`);
          return;
        }
        const pc = pcRef.current;
        if (!pc) return;
        for (const sig of data.signals) {
          if (!live || pcRef.current !== pc) return;
          if (sig.kind === "offer") {
            await pc.setRemoteDescription(sig.payload as RTCSessionDescriptionInit);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await accountRequest("/api/calls/signal", accountId, {
              id: activeCall.id,
              kind: "answer",
              payload: answer,
            });
          } else if (sig.kind === "answer") {
            await pc.setRemoteDescription(sig.payload as RTCSessionDescriptionInit);
          } else if (sig.kind === "candidate") {
            const candidate = sig.payload as RTCIceCandidateInit;
            if (pc.remoteDescription) await pc.addIceCandidate(candidate);
            else if (candidatesRef.current.length < 64) candidatesRef.current.push(candidate);
          }
          if (pc.remoteDescription) {
            for (const candidate of candidatesRef.current.splice(0)) await pc.addIceCandidate(candidate);
          }
          if (live && pcRef.current === pc) signalSeqRef.current = Math.max(signalSeqRef.current, sig.seq);
        }
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : "Call signaling error");
      } finally { polling = false; }
    };
    void pollSignals();
    const timer = setInterval(() => void pollSignals(), 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [accountId, activeCall, cleanupMedia]);

  // Start call when triggered from Contacts
  useEffect(() => {
    if (!pendingStart || requestedStart.current === pendingStart) return;
    requestedStart.current = pendingStart;
    const req = pendingStart;
    onClearPendingStart();
    if (activeCallRef.current) {
      setCompactId("");
      setError("End the current call before starting another.");
      return;
    }
    void (async () => {
      setError("");
      setStatusText("Calling…");
      let call: CallRecord | undefined;
      try {
        const res = (await accountRequest("/api/calls/start", accountId, req)) as { call: CallRecord };
        call = res.call;
        if (!mounted.current) throw new Error("Call setup cancelled.");
        setActiveCall(res.call);
        await setupPeerConnection(res.call, true);
      } catch (err) {
        if (call) await accountRequest("/api/calls/end", accountId, { id: call.id }).catch(() => {});
        cleanupMedia();
        setActiveCall(null);
        setStatusText("");
        setError(err instanceof Error ? err.message : "Could not start call.");
      }
    })();
  }, [accountId, cleanupMedia, onClearPendingStart, pendingStart, setupPeerConnection]);

  async function acceptIncoming(call: CallRecord) {
    setError("");
    setStatusText("Connecting…");
    let accepted = false;
    try {
      const res = (await accountRequest("/api/calls/respond", accountId, { id: call.id, accept: true })) as {
        call: CallRecord;
      };
      accepted = true;
      setIncoming(old => old.filter(item => item.id !== call.id));
      if (!mounted.current) throw new Error("Call setup cancelled.");
      setActiveCall(res.call);
      await setupPeerConnection(res.call, false);
    } catch (err) {
      if (accepted) await accountRequest("/api/calls/end", accountId, { id: call.id }).catch(() => {});
      cleanupMedia();
      setActiveCall(null);
      setStatusText("");
      setError(err instanceof Error ? err.message : "Could not accept call.");
    }
  }

  async function declineIncoming(call: CallRecord) {
    setError("");
    try {
      await accountRequest("/api/calls/respond", accountId, { id: call.id, accept: false });
      setIncoming((old) => old.filter((c) => c.id !== call.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not decline call.");
    }
  }

  async function hangUp() {
    const current = activeCallRef.current;
    cleanupMedia();
    setActiveCall(null);
    setStatusText("Call ended.");
    if (current) {
      await accountRequest("/api/calls/end", accountId, { id: current.id }).catch(() => {});
    }
  }

  function toggleMic() {
    const next = !micMuted;
    localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
    setMicMuted(next);
  }

  function toggleCam() {
    const next = !camOff;
    localStreamRef.current?.getVideoTracks().forEach((t) => { t.enabled = !next; });
    setCamOff(next);
  }

  useEffect(() => {
    if (activeCall || !statusText || !/^Call .+\.$/.test(statusText)) return;
    const timer = window.setTimeout(() => setStatusText(""), 3000);
    return () => window.clearTimeout(timer);
  }, [activeCall, statusText]);

  if (!incoming.length && !activeCall && !(showHistory && history.length) && !error && !statusText) {
    return null;
  }

  return (
    <div className="max-h-[55dvh] shrink-0 overflow-y-auto bg-s1 px-3 py-2 pt-safe" data-testid="live-calls-panel">
      <div className={compact ? "hidden" : "flex flex-wrap items-center justify-between gap-2"}>
        <div className="flex items-center gap-2">
          <Phone className="size-4 text-ember" />
          <h2 className="text-base font-bold tracking-tight">Calls</h2>
        </div>
        {statusText && <Badge tone="ember">{statusText}</Badge>}
        {activeCall?.kind==="video"&&navigator.userAgent?.includes("LocatAndroid/")&&<a href="locat-action://pip" className="rounded-xl bg-s2 p-2 text-xs font-bold">Picture in picture</a>}
        {activeCall && <Button size="sm" variant="secondary" onClick={minimize}>Minimize</Button>}
      </div>

      {error && <div role="alert" className="flex items-center justify-between gap-2 text-sm text-danger">{error}<Button size="sm" variant="ghost" onClick={()=>setError("")}>Dismiss</Button></div>}

      {!activeCall && incoming.map((call,index) => (
        <div key={call.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ember/10 p-4 hairline">
          <div>
            {index===0&&<IncomingStyle peer={call.callerId}/>}<p className="text-sm font-bold">Incoming {call.kind} call from {contactName(call.callerId)}</p>
            <p className="text-xs text-ink-3">DTLS-SRTP media between accepted contacts</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="primary" icon={PhoneCall} onClick={() => void acceptIncoming(call)}>
              Accept
            </Button>
            <Button size="sm" variant="danger" icon={PhoneOff} onClick={() => void declineIncoming(call)}>
              Decline
            </Button>
          </div>
        </div>
      ))}

      {activeCall && (
        <div>
          {compact && <div className="flex items-center gap-2">
            <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-semibold text-ink" onClick={()=>setCompactId("")}>
              Return to {activeCall.kind === "video" ? "video" : "voice"} call · {contactName(activeCall.callerId === accountId ? activeCall.calleeId : activeCall.callerId)}
            </button>
            <Button size="sm" variant="secondary" onClick={toggleMic}>{micMuted ? "Unmute" : "Mute"}</Button>
            <Button size="sm" variant="danger" onClick={()=>void hangUp()}>Hang up</Button>
          </div>}
          <div style={compact&&tile?{...tile,right:"auto"}:undefined} className={compact ? (activeCall.kind==="video"?"fixed right-3 top-[calc(env(safe-area-inset-top)+7rem)] z-40 w-32 overflow-hidden rounded-2xl bg-black shadow-xl":"hidden") : "space-y-2 rounded-xl bg-s2/70 p-2"}>
          {compact&&activeCall.kind==="video"&&<button type="button" aria-label="Expand floating video" className="absolute inset-0 z-10 touch-none" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,y:e.clientY,moved:false};}} onPointerMove={e=>{
            if(!e.currentTarget.hasPointerCapture(e.pointerId)||Math.hypot(e.clientX-drag.current.x,e.clientY-drag.current.y)<6)return;
            drag.current.moved=true;moveTile({left:Math.max(4,Math.min(innerWidth-132,e.clientX-64)),top:Math.max(12,Math.min(innerHeight-90,e.clientY-36))});
          }} onClick={()=>{if(!drag.current.moved)setCompactId("");}}/> }
          <p hidden={compact} className="text-sm font-semibold">
            {activeCall.kind === "video" ? "Video" : "Voice"} call with{" "}
            {contactName(activeCall.callerId === accountId ? activeCall.calleeId : activeCall.callerId)}
          </p>
          <div className={activeCall.kind === "video" ? (compact?"block":"grid grid-cols-2 gap-2") : "hidden"}>
            <video data-remote-call={activeCall.kind} ref={remoteVideoRef} autoPlay playsInline className="w-full rounded-xl bg-black aspect-video object-cover" />
            <video hidden={compact} ref={localVideoRef} autoPlay muted playsInline className="w-full rounded-xl bg-black aspect-video object-cover" />
          </div>
          <div className={compact?"hidden":"flex flex-wrap items-center gap-2"}>
            <Button size="sm" variant="secondary" icon={micMuted ? MicOff : Mic} onClick={toggleMic}>
              {micMuted ? "Unmute" : "Mute"}
            </Button>
            {activeCall.kind === "video" && (
              <Button size="sm" variant="secondary" icon={camOff ? VideoOff : Video} onClick={toggleCam}>
                {camOff ? "Camera on" : "Camera off"}
              </Button>
            )}
            {audioInputs.length > 1 && (
              <select
                aria-label="Microphone device"
                className="premium-select text-xs"
                value={selectedMic}
                onChange={(e) => setSelectedMic(e.target.value)}
              >
                {audioInputs.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || "Microphone"}
                  </option>
                ))}
              </select>
            )}
            <Button size="sm" variant="danger" icon={PhoneOff} onClick={() => void hangUp()}>
              Hang up
            </Button>
          </div>
          </div>
        </div>
      )}

      {showHistory && history.length > 0 && (
        <details className="space-y-2">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-ink-3">
            Recent calls ({history.length})
          </summary>
          <div className="space-y-1.5 pt-2">
            {history.slice(0, 8).map((item) => {
              const outgoing = item.callerId === accountId;
              const peer = outgoing ? item.calleeId : item.callerId;
              return (
                <div key={item.id} className="flex items-center justify-between text-xs text-ink-2">
                  <span>
                    {outgoing ? "Outgoing" : "Incoming"} {item.kind} · {contactName(peer)}
                  </span>
                  <span className="text-ink-3">
                    {item.status} · {new Date(item.createdAt).toLocaleTimeString()}
                  </span>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}
