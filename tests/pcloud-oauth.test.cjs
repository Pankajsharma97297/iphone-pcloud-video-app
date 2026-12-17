/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const aliases = new Map([
  ["@/lib/env", path.join(root, "src/lib/env.ts")],
  ["@/lib/pcloud-oauth", path.join(root, "src/lib/pcloud-oauth.ts")],
  ["@/lib/pcloud-session", path.join(root, "src/lib/pcloud-session.ts")],
  ["@/lib/pcloud-api", path.join(root, "src/lib/pcloud-api.ts")],
]);
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  return originalResolveFilename.call(this, aliases.get(request) || request, parent, isMain, options);
};
Module._extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  module._compile(output, filename);
};

const { NextRequest } = require("next/server");
const { GET: startOAuth } = require("../src/app/api/auth/pcloud/route.ts");
const { GET: callback } = require("../src/app/api/auth/pcloud/callback/route.ts");
const { GET: connectionStatus } = require("../src/app/api/auth/pcloud/status/route.ts");
const { POST: signOut } = require("../src/app/api/auth/pcloud/signout/route.ts");
const {
  PCLOUD_API_HOST_COOKIE,
  PCLOUD_LOCATION_COOKIE,
  PCLOUD_TOKEN_COOKIE,
} = require("../src/lib/pcloud-session.ts");
const { PCLOUD_OAUTH_STATE_COOKIE } = require("../src/lib/pcloud-oauth.ts");

function requestWithCookie(url, cookie) {
  return new NextRequest(url, { headers: { cookie } });
}

async function beginOAuth() {
  const response = await startOAuth(new NextRequest("http://localhost:3000/api/auth/pcloud"));
  const stateCookie = response.cookies.get(PCLOUD_OAUTH_STATE_COOKIE);
  assert.ok(stateCookie?.value, "start route must set the OAuth state cookie");
  return { state: stateCookie.value, stateCookie: `${PCLOUD_OAUTH_STATE_COOKIE}=${stateCookie.value}` };
}

function callbackRequest(state, cookie) {
  const url = new URL("http://localhost:3000/api/auth/pcloud/callback");
  url.searchParams.set("code", "test-authorization-code");
  url.searchParams.set("state", state);
  url.searchParams.set("hostname", "api.pcloud.com");
  url.searchParams.set("locationid", "1");
  return requestWithCookie(url, cookie);
}

test("OAuth callback validates state, exchanges code, stores token, and reports connected", async (t) => {
  const previous = {
    clientId: process.env.PCLOUD_CLIENT_ID,
    clientSecret: process.env.PCLOUD_CLIENT_SECRET,
    redirectUri: process.env.PCLOUD_REDIRECT_URI,
    fetch: global.fetch,
  };
  process.env.PCLOUD_CLIENT_ID = "test-client-id";
  process.env.PCLOUD_CLIENT_SECRET = "test-client-secret";
  process.env.PCLOUD_REDIRECT_URI = "http://localhost:3000/api/auth/pcloud/callback";
  t.after(() => {
    if (previous.clientId === undefined) delete process.env.PCLOUD_CLIENT_ID;
    else process.env.PCLOUD_CLIENT_ID = previous.clientId;
    if (previous.clientSecret === undefined) delete process.env.PCLOUD_CLIENT_SECRET;
    else process.env.PCLOUD_CLIENT_SECRET = previous.clientSecret;
    if (previous.redirectUri === undefined) delete process.env.PCLOUD_REDIRECT_URI;
    else process.env.PCLOUD_REDIRECT_URI = previous.redirectUri;
    global.fetch = previous.fetch;
  });

  await t.test("pCloud sign-out expires all local session cookies and leaves status disconnected", async () => {
    const response = await signOut(
      new NextRequest("http://localhost:3000/api/auth/pcloud/signout", {
        method: "POST",
        headers: {
          cookie: [
            `${PCLOUD_TOKEN_COOKIE}=mock-access-token`,
            `${PCLOUD_API_HOST_COOKIE}=https://api.pcloud.com`,
            `${PCLOUD_LOCATION_COOKIE}=1`,
            `${PCLOUD_OAUTH_STATE_COOKIE}=mock-state`,
          ].join("; "),
        },
      }),
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { connected: false });
    for (const cookieName of [
      PCLOUD_TOKEN_COOKIE,
      PCLOUD_API_HOST_COOKIE,
      PCLOUD_LOCATION_COOKIE,
      PCLOUD_OAUTH_STATE_COOKIE,
    ]) {
      const cookie = response.cookies.get(cookieName);
      assert.equal(cookie?.value, "");
      assert.equal(cookie?.maxAge, 0);
      assert.equal(cookie?.path, "/");
      assert.ok(cookie?.expires instanceof Date && cookie.expires.getTime() === 0);
    }

    const status = await connectionStatus(new NextRequest("http://localhost:3000/api/auth/pcloud/status"));
    assert.deepEqual(await status.json(), { connected: false });
  });

  await t.test("rejects a mismatched state without calling pCloud", async () => {
    const auth = await beginOAuth();
    let fetchCalled = false;
    global.fetch = async () => {
      fetchCalled = true;
      throw new Error("Fetch should not run for invalid state");
    };

    const response = await callback(callbackRequest(`${auth.state}wrong`, auth.stateCookie));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).stage, "state_validation");
    assert.equal(fetchCalled, false);
    assert.equal(response.cookies.get(PCLOUD_OAUTH_STATE_COOKIE), undefined);
  });

  await t.test("uses pCloud's documented endpoint and stores a successful token", async () => {
    const auth = await beginOAuth();
    let requestedUrl;
    global.fetch = async (input) => {
      requestedUrl = new URL(input);
      return new Response(JSON.stringify({ result: 0, access_token: "mock-access-token", uid: 123 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const response = await callback(callbackRequest(auth.state, auth.stateCookie));
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), "http://localhost:3000/settings");
    assert.equal(requestedUrl.origin + requestedUrl.pathname, "https://api.pcloud.com/oauth2_token");
    assert.equal(requestedUrl.searchParams.get("client_id"), "test-client-id");
    assert.equal(requestedUrl.searchParams.get("client_secret"), "test-client-secret");
    assert.equal(requestedUrl.searchParams.get("code"), "test-authorization-code");
    assert.equal(requestedUrl.searchParams.has("redirect_uri"), false);

    const token = response.cookies.get(PCLOUD_TOKEN_COOKIE);
    const apiHost = response.cookies.get(PCLOUD_API_HOST_COOKIE);
    const locationId = response.cookies.get(PCLOUD_LOCATION_COOKIE);
    assert.equal(token?.value, "mock-access-token");
    assert.equal(token?.httpOnly, true);
    assert.equal(apiHost?.value, "https://api.pcloud.com");
    assert.equal(locationId?.value, "1");

    const cookie = [
      `${PCLOUD_TOKEN_COOKIE}=${token.value}`,
      `${PCLOUD_API_HOST_COOKIE}=${apiHost.value}`,
      `${PCLOUD_LOCATION_COOKIE}=${locationId.value}`,
    ].join("; ");
    const status = await connectionStatus(requestWithCookie("http://localhost:3000/api/auth/pcloud/status", cookie));
    assert.deepEqual(await status.json(), { connected: true });

    const disconnected = await connectionStatus(new NextRequest("http://localhost:3000/api/auth/pcloud/status"));
    assert.deepEqual(await disconnected.json(), { connected: false });
  });

  await t.test("status includes connected pCloud account name, email, userId, and region when userinfo provides them", async () => {
    global.fetch = async () => new Response(JSON.stringify({
      result: 0,
      email: "alex@example.com",
      userid: 987654,
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

    const cookie = [
      `${PCLOUD_TOKEN_COOKIE}=mock-access-token`,
      `${PCLOUD_API_HOST_COOKIE}=https://eapi.pcloud.com`,
      `${PCLOUD_LOCATION_COOKIE}=2`,
    ].join("; ");
    const status = await connectionStatus(requestWithCookie("http://localhost:3000/api/auth/pcloud/status", cookie));
    assert.deepEqual(await status.json(), {
      connected: true,
      account: {
        name: "alex@example.com",
        email: "alex@example.com",
        userId: "987654",
        region: "Europe",
      },
    });
  });

  await t.test("reports pCloud token rejection without saving a token", async () => {
    const auth = await beginOAuth();
    global.fetch = async () => new Response(JSON.stringify({ result: 2000, error: "Invalid code" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

    const response = await callback(callbackRequest(auth.state, auth.stateCookie));
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.equal(body.stage, "token_exchange_rejected");
    assert.equal(body.error, "Invalid code");
    assert.equal(response.cookies.get(PCLOUD_TOKEN_COOKIE), undefined);
  });
});
