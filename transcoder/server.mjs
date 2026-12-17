import { createDecipheriv, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const PORT = Number(process.env.PORT || 8080);
const SECRET = process.env.TRANSCODER_SECRET || "";
const SEGMENT_SECONDS = 6;
const CACHE_ROOT = path.join(os.tmpdir(), "cloudplay-hls");
const SESSION_IDLE_MS = 12 * 60 * 1000;

if (!SECRET) {
  console.error("[transcoder] TRANSCODER_SECRET is required.");
  process.exit(1);
}

const KEY = createHash("sha256").update(`cloudplay-transcoder-v1:${SECRET}`).digest();

/** @type {Map<string, { duration: number; videoCodec: string; audioCodec: string; createdAt: number }>} */
const probeCache = new Map();

/** @type {Map<string, { dir: string; proc: ReturnType<typeof spawn> | null; startIndex: number; lastAccess: number; sourceUrl: string; probe: { duration: number; videoCodec: string; audioCodec: string } }>} */
const activeWorkers = new Map();

function verifyToken(token, expectedFileId) {
  if (!token || !/^\d{1,20}$/.test(expectedFileId)) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], "base64url");
    const tag = Buffer.from(parts[1], "base64url");
    const encrypted = Buffer.from(parts[2], "base64url");
    const decipher = createDecipheriv("aes-256-gcm", KEY, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
    const payload = JSON.parse(plain);
    if (payload.f !== expectedFileId || typeof payload.u !== "string" || typeof payload.e !== "number") return null;
    if (Date.now() > payload.e) return null;
    const url = new URL(payload.u);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".pcloud.com")) return null;
    return { fileId: payload.f, sourceUrl: payload.u, fileName: String(payload.n || "") };
  } catch {
    return null;
  }
}

function runFfprobe(sourceUrl) {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffprobe", [
      "-v", "quiet",
      "-print_format", "json",
      "-show_format",
      "-show_streams",
      sourceUrl,
    ]);
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk) => { stdout += chunk; });
    proc.stderr.on("data", (chunk) => { stderr += chunk; });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`ffprobe exited with ${code}: ${stderr.slice(0, 200)}`));
        return;
      }
      try {
        const parsed = JSON.parse(stdout);
        const duration = Number(parsed?.format?.duration) || 0;
        const streams = Array.isArray(parsed?.streams) ? parsed.streams : [];
        const video = streams.find((s) => s.codec_type === "video");
        const audio = streams.find((s) => s.codec_type === "audio");
        resolve({
          duration: duration > 0 ? duration : 3600,
          videoCodec: String(video?.codec_name || "").toLowerCase(),
          audioCodec: String(audio?.codec_name || "").toLowerCase(),
        });
      } catch (err) {
        reject(err);
      }
    });
  });
}

async function getProbe(fileId, sourceUrl) {
  const cached = probeCache.get(fileId);
  if (cached && Date.now() - cached.createdAt < 10 * 60 * 1000) {
    return cached;
  }
  const result = await runFfprobe(sourceUrl);
  const entry = { ...result, createdAt: Date.now() };
  probeCache.set(fileId, entry);
  return entry;
}

function buildVodPlaylist(duration, token) {
  const totalSegments = Math.max(1, Math.ceil(duration / SEGMENT_SECONDS));
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
  ];
  const encodedToken = encodeURIComponent(token);
  for (let i = 0; i < totalSegments; i++) {
    const remaining = duration - i * SEGMENT_SECONDS;
    const segLen = i === totalSegments - 1 && remaining > 0 ? Math.min(SEGMENT_SECONDS, remaining) : SEGMENT_SECONDS;
    lines.push(`#EXTINF:${segLen.toFixed(3)},`);
    lines.push(`seg/${i}.ts?token=${encodedToken}`);
  }
  lines.push("#EXT-X-ENDLIST");
  return `${lines.join("\n")}\n`;
}

async function fileExists(filePath) {
  try {
    const info = await stat(filePath);
    return info.size > 0;
  } catch {
    return false;
  }
}

async function waitForSegment(segPath, nextSegPath, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fileExists(nextSegPath)) return true;
    if (await fileExists(segPath)) {
      // Wait briefly so ffmpeg finishes flushing the segment file before reading.
      await new Promise((r) => setTimeout(r, 120));
      return true;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return fileExists(segPath);
}

async function startFfmpegAt(fileId, dir, sourceUrl, probe, startIndex) {
  const existing = activeWorkers.get(fileId);
  if (existing?.proc) {
    existing.proc.kill("SIGKILL");
  }

  await mkdir(dir, { recursive: true });
  const startSeconds = startIndex * SEGMENT_SECONDS;
  const copyVideo = probe.videoCodec === "h264";
  const copyAudio = probe.audioCodec === "aac" || probe.audioCodec === "mp3";

  const args = [
    "-hide_banner",
    "-loglevel", "warning",
    "-reconnect", "1",
    "-reconnect_streamed", "1",
    "-reconnect_delay_max", "4",
    ...(startSeconds > 0 ? ["-ss", String(startSeconds)] : []),
    "-i", sourceUrl,
    ...(copyVideo
      ? ["-c:v", "copy"]
      : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-profile:v", "main", "-level", "4.1", "-force_key_frames", `expr:gte(t,n_forced*${SEGMENT_SECONDS})`]),
    ...(copyAudio
      ? ["-c:a", "copy"]
      : ["-c:a", "aac", "-ac", "2", "-b:a", "192k"]),
    "-f", "hls",
    "-hls_time", String(SEGMENT_SECONDS),
    "-hls_list_size", "0",
    "-hls_segment_type", "mpegts",
    "-start_number", String(startIndex),
    ...(startSeconds > 0 ? ["-output_ts_offset", String(startSeconds)] : []),
    "-hls_segment_filename", path.join(dir, "seg-%d.ts"),
    path.join(dir, `stream-${startIndex}.m3u8`),
  ];

  const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
  proc.stderr.on("data", (chunk) => {
    const msg = String(chunk).trim();
    if (msg) console.warn(`[ffmpeg:${fileId}]`, msg);
  });

  const worker = {
    dir,
    proc,
    startIndex,
    lastAccess: Date.now(),
    sourceUrl,
    probe,
  };
  activeWorkers.set(fileId, worker);

  proc.on("close", () => {
    if (activeWorkers.get(fileId)?.proc === proc) {
      activeWorkers.get(fileId).proc = null;
    }
  });

  return worker;
}

async function ensureSegment(fileId, sourceUrl, probe, index) {
  const dir = path.join(CACHE_ROOT, fileId);
  const segPath = path.join(dir, `seg-${index}.ts`);
  const nextSegPath = path.join(dir, `seg-${index + 1}.ts`);

  if (await fileExists(segPath)) {
    const worker = activeWorkers.get(fileId);
    if (worker) worker.lastAccess = Date.now();
    return segPath;
  }

  let worker = activeWorkers.get(fileId);
  const isNearCurrent =
    worker &&
    worker.proc &&
    index >= worker.startIndex &&
    index <= worker.startIndex + 6;

  if (!isNearCurrent) {
    worker = await startFfmpegAt(fileId, dir, sourceUrl, probe, index);
  } else {
    worker.lastAccess = Date.now();
  }

  const ready = await waitForSegment(segPath, nextSegPath);
  if (!ready) {
    throw new Error(`Segment ${index} timed out`);
  }
  return segPath;
}

// Periodically clean up idle FFmpeg processes and segment caches.
setInterval(async () => {
  const now = Date.now();
  for (const [fileId, worker] of activeWorkers.entries()) {
    if (now - worker.lastAccess > SESSION_IDLE_MS) {
      worker.proc?.kill("SIGKILL");
      activeWorkers.delete(fileId);
      await rm(worker.dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  try {
    const entries = await readdir(CACHE_ROOT).catch(() => []);
    for (const entry of entries) {
      if (!activeWorkers.has(entry)) {
        const entryDir = path.join(CACHE_ROOT, entry);
        const info = await stat(entryDir).catch(() => null);
        if (info && now - info.mtimeMs > SESSION_IDLE_MS) {
          await rm(entryDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }
    }
  } catch {
    // Ignore cleanup errors.
  }
}, 60_000).unref();

function sendCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type");
}

const server = http.createServer(async (req, res) => {
  sendCors(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (reqUrl.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  const playlistMatch = /^\/hls\/(\d{1,20})\/master\.m3u8$/.exec(reqUrl.pathname);
  if (playlistMatch) {
    const fileId = playlistMatch[1];
    const token = reqUrl.searchParams.get("token") || "";
    const verified = verifyToken(token, fileId);
    if (!verified) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Invalid or expired transcoder token." }));
      return;
    }

    try {
      const probe = await getProbe(fileId, verified.sourceUrl);
      const body = buildVodPlaylist(probe.duration, token);
      res.writeHead(200, {
        "Content-Type": "application/vnd.apple.mpegurl",
        "Cache-Control": "private, no-store",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch (error) {
      console.error("[transcoder] playlist error:", error);
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Could not probe video stream." }));
    }
    return;
  }

  const segMatch = /^\/hls\/(\d{1,20})\/seg\/(\d{1,6})\.ts$/.exec(reqUrl.pathname);
  if (segMatch) {
    const fileId = segMatch[1];
    const index = Number(segMatch[2]);
    const token = reqUrl.searchParams.get("token") || "";
    const verified = verifyToken(token, fileId);
    if (!verified) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Invalid or expired transcoder token." }));
      return;
    }

    try {
      const probe = await getProbe(fileId, verified.sourceUrl);
      const segPath = await ensureSegment(fileId, verified.sourceUrl, probe, index);
      const bytes = await readFile(segPath);
      res.writeHead(200, {
        "Content-Type": "video/mp2t",
        "Content-Length": String(bytes.length),
        "Cache-Control": "private, max-age=300",
      });
      res.end(req.method === "HEAD" ? undefined : bytes);
    } catch (error) {
      console.error("[transcoder] segment error:", error);
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Failed to transcode segment." }));
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
});

server.listen(PORT, () => {
  console.log(`[transcoder] Listening on port ${PORT}`);
});
