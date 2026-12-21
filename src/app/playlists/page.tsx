"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Clock3, Copy, FileVideo, ListMusic, Play, Plus, Search, Trash2, X } from "lucide-react";
import { PageHeading } from "@/components/app-shell";
import { EmptyState, PCloudBanner } from "@/components/ui";
import { usePCloudConnection } from "@/lib/use-pcloud-connection";
import { parseTimestamp } from "@/lib/playback-logic";

type Entry = { id: string; fileId: string; name: string; contentType?: string; startSeconds: number; endSeconds: number | null };
type Playlist = { id: string; name: string; entries: Entry[]; created_at: string; updated_at: string };
type ApiResult = { playlists?: Playlist[]; playlist?: Playlist; error?: string };

function formatTime(seconds: number | null) {
  if (seconds === null) return "End of video";
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2,"0")}:${String(whole % 60).padStart(2,"0")}`;
}

function PlaylistVideoThumbnail({ fileId, name }: { fileId: string; name: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [shouldLoad, setShouldLoad] = useState(false);
  const [frameReady, setFrameReady] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!("IntersectionObserver" in window)) {
      setShouldLoad(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setShouldLoad(true);
        observer.disconnect();
      }
    }, { rootMargin: "160px" });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return <div className="playlist-thumbnail-frame" ref={containerRef}>
    {shouldLoad&&<video className="playlist-video-thumb" src={`/api/pcloud/stream/${encodeURIComponent(fileId)}`} muted playsInline preload="metadata" aria-label={`${name} thumbnail`} onLoadedMetadata={(event)=>{const duration=event.currentTarget.duration;if(Number.isFinite(duration)&&duration>0)event.currentTarget.currentTime=Math.min(1,duration/2)}} onLoadedData={()=>setFrameReady(true)} onError={()=>setFrameReady(false)}/>}
    {!frameReady&&<div className="playlist-cover-video"><FileVideo size={34}/><span><Play size={14} fill="currentColor"/></span></div>}
  </div>;
}

export default function PlaylistsPage() {
  const connection = usePCloudConnection();
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [draftName, setDraftName] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [timestampDrafts, setTimestampDrafts] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [pendingFile, setPendingFile] = useState<{ fileId: string; name: string; contentType?: string } | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const selected = playlists.find((playlist) => playlist.id === selectedId) ?? null;
  const visible = useMemo(() => playlists.filter((playlist) => playlist.name.toLowerCase().includes(query.toLowerCase())), [playlists, query]);

  const loadPlaylists = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/playlists", { cache: "no-store" });
      const data = await response.json() as ApiResult;
      if (!response.ok) throw new Error(data.error || `Could not load playlists (${response.status}).`);
      const next = data.playlists ?? [];
      setPlaylists(next);
      setSelectedId((current) => current && next.some((item) => item.id === current) ? current : next[0]?.id ?? "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load playlists.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (connection === "connected") void loadPlaylists();
    else if (connection === "disconnected") { setPlaylists([]); setLoading(false); }
    else if (connection === "error") { setLoading(false); setError("Could not check your pCloud connection."); }
  }, [connection, loadPlaylists]);

  useEffect(() => {
    if (selected) { setDraftName(selected.name); setEntries(selected.entries ?? []); setTimestampDrafts({}); }
    else { setDraftName(""); setEntries([]); setTimestampDrafts({}); }
  }, [selectedId, selected]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fileId = params.get("fileid");
    const name = params.get("filename");
    const contentType = params.get("contenttype");
    if (fileId && /^\d{1,20}$/.test(fileId) && name) setPendingFile({ fileId, name, ...(contentType ? { contentType } : {}) });
  }, []);

  useEffect(() => {
    if (!creating && !pendingFile) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCreating(false);
        if (pendingFile) {
          setPendingFile(null);
          window.history.replaceState({}, "", "/playlists");
        }
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [creating, pendingFile]);

  async function createPlaylist() {
    if (!newName.trim()) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/playlists", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({name:newName}) });
      const data = await response.json() as ApiResult;
      if (!response.ok || !data.playlist) throw new Error(data.error || "Could not create playlist.");
      setPlaylists((current) => [data.playlist!, ...current]);
      setSelectedId(data.playlist.id);
      setNewName(""); setCreating(false); setNotice("Playlist created.");
      if (pendingFile) await appendFile(data.playlist, pendingFile);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not create playlist."); }
    finally { setSaving(false); }
  }

  async function persist(playlist: Playlist, update: { name?: string; entries?: Entry[] }) {
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/playlists/${playlist.id}`, { method:"PATCH", headers:{"Content-Type":"application/json"}, body:JSON.stringify(update) });
      const data = await response.json() as ApiResult;
      if (!response.ok || !data.playlist) throw new Error(data.error || "Could not save playlist.");
      setPlaylists((current) => current.map((item) => item.id === data.playlist!.id ? data.playlist! : item));
      setDraftName(data.playlist.name); setEntries(data.playlist.entries ?? []);
      setNotice("Playlist saved.");
      return data.playlist;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save playlist."); return null; }
    finally { setSaving(false); }
  }

  function timestampKey(entryId: string, field: "start" | "end") { return `${entryId}:${field}`; }

  function timestampValue(entry: Entry, field: "start" | "end") {
    const key = timestampKey(entry.id, field);
    if (Object.prototype.hasOwnProperty.call(timestampDrafts, key)) return timestampDrafts[key];
    return formatTime(field === "start" ? entry.startSeconds : entry.endSeconds);
  }

  function editTimestamp(entry: Entry, index: number, field: "start" | "end", rawValue: string) {
    const key = timestampKey(entry.id, field);
    setTimestampDrafts((current) => ({ ...current, [key]: rawValue }));
    if (field === "end" && rawValue.trim() === "") { updateEntry(index, { endSeconds: null }); return; }
    const parsed = parseTimestamp(rawValue);
    if (parsed !== null) updateEntry(index, field === "start" ? { startSeconds: parsed } : { endSeconds: parsed });
  }

  function finishTimestampEdit(entry: Entry, field: "start" | "end") {
    const key = timestampKey(entry.id, field);
    const rawValue = timestampDrafts[key];
    if (rawValue === undefined) return;
    if (field === "end" && rawValue.trim() === "") return;
    const parsed = parseTimestamp(rawValue);
    if (parsed === null) {
      setTimestampDrafts((current) => { const next = { ...current }; delete next[key]; return next; });
    } else setTimestampDrafts((current) => ({ ...current, [key]: formatTime(parsed) }));
  }

  function entriesForSave(): Entry[] | null {
    const next = entries.map((entry) => ({ ...entry }));
    for (const [key, rawValue] of Object.entries(timestampDrafts)) {
      const separator = key.lastIndexOf(":");
      const index = next.findIndex((entry) => entry.id === key.slice(0, separator));
      if (index < 0) continue;
      const field = key.slice(separator + 1);
      if (field === "end" && rawValue.trim() === "") { next[index].endSeconds = null; continue; }
      const parsed = parseTimestamp(rawValue);
      if (parsed === null) return null;
      if (field === "start") next[index].startSeconds = parsed;
      else if (field === "end") next[index].endSeconds = parsed;
    }
    return next;
  }

  async function saveEditor() {
    if (!selected) return;
    const updatedEntries = entriesForSave();
    if (!updatedEntries) { setError("Finish each timestamp in MM:SS format before saving."); return; }
    if (updatedEntries.some((entry) => entry.endSeconds !== null && entry.endSeconds < entry.startSeconds)) {
      setError("Each end timestamp must be later than or equal to its start timestamp."); return;
    }
    const saved = await persist(selected, { name: draftName, entries: updatedEntries });
    if (saved) setTimestampDrafts({});
  }

  async function appendFile(playlist: Playlist, file: {fileId:string;name:string;contentType?:string}) {
    const next = [...(playlist.id === selectedId ? entries : playlist.entries ?? []), { id:crypto.randomUUID(), fileId:file.fileId, name:file.name, ...(file.contentType ? { contentType:file.contentType } : {}), startSeconds:0, endSeconds:null }];
    const saved = await persist(playlist, { entries:next });
    if (saved) {
      setSelectedId(saved.id); setPendingFile(null); setNotice(`Added “${file.name}” to ${saved.name}.`);
      window.history.replaceState({}, "", "/playlists");
    }
  }

  async function deletePlaylist(playlist: Playlist) {
    if (!window.confirm(`Delete “${playlist.name}” and its entries?`)) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/playlists/${playlist.id}`, {method:"DELETE"});
      if (!response.ok) { const data=await response.json() as ApiResult; throw new Error(data.error || "Could not delete playlist."); }
      setPlaylists((current)=>current.filter((item)=>item.id!==playlist.id));
      if (selectedId===playlist.id) setSelectedId("");
      setNotice("Playlist deleted.");
    } catch(reason) { setError(reason instanceof Error?reason.message:"Could not delete playlist."); }
    finally { setSaving(false); }
  }

  async function removeEntry(index: number) {
    if (!selected) return;
    const entry = entries[index];
    if (!entry) return;
    const saved = await persist(selected, { entries: entries.filter((_, entryIndex) => entryIndex !== index) });
    if (saved) setNotice(`Removed “${entry.name}” from ${saved.name}.`);
  }

  const updateEntry = (index:number, changes:Partial<Entry>) => setEntries((current)=>current.map((entry,i)=>i===index?{...entry,...changes}:entry));
  const moveEntry = (from:number,to:number) => setEntries((current)=>{if(to<0||to>=current.length)return current;const next=[...current];const [item]=next.splice(from,1);next.splice(to,0,item);return next;});

  return <div className="content">
    <PageHeading eyebrow="YOUR COLLECTION" title="Playlists" description="Build and resume video queues from your pCloud library." action={<button className="btn btn-primary tv-focus" onClick={()=>{setError("");setCreating(true)}} disabled={connection!=="connected"}><Plus size={16}/> New playlist</button>}/>
    <PCloudBanner/>
    {error&&<div className="notice" role="alert">{error}{error.includes("Connect pCloud")&&<> <a className="text-link" href="/api/auth/pcloud">Connect pCloud</a></>}</div>}
    {notice&&<div className="notice" role="status" style={{background:"#f0fdf4",borderColor:"#bbf7d0",color:"#166534"}}>{notice}<button className="icon-btn" aria-label="Dismiss message" onClick={()=>setNotice("")} style={{float:"right",padding:0}}><X size={15}/></button></div>}
    <div className="toolbar"><label className="search"><Search size={16}/><input placeholder="Search playlists..." aria-label="Search playlists" value={query} onChange={(event)=>setQuery(event.target.value)}/></label><div className="tabs"><button className="tab active">All playlists · {playlists.length}</button></div></div>
    {loading?<div className="card"><div className="empty-state"><div className="empty-icon"><ListMusic size={21}/></div><strong>Loading saved playlists…</strong></div></div>
    :!error&&playlists.length===0?<div className="card section"><EmptyState kind="playlists" title="No saved playlists yet" copy="Create a playlist, then add videos from My Files. Playlists are saved to Supabase and scoped to your pCloud account." action={<button className="btn btn-primary btn-sm tv-focus" onClick={()=>{setError("");setCreating(true)}}><Plus size={14}/> Create playlist</button>}/></div>
    :!error&&visible.length===0?<div className="card section"><EmptyState kind="playlists" title="No matching playlists" copy="Try another search."/></div>
    :<div className="playlist-workspace section"><section><div className="section-heading"><h2>My Playlists</h2><span className="stat-foot">{visible.length} saved</span></div><div className="playlist-grid">{visible.map((playlist)=><article key={playlist.id} className={`card playlist-card ${selectedId===playlist.id?"selected-playlist":""}`}><button className="playlist-open tv-focus" onClick={()=>{setSelectedId(playlist.id);if(pendingFile)void appendFile(playlist,pendingFile)}} aria-label={`Open ${playlist.name}`}><div className="playlist-cover">{playlist.entries?.[0]?<><PlaylistVideoThumbnail fileId={playlist.entries[0].fileId} name={playlist.entries[0].name}/><small title={playlist.entries[0].name}>{playlist.entries[0].name}</small></>:<ListMusic size={27}/>}</div><strong>{playlist.name}</strong><small>{playlist.entries?.length??0} videos</small><div className="playlist-card-foot"><small>Updated {new Date(playlist.updated_at).toLocaleDateString()}</small><span className="text-link">{pendingFile?"Add here":"Open details"}</span></div></button><div className="playlist-card-actions"><button className="text-link tv-focus" onClick={()=>setSelectedId(playlist.id)}>Edit details</button><button className="playlist-delete-link tv-focus" onClick={()=>void deletePlaylist(playlist)} disabled={saving}><Trash2 size={14}/> Delete</button></div></article>)}</div></section>
    {selected&&<section className="card playlist-editor"><div className="section-heading"><div><p className="eyebrow">PLAYLIST DETAILS</p><h2>{selected.name}</h2></div><div className="toolbar">{entries.length>0&&<Link className="btn btn-primary btn-sm tv-focus" href={`/player?playlist=${encodeURIComponent(selected.id)}`}><Play size={14} fill="currentColor"/> Play</Link>}<button className="btn btn-sm tv-focus" onClick={()=>void saveEditor()} disabled={saving}><span>{saving?"Saving…":"Save changes"}</span></button><button className="btn btn-sm tv-focus" aria-label="Delete playlist" title="Delete playlist" onClick={()=>void deletePlaylist(selected)} disabled={saving}><Trash2 size={15}/></button></div></div>
      <label className="playlist-name-label">Playlist name<input className="playlist-name-input" value={draftName} maxLength={100} onChange={(event)=>setDraftName(event.target.value)}/></label>
      {entries.length===0?<EmptyState kind="videos" title="No videos in this playlist" copy="Browse My Files and use the add button on a video to place it in this playlist."/>:<><h3 className="video-list-heading">Video List</h3><div className="entry-list">{entries.map((entry,index)=><article key={entry.id} className="playlist-entry" draggable onDragStart={()=>setDragIndex(index)} onDragOver={(event)=>event.preventDefault()} onDrop={()=>{if(dragIndex!==null)moveEntry(dragIndex,index);setDragIndex(null)}}><div className="entry-index">{index+1}</div><div className="entry-main"><strong title={entry.name}>{entry.name}</strong><small><Clock3 size={12}/> {formatTime(entry.startSeconds)} – {formatTime(entry.endSeconds)}</small><div className="entry-times"><label>Start (MM:SS)<input type="text" inputMode="numeric" aria-label={`Start timestamp for ${entry.name}`} placeholder="00:00" value={timestampValue(entry,"start")} onChange={(event)=>editTimestamp(entry,index,"start",event.target.value)} onBlur={()=>finishTimestampEdit(entry,"start")}/></label><label>End (MM:SS)<input type="text" inputMode="numeric" aria-label={`End timestamp for ${entry.name}`} placeholder="Video end" value={timestampValue(entry,"end")} onChange={(event)=>editTimestamp(entry,index,"end",event.target.value)} onBlur={()=>finishTimestampEdit(entry,"end")}/></label></div></div><div className="entry-actions"><button className="icon-btn tv-focus" title="Move up" aria-label={`Move ${entry.name} up`} onClick={()=>moveEntry(index,index-1)} disabled={saving}><ArrowUp size={15}/></button><button className="icon-btn tv-focus" title="Move down" aria-label={`Move ${entry.name} down`} onClick={()=>moveEntry(index,index+1)} disabled={saving}><ArrowDown size={15}/></button><button className="icon-btn tv-focus" title="Duplicate entry" aria-label={`Duplicate ${entry.name}`} onClick={()=>setEntries((current)=>{const duplicate={...entry,id:crypto.randomUUID()};return [...current.slice(0,index+1),duplicate,...current.slice(index+1)]})} disabled={saving}><Copy size={15}/></button><button className="icon-btn tv-focus" title="Remove entry" aria-label={`Remove ${entry.name}`} onClick={()=>void removeEntry(index)} disabled={saving}><Trash2 size={15}/></button></div></article>)}</div></>}
      <div className="playlist-editor-foot"><span>{entries.length} entries · repeated videos keep separate clip times</span><button className="btn btn-primary btn-sm tv-focus" onClick={()=>void saveEditor()} disabled={saving}>{saving?"Saving…":"Save playlist"}</button></div>
    </section>}</div>}
    {(creating||pendingFile)&&<div className="modal-backdrop" onMouseDown={(event)=>{if(event.target===event.currentTarget){setCreating(false);if(pendingFile){setPendingFile(null);window.history.replaceState({},"","/playlists")}}}}><section className="card playlist-modal" role="dialog" aria-modal="true" aria-labelledby="playlist-modal-title">
      <button className="icon-btn modal-close tv-focus" aria-label="Close dialog" onClick={()=>{setCreating(false);if(pendingFile){setPendingFile(null);window.history.replaceState({},"","/playlists")}}}><X size={18}/></button>
      {error&&<div className="notice modal-error" role="alert">{error}</div>}
      {creating?<><p className="eyebrow">{pendingFile?"ADD TO YOUR COLLECTION":"YOUR COLLECTION"}</p><h2 id="playlist-modal-title">{pendingFile?"Create a playlist for this video":"Create a playlist"}</h2><p className="modal-copy">{pendingFile?`Add “${pendingFile.name}” to a new playlist.`:"Give your videos a place to play next."}</p><form className="modal-form" onSubmit={(event)=>{event.preventDefault();void createPlaylist()}}><label htmlFor="playlist-name">Playlist name</label><input id="playlist-name" className="playlist-name-input" autoFocus maxLength={100} value={newName} onChange={(event)=>setNewName(event.target.value)} placeholder="e.g. Weekend watchlist"/><div className="modal-actions"><button type="button" className="btn tv-focus" onClick={()=>setCreating(false)}>Cancel</button><button className="btn btn-primary tv-focus" disabled={saving||!newName.trim()}><Plus size={14}/>{saving?"Creating…":"Create playlist"}</button></div></form></>
      :<><p className="eyebrow">ADD VIDEO</p><h2 id="playlist-modal-title">Add “{pendingFile?.name}”</h2><p className="modal-copy">Choose one of your playlists or create a new one.</p><div className="modal-playlist-list">{loading?<p className="modal-copy">Loading your playlists…</p>:playlists.length===0?<p className="modal-copy">{error||"You don't have any playlists yet."}</p>:playlists.map((playlist)=><button key={playlist.id} className="modal-playlist-option tv-focus" disabled={saving} onClick={()=>pendingFile&&void appendFile(playlist,pendingFile)}><span className="quick-icon"><ListMusic size={17}/></span><span><strong>{playlist.name}</strong><small>{playlist.entries?.length??0} videos</small></span><Plus size={16}/></button>)}</div><div className="modal-actions"><button className="btn tv-focus" onClick={()=>{setPendingFile(null);window.history.replaceState({},"","/playlists")}}>Cancel</button><button className="btn btn-primary tv-focus" onClick={()=>{setError("");setCreating(true)}}><Plus size={14}/> New playlist</button></div></>}
    </section></div>}
  </div>;
}
