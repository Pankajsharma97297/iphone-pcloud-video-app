import type { PCloudSession } from "@/lib/pcloud-session";

export type PCloudMetadata = {
  id?: string;
  name?: string;
  isfolder?: boolean;
  folderid?: number | string;
  fileid?: number | string;
  parentfolderid?: number | string;
  modified?: string;
  size?: number | string;
  category?: number;
  contenttype?: string;
  duration?: string;
  contents?: PCloudMetadata[];
};

export type PCloudListedItem = {
  id: string;
  name: string;
  type: "folder" | "video" | "audio";
  folderId?: string;
  fileId?: string;
  modified?: string;
  size?: number;
  contentType?: string;
  duration?: string;
  folderPath?: string;
};

type PCloudApiEnvelope = {
  result?: number;
  error?: string;
};

const GENERIC_MIME_TYPES = new Set(["application/octet-stream", "binary/octet-stream"]);
const VIDEO_EXTENSIONS = /\.(mp4|m4v|mov|mkv|avi|webm|wmv|flv|mpeg|mpg|3gp|3g2|ts|mts|m2ts|ogv)$/i;
const AUDIO_EXTENSIONS = /\.(mp3|m4a|aac|wav|flac|ogg|oga|opus|wma|alac|aiff|aif)$/i;

export class PCloudApiError extends Error {
  constructor(
    message: string,
    readonly result: number | null,
    readonly httpStatus: number,
    readonly method: string,
  ) {
    super(message);
    this.name = "PCloudApiError";
  }
}

export async function callPCloudApi<T extends PCloudApiEnvelope>(
  session: PCloudSession,
  method: "listfolder" | "userinfo" | "stat",
  params: Record<string, string> = {},
): Promise<T> {
  const url = new URL(method, `${session.apiHost}/`);
  url.searchParams.set("access_token", session.token);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }

  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new PCloudApiError("pCloud returned an invalid response.", null, response.status, method);
  }

  if (typeof data !== "object" || data === null) {
    throw new PCloudApiError("pCloud returned an invalid response.", null, response.status, method);
  }

  const envelope = data as PCloudApiEnvelope;
  if (!response.ok || envelope.result !== 0) {
    throw new PCloudApiError(
      typeof envelope.error === "string" ? envelope.error : "pCloud rejected the request.",
      typeof envelope.result === "number" ? envelope.result : null,
      response.status,
      method,
    );
  }

  return data as T;
}

export function isPCloudVideo(item: PCloudMetadata) {
  if (item.isfolder) return false;
  const name = item.name ?? "";
  const contentType = item.contenttype?.toLowerCase();
  if (contentType?.startsWith("video/") || contentType === "application/mp4") return true;
  // Explicit non-video MIME types take precedence, but generic MIME metadata
  // should not hide a video whose filename has a supported video extension.
  if (contentType && !GENERIC_MIME_TYPES.has(contentType)) return false;
  return VIDEO_EXTENSIONS.test(name);
}

export function isPCloudAudio(item: PCloudMetadata) {
  if (item.isfolder) return false;
  const name = item.name ?? "";
  const contentType = item.contenttype?.toLowerCase();
  if (contentType?.startsWith("audio/") || contentType === "application/ogg") return true;
  if (contentType && !GENERIC_MIME_TYPES.has(contentType)) return false;
  return AUDIO_EXTENSIONS.test(name);
}

export function isPCloudMedia(item: PCloudMetadata) {
  return isPCloudVideo(item) || isPCloudAudio(item);
}

function getIdentifier(item: PCloudMetadata, prefix: "d" | "f", numericId?: number | string) {
  if (typeof item.id === "string" && item.id.startsWith(prefix)) return item.id.slice(1);
  return numericId === undefined ? undefined : String(numericId);
}

function parseSize(size: number | string | undefined) {
  if (typeof size === "number" && Number.isFinite(size) && size >= 0) return size;
  if (typeof size === "string" && /^\d+$/.test(size)) return Number(size);
  return undefined;
}

export function toPCloudListedItem(item: PCloudMetadata): PCloudListedItem | null {
  if (!item.name) return null;
  if (item.isfolder) {
    const folderId = getIdentifier(item, "d", item.folderid);
    if (folderId === undefined) return null;
    return {
      id: `d${folderId}`,
      name: item.name,
      type: "folder",
      folderId,
      modified: item.modified,
    };
  }
  const mediaType = isPCloudVideo(item) ? "video" : isPCloudAudio(item) ? "audio" : null;
  if (!mediaType) return null;
  const fileId = getIdentifier(item, "f", item.fileid);
  if (fileId === undefined) return null;
  return {
    id: `f${fileId}`,
    name: item.name,
    type: mediaType,
    fileId,
    modified: item.modified,
    size: parseSize(item.size),
    contentType: item.contenttype,
    duration: item.duration,
  };
}

export function getPCloudApiStatus(error: PCloudApiError) {
  if (error.result === 1000 || error.result === 2000) return 401;
  if (error.result === 2003) return 403;
  if (error.result === 2005) return 404;
  return 502;
}
