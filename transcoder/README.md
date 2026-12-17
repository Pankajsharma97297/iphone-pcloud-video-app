# CloudPlay HLS Transcoder Worker (Optional for `.mkv` / `HEVC` / `AC3` in iOS Safari)

Vercel serverless functions cannot run FFmpeg or long-lived transcoding streams. Deploy this lightweight Docker service on **Railway**, **Render**, **Fly.io**, or any VPS so incompatible formats (like `.mkv`, `.avi`, `HEVC`, `AC3/DTS`) play natively **inside CloudPlay** on **iPhone (iOS Safari), Android, and Windows**.

## Quick deploy

1. Deploy the `transcoder/` folder as a Docker service.
2. Set environment variable in the transcoder service:
   - `TRANSCODER_SECRET=<generate a long random secret>`
3. Set environment variables in your Vercel / Next.js project:
   - `TRANSCODER_URL=https://your-transcoder-service.example.com`
   - `TRANSCODER_SECRET=<same secret as above>`

## How it works

- Compatible `.mp4` / `.m4v` / `.mov` files continue using CloudPlay's fast 4 MB chunked byte-range relay directly on Vercel.
- Incompatible formats (`.mkv`, `.avi`, `.wmv`, etc.) automatically receive an AES-GCM encrypted, time-limited HLS playlist URL served by this worker.
- If the video stream is already H.264, FFmpeg copies video frames (`-c:v copy`) and only converts incompatible audio to AAC, keeping CPU usage very low.
- If `TRANSCODER_URL` is not configured, CloudPlay automatically falls back to **Open in VLC / Infuse** on iPhone/Android/Desktop using short-lived signed stream grants.
