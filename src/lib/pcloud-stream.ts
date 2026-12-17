import { createHash } from "node:crypto";
import { callPCloudApi, isPCloudVideo, PCloudApiError, PCloudMetadata } from "@/lib/pcloud-api";
import type { PCloudSession } from "@/lib/pcloud-session";

const DEFAULT_RELAY_CHUNK_BYTES = 6 * 1024 * 1024; // 6 MiB reduces round-trips on large videos while finishing inside serverless limits.
const envChunkBytes = Number(process.env.STREAM_CHUNK_BYTES);
export const MAX_RELAY_CHUNK_BYTES =
  Number.isFinite(envChunkBytes) && envChunkBytes >= 1024 * 1024 && envChunkBytes <= 16 * 1024 * 1024
    ? Math.floor(envChunkBytes)
    : DEFAULT_RELAY_CHUNK_BYTES;
export const LINK_CACHE_TTL_MS = 5 * 60 * 1000;
const LINK_EXPIRY_SAFETY_MS = 30 * 1000;
const MAX_CACHE_ENTRIES = 500;

const GENERIC_MIME_TYPES = new Set(["application/octet-stream", "binary/octet-stream"]);

const EXTENSION_MIME_MAP: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  ogv: "video/ogg",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  wmv: "video/x-ms-wmv",
  flv: "video/x-flv",
  ts: "video/mp2t",
  mts: "video/mp2t",
  m2ts: "video/mp2t",
  mpeg: "video/mpeg",
  mpg: "video/mpeg",
  "3gp": "video/3gpp",
  "3g2": "video/3gpp2",
};

type FileStatResponse = { result: number; metadata?: PCloudMetadata };
type LinkResponse = { result: number; error?: string; hosts?: string[]; path?: string; expires?: string };

export type ResolvedStreamTarget = {
  fileId: string;
  fileName: string;
  size?: number;
  contentType: string;
  hosts: string[];
  path: string;
  expiresAt: number;
};

export type ClampedRangeResult =
  | { kind: "none" }
  | { kind: "invalid" }
  | { kind: "passthrough"; headerValue: string }
  | { kind: "range"; start: number; end?: number; headerValue: string };

export class PCloudStreamError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "PCloudStreamError";
  }
}

export function parseFileSize(size: number | string | undefined): number | undefined {
  if (typeof size === "number" && Number.isFinite(size) && size >= 0) return Math.floor(size);
  if (typeof size === "string" && /^\d+$/.test(size)) {
    const parsed = Number(size);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

export function getExtensionFromName(fileName?: string): string {
  if (!fileName) return "";
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  return match ? match[1].toLowerCase() : "";
}

function normalizeMime(mime?: string | null): string | null {
  if (!mime) return null;
  const cleaned = mime.split(";")[0]?.trim().toLowerCase();
  if (!cleaned || GENERIC_MIME_TYPES.has(cleaned)) return null;
  return cleaned;
}

export function resolveVideoContentType(
  fileName?: string,
  upstreamContentType?: string | null,
  statContentType?: string | null,
): string {
  const upstreamMime = normalizeMime(upstreamContentType);
  if (upstreamMime && (upstreamMime.startsWith("video/") || upstreamMime === "application/mp4")) {
    return upstreamMime;
  }

  const statMime = normalizeMime(statContentType);
  if (statMime && (statMime.startsWith("video/") || statMime === "application/mp4")) {
    return statMime;
  }

  const ext = getExtensionFromName(fileName);
  if (ext && EXTENSION_MIME_MAP[ext]) {
    return EXTENSION_MIME_MAP[ext];
  }

  return upstreamMime ?? statMime ?? "video/mp4";
}

export function parseAndClampRange(
  rangeHeader: string | null,
  totalSize?: number,
  maxChunkBytes: number = MAX_RELAY_CHUNK_BYTES,
): ClampedRangeResult {
  if (!rangeHeader || !rangeHeader.trim()) return { kind: "none" };

  const trimmed = rangeHeader.trim();
  const unitMatch = /^bytes\s*=\s*(.+)$/i.exec(trimmed);
  if (!unitMatch) return { kind: "invalid" };

  const spec = unitMatch[1].trim();
  if (spec.includes(",")) {
    // Multi-part byte ranges are rarely sent by video players; forward as-is.
    return { kind: "passthrough", headerValue: trimmed };
  }

  // Suffix range: bytes=-<suffixLength>
  const suffixMatch = /^-(\d+)$/.exec(spec);
  if (suffixMatch) {
    const suffixLength = Number(suffixMatch[1]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return { kind: "invalid" };
    if (totalSize !== undefined) {
      if (totalSize === 0) return { kind: "invalid" };
      const start = Math.max(0, totalSize - suffixLength);
      const end = Math.min(totalSize - 1, start + maxChunkBytes - 1);
      return { kind: "range", start, end, headerValue: `bytes=${start}-${end}` };
    }
    const cappedSuffix = Math.min(suffixLength, maxChunkBytes);
    return { kind: "passthrough", headerValue: `bytes=-${cappedSuffix}` };
  }

  const rangeMatch = /^(\d+)-(\d*)$/.exec(spec);
  if (!rangeMatch) return { kind: "invalid" };

  const start = Number(rangeMatch[1]);
  const requestedEnd = rangeMatch[2] ? Number(rangeMatch[2]) : undefined;

  if (!Number.isSafeInteger(start) || start < 0) return { kind: "invalid" };
  if (requestedEnd !== undefined && (!Number.isSafeInteger(requestedEnd) || requestedEnd < start)) {
    return { kind: "invalid" };
  }

  if (totalSize !== undefined) {
    if (start >= totalSize) return { kind: "invalid" };
    const maxAllowedEnd = totalSize - 1;
    const chunkCapEnd = start + maxChunkBytes - 1;
    const end = requestedEnd !== undefined
      ? Math.min(requestedEnd, maxAllowedEnd, chunkCapEnd)
      : Math.min(maxAllowedEnd, chunkCapEnd);
    return { kind: "range", start, end, headerValue: `bytes=${start}-${end}` };
  }

  const chunkCapEnd = start + maxChunkBytes - 1;
  const end = requestedEnd !== undefined ? Math.min(requestedEnd, chunkCapEnd) : chunkCapEnd;
  return { kind: "range", start, end, headerValue: `bytes=${start}-${end}` };
}

const targetCache = new Map<string, ResolvedStreamTarget>();
const inflightLookups = new Map<string, Promise<ResolvedStreamTarget>>();

function buildCacheKey(session: PCloudSession, fileId: string): string {
  const tokenHash = createHash("sha256").update(session.token).digest("hex").slice(0, 24);
  return `${session.apiHost}|${tokenHash}|${fileId}`;
}

function setCachedTarget(key: string, target: ResolvedStreamTarget) {
  if (targetCache.has(key)) targetCache.delete(key);
  while (targetCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = targetCache.keys().next().value;
    if (!oldestKey) break;
    targetCache.delete(oldestKey);
  }
  targetCache.set(key, target);
}

function computeExpiresAt(expiresRaw?: string, now: number = Date.now()): number {
  const maxAllowed = now + LINK_CACHE_TTL_MS;
  if (!expiresRaw) return maxAllowed;
  const parsedMs = Date.parse(expiresRaw);
  if (!Number.isFinite(parsedMs)) return maxAllowed;
  return Math.min(maxAllowed, Math.max(now + 10_000, parsedMs - LINK_EXPIRY_SAFETY_MS));
}

export function evictCachedStreamTarget(session: PCloudSession, fileId: string) {
  targetCache.delete(buildCacheKey(session, fileId));
}

export function clearStreamTargetCache() {
  targetCache.clear();
  inflightLookups.clear();
}

export type StreamLookupDeps = {
  fetchStat?: (session: PCloudSession, fileId: string) => Promise<FileStatResponse>;
  fetchLink?: (session: PCloudSession, fileId: string) => Promise<{ ok: boolean; body: LinkResponse }>;
  now?: () => number;
};

async function defaultFetchStat(session: PCloudSession, fileId: string): Promise<FileStatResponse> {
  return callPCloudApi<FileStatResponse>(session, "stat", { fileid: fileId });
}

async function defaultFetchLink(session: PCloudSession, fileId: string): Promise<{ ok: boolean; body: LinkResponse }> {
  const linkUrl = new URL("getfilelink", `${session.apiHost}/`);
  linkUrl.searchParams.set("access_token", session.token);
  linkUrl.searchParams.set("fileid", fileId);
  const response = await fetch(linkUrl, { cache: "no-store", signal: AbortSignal.timeout(15000) });
  const body = await response.json() as LinkResponse;
  return { ok: response.ok, body };
}

export async function getCachedOrFetchStreamTarget(
  session: PCloudSession,
  fileId: string,
  options?: { forceRefresh?: boolean; deps?: StreamLookupDeps },
): Promise<ResolvedStreamTarget> {
  const nowFn = options?.deps?.now ?? Date.now;
  const cacheKey = buildCacheKey(session, fileId);

  if (!options?.forceRefresh) {
    const cached = targetCache.get(cacheKey);
    if (cached && cached.expiresAt > nowFn()) {
      return cached;
    }
    if (cached) targetCache.delete(cacheKey);
  } else {
    targetCache.delete(cacheKey);
  }

  const existingInflight = inflightLookups.get(cacheKey);
  if (existingInflight && !options?.forceRefresh) {
    return existingInflight;
  }

  const fetchStat = options?.deps?.fetchStat ?? defaultFetchStat;
  const fetchLink = options?.deps?.fetchLink ?? defaultFetchLink;

  const lookupPromise = (async () => {
    const [stat, linkResult] = await Promise.all([
      fetchStat(session, fileId),
      fetchLink(session, fileId),
    ]);

    if (!stat.metadata || !isPCloudVideo(stat.metadata)) {
      throw new PCloudStreamError("This pCloud file is not a supported video.", 415);
    }

    const link = linkResult.body;
    if (!linkResult.ok || link.result !== 0 || !Array.isArray(link.hosts) || typeof link.path !== "string") {
      const providerError = link.error ?? "pCloud did not create a video stream link.";
      console.error("[pcloud-stream]", { stage: "link-generation", result: link.result ?? null, error: providerError });
      const status = link.result === 1000 || link.result === 2000 ? 401 : 502;
      throw new PCloudStreamError(providerError, status);
    }

    const hosts = link.hosts.filter((host) => /^[a-z0-9.-]+$/i.test(host) && host.endsWith(".pcloud.com"));
    if (hosts.length === 0) {
      throw new PCloudStreamError("pCloud returned no supported content server.", 502);
    }

    // Validate path against first host to guarantee it resolves cleanly on *.pcloud.com.
    const checkUrl = new URL(link.path, `https://${hosts[0]}`);
    if (checkUrl.hostname !== hosts[0] || !checkUrl.pathname.startsWith("/")) {
      throw new PCloudStreamError("pCloud returned an invalid content path.", 502);
    }

    const fileName = stat.metadata.name ?? "";
    const target: ResolvedStreamTarget = {
      fileId,
      fileName,
      size: parseFileSize(stat.metadata.size),
      contentType: resolveVideoContentType(fileName, null, stat.metadata.contenttype),
      hosts,
      path: link.path,
      expiresAt: computeExpiresAt(link.expires, nowFn()),
    };

    setCachedTarget(cacheKey, target);
    return target;
  })();

  inflightLookups.set(cacheKey, lookupPromise);
  try {
    return await lookupPromise;
  } catch (error) {
    if (error instanceof PCloudApiError) {
      throw error;
    }
    throw error;
  } finally {
    if (inflightLookups.get(cacheKey) === lookupPromise) {
      inflightLookups.delete(cacheKey);
    }
  }
}
