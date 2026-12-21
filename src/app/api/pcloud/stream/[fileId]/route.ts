import { NextRequest, NextResponse } from "next/server";
import { getPCloudApiStatus, PCloudApiError } from "@/lib/pcloud-api";
import type { PCloudSession } from "@/lib/pcloud-session";
import { resolvePCloudStreamSession } from "@/lib/stream-grant";
import {
  evictCachedStreamTarget,
  getCachedOrFetchStreamTarget,
  parseAndClampRange,
  PCloudStreamError,
  resolveVideoContentType,
  type ResolvedStreamTarget,
} from "@/lib/pcloud-stream";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UPSTREAM_CONNECT_TIMEOUT_MS = 20_000;
const MAX_HOSTS_PER_ATTEMPT = 3;

function buildUpstreamUrl(host: string, path: string): URL {
  const url = new URL(path, `https://${host}`);
  if (url.hostname !== host || !url.pathname.startsWith("/")) {
    throw new PCloudStreamError("pCloud returned an invalid content path.", 502);
  }
  return url;
}

async function fetchUpstreamFromTarget(
  target: ResolvedStreamTarget,
  options: { method: "GET" | "HEAD"; rangeHeader?: string; clientSignal: AbortSignal },
): Promise<Response> {
  const hosts = target.hosts.slice(0, MAX_HOSTS_PER_ATTEMPT);
  let lastResponse: Response | null = null;
  let lastError: unknown = null;

  for (const host of hosts) {
    if (options.clientSignal.aborted) {
      throw new DOMException("Client aborted", "AbortError");
    }

    const contentUrl = buildUpstreamUrl(host, target.path);
    const headers = new Headers();
    if (options.rangeHeader) headers.set("range", options.rangeHeader);

    const controller = new AbortController();
    const onClientAbort = () => controller.abort();
    options.clientSignal.addEventListener("abort", onClientAbort, { once: true });
    const connectTimeout = setTimeout(() => controller.abort(), UPSTREAM_CONNECT_TIMEOUT_MS);

    try {
      const response = await fetch(contentUrl, {
        method: options.method,
        headers,
        cache: "no-store",
        redirect: "follow",
        signal: controller.signal,
      });

      if (response.status < 500) {
        return response;
      }

      lastResponse = response;
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      lastError = error;
      if (options.clientSignal.aborted) throw error;
    } finally {
      clearTimeout(connectTimeout);
      options.clientSignal.removeEventListener("abort", onClientAbort);
    }
  }

  if (lastResponse) return lastResponse;
  throw lastError ?? new PCloudStreamError("Could not reach a pCloud content server.", 502);
}

async function fetchWithTargetRefresh(
  session: PCloudSession,
  fileId: string,
  options: { method: "GET" | "HEAD"; rangeHeader?: string; clientSignal: AbortSignal },
): Promise<{ target: ResolvedStreamTarget; upstream: Response }> {
  let target = await getCachedOrFetchStreamTarget(session, fileId);
  try {
    const upstream = await fetchUpstreamFromTarget(target, options);
    if (upstream.status !== 403 && upstream.status !== 404 && upstream.status !== 410 && upstream.status < 500) {
      return { target, upstream };
    }
    await upstream.body?.cancel().catch(() => undefined);
  } catch (error) {
    if (options.clientSignal.aborted) throw error;
  }

  evictCachedStreamTarget(session, fileId);
  target = await getCachedOrFetchStreamTarget(session, fileId, { forceRefresh: true });
  const upstream = await fetchUpstreamFromTarget(target, options);
  return { target, upstream };
}

function buildStreamHeaders(target: ResolvedStreamTarget, upstream?: Response): Headers {
  const contentType = resolveVideoContentType(
    target.fileName,
    upstream?.headers.get("content-type"),
    target.contentType,
  );
  const headers = new Headers({
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });

  if (upstream) {
    for (const name of ["content-length", "content-range", "last-modified", "etag"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
  } else if (target.size !== undefined) {
    headers.set("Content-Length", String(target.size));
  }

  return headers;
}

function handleStreamError(error: unknown, requestSignal: AbortSignal) {
  if (requestSignal.aborted || (error instanceof Error && error.name === "AbortError")) {
    return new Response(null, { status: 499 });
  }
  if (error instanceof PCloudStreamError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof PCloudApiError) {
    console.error("[pcloud-stream]", { stage: error.method, result: error.result, httpStatus: error.httpStatus });
    return NextResponse.json({ error: error.message }, { status: getPCloudApiStatus(error) });
  }
  console.error("[pcloud-stream]", { stage: "network", errorType: error instanceof Error ? error.name : "UnknownError" });
  return NextResponse.json({ error: "Could not stream this video from pCloud." }, { status: 502 });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  if (!/^\d{1,20}$/.test(fileId)) return NextResponse.json({ error: "Invalid pCloud file ID." }, { status: 400 });
  const session = resolvePCloudStreamSession(request, fileId);
  if (!session) return NextResponse.json({ error: "Connect pCloud to stream this private video." }, { status: 401 });

  try {
    const initialTarget = await getCachedOrFetchStreamTarget(session, fileId);
    const parsedRange = parseAndClampRange(request.headers.get("range"), initialTarget.size);

    if (parsedRange.kind === "invalid") {
      const headers = new Headers({
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
      });
      if (initialTarget.size !== undefined) {
        headers.set("Content-Range", `bytes */${initialTarget.size}`);
      }
      return new Response(null, { status: 416, headers });
    }

    const rangeHeader = parsedRange.kind === "none" ? undefined : parsedRange.headerValue;

    const { target, upstream } = await fetchWithTargetRefresh(session, fileId, {
      method: "GET",
      rangeHeader,
      clientSignal: request.signal,
    });

    if (upstream.status === 416) {
      await upstream.body?.cancel().catch(() => undefined);
      const headers = new Headers({
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
      });
      const contentRange = upstream.headers.get("content-range") ?? (target.size !== undefined ? `bytes */${target.size}` : null);
      if (contentRange) headers.set("Content-Range", contentRange);
      return new Response(null, { status: 416, headers });
    }

    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => undefined);
      console.error("[pcloud-stream]", { stage: "upstream-status", httpStatus: upstream.status });
      return NextResponse.json(
        { error: "pCloud could not serve this video range." },
        { status: upstream.status === 401 || upstream.status === 403 ? 502 : upstream.status },
      );
    }

    if (rangeHeader && upstream.status === 200) {
      await upstream.body?.cancel().catch(() => undefined);
      return NextResponse.json({ error: "pCloud did not honor the requested byte range." }, { status: 502 });
    }

    const forwarded = buildStreamHeaders(target, upstream);
    if (rangeHeader && upstream.status === 206 && !forwarded.has("content-range")) {
      await upstream.body?.cancel().catch(() => undefined);
      return NextResponse.json({ error: "pCloud returned an incomplete byte-range response." }, { status: 502 });
    }
    return new Response(upstream.body, { status: upstream.status, headers: forwarded });
  } catch (error) {
    return handleStreamError(error, request.signal);
  }
}

export async function HEAD(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  if (!/^\d{1,20}$/.test(fileId)) return NextResponse.json({ error: "Invalid pCloud file ID." }, { status: 400 });
  const session = resolvePCloudStreamSession(request, fileId);
  if (!session) return NextResponse.json({ error: "Connect pCloud to stream this private video." }, { status: 401 });

  try {
    const target = await getCachedOrFetchStreamTarget(session, fileId);
    if (target.size !== undefined) {
      return new Response(null, { status: 200, headers: buildStreamHeaders(target) });
    }

    const { target: refreshedTarget, upstream } = await fetchWithTargetRefresh(session, fileId, {
      method: "HEAD",
      clientSignal: request.signal,
    });
    await upstream.body?.cancel().catch(() => undefined);
    return new Response(null, {
      status: upstream.ok ? 200 : upstream.status,
      headers: buildStreamHeaders(refreshedTarget, upstream),
    });
  } catch (error) {
    return handleStreamError(error, request.signal);
  }
}
