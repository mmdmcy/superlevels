import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bg = require("../background.js");

test("redactUrl strips credentials, hash, and query values as [redacted]", () => {
  assert.equal(
    bg.redactUrl("https://alice:secret@example.com/path?token=abc&user=bob#frag"),
    "https://example.com/path?token=[redacted]&user=[redacted]"
  );
  assert.equal(bg.redactUrl("https://example.com/plain"), "https://example.com/plain");
  assert.equal(bg.redactUrl("not a url#secret"), "not a url");
});

test("SSRF guard blocks all private, loopback, trailing-dot, single-label, and special-use IPv4/IPv6 hosts from public origins", () => {
  const blockedUrls = [
    "http://localhost/secret.css",
    "http://localhost./secret.css",
    "http://sub.localhost./secret.css",
    "http://127.0.0.1:8080/a.css",
    "http://127.1/a.css",
    "http://0.0.0.0/a.css",
    "http://10.0.0.1/a.css",
    "http://172.16.0.1/a.css",
    "http://192.168.1.1/a.css",
    "http://169.254.169.254/latest/meta-data/",
    "http://100.64.0.1/a.css",
    "http://224.0.0.1/a.css",
    "http://255.255.255.255/a.css",
    "http://0x7f000001/a.css",
    "http://2130706433/a.css",
    "http://0177.0.0.1/a.css",
    "http://example.com@127.0.0.1/a.css",
    "http://foo.local/a.css",
    "http://foo.local./a.css",
    "http://foo.internal./a.css",
    "http://printer.lan/a.css",
    "http://nas.home.arpa/a.css",
    "http://box.localdomain/a.css",
    "http://metadata/computeMetadata/v1/",
    "http://intranet/styles.css",
    "http://[::1]/a.css",
    "http://[::]/a.css",
    "http://[::127.0.0.1]/a.css",
    "http://[::ffff:127.0.0.1]/a.css",
    "http://[::ffff:192.168.1.1]/a.css",
    "http://[64:ff9b::127.0.0.1]/a.css",
    "http://[2002:7f00:1::]/a.css",
    "http://[fe80::1]/a.css",
    "http://[fe90::1]/a.css",
    "http://[fec0::1]/a.css",
    "http://[fc00::1]/a.css",
    "http://[fc::1]/a.css",
    "http://[fd::1]/a.css",
    "http://[fd12::1]/a.css",
    "http://[ff::1]/a.css",
    "http://[ff02::1]/a.css",
    "file:///etc/passwd",
    "data:text/css,body{color:red}",
    "ftp://example.com/a.css",
  ];

  for (const url of blockedUrls) {
    assert.equal(
      bg.isAllowedDarkmodeFetchUrl(url, "https://public.example.com/page"),
      false,
      `Expected SSRF guard to block ${url}`
    );
  }

  // Public HTTPS CDN allowed from public page
  assert.equal(
    bg.isAllowedDarkmodeFetchUrl("https://cdn.example.net/site.css", "https://public.example.com/"),
    true
  );

  // Loopback allowed ONLY when requesting frame itself is loopback
  assert.equal(
    bg.isAllowedDarkmodeFetchUrl("http://127.0.0.1:9999/a.css", "http://localhost:3000/"),
    true
  );
  assert.equal(
    bg.isAllowedDarkmodeFetchUrl("http://localhost:9999/a.css", "http://127.0.0.1:8000/"),
    true
  );
  // Loopback still blocked from public page
  assert.equal(
    bg.isAllowedDarkmodeFetchUrl("http://127.0.0.1:9999/a.css", "https://evil.example/embed"),
    false
  );
});

test("handleDarkmodeFetchCss uses sender.url (frame origin), never outer localhost tab.url", async () => {
  const res = await bg.handleDarkmodeFetchCss(
    { url: "http://127.0.0.1:9999/admin.css", pageOrigin: "http://localhost:3000" },
    {
      url: "https://evil.example/embed",
      tab: { url: "http://localhost:3000/app", incognito: false },
    }
  );
  assert.equal(res.ok, false);
  assert.equal(res.error, "blocked-url");

  // Sandboxed / opaque iframe with empty sender.url must NEVER trust msg.pageOrigin
  const sandboxed = await bg.handleDarkmodeFetchCss(
    { url: "http://127.0.0.1:9999/admin.css", pageOrigin: "http://localhost:3000" },
    { url: "", tab: { url: "http://localhost:3000/app", incognito: false } }
  );
  assert.equal(sandboxed.ok, false);
  assert.equal(sandboxed.error, "blocked-url");
});

test("fetchBoundedBytes aborts streaming chunked responses exceeding maxBytes and blocks opaque redirects", async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. Opaque redirect fails closed
    globalThis.fetch = async () => ({
      type: "opaqueredirect",
      status: 0,
      ok: false,
      headers: new Headers(),
    });
    const redir = await bg.fetchBoundedBytes("https://cdn.example.com/a.css", 1024, false);
    assert.equal(redir.ok, false);
    assert.equal(redir.error, "blocked-redirect");

    // 2. Streaming chunked body without Content-Length aborts early without buffering full payload
    let reads = 0;
    let cancelled = false;
    globalThis.fetch = async () => ({
      type: "basic",
      status: 200,
      ok: true,
      headers: new Headers({ "content-type": "text/css" }),
      body: {
        getReader() {
          return {
            async read() {
              reads++;
              if (reads > 50) return { done: true, value: undefined };
              return { done: false, value: new Uint8Array(512) };
            },
            async cancel() {
              cancelled = true;
            },
          };
        },
      },
    });
    const oversized = await bg.fetchBoundedBytes("https://cdn.example.com/huge.css", 1024, false);
    assert.equal(oversized.ok, false);
    assert.equal(oversized.error, "too-large");
    assert.equal(cancelled, true);
    assert.ok(reads <= 4, `Expected early streaming abort, got ${reads} reads`);

    // 3. Within-limit streaming body succeeds and merges chunks accurately
    let sent = 0;
    const chunks = [new TextEncoder().encode("body{"), new TextEncoder().encode("color:#000}")];
    globalThis.fetch = async () => ({
      type: "basic",
      status: 200,
      ok: true,
      headers: new Headers({ "content-type": "text/css" }),
      body: {
        getReader() {
          return {
            async read() {
              if (sent >= chunks.length) return { done: true, value: undefined };
              return { done: false, value: chunks[sent++] };
            },
            async cancel() {},
          };
        },
      },
    });
    const okRes = await bg.fetchBoundedBytes("https://cdn.example.com/ok.css", 1024, false);
    assert.equal(okRes.ok, true);
    assert.equal(new TextDecoder().decode(okRes.buffer), "body{color:#000}");

    // 4. Safe public HTTP(S) redirect is followed and SSRF-validated per hop
    const seenUrls = [];
    globalThis.fetch = async (u) => {
      seenUrls.push(u);
      if (u === "https://cdn.example.com/old.css") {
        return {
          type: "basic",
          status: 302,
          ok: false,
          headers: new Headers({ location: "https://cdn2.example.net/new.css" }),
        };
      }
      return {
        type: "basic",
        status: 200,
        ok: true,
        headers: new Headers({ "content-type": "text/css" }),
        arrayBuffer: async () => new TextEncoder().encode("p{color:#111}").buffer,
      };
    };
    const safeRedir = await bg.fetchBoundedBytes(
      "https://cdn.example.com/old.css",
      1024,
      false,
      "https://public.example.com/"
    );
    assert.equal(safeRedir.ok, true);
    assert.deepEqual(seenUrls, ["https://cdn.example.com/old.css", "https://cdn2.example.net/new.css"]);
    assert.equal(new TextDecoder().decode(safeRedir.buffer), "p{color:#111}");

    // 5. Redirect to loopback/private host is STILL blocked by SSRF guard
    globalThis.fetch = async () => ({
      type: "basic",
      status: 302,
      ok: false,
      headers: new Headers({ location: "http://127.0.0.1:8080/internal.css" }),
    });
    const evilRedir = await bg.fetchBoundedBytes(
      "https://cdn.example.com/evil.css",
      1024,
      false,
      "https://public.example.com/"
    );
    assert.equal(evilRedir.ok, false);
    assert.equal(evilRedir.error, "blocked-redirect");

    // 6. Public CDN redirecting to loopback is STILL blocked even when requested from a localhost page
    const localhostPivot = await bg.fetchBoundedBytes(
      "https://cdn.example.com/pivot.css",
      1024,
      false,
      "http://localhost:3000/"
    );
    assert.equal(localhostPivot.ok, false);
    assert.equal(localhostPivot.error, "blocked-redirect");

    // 7. handleDarkmodeFetchCss rejects non-CSS content-types (e.g. HTML login walls)
    globalThis.fetch = async () => ({
      type: "basic",
      status: 200,
      ok: true,
      headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
      arrayBuffer: async () => new TextEncoder().encode("<html>login</html>").buffer,
    });
    const htmlResp = await bg.handleDarkmodeFetchCss(
      { url: "https://cdn.example.com/login-wall.css" },
      { url: "https://public.example.com/", tab: { incognito: true } }
    );
    assert.equal(htmlResp.ok, false);
    assert.equal(htmlResp.error, "non-css");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("isExtensionPageSender allows extension popups/tabs and rejects web content scripts", () => {
  assert.equal(bg.isExtensionPageSender({ url: "chrome-extension://abc123/popup.html" }), true);
  assert.equal(bg.isExtensionPageSender({ url: "moz-extension://uuid-1/popup.html" }), true);
  assert.equal(bg.isExtensionPageSender({ url: "https://evil.example/page", tab: { id: 1 } }), false);
  assert.equal(bg.isExtensionPageSender({ url: "http://localhost:3000/", tab: { id: 1 } }), false);
  assert.equal(bg.isExtensionPageSender(null), false);
});

test("BUILD_FILES includes all core extension files including offscreen.html and darkmode modules", () => {
  for (const required of [
    "manifest.json",
    "background.js",
    "content.js",
    "popup.html",
    "popup.js",
    "offscreen.html",
    "offscreen.js",
    "darkmode/color.js",
    "darkmode/detect.js",
    "darkmode/media.js",
    "darkmode/css-engine.js",
    "darkmode/engine.js",
  ]) {
    assert.ok(bg.BUILD_FILES.includes(required), `Missing ${required} in BUILD_FILES`);
  }
});
