"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize, Pause, Play, SkipBack, SkipForward, Volume2 } from "lucide-react";
import { PageHeading } from "@/components/app-shell";
import { usePCloudConnection } from "@/lib/use-pcloud-connection";

type Entry = { id: string; fileId: string; name: string; startSeconds: number; endSeconds: number | null };
type Playlist = { id: string; name: string; entries: Entry[] };
type ApiResult = { playlists?: Playlist[]; error?: string };

function time(seconds: number | null) {
  if (seconds === null) return "End";
  const value = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

export default function PlayerPage() {
  const connection = usePCloudConnection();
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [playlistId, setPlaylistId] = useState("");
  const [entryIndex, setEntryIndex] = useState(0);
  const [directEntry, setDirectEntry] = useState<Entry | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const videoRef = useRef<HTMLVideoElement>(null);
  const continueRef = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fileId = params.get("fileid");
    if (fileId && /^\d{1,20}$/.test(fileId)) {
      const name = params.get("name")?.trim() || "pCloud Video";
      setDirectEntry({ id: `direct-${fileId}`, fileId, name, startSeconds: 0, endSeconds: null });
    }
  }, []);

  const selected = playlists.find((playlist) => playlist.id === playlistId) ?? null;
  const entries = selected?.entries ?? [];
  const active = directEntry ?? entries[entryIndex] ?? null;
  const source = active ? `/api/pcloud/stream/${encodeURIComponent(active.fileId)}` : "";

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/playlists", { cache: "no-store" });
      const data = await response.json() as ApiResult;
      if (!response.ok) throw new Error(data.error || "Could not load playlists.");
      const available = data.playlists ?? [];
      setPlaylists(available);
      setPlaylistId((current) => current && available.some((playlist) => playlist.id === current) ? current : available[0]?.id ?? "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load playlists.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (connection === "connected") void load();
    else if (connection === "disconnected") { setLoading(false); setPlaylists([]); }
    else if (connection === "error") { setLoading(false); setError("Could not check the pCloud connection."); }
  }, [connection, load]);

  useEffect(() => {
    setEntryIndex(0);
    setPlaying(false);
    continueRef.current = false;
  }, [playlistId]);

  const activeId = active?.id ?? "";
  const activeStartSeconds = active?.startSeconds ?? 0;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeId) return;
    setError("");
    setPosition(activeStartSeconds);
    setDuration(0);
    setPlaying(false);
    video.pause();
    video.src = source;
    video.load();
  }, [activeId, activeStartSeconds, source]);

  function stepTo(index: number, autoplay = false) {
    if (index < 0 || index >= entries.length) return;
    setDirectEntry(null);
    continueRef.current = autoplay;
    setEntryIndex(index);
  }

  async function toggle() {
    const video = videoRef.current;
    if (!video || !active) return;
    if (video.paused) {
      try {
        await video.play();
        setError("");
      } catch {
        setError("This video could not start. Check the pCloud session and the file’s browser-compatible format.");
      }
    } else {
      video.pause();
    }
  }

  function onLoadedMetadata() {
    const video = videoRef.current;
    if (!video || !active) return;
    setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    video.currentTime = Math.min(active.startSeconds, Number.isFinite(video.duration) ? video.duration : active.startSeconds);
    if (continueRef.current) {
      continueRef.current = false;
      void video.play().catch(() => setError("The next playlist video could not start automatically."));
    }
  }

  function advance() {
    if (directEntry) {
      continueRef.current = false;
      setPlaying(false);
      return;
    }
    if (entryIndex + 1 < entries.length) stepTo(entryIndex + 1, true);
    else {
      continueRef.current = false;
      setPlaying(false);
    }
  }

  function onTimeUpdate() {
    const video = videoRef.current;
    if (!video || !active) return;
    setPosition(video.currentTime);
    if (active.endSeconds !== null && video.currentTime >= active.endSeconds) {
      video.pause();
      advance();
    }
  }

  function seek(value: number) {
    const video = videoRef.current;
    if (!video || !active) return;
    const min = active.startSeconds;
    const max = active.endSeconds ?? duration;
    video.currentTime = Math.max(min, Math.min(max, value));
  }

  const clipEnd = active?.endSeconds ?? duration;
  const progressMax = Math.max(active?.startSeconds ?? 0, clipEnd);

  return <div className="content"><PageHeading eyebrow="NOW PLAYING" title="Media Player" description="Play private pCloud videos directly or from your saved playlists."/><div className="player-layout"><section>
    <div className="card player-card"><div className="video-surface" style={{display:"block",minHeight:0,aspectRatio:"16 / 9"}}>
      <video ref={videoRef} key={active?.id??"empty"} src={source||undefined} aria-label={active?`Playing ${active.name}`:"pCloud video playback"} controls={false} playsInline preload="metadata" onLoadedMetadata={onLoadedMetadata} onTimeUpdate={onTimeUpdate} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={advance} onError={()=>setError("pCloud could not stream this video. Check whether the private file is available and encoded in a browser-supported format.")} style={{width:"100%",height:"100%",maxHeight:"min(70vh,780px)",objectFit:"contain",background:"#05080d",display:active?"block":"none"}}/>
      {!active&&<div className="video-center" style={{position:"absolute",inset:0}}><div className="cloud-mark"><Play size={25}/></div><strong style={{color:"#e2e8f0",fontSize:14}}>Ready when you are</strong><span>Choose a video from My Files or select a saved playlist.</span><Link href="/files" className="btn btn-primary btn-sm tv-focus" style={{marginTop:4}}>Browse pCloud files</Link></div>}
      {error&&active&&<div role="alert" style={{position:"absolute",inset:"auto 12px 12px",padding:12,borderRadius:10,background:"#1f2937eF",color:"#fecaca",fontSize:12}}>{error}</div>}
    </div>
      <div className="controls"><input className="timeline" type="range" aria-label="Playback position" min={active?.startSeconds??0} max={progressMax||1} step="0.1" value={Math.min(position,progressMax||0)} onChange={(event)=>seek(Number(event.target.value))} disabled={!active||duration===0} style={{width:"100%",accentColor:"#1769ff"}}/><div className="controls-row"><div className="control-group"><button className="control tv-focus" aria-label="Previous entry" onClick={()=>stepTo(entryIndex-1,playing)} disabled={!active||Boolean(directEntry)||entryIndex===0}><SkipBack size={18}/></button><button className="control control-main tv-focus" aria-label={playing?"Pause":"Play"} onClick={()=>void toggle()} disabled={!active}>{playing?<Pause size={18}/>:<Play size={18} fill="currentColor"/>}</button><button className="control tv-focus" aria-label="Next entry" onClick={()=>stepTo(entryIndex+1,playing)} disabled={!active||Boolean(directEntry)||entryIndex>=entries.length-1}><SkipForward size={18}/></button><span className="timecode">{active?time(position):"00:00"} / {active?time(clipEnd):"00:00"}</span></div><div className="control-group"><Volume2 size={18}/><input type="range" aria-label="Volume" min="0" max="1" step="0.05" value={volume} onChange={(event)=>{const next=Number(event.target.value);setVolume(next);if(videoRef.current)videoRef.current.volume=next}} style={{width:90,accentColor:"#60a5fa"}}/><button className="control tv-focus" aria-label="Fullscreen" onClick={()=>void videoRef.current?.requestFullscreen()} disabled={!active}><Maximize size={17}/></button></div></div></div>
    </div><div className="now-playing"><strong>{active?.name??"No video selected"}</strong><small>{directEntry?"Direct playback from your pCloud library":selected?`${selected.name} · Entry ${entryIndex+1} of ${entries.length} · Clip ${time(active?.startSeconds??0)}–${time(active?.endSeconds??null)}`:"Select a playlist from the queue panel or open a video from My Files."}</small></div>
    <div className="notice">Private MP4 playback currently uses a server-side pCloud link request and a byte-range relay; the access token and temporary pCloud URL stay on the server. pCloud’s published streaming-method restriction still needs vendor confirmation before production use.</div>
  </section><aside className="card queue"><div className="queue-head"><h2>Up next</h2><small>{entries.length} entries</small></div>
    {error&&<div className="notice" role="alert" style={{margin:12}}>{error}</div>}
    <label style={{display:"block",padding:"13px 14px 5px",fontSize:10,color:"#64748b"}}>Playlist</label><select className="playlist-name-input" aria-label="Choose playlist" style={{margin:"0 14px 12px",width:"calc(100% - 28px)"}} value={directEntry?"":playlistId} onChange={(event)=>{setDirectEntry(null);setPlaylistId(event.target.value)}} disabled={loading||playlists.length===0}><option value="">{loading?"Loading…":"Choose a playlist"}</option>{playlists.map((playlist)=><option value={playlist.id} key={playlist.id}>{playlist.name}</option>)}</select>
    {loading?<div className="queue-empty">Loading saved playlists…</div>:connection!=="connected"?<div className="queue-empty">Connect pCloud to load playlists.</div>:error&&!selected?<div className="queue-empty">{error}</div>:!selected||entries.length===0?<div className="queue-empty">This playlist has no entries yet.<br/><Link className="text-link" href="/files">Add videos from My Files</Link></div>:<div className="queue-entries">{entries.map((entry,index)=><button key={entry.id} className={`queue-entry tv-focus ${!directEntry&&index===entryIndex?"active":""}`} onClick={()=>stepTo(index,false)}><span className="queue-entry-number">{index+1}</span><span className="queue-entry-title">{entry.name}<small>{time(entry.startSeconds)} – {time(entry.endSeconds)}</small></span>{!directEntry&&index===entryIndex&&<Play size={14} fill="currentColor"/>}</button>)}</div>}
    <div style={{padding:"0 14px 14px"}}><Link href="/playlists" className="btn tv-focus" style={{width:"100%"}}>Manage playlists</Link></div>
  </aside></div></div>;
}
