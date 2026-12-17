import { createCipheriv, createHash, randomBytes } from "node:crypto";

export type TranscoderConfig = {
  baseUrl: string;
  secret: string;
};

export function getTranscoderConfig(): TranscoderConfig | null {
  const rawUrl = process.env.TRANSCODER_URL?.trim();
  const secret = process.env.TRANSCODER_SECRET?.trim();
  if (!rawUrl || !secret) return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return {
      baseUrl: parsed.toString().replace(/\/+$/, ""),
      secret,
    };
  } catch {
    return null;
  }
}

export function createTranscoderToken(
  config: TranscoderConfig,
  payload: { fileId: string; sourceUrl: string; fileName: string; ttlSeconds?: number },
): string {
  const key = createHash("sha256").update(`cloudplay-transcoder-v1:${config.secret}`).digest();
  const exp = Date.now() + (payload.ttlSeconds ?? 4 * 60 * 60) * 1000;
  const plain = JSON.stringify({
    f: payload.fileId,
    u: payload.sourceUrl,
    n: payload.fileName,
    e: exp,
  });

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function buildTranscoderMasterUrl(
  config: TranscoderConfig,
  payload: { fileId: string; sourceUrl: string; fileName: string },
): string {
  const token = createTranscoderToken(config, payload);
  return `${config.baseUrl}/hls/${encodeURIComponent(payload.fileId)}/master.m3u8?token=${encodeURIComponent(token)}`;
}
