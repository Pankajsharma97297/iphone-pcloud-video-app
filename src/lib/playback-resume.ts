export type PlaybackResumeState = {
  mode: "playlist" | "direct";
  playlistId?: string;
  playlistName?: string;
  entryId?: string;
  entryIndex?: number;
  fileId: string;
  fileName: string;
  positionSeconds: number;
  updatedAt: number;
};

const STORAGE_KEY = "cloudplay:resume-v1";

export function loadPlaybackResume(): PlaybackResumeState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlaybackResumeState> | null;
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.mode !== "playlist" && parsed.mode !== "direct") return null;
    if (typeof parsed.fileId !== "string" || !/^\d{1,20}$/.test(parsed.fileId)) return null;
    if (typeof parsed.fileName !== "string" || !parsed.fileName) return null;
    if (typeof parsed.positionSeconds !== "number" || !Number.isFinite(parsed.positionSeconds) || parsed.positionSeconds < 0) return null;
    return {
      mode: parsed.mode,
      playlistId: typeof parsed.playlistId === "string" ? parsed.playlistId : undefined,
      playlistName: typeof parsed.playlistName === "string" ? parsed.playlistName : undefined,
      entryId: typeof parsed.entryId === "string" ? parsed.entryId : undefined,
      entryIndex: typeof parsed.entryIndex === "number" && Number.isInteger(parsed.entryIndex) && parsed.entryIndex >= 0 ? parsed.entryIndex : 0,
      fileId: parsed.fileId,
      fileName: parsed.fileName,
      positionSeconds: parsed.positionSeconds,
      updatedAt: typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function savePlaybackResume(state: PlaybackResumeState) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}
