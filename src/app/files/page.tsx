"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FileVideo, Folder, FolderOpen, Grid2X2, List, ListMusic, ListPlus, Play, Plus, Search, UploadCloud, Video, X } from "lucide-react";
import { PageHeading } from "@/components/app-shell";
import { EmptyState, PCloudBanner } from "@/components/ui";
import { usePCloudConnection } from "@/lib/use-pcloud-connection";
import { formatBytes } from "@/lib/format-bytes";
import { assessVideoPlayback } from "@/lib/video-compatibility";

type ListedItem = {
  id: string;
  name: string;
  type: "folder" | "video";
  folderId?: string;
  fileId?: string;
  modified?: string;
  size?: number;
  contentType?: string;
  duration?: string;
  folderPath?: string;
};
type BrowseMode = "folders" | "all";
type Breadcrumb = { id: string; name: string };
type FolderResponse = { folder: Breadcrumb; items: ListedItem[]; error?: string };
type AllVideosResponse = { items: ListedItem[]; truncated?: boolean; scannedFolders?: number; error?: string };
type PlaylistEntry = { id: string; fileId: string; name: string; contentType?: string; startSeconds: number; endSeconds: number | null };
type Playlist = { id: string; name: string; entries: PlaylistEntry[]; created_at: string; updated_at: string };
type PlaylistResponse = { playlists?: Playlist[]; playlist?: Playlist; error?: string };

const PAGE_SIZE = 100;

function readableDate(value?: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function playerHref(item: ListedItem) {
  if (!item.fileId) return "/player";
  const typeQuery = item.contentType ? `&type=${encodeURIComponent(item.contentType)}` : "";
  return `/player?fileid=${encodeURIComponent(item.fileId)}&name=${encodeURIComponent(item.name)}${typeQuery}`;
}

function formatCompatibilityBadge(item: ListedItem) {
  if (item.type !== "video") return null;
  const check = assessVideoPlayback(item.name, item.contentType);
  if (check.status === "supported") return null;
  return `${check.label} · Use MP4 for iOS/all browsers`;
}

export default function FilesPage() {
  const connection = usePCloudConnection();
  const [mode, setMode] = useState<BrowseMode>("folders");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [breadcrumbs, setBreadcrumbs] = useState<Breadcrumb[]>([{ id: "0", name: "All files" }]);
  const [items, setItems] = useState<ListedItem[]>([]);
  const [folderName, setFolderName] = useState("All files");
  const [truncated, setTruncated] = useState(false);
  const [filter, setFilter] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pendingFile, setPendingFile] = useState<ListedItem | null>(null);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [playlistsLoading, setPlaylistsLoading] = useState(false);
  const [playlistDialogBusy, setPlaylistDialogBusy] = useState(false);
  const [playlistDialogError, setPlaylistDialogError] = useState("");
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const folderId = breadcrumbs[breadcrumbs.length - 1]?.id ?? "0";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialQuery = params.get("q");
    if (initialQuery) setFilter(initialQuery);
    const initialFolderId = params.get("folderid");
    if (initialFolderId && /^\d{1,20}$/.test(initialFolderId)) {
      setBreadcrumbs([{ id: "0", name: "All files" }, { id: initialFolderId, name: params.get("foldername") || "Folder" }]);
      setMode("folders");
      return;
    }
    if (params.get("mode") === "videos" || initialQuery) {
      setMode("all");
    }
  }, []);

  const loadFolder = useCallback(async (id: string) => {
    setLoading(true);
    setError("");
    setTruncated(false);
    setVisibleLimit(PAGE_SIZE);
    try {
      const response = await fetch(`/api/files?folderid=${encodeURIComponent(id)}`, { cache: "no-store" });
      const data = await response.json() as FolderResponse;
      if (!response.ok) throw new Error(data.error || `Could not load this folder (${response.status}).`);
      if (!data.folder || !Array.isArray(data.items)) throw new Error("pCloud returned an unexpected folder response.");
      setItems(data.items);
      setFolderName(data.folder.name);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load files from pCloud.");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAllVideos = useCallback(async () => {
    setLoading(true);
    setError("");
    setVisibleLimit(PAGE_SIZE);
    try {
      const response = await fetch("/api/videos", { cache: "no-store" });
      const data = await response.json() as AllVideosResponse;
      if (!response.ok) throw new Error(data.error || `Could not load videos (${response.status}).`);
      if (!Array.isArray(data.items)) throw new Error("pCloud returned an unexpected videos response.");
      setItems(data.items);
      setTruncated(Boolean(data.truncated));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load videos from pCloud.");
      setItems([]);
      setTruncated(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (connection === "connected") {
      if (mode === "all") void loadAllVideos();
      else void loadFolder(folderId);
    } else if (connection === "disconnected") {
      setItems([]);
      setLoading(false);
      setError("");
    } else if (connection === "error") {
      setLoading(false);
      setError("Could not check the pCloud connection. Reload the page or reconnect your account.");
    }
  }, [connection, folderId, mode, loadAllVideos, loadFolder]);

  const query = filter.trim().toLowerCase();
  const visibleItems = items.filter((item) =>
    item.name.toLowerCase().includes(query) ||
    (item.folderPath?.toLowerCase().includes(query) ?? false),
  );
  const displayedItems = visibleItems.slice(0, visibleLimit);
  const remainingCount = Math.max(0, visibleItems.length - displayedItems.length);
  const openFolder = (item: ListedItem) => {
    if (!item.folderId) return;
    setMode("folders");
    setBreadcrumbs((current) => [...current, { id: item.folderId!, name: item.name }]);
  };
  const openBreadcrumb = (index: number) => {
    setMode("folders");
    setBreadcrumbs((current) => current.slice(0, index + 1));
  };

  async function openPlaylistDialog(item: ListedItem) {
    setPendingFile(item);
    setCreatingPlaylist(false);
    setNewPlaylistName("");
    setPlaylistDialogError("");
    setPlaylistsLoading(true);
    try {
      const response = await fetch("/api/playlists", { cache: "no-store" });
      const data = await response.json() as PlaylistResponse;
      if (!response.ok) throw new Error(data.error || `Could not load playlists (${response.status}).`);
      setPlaylists(data.playlists ?? []);
    } catch (reason) {
      setPlaylistDialogError(reason instanceof Error ? reason.message : "Could not load playlists.");
    } finally {
      setPlaylistsLoading(false);
    }
  }

  function closePlaylistDialog() {
    setPendingFile(null);
    setCreatingPlaylist(false);
    setNewPlaylistName("");
    setPlaylistDialogError("");
  }

  async function addFileToPlaylist(playlist: Playlist, file: ListedItem) {
    const entry: PlaylistEntry = {
      id: crypto.randomUUID(),
      fileId: file.fileId!,
      name: file.name,
      ...(file.contentType ? { contentType: file.contentType } : {}),
      startSeconds: 0,
      endSeconds: null,
    };
    const response = await fetch(`/api/playlists/${playlist.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries: [...(playlist.entries ?? []), entry] }),
    });
    const data = await response.json() as PlaylistResponse;
    if (!response.ok || !data.playlist) throw new Error(data.error || "Could not add this video to the playlist.");
    setPlaylists((current) => current.map((item) => item.id === data.playlist!.id ? data.playlist! : item));
    return data.playlist;
  }

  async function addToPlaylist(playlist: Playlist) {
    if (!pendingFile?.fileId) return;
    setPlaylistDialogBusy(true);
    setPlaylistDialogError("");
    try {
      const saved = await addFileToPlaylist(playlist, pendingFile);
      setNotice(`Added “${pendingFile.name}” to ${saved.name}.`);
      closePlaylistDialog();
    } catch (reason) {
      setPlaylistDialogError(reason instanceof Error ? reason.message : "Could not add this video to the playlist.");
    } finally {
      setPlaylistDialogBusy(false);
    }
  }

  async function createPlaylist() {
    const name = newPlaylistName.trim();
    if (!name || !pendingFile?.fileId) return;
    setPlaylistDialogBusy(true);
    setPlaylistDialogError("");
    try {
      const response = await fetch("/api/playlists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await response.json() as PlaylistResponse;
      if (!response.ok || !data.playlist) throw new Error(data.error || "Could not create playlist.");
      setPlaylists((current) => [data.playlist!, ...current]);
      setCreatingPlaylist(false);
      setNewPlaylistName("");
      try {
        const saved = await addFileToPlaylist(data.playlist, pendingFile);
        setNotice(`Created ${saved.name} and added “${pendingFile.name}”.`);
        closePlaylistDialog();
      } catch (reason) {
        setPlaylistDialogError(reason instanceof Error ? reason.message : "Playlist created, but the video could not be added.");
      }
    } catch (reason) {
      setPlaylistDialogError(reason instanceof Error ? reason.message : "Could not create playlist.");
    } finally {
      setPlaylistDialogBusy(false);
    }
  }

  useEffect(() => {
    if (!pendingFile) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closePlaylistDialog();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [pendingFile]);

  const emptyTitle = filter
    ? "No matching videos"
    : mode === "all"
      ? "No supported videos found"
      : "This folder is empty";
  const emptyCopy = filter
    ? "Try a different search term."
    : mode === "all"
      ? "No supported video files were found across your pCloud folders."
      : "There are no folders or videos in this pCloud folder.";

  return <div className="content">
    <PageHeading eyebrow="YOUR LIBRARY" title="My Files" description="Browse your pCloud video folders and videos." action={<button className="btn tv-focus" disabled title="Uploads are not available yet"><UploadCloud size={16}/> Upload</button>}/>
    <PCloudBanner/>
    <div className="toolbar">
      <div className="tabs" role="tablist" aria-label="Library view">
        <button role="tab" aria-selected={mode==="folders"} className={`tab tv-focus ${mode==="folders"?"active":""}`} onClick={()=>setMode("folders")}><FolderOpen size={14} style={{verticalAlign:"-2px",marginRight:5}}/>Browse folders</button>
        <button role="tab" aria-selected={mode==="all"} className={`tab tv-focus ${mode==="all"?"active":""}`} onClick={()=>setMode("all")}><Video size={14} style={{verticalAlign:"-2px",marginRight:5}}/>All videos</button>
      </div>
      <label className="search"><Search size={16}/><input aria-label="Filter files" placeholder={mode==="all"?"Filter all videos...":"Filter this folder..."} value={filter} onChange={(event) => {setFilter(event.target.value);setVisibleLimit(PAGE_SIZE)}}/>{filter&&<button className="icon-btn" aria-label="Clear filter" onClick={()=>{setFilter("");setVisibleLimit(PAGE_SIZE)}}>×</button>}</label>
      <div className="tabs" aria-label="View mode"><button className={`tab tv-focus ${view==="grid"?"active":""}`} onClick={()=>setView("grid")} aria-label="Grid view"><Grid2X2 size={15}/></button><button className={`tab tv-focus ${view==="list"?"active":""}`} onClick={()=>setView("list")} aria-label="List view"><List size={15}/></button></div>
    </div>
    {mode === "folders" ? (
      <nav aria-label="Folder breadcrumbs" style={{display:"flex",alignItems:"center",gap:7,color:"#64748b",fontSize:11,margin:"18px 0 13px",flexWrap:"wrap"}}>
        <button className="text-link" onClick={()=>openBreadcrumb(0)}>My pCloud</button><span>›</span>
        {breadcrumbs.map((crumb,index)=><span key={`${crumb.id}-${index}`} style={{display:"contents"}}>{index>0&&<span>›</span>}{index===breadcrumbs.length-1?<strong style={{color:"#1e293b"}}>{crumb.name||folderName}</strong>:<button className="text-link" onClick={()=>openBreadcrumb(index)}>{crumb.name}</button>}</span>)}
      </nav>
    ) : (
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,color:"#64748b",fontSize:11,margin:"18px 0 13px",flexWrap:"wrap"}}>
        <span>Showing {visibleItems.length} video{visibleItems.length===1?"":"s"} across your pCloud folders{truncated?" (first 500 folders scanned — use Browse folders for deeper folders)":""}.</span>
      </div>
    )}
    {notice&&<div className="notice notice-success" role="status">{notice}<button className="icon-btn" aria-label="Dismiss message" onClick={()=>setNotice("")} style={{float:"right",padding:0}}><X size={15}/></button></div>}
    {error?<div className="card"><EmptyState kind="files" title="Could not load pCloud files" copy={error} action={connection==="disconnected"?<a className="btn btn-primary btn-sm tv-focus" href="/api/auth/pcloud">Connect pCloud</a>:<button className="btn btn-sm tv-focus" onClick={()=>void (mode==="all"?loadAllVideos():loadFolder(folderId))}>Retry</button>}/></div>
    :connection==="disconnected"?<div className="card"><EmptyState kind="files" title="Connect pCloud to see your files" copy="Sign in to load real folders and videos from your pCloud account." action={<a className="btn btn-primary btn-sm tv-focus" href="/api/auth/pcloud">Connect pCloud</a>}/></div>
    :loading||connection==="checking"?<div className="card" aria-label="Loading files" aria-busy="true"><div className="empty-state"><div className="empty-icon"><FolderOpen size={22}/></div><strong>{mode==="all"?"Scanning your pCloud library…":"Loading your pCloud files…"}</strong><p>{mode==="all"?"Finding videos across your folders and subfolders.":"Fetching folders and videos from your account."}</p></div></div>
    :visibleItems.length===0?<div className="card"><EmptyState kind="files" title={emptyTitle} copy={emptyCopy}/></div>
    :view==="grid"?<div className="file-grid">{displayedItems.map(item=>{const compatNote=formatCompatibilityBadge(item);return item.type==="folder"?<button key={item.id} className="card file-card tv-focus folder-card" onClick={()=>openFolder(item)}><div className="thumbnail folder-thumbnail"><Folder size={42} fill="#4d8df0" strokeWidth={1.5}/></div><div className="file-info"><FolderOpen size={17} className="folder-icon"/><span style={{minWidth:0}}><strong title={item.name}>{item.name}</strong><small>Folder · {readableDate(item.modified)}</small></span></div></button>:<div key={item.id} className="card file-card"><Link href={playerHref(item)} className="thumbnail video-thumbnail tv-focus" aria-label={`Play ${item.name}`}><FileVideo size={33}/><span className="play-badge"><Play size={17} fill="currentColor"/></span>{item.duration&&<span className="duration">{item.duration}</span>}</Link><div className="file-info"><FileVideo size={17} className="folder-icon"/><span style={{minWidth:0,flex:1}}><Link href={playerHref(item)} className="tv-focus" style={{display:"block"}}><strong title={item.name}>{item.name}</strong></Link><small title={item.folderPath}>{item.folderPath ? `${item.folderPath} · ` : ""}{formatBytes(item.size)} · {readableDate(item.modified)}</small>{compatNote&&<small style={{color:"#b45309",fontWeight:600}}>{compatNote}</small>}</span><button className="btn btn-sm tv-focus" title="Add to playlist" aria-label={`Add ${item.name} to a playlist`} onClick={()=>void openPlaylistDialog(item)}><ListPlus size={15}/></button></div></div>})}</div>
    :<div className="card"><div className="list-head"><span>Name</span><span>{mode==="all"?"Folder":"Type"}</span><span>Modified</span><span>Size</span></div>{displayedItems.map(item=>{const compatNote=formatCompatibilityBadge(item);return <div className="list-row" key={item.id}><span className="list-title">{item.type==="folder"?<Folder size={17} className="folder-icon"/>:<FileVideo size={17} className="folder-icon"/>}{item.type==="folder"?<button className="text-link" onClick={()=>openFolder(item)}>{item.name}</button>:<><Link href={playerHref(item)} className="text-link tv-focus" style={{minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}} title={`Play ${item.name}`}>{item.name}</Link>{compatNote&&<span title={compatNote} style={{fontSize:10,color:"#b45309",background:"#fff7ed",border:"1px solid #fed7aa",borderRadius:6,padding:"2px 6px",flexShrink:0}}>{assessVideoPlayback(item.name,item.contentType).label}</span>}<button className="text-link tv-focus" aria-label={`Add ${item.name} to a playlist`} title="Add to playlist" onClick={()=>void openPlaylistDialog(item)}><ListPlus size={15}/></button></>}</span><span title={item.folderPath}>{item.type==="folder"?"Folder":mode==="all"?(item.folderPath||"Root"):"Video"}</span><span>{readableDate(item.modified)}</span><span>{item.type==="folder"?"—":formatBytes(item.size)}</span></div>})}</div>}
    {remainingCount>0&&<div className="section" style={{display:"flex",justifyContent:"center"}}><button type="button" className="btn tv-focus" onClick={()=>setVisibleLimit((current)=>current+PAGE_SIZE)}>Show more ({remainingCount} remaining)</button></div>}
    <div className="section" style={{display:"flex",gap:8,alignItems:"center",color:"#64748b",fontSize:11}}><FileVideo size={15}/> Showing supported videos only; switch to All videos to list every video across your folders.</div>
    {pendingFile&&<div className="modal-backdrop" onMouseDown={(event)=>{if(event.target===event.currentTarget)closePlaylistDialog()}}><section className="card playlist-modal" role="dialog" aria-modal="true" aria-labelledby="file-playlist-title">
      <button className="icon-btn modal-close tv-focus" aria-label="Close dialog" onClick={closePlaylistDialog}><X size={18}/></button>
      {playlistDialogError&&<div className="notice modal-error" role="alert">{playlistDialogError}</div>}
      {creatingPlaylist?<><p className="eyebrow">MY PLAYLISTS</p><h2 id="file-playlist-title">Create a playlist</h2><p className="modal-copy">Create a list and add “{pendingFile.name}” to it.</p><form className="modal-form" onSubmit={(event)=>{event.preventDefault();void createPlaylist()}}><label htmlFor="file-playlist-name">Playlist name</label><input id="file-playlist-name" className="playlist-name-input" autoFocus maxLength={100} value={newPlaylistName} onChange={(event)=>setNewPlaylistName(event.target.value)} placeholder="e.g. Weekend watchlist"/><div className="modal-actions"><button type="button" className="btn tv-focus" onClick={()=>setCreatingPlaylist(false)} disabled={playlistDialogBusy}>Cancel</button><button className="btn btn-primary tv-focus" disabled={playlistDialogBusy||!newPlaylistName.trim()}><Plus size={14}/>{playlistDialogBusy?"Creating…":"Create playlist"}</button></div></form></>
      :<><p className="eyebrow">MY FILES · ADD VIDEO</p><h2 id="file-playlist-title">Add “{pendingFile.name}”</h2><p className="modal-copy">Choose an existing playlist, or create a new one.</p><div className="modal-playlist-list">{playlistsLoading?<p className="modal-copy">Loading your playlists…</p>:playlists.length===0?<p className="modal-copy">No playlists yet. Create one to start your video list.</p>:playlists.map((playlist)=><button key={playlist.id} className="modal-playlist-option tv-focus" disabled={playlistDialogBusy} onClick={()=>void addToPlaylist(playlist)}><span className="quick-icon"><ListMusic size={17}/></span><span><strong>{playlist.name}</strong><small>{playlist.entries?.length??0} videos</small></span><Plus size={16}/></button>)}</div><div className="modal-actions"><button className="btn tv-focus" onClick={closePlaylistDialog} disabled={playlistDialogBusy}>Cancel</button><button className="btn btn-primary tv-focus" onClick={()=>{setPlaylistDialogError("");setCreatingPlaylist(true)}} disabled={playlistDialogBusy}><Plus size={14}/> New playlist</button></div></>}
    </section></div>}
  </div>;
}
