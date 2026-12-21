"use client";

import Hls from "hls.js";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Maximize, Pause, Play, RotateCw, SkipBack, SkipForward, Volume2 } from "lucide-react";
import { PageHeading } from "@/components/app-shell";
import { loadPlaybackResume, savePlaybackResume } from "@/lib/playback-resume";
import { usePCloudConnection } from "@/lib/use-pcloud-connection";
import { assessVideoPlayback, describeVideoPlaybackError, isIOSDevice } from "@/lib/video-compatibility";
import { clampClipTime, clampPlaybackStart, nextEntryIndex, replayStartPosition, shouldAdvanceEntry } from "@/lib/playback-logic";

type Entry = { id: string; fileId: string; name: string; contentType?: string; startSeconds: number; endSeconds: number | null };
type Playlist = { id: string; name: string; entries: Entry[] };
type ApiResult = { playlists?: Playlist[]; error?: string };
type PlaybackSourceResponse = {
  mode?: "hls" | "relay";
  hlsUrl?: string;
  streamUrl?: string;
  error?: string;
};
type ExternalLinks = {
  fileId: string;
  streamUrl: string;
  vlcIosUrl: string;
  vlcUrl: string;
  infuseUrl: string;
};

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
  const [buffering, setBuffering] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [scrubPosition, setScrubPosition] = useState<number | null>(null);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [playbackMode, setPlaybackMode] = useState<"relay" | "hls">("relay");
  const [externalLinks, setExternalLinks] = useState<ExternalLinks | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [clientPlatform, setClientPlatform] = useState<{ isIOS: boolean; ready: boolean }>({ isIOS: false, ready: false });
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const continueRef = useRef(false);
  const resumeSeekRef = useRef<{ entryId: string; positionSeconds: number } | null>(null);
  const lastSavedAtRef = useRef(0);
  const lastPlayedTimeRef = useRef(-1);
  const advancedEntryRef = useRef("");
  const endedEntryRef = useRef("");
  const scrubRef = useRef<number | null>(null);
  const pointerScrubbingRef = useRef(false);
  const keyboardSeekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestedPlaylistRef = useRef<string>("");

  useEffect(() => {
    setClientPlatform({
      isIOS: isIOSDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
      ready: true,
    });

    const params = new URLSearchParams(window.location.search);
    const fileId = params.get("fileid");
    const shouldResume = params.get("resume") === "1";
    const requestedPlaylist = params.get("playlist") ?? "";
    requestedPlaylistRef.current = requestedPlaylist;

    if (fileId && /^\d{1,20}$/.test(fileId)) {
      const name = params.get("name")?.trim() || "pCloud Video";
      const contentType = params.get("type")?.trim() || undefined;
      const entryId = `direct-${fileId}`;
      const saved = shouldResume ? loadPlaybackResume() : null;
      if (saved && saved.mode === "direct" && saved.fileId === fileId) {
        resumeSeekRef.current = { entryId, positionSeconds: saved.positionSeconds };
      }
      setDirectEntry({ id: entryId, fileId, name, contentType, startSeconds: 0, endSeconds: null });
    }
  }, []);

  const selected = playlists.find((playlist) => playlist.id === playlistId) ?? null;
  const entries = selected?.entries ?? [];
  const active = directEntry ?? entries[entryIndex] ?? null;
  const fallbackStreamUrl = active ? `/api/pcloud/stream/${encodeURIComponent(active.fileId)}` : "";

  const compatibility = useMemo(() => {
    const canPlayType = clientPlatform.ready && typeof document !== "undefined"
      ? (mime: string) => document.createElement("video").canPlayType(mime)
      : undefined;
    return assessVideoPlayback(active?.name, active?.contentType, {
      isIOS: clientPlatform.isIOS,
      canPlayType,
    });
  }, [active?.contentType, active?.name, clientPlatform.isIOS, clientPlatform.ready]);

  const persistPosition = useCallback(
    (currentPosition: number, force = false) => {
      if (!active) return;
      const now = Date.now();
      if (!force && now - lastSavedAtRef.current < 2000) return;
      lastSavedAtRef.current = now;
      savePlaybackResume({
        mode: directEntry ? "direct" : "playlist",
        playlistId: directEntry ? undefined : selected?.id,
        playlistName: directEntry ? undefined : selected?.name,
        entryId: directEntry ? undefined : active.id,
        entryIndex: directEntry ? undefined : entryIndex,
        fileId: active.fileId,
        fileName: active.name,
        positionSeconds: currentPosition,
        updatedAt: now,
      });
    },
    [active, directEntry, entryIndex, selected?.id, selected?.name],
  );

  const fetchExternalLinks = useCallback(async (fileId: string, signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/pcloud/stream-grant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId }),
        cache: "no-store",
        signal,
      });
      if (!response.ok) return;
      const data = await response.json() as Partial<ExternalLinks>;
      if (data.streamUrl && data.vlcIosUrl && data.vlcUrl && data.infuseUrl) {
        setExternalLinks({
          fileId,
          streamUrl: data.streamUrl,
          vlcIosUrl: data.vlcIosUrl,
          vlcUrl: data.vlcUrl,
          infuseUrl: data.infuseUrl,
        });
      }
    } catch {
      // Ignore abort or grant-fetch failures.
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/playlists", { cache: "no-store" });
      const data = await response.json() as ApiResult;
      if (!response.ok) throw new Error(data.error || "Could not load playlists.");
      const available = data.playlists ?? [];
      setPlaylists(available);

      const saved = loadPlaybackResume();
      const requestedId = requestedPlaylistRef.current;
      const preferredId = requestedId && available.some((playlist) => playlist.id === requestedId)
        ? requestedId
        : saved?.mode === "playlist" && saved.playlistId && available.some((playlist) => playlist.id === saved.playlistId)
          ? saved.playlistId
          : available[0]?.id ?? "";

      setPlaylistId((current) => current && available.some((playlist) => playlist.id === current) ? current : preferredId);

      const targetPlaylist = available.find((playlist) => playlist.id === preferredId);
      if (targetPlaylist && saved?.mode === "playlist" && saved.playlistId === targetPlaylist.id && targetPlaylist.entries.length > 0) {
        const matchedIndex = saved.entryId
          ? targetPlaylist.entries.findIndex((entry) => entry.id === saved.entryId)
          : -1;
        const resolvedIndex = matchedIndex >= 0
          ? matchedIndex
          : Math.min(saved.entryIndex ?? 0, targetPlaylist.entries.length - 1);
        const resolvedEntry = targetPlaylist.entries[resolvedIndex];
        if (resolvedEntry) {
          setEntryIndex(resolvedIndex);
          resumeSeekRef.current = {
            entryId: resolvedEntry.id,
            positionSeconds: saved.positionSeconds,
          };
        }
      }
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

  const activeId = active?.id ?? "";
  const activeFileId = active?.fileId ?? "";
  const activeName = active?.name ?? "";
  const activeContentType = active?.contentType;
  const activeStartSeconds = active?.startSeconds ?? 0;

  useEffect(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (!activeId || !activeFileId) {
      setBuffering(false);
      setExternalLinks(null);
      return;
    }

    const controller = new AbortController();
    setError("");
    setCopiedLink(false);
    setExternalLinks(null);
    setPlaybackMode("relay");
    if (keyboardSeekTimerRef.current) {
      clearTimeout(keyboardSeekTimerRef.current);
      keyboardSeekTimerRef.current = null;
    }
    scrubRef.current = null;
    pointerScrubbingRef.current = false;
    lastPlayedTimeRef.current = -1;
    advancedEntryRef.current = "";
    setScrubPosition(null);
    const resumeTarget = resumeSeekRef.current?.entryId === activeId ? resumeSeekRef.current.positionSeconds : activeStartSeconds;
    setPosition(resumeTarget);
    setDuration(0);
    setPlaying(false);
    setBuffering(true);

    async function resolveAndAttach() {
      const video = videoRef.current;
      if (!video) return;

      let resolvedMode: "relay" | "hls" = "relay";
      let resolvedUrl = `/api/pcloud/stream/${encodeURIComponent(activeFileId)}`;
      const localCheck = assessVideoPlayback(activeName, activeContentType, {
        isIOS: isIOSDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
      });

      // Standard MP4/MOV/M4V attach immediately with zero extra API round-trip.
      if (localCheck.status !== "supported") {
        try {
          const res = await fetch(
            `/api/pcloud/playback-source/${encodeURIComponent(activeFileId)}?name=${encodeURIComponent(activeName)}`,
            { cache: "no-store", signal: controller.signal },
          );
          if (res.ok) {
            const data = await res.json() as PlaybackSourceResponse;
            if (data.mode === "hls" && data.hlsUrl) {
              resolvedMode = "hls";
              resolvedUrl = data.hlsUrl;
            } else if (data.streamUrl) {
              resolvedUrl = data.streamUrl;
            }
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
        }
      }

      if (controller.signal.aborted || !videoRef.current) return;
      setPlaybackMode(resolvedMode);

      if (resolvedMode === "hls") {
        // iPhone / iOS Safari plays HLS .m3u8 natively inside <video>; Android & Windows use hls.js.
        if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = resolvedUrl;
          return;
        }
        if (Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            backBufferLength: 60,
          });
          hlsRef.current = hls;
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal) {
              setBuffering(false);
              setPlaying(false);
              setError("HLS transcoding stream failed. Tap Retry or open in VLC.");
              void fetchExternalLinks(activeFileId, controller.signal);
            }
          });
          hls.loadSource(resolvedUrl);
          hls.attachMedia(video);
          return;
        }
      }

      video.src = resolvedUrl;
      if (localCheck.status !== "supported") {
        void fetchExternalLinks(activeFileId, controller.signal);
      }
    }

    void resolveAndAttach();

    return () => {
      controller.abort();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activeContentType, activeFileId, activeId, activeName, activeStartSeconds, fetchExternalLinks, reloadNonce]);

  function selectPlaylist(nextId: string) {
    setDirectEntry(null);
    resumeSeekRef.current = null;
    continueRef.current = false;
    setPlaying(false);
    setEntryIndex(0);
    setPlaylistId(nextId);
  }

  function stepTo(index: number, autoplay = false) {
    if (index < 0 || index >= entries.length) return;
    setDirectEntry(null);
    resumeSeekRef.current = null;
    continueRef.current = autoplay;
    setEntryIndex(index);
  }

  async function toggle() {
    const video = videoRef.current;
    if (!video || !active) return;
    if (video.paused) {
      try {
        if (endedEntryRef.current === active.id) {
          const restartAt = replayStartPosition(active.startSeconds, duration, active.endSeconds);
          advancedEntryRef.current = "";
          endedEntryRef.current = "";
          video.currentTime = restartAt;
          setPosition(restartAt);
          persistPosition(restartAt, true);
        }
        await video.play();
        setError("");
      } catch {
        setError(describeVideoPlaybackError({ errorCode: video.error?.code, compatibility }));
        void fetchExternalLinks(active.fileId);
      }
    } else {
      video.pause();
    }
  }

  function retryStream() {
    if (!active) return;
    if (position > active.startSeconds) {
      resumeSeekRef.current = { entryId: active.id, positionSeconds: position };
    }
    setError("");
    setBuffering(true);
    setReloadNonce((n) => n + 1);
  }

  function openFullscreen() {
    const video = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!video) return;
    if (typeof video.requestFullscreen === "function") {
      void video.requestFullscreen().catch(() => {
        video.webkitEnterFullscreen?.();
      });
    } else {
      video.webkitEnterFullscreen?.();
    }
  }

  async function copyExternalStreamUrl() {
    if (!externalLinks?.streamUrl) return;
    try {
      await navigator.clipboard.writeText(externalLinks.streamUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  function onLoadedMetadata() {
    const video = videoRef.current;
    if (!video || !active) return;
    const validDuration = Number.isFinite(video.duration) ? video.duration : 0;
    setDuration(validDuration);

    let initialTime = clampPlaybackStart(active.startSeconds, validDuration, active.endSeconds);
    if (resumeSeekRef.current?.entryId === active.id) {
      const maxAllowed = active.endSeconds ?? (validDuration > 0 ? validDuration : resumeSeekRef.current.positionSeconds);
      initialTime = Math.max(active.startSeconds, Math.min(maxAllowed, resumeSeekRef.current.positionSeconds));
      resumeSeekRef.current = null;
    } else if (validDuration > 0) {
      initialTime = Math.min(active.startSeconds, validDuration);
    }

    // Metadata is available here; assigning currentTime before this event can be ignored by browsers.
    video.currentTime = initialTime;
    setPosition(initialTime);
    setBuffering(false);
    if (continueRef.current) {
      continueRef.current = false;
      void video.play().catch(() => setError("The next playlist video could not start automatically."));
    }
  }

  async function handleVideoError() {
    const video = videoRef.current;
    const errorCode = video?.error?.code;
    setPlaying(false);
    setBuffering(false);

    if (active) {
      void fetchExternalLinks(active.fileId);
    }

    let serverMessage: string | null = null;
    if (fallbackStreamUrl && playbackMode === "relay" && (!errorCode || errorCode === 2 || errorCode === 4)) {
      try {
        const probe = await fetch(fallbackStreamUrl, { method: "HEAD", cache: "no-store" });
        if (!probe.ok) {
          const detail = await fetch(fallbackStreamUrl, { headers: { Range: "bytes=0-0" }, cache: "no-store" });
          const body = await detail.json().catch(() => null) as { error?: string } | null;
          if (body?.error) serverMessage = body.error;
        }
      } catch {
        // Ignore diagnostic probe errors and fall back to browser error description.
      }
    }

    setError(describeVideoPlaybackError({ errorCode, compatibility, serverMessage }));
  }

  function advance() {
    if (directEntry) {
      continueRef.current = false;
      setPlaying(false);
      return;
    }
    const nextIndex = nextEntryIndex(entryIndex, entries.length);
    if (nextIndex !== null) stepTo(nextIndex, true);
    else {
      continueRef.current = false;
      setPlaying(false);
    }
  }

  function enforceClipBoundary() {
    const video = videoRef.current;
    if (!video || !active || active.endSeconds === null || video.currentTime < active.endSeconds) return;

    const boundary = Math.min(active.endSeconds, duration || active.endSeconds);
    endedEntryRef.current = active.id;
    const shouldAdvance = shouldAdvanceEntry(active.id, video.currentTime, active.endSeconds, advancedEntryRef.current);
    if (shouldAdvance) advancedEntryRef.current = active.id;
    video.pause();
    if (video.currentTime !== boundary) video.currentTime = boundary;
    setPosition(boundary);
    persistPosition(boundary, true);

    if (shouldAdvance) advance();
  }

  function onTimeUpdate() {
    const video = videoRef.current;
    if (!video || !active) return;
    if (video.readyState >= 3 || (!video.paused && video.currentTime !== lastPlayedTimeRef.current)) {
      setBuffering(false);
    }
    lastPlayedTimeRef.current = video.currentTime;
    if (scrubRef.current === null) {
      setPosition(video.currentTime);
    }
    persistPosition(video.currentTime);
    enforceClipBoundary();
  }

  function seek(value: number) {
    const video = videoRef.current;
    if (!video || !active) return;
    const min = active.startSeconds;
    const clamped = clampClipTime(value, min, active.endSeconds, duration);
    if (video.readyState < 3) setBuffering(true);
    video.currentTime = clamped;
    setPosition(clamped);
    persistPosition(clamped, true);
  }

  function commitScrub() {
    pointerScrubbingRef.current = false;
    if (keyboardSeekTimerRef.current) {
      clearTimeout(keyboardSeekTimerRef.current);
      keyboardSeekTimerRef.current = null;
    }
    const target = scrubRef.current;
    if (target === null) return;
    scrubRef.current = null;
    setScrubPosition(null);
    seek(target);
  }

  function onScrubChange(value: number) {
    scrubRef.current = value;
    setScrubPosition(value);
    if (!pointerScrubbingRef.current) {
      if (keyboardSeekTimerRef.current) clearTimeout(keyboardSeekTimerRef.current);
      keyboardSeekTimerRef.current = setTimeout(() => {
        commitScrub();
      }, 150);
    }
  }

  const displayedPosition = scrubPosition ?? position;
  const clipEnd = active?.endSeconds ?? duration;
  const progressMax = Math.max(active?.startSeconds ?? 0, clipEnd);
  const showExternalActions = Boolean(active && externalLinks && error);

  return <div className="content"><PageHeading eyebrow="NOW PLAYING" title="Media Player" description="Play private pCloud videos directly or from your saved playlists."/><div className="player-layout"><section>
    <div className="card player-card"><div className="video-surface" style={{display:"block",minHeight:0,aspectRatio:"16 / 9"}}>
      <video
        ref={videoRef}
        key={active ? `${active.id}-${reloadNonce}` : "empty"}
        aria-label={active?`Playing ${active.name}`:"pCloud video playback"}
        controls={false}
        playsInline
        x-webkit-airplay="allow"
        preload={active ? "auto" : "metadata"}
        onLoadStart={()=>{if(active)setBuffering(true)}}
        onLoadedMetadata={onLoadedMetadata}
        onLoadedData={()=>setBuffering(false)}
        onCanPlay={()=>setBuffering(false)}
        onCanPlayThrough={()=>setBuffering(false)}
        onSeeking={()=>{if(videoRef.current&&videoRef.current.readyState<3)setBuffering(true);enforceClipBoundary()}}
        onSeeked={()=>{if(videoRef.current&&(videoRef.current.readyState>=2||videoRef.current.paused))setBuffering(false)}}
        onWaiting={()=>setBuffering(true)}
        onPlaying={()=>{setBuffering(false);setPlaying(true)}}
        onStalled={()=>{if(videoRef.current&&videoRef.current.readyState<3)setBuffering(true)}}
        onTimeUpdate={onTimeUpdate}
        onPlay={()=>setPlaying(true)}
        onPause={()=>{setPlaying(false);setBuffering(false);if(videoRef.current)persistPosition(videoRef.current.currentTime,true)}}
        onEnded={()=>{setBuffering(false);if(active)endedEntryRef.current=active.id;advance()}}
        onError={()=>void handleVideoError()}
        style={{width:"100%",height:"100%",maxHeight:"min(70vh,780px)",minHeight:"min(42vw,420px)",objectFit:"contain",background:"#05080d",display:active?"block":"none"}}
      />
      {!active&&<div className="video-center" style={{position:"absolute",inset:0}}><div className="cloud-mark"><Play size={25}/></div><strong style={{color:"#e2e8f0",fontSize:14}}>Ready when you are</strong><span>Choose a video from My Files or select a saved playlist.</span><Link href="/files" className="btn btn-primary btn-sm tv-focus" style={{marginTop:4}}>Browse pCloud files</Link></div>}
      {active&&buffering&&!error&&<div role="status" aria-label="Buffering" style={{position:"absolute",inset:0,display:"grid",placeItems:"center",pointerEvents:"none"}}><span className="player-spinner"/></div>}
      {error&&active&&<div role="alert" style={{position:"absolute",inset:"auto 12px 12px",padding:12,borderRadius:10,background:"#1f2937f2",color:"#fecaca",fontSize:12,display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}><span style={{flex:"1 1 200px"}}>{error}</span><div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{externalLinks&&<a href={clientPlatform.isIOS?externalLinks.vlcIosUrl:externalLinks.vlcUrl} className="btn btn-sm tv-focus" style={{background:"#1769ff",borderColor:"#1769ff",color:"#fff"}}><ExternalLink size={13}/>Open in VLC</a>}<button type="button" className="btn btn-sm tv-focus" onClick={retryStream} style={{background:"#334155",borderColor:"#475569",color:"#f8fafc"}}><RotateCw size={13}/>Retry</button></div></div>}
    </div>
      <div className="controls"><input className="timeline" type="range" aria-label="Playback position" min={active?.startSeconds??0} max={progressMax||1} step="0.1" value={Math.min(displayedPosition,progressMax||0)} onPointerDown={()=>{pointerScrubbingRef.current=true}} onTouchStart={()=>{pointerScrubbingRef.current=true}} onMouseDown={()=>{pointerScrubbingRef.current=true}} onChange={(event)=>onScrubChange(Number(event.target.value))} onPointerUp={commitScrub} onPointerCancel={commitScrub} onTouchEnd={commitScrub} onTouchCancel={commitScrub} onMouseUp={commitScrub} onKeyUp={commitScrub} onBlur={commitScrub} disabled={!active||duration===0} style={{width:"100%",accentColor:"#1769ff"}}/><div className="controls-row"><div className="control-group"><button className="control tv-focus" aria-label="Previous entry" onClick={()=>stepTo(entryIndex-1,playing)} disabled={!active||Boolean(directEntry)||entryIndex===0}><SkipBack size={18}/></button><button className="control control-main tv-focus" aria-label={playing?"Pause":"Play"} onClick={()=>void toggle()} disabled={!active}>{playing?<Pause size={18}/>:<Play size={18} fill="currentColor"/>}</button><button className="control tv-focus" aria-label="Next entry" onClick={()=>stepTo(entryIndex+1,playing)} disabled={!active||Boolean(directEntry)||entryIndex>=entries.length-1}><SkipForward size={18}/></button><span className="timecode">{active?time(displayedPosition):"00:00"} / {active?time(clipEnd):"00:00"}</span></div><div className="control-group"><Volume2 size={18}/><input type="range" aria-label="Volume" min="0" max="1" step="0.05" value={volume} onChange={(event)=>{const next=Number(event.target.value);setVolume(next);if(videoRef.current)videoRef.current.volume=next}} style={{width:90,accentColor:"#60a5fa"}}/><button className="control tv-focus" aria-label="Fullscreen" onClick={openFullscreen} disabled={!active}><Maximize size={17}/></button></div></div></div>
    </div><div className="now-playing"><strong>{active?.name??"No video selected"}</strong><small>{directEntry?"Direct playback from your pCloud library":selected?`${selected.name} · Entry ${entryIndex+1} of ${entries.length} · Clip ${time(active?.startSeconds??0)}–${time(active?.endSeconds??null)}`:"Select a playlist from the queue panel or open a video from My Files."}</small></div>
    {showExternalActions&&externalLinks&&<div className="card" style={{padding:14,marginBottom:12,display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}><div style={{minWidth:0,flex:"1 1 240px"}}><strong style={{display:"block",fontSize:13}}>Play {compatibility.label} natively in an external player</strong><small style={{color:"#64748b",fontSize:11}}>Uses a 4-hour signed stream link without exposing your pCloud login token. Ideal for iPhone/iOS MKV, HEVC, and AC3/DTS files.</small></div><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><a href={clientPlatform.isIOS?externalLinks.vlcIosUrl:externalLinks.vlcUrl} className="btn btn-primary btn-sm tv-focus"><ExternalLink size={14}/>Open in VLC</a>{clientPlatform.isIOS&&<a href={externalLinks.infuseUrl} className="btn btn-sm tv-focus"><ExternalLink size={14}/>Open in Infuse</a>}<button type="button" className="btn btn-sm tv-focus" onClick={()=>void copyExternalStreamUrl()}>{copiedLink?<Check size={14}/>:<Copy size={14}/>}{copiedLink?"Copied":"Copy stream link"}</button></div></div>}
  </section><aside className="card queue"><div className="queue-head"><h2>Up next</h2><small>{entries.length} entries</small></div>
    {error&&<div className="notice" role="alert" style={{margin:12}}>{error}</div>}
    <label style={{display:"block",padding:"13px 14px 5px",fontSize:10,color:"#64748b"}}>Playlist</label><select className="playlist-name-input" aria-label="Choose playlist" style={{margin:"0 14px 12px",width:"calc(100% - 28px)"}} value={directEntry?"":playlistId} onChange={(event)=>selectPlaylist(event.target.value)} disabled={loading||playlists.length===0}><option value="">{loading?"Loading…":"Choose a playlist"}</option>{playlists.map((playlist)=><option value={playlist.id} key={playlist.id}>{playlist.name}</option>)}</select>
    {loading?<div className="queue-empty">Loading saved playlists…</div>:connection!=="connected"?<div className="queue-empty">Connect pCloud to load playlists.</div>:error&&!selected?<div className="queue-empty">{error}</div>:!selected||entries.length===0?<div className="queue-empty">This playlist has no entries yet.<br/><Link className="text-link" href="/files">Add videos from My Files</Link></div>:<div className="queue-entries">{entries.map((entry,index)=><button key={entry.id} className={`queue-entry tv-focus ${!directEntry&&index===entryIndex?"active":""}`} onClick={()=>stepTo(index,false)}><span className="queue-entry-number">{index+1}</span><span className="queue-entry-title">{entry.name}<small>{time(entry.startSeconds)} – {time(entry.endSeconds)}</small></span>{!directEntry&&index===entryIndex&&<Play size={14} fill="currentColor"/>}</button>)}</div>}
    <div style={{padding:"0 14px 14px"}}><Link href="/playlists" className="btn tv-focus" style={{width:"100%"}}>Manage playlists</Link></div>
  </aside></div></div>;
}
