/* SuperLevels Dark Mode — Media & SVG Classifier
 * Zero-dependency vanilla JS classifier for images, canvases, CSS backgrounds,
 * and inline SVGs. Protects already-dark media, photos, white logos, vivid
 * icons, product photos on white, and QR/barcodes from destructive inversion.
 */
(() => {
  "use strict";

  const SAMPLE_MAX = 32;
  const QR_SAMPLE = 128;

  const ALPHA_TRANSPARENT = 13; // a/255 < 0.05
  const ALPHA_OPAQUE_FOR_FG = 128; // a >= 128
  const LUMA_DARK = 0.35;
  const LUMA_LIGHT = 0.72;
  const LUMA_WHITE_BG = 0.88;
  const LUMA_MEAN_BRIGHT = 0.78;
  const LUMA_FG_LIGHT = 0.45;
  const CHROMA_GRAY = 12;
  const CHROMA_CHROMATIC = 22;
  const CHROMA_VIVID = 80;

  const URL_CACHE_MAX = 500;
  const ORIGIN_FAILURE_THRESHOLD = 16;
  const ORIGIN_FAILURE_TTL_MS = 10 * 60 * 1000;

  const QR_HINT_RE =
    /(?:^|[\W_])(qr|qrcode|qr[-_]?code|barcode|2fa|totp|otp|authenticator)(?:[\W_]|$)/i;
  const AVATAR_HINT_RE = /\b(avatar|gravatar|identicon|user-?avatar|profile-?pic)\b/i;

  const NAMED_COLORS = {
    black: [0, 0, 0, 1],
    white: [255, 255, 255, 1],
    red: [255, 0, 0, 1],
    green: [0, 128, 0, 1],
    blue: [0, 0, 255, 1],
    yellow: [255, 255, 0, 1],
    cyan: [0, 255, 255, 1],
    aqua: [0, 255, 255, 1],
    magenta: [255, 0, 255, 1],
    fuchsia: [255, 0, 255, 1],
    gray: [128, 128, 128, 1],
    grey: [128, 128, 128, 1],
    darkgray: [169, 169, 169, 1],
    darkgrey: [169, 169, 169, 1],
    lightgray: [211, 211, 211, 1],
    lightgrey: [211, 211, 211, 1],
    dimgray: [105, 105, 105, 1],
    dimgrey: [105, 105, 105, 1],
    silver: [192, 192, 192, 1],
    navy: [0, 0, 128, 1],
    teal: [0, 128, 128, 1],
    olive: [128, 128, 0, 1],
    maroon: [128, 0, 0, 1],
    purple: [128, 0, 128, 1],
    orange: [255, 165, 0, 1],
    pink: [255, 192, 203, 1],
    brown: [165, 42, 42, 1],
    gold: [255, 215, 0, 1],
    lime: [0, 255, 0, 1],
    indigo: [75, 0, 130, 1],
    violet: [238, 130, 238, 1],
    whitesmoke: [245, 245, 245, 1],
    ghostwhite: [248, 248, 255, 1],
    snow: [255, 250, 250, 1],
    ivory: [255, 255, 240, 1],
    linen: [250, 240, 230, 1],
    beige: [245, 245, 220, 1],
    aliceblue: [240, 248, 255, 1],
    transparent: [0, 0, 0, 0],
  };

  const SVG_SHAPE_SELECTOR =
    "path, circle, rect, line, polyline, polygon, ellipse, text, tspan";
  const SVG_SKIP_PARENT_SELECTOR = "defs, clipPath, mask, pattern, marker";

  const MEDIA_ATTRS = [
    "data-sl-media",
    "data-sl-unblend",
    "data-sl-unblend-bg",
    "data-sl-svg-bg",
    "data-sl-svg-fg",
    "data-sl-svg-stroke",
  ];

  const DARKENING_BLEND_RE = /\b(?:darken|multiply|color-burn|plus-darker)\b/i;

  // Reusable bucket arrays avoid GC pressure during classification.
  const colorBucketStamp = new Uint32Array(4096);
  const centerBucketStamp = new Uint32Array(4096);
  const borderBucketStamp = new Uint32Array(4096);
  const borderBucketCount = new Uint16Array(4096);
  const grayBucketStamp = new Uint32Array(16);
  const lumaHist = new Uint32Array(32);
  let bucketGen = 1;

  // Browser-side state (inert in Node).
  let cachedFarbleStatus = null;
  let sampleCanvas = null;
  let sampleCtx = null;
  let qrCanvas = null;
  let qrCtx = null;
  const urlCache = new Map();
  const inFlightBg = new Map();
  const originFailures = new Map();
  const loadListeners = typeof WeakSet !== "undefined" ? new WeakSet() : null;

  function nextGen() {
    bucketGen = (bucketGen + 1) >>> 0;
    if (bucketGen === 0) {
      colorBucketStamp.fill(0);
      centerBucketStamp.fill(0);
      borderBucketStamp.fill(0);
      grayBucketStamp.fill(0);
      bucketGen = 1;
    }
    return bucketGen;
  }

  function rgbLuma(r, g, b) {
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  function rgbChroma(r, g, b) {
    const max = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
    const min = r <= g ? (r <= b ? r : b) : g <= b ? g : b;
    return max - min;
  }

  function rgbHueBucket(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    if (delta === 0) return -1;
    let h;
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
    return Math.floor(h / 30) % 12;
  }

  function clampByte(n) {
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(255, Math.round(n)));
  }

  function hslToRgb(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const hp = (((h % 360) + 360) % 360) / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    let r = 0;
    let g = 0;
    let b = 0;
    if (hp < 1) {
      r = c;
      g = x;
    } else if (hp < 2) {
      r = x;
      g = c;
    } else if (hp < 3) {
      g = c;
      b = x;
    } else if (hp < 4) {
      g = x;
      b = c;
    } else if (hp < 5) {
      r = x;
      b = c;
    } else {
      r = c;
      b = x;
    }
    const m = l - c / 2;
    return [clampByte((r + m) * 255), clampByte((g + m) * 255), clampByte((b + m) * 255)];
  }

  function parseColorFallback(raw) {
    if (typeof raw !== "string") return null;
    const s = raw.trim().toLowerCase();
    if (!s || s === "none" || s === "inherit" || s === "initial" || s === "unset") {
      return null;
    }
    if (s === "currentcolor") return { r: 0, g: 0, b: 0, a: 1, currentColor: true };
    if (s.startsWith("url(")) return null;

    if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, s)) {
      const c = NAMED_COLORS[s];
      return { r: c[0], g: c[1], b: c[2], a: c[3] };
    }

    if (s[0] === "#") {
      const hex = s.slice(1);
      if (hex.length === 3 || hex.length === 4) {
        const r = parseInt(hex[0] + hex[0], 16);
        const g = parseInt(hex[1] + hex[1], 16);
        const b = parseInt(hex[2] + hex[2], 16);
        const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
        if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) {
          return null;
        }
        return { r, g, b, a };
      }
      if (hex.length === 6 || hex.length === 8) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
        if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) {
          return null;
        }
        return { r, g, b, a };
      }
      return null;
    }

    const rgbMatch = s.match(
      /^rgba?\(\s*([+-]?\d*\.?\d+%?)[,\s]+([+-]?\d*\.?\d+%?)[,\s]+([+-]?\d*\.?\d+%?)(?:\s*[,/]\s*([+-]?\d*\.?\d+%?))?\s*\)$/
    );
    if (rgbMatch) {
      const parseChan = (v) =>
        v.endsWith("%") ? clampByte((parseFloat(v) / 100) * 255) : clampByte(parseFloat(v));
      const aRaw = rgbMatch[4];
      const a =
        aRaw === undefined
          ? 1
          : aRaw.endsWith("%")
            ? Math.max(0, Math.min(1, parseFloat(aRaw) / 100))
            : Math.max(0, Math.min(1, parseFloat(aRaw)));
      return {
        r: parseChan(rgbMatch[1]),
        g: parseChan(rgbMatch[2]),
        b: parseChan(rgbMatch[3]),
        a,
      };
    }

    const hslMatch = s.match(
      /^hsla?\(\s*([+-]?\d*\.?\d+)(?:deg)?[,\s]+([+-]?\d*\.?\d+)%[,\s]+([+-]?\d*\.?\d+)%(?:\s*[,/]\s*([+-]?\d*\.?\d+%?))?\s*\)$/
    );
    if (hslMatch) {
      const h = parseFloat(hslMatch[1]);
      const sat = Math.max(0, Math.min(1, parseFloat(hslMatch[2]) / 100));
      const lit = Math.max(0, Math.min(1, parseFloat(hslMatch[3]) / 100));
      const aRaw = hslMatch[4];
      const a =
        aRaw === undefined
          ? 1
          : aRaw.endsWith("%")
            ? Math.max(0, Math.min(1, parseFloat(aRaw) / 100))
            : Math.max(0, Math.min(1, parseFloat(aRaw)));
      const [r, g, b] = hslToRgb(h, sat, lit);
      return { r, g, b, a };
    }

    return null;
  }

  function parseColor(raw) {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (trimmed.toLowerCase() === "currentcolor") {
      return { r: 0, g: 0, b: 0, a: 1, currentColor: true };
    }
    const ext =
      typeof globalThis !== "undefined" &&
      globalThis.__SuperLevelsDark &&
      globalThis.__SuperLevelsDark.color &&
      globalThis.__SuperLevelsDark.color.parseColor;
    if (typeof ext === "function") {
      try {
        const parsed = ext(trimmed);
        if (
          parsed &&
          typeof parsed.r === "number" &&
          typeof parsed.g === "number" &&
          typeof parsed.b === "number"
        ) {
          return {
            r: parsed.r,
            g: parsed.g,
            b: parsed.b,
            a: typeof parsed.a === "number" ? parsed.a : 1,
          };
        }
      } catch (_) {
        // Fall through to built-in parser.
      }
    }
    return parseColorFallback(trimmed);
  }

  /* Checks whether 5 consecutive runs [d1, l1, d2, l2, d3] match 1:1:3:1:1
   * within ±40% per module. Returns module size (> 0) or 0 if no match.
   */
  function matchQrRatio(r0, r1, r2, r3, r4, maxUnit) {
    const total = r0 + r1 + r2 + r3 + r4;
    if (total < 7) return 0;
    const unit = total / 7;
    if (unit > maxUnit) return 0;
    const tol = unit * 0.4;
    if (
      Math.abs(r0 - unit) <= tol &&
      Math.abs(r1 - unit) <= tol &&
      Math.abs(r2 - 3 * unit) <= 3 * tol &&
      Math.abs(r3 - unit) <= tol &&
      Math.abs(r4 - unit) <= tol
    ) {
      return unit;
    }
    return 0;
  }

  /* Verifies a 1:1:3:1:1 dark-light-dark-light-dark vertical sequence centered
   * around (cx, cy) with module size consistent with horizontal unit.
   */
  function verifyVerticalFinder(bits, width, height, cx, cy, hUnit, maxUnit) {
    const startIdx = cy * width + cx;
    if (bits[startIdx] !== 1) return false;

    let y = cy;
    let c2 = 0;
    while (y >= 0 && bits[y * width + cx] === 1) {
      c2++;
      y--;
    }
    if (y < 0) return false;
    let c1 = 0;
    while (y >= 0 && bits[y * width + cx] === 0) {
      c1++;
      y--;
    }
    if (y < 0) return false;
    let c0 = 0;
    while (y >= 0 && bits[y * width + cx] === 1) {
      c0++;
      y--;
    }
    if (c0 === 0 || c1 === 0) return false;

    y = cy + 1;
    while (y < height && bits[y * width + cx] === 1) {
      c2++;
      y++;
    }
    if (y >= height) return false;
    let c3 = 0;
    while (y < height && bits[y * width + cx] === 0) {
      c3++;
      y++;
    }
    if (y >= height) return false;
    let c4 = 0;
    while (y < height && bits[y * width + cx] === 1) {
      c4++;
      y++;
    }
    if (c3 === 0 || c4 === 0) return false;

    const vUnit = matchQrRatio(c0, c1, c2, c3, c4, maxUnit);
    if (vUnit === 0) return false;
    const ratio = vUnit / hUnit;
    return ratio >= 0.55 && ratio <= 1.8;
  }

  /* Detects QR finder patterns (1:1:3:1:1 dark-light-dark-light-dark in both
   * horizontal and vertical directions) in at least 2 distinct corner quadrants
   * (top-left, top-right, bottom-left).
   */
  function detectQrFinderPattern(rgba, width, height) {
    if (!rgba || width < 21 || height < 21 || rgba.length < width * height * 4) {
      return false;
    }

    const totalPx = width * height;
    let minLuma = 1;
    let maxLuma = 0;
    for (let i = 0; i < totalPx; i++) {
      const idx = i * 4;
      const a = rgba[idx + 3];
      const l = a < ALPHA_OPAQUE_FOR_FG ? 1 : rgbLuma(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
      if (l < minLuma) minLuma = l;
      if (l > maxLuma) maxLuma = l;
    }
    if (maxLuma - minLuma < 0.3) return false;
    const threshold = (minLuma + maxLuma) * 0.5;

    const bits = new Uint8Array(totalPx);
    for (let i = 0; i < totalPx; i++) {
      const idx = i * 4;
      const a = rgba[idx + 3];
      if (a < ALPHA_OPAQUE_FOR_FG) {
        bits[i] = 0;
      } else {
        bits[i] = rgbLuma(rgba[idx], rgba[idx + 1], rgba[idx + 2]) < threshold ? 1 : 0;
      }
    }

    const maxUnit = Math.min(width, height) / 12;
    const halfW = width * 0.5;
    const halfH = height * 0.5;
    let quadrantMask = 0; // bit 0: TL, bit 1: TR, bit 2: BL

    const step = Math.max(1, Math.floor(height / 64));
    for (let y = 0; y < height; y += step) {
      const rowOff = y * width;
      // Skip bottom-right band only if we already checked top & left, wait:
      // still fast to scan all rows in TL/TR/BL; skip x >= halfW when y >= halfH.
      const xLimit = y >= halfH ? Math.ceil(halfW) : width;

      // Rolling 5-run buffer: D, L, D, L, D
      const runs = [0, 0, 0, 0, 0];
      let state = 0; // 0:D, 1:L, 2:D, 3:L, 4:D
      let curColor = bits[rowOff];
      let curStart = 0;
      let started = false;

      if (curColor === 1) {
        started = true;
        state = 0;
      }

      for (let x = 0; x <= xLimit; x++) {
        const bit = x < xLimit ? bits[rowOff + x] : -1;
        if (bit === curColor) continue;

        const runLen = x - curStart;
        if (started) {
          runs[state] = runLen;
          if (state === 4 && curColor === 1) {
            const hUnit = matchQrRatio(runs[0], runs[1], runs[2], runs[3], runs[4], maxUnit);
            if (hUnit > 0) {
              const cx = Math.floor(x - runs[4] - runs[3] - runs[2] * 0.5);
              if (
                cx >= 0 &&
                cx < width &&
                verifyVerticalFinder(bits, width, height, cx, y, hUnit, maxUnit)
              ) {
                if (cx < halfW && y < halfH) quadrantMask |= 1;
                else if (cx >= halfW && y < halfH) quadrantMask |= 2;
                else if (cx < halfW && y >= halfH) quadrantMask |= 4;
                const count =
                  (quadrantMask & 1) + ((quadrantMask >> 1) & 1) + ((quadrantMask >> 2) & 1);
                if (count >= 2) return true;
              }
            }
            // Shift left by 2 runs so trailing D becomes new runs[2] after next L.
            runs[0] = runs[2];
            runs[1] = runs[3];
            runs[2] = runs[4];
            runs[3] = 0;
            runs[4] = 0;
            state = 3;
          } else {
            state++;
          }
        } else if (bit === 1) {
          started = true;
          state = 0;
        }

        curColor = bit;
        curStart = x;
      }
    }

    const found =
      (quadrantMask & 1) + ((quadrantMask >> 1) & 1) + ((quadrantMask >> 2) & 1);
    return found >= 2;
  }

  function makeEmptyFeatures() {
    return {
      transRatio: 0,
      darkRatio: 0,
      lightRatio: 0,
      whiteRatio: 0,
      fgLightRatio: 0,
      meanLuma: 0,
      p90Luma: 0,
      minLuma: 0,
      maxLuma: 0,
      borderWhiteRatio: 0,
      borderDarkRatio: 0,
      borderUniformity: 0,
      colorBuckets: 0,
      grayBuckets: 0,
      centerBuckets: 0,
      isColorful: false,
      chromaticRatio: 0,
      vividRatio: 0,
      bimodalScore: 0,
      isSolid: false,
    };
  }

  function classifyPixels(rgba, width, height, hints) {
    const h = hints || {};
    const nw = Number(h.naturalWidth) > 0 ? Number(h.naturalWidth) : width;
    const nh = Number(h.naturalHeight) > 0 ? Number(h.naturalHeight) : height;

    if (!rgba || width <= 0 || height <= 0 || rgba.length < width * height * 4) {
      return { action: "none", reason: "degenerate", features: makeEmptyFeatures() };
    }

    const total = width * height;
    const cx0 = Math.floor(width * 0.2);
    const cx1 = Math.ceil(width * 0.8);
    const cy0 = Math.floor(height * 0.2);
    const cy1 = Math.ceil(height * 0.8);

    const gen = nextGen();
    lumaHist.fill(0);

    let opaque = 0;
    let fgOpaque = 0;
    let fgLightCount = 0;
    let darkCount = 0;
    let lightCount = 0;
    let whiteCount = 0;
    let bimodalCount = 0;
    let colorfulCount = 0;
    let chromaticCount = 0;
    let vividCount = 0;
    let sumLuma = 0;
    let minLuma = 1;
    let maxLuma = 0;

    let borderTotal = 0;
    let borderOpaque = 0;
    let borderWhite = 0;
    let borderDark = 0;
    let maxBorderBucket = 0;

    let uniqueColorBuckets = 0;
    let uniqueGrayBuckets = 0;
    let uniqueCenterBuckets = 0;

    for (let y = 0; y < height; y++) {
      const isBorderY = y === 0 || y === height - 1;
      const isCenterY = y >= cy0 && y < cy1;
      const rowOff = y * width;

      for (let x = 0; x < width; x++) {
        const isBorder = isBorderY || x === 0 || x === width - 1;
        const idx = (rowOff + x) * 4;
        const a = rgba[idx + 3];

        if (isBorder) borderTotal++;
        if (a < ALPHA_TRANSPARENT) continue;

        const r = rgba[idx];
        const g = rgba[idx + 1];
        const b = rgba[idx + 2];
        const luma = rgbLuma(r, g, b);
        const chroma = rgbChroma(r, g, b);

        opaque++;
        sumLuma += luma;
        if (luma < minLuma) minLuma = luma;
        if (luma > maxLuma) maxLuma = luma;
        const histBin = luma >= 1 ? 31 : (luma * 32) | 0;
        lumaHist[histBin]++;

        if (luma < LUMA_DARK) darkCount++;
        if (luma > LUMA_LIGHT) lightCount++;
        if (luma > LUMA_WHITE_BG) whiteCount++;
        if (luma < 0.25 || luma > 0.8) bimodalCount++;

        if (a >= ALPHA_OPAQUE_FOR_FG) {
          fgOpaque++;
          if (luma >= LUMA_FG_LIGHT) fgLightCount++;
        }

        if (chroma > CHROMA_GRAY) colorfulCount++;
        if (chroma >= CHROMA_CHROMATIC) chromaticCount++;
        if (chroma >= CHROMA_VIVID) vividCount++;

        const colorKey = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        if (colorBucketStamp[colorKey] !== gen) {
          colorBucketStamp[colorKey] = gen;
          uniqueColorBuckets++;
        }

        const grayKey = luma >= 1 ? 15 : (luma * 16) | 0;
        if (grayBucketStamp[grayKey] !== gen) {
          grayBucketStamp[grayKey] = gen;
          uniqueGrayBuckets++;
        }

        if (isCenterY && x >= cx0 && x < cx1) {
          if (centerBucketStamp[colorKey] !== gen) {
            centerBucketStamp[colorKey] = gen;
            uniqueCenterBuckets++;
          }
        }

        if (isBorder) {
          borderOpaque++;
          if (luma > LUMA_WHITE_BG) borderWhite++;
          if (luma < LUMA_DARK) borderDark++;
          if (borderBucketStamp[colorKey] !== gen) {
            borderBucketStamp[colorKey] = gen;
            borderBucketCount[colorKey] = 1;
          } else {
            borderBucketCount[colorKey]++;
          }
          if (borderBucketCount[colorKey] > maxBorderBucket) {
            maxBorderBucket = borderBucketCount[colorKey];
          }
        }
      }
    }

    if (opaque === 0 || nw <= 2 || nh <= 2) {
      return { action: "none", reason: "degenerate", features: makeEmptyFeatures() };
    }

    // 90th-percentile luma from 32-bin histogram.
    const target90 = opaque * 0.9;
    let cum = 0;
    let p90Luma = 1;
    for (let i = 0; i < 32; i++) {
      cum += lumaHist[i];
      if (cum >= target90) {
        p90Luma = (i + 0.5) / 32;
        break;
      }
    }

    const transRatio = (total - opaque) / total;
    const darkRatio = darkCount / opaque;
    const lightRatio = lightCount / opaque;
    const whiteRatio = whiteCount / opaque;
    const fgLightRatio = fgOpaque > 0 ? fgLightCount / fgOpaque : 0;
    const meanLuma = sumLuma / opaque;
    const borderWhiteRatio = borderTotal > 0 ? borderWhite / borderTotal : 0;
    const borderDarkRatio = borderTotal > 0 ? borderDark / borderTotal : 0;
    const borderUniformity = borderOpaque > 0 ? maxBorderBucket / borderOpaque : 0;
    const colorBuckets = uniqueColorBuckets / 4096;
    const grayBuckets = uniqueGrayBuckets / 16;
    const centerBuckets = uniqueCenterBuckets / 4096;
    const isColorful = colorfulCount / opaque > 0.015;
    const chromaticRatio = chromaticCount / opaque;
    const vividRatio = vividCount / opaque;
    const bimodalScore = bimodalCount / opaque;
    const isSolid = transRatio === 0 && maxLuma - minLuma < 0.1;

    const features = {
      transRatio,
      darkRatio,
      lightRatio,
      whiteRatio,
      fgLightRatio,
      meanLuma,
      p90Luma,
      minLuma,
      maxLuma,
      borderWhiteRatio,
      borderDarkRatio,
      borderUniformity,
      colorBuckets,
      grayBuckets,
      centerBuckets,
      isColorful,
      chromaticRatio,
      vividRatio,
      bimodalScore,
      isSolid,
    };

    // 1. Solid color
    if (isSolid) {
      return meanLuma > LUMA_LIGHT
        ? { action: "dim-surface", reason: "solid-light", features }
        : { action: "none", reason: "solid-dark", features };
    }

    // 2. QR / barcode guard (NEVER invert)
    const hintText = [h.alt, h.className, h.src].filter(Boolean).join(" ");
    if (h.qrDetected === true) {
      return { action: "qr-preserve", reason: "qr-detected", features };
    }
    if (hintText && QR_HINT_RE.test(hintText)) {
      return { action: "qr-preserve", reason: "qr-hint", features };
    }
    const aspect = nw / nh;
    if (
      !h.qrChecked &&
      aspect >= 0.7 &&
      aspect <= 1.43 &&
      !isColorful &&
      bimodalScore >= 0.8 &&
      Math.min(width, height) >= 21 &&
      detectQrFinderPattern(rgba, width, height)
    ) {
      return { action: "qr-preserve", reason: "qr-finder-pattern", features };
    }

    // 3. Transparent asset
    if (transRatio >= 0.1) {
      if (isColorful && (vividRatio >= 0.22 || chromaticRatio >= 0.45 || centerBuckets > 0.025)) {
        // Predominantly dark monochrome wordmark with a small colored accent (e.g. site logo):
        // invert + hue-rotate(180deg) makes dark text crisp light while preserving the accent hue.
        if (darkRatio >= 0.72 && meanLuma < 0.22 && vividRatio < 0.28 && chromaticRatio < 0.35) {
          return { action: "invert-mono", reason: "transparent-dark-wordmark", features };
        }
        if (darkRatio > 0.65 && meanLuma < 0.22) {
          return { action: "halo", reason: "transparent-dark-colorful", features };
        }
        return { action: "none", reason: "transparent-colorful", features };
      }
      if (fgLightRatio >= LUMA_FG_LIGHT || (darkRatio < 0.35 && meanLuma >= LUMA_FG_LIGHT)) {
        return { action: "none", reason: "transparent-light", features };
      }
      if (darkRatio >= 0.55 || (meanLuma < LUMA_DARK && !isColorful)) {
        return { action: "invert-mono", reason: "transparent-dark-mono", features };
      }
      return { action: "none", reason: "transparent-midtone", features };
    }

    // 4. Already-dark opaque image (dark screenshots, night photos, dark banners)
    if (meanLuma < 0.42 || darkRatio >= 0.55 || (borderDarkRatio >= 0.65 && p90Luma < 0.78)) {
      return { action: "none", reason: "already-dark", features };
    }

    // 5. Opaque white-background image
    const isAvatar =
      Boolean(h.isAvatar) ||
      Boolean(hintText && /\b(avatar|gravatar|identicon|user-?avatar|profile-?pic)\b/i.test(hintText));
    if (borderWhiteRatio >= 0.7 && borderUniformity >= 0.65) {
      if (isAvatar) {
        return { action: "none", reason: "avatar-preserve", features };
      }
      // Line-art diagrams and math formulas are strongly bimodal (black ink on white) with sparse mid-gray
      // buckets; continuous-tone silver/grayscale studio product shots span many mid-gray buckets -> dim-bright.
      if (!isColorful && bimodalScore >= 0.78 && grayBuckets <= 0.56) {
        return { action: "invert-diagram", reason: "white-bg-mono-diagram", features };
      }
      if (
        isColorful &&
        whiteRatio >= 0.55 &&
        centerBuckets <= 0.006 &&
        vividRatio <= 0.35 &&
        bimodalScore >= 0.65
      ) {
        return { action: "invert-diagram", reason: "white-bg-flat-chart", features };
      }
      if (centerBuckets > 0.006 || vividRatio > 0.35) {
        return { action: "dim-bright", reason: "white-bg-complex", features };
      }
      if (whiteRatio >= 0.65 && !isColorful && bimodalScore >= 0.72 && grayBuckets <= 0.56) {
        return { action: "invert-diagram", reason: "white-bg-graphic", features };
      }
      return { action: "dim-bright", reason: "white-bg-other", features };
    }

    // 6. Remaining photos / illustrations
    if (meanLuma >= LUMA_MEAN_BRIGHT && lightRatio >= 0.7) {
      return { action: "dim-bright", reason: "high-key-bright", features };
    }
    return { action: "none", reason: "natural-photo", features };
  }

  function decodeSvgDataUrl(input) {
    if (typeof input !== "string") return "";
    const trimmed = input.trim();
    if (!/^data:image\/svg\+xml/i.test(trimmed)) return trimmed;
    const commaIdx = trimmed.indexOf(",");
    if (commaIdx === -1) return "";
    const meta = trimmed.slice(0, commaIdx);
    const body = trimmed.slice(commaIdx + 1);
    if (/;base64/i.test(meta)) {
      try {
        if (typeof atob === "function") return atob(body);
        if (typeof Buffer !== "undefined") return Buffer.from(body, "base64").toString("utf8");
      } catch (_) {
        return "";
      }
    }
    try {
      return decodeURIComponent(body);
    } catch (_) {
      return body;
    }
  }

  function parseSvgDimension(attrVal, viewDim) {
    if (!attrVal) return 0;
    const s = String(attrVal).trim();
    if (s.endsWith("%")) {
      const pct = parseFloat(s);
      return Number.isFinite(pct) && viewDim > 0 ? (pct / 100) * viewDim : 0;
    }
    const n = parseFloat(s);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function extractAttr(tag, name) {
    const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
    const m = tag.match(re);
    return m ? (m[1] !== undefined ? m[1] : m[2]) : null;
  }

  function extractStyleProp(styleStr, prop) {
    if (!styleStr) return null;
    const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i");
    const m = styleStr.match(re);
    return m ? m[1].trim() : null;
  }

  const MAX_SVG_MARKUP_CHARS = 131072; // 128 KB cap prevents ReDoS/stalls on huge vector files

  function stripDelimitedLinear(text, openToken, closeToken, caseInsensitive) {
    const hay = caseInsensitive ? text.toLowerCase() : text;
    const open = caseInsensitive ? openToken.toLowerCase() : openToken;
    const close = caseInsensitive ? closeToken.toLowerCase() : closeToken;
    let out = "";
    let pos = 0;
    while (pos < text.length) {
      const start = hay.indexOf(open, pos);
      if (start === -1) {
        out += text.slice(pos);
        break;
      }
      out += text.slice(pos, start);
      // For XML/SVG element tags (e.g. `<defs/>`), check if opening tag is self-closing before looking for `</defs>`.
      if (open.startsWith("<") && !open.startsWith("<!--")) {
        const gt = text.indexOf(">", start + open.length);
        if (gt === -1) break;
        const afterName = text[start + open.length];
        if (afterName && /[a-zA-Z0-9_-]/.test(afterName)) {
          out += text.slice(start, start + open.length);
          pos = start + open.length;
          continue;
        }
        if (text[gt - 1] === "/") {
          pos = gt + 1;
          continue;
        }
      }
      const end = hay.indexOf(close, start + open.length);
      if (end === -1) break;
      pos = end + close.length;
    }
    return out;
  }

  function readOpacityNum(style, tagStr, attrName) {
    const raw = extractStyleProp(style, attrName) || extractAttr(tagStr, attrName);
    if (raw === null || raw === "") return 1;
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : 1;
  }

  function classifySvgMarkup(svgText) {
    const markup = decodeSvgDataUrl(svgText);
    if (!markup || markup.length > MAX_SVG_MARKUP_CHARS) {
      return { action: "none", reason: markup && markup.length > MAX_SVG_MARKUP_CHARS ? "svg-too-large" : "svg-invalid" };
    }
    if (!/<svg[\s>]/i.test(markup)) {
      return { action: "none", reason: "svg-invalid" };
    }

    // Linear-time O(n) stripping of comments and non-rendered definition blocks (ReDoS-safe).
    let cleaned = stripDelimitedLinear(markup, "<!--", "-->", false);
    for (const tag of ["defs", "clipPath", "mask", "pattern"]) {
      cleaned = stripDelimitedLinear(cleaned, `<${tag}`, `</${tag}>`, true);
    }

    const svgOpenMatch = cleaned.match(/<svg\b[^>]*>/i);
    const svgOpenTag = svgOpenMatch ? svgOpenMatch[0] : "";
    let vw = 0;
    let vh = 0;
    const vbAttr = extractAttr(svgOpenTag, "viewBox");
    if (vbAttr) {
      const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
        vw = parts[2];
        vh = parts[3];
      }
    }
    if (!vw) vw = parseSvgDimension(extractAttr(svgOpenTag, "width"), 0) || 100;
    if (!vh) vh = parseSvgDimension(extractAttr(svgOpenTag, "height"), 0) || 100;
    const svgArea = vw * vh;

    let hasLightBackdrop = false;
    let usesCurrentColor = false;
    let darkCount = 0;
    let lightCount = 0;
    let chromaticCount = 0;
    let hueMask = 0;

    const recordColor = (raw) => {
      if (!raw) return false;
      const c = parseColor(raw);
      if (!c) return false;
      if (c.currentColor) {
        usesCurrentColor = true;
        return true;
      }
      if (c.a < 0.05) return false;
      const luma = rgbLuma(c.r, c.g, c.b);
      const chroma = rgbChroma(c.r, c.g, c.b);
      if (chroma >= CHROMA_CHROMATIC) {
        chromaticCount++;
        const hb = rgbHueBucket(c.r, c.g, c.b);
        if (hb >= 0) hueMask |= 1 << hb;
      }
      if (luma < LUMA_DARK) darkCount++;
      else if (luma >= LUMA_FG_LIGHT) lightCount++;
      return true;
    };

    // Check root background style (e.g. style="background:#fff").
    const rootStyle = extractAttr(svgOpenTag, "style");
    const rootBg =
      extractStyleProp(rootStyle, "background-color") || extractStyleProp(rootStyle, "background");
    let hasDarkBackdrop = false;
    if (rootBg) {
      const c = parseColor(rootBg);
      if (c && !c.currentColor && c.a >= 0.5) {
        const bgLuma = rgbLuma(c.r, c.g, c.b);
        if (bgLuma > 0.85) hasLightBackdrop = true;
        else if (bgLuma < 0.4) hasDarkBackdrop = true;
      }
    }
    const rootFillRaw = extractStyleProp(rootStyle, "fill") || extractAttr(svgOpenTag, "fill");
    const rootStrokeRaw =
      extractStyleProp(rootStyle, "stroke") || extractAttr(svgOpenTag, "stroke");
    const rootHasFill = rootFillRaw !== null;
    if (rootFillRaw) recordColor(rootFillRaw);
    if (rootStrokeRaw) recordColor(rootStrokeRaw);

    // Inspect inline <style> blocks for fill/stroke/stop-color declarations.
    const styleBlockRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
    let styleMatch;
    while ((styleMatch = styleBlockRe.exec(cleaned)) !== null) {
      const declRe = /(?:^|[;{\s])(fill|stroke|stop-color)\s*:\s*([^;}\s][^;}]*)/gi;
      let dm;
      while ((dm = declRe.exec(styleMatch[1])) !== null) {
        recordColor(dm[2]);
      }
    }

    // Inspect <g> containers and shape elements in document order so <g fill/stroke> inherits cleanly.
    const tokenRe = /<(\/?)(g|path|circle|rect|line|polyline|polygon|ellipse|text|tspan)\b[^>]*>/gi;
    const gStack = [];
    let m;
    while ((m = tokenRe.exec(cleaned)) !== null) {
      const isClose = m[1] === "/";
      const tagName = m[2].toLowerCase();
      const tagStr = m[0];
      const isSelfClosing = tagStr.endsWith("/>");

      if (tagName === "g") {
        if (isClose) {
          if (gStack.length > 0) gStack.pop();
        } else if (!isSelfClosing) {
          const gStyle = extractAttr(tagStr, "style");
          const gOpacity = readOpacityNum(gStyle, tagStr, "opacity");
          const gFill = extractStyleProp(gStyle, "fill") || extractAttr(tagStr, "fill");
          const gStroke = extractStyleProp(gStyle, "stroke") || extractAttr(tagStr, "stroke");
          const parentG = gStack.length > 0 ? gStack[gStack.length - 1] : null;
          gStack.push({
            fill: gFill !== null ? gFill : parentG ? parentG.fill : null,
            stroke: gStroke !== null ? gStroke : parentG ? parentG.stroke : null,
            hidden: gOpacity <= 0.05 || (parentG && parentG.hidden) || /\bdisplay\s*:\s*none\b/i.test(gStyle || ""),
          });
        }
        continue;
      }

      if (isClose) continue;
      const curG = gStack.length > 0 ? gStack[gStack.length - 1] : null;
      if (curG && curG.hidden) continue;

      const style = extractAttr(tagStr, "style");
      if (/\bdisplay\s*:\s*none\b/i.test(style || "") || /\bvisibility\s*:\s*hidden\b/i.test(style || "")) {
        continue;
      }
      const elOpacity = readOpacityNum(style, tagStr, "opacity");
      if (elOpacity <= 0.05) continue;
      const fillOpacity = readOpacityNum(style, tagStr, "fill-opacity") * elOpacity;
      const strokeOpacity = readOpacityNum(style, tagStr, "stroke-opacity") * elOpacity;

      const ownFill = extractStyleProp(style, "fill") || extractAttr(tagStr, "fill");
      const ownStroke = extractStyleProp(style, "stroke") || extractAttr(tagStr, "stroke");
      const fillVal = ownFill !== null ? ownFill : curG ? curG.fill : null;
      const strokeVal = ownStroke !== null ? ownStroke : curG ? curG.stroke : null;

      let isBackdropRect = false;
      if (tagName === "rect" && svgArea > 0 && fillVal && fillOpacity >= 0.5) {
        const rw = parseSvgDimension(extractAttr(tagStr, "width"), vw);
        const rh = parseSvgDimension(extractAttr(tagStr, "height"), vh);
        const fc = parseColor(fillVal);
        if (fc && !fc.currentColor && fc.a * fillOpacity >= 0.5 && rw * rh >= svgArea * 0.55) {
          const rectLuma = rgbLuma(fc.r, fc.g, fc.b);
          if (rectLuma > 0.85) {
            hasLightBackdrop = true;
            isBackdropRect = true;
          } else if (rectLuma < 0.4) {
            hasDarkBackdrop = true;
            isBackdropRect = true;
          }
        }
      }

      if (isBackdropRect) continue;

      const hasExplicitFill = fillVal !== null;
      const hasExplicitStroke = strokeVal !== null;
      if (hasExplicitFill && fillOpacity > 0.05) recordColor(fillVal);
      if (hasExplicitStroke && strokeOpacity > 0.05) recordColor(strokeVal);

      // SVG shapes without fill/stroke inherit root or default to black (#000).
      if (
        !hasExplicitFill &&
        !hasExplicitStroke &&
        !rootHasFill &&
        !rootStrokeRaw &&
        fillOpacity > 0.05 &&
        tagName !== "line"
      ) {
        darkCount++;
      }
    }

    let distinctHues = 0;
    for (let i = 0; i < 12; i++) {
      if ((hueMask >> i) & 1) distinctHues++;
    }

    if (hasDarkBackdrop && !hasLightBackdrop) {
      return { action: "none", reason: "svg-dark-backdrop" };
    }
    if (hasLightBackdrop) {
      return { action: "invert-diagram", reason: "svg-light-backdrop" };
    }
    if (usesCurrentColor && darkCount === 0) {
      return { action: "none", reason: "svg-current-color" };
    }
    const totalColors = darkCount + lightCount;
    if (totalColors === 0 && chromaticCount === 0) {
      return { action: "none", reason: "svg-empty" };
    }
    if (distinctHues >= 2 || (chromaticCount > 0 && chromaticCount >= totalColors * 0.5)) {
      return { action: "none", reason: "svg-multicolor" };
    }
    if (lightCount > 0 && (darkCount === 0 || lightCount >= darkCount)) {
      return { action: "none", reason: "svg-light" };
    }
    if (darkCount > 0 && chromaticCount === 0) {
      return { action: "invert-mono", reason: "svg-dark-mono" };
    }
    if (darkCount > lightCount) {
      return { action: "invert-mono", reason: "svg-dark-dominant" };
    }
    return { action: "none", reason: "svg-neutral" };
  }

  function isCanvasFarbled() {
    if (cachedFarbleStatus !== null) return cachedFarbleStatus;
    if (typeof document === "undefined") return "clean";
    try {
      const c = document.createElement("canvas");
      c.width = 2;
      c.height = 1;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        cachedFarbleStatus = "rfp-blank";
        return cachedFarbleStatus;
      }
      ctx.fillStyle = "#204060";
      ctx.fillRect(0, 0, 1, 1);
      ctx.fillStyle = "#e0c0a0";
      ctx.fillRect(1, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 2, 1).data;
      const maxDelta = Math.max(
        Math.abs(d[0] - 0x20),
        Math.abs(d[1] - 0x40),
        Math.abs(d[2] - 0x60),
        Math.abs(d[4] - 0xe0),
        Math.abs(d[5] - 0xc0),
        Math.abs(d[6] - 0xa0)
      );
      if (maxDelta === 0) {
        cachedFarbleStatus = "clean";
      } else if (d[0] === d[4] && d[1] === d[5] && d[2] === d[6]) {
        cachedFarbleStatus = "rfp-blank";
      } else if (maxDelta <= 16) {
        cachedFarbleStatus = "noisy";
      } else {
        cachedFarbleStatus = "rfp-blank";
      }
    } catch (_) {
      cachedFarbleStatus = "rfp-blank";
    }
    return cachedFarbleStatus;
  }

  function ensureSampleCtx() {
    if (sampleCtx) return sampleCtx;
    if (typeof document === "undefined") return null;
    sampleCanvas = document.createElement("canvas");
    sampleCanvas.width = SAMPLE_MAX;
    sampleCanvas.height = SAMPLE_MAX;
    sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    return sampleCtx;
  }

  function ensureQrCtx() {
    if (qrCtx) return qrCtx;
    if (typeof document === "undefined") return null;
    qrCanvas = document.createElement("canvas");
    qrCanvas.width = QR_SAMPLE;
    qrCanvas.height = QR_SAMPLE;
    qrCtx = qrCanvas.getContext("2d", { willReadFrequently: true });
    return qrCtx;
  }

  function buildImageCacheKey(url, hints) {
    if (!url) return "";
    const h = hints || {};
    const hintText = [h.alt, h.className, url].filter(Boolean).join(" ");
    const qr = Boolean(hintText) && QR_HINT_RE.test(hintText);
    const avatar = Boolean(h.isAvatar) || (Boolean(hintText) && AVATAR_HINT_RE.test(hintText));
    if (!qr && !avatar) return url;
    return `${url}\0qr=${qr ? 1 : 0}\0av=${avatar ? 1 : 0}`;
  }

  function cacheGet(key) {
    if (!key || !urlCache.has(key)) return undefined;
    const val = urlCache.get(key);
    urlCache.delete(key);
    urlCache.set(key, val);
    return val;
  }

  function cacheSet(key, result) {
    if (!key || !result) return;
    if (urlCache.has(key)) urlCache.delete(key);
    else if (urlCache.size >= URL_CACHE_MAX) {
      const oldest = urlCache.keys().next().value;
      urlCache.delete(oldest);
    }
    urlCache.set(key, result);
  }

  function getOriginSafe(url) {
    try {
      return new URL(url, typeof location !== "undefined" ? location.href : undefined).origin;
    } catch (_) {
      return "";
    }
  }

  function isOriginBlocked(origin) {
    if (!origin) return false;
    const entry = originFailures.get(origin);
    if (!entry) return false;
    if (entry.blockedUntil > Date.now()) return true;
    if (entry.blockedUntil > 0 && entry.blockedUntil <= Date.now()) {
      originFailures.delete(origin);
    }
    return false;
  }

  function recordOriginFailure(origin) {
    if (!origin) return;
    const entry = originFailures.get(origin) || { count: 0, blockedUntil: 0 };
    entry.count++;
    if (entry.count >= ORIGIN_FAILURE_THRESHOLD) {
      entry.blockedUntil = Date.now() + ORIGIN_FAILURE_TTL_MS;
    }
    originFailures.set(origin, entry);
  }

  function applyMediaAction(el, result) {
    if (!el || !result) return;
    if (result.action && result.action !== "none") {
      el.setAttribute("data-sl-media", result.action);
    } else {
      el.removeAttribute("data-sl-media");
    }
  }

  function sampleSourcePixels(source, natW, natH, maxDim, smooth) {
    const k = Math.min(1, maxDim / Math.max(natW, natH));
    const sw = Math.max(1, Math.round(natW * k));
    const sh = Math.max(1, Math.round(natH * k));
    const ctx = maxDim === QR_SAMPLE ? ensureQrCtx() : ensureSampleCtx();
    const canvas = maxDim === QR_SAMPLE ? qrCanvas : sampleCanvas;
    if (!ctx || !canvas) return null;
    if (canvas.width !== sw) canvas.width = sw;
    if (canvas.height !== sh) canvas.height = sh;
    ctx.clearRect(0, 0, sw, sh);
    ctx.imageSmoothingEnabled = smooth;
    ctx.drawImage(source, 0, 0, sw, sh);
    const data = ctx.getImageData(0, 0, sw, sh).data;
    return { data, sw, sh };
  }

  function analyzeCrossOrigin(url, hints, cacheKey) {
    if (
      !url ||
      !/^https?:\/\//i.test(url) ||
      typeof chrome === "undefined" ||
      !chrome.runtime ||
      typeof chrome.runtime.sendMessage !== "function"
    ) {
      return null;
    }
    const key = cacheKey || buildImageCacheKey(url, hints);
    const origin = getOriginSafe(url);
    if (isOriginBlocked(origin)) return null;
    if (inFlightBg.has(key)) return inFlightBg.get(key);

    const pageOrigin = typeof location !== "undefined" ? location.origin : "";
    const promise = new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { type: "darkmode_analyze_image", url, pageOrigin, hints },
          (res) => {
            inFlightBg.delete(key);
            if (chrome.runtime && chrome.runtime.lastError) {
              recordOriginFailure(origin);
              resolve(null);
              return;
            }
            if (res && res.ok && res.action) {
              const out = {
                action: res.action,
                reason: res.reason || "background",
                features: res.features || null,
              };
              cacheSet(key, out);
              resolve(out);
            } else {
              recordOriginFailure(origin);
              resolve(null);
            }
          }
        );
      } catch (_) {
        inFlightBg.delete(key);
        recordOriginFailure(origin);
        resolve(null);
      }
    });

    inFlightBg.set(key, promise);
    return promise;
  }

  function getImageHints(el, src) {
    let isCircularAvatar = false;
    try {
      if (typeof getComputedStyle === "function" && el.naturalWidth <= 128 && el.naturalHeight <= 128) {
        const br = getComputedStyle(el).borderRadius || "";
        if (br.includes("50%") || br.includes("9999") || br.includes("999px")) {
          isCircularAvatar = true;
        }
      }
    } catch (_) {}

    return {
      naturalWidth: el.naturalWidth,
      naturalHeight: el.naturalHeight,
      alt: el.getAttribute("alt") || "",
      className: typeof el.className === "string" ? el.className : "",
      src,
      isAvatar: isCircularAvatar,
    };
  }

  function processImageElement(el, options) {
    if (!el.complete || el.naturalWidth === 0) {
      if (loadListeners && !loadListeners.has(el)) {
        loadListeners.add(el);
        el.addEventListener(
          "load",
          () => {
            loadListeners.delete(el);
            processMediaElement(el, options);
          },
          { once: true }
        );
      }
      return null;
    }

    const src = el.currentSrc || el.src || "";
    const hints = getImageHints(el, src);

    const cacheKey = buildImageCacheKey(src, hints);
    const cached = cacheGet(cacheKey);
    if (cached) {
      applyMediaAction(el, cached);
      return cached;
    }

    if (/^data:image\/svg\+xml/i.test(src)) {
      const res = classifySvgMarkup(src);
      cacheSet(cacheKey, res);
      applyMediaAction(el, res);
      return res;
    }

    if (isCanvasFarbled() !== "rfp-blank") {
      try {
        const sampled = sampleSourcePixels(el, el.naturalWidth, el.naturalHeight, SAMPLE_MAX, true);
        if (sampled) {
          let res = classifyPixels(sampled.data, sampled.sw, sampled.sh, {
            naturalWidth: hints.naturalWidth,
            naturalHeight: hints.naturalHeight,
            alt: hints.alt,
            className: hints.className,
            src: hints.src,
            isAvatar: hints.isAvatar,
            qrChecked: true,
          });
          const aspect = el.naturalWidth / el.naturalHeight;
          if (
            res.action !== "qr-preserve" &&
            res.features &&
            !res.features.isColorful &&
            res.features.bimodalScore >= 0.78 &&
            aspect >= 0.7 &&
            aspect <= 1.43 &&
            Math.min(el.naturalWidth, el.naturalHeight) >= 21
          ) {
            const qrSample = sampleSourcePixels(
              el,
              el.naturalWidth,
              el.naturalHeight,
              QR_SAMPLE,
              false
            );
            if (qrSample && detectQrFinderPattern(qrSample.data, qrSample.sw, qrSample.sh)) {
              res = classifyPixels(sampled.data, sampled.sw, sampled.sh, {
                naturalWidth: hints.naturalWidth,
                naturalHeight: hints.naturalHeight,
                alt: hints.alt,
                className: hints.className,
                src: hints.src,
                qrDetected: true,
                qrChecked: true,
              });
            }
          }
          cacheSet(cacheKey, res);
          applyMediaAction(el, res);
          return res;
        }
      } catch (_) {
        // Likely tainted cross-origin canvas; fall through to background fetch.
      }
    }

    const bgPromise = analyzeCrossOrigin(src, hints, cacheKey);
    if (bgPromise) {
      bgPromise.then((res) => {
        if (!res || !el.isConnected) return;
        const latestSrc = el.currentSrc || el.src || "";
        if (latestSrc !== src) return;
        const latestKey = buildImageCacheKey(latestSrc, getImageHints(el, latestSrc));
        if (latestKey === cacheKey) applyMediaAction(el, res);
      });
    }
    return null;
  }

  function processCanvasElement(el) {
    if (el.width <= 2 || el.height <= 2 || isCanvasFarbled() === "rfp-blank") {
      el.removeAttribute("data-sl-media");
      return null;
    }
    try {
      const sampled = sampleSourcePixels(el, el.width, el.height, SAMPLE_MAX, true);
      if (!sampled) return null;
      const res = classifyPixels(sampled.data, sampled.sw, sampled.sh, {
        naturalWidth: el.width,
        naturalHeight: el.height,
        isCanvas: true,
      });
      if (res.action === "invert-diagram" || res.action === "dim-surface") {
        el.setAttribute("data-sl-media", "invert-diagram");
      } else {
        el.removeAttribute("data-sl-media");
      }
      return res;
    } catch (_) {
      el.removeAttribute("data-sl-media");
      return null;
    }
  }

  function getEffectiveBgLuma(el) {
    let cur = el;
    let steps = 0;
    while (cur && cur.nodeType === 1 && steps < 20) {
      steps++;
      try {
        const bg = getComputedStyle(cur).backgroundColor;
        const c = parseColor(bg);
        if (c && !c.currentColor && c.a >= 0.5) {
          return rgbLuma(c.r, c.g, c.b);
        }
      } catch (_) {
        return null;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function getSvgViewBoxArea(svgEl) {
    const vb = svgEl.getAttribute("viewBox");
    if (vb) {
      const parts = vb.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
        return { w: parts[2], h: parts[3], area: parts[2] * parts[3] };
      }
    }
    const w = parseSvgDimension(svgEl.getAttribute("width"), 0);
    const h = parseSvgDimension(svgEl.getAttribute("height"), 0);
    if (w > 0 && h > 0) return { w, h, area: w * h };
    try {
      const r = svgEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return { w: r.width, h: r.height, area: r.width * r.height };
    } catch (_) {
      // Ignore layout failures.
    }
    return { w: 0, h: 0, area: 0 };
  }

  function clearSvgAttrs(svgEl) {
    svgEl.removeAttribute("data-sl-media");
    const nodes = svgEl.querySelectorAll(
      "[data-sl-svg-bg], [data-sl-svg-fg], [data-sl-svg-stroke]"
    );
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].removeAttribute("data-sl-svg-bg");
      nodes[i].removeAttribute("data-sl-svg-fg");
      nodes[i].removeAttribute("data-sl-svg-stroke");
    }
  }

  function readShapePaint(node, prop, stopAt) {
    let cur = node;
    while (cur && cur !== stopAt) {
      const inline = cur.style && cur.style[prop];
      if (inline) return inline;
      const attr = cur.getAttribute && cur.getAttribute(prop);
      if (attr) return attr;
      cur = cur.parentElement;
    }
    return null;
  }

  function readShapeOpacity(node, prop, stopAt) {
    let cur = node;
    while (cur && cur !== stopAt) {
      const inline = cur.style && cur.style[prop];
      if (inline !== undefined && inline !== "") {
        const n = parseFloat(inline);
        if (Number.isFinite(n)) return n;
      }
      const attr = cur.getAttribute && cur.getAttribute(prop);
      if (attr !== null && attr !== "") {
        const n = parseFloat(attr);
        if (Number.isFinite(n)) return n;
      }
      cur = cur.parentElement;
    }
    return 1;
  }

  function processInlineSvg(svgEl, options) {
    if (svgEl.id === "superlevels-darkmode-svg") return null;
    if (svgEl.closest && svgEl.closest("#superlevels-darkmode-svg, defs")) return null;

    clearSvgAttrs(svgEl);

    const vb = getSvgViewBoxArea(svgEl);
    const rootFillRaw = readShapePaint(svgEl, "fill", svgEl.parentElement);
    const rootStrokeRaw = readShapePaint(svgEl, "stroke", svgEl.parentElement);
    const rootFill = rootFillRaw ? parseColor(rootFillRaw) : null;
    const rootStroke = rootStrokeRaw ? parseColor(rootStrokeRaw) : null;

    const shapes = svgEl.querySelectorAll(SVG_SHAPE_SELECTOR);
    const entries = [];
    let backdropNode = null;
    let usesCurrentColor = Boolean(
      (rootFill && rootFill.currentColor) || (rootStroke && rootStroke.currentColor)
    );
    let darkCount = 0;
    let lightCount = 0;
    let hueMask = 0;

    const tally = (c) => {
      if (!c) return;
      if (c.currentColor) {
        usesCurrentColor = true;
        return;
      }
      if (c.a < 0.05) return;
      const luma = rgbLuma(c.r, c.g, c.b);
      const chroma = rgbChroma(c.r, c.g, c.b);
      // Ultra-dark tinted ink (e.g. #0A2540 dark navy wordmarks) is perceptually near-black on dark surfaces;
      // don't count it as a distinct vibrant hue so dual-tone logos (dark wordmark + 1 accent) still lift the wordmark.
      if (chroma >= CHROMA_CHROMATIC && luma >= 0.18) {
        const hb = rgbHueBucket(c.r, c.g, c.b);
        if (hb >= 0) hueMask |= 1 << hb;
      }
      if (luma < LUMA_DARK) darkCount++;
      else if (luma >= LUMA_FG_LIGHT) lightCount++;
    };

    if (rootFill) tally(rootFill);
    if (rootStroke) tally(rootStroke);

    const hasGcs = typeof getComputedStyle === "function";

    for (let i = 0; i < shapes.length; i++) {
      const node = shapes[i];
      if (node.closest && node.closest(SVG_SKIP_PARENT_SELECTOR)) continue;

      const tag = node.tagName.toLowerCase();
      const ownOpacity = readShapeOpacity(node, "opacity", svgEl.parentElement);
      if (ownOpacity <= 0.05) continue;

      let cs = null;
      if (hasGcs) {
        try {
          cs = getComputedStyle(node);
        } catch (_) {
          cs = null;
        }
      }
      if (cs && (cs.display === "none" || cs.visibility === "hidden" || (cs.opacity !== "" && parseFloat(cs.opacity) <= 0.05))) {
        continue;
      }

      let fillRaw = readShapePaint(node, "fill", svgEl);
      let strokeRaw = readShapePaint(node, "stroke", svgEl);
      const fillOpacityAttr = readShapeOpacity(node, "fill-opacity", svgEl.parentElement);
      const strokeOpacityAttr = readShapeOpacity(node, "stroke-opacity", svgEl.parentElement);
      const csFillOp = cs && cs.fillOpacity !== "" && cs.fillOpacity !== undefined ? parseFloat(cs.fillOpacity) : NaN;
      const csStrokeOp = cs && cs.strokeOpacity !== "" && cs.strokeOpacity !== undefined ? parseFloat(cs.strokeOpacity) : NaN;
      const effFillOp = ownOpacity * (Number.isFinite(csFillOp) ? csFillOp : fillOpacityAttr);
      const effStrokeOp = ownOpacity * (Number.isFinite(csStrokeOp) ? csStrokeOp : strokeOpacityAttr);
      const cssNonSolidFill = Boolean(
        cs && typeof cs.fill === "string" && (cs.fill === "none" || /^url\(/i.test(cs.fill))
      );

      // Read CSS-computed fill/stroke (e.g. Tailwind fill-white / fill-current / .icon path { fill: #fff })
      // so CSS-styled light icons are never mistaken for implicit-black SVG paths!
      if (!fillRaw && !strokeRaw && !rootFillRaw && !rootStrokeRaw && cs) {
        if (cs.fill && cs.fill !== "none" && !cs.fill.startsWith("url(") && effFillOp > 0.05) {
          fillRaw = cs.fill;
        }
        if (cs.stroke && cs.stroke !== "none" && !cs.stroke.startsWith("url(") && effStrokeOp > 0.05) {
          strokeRaw = cs.stroke;
        }
      }

      const fill = fillRaw && effFillOp > 0.05 ? parseColor(fillRaw) : null;
      const stroke = strokeRaw && effStrokeOp > 0.05 ? parseColor(strokeRaw) : null;

      if (
        !backdropNode &&
        tag === "rect" &&
        vb.area > 0 &&
        fill &&
        !fill.currentColor &&
        fill.a * effFillOp >= 0.5 &&
        rgbLuma(fill.r, fill.g, fill.b) > 0.85
      ) {
        const rw = parseSvgDimension(node.getAttribute("width"), vb.w);
        const rh = parseSvgDimension(node.getAttribute("height"), vb.h);
        if (rw * rh >= vb.area * 0.6) {
          backdropNode = node;
          continue;
        }
      }

      const rootDarkFill =
        Boolean(
          rootFill &&
            !rootFill.currentColor &&
            rootFill.a >= 0.05 &&
            rgbLuma(rootFill.r, rootFill.g, rootFill.b) < LUMA_DARK &&
            rgbChroma(rootFill.r, rootFill.g, rootFill.b) <= CHROMA_CHROMATIC
        );
      const rootDarkStroke =
        Boolean(
          rootStroke &&
            !rootStroke.currentColor &&
            rootStroke.a >= 0.05 &&
            rgbLuma(rootStroke.r, rootStroke.g, rootStroke.b) < LUMA_DARK &&
            rgbChroma(rootStroke.r, rootStroke.g, rootStroke.b) <= CHROMA_CHROMATIC
        );
      const cssNonSolidStroke = Boolean(
        cs && typeof cs.stroke === "string" && (cs.stroke === "none" || /^url\(/i.test(cs.stroke))
      );
      const cssStrokeColor =
        cs && typeof cs.stroke === "string" && cs.stroke && !cssNonSolidStroke
          ? parseColor(cs.stroke)
          : null;
      const cssStrokeOverridesRoot = Boolean(
        cssNonSolidStroke ||
          (cssStrokeColor &&
            (cssStrokeColor.currentColor ||
              cssStrokeColor.a < 0.05 ||
              rgbLuma(cssStrokeColor.r, cssStrokeColor.g, cssStrokeColor.b) >= LUMA_DARK ||
              rgbChroma(cssStrokeColor.r, cssStrokeColor.g, cssStrokeColor.b) > CHROMA_CHROMATIC))
      );
      const implicitDark =
        effFillOp > 0.05 &&
        !cssNonSolidFill &&
        ((!fillRaw && !strokeRaw && !rootFillRaw && !rootStrokeRaw && tag !== "line") ||
          (!fillRaw && rootDarkFill && tag !== "line"));
      const inheritedDarkStroke =
        effStrokeOp > 0.05 && !strokeRaw && !cssStrokeOverridesRoot && rootDarkStroke;
      if (fill) tally(fill);
      if (stroke) tally(stroke);
      if (implicitDark) darkCount++;

      entries.push({ node, fill, stroke, implicitDark, inheritedDarkStroke });
    }

    let distinctHues = 0;
    for (let i = 0; i < 12; i++) {
      if ((hueMask >> i) & 1) distinctHues++;
    }

    // Light-backdrop chart / diagram: darken backdrop, lighten neutral dark fg/strokes,
    // keep chromatic series untouched.
    if (backdropNode) {
      backdropNode.setAttribute("data-sl-svg-bg", "1");
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const fillNeutralDark =
          (e.fill &&
            !e.fill.currentColor &&
            e.fill.a >= 0.05 &&
            rgbChroma(e.fill.r, e.fill.g, e.fill.b) <= CHROMA_CHROMATIC &&
            rgbLuma(e.fill.r, e.fill.g, e.fill.b) < 0.4) ||
          e.implicitDark;
        if (fillNeutralDark) {
          e.node.setAttribute("data-sl-svg-fg", "1");
        }
        const strokeNeutralDark =
          (e.stroke &&
            !e.stroke.currentColor &&
            e.stroke.a >= 0.05 &&
            rgbChroma(e.stroke.r, e.stroke.g, e.stroke.b) <= CHROMA_CHROMATIC &&
            rgbLuma(e.stroke.r, e.stroke.g, e.stroke.b) < 0.4) ||
          e.inheritedDarkStroke;
        if (strokeNeutralDark) {
          e.node.setAttribute("data-sl-svg-stroke", "1");
        }
      }
      return { action: "invert-diagram", reason: "svg-light-backdrop" };
    }

    // Never touch currentColor icons, already-light SVGs (e.g. white button icons),
    // or multi-color brand marks / illustrations.
    if (usesCurrentColor && darkCount === 0) {
      return { action: "none", reason: "svg-current-color" };
    }
    if (lightCount > 0 && (darkCount === 0 || lightCount >= darkCount)) {
      return { action: "none", reason: "svg-light" };
    }
    if (distinctHues >= 2) {
      return { action: "none", reason: "svg-multicolor" };
    }

    // Dark monochrome SVG (or single-accent brand wordmark with neutral dark text)
    // on a dark/darkened surface: lighten ONLY neutral dark fills/strokes, keeping
    // any chromatic brand accent untouched.
    if (darkCount > 0 && distinctHues <= 1) {
      const parentLuma = getEffectiveBgLuma(svgEl);
      const assumeDark = Boolean(options && options.assumeDark);
      const parentIsDark = parentLuma === null ? true : parentLuma < 0.45;
      if (parentIsDark || assumeDark) {
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          const fillLuma = e.fill && !e.fill.currentColor && e.fill.a >= 0.05 ? rgbLuma(e.fill.r, e.fill.g, e.fill.b) : 1;
          const fillDark =
            (e.fill &&
              !e.fill.currentColor &&
              e.fill.a >= 0.05 &&
              (fillLuma < 0.18 || (rgbChroma(e.fill.r, e.fill.g, e.fill.b) <= CHROMA_CHROMATIC && fillLuma < LUMA_DARK))) ||
            e.implicitDark;
          if (fillDark) {
            e.node.setAttribute("data-sl-svg-fg", "1");
          }
          const strokeLuma = e.stroke && !e.stroke.currentColor && e.stroke.a >= 0.05 ? rgbLuma(e.stroke.r, e.stroke.g, e.stroke.b) : 1;
          const strokeDark =
            (e.stroke &&
              !e.stroke.currentColor &&
              e.stroke.a >= 0.05 &&
              (strokeLuma < 0.18 || (rgbChroma(e.stroke.r, e.stroke.g, e.stroke.b) <= CHROMA_CHROMATIC && strokeLuma < LUMA_DARK))) ||
            e.inheritedDarkStroke;
          if (strokeDark) {
            e.node.setAttribute("data-sl-svg-stroke", "1");
          }
        }
        return { action: "invert-mono", reason: "svg-dark-mono" };
      }
    }

    return { action: "none", reason: "svg-untouched" };
  }

  function extractBgImageUrl(el) {
    if (typeof getComputedStyle !== "function") return "";
    try {
      const bg = getComputedStyle(el).backgroundImage;
      if (!bg || bg === "none") return "";
      const m = bg.match(/url\(\s*["']?([^"')]+)["']?\s*\)/i);
      return m ? m[1] : "";
    } catch (_) {
      return "";
    }
  }

  function processBackgroundImageElement(el) {
    const url = extractBgImageUrl(el);
    if (!url) return null;
    const hints = {
      className: typeof el.className === "string" ? el.className : "",
      src: url,
    };
    const cacheKey = buildImageCacheKey(url, hints);
    const cached = cacheGet(cacheKey);
    if (cached) {
      if (cached.action === "dim-bright" || cached.action === "qr-preserve") {
        applyMediaAction(el, cached);
      } else if (
        (cached.action === "invert-diagram" || cached.action === "invert-mono") &&
        el.childElementCount === 0 &&
        !(el.textContent && el.textContent.trim())
      ) {
        applyMediaAction(el, cached);
      }
      return cached;
    }
    if (/^data:image\/svg\+xml/i.test(url)) {
      const res = classifySvgMarkup(url);
      cacheSet(cacheKey, res);
      if (el.childElementCount === 0 && !(el.textContent && el.textContent.trim())) {
        applyMediaAction(el, res);
      }
      return res;
    }
    const bgPromise = analyzeCrossOrigin(url, hints, cacheKey);
    if (bgPromise) {
      bgPromise.then((res) => {
        if (!res || !el.isConnected) return;
        const isLeaf = el.childElementCount === 0 && !(el.textContent && el.textContent.trim());
        if (isLeaf || res.action === "dim-bright") applyMediaAction(el, res);
      });
    }
    return null;
  }

  function neutralizeDarkeningBlend(el) {
    if (!el || el.nodeType !== 1 || typeof getComputedStyle !== "function") return;
    try {
      const cs = getComputedStyle(el);
      if (cs && cs.mixBlendMode && DARKENING_BLEND_RE.test(cs.mixBlendMode)) {
        el.setAttribute("data-sl-unblend", "1");
      }
      if (cs && cs.backgroundBlendMode && DARKENING_BLEND_RE.test(cs.backgroundBlendMode)) {
        el.setAttribute("data-sl-unblend-bg", "1");
      }
      const parent = el.parentElement;
      if (parent && parent.nodeType === 1) {
        const pcs = getComputedStyle(parent);
        if (pcs && pcs.mixBlendMode && DARKENING_BLEND_RE.test(pcs.mixBlendMode)) {
          parent.setAttribute("data-sl-unblend", "1");
        }
      }
    } catch (_) {
      // Ignore detached or restricted elements.
    }
  }

  function processMediaElement(el, options) {
    if (!el || el.nodeType !== 1 || !el.tagName) return null;
    const tag = el.tagName.toLowerCase();

    neutralizeDarkeningBlend(el);

    // Never apply filters to <picture> or <video>.
    if (tag === "picture" || tag === "video") {
      el.removeAttribute("data-sl-media");
      return null;
    }
    if (tag === "img") return processImageElement(el, options);
    if (tag === "canvas") return processCanvasElement(el);
    if (tag === "svg") return processInlineSvg(el, options);

    return processBackgroundImageElement(el);
  }

  function processMediaInRoot(root, options) {
    if (!root) return;
    if (root.nodeType === 1 && root.tagName) {
      const tag = root.tagName.toLowerCase();
      if (tag === "img" || tag === "picture" || tag === "video" || tag === "canvas" || tag === "svg") {
        processMediaElement(root, options);
      }
    }
    if (typeof root.querySelectorAll !== "function") return;
    const elements = root.querySelectorAll("img, picture, video, canvas, svg");
    for (let i = 0; i < elements.length; i++) {
      processMediaElement(elements[i], options);
    }
  }

  function clearMediaInRoot(root) {
    if (!root) return;
    if (root.nodeType === 1 && typeof root.removeAttribute === "function") {
      for (let i = 0; i < MEDIA_ATTRS.length; i++) {
        root.removeAttribute(MEDIA_ATTRS[i]);
      }
    }
    if (typeof root.querySelectorAll !== "function") return;
    const selector = MEDIA_ATTRS.map((a) => `[${a}]`).join(", ");
    const nodes = root.querySelectorAll(selector);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = 0; j < MEDIA_ATTRS.length; j++) {
        nodes[i].removeAttribute(MEDIA_ATTRS[j]);
      }
    }
  }

  const api = {
    SAMPLE_MAX,
    QR_SAMPLE,
    detectQrFinderPattern,
    buildImageCacheKey,
    classifyPixels,
    classifySvgMarkup,
    isCanvasFarbled,
    processMediaElement,
    processMediaInRoot,
    clearMediaInRoot,
  };

  if (typeof globalThis !== "undefined") {
    globalThis.__SuperLevelsDark = globalThis.__SuperLevelsDark || {};
    globalThis.__SuperLevelsDark.media = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
