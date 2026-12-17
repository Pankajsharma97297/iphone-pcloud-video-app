import { NextRequest, NextResponse } from "next/server";
import { getPCloudSession } from "@/lib/pcloud-session";
import { createStreamGrant } from "@/lib/stream-grant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const session = getPCloudSession(request);
  if (!session) {
    return NextResponse.json({ error: "Connect pCloud to create a playback link." }, { status: 401 });
  }

  let body: { fileId?: unknown };
  try {
    body = await request.json() as { fileId?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const fileId = typeof body.fileId === "string" ? body.fileId.trim() : "";
  if (!/^\d{1,20}$/.test(fileId)) {
    return NextResponse.json({ error: "Invalid pCloud file ID." }, { status: 400 });
  }

  const issued = createStreamGrant(session, fileId);
  if (!issued) {
    return NextResponse.json(
      { error: "Stream grant signing is unavailable. Set STREAM_GRANT_SECRET or PCLOUD_CLIENT_SECRET." },
      { status: 503 },
    );
  }

  const streamUrl = new URL(`/api/pcloud/stream/${encodeURIComponent(fileId)}`, request.nextUrl.origin);
  streamUrl.searchParams.set("grant", issued.grant);
  const resolvedStreamUrl = streamUrl.toString();

  return NextResponse.json(
    {
      streamUrl: resolvedStreamUrl,
      vlcIosUrl: `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(resolvedStreamUrl)}`,
      vlcUrl: `vlc://${resolvedStreamUrl}`,
      infuseUrl: `infuse://x-callback-url/play?url=${encodeURIComponent(resolvedStreamUrl)}`,
      expiresAt: issued.expiresAt,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
