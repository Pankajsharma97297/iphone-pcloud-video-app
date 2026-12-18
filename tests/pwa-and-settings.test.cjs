/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const root = path.resolve(__dirname, "..");

function transpileTs(filename, jsx = false) {
  const source = fs.readFileSync(filename, "utf8");
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      jsx: jsx ? ts.JsxEmit.ReactJSX : ts.JsxEmit.None,
    },
  }).outputText;
}

const aliases = new Map([
  ["@/components/pwa-install", path.join(root, "src/components/pwa-install.tsx")],
  ["@/components/service-worker-register", path.join(root, "src/components/service-worker-register.tsx")],
  ["@/components/app-shell", path.join(root, "src/components/app-shell.tsx")],
  ["@/components/ui", path.join(root, "src/components/ui.tsx")],
  ["@/lib/use-pcloud-connection", path.join(root, "src/lib/use-pcloud-connection.ts")],
]);

const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === "next/navigation") return request;
  return originalResolveFilename.call(this, aliases.get(request) || request, parent, isMain, options);
};

Module._extensions[".ts"] = (loaded, filename) => {
  loaded._compile(transpileTs(filename, false), filename);
};
Module._extensions[".tsx"] = (loaded, filename) => {
  loaded._compile(transpileTs(filename, true), filename);
};

const { getInstallStatusMessage, PwaInstallControl, PwaInstallProvider } = require("../src/components/pwa-install.tsx");
const nextConfig = require("../next.config.ts").default;

test("PWA manifest, icons, service worker, and headers meet Chrome installability requirements", async () => {
  const manifestPath = path.join(root, "public/manifest.webmanifest");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.name && manifest.short_name);

  const pngIcons = manifest.icons.filter((icon) => icon.type === "image/png");
  assert.ok(pngIcons.some((icon) => icon.sizes === "192x192" && icon.purpose === "any"));
  assert.ok(pngIcons.some((icon) => icon.sizes === "512x512" && icon.purpose === "any"));

  for (const icon of manifest.icons) {
    const filePath = path.join(root, "public", icon.src.replace(/^\//, ""));
    assert.ok(fs.existsSync(filePath), `Icon must exist: ${icon.src}`);
    if (icon.type === "image/png") {
      const buf = fs.readFileSync(filePath);
      assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      assert.equal(`${width}x${height}`, icon.sizes);
    }
  }

  const swSource = fs.readFileSync(path.join(root, "public/sw.js"), "utf8");
  assert.match(swSource, /addEventListener\(["']install["']/);
  assert.match(swSource, /addEventListener\(["']activate["']/);
  assert.match(swSource, /addEventListener\(["']fetch["']/);
  assert.ok(fs.existsSync(path.join(root, "public/offline.html")));

  const headers = await nextConfig.headers();
  const manifestHeaders = headers.find((entry) => entry.source === "/manifest.webmanifest")?.headers ?? [];
  const swHeaders = headers.find((entry) => entry.source === "/sw.js")?.headers ?? [];
  assert.ok(manifestHeaders.some((h) => h.key === "Content-Type" && h.value.includes("application/manifest+json")));
  assert.ok(swHeaders.some((h) => h.key === "Cache-Control" && h.value.includes("no-store")));
  assert.ok(swHeaders.some((h) => h.key === "Service-Worker-Allowed" && h.value === "/"));
});

test("Root layout captures beforeinstallprompt before hydration and PWA install messages are clear", () => {
  const layoutSource = fs.readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
  assert.match(layoutSource, /beforeinstallprompt/);
  assert.match(layoutSource, /__cloudplayDeferredInstallPrompt/);
  assert.match(layoutSource, /manifest:\s*["']\/manifest\.webmanifest["']/);

  assert.match(
    getInstallStatusMessage({ installed: true, canPrompt: false, dismissed: false, ios: false, swStatus: "ready" }),
    /already installed/i,
  );
  assert.match(
    getInstallStatusMessage({ installed: false, canPrompt: true, dismissed: false, ios: false, swStatus: "ready" }),
    /Click Install App/i,
  );
  assert.match(
    getInstallStatusMessage({ installed: false, canPrompt: false, dismissed: true, ios: false, swStatus: "ready" }),
    /dismissed/i,
  );
  assert.match(
    getInstallStatusMessage({ installed: false, canPrompt: false, dismissed: false, ios: false, swStatus: "insecure" }),
    /HTTPS or localhost/i,
  );
  assert.match(
    getInstallStatusMessage({ installed: false, canPrompt: false, dismissed: false, ios: false, swStatus: "ready" }),
    /not offering an install prompt/i,
  );

  const markup = renderToStaticMarkup(
    React.createElement(PwaInstallProvider, null, React.createElement(PwaInstallControl, { placement: "header" })),
  );
  assert.match(markup, /Install App/);
  assert.doesNotMatch(markup, /disabled/);
});

test("Settings Privacy and Account tabs never disable Sign out based on connection status check", () => {
  const settingsSource = fs.readFileSync(path.join(root, "src/app/settings/page.tsx"), "utf8");
  assert.match(settingsSource, /notifyPCloudConnectionChange\("disconnected"\)/);
  assert.doesNotMatch(settingsSource, /disabled=\{[^}]*pcloudState/);
  assert.match(settingsSource, /disabled=\{signingOut\}/);
});

test("Mobile layout prevents horizontal overflow and keeps banner buttons readable", () => {
  const css = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");
  const appShellSource = fs.readFileSync(path.join(root, "src/components/app-shell.tsx"), "utf8");

  assert.match(css, /overflow-x:clip/);
  assert.match(css, /\.topbar \.connection-text\{/);
  assert.match(css, /\.connection-banner>\{?\.btn|connection-banner>\.btn\{width:100%;font-size:12px/);
  assert.doesNotMatch(css, /\.connection-banner>\.btn\{font-size:0/);
  assert.match(css, /\.mobile-nav\{position:fixed;bottom:0;left:0;right:0;width:100%;max-width:100vw/);
  assert.match(appShellSource, /connection-text/);
  assert.match(appShellSource, /search-shortcut/);
});

test("AppShell displays connected pCloud account name and initials instead of hardcoded Guest", () => {
  require.cache["next/navigation"] = { id: "next/navigation", filename: "next/navigation", loaded: true, exports: { usePathname: () => "/" } };
  const nextLinkPath = originalResolveFilename.call(Module, "next/link", module, false);
  const { getAccountInitials } = require("../src/components/app-shell.tsx");
  const appShellSource = fs.readFileSync(path.join(root, "src/components/app-shell.tsx"), "utf8");

  assert.ok(nextLinkPath);
  assert.match(appShellSource, /usePCloudConnectionDetails/);
  assert.match(appShellSource, /profileInitials/);
  assert.match(appShellSource, /profileName/);
  assert.equal(getAccountInitials("Pankaj Sharma"), "PS");
  assert.equal(getAccountInitials("pankaj@example.com"), "PA");
  assert.equal(getAccountInitials("pankaj.sharma@example.com"), "PS");
  assert.equal(getAccountInitials("pCloud ID 12345"), "PI");
});
