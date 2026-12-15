import { NextRequest, NextResponse } from "next/server";
import { callPCloudApi, getPCloudApiStatus, isPCloudVideo, PCloudApiError, PCloudMetadata, toPCloudListedItem } from "@/lib/pcloud-api";
import { getPCloudSession } from "@/lib/pcloud-session";

type ListFolderResponse = {
  result: number;
  metadata?: PCloudMetadata;
};

type UserInfoResponse = {
  result: number;
  quota?: number;
  usedquota?: number;
};

function toBytes(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function countContents(contents: PCloudMetadata[] | undefined) {
  let folders = 0;
  let videos = 0;

  for (const item of contents ?? []) {
    if (item.isfolder) {
      folders += 1;
    } else if (isPCloudVideo(item)) {
      videos += 1;
    }
  }

  return { folders, videos };
}

export async function GET(request: NextRequest) {
  const session = getPCloudSession(request);
  if (!session) {
    return NextResponse.json(
      { error: "Connect pCloud to load your dashboard." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const [folderResult, userInfo] = await Promise.all([
      // pCloud currently rejects listfolder(folderid=0, recursive=1) with
      // result 1101. List the root without recursive and let My Files browse
      // nested folders one at a time.
      callPCloudApi<ListFolderResponse>(session, "listfolder", { folderid: "0" }),
      callPCloudApi<UserInfoResponse>(session, "userinfo"),
    ]);
    if (!folderResult.metadata || (folderResult.metadata.contents !== undefined && !Array.isArray(folderResult.metadata.contents))) {
      throw new Error("pCloud root folder response is missing valid contents.");
    }

    const rootContents = folderResult.metadata.contents ?? [];
    const rootItems = rootContents.map(toPCloudListedItem).filter((item) => item !== null);
    const rootFolders = rootItems.filter((item) => item.type === "folder" && item.folderId).slice(0, 25);
    const firstLevelContents = (await Promise.all(rootFolders.map(async (folder) => {
      try {
        const response = await callPCloudApi<ListFolderResponse>(session, "listfolder", { folderid: folder.folderId! });
        return response.metadata?.contents ?? [];
      } catch {
        // A single inaccessible/shared folder should not prevent the rest of
        // the dashboard from showing available account data.
        return [];
      }
    }))).flat();
    const { folders, videos: videoCount } = countContents([...rootContents, ...firstLevelContents]);
    const firstLevelItems = firstLevelContents.map(toPCloudListedItem).filter((item) => item !== null);
    const videoItems = [...rootItems, ...firstLevelItems].filter((item) => item.type === "video");
    return NextResponse.json(
      {
        folderCount: folders,
        videoCount,
        items: videoItems,
        usedBytes: toBytes(userInfo.usedquota),
        quotaBytes: toBytes(userInfo.quota),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof PCloudApiError) {
      console.error("[pcloud-dashboard]", {
        method: error.method,
        result: error.result,
        httpStatus: error.httpStatus,
        message: error.message,
      });
      return NextResponse.json(
        { error: error.message, pcloudResult: error.result },
        { status: getPCloudApiStatus(error), headers: { "Cache-Control": "no-store" } },
      );
    }

    console.error("[pcloud-dashboard]", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: "Could not load dashboard data from pCloud." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
