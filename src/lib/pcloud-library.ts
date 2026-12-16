import {
  callPCloudApi,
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
  items: PCloudListedItem[];
  videoCount: number;
  audioCount: number;
  folderCount: number;
  scannedFolders: number;
  truncated: boolean;
};

type ScanOptions = {
  maxFolders?: number;
  concurrency?: number;
  maxDurationMs?: number;
};

type FolderQueueItem = {
  folderId: string;
  folderPath: string;
};

/**
 * Walks the pCloud folder tree breadth-first using single-folder listfolder calls
 * because pCloud rejects listfolder(folderid=0, recursive=1) with result 1101.
 */
export async function scanPCloudLibrary(
  session: PCloudSession,
  options: ScanOptions = {},
): Promise<PCloudLibraryScanResult> {
  const maxFolders = options.maxFolders ?? 400;
  const concurrency = options.concurrency ?? 8;
  const maxDurationMs = options.maxDurationMs ?? 12000;
  const startedAt = Date.now();

  const rootResult = await callPCloudApi<ListFolderResponse>(session, "listfolder", { folderid: "0" });
  if (!rootResult.metadata || (rootResult.metadata.contents !== undefined && !Array.isArray(rootResult.metadata.contents))) {
    throw new Error("pCloud root folder response is missing valid contents.");
  }

  const visitedFolders = new Set<string>(["0"]);
  const seenFileIds = new Set<string>();
  const items: PCloudListedItem[] = [];
  const queue: FolderQueueItem[] = [];
  let folderCount = 0;
  let videoCount = 0;
  let audioCount = 0;
  let scannedFolders = 1;
  let truncated = false;

  function collectContents(contents: PCloudMetadata[] | undefined, folderPath: string) {
    for (const entry of contents ?? []) {
      const listed = toPCloudListedItem(entry);
      if (!listed) continue;

      if (listed.type === "folder" && listed.folderId) {
        if (visitedFolders.has(listed.folderId)) continue;
        visitedFolders.add(listed.folderId);
        folderCount += 1;
        const nextPath = folderPath ? `${folderPath} / ${listed.name}` : listed.name;
        queue.push({ folderId: listed.folderId, folderPath: nextPath });
      } else if ((listed.type === "video" || listed.type === "audio") && listed.fileId) {
        if (seenFileIds.has(listed.fileId)) continue;
        seenFileIds.add(listed.fileId);
        if (listed.type === "video") videoCount += 1;
        else audioCount += 1;
        items.push(folderPath ? { ...listed, folderPath } : listed);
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

  return {
    items,
    videoCount,
    audioCount,
    folderCount,
    scannedFolders,
    truncated,
  };
}
