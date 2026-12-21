/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const aliases = new Map([
  ["@/lib/pcloud-owner", path.join(root, "src/lib/pcloud-owner.ts")],
  ["@/lib/supabase-admin", path.join(root, "src/lib/supabase-admin.ts")],
  ["@/lib/pcloud-api", path.join(root, "src/lib/pcloud-api.ts")],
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

let rows = [];
class Query {
  constructor() {
    this.action = "select";
    this.filters = [];
    this.payload = null;
  }
  select() { return this; }
  update(payload) { this.action = "update"; this.payload = payload; return this; }
  delete() { this.action = "delete"; return this; }
  eq(column, value) { this.filters.push([column, value]); return this; }
  order() { return this; }
  maybeSingle() {
    const data = this.execute();
    return Promise.resolve({ data: data[0] ?? null, error: null });
  }
  then(resolve, reject) {
    return Promise.resolve({ data: this.execute(), error: null }).then(resolve, reject);
  }
  execute() {
    const matches = rows.filter((row) => this.filters.every(([column, value]) => row[column] === value));
    if (this.action === "update") matches.forEach((row) => Object.assign(row, this.payload));
    if (this.action === "delete") rows = rows.filter((row) => !matches.includes(row));
    return matches.map((row) => ({ ...row }));
  }
}

function installMockModule(filename, exports) {
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.loaded = true;
  loaded.exports = exports;
  require.cache[filename] = loaded;
}

installMockModule(aliases.get("@/lib/pcloud-owner"), {
  getPCloudOwnerId: async () => ({ ownerId: "test-owner" }),
});
installMockModule(aliases.get("@/lib/supabase-admin"), {
  getSupabaseAdmin: () => ({ from: () => new Query() }),
});

const { GET: listPlaylists } = require("../src/app/api/playlists/route.ts");
const { PATCH: updatePlaylist, DELETE: deletePlaylist } = require("../src/app/api/playlists/[playlistId]/route.ts");
const playlistId = "11111111-1111-4111-8111-111111111111";

function playlistRow(entries) {
  return {
    id: playlistId,
    pcloud_user_id: "test-owner",
    name: "Test playlist",
    entries,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function request(pathname, method = "GET", body) {
  return new Request(`http://localhost${pathname}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

test("playlist API filters non-video entries and persists removals and playlist deletion", async (t) => {
  await t.test("filters image, audio, and document records out of playlist responses", async () => {
    rows = [playlistRow([
      { id: "v1", fileId: "10", name: "movie.mp4", contentType: "video/mp4", startSeconds: 0, endSeconds: null },
      { id: "a1", fileId: "14", name: "song.mp3", contentType: "audio/mpeg", startSeconds: 0, endSeconds: null },
      { id: "i1", fileId: "11", name: "photo.jpg", contentType: "image/jpeg", startSeconds: 0, endSeconds: null },
      { id: "i2", fileId: "12", name: "fake-video.mp4", contentType: "image/jpeg", startSeconds: 0, endSeconds: null },
      { id: "d1", fileId: "13", name: "notes.pdf", contentType: "application/pdf", startSeconds: 0, endSeconds: null },
    ])];

    const response = await listPlaylists(request("/api/playlists"));
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(body.playlists[0].entries.map((entry) => entry.id), ["v1"]);
  });

  await t.test("removes a video from the stored playlist so it stays removed after reload", async () => {
    const keep = { id: "v2", fileId: "22", name: "keep.webm", contentType: "video/webm", startSeconds: 0, endSeconds: null };
    const remove = { id: "v1", fileId: "21", name: "remove.mp4", contentType: "video/mp4", startSeconds: 0, endSeconds: null };
    rows = [playlistRow([remove, keep])];

    const response = await updatePlaylist(request(`/api/playlists/${playlistId}`, "PATCH", { entries: [keep] }), { params: Promise.resolve({ playlistId }) });
    assert.equal(response.status, 200);
    assert.deepEqual(rows[0].entries.map((entry) => entry.id), ["v2"]);

    const reloaded = await (await listPlaylists(request("/api/playlists"))).json();
    assert.deepEqual(reloaded.playlists[0].entries.map((entry) => entry.id), ["v2"]);
  });

  await t.test("saves independent edited timestamps and returns them unchanged after reload", async () => {
    const first = { id: "repeat-a", fileId: "30", name: "pCloud.mp4", contentType: "video/mp4", startSeconds: 0, endSeconds: 5 };
    const second = { id: "repeat-b", fileId: "30", name: "pCloud.mp4", contentType: "video/mp4", startSeconds: 17, endSeconds: 39 };
    rows = [playlistRow([first, second])];

    const edited = [{ ...first, startSeconds: 12, endSeconds: 45 }, second];
    const response = await updatePlaylist(request(`/api/playlists/${playlistId}`, "PATCH", { entries: edited }), { params: Promise.resolve({ playlistId }) });
    assert.equal(response.status, 200);
    assert.deepEqual(rows[0].entries.map(({ id, startSeconds, endSeconds }) => [id, startSeconds, endSeconds]), [
      ["repeat-a", 12, 45], ["repeat-b", 17, 39],
    ]);

    const reloaded = await (await listPlaylists(request("/api/playlists"))).json();
    assert.deepEqual(reloaded.playlists[0].entries.map(({ id, startSeconds, endSeconds }) => [id, startSeconds, endSeconds]), [
      ["repeat-a", 12, 45], ["repeat-b", 17, 39],
    ]);
  });

  await t.test("deletes the database row and reports missing playlists", async () => {
    rows = [playlistRow([])];
    const response = await deletePlaylist(request(`/api/playlists/${playlistId}`, "DELETE"), { params: Promise.resolve({ playlistId }) });
    assert.equal(response.status, 204);
    assert.equal(rows.length, 0);

    const reloaded = await (await listPlaylists(request("/api/playlists"))).json();
    assert.equal(reloaded.playlists.length, 0);
    const missing = await deletePlaylist(request(`/api/playlists/${playlistId}`, "DELETE"), { params: Promise.resolve({ playlistId }) });
    assert.equal(missing.status, 404);
  });
});
