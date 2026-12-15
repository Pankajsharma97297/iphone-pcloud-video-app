import { NextRequest, NextResponse } from "next/server";
import { getPCloudOwnerId } from "@/lib/pcloud-owner";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isPCloudVideo } from "@/lib/pcloud-api";

function databaseError(operation: string, error: { code?: string; message?: string; details?: string }) {
  // Keep full database errors in the server log only. Codes are useful for
  // identifying missing migrations (42P01), columns (42703), and grants (42501).
  console.error(`[playlists:${operation}]`, {
    code: error.code ?? "unknown",
    message: error.message ?? "No database error message",
  });
  if (error.code === "42P01") return "Playlist table is missing. Run supabase/migrations/202612090001_cloudplay_playlists.sql in Supabase SQL Editor.";
  if (error.code === "42703") return "Playlist table columns do not match this app. Re-run the CloudPlay Supabase migration.";
  if (error.code === "42501") return "Supabase denied playlist storage access. Check service_role grants and server credentials.";
  return `Supabase could not ${operation} playlists. Check the migration and server credentials (database error ${error.code ?? "unknown"}).`;
}

export async function GET(request: NextRequest) {
  const owner = await getPCloudOwnerId(request);
  const { ownerId, responseStatus } = owner;
  if (!ownerId) return NextResponse.json({ error: owner.error }, { status: responseStatus ?? 401 });
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Playlist storage is not configured. Set SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY on the server." }, { status: 503 });
  const { data, error } = await supabase.from("cloudplay_playlists").select("id,name,entries,created_at,updated_at").eq("pcloud_user_id", ownerId).order("updated_at", { ascending: false });
  if (error) return NextResponse.json({ error: databaseError("load", error) }, { status: 502 });
  const playlists = (data ?? []).map((playlist) => ({
    ...playlist,
    entries: Array.isArray(playlist.entries)
      ? playlist.entries.filter((entry) => {
        if (typeof entry !== "object" || entry === null || typeof entry.name !== "string") return false;
        const item = entry as Record<string, unknown>;
        const name = item.name;
        if (typeof name !== "string") return false;
        const contentType = typeof item.contentType === "string" ? item.contentType : undefined;
        return isPCloudVideo({ name, contenttype: contentType });
      })
      : [],
  }));
  return NextResponse.json({ playlists }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const owner = await getPCloudOwnerId(request);
  const { ownerId, responseStatus } = owner;
  if (!ownerId) return NextResponse.json({ error: owner.error }, { status: responseStatus ?? 401 });
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ error: "Playlist storage is not configured. Set SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY on the server." }, { status: 503 });
  let body: { name?: unknown };
  try { body = await request.json() as { name?: unknown }; } catch { return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }); }
  if (typeof body.name !== "string" || body.name.trim().length < 1 || body.name.trim().length > 100) {
    return NextResponse.json({ error: "Playlist name must be 1–100 characters." }, { status: 400 });
  }
  const { data, error } = await supabase.from("cloudplay_playlists").insert({ pcloud_user_id: ownerId, name: body.name.trim(), entries: [] }).select("id,name,entries,created_at,updated_at").single();
  if (error) return NextResponse.json({ error: databaseError("create", error) }, { status: 502 });
  return NextResponse.json({ playlist: data }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
