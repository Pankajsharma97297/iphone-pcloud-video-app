import { NextRequest, NextResponse } from "next/server";
import { getPCloudApiStatus, PCloudApiError } from "@/lib/pcloud-api";
import { getPCloudSession } from "@/lib/pcloud-session";
import { getCachedOrFetchStreamTarget, PCloudStreamError } from "@/lib/pcloud-stream";
import { buildTranscoderMasterUrl, getTranscoderConfig } from "@/lib/transcoder";
import { assessVideoPlayback, isIOSDevice } from "@/lib/video-compatibility";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const session = getPCloudSession(request);
  if (!session) {
    return NextResponse.json({ error: "Connect pCloud to stream this private video." }, { status: 401 });
  }

  const { fileId } = await params;
  if (!/^\d{1,20}$/.test(fileId)) {
    return NextResponse.json({ error: "Invalid pCloud file ID." }, { status: 400 });
  }

  const relayUrl = `/api/pcloud/stream/${encodeURIComponent(fileId)}`;
  const transcoder = getTranscoderConfig();
  if (!transcoder) {
    return NextResponse.json({ mode: "relay", streamUrl: relayUrl, transcoderConfigured: false }, { headers: { "Cache-Control": "no-store" } });
  }

  const preferHls = request.nextUrl.searchParams.get("prefer") === "hls";
  const fileNameHint = request.nextUrl.searchParams.get("name") ?? undefined;
  const isIOS = isIOSDevice(request.headers.get("user-agent") ?? "");
  const initialAssessment = assessVideoPlayback(fileNameHint, undefined, { isIOS });

  if (!preferHls && fileNameHint && initialAssessment.status === "supported") {
    return NextResponse.json(
      { mode: "relay", streamUrl: relayUrl, transcoderConfigured: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const target = await getCachedOrFetchStreamTarget(session, fileId);
    const assessment = assessVideoPlayback(target.fileName, target.contentType, { isIOS });
    if (!preferHls && assessment.status === "supported") {
      return NextResponse.json(
        { mode: "relay", streamUrl: relayUrl, transcoderConfigured: true },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const sourceUrl = new URL(target.path, `https://${target.hosts[0]}`).toString();
    const hlsUrl = buildTranscoderMasterUrl(transcoder, {
      fileId,
      sourceUrl,
      fileName: target.fileName,
    });

    return NextResponse.json(
      { mode: "hls", hlsUrl, streamUrl: relayUrl, transcoderConfigured: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof PCloudStreamError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof PCloudApiError) {
      return NextResponse.json({ error: error.message }, { status: getPCloudApiStatus(error) });
    }
    return NextResponse.json({ error: "Could not prepare video playback source." }, { status: 502 });
  }
}
