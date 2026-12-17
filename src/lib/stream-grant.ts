import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { getPCloudSession, type PCloudSession } from "@/lib/pcloud-session";

const ALLOWED_API_HOSTS = new Set(["https://api.pcloud.com", "https://eapi.pcloud.com"]);
const DEFAULT_GRANT_TTL_SECONDS = 4 * 60 * 60; // 4 hours covers full-length movies without persisting tokens.

type GrantPayload = {
  t: string;
  h: string;
  l: string;
  f: string;
  e: number;
};

function deriveGrantKey(): Buffer | null {
  const secret = process.env.STREAM_GRANT_SECRET || process.env.PCLOUD_CLIENT_SECRET;
  if (!secret) return null;
  return createHash("sha256").update(`cloudplay-stream-grant-v1:${secret}`).digest();
}

export function createStreamGrant(
  session: PCloudSession,
  fileId: string,
  ttlSeconds: number = DEFAULT_GRANT_TTL_SECONDS,
): { grant: string; expiresAt: number } | null {
  const key = deriveGrantKey();
  if (!key || !/^\d{1,20}$/.test(fileId)) return null;

  const expiresAt = Date.now() + ttlSeconds * 1000;
  const payload: GrantPayload = {
    t: session.token,
    h: session.apiHost,
    l: session.locationId,
    f: fileId,
    e: expiresAt,
  };

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    grant: `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`,
    expiresAt,
  };
}

export function verifyStreamGrant(grant: string, expectedFileId: string): PCloudSession | null {
  const key = deriveGrantKey();
  if (!key || !grant || !/^\d{1,20}$/.test(expectedFileId)) return null;

  const parts = grant.split(".");
  if (parts.length !== 3) return null;

  try {
    const iv = Buffer.from(parts[0], "base64url");
    const tag = Buffer.from(parts[1], "base64url");
    const ciphertext = Buffer.from(parts[2], "base64url");
    if (iv.length !== 12 || tag.length !== 16) return null;

    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const payload = JSON.parse(decrypted) as Partial<GrantPayload>;

    if (
      typeof payload.t !== "string" ||
      !payload.t ||
      typeof payload.h !== "string" ||
      !ALLOWED_API_HOSTS.has(payload.h) ||
      (payload.l !== "1" && payload.l !== "2") ||
      payload.f !== expectedFileId ||
      typeof payload.e !== "number" ||
      Date.now() > payload.e
    ) {
      return null;
    }

    return { token: payload.t, apiHost: payload.h, locationId: payload.l };
  } catch {
    return null;
  }
}

export function resolvePCloudStreamSession(request: NextRequest, fileId: string): PCloudSession | null {
  const cookieSession = getPCloudSession(request);
  if (cookieSession) return cookieSession;
  const grant = request.nextUrl.searchParams.get("grant");
  return grant ? verifyStreamGrant(grant, fileId) : null;
}
