/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const aliases = new Map([
  ["@/lib/pcloud-session", path.join(root, "src/lib/pcloud-session.ts")],
  ["@/lib/pcloud-api", path.join(root, "src/lib/pcloud-api.ts")],
]);
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  return originalResolveFilename.call(this, aliases.get(request) || request, parent, isMain, options);
};
Module._extensions[".ts"] = (loaded, filename) => {
  const fs = require("node:fs");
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
  const contents = params.folderid === "0"
    ? [
      { id: "d44", name: "Videos", isfolder: true, folderid: 44 },
      { id: "f10", name: "root.mp4", fileid: 10, contenttype: "video/mp4" },
      { id: "f11", name: "photo.jpg", fileid: 11, contenttype: "image/jpeg" },
    ]
    : [
      { id: "f20", name: "nested.webm", fileid: 20, contenttype: "video/webm" },
      { id: "f21", name: "notes.pdf", fileid: 21, contenttype: "application/pdf" },
      { id: "d45", name: "Nested folder", isfolder: true, folderid: 45 },
    ];
  return { result: 0, metadata: { contents } };
};

const { GET } = require("../src/app/api/dashboard/route.ts");

test("dashboard From your pCloud response contains videos only", async () => {
  const response = await GET(new Request("http://localhost/api/dashboard"));
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.videoCount, 2);
  assert.equal(body.folderCount, 2);
  assert.deepEqual(body.items.map((item) => item.name), ["root.mp4", "nested.webm"]);
  assert.ok(body.items.every((item) => item.type === "video"));
});
