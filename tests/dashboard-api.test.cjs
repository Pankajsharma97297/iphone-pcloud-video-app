/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const aliases = new Map([
  ["@/lib/pcloud-session", path.join(root, "src/lib/pcloud-session.ts")],
  ["@/lib/pcloud-api", path.join(root, "src/lib/pcloud-api.ts")],
  ["@/lib/pcloud-library", path.join(root, "src/lib/pcloud-library.ts")],
  ["@/lib/pcloud-http", path.join(root, "src/lib/pcloud-http.ts")],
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

const sessionPath = aliases.get("@/lib/pcloud-session");
const sessionModule = new Module(sessionPath, module);
sessionModule.filename = sessionPath;
sessionModule.loaded = true;
sessionModule.exports = { getPCloudSession: () => ({ token: "test-token", apiHost: "https://api.pcloud.com" }) };
require.cache[sessionPath] = sessionModule;

const pcloudApi = require("../src/lib/pcloud-api.ts");
pcloudApi.callPCloudApi = async (_session, method, params) => {
  if (method === "userinfo") return { result: 0, usedquota: 100, quota: 1000 };
  if (params.folderid === "0") {
    return {
      result: 0,
      metadata: {
        contents: [
          { id: "d44", name: "Videos", isfolder: true, folderid: 44 },
          { id: "f10", name: "root.mp4", fileid: 10, contenttype: "video/mp4" },
          { id: "f11", name: "photo.jpg", fileid: 11, contenttype: "image/jpeg" },
        ],
      },
    };
  }
  if (params.folderid === "44") {
    return {
      result: 0,
      metadata: {
        contents: [
          { id: "f20", name: "nested.webm", fileid: 20, contenttype: "video/webm" },
          { id: "f21", name: "notes.pdf", fileid: 21, contenttype: "application/pdf" },
          { id: "d45", name: "Nested folder", isfolder: true, folderid: 45 },
        ],
      },
    };
  }
  if (params.folderid === "45") {
    return {
      result: 0,
      metadata: {
        contents: [
          { id: "f30", name: "deep.mp4", fileid: 30, contenttype: "video/mp4" },
          { id: "f31", name: "track.mp3", fileid: 31, contenttype: "audio/mpeg" },
        ],
      },
    };
  }
  return { result: 0, metadata: { contents: [] } };
};

const { GET: getDashboard } = require("../src/app/api/dashboard/route.ts");
const { GET: getAllVideos } = require("../src/app/api/videos/route.ts");

test("dashboard scans nested folders and returns videos and audio with folder paths", async () => {
  const response = await getDashboard(new Request("http://localhost/api/dashboard"));
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.videoCount, 3);
  assert.equal(body.audioCount, 1);
  assert.equal(body.mediaCount, 4);
  assert.equal(body.folderCount, 2);
  assert.deepEqual(body.items.map((item) => item.name), ["root.mp4", "nested.webm", "deep.mp4", "track.mp3"]);
  assert.equal(body.items[0].folderPath, undefined);
  assert.equal(body.items[1].folderPath, "Videos");
  assert.equal(body.items[2].folderPath, "Videos / Nested folder");
  assert.equal(body.items[3].type, "audio");
  assert.ok(body.items.every((item) => item.type === "video" || item.type === "audio"));
});

test("videos endpoint lists all media across nested folders and supports kind filter", async () => {
  const allRes = await getAllVideos({ nextUrl: new URL("http://localhost/api/videos") });
  const allBody = await allRes.json();

  assert.equal(allRes.status, 200);
  assert.equal(allBody.videoCount, 3);
  assert.equal(allBody.audioCount, 1);
  assert.deepEqual(allBody.items.map((item) => item.name), ["deep.mp4", "nested.webm", "root.mp4", "track.mp3"]);

  const audioRes = await getAllVideos({ nextUrl: new URL("http://localhost/api/videos?kind=audio") });
  const audioBody = await audioRes.json();
  assert.equal(audioRes.status, 200);
  assert.deepEqual(audioBody.items.map((item) => item.name), ["track.mp3"]);
});

test("My Files page keeps root folders visible, exposes All media mode, and links directly to player", () => {
  const filesSource = fs.readFileSync(path.join(root, "src/app/files/page.tsx"), "utf8");
  assert.doesNotMatch(filesSource, /item\.name\.trim\(\)\.toLowerCase\(\)\s*===\s*["']my videos["']/);
  assert.doesNotMatch(filesSource, /id\s*===\s*["']0["']\s*\?\s*data\.items\.filter/);
  assert.match(filesSource, /\/api\/videos/);
  assert.match(filesSource, /\/player\?fileid=/);
  assert.match(filesSource, /All media/);
});
