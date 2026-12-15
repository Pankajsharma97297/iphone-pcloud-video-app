import { NextRequest, NextResponse } from "next/server";
import { consumeOAuthState, PCLOUD_OAUTH_STATE_COOKIE } from "@/lib/pcloud-oauth";
import {
  PCLOUD_API_HOST_COOKIE,
  PCLOUD_LOCATION_COOKIE,
  PCLOUD_TOKEN_COOKIE,
} from "@/lib/pcloud-session";

const ALLOWED_API_HOSTS = new Set(["api.pcloud.com", "eapi.pcloud.com"]);
const TOKEN_ENDPOINT = "https://api.pcloud.com/oauth2_token";

type PCloudTokenResponse = {
  result?: number;
  access_token?: string;
  error?: string;
};

function isPCloudTokenResponse(value: unknown): value is PCloudTokenResponse {
  if (typeof value !== "object" || value === null) return false;
  const data = value as Record<string, unknown>;
  return (
    (data.result === undefined || typeof data.result === "number") &&
    (data.access_token === undefined || typeof data.access_token === "string") &&
    (data.error === undefined || typeof data.error === "string")
  );
}

function logOAuth(stage: string, details: Record<string, string | number | null> = {}) {
  console.info("[pcloud-oauth]", { stage, ...details });
}

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const secure = process.env.NODE_ENV === "production" || url.protocol === "https:";
  const clearState = (response: NextResponse) => {
    response.cookies.set(PCLOUD_OAUTH_STATE_COOKIE, "", {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    return response;
  };
  const fail = (stage: string, message: string, status: number, details: Record<string, string | number | null> = {}, clearCookie = true) => {
    console.error("[pcloud-oauth]", { stage, status, ...details });
    const response = NextResponse.json(
      { stage, error: message },
      { status, headers: { "Cache-Control": "no-store" } },
    );
    return clearCookie ? clearState(response) : response;
  };

  logOAuth("callback_received");
  const receivedState = url.searchParams.get("state");
  if (!receivedState) {
    return fail("state_validation", "pCloud callback is missing OAuth state. Start Connect pCloud again.", 400, {}, false);
  }
  if (!request.cookies.get(PCLOUD_OAUTH_STATE_COOKIE)?.value) {
    return fail("state_validation", "OAuth state cookie is missing or expired. Start Connect pCloud again in the same browser and hostname.", 400, {}, false);
  }
  if (!consumeOAuthState(request, receivedState)) {
    return fail("state_validation", "OAuth state does not match this connection attempt. Start Connect pCloud again.", 400, {}, false);
  }
  logOAuth("state_validated");

  const providerError = url.searchParams.get("error");
  if (providerError) {
    const description = url.searchParams.get("error_description") || providerError;
    return fail("authorization", description.slice(0, 300), 400, { providerError });
  }

  const code = url.searchParams.get("code");
  const hostname = url.searchParams.get("hostname");
  const locationId = url.searchParams.get("locationid");
  if (!code || !hostname || !locationId) {
    return fail("callback_parameters", "pCloud callback must include code, state, hostname, and locationid. Start Connect pCloud again.", 400);
  }
  if (!ALLOWED_API_HOSTS.has(hostname) || (locationId !== "1" && locationId !== "2")) {
    return fail("callback_parameters", "pCloud returned an unsupported API host or location.", 400);
  }

  const clientId = process.env.PCLOUD_CLIENT_ID;
  const clientSecret = process.env.PCLOUD_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return fail("configuration", "pCloud OAuth server credentials are not configured.", 503);
  }

  const tokenUrl = new URL(TOKEN_ENDPOINT);
  tokenUrl.searchParams.set("client_id", clientId);
  tokenUrl.searchParams.set("client_secret", clientSecret);
  tokenUrl.searchParams.set("code", code);
  logOAuth("token_exchange_started", { endpoint: TOKEN_ENDPOINT });

  let tokenResponse: Response;
  try {
    tokenResponse = await fetch(tokenUrl, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    return fail("token_exchange_network", "Could not contact pCloud to exchange the authorization code.", 502, {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
  }

  let responseText: string;
  try {
    responseText = await tokenResponse.text();
  } catch (error) {
    return fail("token_response_read", "Could not read pCloud's token response.", 502, {
      httpStatus: tokenResponse.status,
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
  }

  let tokenData: unknown;
  try {
    tokenData = JSON.parse(responseText);
  } catch {
    return fail("token_response_parse", "pCloud returned an invalid token response.", 502, {
      httpStatus: tokenResponse.status,
      contentType: tokenResponse.headers.get("content-type"),
    });
  }
  if (!isPCloudTokenResponse(tokenData)) {
    return fail("token_response_parse", "pCloud returned an invalid token response.", 502, {
      httpStatus: tokenResponse.status,
      contentType: tokenResponse.headers.get("content-type"),
    });
  }

  logOAuth("token_response_received", {
    httpStatus: tokenResponse.status,
    providerResult: typeof tokenData.result === "number" ? tokenData.result : null,
  });
  if (!tokenResponse.ok || tokenData.result !== 0 || typeof tokenData.access_token !== "string" || !tokenData.access_token) {
    const providerMessage = typeof tokenData.error === "string" ? tokenData.error.slice(0, 300) : "";
    return fail(
      "token_exchange_rejected",
      providerMessage || "pCloud did not issue an access token.",
      502,
      {
        httpStatus: tokenResponse.status,
        providerResult: typeof tokenData.result === "number" ? tokenData.result : null,
        providerError: providerMessage || null,
      },
    );
  }

  const response = clearState(NextResponse.redirect(new URL("/settings", url.origin)));
  const cookieOptions = {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  };
  response.cookies.set(PCLOUD_TOKEN_COOKIE, tokenData.access_token, cookieOptions);
  response.cookies.set(PCLOUD_API_HOST_COOKIE, `https://${hostname}`, cookieOptions);
  response.cookies.set(PCLOUD_LOCATION_COOKIE, locationId, cookieOptions);
  logOAuth("token_stored");
  return response;
}
