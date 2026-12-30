(function () {
  "use strict";

  const DARK_UA_CANVAS = { r: 18, g: 18, b: 18, a: 1 };
  const LIGHT_UA_CANVAS = { r: 255, g: 255, b: 255, a: 1 };

  const DARK_THEME_ATTR_TOKENS = new Set([
    "dark",
    "night",
    "dim",
    "midnight",
    "obsidian",
    "dracula",
    "mocha",
  ]);
  const LIGHT_THEME_ATTR_TOKENS = new Set(["light", "day", "bright"]);
  const DARK_CLASS_TOKENS = new Set([
    "dark",
    "theme-dark",
    "dark-mode",
    "dark-theme",
  ]);
  const LIGHT_CLASS_TOKENS = new Set([
    "light",
    "theme-light",
    "light-mode",
    "light-theme",
  ]);
  const THEME_ATTR_NAMES = [
    "data-theme",
    "data-color-mode",
    "data-bs-theme",
    "data-mode",
    "data-appearance",
    "data-mui-color-scheme",
  ];

  const MEDIA_TAGS = new Set([
    "IMG",
    "VIDEO",
    "PICTURE",
    "CANVAS",
    "SVG",
    "AUDIO",
  ]);
  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "LINK",
    "META",
    "TITLE",
    "NOSCRIPT",
    "TEMPLATE",
  ]);

  const COLOR_PROPS = new Set([
    "color",
    "background",
    "background-color",
    "background-image",
    "border-color",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "outline-color",
    "fill",
    "stroke",
    "caret-color",
    "text-decoration-color",
    "accent-color",
    "color-scheme",
  ]);
  const ROOT_THEME_PROPS = new Set([
    "background",
    "background-color",
    "color",
    "color-scheme",
  ]);

  const NAMED_COLORS = {
    transparent: { r: 0, g: 0, b: 0, a: 0 },
    black: { r: 0, g: 0, b: 0, a: 1 },
    white: { r: 255, g: 255, b: 255, a: 1 },
    gray: { r: 128, g: 128, b: 128, a: 1 },
    grey: { r: 128, g: 128, b: 128, a: 1 },
    silver: { r: 192, g: 192, b: 192, a: 1 },
    red: { r: 255, g: 0, b: 0, a: 1 },
    green: { r: 0, g: 128, b: 0, a: 1 },
    blue: { r: 0, g: 0, b: 255, a: 1 },
    navy: { r: 0, g: 0, b: 128, a: 1 },
    yellow: { r: 255, g: 255, b: 0, a: 1 },
    cyan: { r: 0, g: 255, b: 255, a: 1 },
    magenta: { r: 255, g: 0, b: 255, a: 1 },
    orange: { r: 255, g: 165, b: 0, a: 1 },
    purple: { r: 128, g: 0, b: 128, a: 1 },
  };

  function clamp01(v) {
    if (!Number.isFinite(v)) return 0;
    if (v <= 0) return 0;
    if (v >= 1) return 1;
    return v;
  }

  function clamp255(v) {
    if (!Number.isFinite(v)) return 0;
    if (v <= 0) return 0;
    if (v >= 255) return 255;
    return v;
  }

  function round3(v) {
    return Math.round(v * 1000) / 1000;
  }

  function getActiveColorApi(explicit) {
    if (explicit && typeof explicit === "object") return explicit;
    if (
      typeof globalThis !== "undefined" &&
      globalThis.__SuperLevelsDark &&
      globalThis.__SuperLevelsDark.color
    ) {
      return globalThis.__SuperLevelsDark.color;
    }
    return null;
  }

  function srgbToLinear(c) {
    const v = clamp01(c / 255);
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function fallbackRelativeLuminance(rgba) {
    if (!rgba) return 1;
    return (
      0.2126 * srgbToLinear(rgba.r) +
      0.7152 * srgbToLinear(rgba.g) +
      0.0722 * srgbToLinear(rgba.b)
    );
  }

  function parseNumberOrPercent(token, max) {
    if (!token) return NaN;
    const t = token.trim().toLowerCase();
    if (t === "none") return 0;
    if (t.endsWith("%")) {
      const n = Number(t.slice(0, -1));
      return Number.isFinite(n) ? (n / 100) * max : NaN;
    }
    return Number(t);
  }

  function hslToRgb(hDeg, sPct, lPct) {
    const h = (((hDeg % 360) + 360) % 360) / 360;
    const s = clamp01(sPct / 100);
    const l = clamp01(lPct / 100);
    if (s === 0) {
      const g = l * 255;
      return { r: g, g, b: g };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      let x = t;
      if (x < 0) x += 1;
      if (x > 1) x -= 1;
      if (x < 1 / 6) return p + (q - p) * 6 * x;
      if (x < 1 / 2) return q;
      if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
      return p;
    };
    return {
      r: hue2rgb(h + 1 / 3) * 255,
      g: hue2rgb(h) * 255,
      b: hue2rgb(h - 1 / 3) * 255,
    };
  }

  function parseAngleDeg(token) {
    const t = token.trim().toLowerCase();
    if (t.endsWith("turn")) return Number(t.slice(0, -4)) * 360;
    if (t.endsWith("rad")) return (Number(t.slice(0, -3)) * 180) / Math.PI;
    if (t.endsWith("grad")) return Number(t.slice(0, -4)) * 0.9;
    if (t.endsWith("deg")) return Number(t.slice(0, -3));
    return Number(t);
  }

  function fallbackParseColor(raw) {
    if (typeof raw !== "string") return null;
    const str = raw.trim().toLowerCase();
    if (!str) return null;
    if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, str)) {
      const c = NAMED_COLORS[str];
      return { r: c.r, g: c.g, b: c.b, a: c.a };
    }
    if (
      str === "inherit" ||
      str === "initial" ||
      str === "unset" ||
      str === "revert" ||
      str === "currentcolor"
    ) {
      return null;
    }
    if (str[0] === "#") {
      const hex = str.slice(1);
      if (/^[0-9a-f]{3}$/.test(hex)) {
        return {
          r: parseInt(hex[0] + hex[0], 16),
          g: parseInt(hex[1] + hex[1], 16),
          b: parseInt(hex[2] + hex[2], 16),
          a: 1,
        };
      }
      if (/^[0-9a-f]{4}$/.test(hex)) {
        return {
          r: parseInt(hex[0] + hex[0], 16),
          g: parseInt(hex[1] + hex[1], 16),
          b: parseInt(hex[2] + hex[2], 16),
          a: parseInt(hex[3] + hex[3], 16) / 255,
        };
      }
      if (/^[0-9a-f]{6}$/.test(hex)) {
        return {
          r: parseInt(hex.slice(0, 2), 16),
          g: parseInt(hex.slice(2, 4), 16),
          b: parseInt(hex.slice(4, 6), 16),
          a: 1,
        };
      }
      if (/^[0-9a-f]{8}$/.test(hex)) {
        return {
          r: parseInt(hex.slice(0, 2), 16),
          g: parseInt(hex.slice(2, 4), 16),
          b: parseInt(hex.slice(4, 6), 16),
          a: parseInt(hex.slice(6, 8), 16) / 255,
        };
      }
      return null;
    }

    const rgbMatch = /^rgba?\(([^)]+)\)$/.exec(str);
    if (rgbMatch) {
      const body = rgbMatch[1].trim();
      let parts;
      let alphaRaw = null;
      if (body.includes("/")) {
        const split = body.split("/");
        if (split.length !== 2) return null;
        parts = split[0].trim().split(/[\s,]+/);
        alphaRaw = split[1].trim();
      } else if (body.includes(",")) {
        parts = body.split(",").map((s) => s.trim());
        if (parts.length === 4) {
          alphaRaw = parts[3];
          parts = parts.slice(0, 3);
        }
      } else {
        parts = body.split(/\s+/);
      }
      if (parts.length !== 3) return null;
      const r = parseNumberOrPercent(parts[0], 255);
      const g = parseNumberOrPercent(parts[1], 255);
      const b = parseNumberOrPercent(parts[2], 255);
      const a = alphaRaw === null ? 1 : parseNumberOrPercent(alphaRaw, 1);
      if (
        !Number.isFinite(r) ||
        !Number.isFinite(g) ||
        !Number.isFinite(b) ||
        !Number.isFinite(a)
      ) {
        return null;
      }
      return {
        r: clamp255(r),
        g: clamp255(g),
        b: clamp255(b),
        a: clamp01(a),
      };
    }

    const hslMatch = /^hsla?\(([^)]+)\)$/.exec(str);
    if (hslMatch) {
      const body = hslMatch[1].trim();
      let parts;
      let alphaRaw = null;
      if (body.includes("/")) {
        const split = body.split("/");
        if (split.length !== 2) return null;
        parts = split[0].trim().split(/[\s,]+/);
        alphaRaw = split[1].trim();
      } else if (body.includes(",")) {
        parts = body.split(",").map((s) => s.trim());
        if (parts.length === 4) {
          alphaRaw = parts[3];
          parts = parts.slice(0, 3);
        }
      } else {
        parts = body.split(/\s+/);
      }
      if (parts.length !== 3) return null;
      const h = parseAngleDeg(parts[0]);
      const s = parseNumberOrPercent(parts[1], 100);
      const l = parseNumberOrPercent(parts[2], 100);
      const a = alphaRaw === null ? 1 : parseNumberOrPercent(alphaRaw, 1);
      if (
        !Number.isFinite(h) ||
        !Number.isFinite(s) ||
        !Number.isFinite(l) ||
        !Number.isFinite(a)
      ) {
        return null;
      }
      const rgb = hslToRgb(h, s, l);
      return {
        r: clamp255(rgb.r),
        g: clamp255(rgb.g),
        b: clamp255(rgb.b),
        a: clamp01(a),
      };
    }

    return null;
  }

  function parseColor(raw, colorApi) {
    const parseFn =
      colorApi && typeof colorApi.parseColorWithFallback === "function"
        ? colorApi.parseColorWithFallback
        : colorApi && typeof colorApi.parseColor === "function"
          ? colorApi.parseColor
          : null;
    if (parseFn) {
      try {
        const parsed = parseFn(raw);
        if (
          parsed &&
          Number.isFinite(parsed.r) &&
          Number.isFinite(parsed.g) &&
          Number.isFinite(parsed.b)
        ) {
          return {
            r: parsed.r,
            g: parsed.g,
            b: parsed.b,
            a: Number.isFinite(parsed.a) ? clamp01(parsed.a) : 1,
          };
        }
      } catch {
        // Fallback below.
      }
    }
    return fallbackParseColor(raw);
  }

  function relativeLuminance(rgba, colorApi) {
    if (colorApi && typeof colorApi.relativeLuminance === "function" && rgba) {
      try {
        const lum = colorApi.relativeLuminance(rgba.r, rgba.g, rgba.b);
        if (Number.isFinite(lum)) return clamp01(lum);
      } catch {
        // Fallback below.
      }
    }
    return fallbackRelativeLuminance(rgba);
  }

  function getOklchLightness(rgba, colorApi) {
    if (!colorApi || !rgba) return null;
    try {
      if (typeof colorApi.rgbToOklch === "function") {
        const res = colorApi.rgbToOklch(rgba.r, rgba.g, rgba.b);
        if (Array.isArray(res) && Number.isFinite(res[0])) return res[0];
      }
      const fn = colorApi.toOklch || colorApi.srgbToOklch;
      if (typeof fn === "function") {
        const res = fn(rgba);
        if (res && Number.isFinite(res.l)) return res.l;
        if (res && Number.isFinite(res.L)) return res.L;
      }
    } catch {
      return null;
    }
    return null;
  }

  function compositeOver(src, dst) {
    const sa = clamp01(src.a);
    const da = clamp01(dst.a);
    const outA = sa + da * (1 - sa);
    if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (src.r * sa + dst.r * da * (1 - sa)) / outA,
      g: (src.g * sa + dst.g * da * (1 - sa)) / outA,
      b: (src.b * sa + dst.b * da * (1 - sa)) / outA,
      a: outA,
    };
  }

  function fallbackExtractGradientColors(bgImage) {
    if (typeof bgImage !== "string" || !/gradient\(/i.test(bgImage)) {
      return [];
    }
    const colors = [];
    const fnRegex =
      /(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color|color-mix)\(/gi;
    let match;
    while ((match = fnRegex.exec(bgImage)) !== null) {
      const start = match.index;
      let depth = 0;
      let end = start;
      for (let i = start; i < bgImage.length; i++) {
        const ch = bgImage[i];
        if (ch === "(") depth++;
        else if (ch === ")") {
          depth--;
          if (depth === 0) {
            end = i + 1;
            break;
          }
        }
      }
      if (end > start) {
        colors.push(bgImage.slice(start, end));
        fnRegex.lastIndex = end;
      }
    }
    const hexRegex = /#[0-9a-f]{3,8}\b/gi;
    while ((match = hexRegex.exec(bgImage)) !== null) {
      colors.push(match[0]);
    }
    return colors;
  }

  function averageGradientColor(bgImage, colorApi) {
    if (!bgImage || bgImage === "none" || !/gradient\(/i.test(bgImage)) {
      return null;
    }
    let rawStops = [];
    if (colorApi && typeof colorApi.extractGradientColors === "function") {
      try {
        const res = colorApi.extractGradientColors(bgImage);
        if (Array.isArray(res)) rawStops = res;
      } catch {
        rawStops = [];
      }
    }
    if (rawStops.length === 0) {
      rawStops = fallbackExtractGradientColors(bgImage);
    }
    const parsed = [];
    for (const stop of rawStops) {
      const c =
        typeof stop === "string"
          ? parseColor(stop, colorApi)
          : stop && Number.isFinite(stop.r)
            ? {
                r: stop.r,
                g: stop.g,
                b: stop.b,
                a: Number.isFinite(stop.a) ? clamp01(stop.a) : 1,
              }
            : null;
      if (c) parsed.push(c);
    }
    if (parsed.length === 0) return null;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumA = 0;
    for (const c of parsed) {
      sumR += c.r * c.a;
      sumG += c.g * c.a;
      sumB += c.b * c.a;
      sumA += c.a;
    }
    const avgA = sumA / parsed.length;
    if (sumA <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: sumR / sumA,
      g: sumG / sumA,
      b: sumB / sumA,
      a: clamp01(avgA),
    };
  }

  function parseColorSchemeValue(raw) {
    const str = String(raw == null ? "" : raw)
      .trim()
      .toLowerCase();
    if (!str) {
      return {
        hasDark: false,
        hasLight: false,
        onlyDark: false,
        onlyLight: false,
        isDarkOnly: false,
        isNormal: true,
      };
    }
    const tokens = str.split(/\s+/).filter(Boolean);
    const hasOnly = tokens.includes("only");
    const hasDark = tokens.includes("dark");
    const hasLight = tokens.includes("light");
    const hasNormal = tokens.includes("normal");
    const isNormal = tokens.length === 0 || (hasNormal && !hasDark && !hasLight);
    const onlyDark = hasOnly && hasDark && !hasLight;
    const onlyLight = hasOnly && hasLight && !hasDark;
    const isDarkOnly = hasDark && !hasLight;
    return {
      hasDark,
      hasLight,
      onlyDark,
      onlyLight,
      isDarkOnly,
      isNormal,
    };
  }

  function resolveUaCanvasColor(schemeInfo, osPrefersDark) {
    if (
      schemeInfo &&
      (schemeInfo.isDarkOnly || (schemeInfo.hasDark && Boolean(osPrefersDark)))
    ) {
      return { ...DARK_UA_CANVAS };
    }
    return { ...LIGHT_UA_CANVAS };
  }

  function scorePageSignals(signals, prevVerdict = null) {
    const s = signals || {};
    if (s.hasPageInvertFilter) {
      return { verdict: "dark", score: 10, reason: "existing-invert-filter" };
    }

    const vpDark = clamp01(s.viewportDarkShare ?? 0);
    const vpLight = clamp01(s.viewportLightShare ?? 0);
    const hasContent =
      typeof s.contentDarkShare === "number" &&
      Number.isFinite(s.contentDarkShare);
    const cDark = hasContent ? clamp01(s.contentDarkShare) : null;
    const hasContentLight =
      typeof s.contentLightShare === "number" &&
      Number.isFinite(s.contentLightShare);
    const cLight = hasContentLight
      ? clamp01(s.contentLightShare)
      : hasContent
        ? clamp01(1 - cDark)
        : null;
    const rootLum =
      typeof s.rootCanvasLum === "number" && Number.isFinite(s.rootCanvasLum)
        ? clamp01(s.rootCanvasLum)
        : 1;

    const textWeightProvided = typeof s.textWeight === "number";
    const textSufficient = !textWeightProvided || s.textWeight >= 20;
    const hasTextData =
      textSufficient &&
      (typeof s.lightTextShare === "number" ||
        typeof s.darkTextShare === "number");
    const lText = hasTextData ? clamp01(s.lightTextShare ?? 0) : null;
    const dText = hasTextData ? clamp01(s.darkTextShare ?? 0) : null;

    const hasDarkPatch = vpDark >= 0.2 || (cDark !== null && cDark >= 0.2);

    // Critical dark-hero-over-light-content guard:
    // Never classify a light-content/dark-text page as "dark" because of a dark hero.
    if (
      cLight !== null &&
      cLight >= 0.6 &&
      dText !== null &&
      dText >= 0.6 &&
      (s.hasDarkHeroOverLightContent || hasDarkPatch)
    ) {
      return {
        verdict: "mixed",
        score: -1,
        reason: "dark-hero-over-light-content",
      };
    }

    let score = 0;

    // Critical color-scheme: dark guard.
    const schemeContradictedByLightBody =
      dText !== null && dText >= 0.65 && rootLum > 0.5;
    if (s.schemeDarkActive && !schemeContradictedByLightBody) {
      score += 3.5;
    }

    // Band 1: Viewport surface polarity in [-1, 1].
    const band1Polarity = Math.max(-1, Math.min(1, vpDark - vpLight));

    // Band 2: Primary semantic content polarity in [-1, 1].
    const band2Polarity = hasContent
      ? Math.max(-1, Math.min(1, cDark - cLight))
      : 0;

    // Band 3: Root canvas polarity in [-1, 1].
    let band3Polarity = 0;
    if (rootLum <= 0.16) {
      band3Polarity = 1;
    } else if (rootLum >= 0.45) {
      band3Polarity = -1;
    } else {
      band3Polarity = 1 - (2 * (rootLum - 0.16)) / (0.45 - 0.16);
    }

    const weightedSurface = hasContent
      ? 0.45 * band2Polarity + 0.35 * band1Polarity + 0.2 * band3Polarity
      : 0.7 * band1Polarity + 0.3 * band3Polarity;
    score += weightedSurface * 3.0;

    // Text polarity score (when textWeight >= 20).
    if (hasTextData) {
      if (lText >= 0.7) {
        score += 2.5;
      } else if (dText >= 0.7) {
        score -= 2.5;
      } else {
        const textScore = ((lText - dText) / 0.7) * 2.5;
        score += Math.max(-2.5, Math.min(2.5, textScore));
      }
    }

    // Explicit theme attributes/classes.
    if (s.explicitDarkAttr && !s.explicitLightAttr) {
      score += 1.0;
    } else if (s.explicitLightAttr && !s.explicitDarkAttr) {
      score -= 1.0;
    }

    // Dark <meta name="theme-color"> tie-breaker only (never overrides bright body).
    if (
      typeof s.metaThemeColorLum === "number" &&
      Number.isFinite(s.metaThemeColorLum) &&
      s.metaThemeColorLum < 0.16
    ) {
      score += 0.5;
    }

    const finalScore = round3(score);
    const darkThreshold = prevVerdict === "dark" ? 1.0 : 1.5;

    if (finalScore >= darkThreshold) {
      const reason =
        s.schemeDarkActive && !schemeContradictedByLightBody
          ? "color-scheme-dark"
          : hasContent && cDark >= 0.6
            ? "dark-surface"
            : "scored-dark";
      return { verdict: "dark", score: finalScore, reason };
    }

    if (hasDarkPatch) {
      const reason = s.hasDarkHeroOverLightContent
        ? "dark-hero-over-light-content"
        : "mixed-surfaces";
      return { verdict: "mixed", score: finalScore, reason };
    }

    if (finalScore <= -1.5) {
      return { verdict: "light", score: finalScore, reason: "scored-light" };
    }

    return { verdict: "light", score: finalScore, reason: "default-light" };
  }

  // --- CSS @media (prefers-color-scheme: dark) extractor ---

  function stripCssComments(cssText) {
    let out = "";
    let i = 0;
    const len = cssText.length;
    let quote = null;
    while (i < len) {
      const ch = cssText[i];
      if (quote) {
        out += ch;
        if (ch === "\\" && i + 1 < len) {
          out += cssText[i + 1];
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        out += ch;
        i++;
        continue;
      }
      if (ch === "/" && cssText[i + 1] === "*") {
        const end = cssText.indexOf("*/", i + 2);
        if (end === -1) break;
        i = end + 2;
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  function parseCssBlocks(css) {
    const blocks = [];
    let i = 0;
    const len = css.length;
    let start = 0;
    let quote = null;

    while (i < len) {
      const ch = css[i];
      if (quote) {
        if (ch === "\\" && i + 1 < len) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i++;
        continue;
      }
      if (ch === ";") {
        // Skip top-level statements like @charset, @import, @layer a, b;
        start = i + 1;
        i++;
        continue;
      }
      if (ch === "{") {
        const prelude = css.slice(start, i).trim();
        let depth = 1;
        let j = i + 1;
        let innerQuote = null;
        while (j < len && depth > 0) {
          const c = css[j];
          if (innerQuote) {
            if (c === "\\" && j + 1 < len) {
              j += 2;
              continue;
            }
            if (c === innerQuote) innerQuote = null;
            j++;
            continue;
          }
          if (c === '"' || c === "'") {
            innerQuote = c;
            j++;
            continue;
          }
          if (c === "{") depth++;
          else if (c === "}") depth--;
          j++;
        }
        const body = css.slice(i + 1, Math.max(i + 1, j - 1)).trim();
        const atMatch = /^@([a-zA-Z-]+)\b/.exec(prelude);
        blocks.push({
          prelude,
          body,
          isAtRule: Boolean(atMatch),
          atName: atMatch ? atMatch[1].toLowerCase() : "",
        });
        i = j;
        start = j;
        continue;
      }
      i++;
    }
    return blocks;
  }

  function splitTopLevelCommas(str) {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === "(") depth++;
      else if (ch === ")" && depth > 0) depth--;
      else if (ch === "," && depth === 0) {
        const part = str.slice(start, i).trim();
        if (part) parts.push(part);
        start = i + 1;
      }
    }
    const last = str.slice(start).trim();
    if (last) parts.push(last);
    return parts;
  }

  function stripDarkMediaQueryBranch(branch) {
    const trimmed = branch.trim();
    if (!/prefers-color-scheme/i.test(trimmed)) return null;

    // Ignore negated dark media queries: "not (prefers-color-scheme: dark)",
    // "not all and (prefers-color-scheme: dark)", "not screen and (...)"
    // while allowing "not (prefers-color-scheme: light)".
    const notLightRe = /\bnot\s*\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi;
    const hasNotLight = notLightRe.test(trimmed);
    notLightRe.lastIndex = 0;

    if (!hasNotLight && /^not\b/i.test(trimmed)) return null;
    if (/\bnot\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/i.test(trimmed)) {
      return null;
    }

    // Must explicitly match prefers-color-scheme: dark OR not (prefers-color-scheme: light).
    const darkFeatureRe = /\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi;
    const hasDark = darkFeatureRe.test(trimmed);
    darkFeatureRe.lastIndex = 0;
    if (!hasDark && !hasNotLight) return null;

    // Handle standalone "A or (prefers-color-scheme: dark)" (ONLY when not coupled with `and`)
    if (
      !/\band\b/i.test(trimmed) &&
      (/\bor\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/i.test(trimmed) ||
        /\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*or\b/i.test(trimmed))
    ) {
      return "";
    }

    let cleaned = trimmed.replace(darkFeatureRe, "").replace(notLightRe, "");
    // Clean dangling logical operators left by removal (including inside nested parens).
    for (let pass = 0; pass < 3; pass++) {
      cleaned = cleaned
        .replace(/\(\s*\)/g, "")
        .replace(/\(\s*(?:and|or)\b/gi, "(")
        .replace(/\b(?:and|or)\s*\)/gi, ")")
        .replace(/\b(?:and|or)\s+(?:and|or)\b/gi, "and")
        .replace(/^\s*(?:and|or)\b/i, "")
        .replace(/\b(?:and|or)\s*$/i, "")
        .replace(/\s{2,}/g, " ")
        .trim();
    }

    while (/^\(\s*(.+)\s*\)$/.test(cleaned)) {
      const inner = cleaned.slice(1, -1).trim();
      if (inner.startsWith("(") && inner.endsWith(")")) {
        // Verify outer parens actually match each other before unwrapping
        let depth = 0;
        let wrapsAll = true;
        for (let i = 0; i < cleaned.length; i++) {
          if (cleaned[i] === "(") depth++;
          else if (cleaned[i] === ")") depth--;
          if (depth === 0 && i < cleaned.length - 1) {
            wrapsAll = false;
            break;
          }
        }
        if (wrapsAll) {
          cleaned = inner;
          continue;
        }
      }
      break;
    }

    if (!cleaned || /^all$/i.test(cleaned)) {
      return "";
    }
    return cleaned;
  }

  function analyzePrefersDarkMediaPrelude(prelude) {
    const queryList = prelude.replace(/^@media\b/i, "").trim();
    const branches = splitTopLevelCommas(queryList);
    const matchedConditions = [];
    for (const branch of branches) {
      const stripped = stripDarkMediaQueryBranch(branch);
      if (stripped === null) continue;
      if (stripped === "") {
        return { matches: true, remainingMedia: "" };
      }
      matchedConditions.push(stripped);
    }
    if (matchedConditions.length === 0) {
      return { matches: false, remainingMedia: "" };
    }
    return { matches: true, remainingMedia: matchedConditions.join(", ") };
  }

  function inspectStyleRuleDeclarations(selector, body, stats) {
    stats.ruleCount++;
    const selList = selector.toLowerCase();
    // Match unconditional root targets (including :where(:root) / :is(:root)), but avoid
    // class/attribute-gated selectors like html.dark or html[data-theme="dark"] unless matched
    const isRootTarget =
      /(?:^|[\s,>~+(])(?::root|html|body|:host)(?=$|[\s,>~+)])/.test(selList) ||
      /\[data-theme\b/.test(selList);

    const decls = body.split(";");
    for (const decl of decls) {
      const colonIdx = decl.indexOf(":");
      if (colonIdx === -1) continue;
      const prop = decl.slice(0, colonIdx).trim().toLowerCase();
      const val = decl.slice(colonIdx + 1).trim();
      if (!prop || !val) continue;
      const isCustomProp = prop.startsWith("--");
      if (COLOR_PROPS.has(prop) || isCustomProp) {
        stats.colorDeclCount++;
      }
      if (isRootTarget && (ROOT_THEME_PROPS.has(prop) || isCustomProp)) {
        stats.hasRootThemeDecl = true;
      }
    }
  }

  function extractDarkBlocksRecursive(css, insideDark, stats) {
    const blocks = parseCssBlocks(css);
    const out = [];
    for (const block of blocks) {
      if (block.isAtRule) {
        if (block.atName === "media") {
          if (insideDark) {
            // Preserve nested media queries like @media (min-width: 768px).
            const nestedCheck = analyzePrefersDarkMediaPrelude(block.prelude);
            if (nestedCheck.matches) {
              const inner = extractDarkBlocksRecursive(block.body, true, stats);
              if (inner) {
                out.push(
                  nestedCheck.remainingMedia
                    ? `@media ${nestedCheck.remainingMedia} {\n${inner}\n}`
                    : inner
                );
              }
            } else if (!/prefers-color-scheme/i.test(block.prelude)) {
              const inner = extractDarkBlocksRecursive(block.body, true, stats);
              if (inner) {
                out.push(`${block.prelude} {\n${inner}\n}`);
              }
            }
          } else {
            const check = analyzePrefersDarkMediaPrelude(block.prelude);
            if (check.matches) {
              const inner = extractDarkBlocksRecursive(block.body, true, stats);
              if (inner) {
                out.push(
                  check.remainingMedia
                    ? `@media ${check.remainingMedia} {\n${inner}\n}`
                    : inner
                );
              }
            } else if (!/prefers-color-scheme/i.test(block.prelude)) {
              // Outer @media screen and (min-width: 768px) wrapping inner dark @media.
              const inner = extractDarkBlocksRecursive(
                block.body,
                false,
                stats
              );
              if (inner) {
                out.push(`${block.prelude} {\n${inner}\n}`);
              }
            }
          }
        } else if (
          block.atName === "supports" ||
          block.atName === "layer" ||
          block.atName === "container" ||
          block.atName === "scope"
        ) {
          const inner = extractDarkBlocksRecursive(
            block.body,
            insideDark,
            stats
          );
          if (inner) {
            out.push(`${block.prelude} {\n${inner}\n}`);
          }
        } else if (insideDark) {
          out.push(`${block.prelude} {\n${block.body}\n}`);
        }
      } else if (insideDark) {
        inspectStyleRuleDeclarations(block.prelude, block.body, stats);
        out.push(`${block.prelude} { ${block.body} }`);
      }
    }
    return out.join("\n");
  }

  function extractPrefersDarkFromCssText(cssText) {
    if (typeof cssText !== "string" || !cssText.trim()) {
      return { hasNativeDark: false, cssText: "", ruleCount: 0 };
    }
    if (!/prefers-color-scheme\s*:\s*(?:dark|light)/i.test(cssText)) {
      return { hasNativeDark: false, cssText: "", ruleCount: 0 };
    }
    const stripped = stripCssComments(cssText);
    const stats = {
      ruleCount: 0,
      colorDeclCount: 0,
      hasRootThemeDecl: false,
    };
    const extracted = extractDarkBlocksRecursive(stripped, false, stats).trim();
    const hasNativeDark =
      stats.ruleCount > 0 &&
      (stats.hasRootThemeDecl || stats.colorDeclCount >= 3);
    return {
      hasNativeDark,
      cssText: extracted,
      ruleCount: stats.ruleCount,
    };
  }

  function isInternalElement(el) {
    if (!el) return false;
    if (typeof el.id === "string" && el.id.startsWith("superlevels-")) {
      return true;
    }
    if (
      typeof el.hasAttribute === "function" &&
      el.hasAttribute("data-sl-internal")
    ) {
      return true;
    }
    return false;
  }

  function extractNativeDarkRules(doc, extraCssTexts = []) {
    const chunks = [];
    function collectSheetDarkRules(sheet, depth) {
      if (!sheet || sheet.disabled || depth > 4) return;
      if (isInternalElement(sheet.ownerNode)) return;
      let rules = null;
      try {
        rules = sheet.cssRules;
      } catch {
        return;
      }
      if (!rules) return;
      for (const rule of rules) {
        if (!rule) continue;
        if (rule.type === 3 && rule.styleSheet) {
          const mediaText = rule.media && rule.media.mediaText ? String(rule.media.mediaText) : "";
          if (/prefers-color-scheme\s*:\s*(?:dark|light)/i.test(mediaText)) {
            const subChunks = [];
            try {
              for (const sr of rule.styleSheet.cssRules || []) {
                if (sr && typeof sr.cssText === "string") subChunks.push(sr.cssText);
              }
            } catch {}
            if (subChunks.length > 0) {
              chunks.push(`@media ${mediaText} {\n${subChunks.join("\n")}\n}`);
            }
          } else {
            collectSheetDarkRules(rule.styleSheet, depth + 1);
          }
          continue;
        }
        if (typeof rule.cssText !== "string") continue;
        if (/prefers-color-scheme\s*:\s*(?:dark|light)/i.test(rule.cssText)) {
          chunks.push(rule.cssText);
        }
      }
    }

    if (doc && doc.styleSheets) {
      for (const sheet of doc.styleSheets) {
        collectSheetDarkRules(sheet, 0);
      }
    }
    if (Array.isArray(extraCssTexts)) {
      for (const text of extraCssTexts) {
        if (typeof text === "string" && text.trim()) {
          chunks.push(text);
        }
      }
    }
    if (chunks.length === 0) {
      return { hasNativeDark: false, cssText: "", ruleCount: 0 };
    }
    const merged = extractPrefersDarkFromCssText(chunks.join("\n"));
    // Guard against pre-unwrapped chunks edge cases if ever extended.
    if (!merged.cssText && chunks.length > 0) {
      return { hasNativeDark: false, cssText: "", ruleCount: 0 };
    }
    return merged;
  }

  // --- DOM helpers ---

  function hasDarkTextInside(el, win, colorApi) {
    const tag = (el.tagName || "").toUpperCase();
    if (tag === "IFRAME") return true;
    const text = (el.textContent || "").trim();
    if (!text) return false;
    const selfStyle = win.getComputedStyle(el);
    const selfColor = parseColor(selfStyle.color, colorApi);
    if (selfColor && selfColor.a >= 0.4) {
      if (relativeLuminance(selfColor, colorApi) < 0.25) return true;
    }
    if (typeof el.querySelectorAll === "function") {
      const descendants = el.querySelectorAll(
        "p, span, a, h1, h2, h3, td, th, li, label, div, button, input"
      );
      const limit = Math.min(descendants.length, 16);
      for (let i = 0; i < limit; i++) {
        const d = descendants[i];
        if (!d || !(d.textContent || "").trim()) continue;
        const ds = win.getComputedStyle(d);
        if (ds.display === "none" || ds.visibility === "hidden") continue;
        const dc = parseColor(ds.color, colorApi);
        if (dc && dc.a >= 0.4 && relativeLuminance(dc, colorApi) < 0.25) {
          return true;
        }
      }
    }
    return false;
  }

  function findLightIslands(doc, explicitColorApi) {
    if (!doc || typeof doc.querySelectorAll !== "function") return [];
    const win =
      doc.defaultView || (typeof window !== "undefined" ? window : null);
    if (!win || typeof win.getComputedStyle !== "function") return [];
    const colorApi = getActiveColorApi(explicitColorApi);

    const MAX_CANDIDATES = 900;
    const MAX_ISLANDS = 40;
    const candidates = doc.querySelectorAll(
      "div, section, article, aside, main, table, thead, form, iframe, dialog"
    );
    const islands = [];
    const scanCount = Math.min(candidates.length, MAX_CANDIDATES);

    for (let i = 0; i < scanCount; i++) {
      if (islands.length >= MAX_ISLANDS) break;
      const el = candidates[i];
      if (!el || isInternalElement(el)) continue;

      let nested = false;
      for (let j = 0; j < islands.length; j++) {
        if (
          typeof islands[j].contains === "function" &&
          islands[j].contains(el)
        ) {
          nested = true;
          break;
        }
      }
      if (nested) continue;

      const rect =
        typeof el.getBoundingClientRect === "function"
          ? el.getBoundingClientRect()
          : null;
      if (!rect || rect.width < 150 || rect.height < 70) continue;

      const style = win.getComputedStyle(el);
      if (
        !style ||
        style.display === "none" ||
        style.visibility === "hidden" ||
        parseFloat(style.opacity) < 0.2
      ) {
        continue;
      }

      const bg = parseColor(style.backgroundColor, colorApi);
      if (!bg || bg.a < 0.85) continue;

      const oklchL = getOklchLightness(bg, colorApi);
      const lum = relativeLuminance(bg, colorApi);
      const isLight = (oklchL !== null && oklchL > 0.8) || lum > 0.65;
      if (!isLight) continue;

      if (!hasDarkTextInside(el, win, colorApi)) continue;

      islands.push(el);
    }

    return islands;
  }

  function hasInvertFilter(filterValue) {
    if (typeof filterValue !== "string" || !/invert\(/i.test(filterValue)) {
      return false;
    }
    const regex = /invert\(\s*([0-9]*\.?[0-9]+)(%?)\s*\)/gi;
    let m;
    while ((m = regex.exec(filterValue)) !== null) {
      const n = Number(m[1]);
      if (!Number.isFinite(n)) continue;
      const ratio = m[2] === "%" ? n / 100 : n;
      if (ratio >= 0.8) return true;
    }
    return false;
  }

  function hasBuiltinDarkStyle(doc) {
    if (!doc || typeof doc.getElementById !== "function") return false;
    if (doc.documentElement?.classList?.contains("x-dim-active")) return true;
    const jsonFormatEl = doc.getElementById("sl-jsonformat");
    if (jsonFormatEl && !jsonFormatEl.disabled) return true;
    if (typeof doc.querySelector === "function") {
      const styleEl = doc.querySelector('style[id^="sl-jsonformat"]');
      if (styleEl && !styleEl.disabled) return true;
    }
    return false;
  }

  function readElementThemeTokens(el, osPrefersDark) {
    if (!el) return { dark: false, light: false };
    let dark = false;
    let light = false;

    if (typeof el.getAttribute === "function") {
      for (const attr of THEME_ATTR_NAMES) {
        const val = el.getAttribute(attr);
        if (!val) continue;
        const norm = val.trim().toLowerCase();
        if (DARK_THEME_ATTR_TOKENS.has(norm)) dark = true;
        if (LIGHT_THEME_ATTR_TOKENS.has(norm)) light = true;
        if (attr === "data-color-mode" && norm === "auto") {
          if (osPrefersDark && el.getAttribute("data-dark-theme")) dark = true;
          if (!osPrefersDark && el.getAttribute("data-light-theme")) {
            light = true;
          }
        }
      }
    }

    if (el.classList && typeof el.classList.contains === "function") {
      for (const cls of DARK_CLASS_TOKENS) {
        if (el.classList.contains(cls)) dark = true;
      }
      for (const cls of LIGHT_CLASS_TOKENS) {
        if (el.classList.contains(cls)) light = true;
      }
    } else if (typeof el.className === "string") {
      const classes = el.className.toLowerCase().split(/\s+/);
      for (const cls of classes) {
        if (DARK_CLASS_TOKENS.has(cls)) dark = true;
        if (LIGHT_CLASS_TOKENS.has(cls)) light = true;
      }
    }

    return { dark, light };
  }

  function readMetaColorScheme(doc) {
    if (!doc || typeof doc.querySelector !== "function") {
      return parseColorSchemeValue("");
    }
    const meta = doc.querySelector('meta[name="color-scheme"]');
    if (!meta || typeof meta.getAttribute !== "function") {
      return parseColorSchemeValue("");
    }
    return parseColorSchemeValue(meta.getAttribute("content") || "");
  }

  function readMetaThemeColorLum(doc, win, colorApi) {
    if (!doc || typeof doc.querySelectorAll !== "function") return null;
    const metas = doc.querySelectorAll('meta[name="theme-color"]');
    if (!metas || metas.length === 0) return null;
    let chosen = null;
    for (const meta of metas) {
      if (!meta || typeof meta.getAttribute !== "function") continue;
      const media = meta.getAttribute("media");
      if (media && win && typeof win.matchMedia === "function") {
        try {
          if (!win.matchMedia(media).matches) continue;
        } catch {
          continue;
        }
      }
      chosen = meta.getAttribute("content");
      if (!media) break;
    }
    if (!chosen) return null;
    const parsed = parseColor(chosen, colorApi);
    if (!parsed || parsed.a < 0.2) return null;
    return relativeLuminance(parsed, colorApi);
  }

  function canSafelyInspectLayout(doc, win) {
    if (!doc || !doc.documentElement || !doc.body || !win) return false;
    if (typeof win.getComputedStyle !== "function") return false;
    const scrollH = doc.body.scrollHeight || doc.documentElement.scrollHeight;
    const clientH =
      doc.documentElement.clientHeight || win.innerHeight || 0;
    if (scrollH < 32 && clientH < 32) return false;
    let hasContentChild = false;
    const children = doc.body.children || [];
    for (let i = 0; i < children.length; i++) {
      const tag = (children[i].tagName || "").toUpperCase();
      if (!SKIP_TAGS.has(tag)) {
        hasContentChild = true;
        break;
      }
    }
    if (!hasContentChild) return false;
    const hasSheets =
      (doc.styleSheets && doc.styleSheets.length > 0) ||
      Boolean(doc.documentElement.getAttribute?.("style")) ||
      Boolean(doc.body.getAttribute?.("style")) ||
      Boolean(doc.querySelector?.('meta[name="color-scheme"]'));
    return hasSheets;
  }

  function hitStackAt(doc, x, y, maxDepth = 8) {
    const out = [];
    const seen = new Set();

    const pushDeep = (el, depth) => {
      if (!el || seen.has(el) || depth > maxDepth) return;
      const sr = el.shadowRoot;
      if (sr && typeof sr.elementFromPoint === "function") {
        try {
          const inner = sr.elementFromPoint(x, y);
          if (inner && inner !== el && !seen.has(inner)) {
            pushDeep(inner, depth + 1);
          }
        } catch {
          // Ignore inaccessible shadow query.
        }
      }
      seen.add(el);
      out.push(el);
    };

    if (typeof doc.elementsFromPoint === "function") {
      const stack = doc.elementsFromPoint(x, y) || [];
      for (const el of stack) {
        pushDeep(el, 0);
      }
    } else if (typeof doc.elementFromPoint === "function") {
      let cur = doc.elementFromPoint(x, y);
      while (cur && !seen.has(cur)) {
        pushDeep(cur, 0);
        cur = cur.parentElement;
      }
    }
    return out;
  }

  function sampleElementBgLayer(style, colorApi) {
    let layer = { r: 0, g: 0, b: 0, a: 0 };
    if (!style) return layer;
    const bg = parseColor(style.backgroundColor, colorApi);
    if (bg && bg.a > 0.02) {
      layer = bg;
    }
    if (layer.a < 0.96 && style.backgroundImage) {
      const grad = averageGradientColor(style.backgroundImage, colorApi);
      if (grad && grad.a > 0.02) {
        layer = compositeOver(grad, layer);
      }
    }
    return layer;
  }

  function sampleStackColor(stack, uaCanvas, win, colorApi) {
    let acc = { r: 0, g: 0, b: 0, a: 0 };
    for (let i = 0; i < stack.length; i++) {
      const el = stack[i];
      if (!el || isInternalElement(el)) continue;
      const tag = (el.tagName || "").toUpperCase();
      if (MEDIA_TAGS.has(tag) || SKIP_TAGS.has(tag)) continue;
      const style = win.getComputedStyle(el);
      if (
        !style ||
        style.display === "none" ||
        style.visibility === "hidden" ||
        (style.opacity !== "" && style.opacity !== undefined && parseFloat(style.opacity) < 0.05)
      ) {
        continue;
      }
      const layer = sampleElementBgLayer(style, colorApi);
      if (layer.a > 0.02) {
        acc = compositeOver(acc, layer);
        if (acc.a >= 0.96) break;
      }
    }
    return compositeOver(acc, uaCanvas);
  }

  function resolveAncestorChainColor(el, uaCanvas, win, colorApi) {
    let acc = { r: 0, g: 0, b: 0, a: 0 };
    let cur = el;
    let steps = 0;
    while (cur && steps < 18) {
      steps++;
      if (!isInternalElement(cur)) {
        const style = win.getComputedStyle(cur);
        const layer = sampleElementBgLayer(style, colorApi);
        if (layer.a > 0.02) {
          acc = compositeOver(acc, layer);
          if (acc.a >= 0.96) break;
        }
      }
      cur = cur.parentElement;
    }
    return compositeOver(acc, uaCanvas);
  }

  function findPrimaryContentElement(doc, win, vw) {
    const selectors = ['main', '[role="main"]', 'article', '#content', '#main'];
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      if (!el || isInternalElement(el)) continue;
      const rect = el.getBoundingClientRect?.();
      if (!rect || rect.width < 0.3 * vw || rect.height < 120) continue;
      const style = win.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      return el;
    }

    const candidates = doc.querySelectorAll("div, section");
    let best = null;
    let bestArea = 0;
    const limit = Math.min(candidates.length, 150);
    for (let i = 0; i < limit; i++) {
      const el = candidates[i];
      if (!el || isInternalElement(el)) continue;
      const textLen = (el.textContent || "").trim().length;
      if (textLen < 80) continue;
      const rect = el.getBoundingClientRect?.();
      if (!rect || rect.width < 0.35 * vw || rect.height < 200) continue;
      const style = win.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = el;
      }
    }
    return best;
  }

  function directTextLength(el) {
    if (!el || !el.childNodes) return 0;
    let total = 0;
    for (let i = 0; i < el.childNodes.length; i++) {
      const node = el.childNodes[i];
      if (node && node.nodeType === 3 && node.nodeValue) {
        total += node.nodeValue.trim().length;
      }
    }
    return total;
  }

  function sampleTextPolarity(doc, rootEl, win, colorApi) {
    const scope = rootEl || doc.body;
    if (!scope || typeof scope.querySelectorAll !== "function") {
      return { lightTextShare: null, darkTextShare: null, textWeight: 0 };
    }
    const nodes = scope.querySelectorAll(
      "p, h1, h2, h3, h4, h5, h6, li, a, span, td, th, div, label, dt, dd, figcaption, caption, pre, code, blockquote"
    );
    let totalWeight = 0;
    let lightWeight = 0;
    let darkWeight = 0;
    let sampled = 0;
    const MAX_SAMPLES = 40;
    const MAX_SCAN = 200;
    const MAX_WALK = 2000;
    const walkLimit = Math.min(nodes.length, MAX_WALK);
    let scanned = 0;

    for (let i = 0; i < walkLimit && scanned < MAX_SCAN && sampled < MAX_SAMPLES; i++) {
      const el = nodes[i];
      if (!el || isInternalElement(el)) continue;
      const len = directTextLength(el);
      if (len < 3) continue;
      if (
        typeof el.closest === "function" &&
        el.closest('button, [role="button"]')
      ) {
        continue;
      }
      scanned++;
      const rect = el.getBoundingClientRect?.();
      if (rect && (rect.width < 10 || rect.height < 8)) continue;
      const style = win.getComputedStyle(el);
      if (
        !style ||
        style.display === "none" ||
        style.visibility === "hidden" ||
        parseFloat(style.opacity) <= 0.1
      ) {
        continue;
      }
      const color = parseColor(style.color, colorApi);
      if (!color || color.a < 0.25) continue;
      const lum = relativeLuminance(color, colorApi);
      const weight = Math.min(len, 120);
      totalWeight += weight;
      if (lum >= 0.45) lightWeight += weight;
      else if (lum <= 0.18) darkWeight += weight;
      sampled++;
    }

    if (totalWeight <= 0) {
      return { lightTextShare: null, darkTextShare: null, textWeight: 0 };
    }
    return {
      lightTextShare: round3(lightWeight / totalWeight),
      darkTextShare: round3(darkWeight / totalWeight),
      textWeight: totalWeight,
    };
  }

  function detectPageTheme(doc, options = {}) {
    const colorApi = getActiveColorApi(options.colorApi);
    const win =
      (doc && doc.defaultView) ||
      (typeof window !== "undefined" ? window : null);
    const osPrefersDark =
      typeof options.osPrefersDark === "boolean"
        ? options.osPrefersDark
        : Boolean(
            win &&
              typeof win.matchMedia === "function" &&
              win.matchMedia("(prefers-color-scheme: dark)").matches
          );

    if (hasBuiltinDarkStyle(doc)) {
      const signals = {
        hasPageInvertFilter: false,
        schemeDarkActive: true,
        metaThemeColorLum: null,
        explicitDarkAttr: true,
        explicitLightAttr: false,
        viewportDarkShare: 1,
        viewportLightShare: 0,
        contentDarkShare: 1,
        contentLightShare: 0,
        rootCanvasLum: relativeLuminance(DARK_UA_CANVAS, colorApi),
        lightTextShare: null,
        darkTextShare: null,
        textWeight: 0,
        hasDarkHeroOverLightContent: false,
      };
      return {
        verdict: "dark",
        score: 10,
        reason: "superlevels-builtin-dark",
        schemeDarkActive: true,
        lightIslands: [],
        signals,
      };
    }

    const metaScheme = readMetaColorScheme(doc);
    let schemeInfo = metaScheme;
    const htmlTokens = readElementThemeTokens(
      doc && doc.documentElement,
      osPrefersDark
    );
    const bodyTokens = readElementThemeTokens(doc && doc.body, osPrefersDark);
    const explicitDarkAttr = bodyTokens.light
      ? false
      : htmlTokens.dark || bodyTokens.dark;
    const explicitLightAttr = bodyTokens.dark
      ? false
      : htmlTokens.light || bodyTokens.light;
    const metaThemeColorLum = readMetaThemeColorLum(doc, win, colorApi);

    const layoutReady = canSafelyInspectLayout(doc, win);
    if (!layoutReady) {
      const schemeDarkActive =
        schemeInfo.isDarkOnly || (schemeInfo.hasDark && osPrefersDark);
      const hasInvert = Boolean(
        doc?.documentElement?.style?.filter &&
          hasInvertFilter(doc.documentElement.style.filter)
      );
      const earlyDark =
        hasInvert ||
        schemeDarkActive ||
        (explicitDarkAttr && !explicitLightAttr);
      const uaCanvas = resolveUaCanvasColor(schemeInfo, osPrefersDark);
      const signals = {
        hasPageInvertFilter: hasInvert,
        schemeDarkActive,
        metaThemeColorLum,
        explicitDarkAttr,
        explicitLightAttr,
        viewportDarkShare: earlyDark ? 1 : 0,
        viewportLightShare: earlyDark ? 0 : 1,
        contentDarkShare: null,
        contentLightShare: null,
        rootCanvasLum: relativeLuminance(uaCanvas, colorApi),
        lightTextShare: null,
        darkTextShare: null,
        textWeight: 0,
        hasDarkHeroOverLightContent: false,
      };
      return {
        verdict: earlyDark ? "dark" : "light",
        score: earlyDark ? 3.5 : 0,
        reason: hasInvert
          ? "existing-invert-filter"
          : earlyDark
            ? "early-markup-dark"
            : "layout-not-ready",
        schemeDarkActive,
        lightIslands: [],
        signals,
      };
    }

    const htmlStyle = win.getComputedStyle(doc.documentElement);
    const bodyStyle = win.getComputedStyle(doc.body);
    const cssScheme = parseColorSchemeValue(htmlStyle.colorScheme || "");
    if (!cssScheme.isNormal) {
      schemeInfo = cssScheme;
    } else {
      const bodyScheme = parseColorSchemeValue(bodyStyle.colorScheme || "");
      if (!bodyScheme.isNormal) schemeInfo = bodyScheme;
    }
    const schemeDarkActive =
      schemeInfo.isDarkOnly || (schemeInfo.hasDark && osPrefersDark);
    const hasPageInvertFilter =
      hasInvertFilter(htmlStyle.filter) || hasInvertFilter(bodyStyle.filter);

    // Band 3: Root canvas (body over html over UA canvas).
    const uaCanvas = resolveUaCanvasColor(schemeInfo, osPrefersDark);
    const htmlLayer = sampleElementBgLayer(htmlStyle, colorApi);
    const bodyLayer = sampleElementBgLayer(bodyStyle, colorApi);
    const rootColor = compositeOver(
      bodyLayer,
      compositeOver(htmlLayer, uaCanvas)
    );
    const rootCanvasLum = round3(relativeLuminance(rootColor, colorApi));

    // Band 1: Viewport grid (5x4, padded 5% to avoid scrollbars).
    const vw = win.innerWidth || doc.documentElement.clientWidth || 1024;
    const vh = win.innerHeight || doc.documentElement.clientHeight || 768;
    const cols = 5;
    const rows = 4;
    let vpDarkCount = 0;
    let vpLightCount = 0;
    let vpTotal = 0;
    for (let r = 0; r < rows; r++) {
      const y = vh * (0.05 + (0.9 * (r + 0.5)) / rows);
      for (let c = 0; c < cols; c++) {
        const x = vw * (0.05 + (0.9 * (c + 0.5)) / cols);
        const stack = hitStackAt(doc, x, y, 8);
        if (stack.length === 0) continue;
        const sampled = sampleStackColor(stack, uaCanvas, win, colorApi);
        const lum = relativeLuminance(sampled, colorApi);
        vpTotal++;
        if (lum < 0.16) vpDarkCount++;
        else if (lum > 0.45) vpLightCount++;
      }
    }
    const viewportDarkShare =
      vpTotal > 0 ? round3(vpDarkCount / vpTotal) : rootCanvasLum < 0.16 ? 1 : 0;
    const viewportLightShare =
      vpTotal > 0
        ? round3(vpLightCount / vpTotal)
        : rootCanvasLum > 0.45
          ? 1
          : 0;

    // Band 2: Primary semantic content (including below the fold).
    const contentEl = findPrimaryContentElement(doc, win, vw);
    let contentDarkShare = null;
    let contentLightShare = null;
    if (contentEl) {
      const contentSamples = [contentEl];
      const flowChildren = contentEl.querySelectorAll(
        "section, article, p, table, pre, div"
      );
      const step = Math.max(1, Math.floor(flowChildren.length / 8));
      for (
        let i = 0;
        i < flowChildren.length && contentSamples.length < 9;
        i += step
      ) {
        const child = flowChildren[i];
        if (!child || isInternalElement(child)) continue;
        const rect = child.getBoundingClientRect?.();
        if (!rect || rect.width < 100 || rect.height < 24) continue;
        contentSamples.push(child);
      }
      let cDarkCount = 0;
      let cLightCount = 0;
      for (const el of contentSamples) {
        const resolved = resolveAncestorChainColor(
          el,
          uaCanvas,
          win,
          colorApi
        );
        const lum = relativeLuminance(resolved, colorApi);
        if (lum < 0.16) cDarkCount++;
        else if (lum > 0.45) cLightCount++;
      }
      contentDarkShare = round3(cDarkCount / contentSamples.length);
      contentLightShare = round3(cLightCount / contentSamples.length);
    }

    // Layer C: Weighted prose text polarity (preferring primary content).
    let textStats = sampleTextPolarity(doc, contentEl, win, colorApi);
    if (textStats.textWeight < 20 && contentEl) {
      textStats = sampleTextPolarity(doc, doc.body, win, colorApi);
    }

    const hasDarkHeroOverLightContent =
      viewportDarkShare >= 0.5 &&
      ((contentLightShare !== null && contentLightShare >= 0.6) ||
        (textStats.darkTextShare !== null && textStats.darkTextShare >= 0.65));

    const signals = {
      hasPageInvertFilter,
      schemeDarkActive,
      metaThemeColorLum,
      explicitDarkAttr,
      explicitLightAttr,
      viewportDarkShare,
      viewportLightShare,
      contentDarkShare,
      contentLightShare,
      rootCanvasLum,
      lightTextShare: textStats.lightTextShare,
      darkTextShare: textStats.darkTextShare,
      textWeight: textStats.textWeight,
      hasDarkHeroOverLightContent,
    };

    const scored = scorePageSignals(signals, options.prevVerdict ?? null);
    const lightIslands =
      scored.verdict === "dark" && !options.skipLightIslands
        ? findLightIslands(doc, colorApi)
        : [];

    return {
      verdict: scored.verdict,
      score: scored.score,
      reason: scored.reason,
      schemeDarkActive,
      lightIslands,
      signals,
    };
  }

  function detectShadowRootTheme(shadowRoot, explicitColorApi) {
    if (!shadowRoot) return "mixed";
    const doc =
      shadowRoot.ownerDocument ||
      (typeof document !== "undefined" ? document : null);
    const win =
      (doc && doc.defaultView) ||
      (typeof window !== "undefined" ? window : null);
    if (!win || typeof win.getComputedStyle !== "function") return "mixed";
    const colorApi = getActiveColorApi(explicitColorApi);

    let bgDark = 0;
    let bgLight = 0;
    let bgTotal = 0;
    let textLightWeight = 0;
    let textDarkWeight = 0;
    let textTotalWeight = 0;
    let hintScore = 0;

    const inspectNode = (el) => {
      if (!el || isInternalElement(el)) return;
      const tag = (el.tagName || "").toUpperCase();
      if (SKIP_TAGS.has(tag) || MEDIA_TAGS.has(tag)) return;
      const style = win.getComputedStyle(el);
      if (!style || style.display === "none" || style.visibility === "hidden") {
        return;
      }
      const bg = sampleElementBgLayer(style, colorApi);
      if (bg.a >= 0.25) {
        const lum = relativeLuminance(bg, colorApi);
        bgTotal++;
        if (lum < 0.16) bgDark++;
        else if (lum > 0.45) bgLight++;
      }
      const len = directTextLength(el);
      if (len >= 3) {
        const fg = parseColor(style.color, colorApi);
        if (fg && fg.a >= 0.25) {
          const lum = relativeLuminance(fg, colorApi);
          const w = Math.min(len, 120);
          textTotalWeight += w;
          if (lum >= 0.45) textLightWeight += w;
          else if (lum <= 0.18) textDarkWeight += w;
        }
      }
    };

    const host = shadowRoot.host;
    if (host) {
      inspectNode(host);
      const tokens = readElementThemeTokens(host, false);
      if (tokens.dark && !tokens.light) hintScore += 1;
      else if (tokens.light && !tokens.dark) hintScore -= 1;
      const hostStyle = win.getComputedStyle(host);
      if (hostStyle && hostStyle.colorScheme) {
        const sc = parseColorSchemeValue(hostStyle.colorScheme);
        if (sc.isDarkOnly) hintScore += 1;
        else if (sc.onlyLight) hintScore -= 1;
      }
    }

    const nodes = [];
    if (shadowRoot.children && shadowRoot.children.length > 0) {
      for (let i = 0; i < shadowRoot.children.length && nodes.length < 25; i++) {
        nodes.push(shadowRoot.children[i]);
      }
    } else if (typeof shadowRoot.querySelectorAll === "function") {
      try {
        const found = shadowRoot.querySelectorAll(":scope > *");
        for (let i = 0; i < found.length && nodes.length < 25; i++) {
          nodes.push(found[i]);
        }
      } catch {
        // Ignore unsupported selector on shadow root.
      }
    }

    const initialCount = nodes.length;
    for (let i = 0; i < initialCount && nodes.length < 25; i++) {
      const ch = nodes[i].children || [];
      for (let j = 0; j < ch.length && nodes.length < 25; j++) {
        nodes.push(ch[j]);
      }
    }

    for (const el of nodes) {
      inspectNode(el);
    }

    const darkBgShare = bgTotal > 0 ? bgDark / bgTotal : 0;
    const lightBgShare = bgTotal > 0 ? bgLight / bgTotal : 0;
    const lightTextShare =
      textTotalWeight > 0 ? textLightWeight / textTotalWeight : 0;
    const darkTextShare =
      textTotalWeight > 0 ? textDarkWeight / textTotalWeight : 0;

    if (
      (darkBgShare >= 0.65 && lightBgShare < 0.25) ||
      (lightTextShare >= 0.7 && lightBgShare < 0.3)
    ) {
      return "dark";
    }
    if (
      (lightBgShare >= 0.65 && darkBgShare < 0.25) ||
      (darkTextShare >= 0.7 && darkBgShare < 0.3)
    ) {
      return "light";
    }
    if (darkBgShare >= 0.2 && lightBgShare >= 0.2) {
      return "mixed";
    }
    if (hintScore > 0) return "dark";
    if (hintScore < 0) return "light";
    return "mixed";
  }

  const api = {
    parseColorSchemeValue,
    resolveUaCanvasColor,
    scorePageSignals,
    extractPrefersDarkFromCssText,
    extractNativeDarkRules,
    findLightIslands,
    detectPageTheme,
    detectShadowRootTheme,
  };

  if (typeof globalThis !== "undefined") {
    globalThis.__SuperLevelsDark = globalThis.__SuperLevelsDark || {};
    globalThis.__SuperLevelsDark.detect = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
