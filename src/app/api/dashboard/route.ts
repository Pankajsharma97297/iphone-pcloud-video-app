import { NextRequest, NextResponse } from "next/server";
import { callPCloudApi } from "@/lib/pcloud-api";
import { pcloudErrorResponse } from "@/lib/pcloud-http";
import { scanPCloudLibrary } from "@/lib/pcloud-library";
import { getPCloudSession } from "@/lib/pcloud-session";

type UserInfoResponse = {
  result: number;
  quota?: number;
  usedquota?: number;
};

function toBytes(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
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
    const forceRefresh = request.nextUrl?.searchParams.get("refresh") === "1";
    const [library, userInfo] = await Promise.all([
      scanPCloudLibrary(session, { maxFolders: 300, concurrency: 12, maxDurationMs: 7500, forceRefresh }),
      callPCloudApi<UserInfoResponse>(session, "userinfo"),
    ]);

    return NextResponse.json(
      {
        folderCount: library.folderCount,
        videoCount: library.videos.length,
        items: library.videos.slice(0, 12),
        truncated: library.truncated,
        usedBytes: toBytes(userInfo.usedquota),
        quotaBytes: toBytes(userInfo.quota),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return pcloudErrorResponse("[pcloud-dashboard]", "Could not load dashboard data from pCloud.", error);
  }
}
