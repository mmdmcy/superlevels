import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const detect = require("../darkmode/detect.js");

const {
  parseColorSchemeValue,
  resolveUaCanvasColor,
  scorePageSignals,
  extractPrefersDarkFromCssText,
  extractNativeDarkRules,
  findLightIslands,
  detectPageTheme,
  detectShadowRootTheme,
} = detect;

// --- Minimal DOM fakes for Node-only testing of DOM-facing APIs ---

function makeRect(width, height, x = 0, y = 0) {
  return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height };
}

function makeStyle(overrides = {}) {
  return {
    display: "block",
    visibility: "visible",
    opacity: "1",
    backgroundColor: "rgba(0, 0, 0, 0)",
    backgroundImage: "none",
    color: "rgb(20, 20, 20)",
    colorScheme: "normal",
    filter: "none",
    ...overrides,
  };
}

function makeEl(tag, opts = {}) {
  const attrs = new Map(Object.entries(opts.attrs || {}));
  const classes = new Set((opts.classes || []).map((c) => c));
  const el = {
    tagName: tag.toUpperCase(),
    id: opts.id || "",
    className: Array.from(classes).join(" "),
    classList: {
      contains: (c) => classes.has(c),
    },
    children: [],
    childNodes: [],
    parentElement: null,
    shadowRoot: opts.shadowRoot || null,
    textContent: opts.text || "",
    disabled: Boolean(opts.disabled),
    _style: makeStyle(opts.style),
    _rect: opts.rect || makeRect(1024, 400),
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    hasAttribute: (name) => attrs.has(name),
    getBoundingClientRect: () => el._rect,
    closest: (sel) => {
      if (sel.includes("button") && (el.tagName === "BUTTON" || attrs.get("role") === "button")) {
        return el;
      }
      return el.parentElement ? el.parentElement.closest(sel) : null;
    },
    contains: (target) => {
      let cur = target;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    querySelectorAll: (sel) => {
      const results = [];
      const selectors = sel.split(",").map((s) => s.trim().toLowerCase());
      const visit = (node) => {
        for (const ch of node.children) {
          const matches = selectors.some((s) => {
            if (s === "*") return true;
            if (s.startsWith("#")) return ch.id === s.slice(1);
            if (s.startsWith("[role=")) {
              const role = s.slice(6, -1).replace(/['"]/g, "");
              return ch.getAttribute("role") === role;
            }
            return ch.tagName.toLowerCase() === s;
          });
          if (matches) results.push(ch);
          visit(ch);
        }
      };
      visit(el);
      return results;
    },
    querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
  };
  if (opts.text) {
    el.childNodes.push({ nodeType: 3, nodeValue: opts.text });
  }
  for (const ch of opts.children || []) {
    ch.parentElement = el;
    el.children.push(ch);
    el.childNodes.push(ch);
  }
  return el;
}

function makeDoc({
  html,
  body,
  metas = [],
  styleSheets = [],
  builtinIds = {},
  hitMap = () => [body, html],
  osPrefersDark = false,
  innerWidth = 1024,
  innerHeight = 768,
}) {
  const win = {
    innerWidth,
    innerHeight,
    getComputedStyle: (el) => (el && el._style) || makeStyle(),
    matchMedia: (q) => ({
      matches: /prefers-color-scheme\s*:\s*dark/i.test(q) ? osPrefersDark : false,
    }),
  };
  const doc = {
    defaultView: win,
    documentElement: html,
    body,
    styleSheets,
    getElementById: (id) => builtinIds[id] || null,
    elementsFromPoint: (x, y) => hitMap(x, y),
    querySelectorAll: (sel) => {
      if (sel === 'meta[name="theme-color"]') {
        return metas.filter((m) => m.name === "theme-color");
      }
      return body.querySelectorAll(sel);
    },
    querySelector: (sel) => {
      if (sel === 'meta[name="color-scheme"]') {
        return metas.find((m) => m.name === "color-scheme") || null;
      }
      if (sel.includes("sl-xdim")) {
        return Object.values(builtinIds)[0] || null;
      }
      return body.querySelector(sel);
    },
  };
  return doc;
}

function makeMeta(name, content, media = null) {
  return {
    name,
    getAttribute: (attr) => {
      if (attr === "name") return name;
      if (attr === "content") return content;
      if (attr === "media") return media;
      return null;
    },
  };
}

// --- 1. parseColorSchemeValue ---

test("parseColorSchemeValue handles all CSS color-scheme combinations", () => {
  assert.deepEqual(parseColorSchemeValue("dark"), {
    hasDark: true,
    hasLight: false,
    onlyDark: false,
    onlyLight: false,
    isDarkOnly: true,
    isNormal: false,
  });

  assert.deepEqual(parseColorSchemeValue("only dark"), {
    hasDark: true,
    hasLight: false,
    onlyDark: true,
    onlyLight: false,
    isDarkOnly: true,
    isNormal: false,
  });

  assert.deepEqual(parseColorSchemeValue("light dark"), {
    hasDark: true,
    hasLight: true,
    onlyDark: false,
    onlyLight: false,
    isDarkOnly: false,
    isNormal: false,
  });

  assert.deepEqual(parseColorSchemeValue("dark light"), {
    hasDark: true,
    hasLight: true,
    onlyDark: false,
    onlyLight: false,
    isDarkOnly: false,
    isNormal: false,
  });

  assert.deepEqual(parseColorSchemeValue("light"), {
    hasDark: false,
    hasLight: true,
    onlyDark: false,
    onlyLight: false,
    isDarkOnly: false,
    isNormal: false,
  });

  assert.deepEqual(parseColorSchemeValue("only light"), {
    hasDark: false,
    hasLight: true,
    onlyDark: false,
    onlyLight: true,
    isDarkOnly: false,
    isNormal: false,
  });

  assert.deepEqual(parseColorSchemeValue("normal"), {
    hasDark: false,
    hasLight: false,
    onlyDark: false,
    onlyLight: false,
    isDarkOnly: false,
    isNormal: true,
  });

  assert.deepEqual(parseColorSchemeValue(""), {
    hasDark: false,
    hasLight: false,
    onlyDark: false,
    onlyLight: false,
    isDarkOnly: false,
    isNormal: true,
  });

  assert.deepEqual(parseColorSchemeValue("  ONLY   DARK  "), {
    hasDark: true,
    hasLight: false,
    onlyDark: true,
    onlyLight: false,
    isDarkOnly: true,
    isNormal: false,
  });
});

// --- 2. resolveUaCanvasColor ---

test("resolveUaCanvasColor resolves dark vs light UA canvas under OS preference", () => {
  const darkOnly = parseColorSchemeValue("dark");
  const lightDark = parseColorSchemeValue("light dark");
  const lightOnly = parseColorSchemeValue("light");

  assert.deepEqual(resolveUaCanvasColor(darkOnly, false), {
    r: 18,
    g: 18,
    b: 18,
    a: 1,
  });
  assert.deepEqual(resolveUaCanvasColor(darkOnly, true), {
    r: 18,
    g: 18,
    b: 18,
    a: 1,
  });
  assert.deepEqual(resolveUaCanvasColor(lightDark, true), {
    r: 18,
    g: 18,
    b: 18,
    a: 1,
  });
  assert.deepEqual(resolveUaCanvasColor(lightDark, false), {
    r: 255,
    g: 255,
    b: 255,
    a: 1,
  });
  assert.deepEqual(resolveUaCanvasColor(lightOnly, true), {
    r: 255,
    g: 255,
    b: 255,
    a: 1,
  });
});

// --- 3. scorePageSignals ---

test("scorePageSignals classifies classic light page as light", () => {
  const res = scorePageSignals({
    hasPageInvertFilter: false,
    schemeDarkActive: false,
    metaThemeColorLum: 0.95,
    explicitDarkAttr: false,
    explicitLightAttr: false,
    viewportDarkShare: 0.0,
    viewportLightShare: 1.0,
    contentDarkShare: 0.0,
    contentLightShare: 1.0,
    rootCanvasLum: 1.0,
    lightTextShare: 0.0,
    darkTextShare: 0.95,
    textWeight: 400,
    hasDarkHeroOverLightContent: false,
  });
  assert.equal(res.verdict, "light");
  assert.ok(res.score <= -1.5);
});

test("scorePageSignals classifies already dark solid / OKLCH / gradient page as dark", () => {
  const res = scorePageSignals({
    hasPageInvertFilter: false,
    schemeDarkActive: false,
    metaThemeColorLum: 0.01,
    explicitDarkAttr: false,
    explicitLightAttr: false,
    viewportDarkShare: 0.9,
    viewportLightShare: 0.05,
    contentDarkShare: 0.95,
    contentLightShare: 0.0,
    rootCanvasLum: 0.01,
    lightTextShare: 0.9,
    darkTextShare: 0.02,
    textWeight: 350,
    hasDarkHeroOverLightContent: false,
  });
  assert.equal(res.verdict, "dark");
  assert.ok(res.score >= 1.5);
});

test("scorePageSignals classifies color-scheme: dark with transparent html/body as dark", () => {
  const scheme = parseColorSchemeValue("dark");
  const ua = resolveUaCanvasColor(scheme, false);
  const res = scorePageSignals({
    hasPageInvertFilter: false,
    schemeDarkActive: true,
    metaThemeColorLum: null,
    explicitDarkAttr: false,
    explicitLightAttr: false,
    viewportDarkShare: 1.0,
    viewportLightShare: 0.0,
    contentDarkShare: null,
    contentLightShare: null,
    rootCanvasLum: ua.r / 255 > 0.5 ? 1.0 : 0.006,
    lightTextShare: null,
    darkTextShare: null,
    textWeight: 0,
    hasDarkHeroOverLightContent: false,
  });
  assert.equal(res.verdict, "dark");
  assert.equal(res.reason, "color-scheme-dark");
});

test("scorePageSignals keeps color-scheme: dark light if dark text on bright body", () => {
  const res = scorePageSignals({
    hasPageInvertFilter: false,
    schemeDarkActive: true,
    metaThemeColorLum: null,
    explicitDarkAttr: false,
    explicitLightAttr: false,
    viewportDarkShare: 0.0,
    viewportLightShare: 1.0,
    contentDarkShare: 0.0,
    contentLightShare: 1.0,
    rootCanvasLum: 0.98,
    lightTextShare: 0.0,
    darkTextShare: 0.9,
    textWeight: 300,
    hasDarkHeroOverLightContent: false,
  });
  assert.equal(res.verdict, "light");
});

test("scorePageSignals classifies color-scheme: light dark with OS light and white bg as light", () => {
  const scheme = parseColorSchemeValue("light dark");
  const osPrefersDark = false;
  const schemeDarkActive =
    scheme.isDarkOnly || (scheme.hasDark && osPrefersDark);
  assert.equal(schemeDarkActive, false);

  const res = scorePageSignals({
    hasPageInvertFilter: false,
    schemeDarkActive,
    metaThemeColorLum: null,
    explicitDarkAttr: false,
    explicitLightAttr: false,
    viewportDarkShare: 0.0,
    viewportLightShare: 1.0,
    contentDarkShare: 0.0,
    contentLightShare: 1.0,
    rootCanvasLum: 1.0,
    lightTextShare: 0.0,
    darkTextShare: 0.92,
    textWeight: 300,
    hasDarkHeroOverLightContent: false,
  });
  assert.equal(res.verdict, "light");
});

test("scorePageSignals returns mixed for white article with 65% dark hero above the fold", () => {
  const res = scorePageSignals({
    hasPageInvertFilter: false,
    schemeDarkActive: false,
    metaThemeColorLum: 0.02,
    explicitDarkAttr: false,
    explicitLightAttr: false,
    viewportDarkShare: 0.65,
    viewportLightShare: 0.3,
    contentDarkShare: 0.02,
    contentLightShare: 0.95,
    rootCanvasLum: 0.98,
    lightTextShare: 0.05,
    darkTextShare: 0.92,
    textWeight: 500,
    hasDarkHeroOverLightContent: true,
  });
  assert.equal(res.verdict, "mixed");
  assert.equal(res.reason, "dark-hero-over-light-content");
});

test("scorePageSignals guards dark-hero-over-light-content even without flag", () => {
  const res = scorePageSignals({
    hasPageInvertFilter: false,
    schemeDarkActive: false,
    metaThemeColorLum: null,
    explicitDarkAttr: false,
    explicitLightAttr: false,
    viewportDarkShare: 0.7,
    viewportLightShare: 0.2,
    contentDarkShare: 0.05,
    contentLightShare: 0.85,
    rootCanvasLum: 0.95,
    lightTextShare: 0.05,
    darkTextShare: 0.85,
    textWeight: 400,
    hasDarkHeroOverLightContent: false,
  });
  assert.equal(res.verdict, "mixed");
});

test("scorePageSignals keeps dark page with bright cookie banner (25% light viewport) as dark", () => {
  const res = scorePageSignals({
    hasPageInvertFilter: false,
    schemeDarkActive: false,
    metaThemeColorLum: 0.01,
    explicitDarkAttr: true,
    explicitLightAttr: false,
    viewportDarkShare: 0.75,
    viewportLightShare: 0.25,
    contentDarkShare: 0.95,
    contentLightShare: 0.05,
    rootCanvasLum: 0.01,
    lightTextShare: 0.9,
    darkTextShare: 0.05,
    textWeight: 400,
    hasDarkHeroOverLightContent: false,
  });
  assert.equal(res.verdict, "dark");
});

test("scorePageSignals prevents dark meta theme-color alone from fooling a light page", () => {
  const res = scorePageSignals({
    hasPageInvertFilter: false,
    schemeDarkActive: false,
    metaThemeColorLum: 0.0,
    explicitDarkAttr: false,
    explicitLightAttr: false,
    viewportDarkShare: 0.0,
    viewportLightShare: 1.0,
    contentDarkShare: 0.0,
    contentLightShare: 1.0,
    rootCanvasLum: 1.0,
    lightTextShare: 0.0,
    darkTextShare: 0.9,
    textWeight: 250,
    hasDarkHeroOverLightContent: false,
  });
  assert.equal(res.verdict, "light");
});

test("scorePageSignals applies hysteresis on borderline scores", () => {
  // Borderline signals tuned so score lands strictly between +1.0 and +1.5.
  const borderline = {
    hasPageInvertFilter: false,
    schemeDarkActive: false,
    metaThemeColorLum: null,
    explicitDarkAttr: true, // +1.0
    explicitLightAttr: false,
    viewportDarkShare: 0.55, // band1 = +0.10
    viewportLightShare: 0.45,
    contentDarkShare: null,
    contentLightShare: null,
    rootCanvasLum: 0.305, // mid-neutral (band3 = 0)
    lightTextShare: null,
    darkTextShare: null,
    textWeight: 0,
    hasDarkHeroOverLightContent: false,
  };
  // Surface: 0.70 * 0.10 * 3.0 = +0.21 -> total = +1.21
  const fromFresh = scorePageSignals(borderline, null);
  const fromDark = scorePageSignals(borderline, "dark");

  assert.ok(fromFresh.score > 1.0 && fromFresh.score < 1.5, `score was ${fromFresh.score}`);
  assert.notEqual(fromFresh.verdict, "dark");
  assert.equal(fromDark.verdict, "dark");
});

test("scorePageSignals short-circuits when hasPageInvertFilter is true", () => {
  const res = scorePageSignals({
    hasPageInvertFilter: true,
    viewportDarkShare: 0,
    viewportLightShare: 1,
    contentDarkShare: 0,
    contentLightShare: 1,
    rootCanvasLum: 1,
    darkTextShare: 1,
    textWeight: 500,
  });
  assert.equal(res.verdict, "dark");
  assert.equal(res.score, 10);
  assert.equal(res.reason, "existing-invert-filter");
});

// --- 4. extractPrefersDarkFromCssText ---

test("extractPrefersDarkFromCssText extracts root/body theme rules cleanly", () => {
  const css = `
    body { background: #fff; color: #111; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #0f172a; }
      body { background: #0f172a; color: #f8fafc; }
    }
  `;
  const res = extractPrefersDarkFromCssText(css);
  assert.equal(res.hasNativeDark, true);
  assert.equal(res.ruleCount, 2);
  assert.match(res.cssText, /--bg:\s*#0f172a/);
  assert.match(res.cssText, /color:\s*#f8fafc/);
  assert.doesNotMatch(res.cssText, /prefers-color-scheme/i);
  assert.doesNotMatch(res.cssText, /#fff/);
});

test("extractPrefersDarkFromCssText preserves compound media queries", () => {
  const css = `
    @media screen and (min-width: 768px) and (prefers-color-scheme: dark) {
      body { background: #0f172a; color: #e2e8f0; }
    }
  `;
  const res = extractPrefersDarkFromCssText(css);
  assert.equal(res.hasNativeDark, true);
  assert.equal(res.ruleCount, 1);
  assert.match(res.cssText, /@media screen and \(min-width: 768px\)/);
  assert.doesNotMatch(res.cssText, /prefers-color-scheme/i);
});

test("extractPrefersDarkFromCssText ignores negated and light media queries", () => {
  const css = `
    @media not (prefers-color-scheme: dark) {
      :root { --bg: #fff; }
      body { background: #fff; color: #000; }
    }
    @media not all and (prefers-color-scheme: dark) {
      body { background: #fafafa; color: #111; }
    }
    @media (prefers-color-scheme: light) {
      body { background: #fff; color: #222; }
    }
  `;
  const res = extractPrefersDarkFromCssText(css);
  assert.equal(res.hasNativeDark, false);
  assert.equal(res.ruleCount, 0);
  assert.equal(res.cssText, "");
});

test("extractPrefersDarkFromCssText ignores trivial non-theme prefers-dark tweaks", () => {
  const css = `
    @media (prefers-color-scheme: dark) {
      img { opacity: 0.85; }
    }
  `;
  const res = extractPrefersDarkFromCssText(css);
  assert.equal(res.hasNativeDark, false);
  assert.equal(res.ruleCount, 1);
});

test("extractPrefersDarkFromCssText unwraps nested @supports/@layer around dark media", () => {
  const css = `
    @layer theme {
      @supports (display: grid) {
        @media (prefers-color-scheme: dark) {
          :root { --surface: #121212; }
          .card { background: #1e1e1e; color: #f1f1f1; }
        }
      }
    }
  `;
  const res = extractPrefersDarkFromCssText(css);
  assert.equal(res.hasNativeDark, true);
  assert.equal(res.ruleCount, 2);
  assert.match(res.cssText, /@layer theme/);
  assert.match(res.cssText, /@supports \(display: grid\)/);
  assert.doesNotMatch(res.cssText, /prefers-color-scheme/i);
});

test("extractNativeDarkRules skips internal SuperLevels styles and accepts extraCssTexts", () => {
  const doc = {
    styleSheets: [
      {
        ownerNode: { id: "superlevels-dynamic", hasAttribute: () => false },
        cssRules: [
          { cssText: "@media (prefers-color-scheme: dark) { body { background: #000; } }" },
        ],
      },
      {
        ownerNode: { id: "site-cors", hasAttribute: () => false },
        get cssRules() {
          throw new Error("SecurityError");
        },
      },
    ],
  };
  const res = extractNativeDarkRules(doc, [
    "@media (prefers-color-scheme: dark) { :root { --bg: #0b0e14; } body { background: var(--bg); color: #eee; } }",
  ]);
  assert.equal(res.hasNativeDark, true);
  assert.equal(res.ruleCount, 2);
  assert.match(res.cssText, /#0b0e14/);
  assert.doesNotMatch(res.cssText, /#000/);
});

// --- 5. findLightIslands ---

test("findLightIslands returns only top-level glaring light containers with dark text", () => {
  const nestedCard = makeEl("div", {
    style: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(10, 10, 10)" },
    rect: makeRect(200, 100),
    text: "Nested light card text",
  });
  const outerCard = makeEl("section", {
    style: { backgroundColor: "rgb(250, 250, 250)", color: "rgb(15, 15, 15)" },
    rect: makeRect(400, 200),
    text: "Bright promo card",
    children: [nestedCard],
  });
  const tinyBadge = makeEl("div", {
    style: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(0, 0, 0)" },
    rect: makeRect(80, 40),
    text: "Small",
  });
  const darkCard = makeEl("div", {
    style: { backgroundColor: "rgb(20, 24, 30)", color: "rgb(235, 235, 235)" },
    rect: makeRect(400, 200),
    text: "Dark card",
  });
  const internalEl = makeEl("div", {
    id: "superlevels-overlay",
    style: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(0, 0, 0)" },
    rect: makeRect(400, 200),
    text: "Internal",
  });
  const body = makeEl("body", {
    children: [outerCard, tinyBadge, darkCard, internalEl],
  });
  const html = makeEl("html", { children: [body] });
  const doc = makeDoc({ html, body });

  const islands = findLightIslands(doc);
  assert.equal(islands.length, 1);
  assert.equal(islands[0], outerCard);
});

// --- 6. detectPageTheme (Shadow DOM piercing + gradient + builtin dark + attr token guard) ---

test("detectPageTheme pierces open Shadow DOM and detects dark apps", () => {
  const shadowParagraph = makeEl("p", {
    style: {
      backgroundColor: "rgb(15, 18, 25)",
      color: "rgb(235, 238, 245)",
    },
    rect: makeRect(800, 400),
    text: "Inside a dark shadow tree with plenty of light prose text to measure.",
  });
  const host = makeEl("app-shell", {
    style: { backgroundColor: "rgba(0, 0, 0, 0)", color: "rgb(235, 238, 245)" },
    rect: makeRect(1024, 768),
    shadowRoot: {
      elementFromPoint: () => shadowParagraph,
    },
  });
  const main = makeEl("main", {
    style: { backgroundColor: "rgb(15, 18, 25)", color: "rgb(235, 238, 245)" },
    rect: makeRect(900, 600),
    children: [
      makeEl("p", {
        style: { color: "rgb(235, 238, 245)" },
        rect: makeRect(800, 100),
        text: "This application renders readable light foreground text across dark surfaces.",
      }),
    ],
  });
  const body = makeEl("body", {
    style: { backgroundColor: "rgba(0, 0, 0, 0)" },
    children: [host, main],
  });
  const html = makeEl("html", {
    style: { backgroundColor: "rgba(0, 0, 0, 0)" },
    children: [body],
  });
  const doc = makeDoc({
    html,
    body,
    styleSheets: [{}],
    hitMap: () => [host, body, html],
  });

  const res = detectPageTheme(doc, { osPrefersDark: false });
  assert.equal(res.verdict, "dark");
});

test("detectPageTheme does not treat class='dark-header' substring as explicitDarkAttr", () => {
  const p = makeEl("p", {
    style: { color: "rgb(20, 20, 20)" },
    rect: makeRect(700, 120),
    text: "Light article body content with dark readable typography on white.",
  });
  const main = makeEl("main", {
    style: { backgroundColor: "rgb(255, 255, 255)" },
    rect: makeRect(800, 600),
    children: [p],
  });
  const body = makeEl("body", {
    classes: ["dark-header"],
    style: { backgroundColor: "rgb(255, 255, 255)" },
    children: [main],
  });
  const html = makeEl("html", {
    style: { backgroundColor: "rgb(255, 255, 255)" },
    children: [body],
  });
  const doc = makeDoc({ html, body, styleSheets: [{}] });

  const res = detectPageTheme(doc, { osPrefersDark: false });
  assert.equal(res.verdict, "light");
  assert.equal(res.signals.explicitDarkAttr, false);
});

test("detectPageTheme short-circuits active SuperLevels built-in dark style", () => {
  const body = makeEl("body", { children: [] });
  const html = makeEl("html", { children: [body] });
  const doc = makeDoc({
    html,
    body,
    builtinIds: { "sl-jsonformat": { disabled: false } },
  });

  const res = detectPageTheme(doc);
  assert.equal(res.verdict, "dark");
  assert.equal(res.reason, "superlevels-builtin-dark");
});

// --- 7. detectShadowRootTheme ---

test("detectShadowRootTheme distinguishes dark, light, and mixed shadow roots", () => {
  const darkHost = makeEl("dark-panel", {
    style: { backgroundColor: "rgb(20, 22, 28)", color: "rgb(240, 240, 240)" },
  });
  const darkChild = makeEl("div", {
    style: { backgroundColor: "rgb(28, 30, 38)", color: "rgb(235, 235, 235)" },
    text: "Dark shadow panel with readable white text content.",
  });
  assert.equal(
    detectShadowRootTheme({
      host: darkHost,
      ownerDocument: makeDoc({ html: makeEl("html"), body: makeEl("body") }),
      children: [darkChild],
    }),
    "dark"
  );

  const lightHost = makeEl("light-panel", {
    style: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(20, 20, 20)" },
  });
  const lightChild = makeEl("div", {
    style: { backgroundColor: "rgb(248, 248, 248)", color: "rgb(30, 30, 30)" },
    text: "Light shadow panel with dark prose text content.",
  });
  assert.equal(
    detectShadowRootTheme({
      host: lightHost,
      ownerDocument: makeDoc({ html: makeEl("html"), body: makeEl("body") }),
      children: [lightChild],
    }),
    "light"
  );

  const mixedHost = makeEl("mixed-panel", {
    style: { backgroundColor: "rgba(0, 0, 0, 0)" },
  });
  assert.equal(
    detectShadowRootTheme({
      host: mixedHost,
      ownerDocument: makeDoc({ html: makeEl("html"), body: makeEl("body") }),
      children: [
        makeEl("div", { style: { backgroundColor: "rgb(15, 15, 20)" } }),
        makeEl("div", { style: { backgroundColor: "rgb(250, 250, 250)" } }),
      ],
    }),
    "mixed"
  );
});

test("detectPageTheme handles dark CSS gradient backgrounds and percentage rgb() syntax", () => {
  const p = makeEl("p", {
    style: { color: "rgb(92% 94% 98% / 100%)" },
    rect: makeRect(700, 120),
    text: "Readable light text rendered over a dark linear gradient surface.",
  });
  const main = makeEl("main", {
    style: {
      backgroundColor: "rgba(0, 0, 0, 0)",
      backgroundImage: "linear-gradient(180deg, #0f172a 0%, rgb(10% 12% 20% / 95%) 100%)",
    },
    rect: makeRect(900, 600),
    children: [p],
  });
  const body = makeEl("body", {
    style: {
      backgroundColor: "rgba(0, 0, 0, 0)",
      backgroundImage: "linear-gradient(180deg, #0f172a, #1e293b)",
    },
    children: [main],
  });
  const html = makeEl("html", {
    style: { backgroundColor: "rgba(0, 0, 0, 0)" },
    children: [body],
  });
  const doc = makeDoc({ html, body, styleSheets: [{}] });

  const res = detectPageTheme(doc, { osPrefersDark: false });
  assert.equal(res.verdict, "dark");
});

test("detectPageTheme requires .x-dim-active class for X-Dim builtin dark short-circuit", () => {
  const lightBody = makeEl("body", { style: { backgroundColor: "#ffffff" } });
  const lightHtml = makeEl("html", { children: [lightBody] });
  const inactiveDoc = makeDoc({
    html: lightHtml,
    body: lightBody,
    builtinIds: { "x-dim-base-ext": { disabled: false } },
  });
  const inactiveRes = detectPageTheme(inactiveDoc, { osPrefersDark: false });
  assert.equal(inactiveRes.verdict, "light");
  assert.notEqual(inactiveRes.reason, "superlevels-builtin-dark");

  const activeHtml = makeEl("html", {
    classes: ["x-dim-active"],
    children: [lightBody],
  });
  const activeDoc = makeDoc({
    html: activeHtml,
    body: lightBody,
    builtinIds: { "x-dim-base-ext": { disabled: false } },
  });
  const activeRes = detectPageTheme(activeDoc, { osPrefersDark: false });
  assert.equal(activeRes.verdict, "dark");
  assert.equal(activeRes.reason, "superlevels-builtin-dark");
});

test("detectPageTheme samples visible direct text in div containers", () => {
  const divText = makeEl("div", {
    rect: makeRect(400, 24, 20, 20),
    style: { color: "#000000", display: "block", visibility: "visible", opacity: "1" },
  });
  divText.childNodes = [{ nodeType: 3, nodeValue: "Unreadable dark body copy" }];
  const body = makeEl("body", {
    style: { backgroundColor: "#111111" },
    children: [divText],
  });
  const html = makeEl("html", { children: [body] });
  const doc = makeDoc({ html, body, styleSheets: [{}] });
  const res = detectPageTheme(doc, { osPrefersDark: false });
  assert.ok(res.signals.textWeight >= 20, `expected div textWeight >= 20, got ${res.signals.textWeight}`);
  assert.ok(res.signals.darkTextShare >= 0.9, `expected darkTextShare >= 0.9, got ${res.signals.darkTextShare}`);
});

test("detectPageTheme does not let 250 empty divs exhaust the text sampling budget", () => {
  const emptyDivs = Array.from({ length: 250 }, () =>
    makeEl("div", {
      rect: makeRect(400, 24, 20, 20),
      style: { color: "#000000", display: "block", visibility: "visible", opacity: "1" },
    })
  );
  const realText = makeEl("p", {
    rect: makeRect(400, 24, 20, 20),
    style: { color: "#000000", display: "block", visibility: "visible", opacity: "1" },
  });
  realText.childNodes = [{ nodeType: 3, nodeValue: "Unreadable dark paragraph after empty wrappers" }];
  const body = makeEl("body", {
    style: { backgroundColor: "#111111" },
    children: [...emptyDivs, realText],
  });
  const html = makeEl("html", { children: [body] });
  const doc = makeDoc({ html, body, styleSheets: [{}] });
  const res = detectPageTheme(doc, { osPrefersDark: false });
  assert.ok(res.signals.textWeight >= 20, `expected textWeight >= 20 after empty divs, got ${res.signals.textWeight}`);
  assert.ok(res.signals.darkTextShare >= 0.9, `expected darkTextShare >= 0.9, got ${res.signals.darkTextShare}`);
});

test("extractPrefersDarkFromCssText handles double parens, :where(:root), and not (prefers-color-scheme: light)", () => {
  const doubleParen =
    "@media ((prefers-color-scheme: dark) and (min-width: 768px)) { :where(:root) { --bg: #111; background: #111; color: #eee; } }";
  const r1 = extractPrefersDarkFromCssText(doubleParen);
  assert.equal(r1.hasNativeDark, true);
  assert.ok(r1.cssText.includes("@media (min-width: 768px)"), r1.cssText);
  assert.doesNotMatch(r1.cssText, /\(\s*and\b/);

  const notLight = "@media not (prefers-color-scheme: light) { :root { background: #111; color: #eee; } }";
  const r2 = extractPrefersDarkFromCssText(notLight);
  assert.equal(r2.hasNativeDark, true);
  assert.ok(r2.cssText.includes("background: #111"), r2.cssText);
});
