import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const color = require(join(__dirname, "..", "darkmode", "color.js"));

const globalsBefore = new Set(Object.keys(globalThis));
const cssEngine = require(join(__dirname, "..", "darkmode", "css-engine.js"));
const globalsAfter = new Set(Object.keys(globalThis));

// ---------------------------------------------------------------------------
// Minimal Mock DOM for testing StyleSheet, ShadowRoot, Inline, Computed & Clear
// ---------------------------------------------------------------------------
function createMockStyle(initial = {}) {
  const map = new Map();
  for (const [k, v] of Object.entries(initial)) {
    map.set(k.toLowerCase(), String(v));
  }
  return {
    getPropertyValue(prop) {
      return map.get(prop.toLowerCase()) || "";
    },
    setProperty(prop, val) {
      map.set(prop.toLowerCase(), String(val));
    },
    removeProperty(prop) {
      const prev = map.get(prop.toLowerCase()) || "";
      map.delete(prop.toLowerCase());
      return prev;
    },
    get _entries() {
      return Object.fromEntries(map.entries());
    },
  };
}

function createMockElement(tagName, opts = {}) {
  const attrs = new Map();
  if (opts.attrs) {
    for (const [k, v] of Object.entries(opts.attrs)) {
      attrs.set(k.toLowerCase(), String(v));
    }
  }
  const el = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    id: opts.id || "",
    namespaceURI: opts.namespaceURI || "http://www.w3.org/1999/xhtml",
    style: createMockStyle(opts.style || {}),
    parentNode: null,
    parentElement: null,
    children: [],
    childNodes: [],
    textContent: opts.textContent || "",
    _computed: opts.computed || {},
    getAttribute(name) {
      const k = name.toLowerCase();
      return attrs.has(k) ? attrs.get(k) : null;
    },
    setAttribute(name, val) {
      attrs.set(name.toLowerCase(), String(val));
    },
    hasAttribute(name) {
      return attrs.has(name.toLowerCase());
    },
    removeAttribute(name) {
      attrs.delete(name.toLowerCase());
    },
    appendChild(child) {
      child.parentNode = el;
      if (child.nodeType === 1) {
        child.parentElement = el;
        el.children.push(child);
      }
      el.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      el.children = el.children.filter((c) => c !== child);
      el.childNodes = el.childNodes.filter((c) => c !== child);
      child.parentNode = null;
      child.parentElement = null;
      return child;
    },
    remove() {
      if (el.parentNode) el.parentNode.removeChild(el);
    },
  };

  if (opts.text) {
    el.childNodes.push({ nodeType: 3, nodeValue: opts.text });
  }
  if (opts.children) {
    for (const child of opts.children) {
      el.appendChild(child);
    }
  }
  return el;
}

function collectDescendants(root) {
  const out = [];
  function walk(node) {
    const kids = node.children || [];
    for (const ch of kids) {
      out.push(ch);
      walk(ch);
    }
  }
  if (root.nodeType === 9 && root.documentElement) {
    out.push(root.documentElement);
    walk(root.documentElement);
  } else {
    walk(root);
  }
  return out;
}

function matchesSimpleAttrSelector(el, sel) {
  const parts = sel.split(",").map((s) => s.trim());
  for (const part of parts) {
    if (part.startsWith("#")) {
      if (el.id === part.slice(1)) return true;
    } else if (part.startsWith("[") && part.endsWith("]")) {
      const attr = part.slice(1, -1).trim();
      if (attr === "style") {
        if (Object.keys(el.style._entries).length > 0 || el.hasAttribute("style")) return true;
      } else if (el.hasAttribute(attr)) {
        return true;
      }
    }
  }
  return false;
}

function createMockDocument({ styleSheets = [], adoptedStyleSheets = [], bodyChildren = [] } = {}) {
  const head = createMockElement("head");
  const body = createMockElement("body", { children: bodyChildren });
  const html = createMockElement("html", { children: [head, body] });

  const doc = {
    nodeType: 9,
    documentElement: html,
    head,
    body,
    styleSheets,
    adoptedStyleSheets,
    defaultView: {
      getComputedStyle(el) {
        return {
          display: "block",
          visibility: "visible",
          backgroundColor: "rgba(0, 0, 0, 0)",
          backgroundImage: "none",
          color: "rgb(227, 230, 236)",
          borderTopWidth: "0px",
          borderTopStyle: "none",
          borderTopColor: "rgba(0, 0, 0, 0)",
          ...el._computed,
        };
      },
    },
    createElement(tag) {
      return createMockElement(tag);
    },
    getElementById(id) {
      return collectDescendants(doc).find((el) => el.id === id) || null;
    },
    querySelector(sel) {
      return collectDescendants(doc).find((el) => matchesSimpleAttrSelector(el, sel)) || null;
    },
    querySelectorAll(sel) {
      return collectDescendants(doc).filter((el) => matchesSimpleAttrSelector(el, sel));
    },
  };
  return doc;
}

function createMockShadowRoot(ownerDocument, { styleSheets = [], adoptedStyleSheets = [], children = [] } = {}) {
  const sr = {
    nodeType: 11,
    ownerDocument,
    styleSheets,
    adoptedStyleSheets,
    children: [],
    childNodes: [],
    appendChild(child) {
      child.parentNode = sr;
      child.parentElement = null;
      if (child.nodeType === 1) sr.children.push(child);
      sr.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      sr.children = sr.children.filter((c) => c !== child);
      sr.childNodes = sr.childNodes.filter((c) => c !== child);
      child.parentNode = null;
      return child;
    },
    querySelector(sel) {
      return collectDescendants(sr).find((el) => matchesSimpleAttrSelector(el, sel)) || null;
    },
    querySelectorAll(sel) {
      return collectDescendants(sr).filter((el) => matchesSimpleAttrSelector(el, sel));
    },
  };
  for (const ch of children) sr.appendChild(ch);
  return sr;
}

// ---------------------------------------------------------------------------
// 1. Module Contract & Constants
// ---------------------------------------------------------------------------
test("module contract: exports, globalThis namespace, and zero stray globals", () => {
  const added = [...globalsAfter].filter((k) => !globalsBefore.has(k));
  assert.deepEqual(added, []);
  assert.equal(globalThis.__SuperLevelsDark.cssEngine, cssEngine);

  assert.equal(cssEngine.BASE_DEFAULTS_STYLE_ID, "superlevels-darkmode-defaults");
  assert.equal(cssEngine.BASE_STYLE_ID, "superlevels-darkmode-base");
  assert.equal(cssEngine.DYNAMIC_STYLE_ID, "superlevels-darkmode-dynamic");
  assert.equal(cssEngine.NATIVE_STYLE_ID, "superlevels-darkmode-native");

  for (const fn of [
    "buildBaseDefaultsCss",
    "buildBaseCss",
    "extractImportUrls",
    "collectVarRoles",
    "rewriteCssText",
    "rewriteStyleSheet",
    "applyDynamicToRoot",
    "applyInlineStylesToElement",
    "applyInlineStylesInRoot",
    "applyComputedFallback",
    "clearRoot",
  ]) {
    assert.equal(typeof cssEngine[fn], "function", `missing export ${fn}`);
  }
});

// ---------------------------------------------------------------------------
// 2. buildBaseDefaultsCss(), buildBaseCss(false), and buildBaseCss(true)
// ---------------------------------------------------------------------------
test("buildBaseDefaultsCss() wraps UA defaults in @layer superlevels-base so author @layers win", () => {
  const defaults = cssEngine.buildBaseDefaultsCss();
  assert.match(defaults, /^@layer superlevels-base \{/);
  assert.match(defaults, /:where\(html\.sl-dark-active\) \{ background-color: #141519; color: #e3e6ec; \}/);
  assert.match(defaults, /:where\(html\.sl-dark-active\) :where\(body\) \{ color: #e3e6ec; \}/);
  assert.match(defaults, /:where\(html\.sl-dark-active\) :where\(a:link\) \{ color: #7ca9ff; \}/);
  assert.match(defaults, /:where\(html\.sl-dark-active\) :where\(a:visited\) \{ color: #b19bff; \}/);
  assert.match(defaults, /scrollbar-color: #3a3f4b #141519/);
});

test("buildBaseCss(false) emits document dark overrides + unblend rules without unlayered UA defaults", () => {
  const css = cssEngine.buildBaseCss(false);
  assert.match(css, /:root, html\.sl-dark-active \{ color-scheme: dark !important; \}/);
  assert.doesNotMatch(css, /:where\(html\.sl-dark-active\) :where\(button/);
  assert.doesNotMatch(css, /:where\(html\.sl-dark-active\) :where\(a:link\)/);
  assert.match(css, /::selection \{ background-color: #264f78 !important; color: #f1f5f9 !important; \}/);
  assert.match(css, /-webkit-autofill/);
  assert.match(css, /:fullscreen.*filter: none !important/);
  assert.match(css, /\[data-sl-bg\] \{ background-color: var\(--sl-bg\) !important; \}/);
  assert.match(css, /\[data-sl-fg\] \{ color: var\(--sl-fg\) !important; \}/);
  assert.match(css, /\[data-sl-bd\] \{ border-color: var\(--sl-bd\) !important; \}/);
  assert.match(css, /\[data-sl-bgi\] \{ background-image: var\(--sl-bgi\) !important; \}/);
  assert.match(css, /\[data-sl-shadow\] \{ box-shadow: var\(--sl-shadow\) !important; \}/);
  assert.match(css, /\[data-sl-unblend\] \{ mix-blend-mode: normal !important; \}/);
  assert.match(css, /\[data-sl-unblend-bg\] \{ background-blend-mode: normal !important; \}/);
  assert.match(css, /\[data-sl-media="invert-mono"\]/);
  assert.match(css, /\[data-sl-media="invert-diagram"\]/);
  assert.match(css, /\[data-sl-media="dim-bright"\]/);
  assert.match(css, /\[data-sl-media="dim-surface"\]/);
  assert.match(css, /\[data-sl-media="qr-preserve"\]/);
  assert.match(css, /\[data-sl-media="halo"\]/);
  assert.match(css, /\[data-sl-svg-bg\] \{ fill: #141519 !important; \}/);
  assert.match(css, /\[data-sl-svg-fg\] \{ fill: #e3e6ec !important; \}/);
  assert.match(css, /\[data-sl-svg-stroke\] \{ stroke: #e3e6ec !important; \}/);
  assert.doesNotMatch(css, /:host \{/);
});

test("buildBaseCss(true) emits ShadowRoot :host color-scheme + override rules without document html rules", () => {
  const css = cssEngine.buildBaseCss(true);
  assert.match(css, /:host \{ color-scheme: dark !important; \}/);
  assert.match(css, /\[data-sl-bg\] \{ background-color: var\(--sl-bg\) !important; \}/);
  assert.match(css, /\[data-sl-bd-b\] \{ border-bottom-color: var\(--sl-bd-b\) !important; \}/);
  assert.match(css, /\[data-sl-svg-stroke\] \{ stroke: #e3e6ec !important; \}/);
  assert.doesNotMatch(css, /html\.sl-dark-active/);
});

// ---------------------------------------------------------------------------
// 3. Classic Light CSS & Already-Dark Preservation
// ---------------------------------------------------------------------------
test("classic light CSS rewriting: body { background: #fff; color: #222; }", () => {
  const res = cssEngine.rewriteCssText("body { background: #fff; color: #222; padding: 16px; }", color);
  assert.equal(res.rewrittenCount, 2);
  assert.match(res.css, /^body \{/);
  assert.match(res.css, /background: #141519;/);
  const expectedFg = color.mapForeground(color.parseColor("#222"), color.DARK_BG_RGB).css;
  assert.ok(res.css.includes(`color: ${expectedFg};`), `expected ${expectedFg} in ${res.css}`);
  assert.doesNotMatch(res.css, /padding/);
});

test("already-dark CSS sections left completely untouched", () => {
  const input = `
    .navbar { background: #111827; color: #f9fafb; border: 1px solid #374151; }
    .code { background: #1e1e1e; color: #d4d4d4; }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.equal(res.rewrittenCount, 0);
  assert.equal(res.css, "");
});

test("brand CTA preserved: .btn { background: #2563eb; color: #fff; }", () => {
  const res = cssEngine.rewriteCssText(".btn { background: #2563eb; color: #fff; }", color);
  const mapped = color.mapBackground(color.parseColor("#2563eb"));
  assert.equal(mapped.changed, true);
  assert.equal(res.rewrittenCount, 1);
  assert.ok(res.css.includes(`background: ${mapped.css};`), res.css);
  assert.doesNotMatch(res.css, /color:/);
});

test("light-dark() CSS Color 5 values are left untouched (native dark support)", () => {
  const input = `.panel { background-color: light-dark(#ffffff, #18181b); color: light-dark(#111, #f4f4f5); }`;
  const res = cssEngine.rewriteCssText(input, color);
  assert.equal(res.rewrittenCount, 0);
  assert.equal(res.css, "");
});

// ---------------------------------------------------------------------------
// 4. CSS Custom Properties (Single-Role, Multi-Role, Aliases, Tailwind v4, RGB Triplets)
// ---------------------------------------------------------------------------
test("single-role CSS custom properties rewrite directly (both referenced and unreferenced heuristic)", () => {
  const input = `:root { --bg: #fff; --fg: #111; --border: #ddd; --spacing: 8px; }`;
  const res = cssEngine.rewriteCssText(input, color);
  assert.equal(res.rewrittenCount, 3);
  assert.ok(res.css.includes("--bg: #141519;"), res.css);
  const expectedFg = color.mapForeground(color.parseColor("#111")).css;
  const expectedBd = color.mapBorder(color.parseColor("#ddd")).css;
  assert.ok(res.css.includes(`--fg: ${expectedFg};`), res.css);
  assert.ok(res.css.includes(`--border: ${expectedBd};`), res.css);
  assert.doesNotMatch(res.css, /--spacing/);
});

test("multi-role CSS custom properties emit companion vars and never clobber --white", () => {
  const input = `
    :root { --white: #fff; }
    .card { background: var(--white); }
    .btn { background: #2563eb; color: var(--white); }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  const expectedBtnBg = color.mapBackground(color.parseColor("#2563eb")).css;
  // :root must emit --sl-bg--white, NOT overwrite --white
  assert.ok(res.css.includes("--sl-bg--white: #141519;"), res.css);
  assert.doesNotMatch(res.css, /(?:^|[\s{])--white:\s*#/);
  // .card must use companion with fallback chain to var(--white)
  assert.ok(res.css.includes(".card { background: var(--sl-bg--white, var(--white)); }"), res.css);
  // .btn must rewrite background to mapped brand CTA and leave color: var(--white) untouched
  assert.ok(res.css.includes(`.btn { background: ${expectedBtnBg}; }`), res.css);
  assert.doesNotMatch(res.css, /\.btn[^}]*color:/);
});

test("multi-role var used in both bg and fg where both change (e.g. mid-gray #666)", () => {
  const input = `
    :root { --muted: #666666; }
    .chip { background-color: var(--muted); }
    .caption { color: var(--muted); }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.ok(res.css.includes("--sl-bg--muted:"), res.css);
  assert.ok(res.css.includes("--sl-fg--muted:"), res.css);
  assert.doesNotMatch(res.css, /(?:^|[\s{])--muted:/);
  assert.ok(res.css.includes("background-color: var(--sl-bg--muted, var(--muted));"), res.css);
  assert.ok(res.css.includes("color: var(--sl-fg--muted, var(--muted));"), res.css);
});

test("transitive alias to multi-role variable propagates role and rewrites alias safely", () => {
  const input = `
    :root {
      --white: #ffffff;
      --surface-main: var(--white);
    }
    .page { background-color: var(--surface-main); }
    .cta { background: #2563eb; color: var(--white); }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.ok(res.css.includes("--sl-bg--white: #141519;"), res.css);
  assert.ok(res.css.includes("--surface-main: var(--sl-bg--white, var(--white));"), res.css);
  assert.doesNotMatch(res.css, /(?:^|[\s{])--white:/);
});

test("Tailwind v4 oklch() variables and direct rules", () => {
  const input = `
    :root {
      --color-white: oklch(1 0 0);
      --color-slate-900: oklch(0.2 0.02 260);
    }
    .bg-white { background-color: var(--color-white); }
    .text-slate-900 { color: var(--color-slate-900); }
    .direct-light { background-color: oklch(0.98 0.01 250); color: oklch(0.2 0.02 260); }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.ok(res.css.includes("--color-white: #141519;"), res.css);
  const expectedSlateFg = color.mapForeground(color.parseColor("oklch(0.2 0.02 260)")).css;
  assert.ok(res.css.includes(`--color-slate-900: ${expectedSlateFg};`), res.css);
  assert.match(res.css, /\.direct-light \{ background-color: #[0-9a-f]{6}; color: #[0-9a-f]{6}; \}/);
});

test("raw RGB channel triplet variables (space-separated and comma-separated)", () => {
  const input = `
    :root {
      --bg-rgb: 255 255 255;
      --fg-rgb: 34, 34, 34;
      --grid-cols: 1 2 3;
    }
    body { background: rgb(var(--bg-rgb) / 0.9); color: rgba(var(--fg-rgb), 0.95); }
    .grid { grid-template-columns: var(--grid-cols); }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.ok(res.css.includes("--bg-rgb: 20 21 25;"), res.css);
  const mappedFgRgb = color.mapForeground({ r: 34, g: 34, b: 34, a: 1 }).rgb;
  assert.ok(res.css.includes(`--fg-rgb: ${mappedFgRgb.join(", ")};`), res.css);
  assert.doesNotMatch(res.css, /--grid-cols/);
});

// ---------------------------------------------------------------------------
// 5. Shorthands, Gradients, Shadows, Borders, Outlines, !important, URLs
// ---------------------------------------------------------------------------
test("background shorthand preserves url(...) while transforming color and gradient", () => {
  const input = `
    .hero {
      background: linear-gradient(180deg, #ffffff 0%, #f3f4f6 100%), url("assets/noise.png") center/cover no-repeat #ffffff;
    }
    .photo-only {
      background: url("assets/photo.jpg") center/cover no-repeat;
    }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.equal(res.rewrittenCount, 1);
  assert.ok(res.css.includes('url("assets/noise.png") center/cover no-repeat #141519'), res.css);
  assert.doesNotMatch(res.css, /#ffffff/i);
  assert.doesNotMatch(res.css, /\.photo-only/);
});

test("background-image rewrites gradients only and never corrupts url(...)", () => {
  const input = `
    .img { background-image: url("https://cdn.example.com/linear-gradient.png"); }
    .grad { background-image: linear-gradient(to right, #fff, #e5e7eb); }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.equal(res.rewrittenCount, 1);
  assert.doesNotMatch(res.css, /\.img/);
  assert.match(res.css, /\.grad \{ background-image: linear-gradient\(to right, #141519, #[0-9a-f]{6}\); \}/);
});

test("box-shadow keeps dark shadows dark and maps bright #e5e7eb ring shadows to dark borders", () => {
  const input = `
    .ring { box-shadow: 0 0 0 1px #e5e7eb, 0 4px 12px rgba(0, 0, 0, 0.2); }
    .deep { box-shadow: 0 10px 25px rgba(0, 0, 0, 0.45); }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.equal(res.rewrittenCount, 1);
  const expectedRing = color.mapBorder(color.parseColor("#e5e7eb")).css;
  assert.ok(res.css.includes(`0 0 0 1px ${expectedRing}`), res.css);
  assert.ok(res.css.includes("rgba(0, 0, 0, 0.28)"), res.css);
  assert.doesNotMatch(res.css, /\.deep/);
});

test("border, border-color, outline, and !important preservation", () => {
  const input = `
    .box {
      border: 1px solid #e5e7eb !important;
      border-top-color: #ffffff;
      outline: 2px solid #111827 !important;
      color: #111111 !important;
    }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.equal(res.rewrittenCount, 4);
  assert.match(res.css, /border: 1px solid #[0-9a-f]{6} !important;/);
  assert.match(res.css, /border-top-color: #[0-9a-f]{6};/);
  assert.match(res.css, /outline: 2px solid #[0-9a-f]{6} !important;/);
  assert.match(res.css, /color: #[0-9a-f]{6} !important;/);
});

test("SVG fill and stroke in stylesheets are left untouched so media.js handles SVGs contextually", () => {
  const input = `
    .icon-white { fill: #ffffff; stroke: #111111; }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.equal(res.rewrittenCount, 0);
  assert.equal(res.css, "");
});

test("relative url(...) resolution when baseUrl is passed for CORS sheets", () => {
  const input = `
    .banner { background: url("../img/hero.png") no-repeat #ffffff; }
    .grad-and-img { background-image: linear-gradient(#fff, #eee), url(icons/dot.svg), url(data:image/svg+xml;base64,AAA); }
  `;
  const res = cssEngine.rewriteCssText(input, color, {
    baseUrl: "https://cdn.example.com/assets/css/theme.css",
  });
  assert.ok(res.css.includes('url("https://cdn.example.com/assets/img/hero.png")'), res.css);
  assert.ok(res.css.includes('url("https://cdn.example.com/assets/css/icons/dot.svg")'), res.css);
  assert.ok(res.css.includes("url(data:image/svg+xml;base64,AAA)"), res.css);
});

// ---------------------------------------------------------------------------
// 6. At-Rules, Comments, Strings & CSS Nesting
// ---------------------------------------------------------------------------
test("@media, @supports, @layer preservation + @media print, @keyframes, @font-face skipping", () => {
  const input = `
    @charset "UTF-8";
    @namespace svg "http://www.w3.org/2000/svg";
    @import url("extra.css");
    @font-face { font-family: "Demo"; src: url("demo.woff2"); }
    @keyframes flash { from { background: #fff; } to { background: #eee; } }
    @-webkit-keyframes pulse { 0% { color: #000; } 100% { color: #333; } }
    @media print { body { background: #ffffff; color: #000000; } }
    @media (min-width: 768px) {
      .sidebar { background: #ffffff; }
    }
    @media (min-width: 1024px) {
      .already-dark { background: #111111; }
    }
    @supports (display: grid) {
      .grid-card { background-color: #f8fafc; }
    }
    @layer components {
      .panel { color: #1e293b; }
    }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.doesNotMatch(res.css, /@charset|@namespace|@import|@font-face|@keyframes|@-webkit-keyframes|@media print/);
  assert.doesNotMatch(res.css, /min-width: 1024px/); // empty media dropped
  assert.match(res.css, /@media \(min-width: 768px\) \{\s*\.sidebar \{ background: #141519; \}\s*\}/);
  assert.match(res.css, /@supports \(display: grid\) \{\s*\.grid-card \{ background-color: #[0-9a-f]{6}; \}\s*\}/);
  assert.match(res.css, /@layer components \{\s*\.panel \{ color: #[0-9a-f]{6}; \}\s*\}/);
});

test("comments, quoted strings with braces/semicolons, and CSS Nesting", () => {
  const input = `
    /* top comment { background: #fff; } */
    .card {
      content: "{ not a rule; } /* not a comment */";
      background: /* light */ #ffffff;
      &:hover {
        background: #f1f5f9;
      }
      @media (max-width: 600px) {
        color: #111111;
      }
    }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.equal(res.rewrittenCount, 3);
  assert.match(res.css, /\.card \{/);
  assert.match(res.css, /background: #141519;/);
  assert.match(res.css, /&:hover \{ background: #[0-9a-f]{6}; \}/);
  assert.match(res.css, /@media \(max-width: 600px\) \{\s*color: #[0-9a-f]{6};\s*\}/);
});

test("extractImportUrls resolves relative URLs and skips print-only imports", () => {
  const css = `
    @import "base.css";
    @import url('../shared/tokens.css') screen;
    @import url("print.css") print;
    body { background: #fff; }
  `;
  const urls = cssEngine.extractImportUrls(css, "https://example.org/app/styles/main.css");
  assert.deepEqual(urls, [
    "https://example.org/app/styles/base.css",
    "https://example.org/app/shared/tokens.css",
  ]);
});

// ---------------------------------------------------------------------------
// 7. rewriteStyleSheet, applyDynamicToRoot (Document & ShadowRoot), Inline, Computed & Clear
// ---------------------------------------------------------------------------
test("rewriteStyleSheet handles accessible sheets and SecurityError CORS sheets safely", () => {
  const accessibleSheet = {
    href: "https://example.com/css/app.css",
    cssRules: [{ cssText: ".card { background: url(bg.png) #ffffff; color: #111; }" }],
  };
  const ok = cssEngine.rewriteStyleSheet(accessibleSheet, color);
  assert.equal(ok.corsBlocked, false);
  assert.equal(ok.href, "https://example.com/css/app.css");
  assert.ok(ok.css.includes('url("https://example.com/css/bg.png") #141519'), ok.css);

  const corsSheet = {
    href: "https://cdn.other.com/theme.css",
    get cssRules() {
      throw new DOMException("Blocked", "SecurityError");
    },
  };
  const blocked = cssEngine.rewriteStyleSheet(corsSheet, color);
  assert.equal(blocked.corsBlocked, true);
  assert.equal(blocked.css, "");
  assert.equal(blocked.href, "https://cdn.other.com/theme.css");
});

test("applyDynamicToRoot handles Document, cross-sheet vars, CORS map, ShadowRoot, inline styles & clearRoot", () => {
  const inlineDiv = createMockElement("div", {
    style: { "background-color": "#ffffff", color: "#222222", "border-color": "#e5e7eb" },
  });
  const legacyTable = createMockElement("table", {
    attrs: { bgcolor: "#ffffff" },
  });
  const slOwned = createMockElement("div", {
    id: "superlevels-badge",
    style: { "background-color": "#ffffff" },
  });

  const sheet1 = {
    href: null,
    cssRules: [{ cssText: ":root { --shared-white: #ffffff; }" }],
  };
  const sheet2 = {
    href: "https://cdn.example.com/blocked.css",
    get cssRules() {
      throw new Error("SecurityError");
    },
  };
  const adoptedSheet = {
    href: null,
    cssRules: [
      { cssText: ".panel { background: var(--shared-white); }" },
      { cssText: ".cta { background: #2563eb; color: var(--shared-white); }" },
    ],
  };

  const doc = createMockDocument({
    styleSheets: [sheet1, sheet2],
    adoptedStyleSheets: [adoptedSheet],
    bodyChildren: [inlineDiv, legacyTable, slOwned],
  });

  // First pass without corsCssMap reports blocked href
  const first = cssEngine.applyDynamicToRoot(doc, color);
  assert.deepEqual(first.corsHrefs, ["https://cdn.example.com/blocked.css"]);
  assert.ok(first.ruleCount > 0);

  const baseStyle = doc.getElementById(cssEngine.BASE_STYLE_ID);
  const dynStyle = doc.getElementById(cssEngine.DYNAMIC_STYLE_ID);
  assert.ok(baseStyle && baseStyle.textContent.includes("html.sl-dark-active"));
  // Cross-sheet multi-role detection: --shared-white defined in sheet1, used in adoptedSheet
  assert.ok(dynStyle.textContent.includes("--sl-bg--shared-white: #141519;"), dynStyle.textContent);
  assert.ok(dynStyle.textContent.includes(".panel { background: var(--sl-bg--shared-white, var(--shared-white)) !important; }"));

  // Inline styles & legacy bgcolor applied non-destructively, superlevels-* skipped
  assert.equal(inlineDiv.getAttribute("data-sl-bg"), "1");
  assert.equal(inlineDiv.style.getPropertyValue("--sl-bg"), "#141519");
  assert.equal(inlineDiv.getAttribute("data-sl-fg"), "1");
  assert.equal(inlineDiv.getAttribute("data-sl-bd"), "1");
  assert.equal(legacyTable.getAttribute("data-sl-bg"), "1");
  assert.equal(slOwned.hasAttribute("data-sl-bg"), false);

  // Second pass with corsCssMap resolves CORS CSS
  const corsMap = new Map([["https://cdn.example.com/blocked.css", ".cors-box { background: #fafafa; }"]]);
  const second = cssEngine.applyDynamicToRoot(doc, color, { corsCssMap: corsMap });
  assert.deepEqual(second.corsHrefs, []);
  assert.ok(dynStyle.textContent.includes(".cors-box { background: #"), dynStyle.textContent);

  // ShadowRoot support
  const shadowCard = createMockElement("div", { style: { "background-color": "#f5f5f5" } });
  const sr = createMockShadowRoot(doc, {
    adoptedStyleSheets: [{ href: null, cssRules: [{ cssText: ".inner { background: #fff; }" }] }],
    children: [shadowCard],
  });
  const srRes = cssEngine.applyDynamicToRoot(sr, color);
  assert.equal(srRes.ruleCount, 1);
  assert.ok(sr.querySelector("#" + cssEngine.BASE_STYLE_ID).textContent.includes(":host { color-scheme: dark !important; }"));
  assert.equal(shadowCard.getAttribute("data-sl-bg"), "1");

  // clearRoot strips styles & attributes cleanly
  cssEngine.clearRoot(doc);
  assert.equal(doc.getElementById(cssEngine.BASE_STYLE_ID), null);
  assert.equal(doc.getElementById(cssEngine.DYNAMIC_STYLE_ID), null);
  assert.equal(inlineDiv.hasAttribute("data-sl-bg"), false);
  assert.equal(inlineDiv.style.getPropertyValue("--sl-bg"), "");
  assert.equal(legacyTable.hasAttribute("data-sl-bg"), false);

  cssEngine.clearRoot(sr);
  assert.equal(sr.querySelector("#" + cssEngine.BASE_STYLE_ID), null);
  assert.equal(shadowCard.hasAttribute("data-sl-bg"), false);
});

test("applyComputedFallback catches bright stragglers, dark-on-dark text, and scopes to options.roots", () => {
  const brightCard = createMockElement("div", {
    computed: {
      backgroundColor: "rgb(250, 250, 250)",
      borderTopWidth: "1px",
      borderTopStyle: "solid",
      borderTopColor: "rgb(230, 230, 230)",
      color: "rgb(20, 20, 20)",
    },
    text: "Hello dark mode",
  });
  const darkOnDarkP = createMockElement("p", {
    computed: {
      backgroundColor: "rgba(0, 0, 0, 0)",
      color: "rgb(25, 25, 25)",
    },
    text: "Unreadable dark text on dark canvas",
  });
  const outsideIsland = createMockElement("div", {
    computed: { backgroundColor: "rgb(255, 255, 255)" },
  });

  const doc = createMockDocument({ bodyChildren: [brightCard, darkOnDarkP, outsideIsland] });

  // Scoped to roots: only processes brightCard and darkOnDarkP, leaving outsideIsland untouched
  const res = cssEngine.applyComputedFallback(doc, color, { roots: [brightCard, darkOnDarkP] });
  assert.equal(res.visited, 2);
  assert.equal(res.adjusted, 2);

  assert.equal(brightCard.getAttribute("data-sl-bg"), "1");
  assert.equal(brightCard.getAttribute("data-sl-bd"), "1");
  // After brightCard gets --sl-bg (dark), its dark text rgb(20,20,20) is also caught by the dark-on-dark guard!
  assert.equal(brightCard.getAttribute("data-sl-fg"), "1");

  assert.equal(darkOnDarkP.getAttribute("data-sl-fg"), "1");
  assert.equal(outsideIsland.hasAttribute("data-sl-bg"), false);
});

test("multi-role RGB triplet var and var() fallback color rewriting", () => {
  const input = `
    :root { --white-rgb: 255 255 255; }
    .sheet { background: rgb(var(--white-rgb) / 0.9); }
    .label { color: rgb(var(--white-rgb)); }
    .fallback { background-color: var(--missing-bg, #ffffff); }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.ok(res.css.includes("--sl-bg--white-rgb: 20 21 25;"), res.css);
  assert.doesNotMatch(res.css, /(?:^|[\s{])--white-rgb:/);
  assert.ok(
    res.css.includes(".sheet { background: rgb(var(--sl-bg--white-rgb, var(--white-rgb)) / 0.9); }"),
    res.css
  );
  assert.doesNotMatch(res.css, /\.label/);
  assert.ok(res.css.includes(".fallback { background-color: var(--missing-bg, #141519); }"), res.css);
});

test("@container and @scope blocks preserved when inner rules change; applyComputedFallback handles gradients & maxNodes", () => {
  const input = `
    @container card (min-width: 400px) {
      .tile { background-color: #ffffff; }
    }
    @scope (.article) to (.embed) {
      p { color: #111111; }
    }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.match(res.css, /@container card \(min-width: 400px\) \{\s*\.tile \{ background-color: #141519; \}\s*\}/);
  assert.match(res.css, /@scope \(\.article\) to \(\.embed\) \{\s*p \{ color: #[0-9a-f]{6}; \}\s*\}/);

  const gradEl = createMockElement("div", {
    computed: { backgroundImage: "linear-gradient(to bottom, rgb(255, 255, 255), rgb(240, 240, 240))" },
  });
  const extraEl = createMockElement("div", {
    computed: { backgroundColor: "rgb(255, 255, 255)" },
  });
  const doc = createMockDocument({ bodyChildren: [gradEl, extraEl] });
  // maxNodes=1 visits only the first root passed
  const fb = cssEngine.applyComputedFallback(doc, color, { roots: [gradEl, extraEl], maxNodes: 1 });
  assert.equal(fb.visited, 1);
  assert.equal(gradEl.getAttribute("data-sl-bgi"), "1");
  assert.equal(extraEl.hasAttribute("data-sl-bg"), false);
});

test("adoptedStyleSheets rules emit !important so <style> overrides constructable cascade order", () => {
  const styles = new Map();
  const makeStyle = () => ({ id: "", textContent: "", setAttribute() {}, remove() {} });
  const head = {
    appendChild(el) {
      if (el.id) styles.set(el.id, el);
    },
  };
  const doc = {
    nodeType: 9,
    head,
    documentElement: head,
    styleSheets: [],
    adoptedStyleSheets: [
      {
        href: null,
        cssRules: [{ cssText: "html, body { background-color: #ffffff; color: #111111; }" }],
      },
    ],
    getElementById: (id) => styles.get(id) || null,
    createElement: () => makeStyle(),
    querySelectorAll: () => [],
  };

  cssEngine.applyDynamicToRoot(doc, color);
  const dyn = styles.get(cssEngine.DYNAMIC_STYLE_ID);
  assert.ok(dyn && dyn.textContent.includes("background-color: #141519 !important;"), dyn?.textContent);
  assert.ok(dyn && dyn.textContent.includes("color: #d2d5da !important;"), dyn?.textContent);
});

test("rewriteCssText rewrites color-scheme: light, color: initial, mask-image icons, and unreferenced glyph/fill tokens", () => {
  const input = `
    :root {
      --sk-glyph-gray: #1d1d1f;
      --sk-fill: #ffffff;
      --sk-fill-gray: #1d1d1f;
    }
    .light-zone { color-scheme: only light; color: initial; }
    .icon-mask { background-color: #1d1d1f; mask-image: url("icon.svg"); }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.ok(res.css.includes("--sk-glyph-gray: #cccfd4;"), res.css);
  assert.ok(res.css.includes("--sk-fill: #141519;"), res.css);
  assert.ok(!res.css.includes("--sk-fill-gray:"), "dark --sk-fill-gray should stay untouched");
  assert.ok(res.css.includes("color-scheme: dark;"), res.css);
  assert.ok(res.css.includes("color: #e3e6ec;"), res.css);
  assert.ok(res.css.includes(".icon-mask { background-color: #cccfd4; }"), res.css);
});

test("applyComputedFallback enforces perceptual contrast for chromatic/muted text, -webkit-text-fill-color, mask icons, light-on-light, dark gradients, and clearFallbackOverrides", () => {
  const blueLink = createMockElement("a", {
    computed: { backgroundColor: "rgb(31, 33, 39)", color: "rgb(0, 102, 204)" },
    text: "Apple link",
  });
  const webkitFillEl = createMockElement("div", {
    computed: {
      backgroundColor: "rgb(20, 21, 25)",
      color: "rgb(255, 255, 255)",
      webkitTextFillColor: "rgb(17, 17, 17)",
      backgroundClip: "border-box",
    },
    text: "WebKit fill",
  });
  const clipGradEl = createMockElement("span", {
    computed: {
      backgroundColor: "rgba(0, 0, 0, 0)",
      color: "rgb(255, 255, 255)",
      webkitTextFillColor: "rgba(0, 0, 0, 0)",
      backgroundClip: "text",
    },
    text: "Gradient text",
  });
  const maskIconEl = createMockElement("span", {
    computed: {
      backgroundColor: "rgb(29, 29, 31)",
      maskImage: 'url("icon.svg")',
    },
  });
  const lightOnLightEl = createMockElement("span", {
    computed: {
      backgroundColor: "rgb(245, 245, 245)",
      color: "rgb(235, 235, 235)",
    },
    text: "White on white",
  });
  // Mark lightOnLightEl bg already locked (e.g. preserved light badge) so only fg guard runs
  lightOnLightEl.setAttribute("data-sl-bg", "1");
  lightOnLightEl.style.setProperty("--sl-bg", "#f5f5f5");

  const darkGradText = createMockElement("div", {
    computed: {
      backgroundColor: "rgba(0, 0, 0, 0)",
      backgroundImage: "linear-gradient(180deg, rgb(16, 18, 24), rgb(28, 31, 41))",
      color: "rgb(22, 22, 22)",
    },
    text: "Dark on dark gradient",
  });

  const inlineEl = createMockElement("div", {
    style: { "background-color": "#ffffff", color: "#111111" },
  });

  const doc = createMockDocument({
    bodyChildren: [blueLink, webkitFillEl, clipGradEl, maskIconEl, lightOnLightEl, darkGradText, inlineEl],
  });

  cssEngine.applyInlineStylesInRoot(doc, color);
  assert.equal(inlineEl.getAttribute("data-sl-bg"), "1");

  cssEngine.applyComputedFallback(doc, color, {
    roots: [blueLink, webkitFillEl, clipGradEl, maskIconEl, lightOnLightEl, darkGradText],
  });

  assert.equal(blueLink.getAttribute("data-sl-fg"), "1");
  assert.equal(webkitFillEl.getAttribute("data-sl-fg"), "1");
  assert.equal(webkitFillEl.getAttribute("data-sl-fg-fill"), "1");
  assert.equal(clipGradEl.hasAttribute("data-sl-fg"), false);
  assert.equal(clipGradEl.hasAttribute("data-sl-fg-fill"), false);
  assert.equal(maskIconEl.getAttribute("data-sl-bg"), "1");
  assert.ok(
    color.rgbToOklch(...Object.values(color.parseColor(maskIconEl.style.getPropertyValue("--sl-bg"))).slice(0, 3))[0] > 0.7,
    "mask icon should be lifted to light ink"
  );
  assert.equal(lightOnLightEl.getAttribute("data-sl-fg"), "1");
  assert.equal(lightOnLightEl.style.getPropertyValue("--sl-fg"), "#141519");
  assert.equal(darkGradText.getAttribute("data-sl-fg"), "1");

  // clearFallbackOverrides strips fallback attrs without removing inline-style overrides
  cssEngine.clearFallbackOverrides(doc);
  assert.equal(blueLink.hasAttribute("data-sl-fg"), false);
  assert.equal(webkitFillEl.hasAttribute("data-sl-fg-fill"), false);
  assert.equal(inlineEl.getAttribute("data-sl-bg"), "1");
});

test("applyDynamicToRoot repositions styles to end of root and handles inline CSS custom properties", () => {
  const inlineVarEl = createMockElement("div", {
    style: { "--card-bg": "#ffffff", "--card-text": "#111111" },
  });
  // Make mock style iterable like CSSStyleDeclaration
  const origStyle = inlineVarEl.style;
  origStyle[0] = "--card-bg";
  origStyle[1] = "--card-text";
  origStyle.length = 2;

  const doc = createMockDocument({
    styleSheets: [{ href: null, cssRules: [{ cssText: ".c { background: var(--card-bg); color: var(--card-text); }" }] }],
    bodyChildren: [inlineVarEl],
  });

  cssEngine.applyDynamicToRoot(doc, color);
  assert.equal(inlineVarEl.style.getPropertyValue("--card-bg"), "#141519");
  assert.equal(inlineVarEl.style.getPropertyValue("--card-text"), "#d2d5da");

  // clearRoot restores original inline custom property values
  cssEngine.clearRoot(doc);
  assert.equal(inlineVarEl.style.getPropertyValue("--card-bg"), "#ffffff");
  assert.equal(inlineVarEl.style.getPropertyValue("--card-text"), "#111111");
});

test("rewriteCssText handles color-mix() with var(), gradient/triplet var() fallbacks, and light masked containers", () => {
  const input = `
    .mix { background-color: color-mix(in srgb, white 80%, var(--accent)); color: color-mix(in srgb, #000 80%, var(--ink)); }
    .fb-grad { background: var(--hero-bg, linear-gradient(#ffffff, #f0f0f0)); }
    .fb-rgb { background: rgba(var(--card-rgb, 255, 255, 255), 0.9); }
    .hero-mask { mask-image: url("fade.svg"); background-color: #ffffff; }
    .dark-icon-mask { mask-image: url("icon.svg"); background-color: #1d1d1f; }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.ok(res.css.includes("color-mix(in srgb, #141519 80%, var(--accent))"), res.css);
  assert.ok(res.css.includes("color-mix(in srgb, #e3e6ec 80%, var(--ink))"), res.css);
  assert.ok(res.css.includes("linear-gradient(#141519, #21232a)"), res.css);
  assert.ok(res.css.includes("rgba(var(--card-rgb, 20, 21, 25), 0.9)"), res.css);
  assert.ok(res.css.includes(".hero-mask { background-color: #141519; }"), res.css);
  assert.ok(res.css.includes(".dark-icon-mask { background-color: #cccfd4; }"), res.css);
});

test("applyComputedFallback avoids #141519-on-#141519 trap on unvisited white ancestors and checks all 4 border sides", () => {
  const modalTitle = createMockElement("div", {
    computed: { backgroundColor: "rgba(0, 0, 0, 0)", color: "rgb(238, 238, 238)" },
    text: "Modal Title",
  });
  const modal = createMockElement("dialog", {
    attrs: { open: "", role: "dialog" },
    computed: { backgroundColor: "rgba(0, 0, 0, 0)" },
    children: [modalTitle],
  });
  const whiteWrapper = createMockElement("div", {
    computed: { backgroundColor: "rgb(255, 255, 255)" },
    children: [modal],
  });
  const bottomDivider = createMockElement("li", {
    computed: {
      backgroundColor: "rgba(0, 0, 0, 0)",
      borderBottomWidth: "1px",
      borderBottomStyle: "solid",
      borderBottomColor: "rgb(210, 210, 215)",
    },
  });
  const doc = createMockDocument({ bodyChildren: [whiteWrapper, bottomDivider] });
  cssEngine.applyComputedFallback(doc, color, { maxNodes: 500 });

  // modalTitle must NOT get #141519 dark ink because whiteWrapper gets darkened to #141519!
  assert.equal(whiteWrapper.getAttribute("data-sl-bg"), "1");
  assert.equal(modalTitle.hasAttribute("data-sl-fg"), false);
  // Bottom-only bright divider is darkened via per-side attribute
  assert.equal(bottomDivider.getAttribute("data-sl-bd-b"), "1");
  assert.equal(bottomDivider.hasAttribute("data-sl-bd"), false);
});

test("serializeStyleSheet recovers CSSOM pending-substitution loss and preserves <link media>", () => {
  const styleOwner = createMockElement("style", {
    textContent: ".pinned::after { background: linear-gradient(rgba(255,255,255,0), var(--bg, #fff)); background-repeat: no-repeat; }",
  });
  const corruptStyleSheet = {
    href: null,
    ownerNode: styleOwner,
    media: { mediaText: "(min-width: 1120px)" },
    cssRules: [{ cssText: ".pinned::after { background-image: ; background-color: ; background-repeat: no-repeat; }" }],
  };
  const rw = cssEngine.rewriteStyleSheet(corruptStyleSheet, color);
  assert.ok(rw.css.includes("@media (min-width: 1120px)"), rw.css);
  assert.ok(rw.css.includes("linear-gradient(rgba(20, 21, 25, 0), var(--bg, #141519))"), rw.css);

  const corruptLinkSheet = {
    href: "https://cdn.example.com/vector.css",
    ownerNode: createMockElement("link"),
    media: { mediaText: "screen" },
    cssRules: [{ cssText: ".pinned::after { background-image: ; background-color: ; background-repeat: no-repeat; }" }],
  };
  const doc = createMockDocument({ styleSheets: [corruptLinkSheet] });
  const pass1 = cssEngine.applyDynamicToRoot(doc, color);
  assert.deepEqual(pass1.corsHrefs, ["https://cdn.example.com/vector.css"]);
});

test("rewriteCssText preserves cascade order for dark/transparent variants, custom prop overrides, HSL triplets & color-mix vars", () => {
  const input = `
    :root {
      --bg: #ffffff;
      --surface-hsl: 0 0% 100%;
      --row-hover: color-mix(in srgb, var(--brand) 12%, white);
    }
    [data-theme="dark"] { --bg: #111111; }
    .btn { background-color: #ffffff; color: #222222; }
    .btn.primary { background-color: #004d4e; color: #ffffff; }
    .btn-ghost { background-color: transparent; }
    .card { background: hsl(var(--surface-hsl)); }
    tr:hover { background-color: var(--row-hover); }
  `;
  const res = cssEngine.rewriteCssText(input, color);
  assert.ok(res.css.includes("--bg: #141519;"), res.css);
  assert.ok(res.css.includes('[data-theme="dark"] { --bg: #111111; }'), res.css);
  assert.ok(res.css.includes(".btn.primary { background-color: #004d4e; color: #ffffff; }"), res.css);
  assert.ok(res.css.includes(".btn-ghost { background-color: transparent; }"), res.css);
  assert.ok(!res.css.includes("--surface-hsl: 0 0% 100%"), res.css);
  assert.match(res.css, /--surface-hsl:\s*\d+(?:\.\d+)?\s+\d+(?:\.\d+)?%\s+\d+(?:\.\d+)?%;/);
  assert.ok(res.css.includes("--row-hover: color-mix(in srgb, var(--brand) 12%, #141519);"), res.css);
});

test("applyComputedFallback escalates unconditionally when author !important defeats data-sl-bg and suspendInlineOverrides restores cleanly", () => {
  const stickyTh = createMockElement("th", {
    // Simulate author !important rule keeping computed bg pure white even after data-sl-bg is set
    computed: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(220, 224, 230)" },
    text: "Name",
  });
  const doc = createMockDocument({ bodyChildren: [stickyTh] });
  // hasCascadeLayers is false (no @layer), yet escalation MUST still run!
  cssEngine.applyComputedFallback(doc, color, { maxNodes: 200, hasCascadeLayers: false });
  assert.equal(stickyTh.getAttribute("data-sl-esc"), "1");
  assert.equal(stickyTh.style.getPropertyValue("background-color"), "#141519");

  // suspendInlineOverrides temporarily restores original inline state for clean theme detection
  const restore = cssEngine.suspendInlineOverrides(doc);
  assert.equal(stickyTh.style.getPropertyValue("background-color"), "");
  restore();
  assert.equal(stickyTh.style.getPropertyValue("background-color"), "#141519");

  cssEngine.clearRoot(doc);
  assert.equal(stickyTh.hasAttribute("data-sl-esc"), false);
  assert.equal(stickyTh.style.getPropertyValue("background-color"), "");
});

test("rewriteCssText and inline styles neutralize darkening blend modes while preserving screen/lighten", () => {
  const css = `
    .mix-blend-darken { mix-blend-mode: darken; }
    .product-img { mix-blend-mode: multiply; }
    .burn { mix-blend-mode: color-burn; }
    .glow { mix-blend-mode: screen; }
    .layered-bg { background-blend-mode: multiply, screen; }
  `;
  const res = cssEngine.rewriteCssText(css, color);
  assert.match(res.css, /\.mix-blend-darken \{ mix-blend-mode: normal; \}/);
  assert.match(res.css, /\.product-img \{ mix-blend-mode: normal; \}/);
  assert.match(res.css, /\.burn \{ mix-blend-mode: normal; \}/);
  assert.doesNotMatch(res.css, /\.glow/);
  assert.match(res.css, /\.layered-bg \{ background-blend-mode: normal, screen; \}/);

  const img = createMockElement("img", { style: { "mix-blend-mode": "darken" } });
  const card = createMockElement("div", { style: { "background-blend-mode": "multiply" } });
  const screenEl = createMockElement("img", { style: { "mix-blend-mode": "screen" } });
  const doc = createMockDocument({ bodyChildren: [img, card, screenEl] });
  // Ensure head supports insertBefore to test prepending BASE_DEFAULTS_STYLE_ID before author styles
  const authorStyle = createMockElement("style", { id: "author-sheet" });
  doc.head.appendChild(authorStyle);
  doc.head.insertBefore = (child, ref) => {
    child.parentNode = doc.head;
    child.parentElement = doc.head;
    const idx = ref ? doc.head.children.indexOf(ref) : -1;
    if (idx === -1) {
      doc.head.children.push(child);
      doc.head.childNodes.push(child);
    } else {
      doc.head.children.splice(idx, 0, child);
      doc.head.childNodes.splice(idx, 0, child);
    }
    doc.head.firstChild = doc.head.children[0] || null;
    return child;
  };
  doc.head.firstChild = authorStyle;

  cssEngine.applyDynamicToRoot(doc, color);
  assert.equal(doc.head.children[0].id, cssEngine.BASE_DEFAULTS_STYLE_ID);
  assert.equal(img.getAttribute("data-sl-unblend"), "1");
  assert.equal(card.getAttribute("data-sl-unblend-bg"), "1");
  assert.equal(screenEl.hasAttribute("data-sl-unblend"), false);

  cssEngine.clearRoot(doc);
  assert.equal(doc.getElementById(cssEngine.BASE_DEFAULTS_STYLE_ID), null);
  assert.equal(img.hasAttribute("data-sl-unblend"), false);
  assert.equal(card.hasAttribute("data-sl-unblend-bg"), false);
});
