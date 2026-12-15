# CloudPlay

Responsive Next.js PWA for browsing pCloud files and managing per-user playlists. OAuth tokens and Supabase service-role credentials stay in server-only HttpOnly cookies/environment variables.

## Local setup

1. Install with `npm install`.
2. Copy `.env.example` to `.env.local` and set `PCLOUD_CLIENT_ID`, `PCLOUD_CLIENT_SECRET`, and the exact registered `PCLOUD_REDIRECT_URI`.
3. Set `NEXT_PUBLIC_SUPABASE_URL` and either `SUPABASE_SECRET_KEY` (recommended) or the legacy server-only `SUPABASE_SERVICE_ROLE_KEY`.
4. Run `supabase/migrations/202612090001_cloudplay_playlists.sql` in the Supabase SQL editor.
5. Run `npm run dev` and open CloudPlay on the same origin as the registered OAuth callback.

The pCloud callback validates OAuth state, exchanges the code, and stores the token in HttpOnly cookies. Connection status validates the saved token with pCloud `userinfo`; generic file-list errors do not start or suggest OAuth again. Playlist access uses server-side Supabase secret/service_role only; RLS stays enabled with no anon/authenticated policies, and the migration grants CRUD privileges to service_role explicitly. File browsing and dashboard statistics call pCloud from server routes and show actual account data. Playlists are keyed by the authenticated pCloud user ID and stored in a private Supabase table; individual queue entries have separate IDs and clip ranges, so repeated videos remain independent.

The dashboard avoids `listfolder?folderid=0&recursive=1`, which returned pCloud result `1101` for the connected account. It lists root entries normally and inspects each top-level folder for dashboard previews. The My Files browser continues to load each folder on demand.

## pCloud private playback proof of concept

CloudPlay has a server-side private MP4 playback proof of concept at `/api/pcloud/stream/[fileId]`. It checks the signed-in user's pCloud session and file metadata, calls `getfilelink` from the server, and relays the requested byte range to the browser without persisting the media or exposing the OAuth token or temporary pCloud URL. `npm run dev` can be used to exercise the same-origin player with the authenticated account.

Live test on 2026-12-09 with an actual private `pCloud.mp4` (file ID `97351339168`, 6.0 MB):

- `getfilelink` with no `Referer` and with `Referer: http://localhost:3000` both returned pCloud result `0` and generated a link.
- `Range: bytes=0-0` against both generated links returned HTTP `206`, `Content-Type: video/mp4`, and `Accept-Ranges: bytes`.
- The private MP4 played in Chrome through the CloudPlay same-origin relay. The browser seek position advanced.
- Playlist playback honored a 00:05–00:08 clip, advanced to the next entry, and played the same file again from its own 00:00 start. The test playlist's original timestamps were restored after verification.
- `gethlslink` returned HTTP 200 with pCloud result `1000`, `Log in required.` No HLS manifest was available, so hls.js could not be tested.

This is a technical proof of concept, not confirmation of pCloud policy approval. pCloud's [getfilelink docs](https://docs.pcloud.com/methods/streaming/getfilelink.html), [getvideolink docs](https://docs.pcloud.com/methods/streaming/getvideolink.html), and [gethlslink docs](https://docs.pcloud.com/methods/streaming/gethlslink.html) each state that the method can't be used from web applications and that the referrer is restricted to `pcloud.com`. Server-side success from localhost demonstrates API behavior only; it does not resolve that published restriction. Before production, ask pCloud to confirm whether an OAuth-authenticated server-side `getfilelink` call followed by a byte-range relay to the same signed-in user is approved for this registered application, and ask what OAuth permissions or app approval are needed. Also ask why `gethlslink` returns result `1000` despite a valid session, and what supported private HLS authentication flow (if any) enables hls.js. Until confirmed, treat this path as an unapproved POC.

## PWA and deployment

CloudPlay includes a manifest, SVG app icon, service worker, offline fallback page, responsive layout, and keyboard/D-pad focus handling. The service worker does not cache API responses or private media. For Vercel, configure the pCloud callback URL to the deployed domain and add the same server secrets in project environment variables. Never set the Supabase service-role key with a `NEXT_PUBLIC_` prefix.

## Checks

- `npm run typecheck`
- `npm run build`
- `npm run test:pcloud-oauth`

Local live verification on 2026-12-09 confirmed pCloud `userinfo` status, root and nested-folder listing with an actual MP4, the playlist read route, and the Supabase migration metadata/privileges in the project SQL editor. Creating/updating a user's production playlist was not used as a disposable test. No sample account, files, or playback URLs are used.
