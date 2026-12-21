import { NextRequest, NextResponse } from "next/server";
import { resolvePCloudStreamSession } from "@/lib/stream-grant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  if (!/^\d{1,20}$/.test(fileId)) return NextResponse.json({ error: "Invalid pCloud file ID." }, { status: 400 });
  const session = resolvePCloudStreamSession(request, fileId);
  if (!session) {
    return NextResponse.json({ error: "Connect pCloud to stream this private video." }, { status: 401 });
  }

  const relayUrl = `/api/pcloud/stream/${encodeURIComponent(fileId)}`;
  return NextResponse.json({ mode: "relay", streamUrl: relayUrl }, { headers: { "Cache-Control": "no-store" } });
}
