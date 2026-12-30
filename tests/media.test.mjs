import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const media = require("../darkmode/media.js");

const {
  SAMPLE_MAX,
  QR_SAMPLE,
  detectQrFinderPattern,
  classifyPixels,
  classifySvgMarkup,
  processMediaElement,
  processMediaInRoot,
  clearMediaInRoot,
} = media;

/* Deterministic PRNG (Mulberry32) so tests are 100% reproducible. */
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createBuffer(w, h, r = 0, g = 0, b = 0, a = 255) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    buf[o] = r;
    buf[o + 1] = g;
    buf[o + 2] = b;
    buf[o + 3] = a;
  }
  return buf;
}

function setPx(buf, w, x, y, r, g, b, a = 255) {
  const o = (y * w + x) * 4;
  buf[o] = r;
  buf[o + 1] = g;
  buf[o + 2] = b;
  buf[o + 3] = a;
}

function fillRect(buf, w, h, x0, y0, rw, rh, r, g, b, a = 255) {
  const xEnd = Math.min(w, x0 + rw);
  const yEnd = Math.min(h, y0 + rh);
  for (let y = Math.max(0, y0); y < yEnd; y++) {
    for (let x = Math.max(0, x0); x < xEnd; x++) {
      setPx(buf, w, x, y, r, g, b, a);
    }
  }
}

function addLsbNoise(buf, maxDelta = 2, seed = 42) {
  const rng = makeRng(seed);
  const out = new Uint8ClampedArray(buf.length);
  for (let i = 0; i < buf.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const delta = Math.round((rng() * 2 - 1) * maxDelta);
      out[i + c] = Math.max(0, Math.min(255, buf[i + c] + delta));
    }
    out[i + 3] = buf[i + 3];
  }
  return out;
}

function drawQrFinder(buf, w, h, ox, oy, scale) {
  // 7x7 outer dark, 5x5 inner light, 3x3 center dark
  fillRect(buf, w, h, ox, oy, 7 * scale, 7 * scale, 0, 0, 0, 255);
  fillRect(buf, w, h, ox + scale, oy + scale, 5 * scale, 5 * scale, 255, 255, 255, 255);
  fillRect(buf, w, h, ox + 2 * scale, oy + 2 * scale, 3 * scale, 3 * scale, 0, 0, 0, 255);
}

function makeQrCode(modules = 21, scale = 4, quietZone = 4, seed = 101) {
  const totalMod = modules + quietZone * 2;
  const size = totalMod * scale;
  const buf = createBuffer(size, size, 255, 255, 255, 255);
  const rng = makeRng(seed);

  // Fill pseudo-random data modules first.
  for (let my = 0; my < modules; my++) {
    for (let mx = 0; mx < modules; mx++) {
      const inTL = mx < 8 && my < 8;
      const inTR = mx >= modules - 8 && my < 8;
      const inBL = mx < 8 && my >= modules - 8;
      if (inTL || inTR || inBL) continue;
      if (rng() < 0.5) {
        fillRect(
          buf,
          size,
          size,
          (quietZone + mx) * scale,
          (quietZone + my) * scale,
          scale,
          scale,
          0,
          0,
          0,
          255
        );
      }
    }
  }

  // Draw the three 7x7 finder patterns (TL, TR, BL) with crisp white separators.
  drawQrFinder(buf, size, size, quietZone * scale, quietZone * scale, scale);
  drawQrFinder(buf, size, size, (quietZone + modules - 7) * scale, quietZone * scale, scale);
  drawQrFinder(buf, size, size, quietZone * scale, (quietZone + modules - 7) * scale, scale);

  return { buf, width: size, height: size };
}

function makeDarkScreenshot(w = 64, h = 48) {
  const buf = createBuffer(w, h, 0x12, 0x14, 0x1a, 255);
  // Sidebar
  fillRect(buf, w, h, 0, 0, 12, h, 0x18, 0x1b, 0x24, 255);
  // Top bar
  fillRect(buf, w, h, 12, 0, w - 12, 6, 0x1e, 0x22, 0x2d, 255);
  // Colored accent buttons & subtle text bars
  fillRect(buf, w, h, 16, 12, 18, 5, 0x3b, 0x82, 0xf6, 255);
  fillRect(buf, w, h, 38, 12, 12, 5, 0x10, 0xb9, 0x81, 255);
  fillRect(buf, w, h, 16, 24, 40, 2, 0x9c, 0xa3, 0xaf, 255);
  fillRect(buf, w, h, 16, 30, 32, 2, 0x6b, 0x72, 0x80, 255);
  fillRect(buf, w, h, 16, 36, 36, 2, 0x6b, 0x72, 0x80, 255);
  return buf;
}

function makeWhiteMonoDiagram(w = 64, h = 48) {
  const buf = createBuffer(w, h, 255, 255, 255, 255);
  // Box 1 & Box 2 with connecting arrow line
  fillRect(buf, w, h, 8, 14, 16, 16, 0, 0, 0, 255);
  fillRect(buf, w, h, 10, 16, 12, 12, 255, 255, 255, 255);
  fillRect(buf, w, h, 24, 21, 16, 2, 0, 0, 0, 255);
  fillRect(buf, w, h, 40, 14, 16, 16, 0, 0, 0, 255);
  fillRect(buf, w, h, 42, 16, 12, 12, 255, 255, 255, 255);
  // Caption strokes
  fillRect(buf, w, h, 10, 36, 44, 2, 34, 34, 34, 255);
  return buf;
}

function makeWhiteMathFormula(w = 80, h = 32) {
  const buf = createBuffer(w, h, 255, 255, 255, 255);
  // Crisp thin black glyph-like strokes
  for (let x = 10; x < 70; x += 6) {
    fillRect(buf, w, h, x, 10, 2, 12, 15, 15, 15, 255);
    fillRect(buf, w, h, x, 15, 4, 2, 15, 15, 15, 255);
  }
  // Fraction bar
  fillRect(buf, w, h, 28, 16, 24, 1, 0, 0, 0, 255);
  return buf;
}

function makeWhiteFlatBarChart(w = 64, h = 48) {
  const buf = createBuffer(w, h, 255, 255, 255, 255);
  // Axes
  fillRect(buf, w, h, 8, 8, 1, 32, 40, 40, 40, 255);
  fillRect(buf, w, h, 8, 39, 48, 1, 40, 40, 40, 255);
  // 3 flat colored bars (~22% total area, vividRatio <= 0.35, whiteRatio >= 0.55)
  fillRect(buf, w, h, 14, 18, 9, 21, 0x25, 0x63, 0xeb, 255);
  fillRect(buf, w, h, 28, 12, 9, 27, 0x16, 0xa3, 0x4a, 255);
  fillRect(buf, w, h, 42, 23, 9, 16, 0xdc, 0x26, 0x26, 255);
  return buf;
}

function makeWhiteProductPhoto(w = 64, h = 64) {
  const buf = createBuffer(w, h, 255, 255, 255, 255);
  const rng = makeRng(777);
  // Complex textured colorful product centered inside white studio backdrop
  for (let y = 14; y < 50; y++) {
    for (let x = 14; x < 50; x++) {
      const u = (x - 14) / 36;
      const v = (y - 14) / 36;
      const r = Math.min(255, Math.max(0, Math.round(40 + u * 200 + (rng() - 0.5) * 45)));
      const g = Math.min(255, Math.max(0, Math.round(30 + v * 190 + (rng() - 0.5) * 45)));
      const b = Math.min(255, Math.max(0, Math.round(210 - u * 160 + (rng() - 0.5) * 45)));
      setPx(buf, w, x, y, r, g, b, 255);
    }
  }
  return buf;
}

function makeColorfulPhoto(w = 64, h = 48) {
  const buf = new Uint8ClampedArray(w * h * 4);
  const rng = makeRng(303);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      // Warm landscape: teal-blue upper sky, green-gold meadow lower half
      let r, g, b;
      if (v < 0.5) {
        r = Math.round(70 + v * 180 + (rng() - 0.5) * 18);
        g = Math.round(115 + v * 90 + (rng() - 0.5) * 18);
        b = Math.round(180 - v * 60 + (rng() - 0.5) * 18);
      } else {
        const wv = (v - 0.5) * 2;
        r = Math.round(80 + u * 110 + (rng() - 0.5) * 22);
        g = Math.round(130 - wv * 40 + (rng() - 0.5) * 22);
        b = Math.round(50 + wv * 30 + (rng() - 0.5) * 22);
      }
      setPx(
        buf,
        w,
        x,
        y,
        Math.max(0, Math.min(255, r)),
        Math.max(0, Math.min(255, g)),
        Math.max(0, Math.min(255, b)),
        255
      );
    }
  }
  return buf;
}

function makeHighKeySkyPhoto(w = 64, h = 48) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const cloud = Math.sin(x * 0.25) * Math.cos(y * 0.3) * 12;
      const r = Math.min(255, Math.max(0, Math.round(192 + v * 58 + cloud)));
      const g = Math.min(255, Math.max(0, Math.round(212 + v * 40 + cloud)));
      const b = Math.min(255, Math.max(0, Math.round(238 + v * 17)));
      setPx(buf, w, x, y, r, g, b, 255);
    }
  }
  return buf;
}

function makeNightPhoto(w = 64, h = 48) {
  const buf = createBuffer(w, h, 8, 10, 22, 255);
  const rng = makeRng(909);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sky = y < 30;
      const r = sky ? 10 + Math.floor(rng() * 14) : 16 + Math.floor(rng() * 18);
      const g = sky ? 12 + Math.floor(rng() * 16) : 18 + Math.floor(rng() * 18);
      const b = sky ? 24 + Math.floor(rng() * 28) : 24 + Math.floor(rng() * 22);
      setPx(buf, w, x, y, r, g, b, 255);
    }
  }
  // Tiny streetlamps / stars
  setPx(buf, w, 12, 8, 255, 248, 210, 255);
  setPx(buf, w, 40, 6, 255, 248, 210, 255);
  fillRect(buf, w, h, 24, 34, 2, 2, 255, 190, 90, 255);
  fillRect(buf, w, h, 50, 35, 2, 2, 255, 190, 90, 255);
  return buf;
}

function makeWhiteTableDiagram(w = 84, h = 84) {
  const buf = createBuffer(w, h, 255, 255, 255, 255);
  // Regular grid/table lines — must NOT be tagged as QR code.
  for (let y = 12; y <= 72; y += 15) {
    fillRect(buf, w, h, 12, y, 60, 2, 0, 0, 0, 255);
  }
  for (let x = 12; x <= 72; x += 15) {
    fillRect(buf, w, h, x, 12, 2, 60, 0, 0, 0, 255);
  }
  return buf;
}

const IMAGE_CATEGORIES = [
  {
    name: "Dark UI screenshot (#12141a with accents)",
    make: () => ({ buf: makeDarkScreenshot(), w: 64, h: 48 }),
    expected: "none",
  },
  {
    name: "Night photo with tiny lights",
    make: () => ({ buf: makeNightPhoto(), w: 64, h: 48 }),
    expected: "none",
  },
  {
    name: "Dark badge/logo opaque (#1a1d24)",
    make: () => {
      const buf = createBuffer(48, 48, 0x1a, 0x1d, 0x24, 255);
      fillRect(buf, 48, 48, 12, 12, 24, 24, 0xe5, 0xe7, 0xeb, 255);
      return { buf, w: 48, h: 48 };
    },
    expected: "none",
  },
  {
    name: "Rich colorful landscape photo",
    make: () => ({ buf: makeColorfulPhoto(), w: 64, h: 48 }),
    expected: "none",
  },
  {
    name: "High-key bright sky photo (meanLuma > 0.80)",
    make: () => ({ buf: makeHighKeySkyPhoto(), w: 64, h: 48 }),
    expected: "dim-bright",
  },
  {
    name: "Opaque white-bg monochrome line-art diagram",
    make: () => ({ buf: makeWhiteMonoDiagram(), w: 64, h: 48 }),
    expected: "invert-diagram",
  },
  {
    name: "Opaque white-bg math formula",
    make: () => ({ buf: makeWhiteMathFormula(), w: 80, h: 32 }),
    expected: "invert-diagram",
  },
  {
    name: "Opaque white-bg flat 3-color bar chart",
    make: () => ({ buf: makeWhiteFlatBarChart(), w: 64, h: 48 }),
    expected: "invert-diagram",
  },
  {
    name: "Opaque white-bg complex colorful product photo",
    make: () => ({ buf: makeWhiteProductPhoto(), w: 64, h: 64 }),
    expected: "dim-bright",
  },
  {
    name: "Opaque white-bg QR code (3 real 7x7 finder patterns)",
    make: () => {
      const qr = makeQrCode(21, 4, 4, 101);
      return { buf: qr.buf, w: qr.width, h: qr.height };
    },
    expected: "qr-preserve",
  },
  {
    name: "QR code via alt/src hint (even without finder check)",
    make: () => ({
      buf: makeWhiteMonoDiagram(64, 64),
      w: 64,
      h: 64,
      hints: { alt: "Scan QR code for 2FA setup", src: "https://example.com/totp_img.png" },
    }),
    expected: "qr-preserve",
  },
  {
    name: "Opaque white-bg table/grid (NOT QR)",
    make: () => ({ buf: makeWhiteTableDiagram(), w: 84, h: 84 }),
    expected: "invert-diagram",
  },
  {
    name: "Transparent PNG with black monochrome logo",
    make: () => {
      const buf = createBuffer(48, 48, 0, 0, 0, 0);
      fillRect(buf, 48, 48, 12, 12, 24, 24, 12, 12, 12, 255);
      fillRect(buf, 48, 48, 16, 16, 16, 16, 0, 0, 0, 0);
      return { buf, w: 48, h: 48 };
    },
    expected: "invert-mono",
  },
  {
    name: "Transparent PNG with white monochrome logo",
    make: () => {
      const buf = createBuffer(48, 48, 0, 0, 0, 0);
      fillRect(buf, 48, 48, 12, 12, 24, 24, 250, 250, 250, 255);
      fillRect(buf, 48, 48, 16, 16, 16, 16, 0, 0, 0, 0);
      return { buf, w: 48, h: 48 };
    },
    expected: "none",
  },
  {
    name: "Transparent PNG with colorful icon/sticker",
    make: () => {
      const buf = createBuffer(48, 48, 0, 0, 0, 0);
      fillRect(buf, 48, 48, 10, 10, 14, 28, 0xef, 0x44, 0x44, 255);
      fillRect(buf, 48, 48, 24, 10, 14, 28, 0x3b, 0x82, 0xf6, 255);
      fillRect(buf, 48, 48, 14, 16, 20, 8, 0xfa, 0xcc, 0x15, 255);
      return { buf, w: 48, h: 48 };
    },
    expected: "none",
  },
  {
    name: "Transparent dark colorful badge (subtle halo)",
    make: () => {
      const buf = createBuffer(48, 48, 0, 0, 0, 0);
      // Dark navy/indigo shape: darkRatio > 0.65, meanLuma < 0.22, vivid/chromatic >= 0.45
      fillRect(buf, 48, 48, 8, 8, 32, 32, 15, 20, 95, 255);
      fillRect(buf, 48, 48, 18, 18, 12, 12, 80, 10, 120, 255);
      return { buf, w: 48, h: 48 };
    },
    expected: "halo",
  },
  {
    name: "Solid white 10x10 spacer",
    make: () => ({ buf: createBuffer(10, 10, 255, 255, 255, 255), w: 10, h: 10 }),
    expected: "dim-surface",
  },
  {
    name: "Solid dark 10x10 spacer",
    make: () => ({ buf: createBuffer(10, 10, 20, 22, 28, 255), w: 10, h: 10 }),
    expected: "none",
  },
  {
    name: "1x1 tracking pixel (white)",
    make: () => ({ buf: createBuffer(1, 1, 255, 255, 255, 255), w: 1, h: 1 }),
    expected: "none",
  },
  {
    name: "Fully transparent 32x32 image",
    make: () => ({ buf: createBuffer(32, 32, 0, 0, 0, 0), w: 32, h: 32 }),
    expected: "none",
  },
  {
    name: "Brave-style ±2 LSB noise on dark screenshot",
    make: () => ({ buf: addLsbNoise(makeDarkScreenshot(), 2, 11), w: 64, h: 48 }),
    expected: "none",
  },
  {
    name: "Brave-style ±2 LSB noise on white diagram",
    make: () => ({ buf: addLsbNoise(makeWhiteMonoDiagram(), 2, 22), w: 64, h: 48 }),
    expected: "invert-diagram",
  },
  {
    name: "Brave-style ±2 LSB noise on QR code",
    make: () => {
      const qr = makeQrCode(21, 4, 4, 101);
      return { buf: addLsbNoise(qr.buf, 2, 33), w: qr.width, h: qr.height };
    },
    expected: "qr-preserve",
  },
  {
    name: "Brave-style ±2 LSB noise on solid white spacer",
    make: () => ({ buf: addLsbNoise(createBuffer(10, 10, 255, 255, 255, 255), 2, 44), w: 10, h: 10 }),
    expected: "dim-surface",
  },
];

test("module exports and constants", () => {
  assert.equal(SAMPLE_MAX, 32);
  assert.equal(QR_SAMPLE, 128);
  assert.equal(globalThis.__SuperLevelsDark.media, media);
  assert.equal(typeof detectQrFinderPattern, "function");
  assert.equal(typeof classifyPixels, "function");
  assert.equal(typeof classifySvgMarkup, "function");
  assert.equal(typeof media.isCanvasFarbled, "function");
  assert.equal(typeof processMediaElement, "function");
  assert.equal(typeof processMediaInRoot, "function");
  assert.equal(typeof clearMediaInRoot, "function");
});

for (const tc of IMAGE_CATEGORIES) {
  test(`classifyPixels: ${tc.name} -> ${tc.expected}`, () => {
    const { buf, w, h, hints } = tc.make();
    const res = classifyPixels(buf, w, h, hints);
    assert.equal(
      res.action,
      tc.expected,
      `Expected ${tc.expected} but got ${res.action} (reason: ${res.reason}, features: ${JSON.stringify(res.features)})`
    );
    assert.equal(typeof res.reason, "string");
    assert.ok(res.features && typeof res.features === "object");
  });
}

test("classifyPixels: features contract completeness", () => {
  const res = classifyPixels(makeWhiteMonoDiagram(), 64, 48);
  const required = [
    "transRatio",
    "darkRatio",
    "lightRatio",
    "whiteRatio",
    "fgLightRatio",
    "meanLuma",
    "p90Luma",
    "minLuma",
    "maxLuma",
    "borderWhiteRatio",
    "borderDarkRatio",
    "borderUniformity",
    "colorBuckets",
    "grayBuckets",
    "centerBuckets",
    "isColorful",
    "chromaticRatio",
    "vividRatio",
    "bimodalScore",
    "isSolid",
  ];
  for (const key of required) {
    assert.ok(key in res.features, `Missing feature: ${key}`);
  }
});

test("detectQrFinderPattern: detects real QR codes and rejects non-QR images", () => {
  const qrV1 = makeQrCode(21, 4, 4, 1);
  assert.equal(detectQrFinderPattern(qrV1.buf, qrV1.width, qrV1.height), true);

  const qrTight = makeQrCode(21, 3, 0, 2);
  assert.equal(detectQrFinderPattern(qrTight.buf, qrTight.width, qrTight.height), true);

  const qrV2Noisy = makeQrCode(25, 4, 4, 3);
  assert.equal(
    detectQrFinderPattern(addLsbNoise(qrV2Noisy.buf, 8, 9), qrV2Noisy.width, qrV2Noisy.height),
    true
  );

  assert.equal(detectQrFinderPattern(makeWhiteTableDiagram(), 84, 84), false);
  assert.equal(detectQrFinderPattern(makeWhiteMonoDiagram(), 64, 48), false);
  assert.equal(detectQrFinderPattern(createBuffer(64, 64, 255, 255, 255, 255), 64, 64), false);
  assert.equal(detectQrFinderPattern(makeDarkScreenshot(), 64, 48), false);
});

test("classifyPixels: respects hints.qrChecked and hints.qrDetected", () => {
  const qr = makeQrCode(21, 4, 4, 101);
  const skipped = classifyPixels(qr.buf, qr.width, qr.height, { qrChecked: true });
  assert.equal(skipped.action, "invert-diagram");

  const forced = classifyPixels(makeWhiteMonoDiagram(), 64, 48, {
    qrChecked: true,
    qrDetected: true,
  });
  assert.equal(forced.action, "qr-preserve");
});

test("classifySvgMarkup: black icon, white icon, currentColor, multi-color, white-bg chart, data URLs", () => {
  const blackIcon = '<svg viewBox="0 0 24 24"><path fill="#111111" d="M2 2h20v20H2z"/></svg>';
  assert.equal(classifySvgMarkup(blackIcon).action, "invert-mono");

  const implicitBlackIcon = '<svg viewBox="0 0 24 24"><path d="M2 2h20v20H2z"/></svg>';
  assert.equal(classifySvgMarkup(implicitBlackIcon).action, "invert-mono");

  const whiteIcon = '<svg viewBox="0 0 24 24"><path fill="#ffffff" d="M2 2h20v20H2z"/></svg>';
  assert.equal(classifySvgMarkup(whiteIcon).action, "none");

  const currentColorIcon =
    '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M2 2h20v20H2z"/></svg>';
  assert.equal(classifySvgMarkup(currentColorIcon).action, "none");

  const multiColorSvg =
    '<svg viewBox="0 0 24 24"><circle cx="8" cy="12" r="6" fill="#e11d48"/><circle cx="16" cy="12" r="6" fill="#2563eb"/></svg>';
  assert.equal(classifySvgMarkup(multiColorSvg).action, "none");

  const chartSvg =
    '<svg viewBox="0 0 400 300"><rect width="400" height="300" fill="#fff"/>' +
    '<line x1="20" y1="280" x2="380" y2="280" stroke="#333"/>' +
    '<rect x="60" y="100" width="40" height="180" fill="#2563eb"/>' +
    '<rect x="120" y="150" width="40" height="130" fill="#16a34a"/>' +
    '<text x="60" y="295" fill="#111">Q1</text></svg>';
  assert.equal(classifySvgMarkup(chartSvg).action, "invert-diagram");

  const urlEncoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(blackIcon)}`;
  assert.equal(classifySvgMarkup(urlEncoded).action, "invert-mono");

  const b64 = `data:image/svg+xml;base64,${Buffer.from(whiteIcon, "utf8").toString("base64")}`;
  assert.equal(classifySvgMarkup(b64).action, "none");
});

test("processMediaElement & clearMediaInRoot: never touches <picture>/<video> and clears attrs cleanly", () => {
  function makeMockEl(tag, attrs = {}) {
    const map = new Map(Object.entries(attrs));
    return {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: attrs.id || "",
      style: {},
      className: attrs.class || "",
      childElementCount: 0,
      textContent: "",
      getAttribute: (k) => (map.has(k) ? map.get(k) : null),
      setAttribute: (k, v) => map.set(k, String(v)),
      removeAttribute: (k) => map.delete(k),
      hasAttribute: (k) => map.has(k),
      querySelectorAll: () => [],
      closest: () => null,
    };
  }

  const pic = makeMockEl("picture", { "data-sl-media": "invert-diagram" });
  const vid = makeMockEl("video", { "data-sl-media": "dim-bright" });
  assert.equal(processMediaElement(pic), null);
  assert.equal(pic.hasAttribute("data-sl-media"), false);
  assert.equal(processMediaElement(vid), null);
  assert.equal(vid.hasAttribute("data-sl-media"), false);

  const svgChild = makeMockEl("path", { "data-sl-svg-fg": "1", "data-sl-svg-stroke": "1" });
  const root = makeMockEl("div", { "data-sl-media": "invert-mono" });
  root.querySelectorAll = () => [svgChild];
  clearMediaInRoot(root);
  assert.equal(root.hasAttribute("data-sl-media"), false);
  assert.equal(svgChild.hasAttribute("data-sl-svg-fg"), false);
  assert.equal(svgChild.hasAttribute("data-sl-svg-stroke"), false);

  // SVG data-URI img classification without a real canvas
  const svgImg = makeMockEl("img");
  svgImg.complete = true;
  svgImg.naturalWidth = 24;
  svgImg.naturalHeight = 24;
  svgImg.src = `data:image/svg+xml,${encodeURIComponent('<svg viewBox="0 0 24 24"><path fill="#000" d="M0 0h24v24z"/></svg>')}`;
  const container = makeMockEl("div");
  container.querySelectorAll = (sel) => (sel.includes("img") ? [svgImg] : []);
  processMediaInRoot(container);
  assert.equal(svgImg.getAttribute("data-sl-media"), "invert-mono");
});

test("classifySvgMarkup: dark-backdrop SVG is never inverted", () => {
  const darkSvg = '<svg viewBox="0 0 200 120"><rect width="200" height="120" fill="#12141a"/><rect x="12" y="12" width="60" height="20" fill="#2563eb"/><text x="16" y="60" fill="#e5e7eb">Dark UI</text></svg>';
  const res = classifySvgMarkup(darkSvg);
  assert.equal(res.action, "none");
  assert.equal(res.reason, "svg-dark-backdrop");
});

test("classifySvgMarkup: ReDoS-safe linear stripping on unclosed comments and defs", () => {
  const evilComments = "<svg>" + "<!--".repeat(20000) + "<path fill='#000'/></svg>";
  const t0 = performance.now();
  const r1 = classifySvgMarkup(evilComments);
  const dt1 = performance.now() - t0;
  assert.ok(dt1 < 100, `Unclosed comments took ${dt1.toFixed(1)}ms (ReDoS!)`);
  assert.equal(r1.action, "none");

  const evilDefs = "<svg>" + "<defs>".repeat(15000) + "</svg>";
  const t1 = performance.now();
  const r2 = classifySvgMarkup(evilDefs);
  const dt2 = performance.now() - t1;
  assert.ok(dt2 < 100, `Unclosed defs took ${dt2.toFixed(1)}ms (ReDoS!)`);
  assert.equal(r2.action, "none");
});

test("classifyPixels: monochrome white-bg avatar/identicon is preserved (never inverted)", () => {
  const buf = new Uint8ClampedArray(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const idx = (y * 32 + x) * 4;
      const isInk = x >= 10 && x <= 21 && y >= 10 && y <= 21 && (x + y) % 2 === 0;
      const v = isInk ? 20 : 255;
      buf[idx] = v;
      buf[idx + 1] = v;
      buf[idx + 2] = v;
      buf[idx + 3] = 255;
    }
  }
  const normal = classifyPixels(buf, 32, 32, { naturalWidth: 64, naturalHeight: 64, src: "diagram.png" });
  assert.equal(normal.action, "invert-diagram");

  const avatar = classifyPixels(buf, 32, 32, {
    naturalWidth: 64,
    naturalHeight: 64,
    src: "https://avatars.githubusercontent.com/u/306482",
    className: "avatar circle",
  });
  assert.equal(avatar.action, "none");
  assert.equal(avatar.reason, "avatar-preserve");
});

test("classifyPixels: smooth grayscale studio product photo on white stays dim-bright (never inverted)", () => {
  const buf = new Uint8ClampedArray(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const idx = (y * 32 + x) * 4;
      const inProduct = x >= 8 && x <= 23 && y >= 10 && y <= 21;
      // Smooth metallic silver shading across many gray buckets (like a studio aluminum product shot)
      const v = inProduct ? Math.round(60 + ((x - 8) / 15) * 165) : 255;
      buf[idx] = v;
      buf[idx + 1] = v;
      buf[idx + 2] = v;
      buf[idx + 3] = 255;
    }
  }
  const res = classifyPixels(buf, 32, 32, { naturalWidth: 400, naturalHeight: 400, src: "product.jpg" });
  assert.equal(res.action, "dim-bright");
});

test("processInlineSvg: lifts dark-navy wordmark (#0A2540) while preserving vibrant accent (#556CD6)", () => {
  const makePath = (fill) => {
    const attrs = new Map([["fill", fill]]);
    return {
      tagName: "path",
      style: {},
      parentElement: null,
      closest: () => null,
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
    };
  };
  const pWord = makePath("#0A2540");
  const pAccent = makePath("#556CD6");
  const svgAttrs = new Map([["viewBox", "0 0 120 25"]]);
  const svg = {
    nodeType: 1,
    id: "",
    tagName: "svg",
    style: {},
    parentElement: null,
    closest: () => null,
    getAttribute: (k) => (svgAttrs.has(k) ? svgAttrs.get(k) : null),
    setAttribute: (k, v) => svgAttrs.set(k, String(v)),
    removeAttribute: (k) => svgAttrs.delete(k),
    querySelectorAll: (sel) => (sel.includes("path") ? [pWord, pAccent] : []),
  };
  pWord.parentElement = svg;
  pAccent.parentElement = svg;

  const res = media.processMediaElement(svg, { assumeDark: true });
  assert.equal(res.action, "invert-mono");
  assert.equal(pWord.getAttribute("data-sl-svg-fg"), "1");
  assert.equal(pAccent.getAttribute("data-sl-svg-fg"), null);
});

test("classifySvgMarkup handles <g> fill inheritance, self-closing <defs/>, transparent hit-boxes & 1:1 dark/light badges", () => {
  assert.equal(
    media.classifySvgMarkup('<svg viewBox="0 0 24 24"><g fill="#fff"><path d="M0 0h24"/></g></svg>').action,
    "none"
  );
  assert.equal(
    media.classifySvgMarkup('<svg viewBox="0 0 24 24"><defs/><path fill="#000" d="M0 0h24"/></svg>').action,
    "invert-mono"
  );
  const hitBox = media.classifySvgMarkup(
    '<svg viewBox="0 0 24 24"><rect width="24" height="24" fill="#fff" fill-opacity="0"/><path fill="#fff" d="M2 2h20"/></svg>'
  );
  assert.equal(hitBox.action, "none");
  const badge = media.classifySvgMarkup(
    '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#111"/><path d="M6 12l4 4 8-8" stroke="#fff"/></svg>'
  );
  assert.equal(badge.action, "none");
});

test("processInlineSvg avoids double-counting fill-opacity, preserves CSS fill none/url, and lifts inheritedDarkStroke in diagrams", () => {
  const origGcs = globalThis.getComputedStyle;
  function makeSvgEl(tag, attrs = {}, parent = null) {
    const map = new Map(Object.entries(attrs));
    return {
      nodeType: 1,
      id: "",
      tagName: tag,
      style: {},
      parentElement: parent,
      closest: () => null,
      getAttribute: (k) => (map.has(k) ? map.get(k) : null),
      setAttribute: (k, v) => map.set(k, String(v)),
      removeAttribute: (k) => map.delete(k),
      querySelectorAll: () => [],
    };
  }

  try {
    // 1. Opacity attribute + matching computed opacity must not be squared (0.2 * 0.2 = 0.04)
    const opSvg = makeSvgEl("svg", { viewBox: "0 0 24 24" });
    const opPath = makeSvgEl("path", { d: "M0 0h24", "fill-opacity": "0.2" }, opSvg);
    opSvg.querySelectorAll = (sel) => (sel.includes("path") ? [opPath] : []);
    globalThis.getComputedStyle = (el) => {
      if (el === opPath) return { display: "inline", visibility: "visible", opacity: "1", fillOpacity: "0.2", strokeOpacity: "1", fill: "rgb(0, 0, 0)", stroke: "none" };
      return { backgroundColor: "rgb(20, 21, 25)" };
    };
    const opRes = media.processMediaElement(opSvg, { assumeDark: true });
    assert.equal(opRes.action, "invert-mono");
    assert.equal(opPath.getAttribute("data-sl-svg-fg"), "1");

    // 2. CSS-defined fill: none / url(#paint) must not be marked data-sl-svg-fg
    const cssSvg = makeSvgEl("svg", { viewBox: "0 0 24 24" });
    const nonePath = makeSvgEl("path", { d: "M0 0h24" }, cssSvg);
    const gradPath = makeSvgEl("path", { d: "M0 0h24" }, cssSvg);
    cssSvg.querySelectorAll = (sel) => (sel.includes("path") ? [nonePath, gradPath] : []);
    globalThis.getComputedStyle = (el) => {
      if (el === nonePath) return { display: "inline", visibility: "visible", opacity: "1", fillOpacity: "1", strokeOpacity: "1", fill: "none", stroke: "none" };
      if (el === gradPath) return { display: "inline", visibility: "visible", opacity: "1", fillOpacity: "1", strokeOpacity: "1", fill: 'url("#paint")', stroke: "none" };
      return { backgroundColor: "rgb(20, 21, 25)" };
    };
    media.processMediaElement(cssSvg, { assumeDark: true });
    assert.equal(nonePath.getAttribute("data-sl-svg-fg"), null);
    assert.equal(gradPath.getAttribute("data-sl-svg-fg"), null);

    // 3. Diagram branch must lighten inheritedDarkStroke
    const chartSvg = makeSvgEl("svg", { viewBox: "0 0 100 100", stroke: "black", fill: "none" });
    const bgRect = makeSvgEl("rect", { width: "100", height: "100", fill: "#ffffff" }, chartSvg);
    const linePath = makeSvgEl("path", { d: "M0 50 L100 50" }, chartSvg);
    chartSvg.querySelectorAll = (sel) => (sel.includes("rect") ? [bgRect, linePath] : []);
    globalThis.getComputedStyle = () => ({ display: "inline", visibility: "visible", opacity: "1", fillOpacity: "1", strokeOpacity: "1", fill: "none", stroke: "rgb(0, 0, 0)" });
    const chartRes = media.processMediaElement(chartSvg, { assumeDark: true });
    assert.equal(chartRes.action, "invert-diagram");
    assert.equal(bgRect.getAttribute("data-sl-svg-bg"), "1");
    assert.equal(linePath.getAttribute("data-sl-svg-stroke"), "1");

    // 4. CSS-defined colored, hidden, or gradient stroke must override inheritedDarkStroke
    const cssStrokeSvg = makeSvgEl("svg", { viewBox: "0 0 100 100", stroke: "black", fill: "none" });
    const bgRect2 = makeSvgEl("rect", { width: "100", height: "100", fill: "#ffffff" }, cssStrokeSvg);
    const inheritedPath = makeSvgEl("path", { d: "M0 20 L100 20" }, cssStrokeSvg);
    const coloredPath = makeSvgEl("path", { d: "M0 40 L100 40" }, cssStrokeSvg);
    const hiddenPath = makeSvgEl("path", { d: "M0 60 L100 60" }, cssStrokeSvg);
    const gradStrokePath = makeSvgEl("path", { d: "M0 80 L100 80" }, cssStrokeSvg);
    cssStrokeSvg.querySelectorAll = (sel) =>
      sel.includes("rect") ? [bgRect2, inheritedPath, coloredPath, hiddenPath, gradStrokePath] : [];
    globalThis.getComputedStyle = (el) => {
      const base = { display: "inline", visibility: "visible", opacity: "1", fillOpacity: "1", strokeOpacity: "1", fill: "none" };
      if (el === coloredPath) return { ...base, stroke: "rgb(220, 38, 38)" };
      if (el === hiddenPath) return { ...base, stroke: "none" };
      if (el === gradStrokePath) return { ...base, stroke: 'url("#sgrad")' };
      return { ...base, stroke: "rgb(0, 0, 0)" };
    };
    const chartRes2 = media.processMediaElement(cssStrokeSvg, { assumeDark: true });
    assert.equal(chartRes2.action, "invert-diagram");
    assert.equal(inheritedPath.getAttribute("data-sl-svg-stroke"), "1");
    assert.equal(coloredPath.getAttribute("data-sl-svg-stroke"), null);
    assert.equal(hiddenPath.getAttribute("data-sl-svg-stroke"), null);
    assert.equal(gradStrokePath.getAttribute("data-sl-svg-stroke"), null);
  } finally {
    globalThis.getComputedStyle = origGcs;
  }
});

test("buildImageCacheKey separates avatar and QR hints from bare URLs", () => {
  const url = "https://cdn.example.com/asset.png";
  const plainKey = media.buildImageCacheKey(url, { alt: "architecture diagram", className: "doc-img" });
  const qrKey = media.buildImageCacheKey(url, { alt: "Scan QR code", className: "doc-img" });
  const avatarKey = media.buildImageCacheKey(url, { alt: "Jane Doe", className: "user-avatar" });
  const circularKey = media.buildImageCacheKey(url, { alt: "Jane Doe", isAvatar: true });

  assert.equal(plainKey, url);
  assert.notEqual(qrKey, plainKey);
  assert.notEqual(avatarKey, plainKey);
  assert.notEqual(qrKey, avatarKey);
  assert.equal(circularKey, avatarKey);
});

test("delayed image classification callback ignores stale result when hints change for same URL", async () => {
  const origChrome = globalThis.chrome;
  const origDoc = globalThis.document;
  const origGcs = globalThis.getComputedStyle;
  let resolveFirst;
  const attrs = new Map();

  try {
    globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };
    globalThis.getComputedStyle = () => ({ borderRadius: "0px" });
    globalThis.chrome = {
      runtime: {
        lastError: null,
        sendMessage: (_msg, cb) => {
          resolveFirst = () => cb({ ok: true, action: "invert-diagram", reason: "diagram" });
        },
      },
    };

    const img = {
      nodeType: 1,
      tagName: "IMG",
      complete: true,
      isConnected: true,
      naturalWidth: 200,
      naturalHeight: 200,
      src: "https://cdn.example.com/shared-hint-test.png",
      currentSrc: "https://cdn.example.com/shared-hint-test.png",
      className: "doc-img",
      getAttribute: (k) => (k === "alt" ? img._alt : attrs.get(k) || null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      _alt: "diagram",
    };

    media.processMediaElement(img);
    assert.equal(typeof resolveFirst, "function");

    // Simulate SPA reusing same <img> URL with updated QR/avatar hint and newer classification
    img._alt = "Scan QR code";
    img.setAttribute("data-sl-media", "qr-preserve");

    resolveFirst();
    await new Promise((r) => setImmediate(r));

    assert.equal(img.getAttribute("data-sl-media"), "qr-preserve", "stale callback must not overwrite newer hint classification");
  } finally {
    globalThis.chrome = origChrome;
    globalThis.document = origDoc;
    globalThis.getComputedStyle = origGcs;
  }
});

test("processMediaElement neutralizes darkening mix-blend-mode and background-blend-mode, and clearMediaInRoot cleans up", () => {
  const origGcs = globalThis.getComputedStyle;
  try {
    function makeEl(tag, parent = null) {
      const attrs = new Map();
      return {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        parentElement: parent,
        complete: false,
        naturalWidth: 0,
        naturalHeight: 0,
        className: "",
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => attrs.set(k, String(v)),
        removeAttribute: (k) => attrs.delete(k),
        hasAttribute: (k) => attrs.has(k),
        addEventListener: () => {},
        querySelectorAll: () => [],
      };
    }

    const wrapper = makeEl("div");
    const productImg = makeEl("img", wrapper);
    const screenImg = makeEl("img");
    const bgCard = makeEl("div");

    globalThis.getComputedStyle = (el) => {
      if (el === productImg) return { mixBlendMode: "darken", backgroundBlendMode: "normal" };
      if (el === wrapper) return { mixBlendMode: "multiply", backgroundBlendMode: "normal" };
      if (el === screenImg) return { mixBlendMode: "screen", backgroundBlendMode: "normal" };
      if (el === bgCard) return { mixBlendMode: "normal", backgroundBlendMode: "color-burn", backgroundImage: "none" };
      return { mixBlendMode: "normal", backgroundBlendMode: "normal" };
    };

    media.processMediaElement(productImg);
    media.processMediaElement(screenImg);
    media.processMediaElement(bgCard);

    assert.equal(productImg.getAttribute("data-sl-unblend"), "1");
    assert.equal(wrapper.getAttribute("data-sl-unblend"), "1");
    assert.equal(screenImg.hasAttribute("data-sl-unblend"), false);
    assert.equal(bgCard.getAttribute("data-sl-unblend-bg"), "1");

    const root = makeEl("div");
    root.querySelectorAll = () => [productImg, wrapper, bgCard];
    media.clearMediaInRoot(root);
    assert.equal(productImg.hasAttribute("data-sl-unblend"), false);
    assert.equal(wrapper.hasAttribute("data-sl-unblend"), false);
    assert.equal(bgCard.hasAttribute("data-sl-unblend-bg"), false);
  } finally {
    globalThis.getComputedStyle = origGcs;
  }
});
