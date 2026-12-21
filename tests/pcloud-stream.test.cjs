/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const aliases = new Map([
  ["@/lib/pcloud-api", path.join(root, "src/lib/pcloud-api.ts")],
  ["@/lib/pcloud-session", path.join(root, "src/lib/pcloud-session.ts")],
  ["@/lib/playback-logic", path.join(root, "src/lib/playback-logic.ts")],
]);

const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  return originalResolveFilename.call(this, aliases.get(request) || request, parent, isMain, options);
};

Module._extensions[".ts"] = (loaded, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  loaded._compile(output, filename);
};

const {
  clearStreamTargetCache,
  evictCachedStreamTarget,
  getCachedOrFetchStreamTarget,
  parseAndClampRange,
  resolveVideoContentType,
} = require("../src/lib/pcloud-stream.ts");

const {
  assessVideoPlayback,
  describeVideoPlaybackError,
  isIOSDevice,
} = require("../src/lib/video-compatibility.ts");

const {
  createStreamGrant,
  verifyStreamGrant,
} = require("../src/lib/stream-grant.ts");

const { parseTimestamp, clampPlaybackStart, clampClipTime, replayStartPosition, shouldAdvanceEntry, nextEntryIndex, getRangeResponseError } = require("../src/lib/playback-logic.ts");

test("parseAndClampRange preserves requested byte ranges for seeking", () => {
  const twoPointFiveGb = 2_500_000_000;

  assert.deepEqual(parseAndClampRange(null, twoPointFiveGb), { kind: "none" });
  assert.deepEqual(parseAndClampRange("bytes=0-1", twoPointFiveGb), {
    kind: "range",
    start: 0,
    end: 1,
    headerValue: "bytes=0-1",
  });
  assert.deepEqual(parseAndClampRange("bytes=0-", twoPointFiveGb), {
    kind: "range",
    start: 0,
    end: twoPointFiveGb - 1,
    headerValue: `bytes=0-${twoPointFiveGb - 1}`,
  });
  assert.deepEqual(parseAndClampRange("bytes=0-999999999", twoPointFiveGb), {
    kind: "range",
    start: 0,
    end: 999999999,
    headerValue: "bytes=0-999999999",
  });
  assert.deepEqual(parseAndClampRange(`bytes=${twoPointFiveGb - 10}-`, twoPointFiveGb), {
    kind: "range",
    start: twoPointFiveGb - 10,
    end: twoPointFiveGb - 1,
    headerValue: `bytes=${twoPointFiveGb - 10}-${twoPointFiveGb - 1}`,
  });
  assert.deepEqual(parseAndClampRange("bytes=-1024", twoPointFiveGb), {
    kind: "range",
    start: twoPointFiveGb - 1024,
    end: twoPointFiveGb - 1,
    headerValue: `bytes=${twoPointFiveGb - 1024}-${twoPointFiveGb - 1}`,
  });

  assert.deepEqual(parseAndClampRange(`bytes=${twoPointFiveGb}-`, twoPointFiveGb), { kind: "invalid" });
  assert.deepEqual(parseAndClampRange("bytes=500-100", twoPointFiveGb), { kind: "invalid" });
  assert.deepEqual(parseAndClampRange("items=0-10", twoPointFiveGb), { kind: "invalid" });
});

test("resolveVideoContentType replaces generic octet-stream with accurate video MIME", () => {
  assert.equal(resolveVideoContentType("movie.mp4", "application/octet-stream", "application/octet-stream"), "video/mp4");
  assert.equal(resolveVideoContentType("clip.mov", "binary/octet-stream", null), "video/quicktime");
  assert.equal(resolveVideoContentType("Avengers.mkv", "application/octet-stream", null), "video/x-matroska");
  assert.equal(resolveVideoContentType("clip.webm", "video/webm", "application/octet-stream"), "video/webm");
});

test("getCachedOrFetchStreamTarget caches and deduplicates stat + getfilelink lookups", async () => {
  clearStreamTargetCache();
  const session = { token: "secret-token", apiHost: "https://api.pcloud.com", locationId: "1" };
  let statCalls = 0;
  let linkCalls = 0;
  let fakeNow = 1_000_000;

  const deps = {
    now: () => fakeNow,
    fetchStat: async () => {
      statCalls += 1;
      return {
        result: 0,
        metadata: {
          name: "big-movie.mp4",
          size: 3_000_000_000,
          contenttype: "application/octet-stream",
        },
      };
    },
    fetchLink: async () => {
      linkCalls += 1;
      return {
        ok: true,
        body: {
          result: 0,
          hosts: ["c123.pcloud.com", "c124.pcloud.com"],
          path: "/cDL/test/big-movie.mp4",
        },
      };
    },
  };

  const [first, second] = await Promise.all([
    getCachedOrFetchStreamTarget(session, "12345", { deps }),
    getCachedOrFetchStreamTarget(session, "12345", { deps }),
  ]);

  assert.equal(statCalls, 1);
  assert.equal(linkCalls, 1);
  assert.equal(first.size, 3_000_000_000);
  assert.equal(first.contentType, "video/mp4");
  assert.deepEqual(second.hosts, ["c123.pcloud.com", "c124.pcloud.com"]);

  // Subsequent range request reuses cache.
  await getCachedOrFetchStreamTarget(session, "12345", { deps });
  assert.equal(statCalls, 1);
  assert.equal(linkCalls, 1);

  // Eviction forces fresh lookup.
  evictCachedStreamTarget(session, "12345");
  await getCachedOrFetchStreamTarget(session, "12345", { deps });
  assert.equal(statCalls, 2);
  assert.equal(linkCalls, 2);

  // Expiry forces fresh lookup.
  fakeNow += 10 * 60 * 1000;
  await getCachedOrFetchStreamTarget(session, "12345", { deps });
  assert.equal(statCalls, 3);
  assert.equal(linkCalls, 3);
});

test("video compatibility and error messages guide iOS, Android, and Windows users accurately", () => {
  assert.equal(isIOSDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", "iPhone", 5), true);
  assert.equal(isIOSDevice("Mozilla/5.0 (Linux; Android 14; Pixel 8)", "Linux armv8l", 5), false);
  assert.equal(isIOSDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32", 0), false);

  const mp4IOS = assessVideoPlayback("Movie.mp4", "video/mp4", { isIOS: true });
  assert.equal(mp4IOS.status, "supported");

  const mkvIOS = assessVideoPlayback("Avengers: Age of Ultron.mkv", undefined, { isIOS: true });
  assert.equal(mkvIOS.status, "supported");
  assert.equal(mkvIOS.guidance, null);

  const mkvDesktop = assessVideoPlayback("Avengers: Age of Ultron.mkv", undefined, { isIOS: false });
  assert.equal(mkvDesktop.status, "supported");

  const aviAny = assessVideoPlayback("old-clip.avi", undefined, { isIOS: false });
  assert.equal(aviAny.status, "supported");

  assert.match(
    describeVideoPlaybackError({ errorCode: 2, compatibility: mp4IOS }),
    /Retry/i,
  );
  assert.match(
    describeVideoPlaybackError({ errorCode: 4, compatibility: mkvIOS }),
    /H\.264 \+ AAC MP4/i,
  );
  assert.equal(
    describeVideoPlaybackError({ errorCode: 4, compatibility: mp4IOS, serverMessage: "Connect pCloud to stream this private video." }),
    "Connect pCloud to stream this private video.",
  );
});

test("stream grant encrypts session bound to a single fileId and rejects tampering or expiry", () => {
  const previousSecret = process.env.STREAM_GRANT_SECRET;
  process.env.STREAM_GRANT_SECRET = "unit-test-stream-grant-secret";
  try {
    const session = { token: "pcloud-secret-oauth-token", apiHost: "https://api.pcloud.com", locationId: "1" };
    const issued = createStreamGrant(session, "97351339168", 60);
    assert.ok(issued);
    assert.equal(issued.grant.includes("pcloud-secret-oauth-token"), false);

    const verified = verifyStreamGrant(issued.grant, "97351339168");
    assert.deepEqual(verified, session);

    // Rejects mismatched fileId or tampered grant
    assert.equal(verifyStreamGrant(issued.grant, "11111"), null);
    assert.equal(verifyStreamGrant(`${issued.grant}x`, "97351339168"), null);

    // Rejects expired grant
    const expired = createStreamGrant(session, "97351339168", -5);
    assert.ok(expired);
    assert.equal(verifyStreamGrant(expired.grant, "97351339168"), null);
  } finally {
    if (previousSecret === undefined) delete process.env.STREAM_GRANT_SECRET;
    else process.env.STREAM_GRANT_SECRET = previousSecret;
  }
});


test("playlist timestamps parse MM:SS into persisted seconds and keep repeated entries independent", () => {
  assert.equal(parseTimestamp("00:17"), 17);
  assert.equal(parseTimestamp("01:39"), 99);
  assert.equal(parseTimestamp("1:99"), null);
  assert.equal(parseTimestamp("17"), null);
  const entries = [{ id: "a1", fileId: "10", startSeconds: parseTimestamp("00:17"), endSeconds: parseTimestamp("00:39") }, { id: "a2", fileId: "10", startSeconds: parseTimestamp("05:00"), endSeconds: parseTimestamp("06:30") }];
  assert.deepEqual(entries.map(({ startSeconds, endSeconds }) => [startSeconds, endSeconds]), [[17, 39], [300, 390]]);
});

test("playback starts after metadata, clamps start, enforces end once, and advances sequentially", () => {
  assert.equal(clampPlaybackStart(17, 120, 39), 17);
  assert.equal(clampPlaybackStart(300, 250, null), 250);
  assert.equal(shouldAdvanceEntry("first", 39, 39, ""), true);
  assert.equal(shouldAdvanceEntry("first", 40, 39, "first"), false);
  assert.equal(nextEntryIndex(0, 3), 1);
  assert.equal(nextEntryIndex(1, 3), 2);
  assert.equal(nextEntryIndex(2, 3), null);
});

test("a 00:00–00:05 clip clamps every observed playhead position at five seconds and advances once", () => {
  const clipEnd = parseTimestamp("00:05");
  assert.equal(clampClipTime(4.9, 0, clipEnd, 30), 4.9);
  assert.equal(clampClipTime(8, 0, clipEnd, 30), 5);
  assert.equal(clampClipTime(20, 0, clipEnd, 30), 5);

  let advancedId = "";
  let advances = 0;
  for (const observedTime of [4.9, 8, 8]) {
    if (shouldAdvanceEntry("entry-one", observedTime, clipEnd, advancedId)) {
      advancedId = "entry-one";
      advances += 1;
    }
  }
  assert.equal(advances, 1);
  assert.equal(nextEntryIndex(0, 2), 1);
  assert.equal(nextEntryIndex(1, 2), null);
});

test("replay after clip completion restarts at that entry's configured start", () => {
  assert.equal(replayStartPosition(0, 60, 5), 0);
  assert.equal(replayStartPosition(17, 60, 39), 17);
  assert.equal(replayStartPosition(300, 250, 390), 250);
});

test("range response validation rejects ignored or malformed pCloud ranges", () => {
  assert.equal(getRangeResponseError(206, true, true), null);
  assert.match(getRangeResponseError(200, true, true), /did not honor/i);
  assert.match(getRangeResponseError(206, false, true), /incomplete/i);
  assert.equal(getRangeResponseError(200, false, false), null);
});
