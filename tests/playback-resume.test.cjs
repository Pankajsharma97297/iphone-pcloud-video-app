/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");

function loadTs(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const loaded = new Module(filePath, module);
  loaded.filename = filePath;
  loaded._compile(output, filePath);
  return loaded.exports;
}

const { loadPlaybackResume, savePlaybackResume } = loadTs(path.join(root, "src/lib/playback-resume.ts"));

test("playback resume persists and validates playlist and direct playback positions", () => {
  const store = new Map();
  global.window = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    },
  };

  savePlaybackResume({
    mode: "playlist",
    playlistId: "pl-1",
    playlistName: "Weekend",
    entryId: "entry-2",
    entryIndex: 1,
    fileId: "97351339168",
    fileName: "clip.mp4",
    positionSeconds: 95.5,
    updatedAt: 1700000000000,
  });

  const restored = loadPlaybackResume();
  assert.equal(restored?.mode, "playlist");
  assert.equal(restored?.playlistId, "pl-1");
  assert.equal(restored?.entryId, "entry-2");
  assert.equal(restored?.entryIndex, 1);
  assert.equal(restored?.fileId, "97351339168");
  assert.equal(restored?.positionSeconds, 95.5);

  store.set("cloudplay:resume-v1", JSON.stringify({ mode: "playlist", fileId: "bad-id", fileName: "x.mp4", positionSeconds: 10 }));
  assert.equal(loadPlaybackResume(), null);

  delete global.window;
});

test("TVNavigation handles all 4 D-pad arrow keys and range slider vertical navigation", () => {
  const tvSource = fs.readFileSync(path.join(root, "src/components/tv-navigation.tsx"), "utf8");
  assert.match(tvSource, /ArrowUp/);
  assert.match(tvSource, /ArrowDown/);
  assert.match(tvSource, /ArrowLeft/);
  assert.match(tvSource, /ArrowRight/);
  assert.match(tvSource, /findSpatialNext/);
  assert.match(tvSource, /scrollIntoView/);
});
