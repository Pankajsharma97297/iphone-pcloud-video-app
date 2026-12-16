import { NextRequest, NextResponse } from "next/server";
import { callPCloudApi, isExcludedRootFolder, PCloudListedItem, PCloudMetadata, toPCloudListedItem } from "@/lib/pcloud-api";
import { pcloudErrorResponse } from "@/lib/pcloud-http";
import { getPCloudSession } from "@/lib/pcloud-session";

type ListFolderResponse = {
  result: number;
  metadata?: PCloudMetadata;
};

export async function GET(request: NextRequest) {
  const session = getPCloudSession(request);
  if (!session) {
    return NextResponse.json(
      { error: "Connect pCloud to browse your files." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const folderId = request.nextUrl.searchParams.get("folderid") ?? "0";
  if (!/^\d{1,20}$/.test(folderId)) {
    return NextResponse.json(
      { error: "folderid must be a numeric pCloud folder ID." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const result = await callPCloudApi<ListFolderResponse>(session, "listfolder", { folderid: folderId });
    const metadata = result.metadata;
    if (!metadata || (metadata.contents !== undefined && !Array.isArray(metadata.contents))) {
      throw new Error("pCloud folder response is missing valid contents.");
    }

    const items = (metadata.contents ?? [])
      .map(toPCloudListedItem)
      .filter((item): item is PCloudListedItem => {
        if (item === null) return false;
        if (folderId === "0" && item.type === "folder" && isExcludedRootFolder(item.name)) return false;
        return true;
      })
      .sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === "folder" ? -1 : 1);

    return NextResponse.json(
      { folder: { id: folderId, name: metadata.name ?? "Folder" }, items },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return pcloudErrorResponse("[pcloud-files]", "Could not load files from pCloud.", error);
  }
}
