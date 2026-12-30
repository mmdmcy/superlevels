import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function loadScript(relPath, context) {
  const code = fs.readFileSync(path.join(rootDir, relPath), "utf8");
  vm.runInNewContext(code, context, { filename: relPath });
}

test("offscreen validates sender, rejects malformed messages, and stops stale getUserMedia streams after reset", async () => {
  let listener = null;
  let stoppedTracks = 0;
  let resolveStream;
  const streamPromise = new Promise((resolve) => {
    resolveStream = resolve;
  });

  const ctx = {
    Map,
    Number,
    Boolean,
    String,
    navigator: {
      mediaDevices: {
        getUserMedia: () => streamPromise,
      },
    },
    AudioContext: class {
      constructor() {
        this.currentTime = 0;
        this.destination = {};
      }
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
      createGain() {
        return {
          gain: { setValueAtTime() {}, setTargetAtTime() {} },
          connect() {},
          disconnect() {},
        };
      }
      resume() {
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
    },
    chrome: {
      runtime: {
        id: "ext-id",
        getURL: (p) => `chrome-extension://ext-id/${p}`,
        onMessage: { addListener: (fn) => { listener = fn; } },
      },
    },
  };

  loadScript("offscreen.js", ctx);
  assert.equal(typeof listener, "function");

  // Content script sender (with sender.tab) must be rejected
  let responded = false;
  listener(
    { target: "superlevels-offscreen", type: "volume_capture_stop", tabId: 1 },
    { id: "ext-id", url: "https://example.com/", tab: { id: 1 } },
    () => { responded = true; }
  );
  assert.equal(responded, false);

  // Malformed / null message must not throw
  assert.doesNotThrow(() => listener(null, { id: "ext-id" }, () => {}));

  // Valid background sender: start capture at 300%, reset before getUserMedia resolves
  let startResp = null;
  const asyncRet = listener(
    { target: "superlevels-offscreen", type: "volume_capture_start", tabId: 42, streamId: "s-1", percent: 300 },
    { id: "ext-id" },
    (r) => { startResp = r; }
  );
  assert.equal(asyncRet, true);

  let stopResp = null;
  listener(
    { target: "superlevels-offscreen", type: "volume_capture_stop", tabId: 42 },
    { id: "ext-id" },
    (r) => { stopResp = r; }
  );
  assert.equal(stopResp.active, false);

  resolveStream({
    getTracks: () => [{
      stop() { stoppedTracks++; },
      addEventListener() {},
    }],
  });
  await new Promise((r) => setImmediate(r));

  assert.equal(stoppedTracks, 1, "stale stream track must be stopped immediately");
  assert.equal(startResp.active, false);

  let queryResp = null;
  listener(
    { target: "superlevels-offscreen", type: "volume_capture_query", tabId: 42 },
    { id: "ext-id" },
    (r) => { queryResp = r; }
  );
  assert.equal(queryResp.active, false);
});

function createEngineHarness({ isTopFrame = true, corsSheets = [], probeResult = null, stored = {} } = {}) {
  const styles = new Map();
  const observers = [];
  const sentMessages = [];
  const timers = [];
  let nextTimerId = 1;

  function makeClassList() {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (set.has(c)) { set.delete(c); return false; }
          set.add(c); return true;
        }
        if (force) set.add(c);
        else set.delete(c);
        return Boolean(force);
      },
    };
  }

  function makeEl(tag, id = "") {
    const attrs = new Map();
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id,
      className: "",
      classList: makeClassList(),
      style: {},
      textContent: "",
      children: [],
      isConnected: true,
      parentNode: null,
      nextElementSibling: null,
      sheet: { disabled: false },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      removeAttribute: (k) => attrs.delete(k),
      appendChild(child) {
        child.parentNode = el;
        el.children.push(child);
        if (child.id) styles.set(child.id, child);
        return child;
      },
      remove() {
        if (el.id) styles.delete(el.id);
      },
      addEventListener() {},
      querySelectorAll: () => [],
      getElementById: (qid) => styles.get(qid) || null,
    };
    return el;
  }

  const head = makeEl("head");
  const body = makeEl("body");
  const docEl = makeEl("html");
  docEl.appendChild(head);
  docEl.appendChild(body);

  const document = {
    readyState: "complete",
    head,
    body,
    documentElement: docEl,
    styleSheets: corsSheets,
    adoptedStyleSheets: [],
    getElementById: (id) => styles.get(id) || null,
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    createTreeWalker: (root) => {
      const flat = [];
      const walk = (n) => {
        for (const ch of n.children || []) {
          flat.push(ch);
          walk(ch);
        }
      };
      walk(root);
      let idx = 0;
      return { nextNode: () => (idx < flat.length ? flat[idx++] : null) };
    },
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      this.target = null;
      observers.push(this);
    }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
    takeRecords() { return []; }
  }

  const win = {
    scrollY: 0,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
  };
  win.top = isTopFrame ? win : {};

  let storageCb = null;
  const processedShadows = [];
  const clearedRoots = [];
  const clearedMediaRoots = [];

  const ctx = {
    globalThis: null,
    window: win,
    document,
    location: { hostname: "example.com", origin: "https://example.com" },
    NodeFilter: { SHOW_ELEMENT: 1 },
    MutationObserver: FakeMutationObserver,
    Set,
    Map,
    Array,
    Boolean,
    Number,
    String,
    Date,
    setTimeout: (fn) => {
      const id = nextTimerId++;
      timers.push({ id, fn });
      return id;
    },
    clearTimeout: (id) => {
      const idx = timers.findIndex((t) => t.id === id);
      if (idx >= 0) timers.splice(idx, 1);
    },
    chrome: {
      storage: {
        local: {
          get: (_keys, cb) => {
            storageCb = cb;
            cb(stored);
          },
        },
        onChanged: { addListener() {} },
      },
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          sentMessages.push(msg);
          if (msg.type === "darkmode_fetch_css") {
            cb({ ok: true, css: "body{background:#fff}" });
          }
        },
        onMessage: { addListener() {} },
      },
    },
    __SuperLevelsDark: {
      color: { cleanupProbe() {} },
      detect: {
        detectPageTheme: (_doc, opts) => {
          if (probeResult && styles.has("superlevels-darkmode-native")) {
            return probeResult;
          }
          return { verdict: "light", reason: "light-bg", signals: {} };
        },
        extractNativeDarkRules: () => ({
          hasNativeDark: true,
          cssText: "body { background: #111; }",
        }),
        findLightIslands: () => [],
        detectShadowRootTheme: () => "light",
      },
      media: {
        processMediaInRoot() {},
        clearMediaInRoot(root) { clearedMediaRoots.push(root); },
      },
      cssEngine: {
        BASE_STYLE_ID: "superlevels-darkmode-base",
        DYNAMIC_STYLE_ID: "superlevels-darkmode-dynamic",
        NATIVE_STYLE_ID: "superlevels-darkmode-native",
        applyDynamicToRoot: (root, _color, opts) => {
          if (opts?.isShadowRoot) processedShadows.push(root);
          return { hasCascadeLayers: false, corsHrefs: [], cssChanged: false };
        },
        applyComputedFallback() {},
        applyInlineStylesInRoot() {},
        clearFallbackOverrides() {},
        clearRoot(root) { clearedRoots.push(root); },
        suspendInlineOverrides: () => () => {},
      },
    },
  };
  ctx.globalThis = ctx;
  loadScript("darkmode/engine.js", ctx);

  function flushTimers(limit = 50) {
    let steps = 0;
    while (timers.length > 0 && steps < limit) {
      const next = timers.shift();
      next.fn();
      steps++;
    }
    return steps;
  }

  return { document, styles, observers, sentMessages, timers, flushTimers, processedShadows, clearedRoots, clearedMediaRoots, makeEl, head, body, storageCb };
}

test("engine settles on 49 cross-origin stylesheets without eviction/refetch loop", () => {
  const sheets = Array.from({ length: 49 }, (_, i) => ({
    href: `https://cdn.example.com/s${i}.css`,
    ownerNode: null,
    get cssRules() {
      throw new Error("SecurityError");
    },
  }));
  const h = createEngineHarness({ corsSheets: sheets });
  const steps = h.flushTimers(200);
  assert.ok(steps < 200, `expected engine to settle, ran ${steps} timer callbacks`);
  assert.equal(h.sentMessages.length, 48, `expected 48 capped fetches, got ${h.sentMessages.length}`);
});

test("engine prunes inactive cached CORS stylesheets so SPA replacement sheets are fetched", () => {
  const makeCorsSheet = (i) => ({
    href: `https://cdn.example.com/s${i}.css`,
    ownerNode: null,
    get cssRules() {
      throw new Error("SecurityError");
    },
  });
  const initialSheets = Array.from({ length: 48 }, (_, i) => makeCorsSheet(i));
  const h = createEngineHarness({ corsSheets: initialSheets });
  h.flushTimers(200);
  assert.equal(h.sentMessages.length, 48);

  // Simulate SPA navigation: old 48 sheets removed, replacement sheet added
  const replacementUrl = "https://cdn.example.com/s48.css";
  h.document.styleSheets = [makeCorsSheet(48)];
  const headObs = h.observers.find((o) => o.target === h.head);
  assert.ok(headObs);
  headObs.cb([{ type: "childList", target: h.head, addedNodes: [h.makeEl("link")], removedNodes: [] }]);
  h.flushTimers(200);

  const fetchedUrls = h.sentMessages.map((m) => m.url);
  assert.ok(fetchedUrls.includes(replacementUrl), "replacement CORS sheet must be fetched after old sheets are removed");
});

test("engine rejects native dark mode with short dark-on-dark text (<p>Balance</p>)", () => {
  const h = createEngineHarness({
    probeResult: {
      verdict: "dark",
      reason: "dark-bg",
      signals: {
        textWeight: 7,
        darkTextShare: 1,
        lightTextShare: 0,
        viewportLightShare: 0,
        contentLightShare: 0,
      },
    },
  });
  h.flushTimers(20);
  assert.equal(h.styles.has("superlevels-darkmode-native"), false);
});

test("engine does not apply page brightness filter inside iframes", () => {
  const h = createEngineHarness({
    isTopFrame: false,
    stored: { page_dim_example_com: 50, "page_dim_example.com": 50 },
  });
  h.flushTimers(20);
  assert.equal(h.styles.has("superlevels-pagedim"), false);
  assert.equal(h.document.documentElement.classList.contains("superlevels-pagedim"), false);
});

test("engine reacts to style.textContent replacement, direct shadow hosts, and prunes detached shadow roots", () => {
  const h = createEngineHarness();
  h.flushTimers(20);

  // 1. childList mutation targeting non-internal STYLE element schedules evaluation
  const headObs = h.observers.find((o) => o.target === h.head);
  assert.ok(headObs);
  const styleEl = h.makeEl("style");
  h.timers.length = 0;
  headObs.cb([{ type: "childList", target: styleEl, addedNodes: [{ nodeType: 3 }], removedNodes: [{ nodeType: 3 }] }]);
  assert.ok(h.timers.length > 0, "replacing style.textContent must schedule evaluation");

  // 2. directly inserted element carrying an open shadow root is processed
  const host = h.makeEl("div");
  const sr = h.makeEl("shadow");
  sr.host = host;
  host.shadowRoot = sr;
  h.body.appendChild(host);
  const bodyObs = h.observers.filter((o) => o.target === h.body).pop();
  assert.ok(bodyObs);
  h.timers.length = 0;
  bodyObs.cb([{ type: "childList", target: h.body, addedNodes: [host], removedNodes: [] }]);
  h.flushTimers(20);
  assert.ok(h.processedShadows.includes(sr), "direct shadow host must be processed");

  // 3. removing shadow host without adding nodes disconnects its observer and clears injected styles/media
  const srObs = h.observers.find((o) => o.target === sr);
  assert.ok(srObs && !srObs.disconnected);
  host.isConnected = false;
  h.timers.length = 0;
  bodyObs.cb([{ type: "childList", target: h.body, addedNodes: [], removedNodes: [host] }]);
  h.flushTimers(20);
  assert.equal(srObs.disconnected, true, "detached shadow root observer must be disconnected");
  assert.ok(h.clearedRoots.includes(sr), "detached shadow root must clear injected CSS");
  assert.ok(h.clearedMediaRoots.includes(sr), "detached shadow root must clear injected media attributes");
});

test("popup cookie save preserves original on invalid SameSite and rename failure; redirects leave null status unknown; brightness reset cancels pending timer", async () => {
  const code = fs.readFileSync(path.join(rootDir, "popup.js"), "utf8");
  const start = code.indexOf("const VALID_COOKIE_SAMESITE");
  const end = code.indexOf("// Delete All");
  assert.ok(start >= 0 && end > start);
  const cookieSnippet = code.slice(start, end);

  const removed = [];
  const setCalls = [];
  let shouldFailSet = false;
  const item = {
    querySelector(sel) {
      if (sel === ".cookie-error") return item._err || null;
      if (sel === ".cookie-actions") return { before(el) { item._err = el; } };
      if (sel === '[data-field="name"]') return { value: item._name };
      if (sel === '[data-field="value"]') return { value: "v2" };
      if (sel === '[data-field="domain"]') return { value: item._domain };
      if (sel === '[data-field="path"]') return { value: "/" };
      if (sel === '[data-field="sameSite"]') return { value: item._sameSite };
      return null;
    },
    appendChild(el) { item._err = el; },
    _name: "sid",
    _domain: "example.com",
    _sameSite: "invalid",
    _err: null,
  };
  const cookieCtx = {
    Set,
    allCookies: [{ name: "sid", value: "v1", domain: "example.com", path: "/", secure: true, httpOnly: false, hostOnly: true, sameSite: "lax" }],
    cookieListEl: { querySelector: () => item },
    document: { createElement: () => ({ className: "", style: {}, textContent: "", setAttribute() {}, remove() { item._err = null; } }) },
    loadCookies: () => {},
    chrome: {
      cookies: {
        remove: async (arg) => { removed.push(arg); },
        set: async (arg) => {
          setCalls.push(arg);
          if (shouldFailSet) throw new Error("boom");
          return arg;
        },
      },
    },
  };
  vm.runInNewContext(cookieSnippet, cookieCtx);

  // Invalid SameSite -> neither remove nor set called
  await cookieCtx.saveCookie(0);
  assert.equal(removed.length, 0);
  assert.equal(setCalls.length, 0);
  assert.ok(item._err?.textContent);

  // Rename where set() throws -> original cookie is NOT deleted
  item._name = "sid2";
  item._sameSite = "lax";
  shouldFailSet = true;
  await cookieCtx.saveCookie(0);
  assert.equal(setCalls.length, 1);
  assert.equal(removed.length, 0);

  // Rename where set() succeeds -> old cookie removed AFTER set
  shouldFailSet = false;
  await cookieCtx.saveCookie(0);
  assert.equal(setCalls.length, 2);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].name, "sid");

  // Adding a leading dot to a host-only cookie's domain must NOT delete it
  item._name = "sid";
  item._domain = ".example.com";
  item._sameSite = "lax";
  cookieCtx.chrome.cookies.set = async (arg) => {
    setCalls.push(arg);
    return { ...arg, domain: "example.com", hostOnly: true };
  };
  await cookieCtx.saveCookie(0);
  assert.equal(removed.length, 1, "leading dot on host-only cookie must not trigger remove()");

  // Redirects: finalStatus: null must not render as 200
  const rStart = code.indexOf("function redactUrlForDisplay");
  const rEnd = code.indexOf('document.getElementById("btnRedirectRefresh")');
  const redirectEl = { innerHTML: "" };
  const redirectCtx = {
    URL,
    String,
    Number,
    esc: (s) => String(s),
    redirectChainEl: redirectEl,
    lastRedirectText: "",
    chrome: {
      tabs: { query: async () => [{ id: 1, url: "https://example.com/final" }] },
      runtime: { sendMessage: async () => ({ chain: [], finalUrl: "https://example.com/final", finalStatus: null }) },
    },
  };
  vm.runInNewContext(code.slice(rStart, rEnd), redirectCtx);
  await redirectCtx.loadRedirects();
  assert.doesNotMatch(redirectEl.innerHTML, /\b200\b/);
  assert.doesNotMatch(redirectCtx.lastRedirectText, /\b200\b/);

  // Popup brightness reset must cancel pending pageDimApplyTimer
  const dStart = code.indexOf("pageDimSlider.addEventListener");
  const dEnd = code.indexOf("// ═══════════════════════════════════\n//  X Dim Mode");
  const handlers = {};
  const cancelled = [];
  const applied = [];
  const dimCtx = {
    Number,
    pageDimApplyTimer: null,
    pageDimSlider: { value: "40", addEventListener: (ev, fn) => { handlers[`slider:${ev}`] = fn; } },
    pageDimReset: { addEventListener: (ev, fn) => { handlers[`reset:${ev}`] = fn; } },
    updatePageDimLabel() {},
    applyPageDim: (v) => applied.push(v),
    setTimeout: () => 99,
    clearTimeout: (id) => cancelled.push(id),
  };
  vm.runInNewContext(code.slice(dStart, dEnd), dimCtx);
  handlers["slider:input"]();
  handlers["reset:click"]();
  assert.ok(cancelled.includes(99), "reset must cancel pending pageDimApplyTimer");
  assert.deepEqual(applied, [100]);
});

test("popup handles missing cookies API, stale refreshes, 0-degree hue, redirect glyphs, CSS drafts, JS partial failures, and PiP state", async () => {
  const html = fs.readFileSync(path.join(rootDir, "popup.html"), "utf8");
  const code = fs.readFileSync(path.join(rootDir, "popup.js"), "utf8");

  // Document metadata, accessible modal, radio swatches, palette fixes
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<meta name="viewport"/);
  assert.match(html, /<title>SuperLevels<\/title>/);
  assert.match(html, /<dialog class="modal" id="addModal"/);
  assert.match(html, /role="radio"/);
  assert.match(html, /#b4b8c9/);
  assert.match(html, /#b52348/);
  assert.match(html, /#ff90a4/);

  // Extension popup MUST NOT clamp html/body with 100vw/100vh (which collapses Chromium/Brave popups into a mini-menu)
  assert.doesNotMatch(html, /max-width:\s*100vw/i);
  assert.doesNotMatch(html, /max-height:\s*100vh/i);
  assert.match(html, /html,\s*body\s*\{[^}]*width:\s*620px;[^}]*min-width:\s*620px;[^}]*height:\s*520px;[^}]*min-height:\s*520px;/s);
  const navPages = [...html.matchAll(/data-page="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(navPages.length >= 12);
  for (const pageId of navPages) {
    assert.ok(html.includes(`id="page-${pageId}"`), `missing page panel #page-${pageId}`);
  }

  // 1. Cookie loader handles missing API, inaccessible tab clearing, and stale overlapping responses
  const cStart = code.indexOf("let currentUrl = \"\";");
  const cEnd = code.indexOf("function renderCookies(cookies)");
  const btnAddEl = { disabled: false };
  const btnDeleteAllEl = { disabled: false };
  const btnExportEl = { disabled: false };
  const cookieCtx = {
    URL,
    Array,
    chrome: { tabs: { query: async () => [{ url: "https://example.com/" }] } },
    cookieDomainEl: { textContent: "" },
    cookieCountEl: { textContent: "" },
    cookieListEl: { innerHTML: "" },
    cookieStatusEl: { textContent: "" },
    btnAddEl,
    btnDeleteAllEl,
    btnExportEl,
    renderCookies(list) { cookieCtx._rendered = list; },
    _rendered: null,
  };
  vm.runInNewContext(code.slice(cStart, cEnd), cookieCtx);

  // Missing chrome.cookies API does not throw and disables actions
  await cookieCtx.loadCookies();
  assert.equal(btnDeleteAllEl.disabled, true);
  assert.equal(btnExportEl.disabled, true);
  assert.match(cookieCtx.cookieListEl.innerHTML, /unavailable/i);

  // Overlapping refreshes ignore stale response; inaccessible tab clears stale cookies
  let resolveFirst;
  const firstCookies = new Promise((r) => { resolveFirst = r; });
  cookieCtx.chrome.cookies = {
    getAll: async ({ url }) => url.includes("first") ? firstCookies : [{ name: "b", value: "2" }],
  };
  cookieCtx.chrome.tabs.query = async () => [{ url: "https://first.example/" }];
  const p1 = cookieCtx.loadCookies();
  cookieCtx.chrome.tabs.query = async () => [{ url: "https://second.example/" }];
  await cookieCtx.loadCookies();
  resolveFirst([{ name: "a", value: "1" }]);
  await p1;
  assert.equal(cookieCtx._rendered.length, 1);
  assert.equal(cookieCtx._rendered[0].name, "b");
  assert.equal(cookieCtx.cookieDomainEl.textContent, "second.example");
  assert.equal(btnDeleteAllEl.disabled, false);
  assert.equal(btnExportEl.disabled, false);

  cookieCtx.chrome.tabs.query = async () => [{ url: "chrome://settings" }];
  await cookieCtx.loadCookies();
  assert.equal(cookieCtx.cookieCountEl.textContent, "0");
  assert.equal(btnDeleteAllEl.disabled, true);
  assert.equal(btnExportEl.disabled, true);
  assert.equal(btnAddEl.disabled, true);

  // 2. X Theme 0-degree hue restores as 0° (not 210°)
  assert.match(code, /data\.xdim_customHue \?\? 210/);
  assert.doesNotMatch(code, /data\.xdim_customHue \|\| 210/);

  // 3. Redirects clear Copy state on inaccessible tab and use distinct error/pending icons
  const rStart = code.indexOf("function redactUrlForDisplay");
  const rEnd = code.indexOf('document.getElementById("btnRedirectRefresh")');
  const copyBtn = { disabled: false };
  const redirectEl = { innerHTML: "" };
  const redirectCtx = {
    URL,
    String,
    Number,
    esc: (s) => String(s),
    redirectChainEl: redirectEl,
    btnRedirectCopy: copyBtn,
    lastRedirectText: "stale",
    redirectLoadSeq: 0,
    chrome: {
      tabs: { query: async () => [{ id: 1, url: "chrome://extensions" }] },
      runtime: { sendMessage: async () => ({ chain: [], finalUrl: "https://example.com", finalStatus: 404 }) },
    },
  };
  vm.runInNewContext(code.slice(rStart, rEnd), redirectCtx);
  await redirectCtx.loadRedirects();
  assert.equal(redirectCtx.lastRedirectText, "");
  assert.equal(copyBtn.disabled, true);

  redirectCtx.chrome.tabs.query = async () => [{ id: 1, url: "https://example.com/missing" }];
  await redirectCtx.loadRedirects();
  assert.match(redirectEl.innerHTML, /step-icon error/);
  assert.doesNotMatch(redirectEl.innerHTML, /#7ff59d/);

  redirectCtx.chrome.runtime.sendMessage = async () => ({ chain: [], finalUrl: "https://example.com/wait", finalStatus: null });
  await redirectCtx.loadRedirects();
  assert.match(redirectEl.innerHTML, /step-icon pending/);
  assert.doesNotMatch(redirectEl.innerHTML, /#7ff59d/);

  // 4. CSS editor does not intercept Tab and preserves dirty drafts across loadLiveCSS()
  assert.doesNotMatch(code, /e\.key === "Tab"/);
  const lStart = code.indexOf("function setLiveCssStatus");
  const lEnd = code.indexOf("// Live preview as user types");
  const cssDrafts = new Map([["example.com", "body { color: blue; }"]]);
  const cssCtx = {
    livecssHost: "",
    livecssDrafts: cssDrafts,
    URL,
    livecssHostEl: { textContent: "" },
    livecssEditor: { value: "" },
    livecssStatus: { textContent: "" },
    chrome: {
      tabs: { query: async () => [{ url: "https://example.com/" }] },
      storage: { local: { get: async () => ({ "livecss_example.com": "body { color: red; }" }) } },
    },
  };
  vm.runInNewContext(code.slice(lStart, lEnd), cssCtx);
  await cssCtx.loadLiveCSS();
  assert.equal(cssCtx.livecssEditor.value, "body { color: blue; }");
  assert.equal(cssCtx.livecssStatus.textContent, "Unsaved draft");

  // 5. JS toggle re-reads actual setting on partial failure and stays retryable when not policy-managed
  const jStart = code.indexOf('jsToggle.addEventListener("change"');
  const jEnd = code.indexOf("// ═══════════════════════════════════\n//  Volume Booster");
  let jsChangeHandler = null;
  let setCount = 0;
  const jsToggleEl = {
    checked: false,
    disabled: false,
    title: "",
    addEventListener(ev, fn) { if (ev === "change") jsChangeHandler = fn; },
  };
  const jsCtx = {
    jsToggle: jsToggleEl,
    jsHost: "example.com",
    jsActiveTabUrl: "https://example.com/",
    jsLastEnabled: true,
    jsHostLabel: { textContent: "" },
    hasJsContentSettingsApi: () => true,
    jsPatternsForHost: (h) => [`https://${h}/*`, `http://${h}/*`],
    formatExtensionError: (e) => e.message,
    updateJsUI(enabled, label) { jsCtx._ui = { enabled, label }; },
    loadJsToggle: async () => {},
    chrome: {
      contentSettings: {
        javascript: {
          set: async () => {
            setCount += 1;
            if (setCount === 2) throw new Error("http failed");
          },
          get: async () => ({ setting: "block", source: "regular" }),
        },
      },
      tabs: { query: async () => [], reload: async () => {} },
    },
    _ui: null,
  };
  vm.runInNewContext(code.slice(jStart, jEnd), jsCtx);
  await jsChangeHandler();
  assert.equal(jsToggleEl.checked, false, "must reflect actual persisted state after partial failure");
  assert.equal(jsToggleEl.disabled, false, "transient error must stay enabled for retry");
  assert.equal(jsCtx._ui.label, "ERROR");

  // 6. PiP resets .active and aria-pressed on failure
  const pStart = code.indexOf("function setPiPActive");
  const pEnd = code.indexOf("// ═══════════════════════════════════\n//  JSON Formatter");
  const classes = new Set(["active"]);
  const attrs = { "aria-pressed": "true" };
  const pipCtx = {
    pipBtn: {
      classList: {
        toggle: (cls, on) => on ? classes.add(cls) : classes.delete(cls),
      },
      setAttribute: (k, v) => { attrs[k] = v; },
    },
    pipStatus: { textContent: "", className: "" },
    chrome: {
      tabs: { query: async () => [{ id: 1 }] },
      runtime: { sendMessage: async () => ({ error: "No video found" }) },
    },
  };
  vm.runInNewContext(code.slice(pStart, pEnd), pipCtx);
  await pipCtx.enterPiP();
  assert.equal(classes.has("active"), false);
  assert.equal(attrs["aria-pressed"], "false");
});
