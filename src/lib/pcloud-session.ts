import type { NextRequest } from "next/server";

export const PCLOUD_TOKEN_COOKIE = "cloudplay_pcloud_session";
export const PCLOUD_API_HOST_COOKIE = "cloudplay_pcloud_api_host";
export const PCLOUD_LOCATION_COOKIE = "cloudplay_pcloud_location_id";

const ALLOWED_API_HOSTS = new Set(["https://api.pcloud.com", "https://eapi.pcloud.com"]);

export type PCloudSession = {
  token: string;
  apiHost: string;
  locationId: string;
};

export function getPCloudSession(request: NextRequest): PCloudSession | null {
  const token = request.cookies.get(PCLOUD_TOKEN_COOKIE)?.value;
  const apiHost = request.cookies.get(PCLOUD_API_HOST_COOKIE)?.value;
  const locationId = request.cookies.get(PCLOUD_LOCATION_COOKIE)?.value;

  if (!token || !apiHost || !ALLOWED_API_HOSTS.has(apiHost) || (locationId !== "1" && locationId !== "2")) {
    return null;
  }

  return { token, apiHost, locationId };
}
