import { NextRequest, NextResponse } from "next/server";
import { callPCloudApi, PCloudApiError } from "@/lib/pcloud-api";
import { getPCloudSession } from "@/lib/pcloud-session";

export async function GET(request: NextRequest) {
  const session = getPCloudSession(request);
  if (!session) return NextResponse.json({ connected: false }, { headers: { "Cache-Control": "no-store" } });

  try {
    await callPCloudApi<{ result: number }>(session, "userinfo");
    return NextResponse.json({ connected: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PCloudApiError && (error.result === 1000 || error.result === 2000)) {
      return NextResponse.json({ connected: false, reason: "session_expired" }, { headers: { "Cache-Control": "no-store" } });
    }
    console.error("[pcloud-status]", { method: error instanceof PCloudApiError ? error.method : "userinfo", result: error instanceof PCloudApiError ? error.result : null, httpStatus: error instanceof PCloudApiError ? error.httpStatus : null, errorType: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ connected: null, error: "Could not validate the pCloud session." }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
