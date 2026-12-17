import { createHash } from "node:crypto";
import {
  callPCloudApi,
  isExcludedRootFolder,
  toPCloudListedItem,
  type PCloudListedItem,
  type PCloudMetadata,
} from "@/lib/pcloud-api";
import type { PCloudSession } from "@/lib/pcloud-session";

export type ListFolderResponse = {
  result: number;
  metadata?: PCloudMetadata;
};

export type PCloudLibraryScanResult = {
  videos: PCloudListedItem[];
  folderCount: number;
  scannedFolders: number;
  truncated: boolean;
};

type ScanOptions = {
  maxFolders?: number;
  concurrency?: number;
  maxDurationMs?: number;
  forceRefresh?: boolean;
};

type FolderQueueItem = {
  folderId: string;
  folderPath: string;
};

const SCAN_CACHE_TTL_MS = 90_000;
const MAX_SCAN_CACHE_ENTRIES = 100;
const scanCache = new Map<string, { result: PCloudLibraryScanResult; expiresAt: number }>();
const inflightScans = new Map<string, Promise<PCloudLibraryScanResult>>();

function buildScanCacheKey(session: PCloudSession, maxFolders: number): string {
  const tokenHash = createHash("sha256").update(session.token).digest("hex").slice(0, 24);
  return `${session.apiHost}|${tokenHash}|${maxFolders}`;
}

function setCachedScan(key: string, result: PCloudLibraryScanResult) {
  if (scanCache.has(key)) scanCache.delete(key);
  while (scanCache.size >= MAX_SCAN_CACHE_ENTRIES) {
    const oldestKey = scanCache.keys().next().value;
    if (!oldestKey) break;
    scanCache.delete(oldestKey);
  }
  scanCache.set(key, { result, expiresAt: Date.now() + SCAN_CACHE_TTL_MS });
}

export function clearLibraryScanCache() {
  scanCache.clear();
  inflightScans.clear();
}

/**
 * Walks the pCloud folder tree breadth-first using single-folder listfolder calls
 * because pCloud rejects listfolder(folderid=0, recursive=1) with result 1101.
 */
export async function scanPCloudLibrary(
  session: PCloudSession,
  options: ScanOptions = {},
): Promise<PCloudLibraryScanResult> {
  const maxFolders = options.maxFolders ?? 400;
  const concurrency = options.concurrency ?? 12;
  const maxDurationMs = options.maxDurationMs ?? 7500;
  const cacheKey = buildScanCacheKey(session, maxFolders);

  if (!options.forceRefresh) {
    const cached = scanCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
    if (cached) scanCache.delete(cacheKey);

    const existingInflight = inflightScans.get(cacheKey);
    if (existingInflight) return existingInflight;
  } else {
    scanCache.delete(cacheKey);
  }

  const scanPromise = (async (): Promise<PCloudLibraryScanResult> => {
    const startedAt = Date.now();

    const rootResult = await callPCloudApi<ListFolderResponse>(session, "listfolder", { folderid: "0" });
    if (!rootResult.metadata || (rootResult.metadata.contents !== undefined && !Array.isArray(rootResult.metadata.contents))) {
      throw new Error("pCloud root folder response is missing valid contents.");
    }

    const visitedFolders = new Set<string>(["0"]);
    const seenFileIds = new Set<string>();
    const videos: PCloudListedItem[] = [];
    const queue: FolderQueueItem[] = [];
    let folderCount = 0;
    let scannedFolders = 1;
    let truncated = false;

    function collectContents(contents: PCloudMetadata[] | undefined, folderPath: string) {
      const isRoot = folderPath === "";
      for (const entry of contents ?? []) {
        const listed = toPCloudListedItem(entry);
        if (!listed) continue;

        if (listed.type === "folder" && listed.folderId) {
          if (isRoot && isExcludedRootFolder(listed.name)) continue;
          if (visitedFolders.has(listed.folderId)) continue;
          visitedFolders.add(listed.folderId);
          folderCount += 1;
          const nextPath = folderPath ? `${folderPath} / ${listed.name}` : listed.name;
          queue.push({ folderId: listed.folderId, folderPath: nextPath });
        } else if (listed.type === "video" && listed.fileId) {
          if (seenFileIds.has(listed.fileId)) continue;
          seenFileIds.add(listed.fileId);
          videos.push(folderPath ? { ...listed, folderPath } : listed);
        }
      }
    }

    collectContents(rootResult.metadata.contents, "");

    let cursor = 0;
    while (cursor < queue.length) {
      const remainingBudget = maxFolders - scannedFolders;
      if (remainingBudget <= 0 || Date.now() - startedAt >= maxDurationMs) {
        truncated = true;
        break;
      }

      const batchSize = Math.min(concurrency, remainingBudget, queue.length - cursor);
      const batch = queue.slice(cursor, cursor + batchSize);
      cursor += batchSize;
      scannedFolders += batch.length;

      const results = await Promise.all(
        batch.map(async (folder) => {
          try {
            const response = await callPCloudApi<ListFolderResponse>(session, "listfolder", {
              folderid: folder.folderId,
            });
            return { folderPath: folder.folderPath, contents: response.metadata?.contents };
          } catch {
            // Skip inaccessible/shared folders without failing the whole library scan.
            return null;
          }
        }),
      );

      for (const result of results) {
        if (result) collectContents(result.contents, result.folderPath);
      }
    }

    const result: PCloudLibraryScanResult = {
      videos,
      folderCount,
      scannedFolders,
      truncated,
    };
    setCachedScan(cacheKey, result);
    return result;
  })();

  inflightScans.set(cacheKey, scanPromise);
  try {
    return await scanPromise;
  } finally {
    if (inflightScans.get(cacheKey) === scanPromise) {
      inflightScans.delete(cacheKey);
    }
  }
}
