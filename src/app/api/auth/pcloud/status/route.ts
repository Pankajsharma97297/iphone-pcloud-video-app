import { NextRequest, NextResponse } from "next/server";
import { callPCloudApi, PCloudApiError } from "@/lib/pcloud-api";
import { getPCloudSession } from "@/lib/pcloud-session";

type PCloudUserInfo = {
  result: number;
  email?: unknown;
  username?: unknown;
  name?: unknown;
  userid?: number | string;
};

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export async function GET(request: NextRequest) {
  const session = getPCloudSession(request);
  if (!session) return NextResponse.json({ connected: false }, { headers: { "Cache-Control": "no-store" } });

  try {
    const user = await callPCloudApi<PCloudUserInfo>(session, "userinfo");
    const email = nonEmptyString(user.email);
    const displayName = nonEmptyString(user.name) ?? nonEmptyString(user.username) ?? email;
    const userId = user.userid !== undefined && user.userid !== null ? String(user.userid) : null;
    const name = displayName ?? (userId ? `pCloud ID ${userId}` : null);

    if (!name) {
      return NextResponse.json({ connected: true }, { headers: { "Cache-Control": "no-store" } });
    }

    return NextResponse.json(
      {
        connected: true,
        account: {
          name,
          email,
          userId,
          region: session.locationId === "2" ? "Europe" : "US",
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof PCloudApiError && (error.result === 1000 || error.result === 2000)) {
      return NextResponse.json({ connected: false, reason: "session_expired" }, { headers: { "Cache-Control": "no-store" } });
    }
    console.error("[pcloud-status]", { method: error instanceof PCloudApiError ? error.method : "userinfo", result: error instanceof PCloudApiError ? error.result : null, httpStatus: error instanceof PCloudApiError ? error.httpStatus : null, errorType: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ connected: null, error: "Could not validate the pCloud session." }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
