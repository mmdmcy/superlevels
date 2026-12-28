import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const colorModulePath = join(__dirname, "..", "darkmode", "color.js");

// Record globals before loading to verify zero stray globals
const globalsBefore = new Set(Object.keys(globalThis));
const color = require(colorModulePath);
const globalsAfter = new Set(Object.keys(globalThis));

function approx(actual, expected, tol = 1e-3, msg = "") {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${msg ? msg + ": " : ""}expected ${actual} to be within ${tol} of ${expected}`
  );
}

function hueDiffDeg(radA, radB) {
  const a = (((radA * 180) / Math.PI) % 360 + 360) % 360;
  const b = (((radB * 180) / Math.PI) % 360 + 360) % 360;
  const d = Math.abs(a - b);
  return Math.min(d, 360 - d);
}

// ---------------------------------------------------------------------------
// 1. Module Contract, Constants & Zero Canvas2D
// ---------------------------------------------------------------------------
test("module contract: exports, globalThis namespace, and zero stray globals", () => {
  const added = [...globalsAfter].filter((k) => !globalsBefore.has(k));
  assert.deepEqual(added, ["__SuperLevelsDark"]);
  assert.equal(globalThis.__SuperLevelsDark.color, color);

  const expectedKeys = [
    "DARK_BG_HEX",
    "DARK_BG_RGB",
    "DARK_FG_HEX",
    "DARK_FG_RGB",
    "NAMED_COLORS",
    "parseColor",
    "parseColorWithFallback",
    "srgbToLin",
    "linToSrgb",
    "rgbToOklab",
    "rgbToOklch",
    "oklchToSrgb",
    "relativeLuminance",
    "apcaLc",
    "wcagContrast",
    "compositeOver",
    "formatRgba",
    "mapBackground",
    "mapForeground",
    "mapBorder",
    "mapOutline",
    "transformGradient",
    "extractGradientColors",
    "transformShadow",
  ];
  for (const k of expectedKeys) {
    assert.ok(k in color, `missing export ${k}`);
  }

  assert.equal(color.DARK_BG_HEX, "#141519");
  assert.deepEqual(color.DARK_BG_RGB, [20, 21, 25]);
  assert.equal(color.DARK_FG_HEX, "#e3e6ec");
  assert.deepEqual(color.DARK_FG_RGB, [227, 230, 236]);
});

test("module contract: zero Canvas2D usage in source", () => {
  const src = readFileSync(colorModulePath, "utf8");
  assert.equal(/createElement\s*\(\s*["']canvas["']\s*\)/i.test(src), false);
  assert.equal(/HTMLCanvasElement|OffscreenCanvas|getContext|getImageData/.test(src), false);
});

test("NAMED_COLORS: all 148 CSS Color 4 named colors plus transparent", () => {
  const keys = Object.keys(color.NAMED_COLORS);
  assert.equal(keys.length, 149);
  assert.ok("transparent" in color.NAMED_COLORS);
  assert.ok("rebeccapurple" in color.NAMED_COLORS);
  for (const pair of [
    ["gray", "grey"],
    ["darkgray", "darkgrey"],
    ["darkslategray", "darkslategrey"],
    ["dimgray", "dimgrey"],
    ["lightgray", "lightgrey"],
    ["lightslategray", "lightslategrey"],
    ["slategray", "slategrey"],
    ["aqua", "cyan"],
    ["fuchsia", "magenta"],
  ]) {
    assert.equal(color.NAMED_COLORS[pair[0]], color.NAMED_COLORS[pair[1]]);
  }
  // Every named color parses cleanly
  for (const name of keys) {
    const parsed = color.parseColor(name);
    assert.ok(parsed, `failed to parse named color ${name}`);
    if (name === "transparent") {
      assert.deepEqual(parsed, { r: 0, g: 0, b: 0, a: 0 });
    } else {
      assert.equal(parsed.a, 1);
      assert.ok(parsed.r >= 0 && parsed.r <= 255);
      assert.ok(parsed.g >= 0 && parsed.g <= 255);
      assert.ok(parsed.b >= 0 && parsed.b <= 255);
    }
  }
});

// ---------------------------------------------------------------------------
// 2. Color Space & Contrast Math
// ---------------------------------------------------------------------------
test("srgbToLin and linToSrgb transfer round-trip and sign preservation", () => {
  for (const v of [0, 0.01, 0.04045, 0.05, 0.25, 0.5, 0.75, 1, -0.2, 1.2]) {
    approx(color.linToSrgb(color.srgbToLin(v)), v, 1e-6, `round-trip ${v}`);
  }
  assert.equal(color.srgbToLin(0), 0);
  assert.equal(color.srgbToLin(1), 1);
  assert.equal(color.linToSrgb(0), 0);
  approx(color.linToSrgb(1), 1, 1e-12);
});

test("rgbToOklab, rgbToOklch, and oklchToSrgb exact round-trip & gamut mapping", () => {
  const samples = [
    [0, 0, 0],
    [255, 255, 255],
    [20, 21, 25],
    [227, 230, 236],
    [37, 99, 235],
    [220, 38, 38],
    [22, 163, 74],
    [217, 119, 6],
    [124, 58, 237],
  ];
  for (const [r, g, b] of samples) {
    const [L, C, h] = color.rgbToOklch(r, g, b);
    const out = color.oklchToSrgb(L, C, h);
    assert.ok(Math.abs(out[0] - r) <= 1, `R mismatch for [${r},${g},${b}] -> ${out}`);
    assert.ok(Math.abs(out[1] - g) <= 1, `G mismatch for [${r},${g},${b}] -> ${out}`);
    assert.ok(Math.abs(out[2] - b) <= 1, `B mismatch for [${r},${g},${b}] -> ${out}`);
  }

  // Known pole check: #141519 -> L ≈ 0.1964
  const [bgL] = color.rgbToOklch(20, 21, 25);
  approx(bgL, 0.1964, 0.001, "DARK_BG_RGB L");

  // Out-of-gamut chroma bisection preserves exact L and h
  const targetL = 0.65;
  const targetH = (260 * Math.PI) / 180;
  const mapped = color.oklchToSrgb(targetL, 0.4, targetH);
  for (const ch of mapped) {
    assert.ok(Number.isInteger(ch) && ch >= 0 && ch <= 255);
  }
  const [mL, mC, mH] = color.rgbToOklch(mapped[0], mapped[1], mapped[2]);
  approx(mL, targetL, 0.008, "gamut-mapped L preserved");
  assert.ok(mC > 0.1 && mC < 0.4, `expected reduced chroma, got ${mC}`);
  assert.ok(hueDiffDeg(mH, targetH) < 1.5, `gamut-mapped hue shifted: ${hueDiffDeg(mH, targetH)}`);

  // Edge clamping
  assert.deepEqual(color.oklchToSrgb(0, 0.2, 1), [0, 0, 0]);
  assert.deepEqual(color.oklchToSrgb(-0.1, 0.2, 1), [0, 0, 0]);
  assert.deepEqual(color.oklchToSrgb(1, 0.2, 1), [255, 255, 255]);
  assert.deepEqual(color.oklchToSrgb(1.2, 0.2, 1), [255, 255, 255]);
});

test("relativeLuminance, wcagContrast, and apcaLc exact verified values", () => {
  assert.equal(color.relativeLuminance(0, 0, 0), 0);
  approx(color.relativeLuminance(255, 255, 255), 1, 1e-6);
  approx(color.relativeLuminance(255, 0, 0), 0.2126, 1e-4);
  approx(color.relativeLuminance(0, 255, 0), 0.7152, 1e-4);
  approx(color.relativeLuminance(0, 0, 255), 0.0722, 1e-4);

  approx(color.wcagContrast([0, 0, 0], [255, 255, 255]), 21, 1e-6);
  approx(color.wcagContrast([255, 255, 255], [0, 0, 0]), 21, 1e-6);
  approx(color.wcagContrast([100, 100, 100], [100, 100, 100]), 1, 1e-6);
  approx(color.wcagContrast(color.DARK_FG_RGB, color.DARK_BG_RGB), 14.59, 0.02);

  // APCA polarity & verified values
  assert.equal(color.apcaLc([50, 50, 50], [50, 50, 50]), 0);
  approx(color.apcaLc([0, 0, 0], [255, 255, 255]), 106.04, 0.2);
  approx(color.apcaLc([255, 255, 255], [0, 0, 0]), -107.88, 0.2);
  approx(color.apcaLc(color.DARK_FG_RGB, color.DARK_BG_RGB), -90.7, 0.2);
  approx(color.apcaLc([255, 255, 255], color.DARK_BG_RGB), -107.0, 0.2);
});

test("compositeOver and formatRgba", () => {
  // 50% white over opaque black -> mid-gray opaque
  assert.deepEqual(
    color.compositeOver({ r: 255, g: 255, b: 255, a: 0.5 }, { r: 0, g: 0, b: 0, a: 1 }),
    { r: 128, g: 128, b: 128, a: 1 }
  );
  // Transparent over opaque red -> opaque red
  assert.deepEqual(
    color.compositeOver({ r: 0, g: 0, b: 0, a: 0 }, { r: 200, g: 10, b: 20, a: 1 }),
    { r: 200, g: 10, b: 20, a: 1 }
  );
  // Two semi-transparent layers
  const semi = color.compositeOver({ r: 255, g: 0, b: 0, a: 0.5 }, { r: 0, g: 0, b: 255, a: 0.5 });
  assert.equal(semi.a, 0.75);
  assert.equal(semi.r, 170);
  assert.equal(semi.g, 0);
  assert.equal(semi.b, 85);
  // Both transparent
  assert.deepEqual(
    color.compositeOver({ r: 10, g: 20, b: 30, a: 0 }, { r: 40, g: 50, b: 60, a: 0 }),
    { r: 0, g: 0, b: 0, a: 0 }
  );

  assert.equal(color.formatRgba(20, 21, 25, 1), "#141519");
  assert.equal(color.formatRgba(20, 21, 25, 0.9995), "#141519");
  assert.equal(color.formatRgba(20, 21, 25, 0.5), "rgba(20, 21, 25, 0.5)");
  assert.equal(color.formatRgba(20, 21, 25, 0.12345), "rgba(20, 21, 25, 0.123)");
  assert.equal(color.formatRgba(20, 21, 25, 0), "rgba(20, 21, 25, 0)");
});

// ---------------------------------------------------------------------------
// 3. CSS Color 4 & 5 Parsing
// ---------------------------------------------------------------------------
test("parseColor: hex formats and named colors", () => {
  assert.deepEqual(color.parseColor("#fff"), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(color.parseColor("#0f8a"), { r: 0, g: 255, b: 136, a: 0xaa / 255 });
  assert.deepEqual(color.parseColor("#141519"), { r: 20, g: 21, b: 25, a: 1 });
  assert.deepEqual(color.parseColor("#14151980"), { r: 20, g: 21, b: 25, a: 0x80 / 255 });
  assert.deepEqual(color.parseColor("  #ABC  "), { r: 170, g: 187, b: 204, a: 1 });
  assert.deepEqual(color.parseColor("RebeccaPurple"), { r: 102, g: 51, b: 153, a: 1 });
  assert.deepEqual(color.parseColor("TRANSPARENT"), { r: 0, g: 0, b: 0, a: 0 });
  assert.equal(color.parseColor("#12"), null);
  assert.equal(color.parseColor("#12345"), null);
  assert.equal(color.parseColor("#1234567"), null);
  assert.equal(color.parseColor("#gggggg"), null);
});

test("parseColor: rgb() and rgba() legacy and CSS4 space+slash syntaxes", () => {
  assert.deepEqual(color.parseColor("rgb(20, 21, 25)"), { r: 20, g: 21, b: 25, a: 1 });
  assert.deepEqual(color.parseColor("rgba(255, 0, 128, 0.25)"), { r: 255, g: 0, b: 128, a: 0.25 });
  assert.deepEqual(color.parseColor("rgb(100%, 0%, 50%, 50%)"), { r: 255, g: 0, b: 128, a: 0.5 });
  assert.deepEqual(color.parseColor("rgb(15 20 30 / 85%)"), { r: 15, g: 20, b: 30, a: 0.85 });
  assert.deepEqual(color.parseColor("rgb(15 20 30/0.4)"), { r: 15, g: 20, b: 30, a: 0.4 });
  assert.deepEqual(color.parseColor("rgb(none 100% 50 / none)"), { r: 0, g: 255, b: 50, a: 0 });
  assert.deepEqual(color.parseColor("rgb(300, -20, 128)"), { r: 255, g: 0, b: 128, a: 1 });
  // Legacy comma syntax must reject mixing % and numbers, or slash
  assert.equal(color.parseColor("rgb(255, 50%, 0)"), null);
  assert.equal(color.parseColor("rgb(255, 0, 0 / 0.5)"), null);
  assert.equal(color.parseColor("rgb(none, 0, 0)"), null);
});

test("parseColor: hsl(), hsla(), and hwb() with all angle units", () => {
  assert.deepEqual(color.parseColor("hsl(0, 100%, 50%)"), { r: 255, g: 0, b: 0, a: 1 });
  assert.deepEqual(color.parseColor("hsla(120deg, 100%, 50%, 0.5)"), { r: 0, g: 255, b: 0, a: 0.5 });
  assert.deepEqual(color.parseColor("hsl(0.5turn 100% 50% / 50%)"), { r: 0, g: 255, b: 255, a: 0.5 });
  assert.deepEqual(color.parseColor("hsl(200grad 100% 50%)"), { r: 0, g: 255, b: 255, a: 1 });
  const radBlue = color.parseColor(`hsl(${(240 * Math.PI) / 180}rad 100% 50%)`);
  assert.deepEqual(radBlue, { r: 0, g: 0, b: 255, a: 1 });
  assert.deepEqual(color.parseColor("hsl(-120 100% 50%)"), { r: 0, g: 0, b: 255, a: 1 });
  assert.deepEqual(color.parseColor("hsl(none 0% 50%)"), { r: 128, g: 128, b: 128, a: 1 });

  assert.deepEqual(color.parseColor("hwb(0 0% 0%)"), { r: 255, g: 0, b: 0, a: 1 });
  assert.deepEqual(color.parseColor("hwb(120 60% 60%)"), { r: 128, g: 128, b: 128, a: 1 });
  assert.deepEqual(color.parseColor("hwb(240deg 0% 0% / 80%)"), { r: 0, g: 0, b: 255, a: 0.8 });
  assert.equal(color.parseColor("hwb(0, 0%, 0%)"), null);
});

test("parseColor: oklch() and oklab()", () => {
  assert.deepEqual(color.parseColor("oklch(1 0 0)"), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(color.parseColor("oklch(0% 0% 0)"), { r: 0, g: 0, b: 0, a: 1 });
  // L% and C% (100% C = 0.4)
  const p1 = color.parseColor("oklch(60% 50% 250 / 75%)");
  const p2 = color.parseColor("oklch(0.6 0.2 250deg / 0.75)");
  assert.deepEqual(p1, p2);
  assert.equal(p1.a, 0.75);

  // none keyword
  const pNone = color.parseColor("oklch(0.5 none none / 50%)");
  assert.equal(pNone.r, pNone.g);
  assert.equal(pNone.g, pNone.b);
  assert.equal(pNone.a, 0.5);

  // oklab numeric and % (100% = 0.4)
  const lab1 = color.parseColor("oklab(60% 25% -25% / 0.9)");
  const lab2 = color.parseColor("oklab(0.6 0.1 -0.1 / 90%)");
  assert.deepEqual(lab1, lab2);
  assert.equal(lab1.a, 0.9);
});

test("parseColor: CIE lab() and lch() (D50 -> Bradford -> D65 -> sRGB)", () => {
  assert.deepEqual(color.parseColor("lab(100 0 0)"), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(color.parseColor("lab(0 0 0)"), { r: 0, g: 0, b: 0, a: 1 });
  const midGray = color.parseColor("lab(50% 0 0)");
  assert.ok(Math.abs(midGray.r - 119) <= 1 && midGray.r === midGray.g && midGray.g === midGray.b);

  // sRGB red in D50 CIE Lab is roughly lab(54.29 80.81 69.89)
  const red = color.parseColor("lab(54.29 80.81 69.89)");
  assert.ok(red.r >= 252 && red.g <= 3 && red.b <= 3, `expected red, got ${JSON.stringify(red)}`);

  // lch equivalent
  const C = Math.hypot(80.81, 69.89);
  const H = (Math.atan2(69.89, 80.81) * 180) / Math.PI;
  const redLch = color.parseColor(`lch(54.29 ${C.toFixed(2)} ${H.toFixed(2)} / 50%)`);
  assert.ok(redLch.r >= 252 && redLch.g <= 3 && redLch.b <= 3 && redLch.a === 0.5);
});

test("parseColor: color() predefined spaces", () => {
  assert.deepEqual(color.parseColor("color(srgb 1 0 0)"), { r: 255, g: 0, b: 0, a: 1 });
  assert.deepEqual(color.parseColor("color(srgb 50% 50% 50% / 50%)"), { r: 128, g: 128, b: 128, a: 0.5 });

  // srgb-linear 0.21404 ≈ sRGB 0.5 (128)
  const sLin = color.parseColor("color(srgb-linear 0.21404 0.21404 0.21404)");
  assert.ok(Math.abs(sLin.r - 128) <= 1);

  // display-p3 white & out-of-gamut red (perceptual OKLCH gamut-mapped preserving L≈0.649, h≈29°)
  assert.deepEqual(color.parseColor("color(display-p3 1 1 1)"), { r: 255, g: 255, b: 255, a: 1 });
  const p3Red = color.parseColor("color(display-p3 1 0 0 / 0.8)");
  assert.ok(p3Red.r === 255 && p3Red.g >= 40 && p3Red.g <= 60 && p3Red.b <= 50 && p3Red.a === 0.8);
  const [p3L, , p3H] = color.rgbToOklch(p3Red.r, p3Red.g, p3Red.b);
  approx(p3L, 0.6486, 0.005, "display-p3 red L preserved");
  approx((p3H * 180) / Math.PI, 29.05, 1.0, "display-p3 red hue preserved");

  // a98-rgb, prophoto-rgb, rec2020 white points map to sRGB white
  for (const sp of ["a98-rgb", "prophoto-rgb", "rec2020"]) {
    const w = color.parseColor(`color(${sp} 1 1 1)`);
    assert.ok(w.r >= 254 && w.g >= 254 && w.b >= 254, `${sp} white failed: ${JSON.stringify(w)}`);
    const k = color.parseColor(`color(${sp} 0 0 0)`);
    assert.deepEqual(k, { r: 0, g: 0, b: 0, a: 1 });
  }

  // xyz / xyz-d65 / xyz-d50 white points
  const d65W = color.parseColor("color(xyz-d65 0.9504559 1 1.0890577)");
  assert.ok(d65W.r >= 254 && d65W.g >= 254 && d65W.b >= 254);
  const xyzW = color.parseColor("color(xyz 0.9504559 1 1.0890577)");
  assert.deepEqual(xyzW, d65W);
  const d50W = color.parseColor("color(xyz-d50 0.9642957 1 0.8251046)");
  assert.ok(d50W.r >= 254 && d50W.g >= 254 && d50W.b >= 254);

  assert.equal(color.parseColor("color(unknown-space 1 0 0)"), null);
});

test("parseColor: light-dark() extracts dark branch with nested parens", () => {
  const ld1 = color.parseColor("light-dark(#ffffff, #141519)");
  assert.deepEqual(ld1, { r: 20, g: 21, b: 25, a: 1, isLightDark: true });

  const ld2 = color.parseColor("light-dark(rgb(255, 255, 255), oklch(0.2 0.01 270 / 80%))");
  assert.equal(ld2.isLightDark, true);
  assert.equal(ld2.a, 0.8);
  assert.ok(ld2.r < 40 && ld2.g < 40 && ld2.b < 45);

  // Light branch may contain var() while dark branch is concrete
  const ld3 = color.parseColor("light-dark(var(--light-bg), rgb(15 20 30 / 90%))");
  assert.deepEqual(ld3, { r: 15, g: 20, b: 30, a: 0.9, isLightDark: true });

  // Invalid light-dark forms
  assert.equal(color.parseColor("light-dark(#fff)"), null);
  assert.equal(color.parseColor("light-dark(#fff, #111, #222)"), null);
  assert.equal(color.parseColor("light-dark(#fff, var(--dark))"), null);
});

test("parseColor: color-mix() spaces, weights, alpha scaling, premultiplication, and nesting", () => {
  // Default 50/50 in srgb
  assert.deepEqual(color.parseColor("color-mix(in srgb, #ffffff, #000000)"), {
    r: 128, g: 128, b: 128, a: 1,
  });

  // Single percentage (before or after color)
  assert.deepEqual(color.parseColor("color-mix(in srgb, white 25%, black)"), {
    r: 64, g: 64, b: 64, a: 1,
  });
  assert.deepEqual(color.parseColor("color-mix(in srgb, 25% white, black)"), {
    r: 64, g: 64, b: 64, a: 1,
  });

  // Sum < 100% scales final alpha by sum
  const lowSum = color.parseColor("color-mix(in srgb, #ffffff 20%, #000000 20%)");
  assert.deepEqual(lowSum, { r: 128, g: 128, b: 128, a: 0.4 });

  // Premultiplied alpha: mixing opaque red 50% with transparent blue 50% yields pure red at 50% alpha
  const premul = color.parseColor("color-mix(in srgb, rgb(255, 0, 0), rgba(0, 0, 255, 0))");
  assert.deepEqual(premul, { r: 255, g: 0, b: 0, a: 0.5 });

  // All required interpolation spaces work
  for (const sp of ["srgb", "srgb-linear", "oklab", "oklch", "hsl", "lab", "lch"]) {
    const mixed = color.parseColor(`color-mix(in ${sp}, #2563eb 60%, #dc2626 40%)`);
    assert.ok(mixed, `color-mix failed for space ${sp}`);
    assert.equal(mixed.a, 1);
  }

  // Polar hue interpolation methods (red=0°, green=120° -> shorter=60° yellow, longer=240° blue)
  const hslShort = color.parseColor("color-mix(in hsl shorter hue, hsl(0 100% 50%), hsl(120 100% 50%))");
  const hslLong = color.parseColor("color-mix(in hsl longer hue, hsl(0 100% 50%), hsl(120 100% 50%))");
  assert.deepEqual(hslShort, { r: 255, g: 255, b: 0, a: 1 });
  assert.deepEqual(hslLong, { r: 0, g: 0, b: 255, a: 1 });

  // Nested color-mix
  const nested = color.parseColor(
    "color-mix(in oklab, color-mix(in srgb, white, black), #2563eb 50%)"
  );
  assert.ok(nested && nested.a === 1);

  // Invalid color-mix
  assert.equal(color.parseColor("color-mix(in srgb, white 0%, black 0%)"), null);
  assert.equal(color.parseColor("color-mix(in bogus, white, black)"), null);
  assert.equal(color.parseColor("color-mix(in srgb, var(--a), white)"), null);
});

test("parseColor: malformed inputs, dynamic keywords, and bounded LRU cache safety", () => {
  const rejected = [
    "",
    "   ",
    null,
    undefined,
    123,
    {},
    "currentcolor",
    "CurrentColor",
    "inherit",
    "initial",
    "unset",
    "revert",
    "revert-layer",
    "none",
    "var(--bg)",
    "rgb(var(--ch), 0.5)",
    "calc(10px + 20px)",
    "oklch(calc(0.5 + 0.1) 0.1 200)",
    "rgb(10, 20, 30) extra",
    "#ffffff !important",
    "rgb(10, 20",
    "unknown(1, 2, 3)",
    "a".repeat(2000),
    "light-dark(white,".repeat(25) + "#000" + ")".repeat(25),
  ];
  for (const bad of rejected) {
    assert.equal(color.parseColor(bad), null, `expected null for ${String(bad).slice(0, 40)}`);
  }

  // Mutation isolation on cached objects
  const a = color.parseColor("#141519");
  a.r = 999;
  assert.deepEqual(color.parseColor("#141519"), { r: 20, g: 21, b: 25, a: 1 });

  // Exercise LRU eviction (>2048 unique entries)
  for (let i = 0; i < 2300; i++) {
    const r = i & 255;
    const g = (i >> 8) & 255;
    const res = color.parseColor(`rgb(${r}, ${g}, 10)`);
    assert.equal(res.r, r);
    assert.equal(res.g, g);
  }
});

test("parseColorWithFallback: direct fast-path and mocked DOM probe (no canvas)", () => {
  assert.deepEqual(color.parseColorWithFallback("#141519"), { r: 20, g: 21, b: 25, a: 1 });
  assert.equal(color.parseColorWithFallback("var(--x)"), null);
  assert.equal(color.parseColorWithFallback("inherit"), null);

  // Mock minimal DOM to verify reused hidden <span> probe
  const origDoc = globalThis.document;
  const origGcs = globalThis.getComputedStyle;
  let createdTags = [];
  try {
    const probes = [];
    globalThis.document = {
      documentElement: {
        appendChild(el) {
          el.isConnected = true;
          probes.push(el);
        },
      },
      createElement(tag) {
        createdTags.push(tag);
        let _color = "";
        return {
          tagName: tag,
          isConnected: false,
          attrs: {},
          setAttribute(k, v) { this.attrs[k] = v; },
          style: {
            cssText: "",
            get color() { return _color; },
            set color(v) {
              if (v === "" || v === "CanvasText" || v === "oklch(from #2563eb l c h)") {
                _color = v;
              }
            },
          },
        };
      },
    };
    globalThis.getComputedStyle = (el) => ({
      color: el.style.color === "CanvasText" ? "rgb(30, 40, 50)" : "rgb(37, 99, 235)",
    });

    assert.deepEqual(color.parseColorWithFallback("CanvasText"), { r: 30, g: 40, b: 50, a: 1 });
    assert.deepEqual(color.parseColorWithFallback("oklch(from #2563eb l c h)"), {
      r: 37, g: 99, b: 235, a: 1,
    });
    assert.equal(color.parseColorWithFallback("not-a-valid-css-color"), null);
    assert.equal(color.parseColorWithFallback("var(--never-probe)"), null);
    // Single reused <span>, never <canvas>
    assert.deepEqual(createdTags, ["span"]);
  } finally {
    if (origDoc === undefined) delete globalThis.document;
    else globalThis.document = origDoc;
    if (origGcs === undefined) delete globalThis.getComputedStyle;
    else globalThis.getComputedStyle = origGcs;
  }
});

// ---------------------------------------------------------------------------
// 4. Semantic Mappers
// ---------------------------------------------------------------------------
test("mapBackground: dark preservation, brand CTA preservation, elevation scale, pastels", () => {
  // Transparent untouched
  assert.equal(color.mapBackground({ r: 255, g: 255, b: 255, a: 0 }).changed, false);
  assert.equal(color.mapBackground({ r: 255, g: 255, b: 255, a: 0.005 }).changed, false);

  // Already dark untouched (L <= 0.42)
  for (const hex of ["#000000", "#141519", "#0f172a", "#1e293b"]) {
    const m = color.mapBackground(color.parseColor(hex));
    assert.equal(m.changed, false, `${hex} should remain untouched`);
    assert.equal(m.css, hex);
  }

  // Light neutral elevation hierarchy (#fff -> #141519, strictly ascending L for darker light surfaces)
  const w = color.mapBackground(color.parseColor("#ffffff"));
  const c1 = color.mapBackground(color.parseColor("#f5f5f5"));
  const c2 = color.mapBackground(color.parseColor("#e5e7eb"));
  const c3 = color.mapBackground(color.parseColor("#d1d5db"));
  assert.equal(w.changed, true);
  assert.equal(w.css, "#141519");
  assert.equal(c1.css, "#1f2127");
  assert.equal(c2.css, "#25272e");
  assert.equal(c3.css, "#2a2c34");
  const Ls = [w, c1, c2, c3].map((x) => color.rgbToOklch(...x.rgb)[0]);
  assert.ok(Ls[0] < Ls[1] && Ls[1] < Ls[2] && Ls[2] < Ls[3], `elevation not monotonic: ${Ls}`);

  // Pastel banners keep hue with calm dark chroma
  for (const hex of ["#fef3c7", "#fee2e2", "#dbeafe"]) {
    const p = color.parseColor(hex);
    const [, , origH] = color.rgbToOklch(p.r, p.g, p.b);
    const m = color.mapBackground(p);
    assert.equal(m.changed, true);
    const [mL, mC, mH] = color.rgbToOklch(...m.rgb);
    assert.ok(mL >= 0.19 && mL <= 0.35, `pastel ${hex} mapped L out of dark range: ${mL}`);
    assert.ok(mC >= 0.015 && mC <= 0.06, `pastel ${hex} mapped C out of calm range: ${mC}`);
    assert.ok(hueDiffDeg(mH, origH) < 5, `pastel ${hex} hue drifted`);
  }

  // Vibrant brand CTAs: preserve hue, cap L <= 0.52 and C <= 0.20, dual-contrast invariant
  for (const hex of ["#2563eb", "#dc2626", "#16a34a"]) {
    const p = color.parseColor(hex);
    const [, , origH] = color.rgbToOklch(p.r, p.g, p.b);
    const m = color.mapBackground(p);
    assert.equal(m.changed, true);
    const [mL, mC, mH] = color.rgbToOklch(...m.rgb);
    assert.ok(mL <= 0.525, `CTA ${hex} L too bright: ${mL}`);
    assert.ok(mC <= 0.205, `CTA ${hex} C too high: ${mC}`);
    assert.ok(hueDiffDeg(mH, origH) < 2, `CTA ${hex} hue drifted`);
    // White text on CTA remains high contrast
    assert.ok(Math.abs(color.apcaLc([255, 255, 255], m.rgb)) >= 70);
    assert.ok(color.wcagContrast([255, 255, 255], m.rgb) >= 4.5);
  }

  // Brand CTA already within L <= 0.52 && C <= 0.20 stays untouched!
  const alreadySafeCtaRgb = color.oklchToSrgb(0.48, 0.15, (250 * Math.PI) / 180);
  const safeCta = color.mapBackground({
    r: alreadySafeCtaRgb[0], g: alreadySafeCtaRgb[1], b: alreadySafeCtaRgb[2], a: 1,
  });
  assert.equal(safeCta.changed, false);

  // Semi-transparent white preserves alpha
  const semi = color.mapBackground({ r: 255, g: 255, b: 255, a: 0.75 });
  assert.equal(semi.changed, true);
  assert.equal(semi.a, 0.75);
  assert.equal(semi.css, "rgba(20, 21, 25, 0.75)");
});

test("mapForeground: light preservation, neutral hierarchy, APCA/WCAG chromatic floor", () => {
  // Transparent untouched
  assert.equal(color.mapForeground({ r: 0, g: 0, b: 0, a: 0 }).changed, false);

  // Already light (L >= 0.72) always untouched
  for (const hex of ["#ffffff", "#e5e7eb", "#e3e6ec", "#f8fafc"]) {
    const m = color.mapForeground(color.parseColor(hex));
    assert.equal(m.changed, false, `${hex} should stay untouched`);
  }

  // Explicit refBgRgb with already strong contrast stays untouched
  const darkOnLight = color.mapForeground(color.parseColor("#111827"), [255, 255, 255]);
  assert.equal(darkOnLight.changed, false);
  const brightGreenOnDark = color.mapForeground(color.parseColor("#41c065"), color.DARK_BG_RGB);
  assert.equal(brightGreenOnDark.changed, false);

  // Neutral dark text hierarchy matches verified spec
  const expectedNeutral = [
    ["#000000", "#e3e6ec"],
    ["#111827", "#ced1d7"],
    ["#374151", "#bbbec3"],
    ["#6b7280", "#a5a8ad"],
    ["#9ca3af", "#909398"],
  ];
  let prevL = 2;
  for (const [inp, outHex] of expectedNeutral) {
    const m = color.mapForeground(color.parseColor(inp));
    assert.equal(m.changed, true);
    assert.equal(m.css, outHex, `${inp} expected ${outHex}, got ${m.css}`);
    const [L] = color.rgbToOklch(...m.rgb);
    assert.ok(L < prevL, `hierarchy not strictly descending at ${inp}`);
    prevL = L;
  }

  // Chromatic text: preserve exact hue, guarantee |APCA Lc| >= 55 AND WCAG >= 4.5
  for (const hex of ["#2563eb", "#dc2626", "#16a34a", "#d97706", "#7c3aed"]) {
    const p = color.parseColor(hex);
    const [, , origH] = color.rgbToOklch(p.r, p.g, p.b);
    const m = color.mapForeground(p);
    assert.equal(m.changed, true);
    const [, , mH] = color.rgbToOklch(...m.rgb);
    assert.ok(hueDiffDeg(mH, origH) < 2, `chromatic text ${hex} hue drifted`);
    assert.ok(Math.abs(color.apcaLc(m.rgb, color.DARK_BG_RGB)) >= 55, `${hex} APCA < 55`);
    assert.ok(color.wcagContrast(m.rgb, color.DARK_BG_RGB) >= 4.5, `${hex} WCAG < 4.5`);
  }

  // Elevated dark refBgRgb still meets APCA >= 55 and WCAG >= 4.5
  const elevatedBg = [42, 44, 52]; // #2a2c34
  const linkOnElevated = color.mapForeground(color.parseColor("#2563eb"), elevatedBg);
  assert.ok(Math.abs(color.apcaLc(linkOnElevated.rgb, elevatedBg)) >= 55);
  assert.ok(color.wcagContrast(linkOnElevated.rgb, elevatedBg) >= 4.5);
});

test("mapBorder and mapOutline", () => {
  // Border: transparent untouched
  assert.equal(color.mapBorder({ r: 229, g: 231, b: 235, a: 0 }).changed, false);

  // Neutral mid-dark border [0.28, 0.48] untouched
  assert.equal(color.mapBorder(color.parseColor("#4a5060")).changed, false);
  assert.equal(color.mapBorder(color.parseColor("#2e323d")).changed, false);

  // Light and dark neutral borders map into [0.28, 0.48]
  for (const hex of ["#ffffff", "#e5e7eb", "#111827", "#000000"]) {
    const m = color.mapBorder(color.parseColor(hex));
    assert.equal(m.changed, true);
    const [L] = color.rgbToOklch(...m.rgb);
    assert.ok(L >= 0.27 && L <= 0.49, `border ${hex} L=${L} outside [0.28, 0.48]`);
  }

  // Chromatic border: #dc2626 (L=0.577) stays untouched; dark blue #1e3a8a lifts into [0.48, 0.65]
  assert.equal(color.mapBorder(color.parseColor("#dc2626")).changed, false);
  const darkBlueBorder = color.mapBorder(color.parseColor("#1e3a8a"));
  assert.equal(darkBlueBorder.changed, true);
  const [bL] = color.rgbToOklch(...darkBlueBorder.rgb);
  assert.ok(bL >= 0.47 && bL <= 0.66, `chromatic border L=${bL}`);

  // Outline: transparent and bright outlines untouched; dark & blue outlines clearly visible
  assert.equal(color.mapOutline({ r: 0, g: 0, b: 0, a: 0 }).changed, false);
  assert.equal(color.mapOutline(color.parseColor("#ffffff")).changed, false);
  for (const hex of ["#000000", "#111827", "#2563eb", "#1d4ed8"]) {
    const m = color.mapOutline(color.parseColor(hex));
    assert.equal(m.changed, true);
    assert.ok(Math.abs(color.apcaLc(m.rgb, color.DARK_BG_RGB)) >= 55);
    assert.ok(color.wcagContrast(m.rgb, color.DARK_BG_RGB) >= 4.5);
  }
});

// ---------------------------------------------------------------------------
// 5. Gradients & Shadows
// ---------------------------------------------------------------------------
test("transformGradient and extractGradientColors", () => {
  // Preserves url(...) untouched (including URL containing the word linear-gradient!)
  const urlOnly = 'url("https://example.com/linear-gradient-bg.png")';
  assert.deepEqual(color.transformGradient(urlOnly), { changed: false, css: urlOnly });
  assert.deepEqual(color.extractGradientColors(urlOnly), []);

  // Combined url + linear-gradient rewrites ONLY gradient stops
  const combo =
    'url("https://example.com/hero.png"), linear-gradient(135deg, #ffffff 0%, rgba(245, 245, 245, 0.8) 100%)';
  const resCombo = color.transformGradient(combo);
  assert.equal(resCombo.changed, true);
  assert.ok(resCombo.css.startsWith('url("https://example.com/hero.png"), linear-gradient(135deg, '));
  assert.ok(resCombo.css.includes("#141519 0%"));
  assert.ok(resCombo.css.includes("rgba(31, 33, 39, 0.8) 100%"));

  // extractGradientColors extracts both stops accurately
  const extracted = color.extractGradientColors(combo);
  assert.equal(extracted.length, 2);
  assert.deepEqual(extracted[0], { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(extracted[1], { r: 245, g: 245, b: 245, a: 0.8 });

  // Already-dark gradient returns changed: false and exact original string
  const darkGrad = "linear-gradient(to bottom, #0f172a 0%, #1e293b 100%)";
  assert.deepEqual(color.transformGradient(darkGrad), { changed: false, css: darkGrad });

  // All 6 gradient types + uppercase
  const grads = [
    "linear-gradient(to right, white, #e5e7eb)",
    "repeating-linear-gradient(45deg, #fff 0 10px, #f5f5f5 10px 20px)",
    "radial-gradient(circle at center, #ffffff, transparent)",
    "repeating-radial-gradient(circle, #ffffff 0%, #d1d5db 10%)",
    "conic-gradient(from 90deg, #ffffff 0deg 90deg, #f5f5f5 90deg 180deg)",
    "repeating-conic-gradient(#ffffff 0deg 30deg, #e5e7eb 30deg 60deg)",
    "LINEAR-GRADIENT(#ffffff, #f5f5f5)",
  ];
  for (const g of grads) {
    const r = color.transformGradient(g);
    assert.equal(r.changed, true, `expected gradient rewrite for ${g}`);
    assert.ok(r.css.includes("#141519"), `expected #141519 in ${r.css}`);
  }

  // Nested CSS4 color functions inside gradient stops
  const nestedGrad = "linear-gradient(oklch(0.98 0 0) 0%, color-mix(in srgb, white, #e5e7eb) 100%)";
  const rNested = color.transformGradient(nestedGrad);
  assert.equal(rNested.changed, true);
  assert.equal(color.extractGradientColors(nestedGrad).length, 2);

  // Malformed / non-string resilience
  assert.deepEqual(color.transformGradient(null), { changed: false, css: "" });
  assert.deepEqual(color.transformGradient("linear-gradient(#fff, #eee"), {
    changed: false,
    css: "linear-gradient(#fff, #eee",
  });
});

test("transformShadow: dark drop shadows, faint alpha boost, bright rings, multi-layer", () => {
  // none / empty / non-string
  assert.deepEqual(color.transformShadow("none"), { changed: false, css: "none" });
  assert.deepEqual(color.transformShadow(""), { changed: false, css: "" });
  assert.deepEqual(color.transformShadow(null), { changed: false, css: "" });

  // Faint dark drop shadow: stays dark, alpha boosted slightly (0.1 * 1.4 = 0.14)
  const faint = color.transformShadow("0 1px 3px rgba(0, 0, 0, 0.1)");
  assert.equal(faint.changed, true);
  assert.equal(faint.css, "0 1px 3px rgba(0, 0, 0, 0.14)");

  // Already-strong dark drop shadow (a >= 0.35): untouched
  const strongDark = "0 4px 12px rgba(0, 0, 0, 0.5)";
  assert.deepEqual(color.transformShadow(strongDark), { changed: false, css: strongDark });

  // Bright highlight ring (L > 0.65) mapped via mapBorder
  const ring = color.transformShadow("inset 0 0 0 1px #e5e7eb");
  assert.equal(ring.changed, true);
  const ringColor = color.parseColor(ring.css.split(" ").pop());
  assert.ok(color.rgbToOklch(ringColor.r, ringColor.g, ringColor.b)[0] < 0.45);

  // Color-first syntax & multi-layer comma-separated shadow
  const multi = color.transformShadow(
    "#ffffff 0 1px 0, 0 4px 6px -1px rgb(0 0 0 / 10%), 0 0 8px #3b82f6"
  );
  assert.equal(multi.changed, true);
  assert.ok(!multi.css.includes("#ffffff"), "bright white shadow should be darkened");
  assert.ok(multi.css.includes("rgba(0, 0, 0, 0.14)"), "faint dark shadow should be boosted");
  assert.ok(multi.css.includes("0 0 8px #3b82f6"), "mid-tone colored glow should stay untouched");
});

test("transformGradient: transparent bright scroll-fade stops map to dark canvas", () => {
  const fade = color.transformGradient("linear-gradient(rgba(255, 255, 255, 0), #ffffff)");
  assert.equal(fade.changed, true);
  assert.ok(fade.css.includes("rgba(20, 21, 25, 0)"));
  assert.ok(fade.css.includes("#141519"));
});

test("mapForeground enforces APCA/WCAG contrast floor for neutral and elevated-surface text", () => {
  const elevatedPill = [58, 62, 74]; // #3a3e4a elevated surface
  const mutedGray = color.parseColor("#6e6e73");
  const mapped = color.mapForeground(mutedGray, elevatedPill);
  assert.equal(mapped.changed, true);
  assert.ok(color.wcagContrast(mapped.rgb, elevatedPill) >= 4.5, `WCAG too low: ${color.wcagContrast(mapped.rgb, elevatedPill)}`);
  assert.ok(Math.abs(color.apcaLc(mapped.rgb, elevatedPill)) >= 55, `APCA too low: ${color.apcaLc(mapped.rgb, elevatedPill)}`);

  // Even L >= 0.72 text (e.g. #a6a8ad or #7ca9ff) is lifted when explicit elevated surface fails contrast
  const elevatedCard = [53, 57, 67]; // #353943
  for (const hex of ["#a6a8ad", "#7ca9ff"]) {
    const res = color.mapForeground(color.parseColor(hex), elevatedCard);
    assert.equal(res.changed, true, `${hex} should lift on #353943`);
    assert.ok(color.wcagContrast(res.rgb, elevatedCard) >= 4.5);
    assert.ok(Math.abs(color.apcaLc(res.rgb, elevatedCard)) >= 55);
  }
});

test("mapForeground darkens downward (never white-on-white) when explicit refBgRgb is light", () => {
  const paleMint = [224, 242, 242]; // #e0f2f2
  for (const hex of ["#888888", "#cccccc", "#ffffff", "#d97706"]) {
    const res = color.mapForeground(color.parseColor(hex), paleMint);
    assert.equal(res.changed, true, `${hex} on pale mint should adjust`);
    const [L] = color.rgbToOklch(...res.rgb);
    assert.ok(L < 0.55, `${hex} mapped too light (L=${L}) on light surface`);
    assert.ok(color.wcagContrast(res.rgb, paleMint) >= 4.5, `WCAG too low for ${hex}`);
    assert.ok(Math.abs(color.apcaLc(res.rgb, paleMint)) >= 55, `APCA too low for ${hex}`);
  }
});

test("mapBackground does not amplify chroma on faint pastels and transformShadow darkens large inset fills as backgrounds", () => {
  const faintMint = color.parseColor("#e8f5f5");
  const [, origC] = color.rgbToOklch(faintMint.r, faintMint.g, faintMint.b);
  const mappedMint = color.mapBackground(faintMint);
  assert.equal(mappedMint.changed, true);
  const [mL, mC] = color.rgbToOklch(...mappedMint.rgb);
  assert.ok(mL < 0.30, `faint mint mapped too bright: L=${mL}`);
  assert.ok(mC <= origC + 0.002, `faint mint chroma amplified: orig=${origC}, mapped=${mC}`);

  // Bootstrap/UXCore inset 9999px row fill maps as background (#141519), not light gray border
  const insetFill = color.transformShadow("inset 0 0 0 9999px #ffffff");
  assert.equal(insetFill.changed, true);
  assert.equal(insetFill.css, "inset 0 0 0 9999px #141519");
});
