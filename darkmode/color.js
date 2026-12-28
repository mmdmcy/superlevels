(function () {
  "use strict";

  const DARK_BG_HEX = "#141519";
  const DARK_BG_RGB = Object.freeze([20, 21, 25]);
  const DARK_FG_HEX = "#e3e6ec";
  const DARK_FG_RGB = Object.freeze([227, 230, 236]);

  const TWO_PI = Math.PI * 2;
  const DEG_TO_RAD = Math.PI / 180;
  const RAD_TO_DEG = 180 / Math.PI;
  const MAX_CACHE_SIZE = 2048;
  const MAX_PARSE_DEPTH = 16;
  const MAX_COLOR_STR_LEN = 1024;

  // All 148 CSS Color 4 named colors + transparent (149 entries)
  const NAMED_COLORS = Object.freeze({
    aliceblue: "#f0f8ff",
    antiquewhite: "#faebd7",
    aqua: "#00ffff",
    aquamarine: "#7fffd4",
    azure: "#f0ffff",
    beige: "#f5f5dc",
    bisque: "#ffe4c4",
    black: "#000000",
    blanchedalmond: "#ffebcd",
    blue: "#0000ff",
    blueviolet: "#8a2be2",
    brown: "#a52a2a",
    burlywood: "#deb887",
    cadetblue: "#5f9ea0",
    chartreuse: "#7fff00",
    chocolate: "#d2691e",
    coral: "#ff7f50",
    cornflowerblue: "#6495ed",
    cornsilk: "#fff8dc",
    crimson: "#dc143c",
    cyan: "#00ffff",
    darkblue: "#00008b",
    darkcyan: "#008b8b",
    darkgoldenrod: "#b8860b",
    darkgray: "#a9a9a9",
    darkgreen: "#006400",
    darkgrey: "#a9a9a9",
    darkkhaki: "#bdb76b",
    darkmagenta: "#8b008b",
    darkolivegreen: "#556b2f",
    darkorange: "#ff8c00",
    darkorchid: "#9932cc",
    darkred: "#8b0000",
    darksalmon: "#e9967a",
    darkseagreen: "#8fbc8f",
    darkslateblue: "#483d8b",
    darkslategray: "#2f4f4f",
    darkslategrey: "#2f4f4f",
    darkturquoise: "#00ced1",
    darkviolet: "#9400d3",
    deeppink: "#ff1493",
    deepskyblue: "#00bfff",
    dimgray: "#696969",
    dimgrey: "#696969",
    dodgerblue: "#1e90ff",
    firebrick: "#b22222",
    floralwhite: "#fffaf0",
    forestgreen: "#228b22",
    fuchsia: "#ff00ff",
    gainsboro: "#dcdcdc",
    ghostwhite: "#f8f8ff",
    gold: "#ffd700",
    goldenrod: "#daa520",
    gray: "#808080",
    green: "#008000",
    greenyellow: "#adff2f",
    grey: "#808080",
    honeydew: "#f0fff0",
    hotpink: "#ff69b4",
    indianred: "#cd5c5c",
    indigo: "#4b0082",
    ivory: "#fffff0",
    khaki: "#f0e68c",
    lavender: "#e6e6fa",
    lavenderblush: "#fff0f5",
    lawngreen: "#7cfc00",
    lemonchiffon: "#fffacd",
    lightblue: "#add8e6",
    lightcoral: "#f08080",
    lightcyan: "#e0ffff",
    lightgoldenrodyellow: "#fafad2",
    lightgray: "#d3d3d3",
    lightgreen: "#90ee90",
    lightgrey: "#d3d3d3",
    lightpink: "#ffb6c1",
    lightsalmon: "#ffa07a",
    lightseagreen: "#20b2aa",
    lightskyblue: "#87cefa",
    lightslategray: "#778899",
    lightslategrey: "#778899",
    lightsteelblue: "#b0c4de",
    lightyellow: "#ffffe0",
    lime: "#00ff00",
    limegreen: "#32cd32",
    linen: "#faf0e6",
    magenta: "#ff00ff",
    maroon: "#800000",
    mediumaquamarine: "#66cdaa",
    mediumblue: "#0000cd",
    mediumorchid: "#ba55d3",
    mediumpurple: "#9370db",
    mediumseagreen: "#3cb371",
    mediumslateblue: "#7b68ee",
    mediumspringgreen: "#00fa9a",
    mediumturquoise: "#48d1cc",
    mediumvioletred: "#c71585",
    midnightblue: "#191970",
    mintcream: "#f5fffa",
    mistyrose: "#ffe4e1",
    moccasin: "#ffe4b5",
    navajowhite: "#ffdead",
    navy: "#000080",
    oldlace: "#fdf5e6",
    olive: "#808000",
    olivedrab: "#6b8e23",
    orange: "#ffa500",
    orangered: "#ff4500",
    orchid: "#da70d6",
    palegoldenrod: "#eee8aa",
    palegreen: "#98fb98",
    paleturquoise: "#afeeee",
    palevioletred: "#db7093",
    papayawhip: "#ffefd5",
    peachpuff: "#ffdab9",
    peru: "#cd853f",
    pink: "#ffc0cb",
    plum: "#dda0dd",
    powderblue: "#b0e0e6",
    purple: "#800080",
    rebeccapurple: "#663399",
    red: "#ff0000",
    rosybrown: "#bc8f8f",
    royalblue: "#4169e1",
    saddlebrown: "#8b4513",
    salmon: "#fa8072",
    sandybrown: "#f4a460",
    seagreen: "#2e8b57",
    seashell: "#fff5ee",
    sienna: "#a0522d",
    silver: "#c0c0c0",
    skyblue: "#87ceeb",
    slateblue: "#6a5acd",
    slategray: "#708090",
    slategrey: "#708090",
    snow: "#fffafa",
    springgreen: "#00ff7f",
    steelblue: "#4682b4",
    tan: "#d2b48c",
    teal: "#008080",
    thistle: "#d8bfd8",
    tomato: "#ff6347",
    transparent: "#00000000",
    turquoise: "#40e0d0",
    violet: "#ee82ee",
    wheat: "#f5deb3",
    white: "#ffffff",
    whitesmoke: "#f5f5f5",
    yellow: "#ffff00",
    yellowgreen: "#9acd32",
  });

  // --- Helpers ---
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function clampByte(v) {
    const r = Math.round(v);
    return r < 0 ? 0 : r > 255 ? 255 : r;
  }

  function toRgbTuple(c) {
    if (Array.isArray(c)) return c;
    return [c.r, c.g, c.b];
  }

  function mod360(deg) {
    return ((deg % 360) + 360) % 360;
  }

  // --- Transfer functions (IEC 61966-2-1 extended sRGB) ---
  function srgbToLin(c) {
    const sign = c < 0 ? -1 : 1;
    const abs = c < 0 ? -c : c;
    return sign * (abs <= 0.04045 ? abs / 12.92 : Math.pow((abs + 0.055) / 1.055, 2.4));
  }

  function linToSrgb(c) {
    const sign = c < 0 ? -1 : 1;
    const abs = c < 0 ? -c : c;
    return sign * (abs <= 0.0031308 ? 12.92 * abs : 1.055 * Math.pow(abs, 1 / 2.4) - 0.055);
  }

  // --- OKLab / OKLCH (Ottosson 2021-01-25 D65 exact) ---
  function linSrgbToOklab(r, g, b) {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ];
  }

  function oklabToLinSrgb(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;
    return [
      +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ];
  }

  function inSrgbGamut(rgb) {
    return (
      rgb[0] >= -1e-6 && rgb[0] <= 1.000001 &&
      rgb[1] >= -1e-6 && rgb[1] <= 1.000001 &&
      rgb[2] >= -1e-6 && rgb[2] <= 1.000001
    );
  }

  function rgbToOklab(r, g, b) {
    return linSrgbToOklab(srgbToLin(r / 255), srgbToLin(g / 255), srgbToLin(b / 255));
  }

  function rgbToOklch(r, g, b) {
    const lab = rgbToOklab(r, g, b);
    const C = Math.hypot(lab[1], lab[2]);
    let h = C < 1e-12 ? 0 : Math.atan2(lab[2], lab[1]);
    if (h < 0) h += TWO_PI;
    return [lab[0], C, h];
  }

  function oklchToSrgb(L, C, hRad) {
    if (L <= 0) return [0, 0, 0];
    if (L >= 1) return [255, 255, 255];
    const chroma = C < 0 ? 0 : C;
    const cosH = Math.cos(hRad);
    const sinH = Math.sin(hRad);
    let rgb = oklabToLinSrgb(L, chroma * cosH, chroma * sinH);
    if (!inSrgbGamut(rgb)) {
      let lo = 0;
      let hi = chroma;
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) * 0.5;
        if (inSrgbGamut(oklabToLinSrgb(L, mid * cosH, mid * sinH))) lo = mid;
        else hi = mid;
      }
      rgb = oklabToLinSrgb(L, lo * cosH, lo * sinH);
    }
    return [
      clampByte(linToSrgb(clamp(rgb[0], 0, 1)) * 255),
      clampByte(linToSrgb(clamp(rgb[1], 0, 1)) * 255),
      clampByte(linToSrgb(clamp(rgb[2], 0, 1)) * 255),
    ];
  }

  function oklabToSrgb(L, a, b) {
    const C = Math.hypot(a, b);
    const h = C < 1e-12 ? 0 : Math.atan2(b, a);
    return oklchToSrgb(L, C, h);
  }

  function linSrgbToGamutSrgb255(r, g, b) {
    if (inSrgbGamut([r, g, b])) {
      return [
        clampByte(linToSrgb(clamp(r, 0, 1)) * 255),
        clampByte(linToSrgb(clamp(g, 0, 1)) * 255),
        clampByte(linToSrgb(clamp(b, 0, 1)) * 255),
      ];
    }
    const lab = linSrgbToOklab(r, g, b);
    return oklabToSrgb(lab[0], lab[1], lab[2]);
  }

  // --- CIE XYZ / Lab / LCH / Wide-Gamut Space Conversions (CSS Color 4) ---
  const D50_X = 0.3457 / 0.3585;
  const D50_Y = 1.0;
  const D50_Z = (1.0 - 0.3457 - 0.3585) / 0.3585;
  const LAB_EPSILON = 216 / 24389;
  const LAB_KAPPA = 24389 / 27;

  function xyzD65ToLinSrgb(x, y, z) {
    return [
      3.2409699419045226 * x - 1.537383177570094 * y - 0.4986107602930034 * z,
      -0.9692436362808796 * x + 1.8759675015077202 * y + 0.04155505740717559 * z,
      0.05563007969699366 * x - 0.20397695888897652 * y + 1.0569715142428786 * z,
    ];
  }

  function linSrgbToXyzD65(r, g, b) {
    return [
      0.41239079926595934 * r + 0.357584339383878 * g + 0.1804807884018343 * b,
      0.21263900587151027 * r + 0.715168678767756 * g + 0.07219231536073371 * b,
      0.01933081871559182 * r + 0.11919477979462598 * g + 0.9505321522496607 * b,
    ];
  }

  function xyzD50ToXyzD65(x, y, z) {
    return [
      0.9554734527042182 * x - 0.023098536874261423 * y + 0.0632593086610217 * z,
      -0.028369706963208136 * x + 1.0099954580058226 * y + 0.021041398966943008 * z,
      0.012314001688319899 * x - 0.020507696433477912 * y + 1.3303659366080753 * z,
    ];
  }

  function xyzD65ToXyzD50(x, y, z) {
    return [
      1.0479298208405488 * x + 0.022946793341019088 * y - 0.05019222954313557 * z,
      0.029627815688159344 * x + 0.990434484573249 * y - 0.01707382502938514 * z,
      -0.009243058152591178 * x + 0.015055144896577895 * y + 0.7518742899580008 * z,
    ];
  }

  function cieLabToXyzD50(L, a, b) {
    const f1 = (L + 16) / 116;
    const f0 = a / 500 + f1;
    const f2 = f1 - b / 200;
    const f03 = f0 * f0 * f0;
    const f23 = f2 * f2 * f2;
    const x = f03 > LAB_EPSILON ? f03 : (116 * f0 - 16) / LAB_KAPPA;
    const y = L > LAB_KAPPA * LAB_EPSILON ? Math.pow((L + 16) / 116, 3) : L / LAB_KAPPA;
    const z = f23 > LAB_EPSILON ? f23 : (116 * f2 - 16) / LAB_KAPPA;
    return [x * D50_X, y * D50_Y, z * D50_Z];
  }

  function xyzD50ToCieLab(x, y, z) {
    const xn = x / D50_X;
    const yn = y / D50_Y;
    const zn = z / D50_Z;
    const fx = xn > LAB_EPSILON ? Math.cbrt(xn) : (LAB_KAPPA * xn + 16) / 116;
    const fy = yn > LAB_EPSILON ? Math.cbrt(yn) : (LAB_KAPPA * yn + 16) / 116;
    const fz = zn > LAB_EPSILON ? Math.cbrt(zn) : (LAB_KAPPA * zn + 16) / 116;
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }

  function cieLabToSrgb(L, a, b) {
    const d50 = cieLabToXyzD50(L, a, b);
    const d65 = xyzD50ToXyzD65(d50[0], d50[1], d50[2]);
    const lin = xyzD65ToLinSrgb(d65[0], d65[1], d65[2]);
    return linSrgbToGamutSrgb255(lin[0], lin[1], lin[2]);
  }

  function rgbToCieLab(r, g, b) {
    const d65 = linSrgbToXyzD65(srgbToLin(r / 255), srgbToLin(g / 255), srgbToLin(b / 255));
    const d50 = xyzD65ToXyzD50(d65[0], d65[1], d65[2]);
    return xyzD50ToCieLab(d50[0], d50[1], d50[2]);
  }

  function hslToSrgb(hDeg, sPct, lPct) {
    const h = mod360(hDeg);
    const s = clamp(sPct, 0, 100) / 100;
    const l = clamp(lPct, 0, 100) / 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return [clampByte((r + m) * 255), clampByte((g + m) * 255), clampByte((b + m) * 255)];
  }

  function rgbToHsl(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (d > 1e-12) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (max === rn) h = ((gn - bn) / d) % 6;
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h = mod360(h * 60);
    }
    return [h, s * 100, l * 100];
  }

  function hwbToSrgb(hDeg, wPct, bPct) {
    const w = wPct / 100;
    const b = bPct / 100;
    if (w + b >= 1) {
      const gray = clampByte((w / (w + b)) * 255);
      return [gray, gray, gray];
    }
    const pure = hslToSrgb(hDeg, 100, 50);
    const f = 1 - w - b;
    return [
      clampByte((pure[0] / 255 * f + w) * 255),
      clampByte((pure[1] / 255 * f + w) * 255),
      clampByte((pure[2] / 255 * f + w) * 255),
    ];
  }

  // --- Contrast & Compositing ---
  function relativeLuminance(r, g, b) {
    return (
      0.2126 * srgbToLin(r / 255) +
      0.7152 * srgbToLin(g / 255) +
      0.0722 * srgbToLin(b / 255)
    );
  }

  function apcaY(r, g, b) {
    return (
      0.2126729 * Math.pow(r / 255, 2.4) +
      0.7151522 * Math.pow(g / 255, 2.4) +
      0.0721750 * Math.pow(b / 255, 2.4)
    );
  }

  // APCA-W3 0.0.98G-4g signed Lc (~ -108..+106). Negative = light text on dark bg.
  function apcaLc(txtRgb, bgRgb) {
    const t = toRgbTuple(txtRgb);
    const bg = toRgbTuple(bgRgb);
    let yT = apcaY(t[0], t[1], t[2]);
    let yB = apcaY(bg[0], bg[1], bg[2]);
    if (yT <= 0.022) yT += Math.pow(0.022 - yT, 1.414);
    if (yB <= 0.022) yB += Math.pow(0.022 - yB, 1.414);
    if (Math.abs(yB - yT) < 0.0005) return 0;
    if (yB > yT) {
      const s = (Math.pow(yB, 0.56) - Math.pow(yT, 0.57)) * 1.14;
      return (s < 0.1 ? 0 : s - 0.027) * 100;
    }
    const s = (Math.pow(yB, 0.65) - Math.pow(yT, 0.62)) * 1.14;
    return (s > -0.1 ? 0 : s + 0.027) * 100;
  }

  function wcagContrast(c1, c2) {
    const a = toRgbTuple(c1);
    const b = toRgbTuple(c2);
    const l1 = relativeLuminance(a[0], a[1], a[2]);
    const l2 = relativeLuminance(b[0], b[1], b[2]);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function compositeOver(src, dst) {
    const sa = clamp(src.a === undefined ? 1 : src.a, 0, 1);
    const da = clamp(dst.a === undefined ? 1 : dst.a, 0, 1);
    const outA = sa + da * (1 - sa);
    if (outA <= 1e-12) return { r: 0, g: 0, b: 0, a: 0 };
    const inv = da * (1 - sa);
    return {
      r: clampByte((src.r * sa + dst.r * inv) / outA),
      g: clampByte((src.g * sa + dst.g * inv) / outA),
      b: clampByte((src.b * sa + dst.b * inv) / outA),
      a: clamp(outA, 0, 1),
    };
  }

  function toHexByte(n) {
    const s = clampByte(n).toString(16);
    return s.length === 1 ? "0" + s : s;
  }

  function formatRgba(r, g, b, a) {
    const alpha = a === undefined ? 1 : clamp(a, 0, 1);
    const ri = clampByte(r);
    const gi = clampByte(g);
    const bi = clampByte(b);
    if (alpha >= 0.999) {
      return "#" + toHexByte(ri) + toHexByte(gi) + toHexByte(bi);
    }
    const aRounded = Math.round(alpha * 1000) / 1000;
    return "rgba(" + ri + ", " + gi + ", " + bi + ", " + aRounded + ")";
  }

  // --- CSS Color 4 & 5 Pure-JS Parser (Bounded LRU Cache, Zero Canvas2D) ---
  const parseCache = new Map();

  function cacheGet(key) {
    if (!parseCache.has(key)) return undefined;
    const val = parseCache.get(key);
    parseCache.delete(key);
    parseCache.set(key, val);
    return val;
  }

  function cacheSet(key, val) {
    if (parseCache.has(key)) {
      parseCache.delete(key);
    } else if (parseCache.size >= MAX_CACHE_SIZE) {
      const oldestKey = parseCache.keys().next().value;
      parseCache.delete(oldestKey);
    }
    parseCache.set(key, val);
  }

  function cloneColor(c) {
    if (!c) return null;
    if (c.isLightDark) return { r: c.r, g: c.g, b: c.b, a: c.a, isLightDark: true };
    return { r: c.r, g: c.g, b: c.b, a: c.a };
  }

  const RE_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
  const RE_PERCENT = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)%$/i;
  const RE_ANGLE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/i;
  const RE_HEX = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  const RE_UNSUPPORTED_FUNC = /\b(?:var|calc|env|attr|min|max|clamp)\s*\(/i;
  const REJECT_KEYWORDS = new Set([
    "currentcolor",
    "inherit",
    "initial",
    "unset",
    "revert",
    "revert-layer",
    "none",
    "auto",
  ]);

  function parseNumber(tok) {
    if (!RE_NUMBER.test(tok)) return null;
    const n = Number(tok);
    return Number.isFinite(n) ? n : null;
  }

  function parsePercent(tok) {
    const m = RE_PERCENT.exec(tok);
    if (!m) return null;
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : null;
  }

  function parseAlphaToken(tok, allowNone) {
    if (allowNone && tok === "none") return 0;
    const pct = parsePercent(tok);
    if (pct !== null) return clamp(pct / 100, 0, 1);
    const num = parseNumber(tok);
    if (num !== null) return clamp(num, 0, 1);
    return null;
  }

  function parseAngleDeg(tok, allowNone) {
    if (allowNone && tok === "none") return 0;
    const m = RE_ANGLE.exec(tok);
    if (!m) return null;
    const n = Number(m[1]);
    if (!Number.isFinite(n)) return null;
    const unit = (m[2] || "deg").toLowerCase();
    if (unit === "deg") return n;
    if (unit === "rad") return n * RAD_TO_DEG;
    if (unit === "grad") return n * 0.9;
    if (unit === "turn") return n * 360;
    return null;
  }

  function parseChannel(tok, pctScale, allowNone) {
    if (allowNone && tok === "none") return 0;
    const pct = parsePercent(tok);
    if (pct !== null) return (pct / 100) * pctScale;
    const num = parseNumber(tok);
    if (num !== null) return num;
    return null;
  }

  function splitTopLevelCommas(str) {
    const parts = [];
    let depth = 0;
    let quote = "";
    let start = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === "\\" && i + 1 < str.length) { i++; continue; }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "(") {
        depth++;
      } else if (ch === ")") {
        depth--;
        if (depth < 0) return null;
      } else if (ch === "," && depth === 0) {
        parts.push(str.slice(start, i).trim());
        start = i + 1;
      }
    }
    if (depth !== 0 || quote) return null;
    parts.push(str.slice(start).trim());
    return parts;
  }

  function splitTopLevelTokens(str) {
    const tokens = [];
    let depth = 0;
    let quote = "";
    let tokStart = -1;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === "\\" && i + 1 < str.length) { i++; continue; }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        if (tokStart === -1) tokStart = i;
        quote = ch;
      } else if (ch === "(") {
        if (tokStart === -1) tokStart = i;
        depth++;
      } else if (ch === ")") {
        depth--;
        if (depth < 0) return null;
      } else if (depth === 0 && (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f")) {
        if (tokStart !== -1) {
          tokens.push({ text: str.slice(tokStart, i), start: tokStart, end: i });
          tokStart = -1;
        }
      } else if (tokStart === -1) {
        tokStart = i;
      }
    }
    if (depth !== 0 || quote) return null;
    if (tokStart !== -1) {
      tokens.push({ text: str.slice(tokStart), start: tokStart, end: str.length });
    }
    return tokens;
  }

  function parseModernSlash(argsStr) {
    const slashIdx = argsStr.indexOf("/");
    if (slashIdx === -1) {
      const main = argsStr.trim().split(/\s+/).filter(Boolean);
      return { main, alphaTok: null };
    }
    if (argsStr.indexOf("/", slashIdx + 1) !== -1) return null;
    const left = argsStr.slice(0, slashIdx).trim();
    const right = argsStr.slice(slashIdx + 1).trim();
    if (!left || !right) return null;
    const rightParts = right.split(/\s+/);
    if (rightParts.length !== 1) return null;
    return { main: left.split(/\s+/).filter(Boolean), alphaTok: rightParts[0] };
  }

  function parseHex(str) {
    const m = RE_HEX.exec(str);
    if (!m) return null;
    const h = m[1];
    if (h.length === 3) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16),
        a: 1,
      };
    }
    if (h.length === 4) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16),
        a: parseInt(h[3] + h[3], 16) / 255,
      };
    }
    if (h.length === 6) {
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: 1,
      };
    }
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: parseInt(h.slice(6, 8), 16) / 255,
    };
  }

  function parseRgbFunc(argsStr) {
    const hasComma = argsStr.includes(",");
    if (hasComma) {
      if (argsStr.includes("/")) return null;
      const parts = argsStr.split(",").map((p) => p.trim());
      if (parts.length !== 3 && parts.length !== 4) return null;
      let pctCount = 0;
      const chans = [];
      for (let i = 0; i < 3; i++) {
        const pct = parsePercent(parts[i]);
        if (pct !== null) {
          pctCount++;
          chans.push((pct / 100) * 255);
        } else {
          const num = parseNumber(parts[i]);
          if (num === null) return null;
          chans.push(num);
        }
      }
      // Legacy comma syntax forbids mixing numbers and percentages
      if (pctCount !== 0 && pctCount !== 3) return null;
      let a = 1;
      if (parts.length === 4) {
        a = parseAlphaToken(parts[3], false);
        if (a === null) return null;
      }
      return { r: clampByte(chans[0]), g: clampByte(chans[1]), b: clampByte(chans[2]), a };
    }
    const parsed = parseModernSlash(argsStr);
    if (!parsed || parsed.main.length !== 3) return null;
    const r = parseChannel(parsed.main[0], 255, true);
    const g = parseChannel(parsed.main[1], 255, true);
    const b = parseChannel(parsed.main[2], 255, true);
    if (r === null || g === null || b === null) return null;
    let a = 1;
    if (parsed.alphaTok !== null) {
      a = parseAlphaToken(parsed.alphaTok, true);
      if (a === null) return null;
    }
    return { r: clampByte(r), g: clampByte(g), b: clampByte(b), a };
  }

  function parseHslFunc(argsStr) {
    const hasComma = argsStr.includes(",");
    if (hasComma) {
      if (argsStr.includes("/")) return null;
      const parts = argsStr.split(",").map((p) => p.trim());
      if (parts.length !== 3 && parts.length !== 4) return null;
      const h = parseAngleDeg(parts[0], false);
      const s = parsePercent(parts[1]);
      const l = parsePercent(parts[2]);
      if (h === null || s === null || l === null) return null;
      let a = 1;
      if (parts.length === 4) {
        a = parseAlphaToken(parts[3], false);
        if (a === null) return null;
      }
      const rgb = hslToSrgb(h, s, l);
      return { r: rgb[0], g: rgb[1], b: rgb[2], a };
    }
    const parsed = parseModernSlash(argsStr);
    if (!parsed || parsed.main.length !== 3) return null;
    const h = parseAngleDeg(parsed.main[0], true);
    const s = parseChannel(parsed.main[1], 100, true);
    const l = parseChannel(parsed.main[2], 100, true);
    if (h === null || s === null || l === null) return null;
    let a = 1;
    if (parsed.alphaTok !== null) {
      a = parseAlphaToken(parsed.alphaTok, true);
      if (a === null) return null;
    }
    const rgb = hslToSrgb(h, s, l);
    return { r: rgb[0], g: rgb[1], b: rgb[2], a };
  }

  function parseHwbFunc(argsStr) {
    if (argsStr.includes(",")) return null;
    const parsed = parseModernSlash(argsStr);
    if (!parsed || parsed.main.length !== 3) return null;
    const h = parseAngleDeg(parsed.main[0], true);
    const w = parseChannel(parsed.main[1], 100, true);
    const b = parseChannel(parsed.main[2], 100, true);
    if (h === null || w === null || b === null) return null;
    let a = 1;
    if (parsed.alphaTok !== null) {
      a = parseAlphaToken(parsed.alphaTok, true);
      if (a === null) return null;
    }
    const rgb = hwbToSrgb(h, clamp(w, 0, 100), clamp(b, 0, 100));
    return { r: rgb[0], g: rgb[1], b: rgb[2], a };
  }

  function parseOklchFunc(argsStr) {
    if (argsStr.includes(",")) return null;
    const parsed = parseModernSlash(argsStr);
    if (!parsed || parsed.main.length !== 3) return null;
    const L = parseChannel(parsed.main[0], 1, true);
    const C = parseChannel(parsed.main[1], 0.4, true);
    const H = parseAngleDeg(parsed.main[2], true);
    if (L === null || C === null || H === null) return null;
    let a = 1;
    if (parsed.alphaTok !== null) {
      a = parseAlphaToken(parsed.alphaTok, true);
      if (a === null) return null;
    }
    const rgb = oklchToSrgb(clamp(L, 0, 1), Math.max(0, C), mod360(H) * DEG_TO_RAD);
    return { r: rgb[0], g: rgb[1], b: rgb[2], a };
  }

  function parseOklabFunc(argsStr) {
    if (argsStr.includes(",")) return null;
    const parsed = parseModernSlash(argsStr);
    if (!parsed || parsed.main.length !== 3) return null;
    const L = parseChannel(parsed.main[0], 1, true);
    const aCh = parseChannel(parsed.main[1], 0.4, true);
    const bCh = parseChannel(parsed.main[2], 0.4, true);
    if (L === null || aCh === null || bCh === null) return null;
    let a = 1;
    if (parsed.alphaTok !== null) {
      a = parseAlphaToken(parsed.alphaTok, true);
      if (a === null) return null;
    }
    const rgb = oklabToSrgb(clamp(L, 0, 1), aCh, bCh);
    return { r: rgb[0], g: rgb[1], b: rgb[2], a };
  }

  function parseLabFunc(argsStr) {
    if (argsStr.includes(",")) return null;
    const parsed = parseModernSlash(argsStr);
    if (!parsed || parsed.main.length !== 3) return null;
    const L = parseChannel(parsed.main[0], 100, true);
    const aCh = parseChannel(parsed.main[1], 125, true);
    const bCh = parseChannel(parsed.main[2], 125, true);
    if (L === null || aCh === null || bCh === null) return null;
    let a = 1;
    if (parsed.alphaTok !== null) {
      a = parseAlphaToken(parsed.alphaTok, true);
      if (a === null) return null;
    }
    const rgb = cieLabToSrgb(clamp(L, 0, 100), aCh, bCh);
    return { r: rgb[0], g: rgb[1], b: rgb[2], a };
  }

  function parseLchFunc(argsStr) {
    if (argsStr.includes(",")) return null;
    const parsed = parseModernSlash(argsStr);
    if (!parsed || parsed.main.length !== 3) return null;
    const L = parseChannel(parsed.main[0], 100, true);
    const C = parseChannel(parsed.main[1], 150, true);
    const H = parseAngleDeg(parsed.main[2], true);
    if (L === null || C === null || H === null) return null;
    let a = 1;
    if (parsed.alphaTok !== null) {
      a = parseAlphaToken(parsed.alphaTok, true);
      if (a === null) return null;
    }
    const hRad = mod360(H) * DEG_TO_RAD;
    const chroma = Math.max(0, C);
    const rgb = cieLabToSrgb(clamp(L, 0, 100), chroma * Math.cos(hRad), chroma * Math.sin(hRad));
    return { r: rgb[0], g: rgb[1], b: rgb[2], a };
  }

  function a98ToLin(c) {
    const sign = c < 0 ? -1 : 1;
    return sign * Math.pow(Math.abs(c), 563 / 256);
  }

  function proPhotoToLin(c) {
    const sign = c < 0 ? -1 : 1;
    const abs = Math.abs(c);
    return sign * (abs <= 16 / 512 ? abs / 16 : Math.pow(abs, 1.8));
  }

  function rec2020ToLin(c) {
    const sign = c < 0 ? -1 : 1;
    const abs = Math.abs(c);
    const alpha = 1.09929682680944;
    const beta = 0.018053968510807;
    return sign * (abs < beta * 4.5 ? abs / 4.5 : Math.pow((abs + alpha - 1) / alpha, 1 / 0.45));
  }

  function parseColorFunc(argsStr) {
    if (argsStr.includes(",")) return null;
    const parsed = parseModernSlash(argsStr);
    if (!parsed || parsed.main.length !== 4) return null;
    const space = parsed.main[0].toLowerCase();
    const c1 = parseChannel(parsed.main[1], 1, true);
    const c2 = parseChannel(parsed.main[2], 1, true);
    const c3 = parseChannel(parsed.main[3], 1, true);
    if (c1 === null || c2 === null || c3 === null) return null;
    let a = 1;
    if (parsed.alphaTok !== null) {
      a = parseAlphaToken(parsed.alphaTok, true);
      if (a === null) return null;
    }

    let lin;
    if (space === "srgb") {
      lin = [srgbToLin(c1), srgbToLin(c2), srgbToLin(c3)];
    } else if (space === "srgb-linear") {
      lin = [c1, c2, c3];
    } else if (space === "display-p3") {
      const pr = srgbToLin(c1);
      const pg = srgbToLin(c2);
      const pb = srgbToLin(c3);
      lin = [
        1.2249401762805587 * pr - 0.2249401762805588 * pg,
        -0.04205695470968834 * pr + 1.0420569547096885 * pg,
        -0.01963755459033443 * pr - 0.07863604555063235 * pg + 1.0982736001409668 * pb,
      ];
    } else if (space === "a98-rgb") {
      const ar = a98ToLin(c1);
      const ag = a98ToLin(c2);
      const ab = a98ToLin(c3);
      const x = 0.5766690429101305 * ar + 0.1855582379065463 * ag + 0.1882286462349947 * ab;
      const y = 0.29734497525053605 * ar + 0.6273635662554661 * ag + 0.07529145849399788 * ab;
      const z = 0.02703136138641234 * ar + 0.07068885253582723 * ag + 0.9913375368376388 * ab;
      lin = xyzD65ToLinSrgb(x, y, z);
    } else if (space === "prophoto-rgb") {
      const pr = proPhotoToLin(c1);
      const pg = proPhotoToLin(c2);
      const pb = proPhotoToLin(c3);
      const x50 = 0.7977604896723027 * pr + 0.13518583717574031 * pg + 0.0313493495815248 * pb;
      const y50 = 0.2880711282292934 * pr + 0.7118432178101014 * pg + 0.00008565396060525902 * pb;
      const z50 = 0.8251046025104601 * pb;
      const d65 = xyzD50ToXyzD65(x50, y50, z50);
      lin = xyzD65ToLinSrgb(d65[0], d65[1], d65[2]);
    } else if (space === "rec2020") {
      const rr = rec2020ToLin(c1);
      const rg = rec2020ToLin(c2);
      const rb = rec2020ToLin(c3);
      const x = 0.6369580483012914 * rr + 0.14461690358620832 * rg + 0.1688809751641721 * rb;
      const y = 0.2627002120112671 * rr + 0.6779980715188708 * rg + 0.05930171646986196 * rb;
      const z = 0.028072693049087428 * rg + 1.060985057710791 * rb;
      lin = xyzD65ToLinSrgb(x, y, z);
    } else if (space === "xyz" || space === "xyz-d65") {
      lin = xyzD65ToLinSrgb(c1, c2, c3);
    } else if (space === "xyz-d50") {
      const d65 = xyzD50ToXyzD65(c1, c2, c3);
      lin = xyzD65ToLinSrgb(d65[0], d65[1], d65[2]);
    } else {
      return null;
    }

    const rgb = linSrgbToGamutSrgb255(lin[0], lin[1], lin[2]);
    return { r: rgb[0], g: rgb[1], b: rgb[2], a };
  }

  function interpolateHue(h1, h2, t, method) {
    let a = mod360(h1);
    let b = mod360(h2);
    const diff = b - a;
    if (method === "shorter") {
      if (diff > 180) a += 360;
      else if (diff < -180) b += 360;
    } else if (method === "longer") {
      if (diff > 0 && diff < 180) a += 360;
      else if (diff > -180 && diff <= 0) b += 360;
    } else if (method === "increasing") {
      if (b < a) b += 360;
    } else if (method === "decreasing") {
      if (a < b) a += 360;
    }
    return mod360(a + (b - a) * t);
  }

  function parseColorMixComponent(str, depth) {
    const tokens = splitTopLevelTokens(str);
    if (!tokens || tokens.length === 0 || tokens.length > 2) return null;
    if (tokens.length === 1) {
      const c = parseColorInternal(tokens[0].text, depth + 1);
      return c ? { color: c, pct: null } : null;
    }
    // Either "<color> <pct>" or "<pct> <color>"
    const pFirst = parsePercent(tokens[0].text);
    if (pFirst !== null) {
      if (pFirst < 0 || pFirst > 100) return null;
      const c = parseColorInternal(tokens[1].text, depth + 1);
      return c ? { color: c, pct: pFirst / 100 } : null;
    }
    const pSecond = parsePercent(tokens[1].text);
    if (pSecond !== null) {
      if (pSecond < 0 || pSecond > 100) return null;
      const c = parseColorInternal(tokens[0].text, depth + 1);
      return c ? { color: c, pct: pSecond / 100 } : null;
    }
    return null;
  }

  const MIX_RECT_SPACES = new Set(["srgb", "srgb-linear", "oklab", "lab"]);
  const MIX_POLAR_SPACES = new Set(["oklch", "hsl", "lch"]);
  const HUE_METHODS = new Set(["shorter", "longer", "increasing", "decreasing"]);

  function parseColorMixFunc(argsStr, depth) {
    const parts = splitTopLevelCommas(argsStr);
    if (!parts || parts.length !== 3) return null;

    const spaceTokens = parts[0].toLowerCase().split(/\s+/).filter(Boolean);
    if (spaceTokens.length < 2 || spaceTokens[0] !== "in") return null;
    const space = spaceTokens[1];
    let hueMethod = "shorter";
    if (MIX_RECT_SPACES.has(space)) {
      if (spaceTokens.length !== 2) return null;
    } else if (MIX_POLAR_SPACES.has(space)) {
      if (spaceTokens.length === 4 && HUE_METHODS.has(spaceTokens[2]) && spaceTokens[3] === "hue") {
        hueMethod = spaceTokens[2];
      } else if (spaceTokens.length !== 2) {
        return null;
      }
    } else {
      return null;
    }

    const comp1 = parseColorMixComponent(parts[1], depth);
    const comp2 = parseColorMixComponent(parts[2], depth);
    if (!comp1 || !comp2) return null;

    let p1 = comp1.pct;
    let p2 = comp2.pct;
    if (p1 === null && p2 === null) {
      p1 = 0.5;
      p2 = 0.5;
    } else if (p1 === null) {
      p1 = 1 - p2;
    } else if (p2 === null) {
      p2 = 1 - p1;
    }

    const sum = p1 + p2;
    if (sum <= 0) return null;
    const alphaMultiplier = sum < 1 ? sum : 1;
    const w1 = p1 / sum;
    const w2 = p2 / sum;

    const c1 = comp1.color;
    const c2 = comp2.color;
    const a1 = c1.a;
    const a2 = c2.a;
    const aMix = w1 * a1 + w2 * a2;
    const aFinal = clamp(aMix * alphaMultiplier, 0, 1);
    if (aMix <= 1e-12) return { r: 0, g: 0, b: 0, a: 0 };

    const premul = (v1, v2) => (w1 * a1 * v1 + w2 * a2 * v2) / aMix;

    let rgb;
    if (space === "srgb") {
      rgb = [
        clampByte(premul(c1.r, c2.r)),
        clampByte(premul(c1.g, c2.g)),
        clampByte(premul(c1.b, c2.b)),
      ];
    } else if (space === "srgb-linear") {
      const r = premul(srgbToLin(c1.r / 255), srgbToLin(c2.r / 255));
      const g = premul(srgbToLin(c1.g / 255), srgbToLin(c2.g / 255));
      const b = premul(srgbToLin(c1.b / 255), srgbToLin(c2.b / 255));
      rgb = linSrgbToGamutSrgb255(r, g, b);
    } else if (space === "oklab") {
      const l1 = rgbToOklab(c1.r, c1.g, c1.b);
      const l2 = rgbToOklab(c2.r, c2.g, c2.b);
      rgb = oklabToSrgb(premul(l1[0], l2[0]), premul(l1[1], l2[1]), premul(l1[2], l2[2]));
    } else if (space === "lab") {
      const l1 = rgbToCieLab(c1.r, c1.g, c1.b);
      const l2 = rgbToCieLab(c2.r, c2.g, c2.b);
      rgb = cieLabToSrgb(premul(l1[0], l2[0]), premul(l1[1], l2[1]), premul(l1[2], l2[2]));
    } else if (space === "oklch") {
      const k1 = rgbToOklch(c1.r, c1.g, c1.b);
      const k2 = rgbToOklch(c2.r, c2.g, c2.b);
      const L = premul(k1[0], k2[0]);
      const C = premul(k1[1], k2[1]);
      let hDeg;
      if (k1[1] < 1e-6 && k2[1] < 1e-6) hDeg = 0;
      else if (k1[1] < 1e-6) hDeg = k2[2] * RAD_TO_DEG;
      else if (k2[1] < 1e-6) hDeg = k1[2] * RAD_TO_DEG;
      else hDeg = interpolateHue(k1[2] * RAD_TO_DEG, k2[2] * RAD_TO_DEG, w2, hueMethod);
      rgb = oklchToSrgb(L, C, hDeg * DEG_TO_RAD);
    } else if (space === "lch") {
      const l1 = rgbToCieLab(c1.r, c1.g, c1.b);
      const l2 = rgbToCieLab(c2.r, c2.g, c2.b);
      const C1 = Math.hypot(l1[1], l1[2]);
      const C2 = Math.hypot(l2[1], l2[2]);
      const H1 = C1 < 1e-6 ? 0 : mod360(Math.atan2(l1[2], l1[1]) * RAD_TO_DEG);
      const H2 = C2 < 1e-6 ? 0 : mod360(Math.atan2(l2[2], l2[1]) * RAD_TO_DEG);
      const L = premul(l1[0], l2[0]);
      const C = premul(C1, C2);
      let hDeg;
      if (C1 < 1e-6 && C2 < 1e-6) hDeg = 0;
      else if (C1 < 1e-6) hDeg = H2;
      else if (C2 < 1e-6) hDeg = H1;
      else hDeg = interpolateHue(H1, H2, w2, hueMethod);
      const hRad = hDeg * DEG_TO_RAD;
      rgb = cieLabToSrgb(L, C * Math.cos(hRad), C * Math.sin(hRad));
    } else {
      // hsl
      const h1 = rgbToHsl(c1.r, c1.g, c1.b);
      const h2 = rgbToHsl(c2.r, c2.g, c2.b);
      const S = premul(h1[1], h2[1]);
      const L = premul(h1[2], h2[2]);
      let hDeg;
      if (h1[1] < 1e-6 && h2[1] < 1e-6) hDeg = 0;
      else if (h1[1] < 1e-6) hDeg = h2[0];
      else if (h2[1] < 1e-6) hDeg = h1[0];
      else hDeg = interpolateHue(h1[0], h2[0], w2, hueMethod);
      rgb = hslToSrgb(hDeg, S, L);
    }

    return { r: rgb[0], g: rgb[1], b: rgb[2], a: aFinal };
  }

  function parseLightDarkFunc(argsStr, depth) {
    const parts = splitTopLevelCommas(argsStr);
    if (!parts || parts.length !== 2) return null;
    if (!parts[0] || !parts[1]) return null;
    const darkParsed = parseColorInternal(parts[1], depth + 1);
    if (!darkParsed) return null;
    return {
      r: darkParsed.r,
      g: darkParsed.g,
      b: darkParsed.b,
      a: darkParsed.a,
      isLightDark: true,
    };
  }

  function parseColorInternal(raw, depth) {
    if (typeof raw !== "string" || depth > MAX_PARSE_DEPTH) return null;
    const str = raw.trim();
    if (!str || str.length > MAX_COLOR_STR_LEN) return null;

    if (str[0] === "#") {
      return parseHex(str);
    }

    const lower = str.toLowerCase();
    if (REJECT_KEYWORDS.has(lower)) return null;

    if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, lower)) {
      if (lower === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
      return parseHex(NAMED_COLORS[lower]);
    }

    const openIdx = str.indexOf("(");
    if (openIdx === -1 || str[str.length - 1] !== ")") return null;

    const funcName = str.slice(0, openIdx).trim().toLowerCase();
    const inner = str.slice(openIdx + 1, -1).trim();

    if (funcName === "light-dark") {
      return parseLightDarkFunc(inner, depth);
    }
    if (funcName === "color-mix") {
      if (RE_UNSUPPORTED_FUNC.test(inner)) return null;
      return parseColorMixFunc(inner, depth);
    }

    if (RE_UNSUPPORTED_FUNC.test(str)) return null;

    // Reject unbalanced inner parens for simple color functions
    if (inner.includes("(") || inner.includes(")")) return null;

    switch (funcName) {
      case "rgb":
      case "rgba":
        return parseRgbFunc(inner);
      case "hsl":
      case "hsla":
        return parseHslFunc(inner);
      case "hwb":
        return parseHwbFunc(inner);
      case "oklch":
        return parseOklchFunc(inner);
      case "oklab":
        return parseOklabFunc(inner);
      case "lab":
        return parseLabFunc(inner);
      case "lch":
        return parseLchFunc(inner);
      case "color":
        return parseColorFunc(inner);
      default:
        return null;
    }
  }

  function parseColor(str) {
    if (typeof str !== "string") return null;
    const trimmed = str.trim();
    if (!trimmed || trimmed.length > MAX_COLOR_STR_LEN) return null;
    const cached = cacheGet(trimmed);
    if (cached !== undefined) return cloneColor(cached);
    const result = parseColorInternal(trimmed, 0);
    cacheSet(trimmed, result);
    return cloneColor(result);
  }

  // Tier 2 privacy-safe DOM probe fallback (reuses a single hidden <span>, never Canvas2D)
  let probeEl = null;

  function parseColorWithFallback(str) {
    const direct = parseColor(str);
    if (direct) return direct;
    if (typeof str !== "string") return null;
    const trimmed = str.trim();
    if (!trimmed || trimmed.length > MAX_COLOR_STR_LEN) return null;
    const lower = trimmed.toLowerCase();
    if (REJECT_KEYWORDS.has(lower) || /\bvar\s*\(/i.test(lower)) return null;
    if (typeof document === "undefined" || !document.documentElement || typeof getComputedStyle !== "function") {
      return null;
    }
    try {
      if (!probeEl || !probeEl.isConnected) {
        probeEl = document.createElement("span");
        probeEl.setAttribute("data-sl-color-probe", "");
        probeEl.style.cssText =
          "display:none!important;position:fixed!important;visibility:hidden!important;pointer-events:none!important;";
        document.documentElement.appendChild(probeEl);
      }
      probeEl.style.color = "";
      probeEl.style.color = trimmed;
      if (!probeEl.style.color) return null;
      const computed = getComputedStyle(probeEl).color;
      probeEl.style.color = "";
      return computed ? parseColor(computed) : null;
    } catch (_) {
      return null;
    }
  }

  // --- Semantic Mappers ---
  function makeMapResult(changed, rgb, a) {
    return {
      changed,
      css: formatRgba(rgb[0], rgb[1], rgb[2], a),
      rgb: [rgb[0], rgb[1], rgb[2]],
      a,
    };
  }

  function mapBackground(rgba) {
    const r = rgba.r;
    const g = rgba.g;
    const b = rgba.b;
    const a = rgba.a === undefined ? 1 : clamp(rgba.a, 0, 1);

    if (a <= 0.01) return makeMapResult(false, [r, g, b], a);

    const oklch = rgbToOklch(r, g, b);
    const L = oklch[0];
    const C = oklch[1];
    const hRad = oklch[2];

    // Already dark: leave untouched
    if (L <= 0.42) return makeMapResult(false, [r, g, b], a);

    // Vibrant brand CTA: preserve brand identity, cap L <= 0.52 and C <= 0.20 at exact hue h
    if (C >= 0.10 && L <= 0.70) {
      if (L <= 0.52 && C <= 0.20) return makeMapResult(false, [r, g, b], a);
      const newL = Math.min(L, 0.52);
      const newC = Math.min(C, 0.20);
      return makeMapResult(true, oklchToSrgb(newL, newC, hRad), a);
    }

    // Light surfaces (L > 0.42): nonlinear elevation curve
    const t = clamp((1 - L) / (1 - 0.42), 0, 1);
    const tPow = Math.pow(t, 0.45);
    const newL = 0.1964 + (0.39 - 0.1964) * tPow;

    let rgb;
    if (C < 0.012) {
      // Neutral light surface -> subtle cool charcoal tint
      const newC = 0.008 + 0.014 * tPow;
      rgb = oklchToSrgb(newL, newC, 272 * DEG_TO_RAD);
    } else {
      // Pastel tinted surface -> calm hue-preserved dark tint without amplifying faint chroma
      const newC = clamp(Math.min(C, Math.max(0.012, C * 0.65)), 0.012, 0.055);
      rgb = oklchToSrgb(newL, newC, hRad);
    }

    return makeMapResult(true, rgb, a);
  }

  function mapForeground(rgba, refBgRgb) {
    const bg = refBgRgb ? toRgbTuple(refBgRgb) : DARK_BG_RGB;
    const r = rgba.r;
    const g = rgba.g;
    const b = rgba.b;
    const a = rgba.a === undefined ? 1 : clamp(rgba.a, 0, 1);

    if (a <= 0.01) return makeMapResult(false, [r, g, b], a);

    const oklch = rgbToOklch(r, g, b);
    const L = oklch[0];
    const C = oklch[1];
    const hRad = oklch[2];

    const meets = (candidate) =>
      Math.abs(apcaLc(candidate, bg)) >= 55 && wcagContrast(candidate, bg) >= 4.5;

    // Explicit light background (e.g. preserved bright badge/button or un-darkened surface):
    // NEVER push foreground upward to white; keep dark text or darken downward to readable dark ink.
    if (refBgRgb) {
      const bgL = rgbToOklch(bg[0], bg[1], bg[2])[0];
      if (bgL > 0.58) {
        if (meets([r, g, b])) return makeMapResult(false, [r, g, b], a);
        const darkC = C < 0.035 ? 0.0085 : Math.min(C, 0.14);
        const darkH = C < 0.035 ? 265 * DEG_TO_RAD : hRad;
        let lo = 0.14;
        let hi = Math.min(L, 0.58);
        let bestRgb = oklchToSrgb(lo, darkC, darkH);
        if (hi > lo) {
          for (let i = 0; i < 16; i++) {
            const mid = (lo + hi) * 0.5;
            const cand = oklchToSrgb(mid, darkC, darkH);
            if (meets(cand)) {
              bestRgb = cand;
              lo = mid;
            } else {
              hi = mid;
            }
          }
        }
        return makeMapResult(true, bestRgb, a);
      }
    }

    // Already light: leave untouched unless an explicit elevated dark background fails contrast
    if (L >= 0.72) {
      if (!refBgRgb || meets([r, g, b])) {
        return makeMapResult(false, [r, g, b], a);
      }
      // Lift lightness along the same hue (or cool neutral) to satisfy contrast on elevated dark cards
      const liftC = C < 0.035 ? 0.0085 : C;
      const liftH = C < 0.035 ? 265 * DEG_TO_RAD : hRad;
      let lo = L;
      let hi = 0.98;
      let bestRgb = oklchToSrgb(hi, liftC, liftH);
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) * 0.5;
        const cand = oklchToSrgb(mid, liftC, liftH);
        if (meets(cand)) {
          bestRgb = cand;
          hi = mid;
        } else {
          lo = mid;
        }
      }
      return makeMapResult(true, bestRgb, a);
    }

    // If caller supplied an explicit reference background and contrast is already strong, leave untouched
    if (refBgRgb && meets([r, g, b])) {
      return makeMapResult(false, [r, g, b], a);
    }

    // Neutral dark text
    if (C < 0.035) {
      const newL = 0.9244 - (0.9244 - 0.66) * Math.pow(L / 0.72, 1.15);
      let rgb = oklchToSrgb(newL, 0.0085, 265 * DEG_TO_RAD);
      // When mapping against an explicit elevated/custom background, enforce contrast floor
      // so muted grays never drop below readable contrast on elevated dark cards or pills.
      if (refBgRgb && !meets(rgb)) {
        let lo = newL;
        let hi = 0.98;
        let bestRgb = oklchToSrgb(hi, 0.0085, 265 * DEG_TO_RAD);
        for (let i = 0; i < 16; i++) {
          const mid = (lo + hi) * 0.5;
          const cand = oklchToSrgb(mid, 0.0085, 265 * DEG_TO_RAD);
          if (meets(cand)) {
            bestRgb = cand;
            hi = mid;
          } else {
            lo = mid;
          }
        }
        rgb = bestRgb;
      }
      return makeMapResult(true, rgb, a);
    }

    // Chromatic text: preserve exact hue h, binary-search L' in [max(L, 0.66), 0.92]

    let lo = Math.max(L, 0.66);
    let hi = 0.92;
    const loRgb = oklchToSrgb(lo, C, hRad);
    if (meets(loRgb)) return makeMapResult(true, loRgb, a);

    let bestRgb = oklchToSrgb(hi, C, hRad);
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) * 0.5;
      const candidate = oklchToSrgb(mid, C, hRad);
      if (meets(candidate)) {
        bestRgb = candidate;
        hi = mid;
      } else {
        lo = mid;
      }
    }

    if (!meets(bestRgb)) {
      let lo2 = 0.92;
      let hi2 = 0.98;
      for (let i = 0; i < 12; i++) {
        const mid = (lo2 + hi2) * 0.5;
        const candidate = oklchToSrgb(mid, C, hRad);
        if (meets(candidate)) {
          bestRgb = candidate;
          hi2 = mid;
        } else {
          lo2 = mid;
        }
      }
    }

    return makeMapResult(true, bestRgb, a);
  }

  function mapBorder(rgba) {
    const r = rgba.r;
    const g = rgba.g;
    const b = rgba.b;
    const a = rgba.a === undefined ? 1 : clamp(rgba.a, 0, 1);

    if (a <= 0.01) return makeMapResult(false, [r, g, b], a);

    const oklch = rgbToOklch(r, g, b);
    const L = oklch[0];
    const C = oklch[1];
    const hRad = oklch[2];

    if (C < 0.08) {
      // Mid-dark neutral borders in [0.28, 0.48] stay untouched
      if (L >= 0.28 && L <= 0.48) return makeMapResult(false, [r, g, b], a);
      // Invert L into restrained structural range [0.28, 0.48]
      const newL = clamp(0.48 - 0.20 * L, 0.28, 0.48);
      const newC = C < 0.012 ? 0.018 : Math.min(C, 0.04);
      const newH = C < 0.012 ? 265 * DEG_TO_RAD : hRad;
      return makeMapResult(true, oklchToSrgb(newL, newC, newH), a);
    }

    // Chromatic borders: preserve hue h, clamp L into [0.48, 0.65]
    if (L >= 0.48 && L <= 0.65) return makeMapResult(false, [r, g, b], a);
    const newL = clamp(L, 0.48, 0.65);
    return makeMapResult(true, oklchToSrgb(newL, C, hRad), a);
  }

  function mapOutline(rgba, refBgRgb) {
    const bg = refBgRgb ? toRgbTuple(refBgRgb) : DARK_BG_RGB;
    const r = rgba.r;
    const g = rgba.g;
    const b = rgba.b;
    const a = rgba.a === undefined ? 1 : clamp(rgba.a, 0, 1);

    if (a <= 0.01) return makeMapResult(false, [r, g, b], a);

    const oklch = rgbToOklch(r, g, b);
    const L = oklch[0];
    const C = oklch[1];
    const hRad = oklch[2];

    // Already bright enough to remain clearly visible on dark surfaces
    if (L >= 0.68 && (Math.abs(apcaLc([r, g, b], bg)) >= 45 || wcagContrast([r, g, b], bg) >= 3.5)) {
      return makeMapResult(false, [r, g, b], a);
    }

    if (C < 0.035) {
      const baseL = 0.9244 - (0.9244 - 0.68) * Math.pow(clamp(L, 0, 0.72) / 0.72, 1.15);
      const newL = Math.max(baseL, 0.70);
      return makeMapResult(true, oklchToSrgb(newL, 0.0085, 265 * DEG_TO_RAD), a);
    }

    const meets = (candidate) =>
      Math.abs(apcaLc(candidate, bg)) >= 55 && wcagContrast(candidate, bg) >= 4.5;

    let lo = Math.max(L, 0.68);
    let hi = 0.92;
    const loRgb = oklchToSrgb(lo, C, hRad);
    if (meets(loRgb)) return makeMapResult(true, loRgb, a);

    let bestRgb = oklchToSrgb(hi, C, hRad);
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) * 0.5;
      const candidate = oklchToSrgb(mid, C, hRad);
      if (meets(candidate)) {
        bestRgb = candidate;
        hi = mid;
      } else {
        lo = mid;
      }
    }
    return makeMapResult(true, bestRgb, a);
  }

  // --- Gradient & Shadow Transformers (Paren-Balanced) ---
  const GRADIENT_FUNC_RE = /(?:^|[^a-z0-9_-])((?:-(?:webkit|moz)-)?(?:repeating-)?(?:linear|radial|conic)-gradient)\s*\(/gi;

  function findMatchingParen(str, openIdx) {
    let depth = 0;
    let quote = "";
    for (let i = openIdx; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === "\\" && i + 1 < str.length) { i++; continue; }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "(") {
        depth++;
      } else if (ch === ")") {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function findGradientSpans(cssValue) {
    const spans = [];
    if (typeof cssValue !== "string" || !/gradient/i.test(cssValue)) return spans;
    // Track url(...) ranges so a gradient substring inside a URL is never matched
    const urlRanges = [];
    const urlRe = /url\s*\(/gi;
    let um;
    while ((um = urlRe.exec(cssValue)) !== null) {
      const open = cssValue.indexOf("(", um.index);
      const close = findMatchingParen(cssValue, open);
      if (close !== -1) urlRanges.push([um.index, close]);
    }
    const inUrl = (pos) => {
      for (let i = 0; i < urlRanges.length; i++) {
        if (pos >= urlRanges[i][0] && pos <= urlRanges[i][1]) return true;
      }
      return false;
    };

    GRADIENT_FUNC_RE.lastIndex = 0;
    let m;
    while ((m = GRADIENT_FUNC_RE.exec(cssValue)) !== null) {
      const nameStart = m.index + m[0].indexOf(m[1]);
      if (inUrl(nameStart)) continue;
      const openIdx = cssValue.indexOf("(", nameStart);
      const closeIdx = findMatchingParen(cssValue, openIdx);
      if (closeIdx === -1) continue;
      spans.push({ openIdx, closeIdx });
      GRADIENT_FUNC_RE.lastIndex = closeIdx + 1;
    }
    return spans;
  }

  function isLikelyNonColorToken(tok) {
    if (!tok) return true;
    const ch = tok[0];
    if ((ch >= "0" && ch <= "9") || ch === "." || ch === "+" || ch === "-") return true;
    return false;
  }

  function processGradientArgs(inner, collector) {
    const rawArgs = splitTopLevelCommas(inner);
    if (!rawArgs) return { changed: false, text: inner };
    let changed = false;
    const outArgs = [];

    for (let i = 0; i < rawArgs.length; i++) {
      const arg = rawArgs[i];
      const tokens = splitTopLevelTokens(arg);
      if (!tokens || tokens.length === 0) {
        outArgs.push(arg);
        continue;
      }
      let argOut = arg;
      let offset = 0;
      for (let j = 0; j < tokens.length; j++) {
        const tok = tokens[j];
        if (isLikelyNonColorToken(tok.text)) continue;
        const parsed = parseColor(tok.text);
        if (!parsed) continue;
        if (collector) {
          collector.push(parsed);
        } else {
          let mapped = mapBackground(parsed);
          // Transparent bright stops (e.g. rgba(255,255,255,0) in scroll-fade gradients)
          // interpolate through bright gray unless their RGB also maps to the dark canvas.
          if (!mapped.changed && parsed.a <= 0.01) {
            const [L] = rgbToOklch(parsed.r, parsed.g, parsed.b);
            if (L > 0.55) {
              mapped = {
                changed: true,
                css: `rgba(${DARK_BG_RGB[0]}, ${DARK_BG_RGB[1]}, ${DARK_BG_RGB[2]}, 0)`,
              };
            }
          }
          if (mapped.changed) {
            changed = true;
            const s = tok.start + offset;
            const e = tok.end + offset;
            argOut = argOut.slice(0, s) + mapped.css + argOut.slice(e);
            offset += mapped.css.length - (tok.end - tok.start);
          }
        }
        break; // At most one color per gradient color-stop
      }
      outArgs.push(argOut);
    }

    return { changed, text: changed ? outArgs.join(", ") : inner };
  }

  function transformGradient(cssValue) {
    if (typeof cssValue !== "string") return { changed: false, css: "" };
    const spans = findGradientSpans(cssValue);
    if (spans.length === 0) return { changed: false, css: cssValue };

    let anyChanged = false;
    let out = "";
    let cursor = 0;
    for (let i = 0; i < spans.length; i++) {
      const { openIdx, closeIdx } = spans[i];
      const inner = cssValue.slice(openIdx + 1, closeIdx);
      const res = processGradientArgs(inner, null);
      if (res.changed) {
        anyChanged = true;
        out += cssValue.slice(cursor, openIdx + 1) + res.text;
        cursor = closeIdx;
      }
    }
    if (!anyChanged) return { changed: false, css: cssValue };
    out += cssValue.slice(cursor);
    return { changed: true, css: out };
  }

  function extractGradientColors(cssValue) {
    const colors = [];
    if (typeof cssValue !== "string") return colors;
    const spans = findGradientSpans(cssValue);
    for (let i = 0; i < spans.length; i++) {
      const inner = cssValue.slice(spans[i].openIdx + 1, spans[i].closeIdx);
      processGradientArgs(inner, colors);
    }
    return colors;
  }

  function transformShadow(cssValue) {
    if (typeof cssValue !== "string") return { changed: false, css: "" };
    const trimmed = cssValue.trim();
    if (!trimmed || trimmed.toLowerCase() === "none") {
      return { changed: false, css: cssValue };
    }

    const layers = splitTopLevelCommas(cssValue);
    if (!layers) return { changed: false, css: cssValue };

    let anyChanged = false;
    const outLayers = [];

    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      const tokens = splitTopLevelTokens(layer);
      if (!tokens || tokens.length === 0) {
        outLayers.push(layer);
        continue;
      }
      let hasInset = false;
      const lengthsPx = [];
      for (let j = 0; j < tokens.length; j++) {
        const lower = tokens[j].text.toLowerCase();
        if (lower === "inset") {
          hasInset = true;
        } else {
          const lm = /^([+-]?\d+(?:\.\d+)?)(px|rem|em|vw|vh|%)?$/i.exec(lower);
          if (lm) {
            const val = parseFloat(lm[1]);
            const unit = lm[2] || "px";
            const px = unit === "rem" || unit === "em" ? val * 16 : val;
            lengthsPx.push(px);
          }
        }
      }
      // Large inset shadow fills (e.g. Bootstrap/UXCore `inset 0 0 0 9999px #e0f2f2`) act as backgrounds, not borders!
      const isInsetBgFill = hasInset && lengthsPx.length >= 4 && Math.abs(lengthsPx[3]) >= 40;

      let layerOut = layer;
      for (let j = 0; j < tokens.length; j++) {
        const tok = tokens[j];
        if (isLikelyNonColorToken(tok.text) || tok.text.toLowerCase() === "inset") continue;
        const parsed = parseColor(tok.text);
        if (!parsed) continue;

        if (parsed.a > 0.01) {
          const L = rgbToOklch(parsed.r, parsed.g, parsed.b)[0];
          let replacement = null;
          if (isInsetBgFill) {
            const mapped = mapBackground(parsed);
            if (mapped.changed) replacement = mapped.css;
          } else if (L < 0.35) {
            if (parsed.a < 0.35) {
              const boostedA = Math.min(parsed.a * 1.4, 0.55);
              replacement = formatRgba(parsed.r, parsed.g, parsed.b, boostedA);
            }
          } else if (L > 0.65) {
            const mapped = mapBorder(parsed);
            if (mapped.changed) replacement = mapped.css;
          }
          if (replacement !== null) {
            anyChanged = true;
            layerOut = layer.slice(0, tok.start) + replacement + layer.slice(tok.end);
          }
        }
        break; // At most one color per shadow layer
      }
      outLayers.push(layerOut);
    }

    if (!anyChanged) return { changed: false, css: cssValue };
    return { changed: true, css: outLayers.join(", ") };
  }

  function cleanupProbe() {
    if (probeEl) {
      try { probeEl.remove(); } catch {}
      probeEl = null;
    }
  }

  const api = {
    DARK_BG_HEX,
    DARK_BG_RGB,
    DARK_FG_HEX,
    DARK_FG_RGB,
    NAMED_COLORS,
    parseColor,
    parseColorWithFallback,
    cleanupProbe,
    srgbToLin,
    linToSrgb,
    rgbToOklab,
    rgbToOklch,
    oklchToSrgb,
    relativeLuminance,
    apcaLc,
    wcagContrast,
    compositeOver,
    formatRgba,
    mapBackground,
    mapForeground,
    mapBorder,
    mapOutline,
    transformGradient,
    extractGradientColors,
    transformShadow,
  };

  if (typeof globalThis !== "undefined") {
    globalThis.__SuperLevelsDark = globalThis.__SuperLevelsDark || {};
    globalThis.__SuperLevelsDark.color = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
