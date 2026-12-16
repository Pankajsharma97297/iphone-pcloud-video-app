/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const ts = require("typescript");

const filename = path.resolve(__dirname, "../src/lib/pcloud-api.ts");
const source = fs.readFileSync(filename, "utf8");
const output = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const loadedModule = new Module(filename, module);
loadedModule.filename = filename;
loadedModule.paths = Module._nodeModulePaths(path.dirname(filename));
loadedModule._compile(output, filename);
const { isPCloudVideo, isExcludedRootFolder, toPCloudListedItem } = loadedModule.exports;

test("video detection includes videos with generic MIME metadata and excludes audio, images, and documents", () => {
  assert.equal(isPCloudVideo({ name: "clip.mp4", contenttype: "application/octet-stream" }), true);
  assert.equal(isPCloudVideo({ name: "clip", contenttype: "video/mp4" }), true);
  assert.equal(isPCloudVideo({ name: "photo.jpg", contenttype: "image/jpeg" }), false);
  assert.equal(isPCloudVideo({ name: "photo.mp4", contenttype: "image/jpeg" }), false);
  assert.equal(isPCloudVideo({ name: "photo.jpg", category: 2 }), false);
  assert.equal(isPCloudVideo({ name: "song.mp3", category: 2 }), false);
  assert.equal(isPCloudVideo({ name: "song.mp3", contenttype: "audio/mpeg" }), false);
  assert.equal(isPCloudVideo({ name: "clip.mp4", isfolder: true }), false);
  assert.equal(isPCloudVideo({ name: "stream.ts", contenttype: "binary/octet-stream" }), true);
  assert.equal(isPCloudVideo({ name: "movie.mp4", contenttype: "application/mp4" }), true);
  assert.equal(isPCloudVideo({ name: "report.pdf", category: 4 }), false);

  assert.equal(toPCloudListedItem({ name: "song.mp3", category: 3, fileid: 21 }), null);
  assert.equal(toPCloudListedItem({ name: "photo.jpg", category: 1, fileid: 22 }), null);
  assert.equal(toPCloudListedItem({ name: "report.pdf", category: 4, fileid: 24 }), null);
  assert.equal(toPCloudListedItem({ name: "clip.mp4", contenttype: "application/octet-stream", fileid: 23 })?.type, "video");
});

test("root folder exclusion hides My Music and My Pictures only", () => {
  assert.equal(isExcludedRootFolder("My Music"), true);
  assert.equal(isExcludedRootFolder("my pictures "), true);
  assert.equal(isExcludedRootFolder("My Videos"), false);
  assert.equal(isExcludedRootFolder("Private Movies"), false);
});
