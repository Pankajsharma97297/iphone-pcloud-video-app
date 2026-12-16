import { NextRequest, NextResponse } from "next/server";
import { pcloudErrorResponse } from "@/lib/pcloud-http";
import { scanPCloudLibrary } from "@/lib/pcloud-library";
import { getPCloudSession } from "@/lib/pcloud-session";

export async function GET(request: NextRequest) {
  const session = getPCloudSession(request);
  if (!session) {
    return NextResponse.json(
      { error: "Connect pCloud to load your media library." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const scan = await scanPCloudLibrary(session, {
      maxFolders: 500,
      concurrency: 8,
      maxDurationMs: 14000,
    });
    const kind = request.nextUrl.searchParams.get("kind");
    const filtered = kind === "video" || kind === "audio"
      ? scan.items.filter((item) => item.type === kind)
      : scan.items;
    const items = [...filtered].sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json(
      {
        items,
        videoCount: scan.videoCount,
        audioCount: scan.audioCount,
        mediaCount: scan.items.length,
        folderCount: scan.folderCount,
        scannedFolders: scan.scannedFolders,
        truncated: scan.truncated,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return pcloudErrorResponse("[pcloud-videos]", "Could not load media from pCloud.", error);
  }
}
