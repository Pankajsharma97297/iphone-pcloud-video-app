import "server-only";
import { callPCloudApi, getPCloudApiStatus, PCloudApiError } from "@/lib/pcloud-api";
import { getPCloudSession } from "@/lib/pcloud-session";
import type { NextRequest } from "next/server";

type UserInfo = { result: number; userid?: number | string };

export async function getPCloudOwnerId(request: NextRequest) {
  const session = getPCloudSession(request);
  if (!session) return { ownerId: null, responseStatus: 401 as const, error: "Connect pCloud to continue." };
  try {
    const user = await callPCloudApi<UserInfo>(session, "userinfo");
    if (user.userid === undefined) return { ownerId: null, responseStatus: 502 as const, error: "pCloud did not return an account ID." };
    return { ownerId: String(user.userid), responseStatus: null, error: null };
  } catch (error) {
    const responseStatus = error instanceof PCloudApiError ? getPCloudApiStatus(error) : 502;
    return {
      ownerId: null,
      responseStatus,
      error: responseStatus === 401 ? "pCloud session is invalid or expired. Connect pCloud again." : "Could not validate the pCloud session. Retry without reconnecting.",
    };
  }
}
