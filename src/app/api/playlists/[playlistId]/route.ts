import { NextRequest, NextResponse } from "next/server";
import { getPCloudOwnerId } from "@/lib/pcloud-owner";
import { isPCloudMedia } from "@/lib/pcloud-api";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

type PlaylistEntry = { id: string; fileId: string; name: string; contentType?: string; startSeconds: number; endSeconds: number | null };
type PlaylistUpdate = { name?: unknown; entries?: unknown };

function logDatabaseError(operation: string, error: { code?: string; message?: string }) {
  console.error(`[playlists:${operation}]`, { code: error.code ?? "unknown", message: error.message ?? "No database error message" });
}

function validateEntries(value: unknown): value is PlaylistEntry[] {
  if (!Array.isArray(value)) return false;
  return value.every((entry) => {
    if (typeof entry !== "object" || entry === null) return false;
    const item = entry as Record<string, unknown>;
    return typeof item.id === "string" && item.id.length <= 100 &&
      typeof item.fileId === "string" && /^\d{1,20}$/.test(item.fileId) &&
      typeof item.name === "string" && item.name.length <= 1024 &&
    (item.contentType === undefined || (typeof item.contentType === "string" && item.contentType.length <= 255)) &&
    isPCloudMedia({ name: item.name, contenttype: typeof item.contentType === "string" ? item.contentType : undefined }) &&
      typeof item.startSeconds === "number" && Number.isFinite(item.startSeconds) && item.startSeconds >= 0 &&
      (item.endSeconds === null || (typeof item.endSeconds === "number" && Number.isFinite(item.endSeconds) && item.endSeconds >= item.startSeconds));
  });
}

async function context(request: NextRequest, playlistId: string) {
  const owner = await getPCloudOwnerId(request);
  if (!owner.ownerId) return { error: NextResponse.json({ error: owner.error }, { status: owner.responseStatus ?? 401 }) };
  const supabase = getSupabaseAdmin();
  if (!supabase) return { error: NextResponse.json({ error: "Playlist storage is not configured. Set SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY on the server." }, { status: 503 }) };
  if (!/^[0-9a-f-]{36}$/i.test(playlistId)) return { error: NextResponse.json({ error: "Invalid playlist ID." }, { status: 400 }) };
  return { ownerId: owner.ownerId, supabase };
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ playlistId: string }> }) {
  const { playlistId } = await params;
  const ctx = await context(request, playlistId);
  if ("error" in ctx) return ctx.error;
  let body: PlaylistUpdate;
  try { body = await request.json() as PlaylistUpdate; } catch { return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }); }
  const update: { name?: string; entries?: PlaylistEntry[]; updated_at: string } = { updated_at: new Date().toISOString() };
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || body.name.trim().length < 1 || body.name.trim().length > 100) return NextResponse.json({ error: "Playlist name must be 1–100 characters." }, { status: 400 });
    update.name = body.name.trim();
  }
  if (body.entries !== undefined) {
    if (!validateEntries(body.entries)) return NextResponse.json({ error: "Playlist entries are invalid." }, { status: 400 });
    update.entries = body.entries;
  }
  const { data, error } = await ctx.supabase.from("cloudplay_playlists").update(update).eq("id", playlistId).eq("pcloud_user_id", ctx.ownerId).select("id,name,entries,created_at,updated_at").maybeSingle();
  if (error) {
    logDatabaseError("save", error);
    const message = error.code === "42P01"
      ? "Playlist table is missing. Run supabase/migrations/202612090001_cloudplay_playlists.sql in Supabase SQL Editor."
      : error.code === "42501"
        ? "Supabase denied playlist storage access. Check service_role grants and server credentials."
        : `Supabase could not save this playlist (database error ${error.code ?? "unknown"}).`;
    return NextResponse.json({ error: message }, { status: 502 });
  }
  if (!data) return NextResponse.json({ error: "Playlist not found." }, { status: 404 });
  return NextResponse.json({ playlist: data }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ playlistId: string }> }) {
  const { playlistId } = await params;
  const ctx = await context(request, playlistId);
  if ("error" in ctx) return ctx.error;
  const { data, error } = await ctx.supabase.from("cloudplay_playlists").delete().eq("id", playlistId).eq("pcloud_user_id", ctx.ownerId).select("id").maybeSingle();
  if (error) {
    logDatabaseError("delete", error);
    return NextResponse.json({ error: `Supabase could not delete this playlist (database error ${error.code ?? "unknown"}).` }, { status: 502 });
  }
  if (!data) return NextResponse.json({ error: "Playlist not found." }, { status: 404 });
  return new NextResponse(null, { status: 204 });
}
