import { NextRequest, NextResponse } from "next/server";
import { getPCloudSession } from "@/lib/pcloud-session";

type PCloudEnvelope = { result?: number; error?: string; hosts?: string[]; path?: string; expires?: string };

async function apiCall(session: NonNullable<ReturnType<typeof getPCloudSession>>, method: "gethlslink" | "getfilelink", fileId: string, referer?: string) {
  const url = new URL(method, `${session.apiHost}/`);
  url.searchParams.set("access_token", session.token);
  url.searchParams.set("fileid", fileId);
  if (method === "gethlslink") url.searchParams.set("skipfilename", "1");
  const response = await fetch(url, { headers: referer ? { Referer: referer } : undefined, cache: "no-store", signal: AbortSignal.timeout(15000) });
  let body: PCloudEnvelope;
  try { body = await response.json() as PCloudEnvelope; }
  catch { return { method, httpStatus: response.status, providerResult: null, error: "Non-JSON response", linkGenerated: false, range: "not-tested" as const }; }
  if (!response.ok || body.result !== 0 || !Array.isArray(body.hosts) || typeof body.path !== "string") {
    return { method, httpStatus: response.status, providerResult: body.result ?? null, error: body.error ?? "Link generation failed", linkGenerated: false, range: "not-tested" as const };
  }

  // Probe only metadata/first byte. Never return a content URL, path or token to the client.
  const streamUrl = new URL(body.path, `https://${body.hosts[0]}`);
  const rangeResponse = await fetch(streamUrl, {
    method: "GET",
    headers: { Range: "bytes=0-0" },
    cache: "no-store",
    redirect: "follow",
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  const range = !rangeResponse ? "network-error" as const
    : rangeResponse.status === 206 ? "supported" as const
      : rangeResponse.status === 200 ? "ignored" as const
        : `http-${rangeResponse.status}` as const;
  // Cancel the probe body; the request intentionally asks for one byte only.
  await rangeResponse?.body?.cancel().catch(() => undefined);
  return {
    method,
    requestReferer: referer ?? "none (server-to-server)",
    httpStatus: response.status,
    providerResult: body.result,
    linkGenerated: true,
    expires: body.expires ?? null,
    range,
    rangeHttpStatus: rangeResponse?.status ?? null,
    contentType: rangeResponse?.headers.get("content-type") ?? null,
    acceptRanges: rangeResponse?.headers.get("accept-ranges") ?? null,
    error: range === "supported" ? null : "Generated link did not confirm byte-range seeking.",
  };
}

export async function GET(request: NextRequest) {
  const session = getPCloudSession(request);
  if (!session) return NextResponse.json({ error: "Connect pCloud before running this diagnostic." }, { status: 401 });
  const fileId = request.nextUrl.searchParams.get("fileid") ?? "";
  if (!/^\d{1,20}$/.test(fileId)) return NextResponse.json({ error: "Provide a numeric fileid from My Files." }, { status: 400 });
  try {
    const methods = await Promise.all([
      apiCall(session, "gethlslink", fileId),
      apiCall(session, "getfilelink", fileId),
      apiCall(session, "getfilelink", fileId, request.nextUrl.origin),
    ]);
    return NextResponse.json({
      fileId,
      note: "Diagnostic output contains no access token or generated stream URL. HTTP Range is probed with bytes=0-0.",
      methods,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[pcloud-playback-diagnostic]", { errorType: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: "The pCloud playback diagnostic request failed. Check server logs for the failure stage." }, { status: 502 });
  }
}
