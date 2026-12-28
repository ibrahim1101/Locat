import { safeRandomUuid } from "../lib/uuid";
import {useDeviceSources} from './deviceSources';
import {checkMediaImport,mediaStorageError} from "./mediaStoragePolicy";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSession } from "../app/session";
import { LiveMediaContext } from "./liveMedia";
import { mediaKind, readMedia, writeMedia, type LocalMediaItem } from "./localMediaStore";
import { mergeMedia, safeMediaUrl } from "./mediaSource";
import {accountRequest} from "./accountRequest";
import {createPhotoThumbnail,PHOTO_THUMBNAIL_BATCH_MS} from "./photoThumbnail";
type ServerSnapshot = { items: LocalMediaItem[]; libraries: { name: string; count: number; available: boolean }[] };
type AndroidMediaRow = { id: string; kind: "video" | "audio" | "photo"; name: string; album: string; mime: string; size: number; addedAt: number; duration?: number; url: string };
declare global {
  interface Window {
    LocatMediaStore?: {
      hasPermission?: () => boolean;
      requestPermission?: () => void;
      list?: (kind: string) => string;
    };
    __locatMediaPermResult?: (granted: boolean) => void;
  }
}
function readAndroidMediaStore(): LocalMediaItem[] {
  const bridge = typeof window !== "undefined" ? window.LocatMediaStore : undefined;
  if (!bridge?.hasPermission?.() || !bridge.list) return [];
  try {
    const rows = JSON.parse(bridge.list("all")) as AndroidMediaRow[];
    if (!Array.isArray(rows)) return [];
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      name: row.name,
      file: new Blob([], { type: row.mime || "application/octet-stream" }),
      size: Number(row.size) || 0,
      addedAt: Number(row.addedAt) || Date.now(),
      duration: row.duration,
      album: row.album || "Device",
      favorite: false,
      position: 0,
      source: "device",
      streamUrl: row.url,
    }));
  } catch {
    return [];
  }
}
async function fetchServer(account:string,signal:AbortSignal): Promise<ServerSnapshot> {
  const data = await accountRequest("/api/media",account,undefined,signal);
  const items = (data.items as Omit<LocalMediaItem, "file">[]).filter(item => safeMediaUrl(item)).map(item => ({ ...item, file: new Blob() }));
  return { items, libraries: data.libraries };
}
export function LiveMediaProvider({ children }: { children: ReactNode }) {
  const { user, connection } = useSession();
  const account = user?.id ?? (connection.mode === "local-only" ? "local-device" : "signed-out");
  const [local, setLocal] = useState<LocalMediaItem[]>([]);
  const [androidMedia, setAndroidMedia] = useState<LocalMediaItem[]>(() => readAndroidMediaStore());
  const requestedAndroidPerm = useRef(false);
  const [driveHealth,setDriveHealth]=useState<ServerSnapshot['libraries']>();
  const [server, setServer] = useState<ServerSnapshot|null>(null);
  const [loading, setLoading] = useState(true);
  const [imports,setImports]=useState(0);
  const [serverLoading,setServerLoading]=useState(!!user);
  const hydration=useRef<Promise<void>|null>(null);
  const [error, setError] = useState("");
  const [serverError, setServerError] = useState("");
  const sources=useDeviceSources(account,!!user);
  const {linked,peers}=sources;
  const [positions,setPositions]=useState<Record<string,number>>({});
  const hasUser = !!user;
  useEffect(()=>{
    if(!hasUser)return;
    const controller=new AbortController();
    void accountRequest('/api/playback-resume',account,undefined,controller.signal).then(data=>{
      if(!controller.signal.aborted)setPositions(previous=>({...data,...previous}));
    }).catch(()=>{});
    return ()=>controller.abort();
  },[account,hasUser]);

  useEffect(() => {
    const bridge = typeof window !== "undefined" ? window.LocatMediaStore : undefined;
    if (!bridge) return;
    const prev = window.__locatMediaPermResult;
    window.__locatMediaPermResult = (granted: boolean) => {
      prev?.(granted);
      if (granted) setAndroidMedia(readAndroidMediaStore());
    };
    if (!bridge.hasPermission?.() && !requestedAndroidPerm.current) {
      requestedAndroidPerm.current = true;
      bridge.requestPermission?.();
    }
    return () => {
      window.__locatMediaPermResult = prev;
    };
  }, []);
  const items = useMemo(() => mergeMedia([...local, ...androidMedia.filter(row => !local.some(item => item.id === row.id)), ...linked.filter(row=>!local.some(item=>item.id===row.id))], [...server?.items??[],...peers]).map(item=>Object.hasOwn(positions,item.id)?{...item,position:positions[item.id]}:item), [local,androidMedia,server,linked,peers,positions]);
  const authenticated = !!user;
  const serverGeneration=useRef(0),serverRequest=useRef<AbortController|null>(null);
  const loadServer=useCallback(async()=>{
    if(!authenticated)return;
    const generation=++serverGeneration.current;serverRequest.current?.abort();const control=new AbortController();serverRequest.current=control;setServerLoading(true);
    try{const snapshot=await fetchServer(account,control.signal);if(generation===serverGeneration.current&&!control.signal.aborted){setServer(snapshot);setDriveHealth(snapshot.libraries);setServerError("");}}
    catch(error){if(generation===serverGeneration.current&&!control.signal.aborted)setServerError(error instanceof Error?error.message:"Server library unavailable");}
    finally{if(serverRequest.current===control){serverRequest.current=null;setServerLoading(false);}}
  },[account,authenticated]);
  const disposeServer=useCallback(()=>{serverGeneration.current++;serverRequest.current?.abort();serverRequest.current=null;},[]);
  useEffect(() => {
    let active = true;
    const device = readMedia(account).then(rows => { if (active) setLocal(rows); }).catch(error => { if (active) setError(error instanceof Error?error.message:"Device library unavailable"); });
    hydration.current=device;
    void device.finally(()=>{if(active)setLoading(false);});
    if(authenticated)void Promise.resolve().then(()=>{if(active)return loadServer();});
    return () => { active = false;disposeServer(); };
  }, [account, authenticated,loadServer,disposeServer]);
  useEffect(()=>{
    if(!authenticated)return;
    const controller=new AbortController();
    let checking=false;
    const poll=async()=>{
      if(checking)return;
      checking=true;
      try{
        const data=await accountRequest('/api/media/drive-health',account,undefined,controller.signal);
        if(!controller.signal.aborted)setDriveHealth(data.libraries);
      }catch{/* Preserve the last measured drive state on a network failure. */}
      finally{checking=false;}
    };
    void poll();
    const timer=window.setInterval(poll,60000);
    return ()=>{controller.abort();window.clearInterval(timer);};
  },[account,authenticated]);
  async function run(operation: () => Promise<void>) {
    setError("");
    try { await operation(); } catch (error) { setError(mediaStorageError(error).message); }
  }
  return <LiveMediaContext.Provider value={{ sources,items, loading, importing:imports>0, serverLoading, error, serverError, serverLibraries: driveHealth??server?.libraries,
    refreshServer: async()=>{if(!authenticated){setServerError("Sign in to read server media");return;}try{await accountRequest("/api/media/refresh",account,{});await loadServer();}catch(error){setServerError(error instanceof Error?error.message:"Could not refresh server media");}},
    openVideo: async file => {
      setError('');
      if(mediaKind(file)!=='video'){setError('Choose a video file to open without copying.');return;}
      await hydration.current;
      const id=safeRandomUuid();
      setLocal(old=>[...old,{id,kind:'video',name:file.name,file,size:file.size,addedAt:Date.now(),album:'Open this session',favorite:false,position:0,source:'device',temporary:true}]);
      return id;
    },
    importFiles: files => run(async () => {
      setImports(count=>count+1);
      try{
        await hydration.current;
        await checkMediaImport(Array.from(files));
        let additions:LocalMediaItem[]=[];const started=performance.now();
        for(const file of Array.from(files)){
          const kind=mediaKind(file);if(!kind)throw new Error(`Unsupported media file: ${file.name}`);
          const addedAt=Date.now(),remaining=PHOTO_THUMBNAIL_BATCH_MS-(performance.now()-started);
          const thumbnail=kind==='photo'&&remaining>0?await createPhotoThumbnail(file,remaining):null;
          additions.push({id:safeRandomUuid(),kind,name:file.name,file,size:file.size,addedAt,album:'Imported',favorite:false,position:0,source:'device',...(thumbnail?{thumbnail}:{})});
        }
        try{await writeMedia(account,additions);}
        catch(error){
          if(!additions.some(item=>item.thumbnail))throw error;
          // The first atomic transaction failed. Retry the same IDs once without the optional cache.
          additions=additions.map(item=>{const original={...item};delete original.thumbnail;return original;});
          await writeMedia(account,additions);
        }
        setLocal(old=>[...old,...additions]);
      }finally{setImports(count=>count-1);}
    }),
    update: item => run(async () => {
      if(authenticated&&item.source==='server'&&item.kind==='video'&&positions[item.id]!==item.position){
        await accountRequest('/api/playback-resume',account,{id:item.id,seconds:item.position});
        setPositions(previous=>({...previous,[item.id]:item.position}));
      }
      const saved = item.source === "server" ? { ...item, file: new Blob() } : item;
      if(!item.temporary)await writeMedia(account, [saved]); setLocal(old => [...old.filter(row => row.id !== item.id), saved]);
    }),
    remove: id => run(async () => { if (id.startsWith("server:")) throw new Error("Server files are read-only"); if(linked.some(item=>item.id===id))sources.unlink(id);else if(!local.some(item=>item.id===id&&item.temporary))await writeMedia(account, [], id); setLocal(old => old.filter(row => row.id !== id)); }),
  }}>{children}</LiveMediaContext.Provider>;
}
