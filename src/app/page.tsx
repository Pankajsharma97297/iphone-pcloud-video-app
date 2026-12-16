"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, FolderOpen, HardDrive, ListMusic, Music, Play, Plus, RotateCw, Video } from "lucide-react";
import { PageHeading } from "@/components/app-shell";
import { EmptyState, PCloudBanner, PlaylistPlaceholder, StatCard } from "@/components/ui";
import { loadPlaybackResume, type PlaybackResumeState } from "@/lib/playback-resume";
import { usePCloudConnection } from "@/lib/use-pcloud-connection";
import { formatBytes } from "@/lib/format-bytes";

type DashboardItem = { id: string; name: string; type: "video" | "audio"; fileId?: string; size?: number; folderPath?: string };
type DashboardData = {
  folderCount: number;
  videoCount: number;
  audioCount?: number;
  mediaCount?: number;
  usedBytes: number | null;
  quotaBytes: number | null;
  items: DashboardItem[];
  truncated?: boolean;
  error?: string;
};

function playerHref(item: DashboardItem) {
  if (!item.fileId) return "/files";
  return `/player?fileid=${encodeURIComponent(item.fileId)}&name=${encodeURIComponent(item.name)}`;
}

function resumeHref(resume: PlaybackResumeState) {
  if (resume.mode === "playlist" && resume.playlistId) {
    return `/player?playlist=${encodeURIComponent(resume.playlistId)}&resume=1`;
  }
  return `/player?fileid=${encodeURIComponent(resume.fileId)}&name=${encodeURIComponent(resume.fileName)}&resume=1`;
}

function formatResumeTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

export default function Dashboard() {
  const connection = usePCloudConnection();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [playlistCount, setPlaylistCount] = useState<number | null>(null);
  const [playlistError, setPlaylistError] = useState("");
  const [playlistsLoading, setPlaylistsLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [resumeState, setResumeState] = useState<PlaybackResumeState | null>(null);

  useEffect(() => {
    if (connection === "connected") setResumeState(loadPlaybackResume());
    else if (connection === "disconnected") setResumeState(null);
  }, [connection]);

  useEffect(() => {
    if (connection !== "connected") {
      setLoading(connection === "checking");
      setData(null);
      return;
    }
    let active = true;
    setLoading(true);
    fetch("/api/dashboard", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as DashboardData;
        if (!response.ok) throw new Error(result.error || `Could not load dashboard (${response.status}).`);
        if (active) { setData(result); setError(""); }
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load pCloud dashboard data.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [connection, refreshKey]);

  useEffect(() => {
    if (connection !== "connected") {
      setPlaylistCount(null);
      setPlaylistError("");
      setPlaylistsLoading(connection === "checking");
      return;
    }
    let active = true;
    setPlaylistsLoading(true);
    fetch("/api/playlists", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as { playlists?: unknown[]; error?: string };
        if (!response.ok) throw new Error(result.error || `Could not load playlists (${response.status}).`);
        if (active) { setPlaylistCount(result.playlists?.length ?? 0); setPlaylistError(""); }
      })
      .catch((reason: unknown) => { if (active) setPlaylistError(reason instanceof Error ? reason.message : "Could not load playlists."); })
      .finally(() => { if (active) setPlaylistsLoading(false); });
    return () => { active = false; };
  }, [connection, refreshKey]);

  function refreshDashboard() {
    setRefreshKey((current) => current + 1);
  }
  const statsUnavailable = connection === "disconnected" || connection === "error" || Boolean(error);
  const storageFoot = data?.quotaBytes === null || data?.quotaBytes === undefined ? "pCloud storage used" : `${formatBytes(data.quotaBytes)} total storage`;
  const scanFoot = data?.truncated ? "In scanned folders" : "Across all folders";
  const totalMedia = data?.mediaCount ?? ((data?.videoCount ?? 0) + (data?.audioCount ?? 0));
  const mediaFoot = `${data?.videoCount ?? 0} videos · ${data?.audioCount ?? 0} audio`;
  const previewItems = (data?.items ?? []).filter((item) => item.type === "video" || item.type === "audio").slice(0, 6);

  return <div className="content">
    <PageHeading title="Good to see you" description="Your media library at a glance." action={<button className="btn btn-sm tv-focus" onClick={refreshDashboard} disabled={loading||playlistsLoading||connection!=="connected"}><RotateCw size={14} className={loading||playlistsLoading?"refreshing":""}/> Refresh data</button>}/>
    <PCloudBanner/>
    {error&&<div className="notice" role="alert">{error}{connection==="disconnected"&&<> <a className="text-link" href="/api/auth/pcloud">Connect pCloud</a></>}</div>}
    <div className="stat-grid" aria-busy={loading}>
      <StatCard label="MEDIA FILES" value={loading?"…":statsUnavailable?"—":String(totalMedia)} foot={statsUnavailable?"pCloud data unavailable":loading?"Loading from pCloud":mediaFoot} icon={<Video size={17}/>}/>
      <StatCard label="FOLDERS" value={loading?"…":statsUnavailable?"—":String(data?.folderCount??0)} foot={statsUnavailable?"pCloud data unavailable":loading?"Loading from pCloud":scanFoot} icon={<FolderOpen size={17}/>}/>
      <StatCard label="PLAYLISTS" value={playlistsLoading?"…":playlistError?"—":String(playlistCount??0)} foot={playlistError|| (playlistsLoading?"Checking saved playlists":"Synced to your account")} icon={<ListMusic size={17}/>}/>
      <StatCard label="STORAGE USED" value={loading?"…":statsUnavailable?"—":formatBytes(data?.usedBytes)} foot={statsUnavailable?"Usage from your account":loading?"Loading from pCloud":storageFoot} icon={<HardDrive size={17}/>}/>
    </div>
    <section className="section"><div className="section-heading"><h2>Jump back in</h2></div><div className="quick-grid">
      <Link className="card quick-card tv-focus" href="/files"><span className="quick-icon"><FolderOpen size={19}/></span><span><strong>Browse your files</strong><small>Explore videos, audio, and folders</small></span><ArrowRight size={15} style={{marginLeft:"auto",color:"#94a3b8"}}/></Link>
      <Link className="card quick-card tv-focus" href="/player"><span className="quick-icon"><Play size={19}/></span><span><strong>Open media player</strong><small>Start watching or listening</small></span><ArrowRight size={15} style={{marginLeft:"auto",color:"#94a3b8"}}/></Link>
      <Link className="card quick-card tv-focus" href="/playlists"><span className="quick-icon"><Plus size={19}/></span><span><strong>Create a playlist</strong><small>Build your next watch list</small></span><ArrowRight size={15} style={{marginLeft:"auto",color:"#94a3b8"}}/></Link>
    </div></section>
    {connection==="connected"&&<section className="section"><div className="section-heading"><h2>From your pCloud</h2><Link className="text-link" href="/files?mode=videos">View all media <ArrowRight size={13} style={{verticalAlign:"-2px"}}/></Link></div>{loading?<div className="card empty-state" aria-busy="true">Scanning your pCloud folders for videos and audio…</div>:error?<div className="card empty-state" role="alert">{error}</div>:<div className="quick-grid">{previewItems.map(item=><Link className="card quick-card tv-focus" key={item.id} href={playerHref(item)}><span className="quick-icon">{item.type==="audio"?<Music size={19}/>:<Video size={19}/>}</span><span><strong>{item.name}</strong><small>{item.folderPath ? `${item.folderPath} · ` : ""}{item.type === "audio" ? "Audio" : "Video"} · pCloud</small></span><ArrowRight size={15} style={{marginLeft:"auto",color:"#94a3b8"}}/></Link>)}{previewItems.length===0&&<div className="card empty-state">No supported video or audio files found in your pCloud library.</div>}</div>}</section>}
    <div className="split section">
      <section><div className="section-heading"><h2>Continue watching</h2><Link className="text-link" href="/player">Open player <ArrowRight size={13} style={{verticalAlign:"-2px"}}/></Link></div>{resumeState?<Link className="card quick-card tv-focus" href={resumeHref(resumeState)}><span className="quick-icon"><Play size={19} fill="currentColor"/></span><span><strong>{resumeState.fileName}</strong><small>{resumeState.playlistName?`${resumeState.playlistName} · `:""}Resume from {formatResumeTime(resumeState.positionSeconds)}</small></span><span className="btn btn-primary btn-sm" style={{marginLeft:"auto"}}>Resume</span></Link>:<div className="card"><EmptyState kind="videos" title="Nothing playing yet" copy="Recently played videos and audio will appear here as you play from your pCloud library." action={<Link href="/files" className="btn btn-sm">Browse files</Link>}/></div>}</section>
      <section><div className="section-heading"><h2>Your playlists</h2><Link className="text-link" href="/playlists">View all <ArrowRight size={13} style={{verticalAlign:"-2px"}}/></Link></div><PlaylistPlaceholder refreshKey={refreshKey}/></section>
    </div>
  </div>;
}
