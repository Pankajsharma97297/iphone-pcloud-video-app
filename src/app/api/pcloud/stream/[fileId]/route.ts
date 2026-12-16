import { NextRequest, NextResponse } from "next/server";
import { callPCloudApi, isPCloudAudio, isPCloudMedia, PCloudApiError, PCloudMetadata } from "@/lib/pcloud-api";
import { getPCloudSession } from "@/lib/pcloud-session";

type FileStatResponse = { result: number; metadata?: PCloudMetadata };
type LinkResponse = { result: number; error?: string; hosts?: string[]; path?: string };
export async function GET(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const session = getPCloudSession(request);
  if (!session) return NextResponse.json({ error: "Connect pCloud to stream this private file." }, { status: 401 });
  const { fileId } = await params;
  if (!/^\d{1,20}$/.test(fileId)) return NextResponse.json({ error: "Invalid pCloud file ID." }, { status: 400 });

  try {
    const stat = await callPCloudApi<FileStatResponse>(session, "stat", { fileid: fileId });
    if (!stat.metadata || !isPCloudMedia(stat.metadata)) return NextResponse.json({ error: "This pCloud file is not a supported video or audio file." }, { status: 415 });

    const linkUrl = new URL("getfilelink", `${session.apiHost}/`);
    linkUrl.searchParams.set("access_token", session.token);
    linkUrl.searchParams.set("fileid", fileId);
    const linkResponse = await fetch(linkUrl, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    const link = await linkResponse.json() as LinkResponse;
    if (!linkResponse.ok || link.result !== 0 || !Array.isArray(link.hosts) || typeof link.path !== "string") {
      const providerError = link.error ?? "pCloud did not create a media stream link.";
      console.error("[pcloud-stream]", { stage: "link-generation", result: link.result ?? null, error: providerError });
      return NextResponse.json({ error: providerError }, { status: link.result === 1000 || link.result === 2000 ? 401 : 502 });
    }

    const contentHost = link.hosts.find((host) => /^[a-z0-9.-]+$/i.test(host) && host.endsWith(".pcloud.com"));
    if (!contentHost) return NextResponse.json({ error: "pCloud returned no supported content server." }, { status: 502 });
    const contentUrl = new URL(link.path, `https://${contentHost}`);
    if (contentUrl.hostname !== contentHost || !contentUrl.pathname.startsWith("/")) return NextResponse.json({ error: "pCloud returned an invalid content path." }, { status: 502 });

    const headers = new Headers();
    const range = request.headers.get("range");
    if (range) headers.set("range", range);
    const controller = new AbortController();
    const connectTimeout = setTimeout(() => controller.abort(), 30000);
    let upstream: Response;
    try {
      upstream = await fetch(contentUrl, { headers, cache: "no-store", redirect: "follow", signal: controller.signal });
    } finally {
      clearTimeout(connectTimeout);
    }
    const fallbackType = isPCloudAudio(stat.metadata) ? "audio/mpeg" : "video/mp4";
    const forwarded = new Headers({
      "Content-Type": upstream.headers.get("content-type") ?? stat.metadata.contenttype ?? fallbackType,
      "Accept-Ranges": upstream.headers.get("accept-ranges") ?? "bytes",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    for (const name of ["content-length", "content-range", "last-modified", "etag"]) {
      const value = upstream.headers.get(name);
      if (value) forwarded.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers: forwarded });
  } catch (error) {
    if (error instanceof PCloudApiError) {
      console.error("[pcloud-stream]", { stage: error.method, result: error.result, httpStatus: error.httpStatus });
      return NextResponse.json({ error: error.message }, { status: error.result === 1000 || error.result === 2000 ? 401 : 502 });
    }
    console.error("[pcloud-stream]", { stage: "network", errorType: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "Could not stream this video from pCloud." }, { status: 502 });
  }
}

export async function HEAD(request: NextRequest, context: { params: Promise<{ fileId: string }> }) {
  const response = await GET(request, context);
  await response.body?.cancel().catch(() => undefined);
  return new Response(null, { status: response.status, headers: response.headers });
}
