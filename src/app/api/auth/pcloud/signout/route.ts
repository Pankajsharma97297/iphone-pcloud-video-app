import { NextRequest, NextResponse } from "next/server";
import { PCLOUD_OAUTH_STATE_COOKIE } from "@/lib/pcloud-oauth";
import {
  PCLOUD_API_HOST_COOKIE,
  PCLOUD_LOCATION_COOKIE,
  PCLOUD_TOKEN_COOKIE,
} from "@/lib/pcloud-session";

export async function POST(request: NextRequest) {
  const secure =
    process.env.NODE_ENV === "production" ||
    request.nextUrl.protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";
  const response = NextResponse.json({ connected: false }, { headers: { "Cache-Control": "no-store" } });
  const cookieOptions = {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  };

  response.cookies.set(PCLOUD_TOKEN_COOKIE, "", cookieOptions);
  response.cookies.set(PCLOUD_API_HOST_COOKIE, "", cookieOptions);
  response.cookies.set(PCLOUD_LOCATION_COOKIE, "", cookieOptions);
  response.cookies.set(PCLOUD_OAUTH_STATE_COOKIE, "", cookieOptions);

  return response;
}
