import { NextRequest, NextResponse } from "next/server";
import { pcloudErrorResponse } from "@/lib/pcloud-http";
import { scanPCloudLibrary } from "@/lib/pcloud-library";
import { getPCloudSession } from "@/lib/pcloud-session";

export async function GET(request: NextRequest) {
  const session = getPCloudSession(request);
  if (!session) {
    return NextResponse.json(
      { error: "Connect pCloud to load your videos." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const forceRefresh = request.nextUrl?.searchParams.get("refresh") === "1";
    const scan = await scanPCloudLibrary(session, {
      maxFolders: 500,
      concurrency: 12,
      maxDurationMs: 7500,
      forceRefresh,
    });
    const items = [...scan.videos].sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json(
      {
        items,
        videoCount: items.length,
        folderCount: scan.folderCount,
        scannedFolders: scan.scannedFolders,
        truncated: scan.truncated,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return pcloudErrorResponse("[pcloud-videos]", "Could not load videos from pCloud.", error);
  }
}
