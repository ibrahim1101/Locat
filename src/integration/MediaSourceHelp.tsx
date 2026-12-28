import {TextField,formatBytes} from "../ui";
import {useState} from "react";
import type {CatalogSource} from "./deviceSources";
import { Button, Sheet } from '../ui';
export function MediaSourceHelp({ video, authenticated, libraries, catalog, loading, error, onRefresh, onClose }: {
  video: boolean; authenticated: boolean; libraries?: {name:string;available:boolean;count:number;mountOffline?:boolean;freeBytes?:number;totalBytes?:number;scannedAt?:number}[];
  catalog?: CatalogSource[];
  loading?: boolean; error?: string; onRefresh?(): Promise<void>; onClose(): void;
}) {
  const [query,setQuery]=useState("");
  return <Sheet open title="Sources" description="Choose where your files stay and how you play them." onClose={onClose} size="md">
    <div className="space-y-5">
      <section className="space-y-2"><h3 className="font-semibold">This device</h3>
        <p className="text-sm text-ink-2">Use Copy files locally to keep a copy inside local app storage (up to 256 MiB per selection). Copies stay scoped to your account on this device and are not uploaded or encrypted.</p>
        {video&&<p className="text-sm text-ink-2">For a larger video, use Open video without copying. The original file stays on your drive and is never modified.</p>}
      </section>
      <section className="space-y-2"><h3 className="font-semibold">Server libraries</h3>
        <p className="text-sm text-ink-2">Enable approved host folders in Administration. For a local or mounted SMB folder, use Link folder and choose Share with my devices to make it available to your account.</p>
        {!authenticated?<p className="text-sm text-warn">Sign in to a Locat server to use its libraries. Local mode has no server identity.</p>:<>
          {libraries?.length? <ul className="space-y-2">{libraries.map((library,index)=><li key={index} className="rounded-xl bg-s2 p-3 text-sm"><span className="font-semibold">{library.name}</span><p className="text-ink-3">{library.available?`${library.count} indexed files across media types`:library.mountOffline?'Drive offline. Check the host mount.':'Folder unavailable. Ask the operator to check its drive and read permissions.'}</p>
          {library.available&&library.freeBytes!==undefined&&library.totalBytes!==undefined&&<p className="text-xs text-ink-3">{formatBytes(library.freeBytes)} free of {formatBytes(library.totalBytes)} on the host filesystem</p>}
          {!!library.scannedAt&&<p className="text-xs text-ink-3">Last scan {new Date(library.scannedAt).toLocaleString()}</p>}</li>)}</ul>:<p className="text-sm text-ink-3">No libraries are currently listed for this account. After the operator configures access, refresh the library.</p>}
          {error&&<p role="alert" className="text-sm text-danger">{error}</p>}
          <Button block loading={loading} disabledReason={!onRefresh?'Server refresh is unavailable in this session.':undefined} onClick={()=>void onRefresh?.()}>Refresh server libraries</Button>
        </>}
      </section>
      {video&&<p className="text-sm text-ink-3">Server conversion requires FFmpeg and FFprobe on the host. Compatibility and speed depend on the source, browser and host. Direct playback or copying compatible video can avoid video conversion.</p>}
      {!!catalog?.length&&<section className="space-y-3">
        <h3 className="font-semibold">Shared devices</h3>
        <TextField label="Search shared filenames" value={query} onChange={event=>setQuery(event.target.value)}/>
        {catalog.map(source=>{
          const matches=source.files.filter(file=>file.name.toLowerCase().includes(query.toLowerCase()));
          return <details key={source.id} className="rounded-xl bg-s2 p-3">
            <summary>{source.name} · {source.online?'Online':'Offline'} · {source.files.length} files</summary>
            <ul className="mt-2 max-h-48 space-y-1 overflow-auto text-sm text-ink-2">{matches.slice(0,200).map(file=><li key={file.key}>{file.name}</li>)}</ul>
            {!matches.length&&<p className="text-sm text-ink-2">No matching files</p>}
            {matches.length>200&&<p className="text-sm text-ink-2">Showing the first 200 matches. Refine your search.</p>}
          </details>;
        })}
      </section>}
    </div>
  </Sheet>;
}
