(function () {
  "use strict";

  const BASE_STYLE_ID = "superlevels-darkmode-base";
  const DYNAMIC_STYLE_ID = "superlevels-darkmode-dynamic";
  const NATIVE_STYLE_ID = "superlevels-darkmode-native";

  const MAX_NEST_DEPTH = 32;
  const MAX_VAR_PROPAGATION_PASSES = 8;

  const SKIP_AT_RULES = new Set([
    "font-face",
    "keyframes",
    "-webkit-keyframes",
    "-moz-keyframes",
    "-o-keyframes",
    "charset",
    "namespace",
    "import",
    "page",
    "counter-style",
    "font-palette-values",
    "font-feature-values",
    "property",
    "position-try",
    "view-transition",
  ]);

  const CONDITIONAL_AT_RULES = new Set([
    "media",
    "supports",
    "layer",
    "container",
    "scope",
    "document",
    "-moz-document",
    "starting-style",
  ]);

  const BG_PROPS = new Set(["background", "background-color", "background-image"]);
  const FG_PROPS = new Set(["color", "-webkit-text-fill-color", "caret-color", "text-decoration-color"]);
  const FG_ROLE_PROPS = new Set(["color", "-webkit-text-fill-color", "caret-color", "text-decoration-color", "fill"]);
  const BORDER_PROPS = new Set([
    "border",
    "border-top",
    "border-right",
    "border-bottom",
    "border-left",
    "border-color",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "border-block",
    "border-block-start",
    "border-block-end",
    "border-block-color",
    "border-block-start-color",
    "border-block-end-color",
    "border-inline",
    "border-inline-start",
    "border-inline-end",
    "border-inline-color",
    "border-inline-start-color",
    "border-inline-end-color",
    "column-rule",
    "column-rule-color",
  ]);
  const OUTLINE_PROPS = new Set(["outline", "outline-color"]);
  const SHADOW_PROPS = new Set(["box-shadow", "text-shadow"]);

  const SKIP_COMPUTED_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "META",
    "LINK",
    "NOSCRIPT",
    "IMG",
    "VIDEO",
    "PICTURE",
    "CANVAS",
    "SVG",
    "IFRAME",
    "HEAD",
    "TITLE",
    "BR",
    "WBR",
    "SOURCE",
    "TRACK",
    "PARAM",
    "AREA",
    "BASE",
    "TEMPLATE",
  ]);

  const SKIP_INLINE_TAGS = new Set(["SCRIPT", "STYLE", "META", "LINK", "NOSCRIPT", "HEAD", "TITLE"]);
  const FORM_TEXT_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "BUTTON"]);

  const SL_ATTRS = [
    ["data-sl-bg", "--sl-bg"],
    ["data-sl-fg", "--sl-fg"],
    ["data-sl-fg-fill", "--sl-fg"],
    ["data-sl-bd", "--sl-bd"],
    ["data-sl-bd-t", "--sl-bd-t"],
    ["data-sl-bd-r", "--sl-bd-r"],
    ["data-sl-bd-b", "--sl-bd-b"],
    ["data-sl-bd-l", "--sl-bd-l"],
    ["data-sl-bgi", "--sl-bgi"],
    ["data-sl-shadow", "--sl-shadow"],
  ];

  // Track fallback-applied attributes separately from inline-style attributes so
  // fresh stylesheet passes can clear stale fallback overrides cleanly, and track
  // any restored inline custom props or @layer !important escape-hatch overrides.
  const fallbackAttrs = new WeakMap(); // Element -> Set<attrName>
  const inlineVarOriginals = new WeakMap(); // Element -> Map<propName, { value, priority }>
  const inlineImportantOriginals = new WeakMap(); // Element -> Map<propName, { value, priority }>
  const rootVarContext = new WeakMap(); // Root -> { varRoles, activeCompanions }

  const RE_PENDING_SUBST_CORRUPT = /(?:background-color|background-image|border-(?:top|right|bottom|left)-color)\s*:\s*;/i;

  const RE_RGB_SPACE_TRIPLET = /^\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*$/;
  const RE_RGB_COMMA_TRIPLET = /^\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*$/;
  const RE_IMPORTANT = /\s*!\s*important\s*$/i;
  const RE_RELATIVE_SKIP = /^(?:data:|blob:|https?:|\/\/|#|about:|chrome-extension:|moz-extension:|safari-extension:|javascript:)/i;

  const RE_VAR_SHADOW_NAME = /(?:^--|-)(?:shadow)(?:-|$|\d)/i;
  const RE_VAR_BD_NAME = /(?:^--|-)(?:border|divider|separator|outline|ring|rule|stroke)(?:-|$|\d)/i;
  const RE_VAR_FG_NAME = /(?:^--|-)(?:fg|foreground|text|ink|link|heading|title|label|caption|placeholder|caret|glyph|copy|icon)(?:-|$|\d)/i;
  const RE_VAR_BG_NAME = /(?:^--|-)(?:bg|background|surface|card|panel|canvas|paper|sheet|modal|dialog|drawer|popover|tooltip|backdrop|overlay|well|plate|chrome)(?:-|$|\d)/i;
  const RE_VAR_FILL_NAME = /(?:^--|-)(?:fill)(?:-|$|\d)/i;
  const RE_VAR_BG_SUFFIX = /-(?:bg|background)(?:-\d+|\d*)$/i;
  const RE_VAR_RGB_NAME = /(?:^--|-)(?:rgb)(?:-|$|\d)/i;

  function resolveColorApi(colorApi) {
    if (colorApi) return colorApi;
    if (typeof globalThis !== "undefined" && globalThis.__SuperLevelsDark && globalThis.__SuperLevelsDark.color) {
      return globalThis.__SuperLevelsDark.color;
    }
    throw new Error("SuperLevels cssEngine requires colorApi");
  }

  // --- Base CSS ---
  function buildBaseCss(isShadowRoot) {
    const shared = [
      "[data-sl-bg] { background-color: var(--sl-bg) !important; }",
      "[data-sl-fg] { color: var(--sl-fg) !important; }",
      "[data-sl-fg-fill] { -webkit-text-fill-color: var(--sl-fg) !important; }",
      "[data-sl-bd] { border-color: var(--sl-bd) !important; }",
      "[data-sl-bd-t] { border-top-color: var(--sl-bd-t) !important; }",
      "[data-sl-bd-r] { border-right-color: var(--sl-bd-r) !important; }",
      "[data-sl-bd-b] { border-bottom-color: var(--sl-bd-b) !important; }",
      "[data-sl-bd-l] { border-left-color: var(--sl-bd-l) !important; }",
      "[data-sl-bgi] { background-image: var(--sl-bgi) !important; }",
      "[data-sl-shadow] { box-shadow: var(--sl-shadow) !important; }",
      '[data-sl-media="invert-mono"] { filter: invert(1) hue-rotate(180deg) brightness(0.92) !important; }',
      '[data-sl-media="invert-diagram"] { filter: invert(0.92) hue-rotate(180deg) contrast(0.95) !important; }',
      '[data-sl-media="dim-bright"] { filter: brightness(0.88) contrast(0.97) !important; }',
      '[data-sl-media="dim-surface"] { filter: brightness(0.18) !important; }',
      '[data-sl-media="qr-preserve"] { filter: brightness(0.90) !important; }',
      '[data-sl-media="halo"] { filter: brightness(1.25) drop-shadow(0 0 1px rgba(255,255,255,0.9)) drop-shadow(0 0 2.5px rgba(255,255,255,0.55)) !important; }',
      "[data-sl-svg-bg] { fill: #141519 !important; }",
      "[data-sl-svg-fg] { fill: #e3e6ec !important; }",
      "[data-sl-svg-stroke] { stroke: #e3e6ec !important; }",
    ];

    if (isShadowRoot) {
      return [":host { color-scheme: dark !important; }", ...shared].join("\n");
    }

    const docRules = [
      ":root, html.sl-dark-active { color-scheme: dark !important; }",
      ":where(html.sl-dark-active) { background-color: #141519; color: #e3e6ec; }",
      ":where(html.sl-dark-active) :where(body) { color: #e3e6ec; }",
      ":where(html.sl-dark-active) :where(a:link) { color: #7ca9ff; }",
      ":where(html.sl-dark-active) :where(a:visited) { color: #b19bff; }",
      ":where(html.sl-dark-active) :where(input, textarea, select, button) { color-scheme: dark; }",
      ':where(html.sl-dark-active) :where(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="button"]):not([type="submit"]):not([type="reset"]), textarea, select) { background-color: #1b1d23; color: #e3e6ec; border-color: #363a45; }',
      ':where(html.sl-dark-active) :where(button, input[type="button"], input[type="submit"], input[type="reset"]) { background-color: #252831; color: #e3e6ec; border-color: #3a3f4b; }',
      ":where(html.sl-dark-active) ::placeholder { color: #909398; }",
      "html.sl-dark-active ::selection { background-color: #264f78 !important; color: #f1f5f9 !important; }",
      "html.sl-dark-active input:-webkit-autofill, html.sl-dark-active textarea:-webkit-autofill, html.sl-dark-active select:-webkit-autofill { -webkit-text-fill-color: #e3e6ec !important; box-shadow: 0 0 0 1000px #1e2433 inset !important; }",
      ":where(html.sl-dark-active) { scrollbar-color: #3a3f4b #141519; }",
      "html.sl-dark-active :fullscreen, html.sl-dark-active :-webkit-full-screen { filter: none !important; }",
    ];

    return [...docRules, ...shared].join("\n");
  }

  // --- Low-Level String / Paren / Comment Helpers ---
  function stripComments(css) {
    if (typeof css !== "string" || !css.includes("/*")) return typeof css === "string" ? css : "";
    let out = "";
    let quote = "";
    const len = css.length;
    for (let i = 0; i < len; i++) {
      const ch = css[i];
      if (quote) {
        out += ch;
        if (ch === "\\" && i + 1 < len) {
          out += css[++i];
        } else if (ch === quote) {
          quote = "";
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        out += ch;
        continue;
      }
      if (ch === "/" && i + 1 < len && css[i + 1] === "*") {
        const end = css.indexOf("*/", i + 2);
        if (end === -1) break;
        out += " ";
        i = end + 1;
        continue;
      }
      out += ch;
    }
    return out;
  }

  function findMatchingParen(str, openIdx) {
    let depth = 0;
    let quote = "";
    for (let i = openIdx; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === "\\" && i + 1 < str.length) {
          i++;
          continue;
        }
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

  function splitTopLevelCommas(str) {
    const parts = [];
    let depth = 0;
    let quote = "";
    let start = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === "\\" && i + 1 < str.length) {
          i++;
          continue;
        }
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
        parts.push(str.slice(start, i));
        start = i + 1;
      }
    }
    if (depth !== 0 || quote) return null;
    parts.push(str.slice(start));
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
        if (ch === "\\" && i + 1 < str.length) {
          i++;
          continue;
        }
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

  function findFirstTopLevelColon(str) {
    let parenDepth = 0;
    let bracketDepth = 0;
    let quote = "";
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === "\\" && i + 1 < str.length) {
          i++;
          continue;
        }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "(") {
        parenDepth++;
      } else if (ch === ")") {
        if (parenDepth > 0) parenDepth--;
      } else if (ch === "[") {
        bracketDepth++;
      } else if (ch === "]") {
        if (bracketDepth > 0) bracketDepth--;
      } else if (ch === ":" && parenDepth === 0 && bracketDepth === 0) {
        return i;
      }
    }
    return -1;
  }

  function isPrintOnlyMedia(prelude) {
    if (!prelude) return false;
    const parts = splitTopLevelCommas(prelude);
    if (!parts || parts.length === 0) return false;
    let sawNonEmpty = false;
    for (let i = 0; i < parts.length; i++) {
      const q = parts[i].trim().toLowerCase();
      if (!q) continue;
      sawNonEmpty = true;
      if (!/^(?:only\s+)?print(?:\s|$|\()/.test(q)) {
        return false;
      }
    }
    return sawNonEmpty;
  }

  function isLikelyNonColorToken(tok) {
    if (!tok) return true;
    const ch = tok[0];
    if ((ch >= "0" && ch <= "9") || ch === "." || ch === "+" || ch === "-" || ch === "/" || ch === '"' || ch === "'") {
      return true;
    }
    const lower = tok.toLowerCase();
    if (lower.startsWith("url(") || lower.startsWith("var(") || lower.includes("gradient(")) {
      return true;
    }
    return false;
  }

  // --- Recursive CSS Parser ---
  function parseBlock(css, startPos, endPos, depth) {
    const declarations = [];
    const children = [];
    if (depth > MAX_NEST_DEPTH) return { declarations, children, nextPos: endPos };

    let i = startPos;
    while (i < endPos) {
      // Skip whitespace and stray semicolons
      while (i < endPos) {
        const ch = css[i];
        if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === ";") {
          i++;
        } else {
          break;
        }
      }
      if (i >= endPos) break;
      if (css[i] === "}") {
        return { declarations, children, nextPos: i + 1 };
      }

      // At-rule
      if (css[i] === "@") {
        let nameEnd = i + 1;
        while (nameEnd < endPos && /[a-zA-Z0-9_-]/.test(css[nameEnd])) {
          nameEnd++;
        }
        const name = css.slice(i + 1, nameEnd).toLowerCase();
        let j = nameEnd;
        let parenDepth = 0;
        let bracketDepth = 0;
        let quote = "";
        let terminator = "";
        while (j < endPos) {
          const ch = css[j];
          if (quote) {
            if (ch === "\\" && j + 1 < endPos) {
              j += 2;
              continue;
            }
            if (ch === quote) quote = "";
            j++;
            continue;
          }
          if (ch === '"' || ch === "'") {
            quote = ch;
            j++;
            continue;
          }
          if (ch === "(") {
            parenDepth++;
            j++;
            continue;
          }
          if (ch === ")") {
            if (parenDepth > 0) parenDepth--;
            j++;
            continue;
          }
          if (ch === "[") {
            bracketDepth++;
            j++;
            continue;
          }
          if (ch === "]") {
            if (bracketDepth > 0) bracketDepth--;
            j++;
            continue;
          }
          if (parenDepth === 0 && bracketDepth === 0) {
            if (ch === ";" || ch === "{" || ch === "}") {
              terminator = ch;
              break;
            }
          }
          j++;
        }

        const prelude = css.slice(nameEnd, j).trim();
        if (terminator === ";") {
          children.push({ type: "at-statement", name, prelude });
          i = j + 1;
        } else if (terminator === "{") {
          if (SKIP_AT_RULES.has(name) || (name === "media" && isPrintOnlyMedia(prelude))) {
            // Skip entire block quickly
            let braceDepth = 1;
            let k = j + 1;
            let q = "";
            while (k < endPos && braceDepth > 0) {
              const ch = css[k];
              if (q) {
                if (ch === "\\" && k + 1 < endPos) {
                  k += 2;
                  continue;
                }
                if (ch === q) q = "";
              } else if (ch === '"' || ch === "'") {
                q = ch;
              } else if (ch === "{") {
                braceDepth++;
              } else if (ch === "}") {
                braceDepth--;
              }
              k++;
            }
            i = k;
          } else {
            const inner = parseBlock(css, j + 1, endPos, depth + 1);
            children.push({
              type: "at-block",
              name,
              prelude,
              declarations: inner.declarations,
              children: inner.children,
            });
            i = inner.nextPos;
          }
        } else if (terminator === "}") {
          // Statement at-rule terminated by enclosing block close
          children.push({ type: "at-statement", name, prelude });
          return { declarations, children, nextPos: j + 1 };
        } else {
          i = endPos;
        }
        continue;
      }

      // Declaration or Style Rule (including CSS Nesting)
      const itemStart = i;
      let j = i;
      let parenDepth = 0;
      let bracketDepth = 0;
      let quote = "";
      let terminator = "";
      while (j < endPos) {
        const ch = css[j];
        if (quote) {
          if (ch === "\\" && j + 1 < endPos) {
            j += 2;
            continue;
          }
          if (ch === quote) quote = "";
          j++;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          j++;
          continue;
        }
        if (ch === "(") {
          parenDepth++;
          j++;
          continue;
        }
        if (ch === ")") {
          if (parenDepth > 0) parenDepth--;
          j++;
          continue;
        }
        if (ch === "[") {
          bracketDepth++;
          j++;
          continue;
        }
        if (ch === "]") {
          if (bracketDepth > 0) bracketDepth--;
          j++;
          continue;
        }
        if (parenDepth === 0 && bracketDepth === 0) {
          if (ch === ";" || ch === "{" || ch === "}") {
            terminator = ch;
            break;
          }
        }
        j++;
      }

      const raw = css.slice(itemStart, j).trim();
      if (terminator === "{") {
        const inner = parseBlock(css, j + 1, endPos, depth + 1);
        if (raw) {
          children.push({
            type: "style-rule",
            selector: raw,
            declarations: inner.declarations,
            children: inner.children,
          });
        }
        i = inner.nextPos;
      } else {
        if (raw) {
          const colonIdx = findFirstTopLevelColon(raw);
          if (colonIdx > 0) {
            const propRaw = raw.slice(0, colonIdx).trim();
            const valRaw = raw.slice(colonIdx + 1).trim();
            if (propRaw && valRaw) {
              const isCustom = propRaw.startsWith("--");
              const prop = isCustom ? propRaw : propRaw.toLowerCase();
              const important = RE_IMPORTANT.test(valRaw);
              const value = important ? valRaw.replace(RE_IMPORTANT, "").trim() : valRaw;
              if (value) {
                declarations.push({ prop, value, important, isCustom });
              }
            }
          }
        }
        if (terminator === ";") {
          i = j + 1;
        } else if (terminator === "}") {
          return { declarations, children, nextPos: j + 1 };
        } else {
          i = endPos;
        }
      }
    }

    return { declarations, children, nextPos: i };
  }

  function parseCss(cssText) {
    const clean = stripComments(cssText);
    return parseBlock(clean, 0, clean.length, 0);
  }

  // --- @import extraction ---
  function extractImportUrls(cssText, baseUrl) {
    if (typeof cssText !== "string" || !cssText.includes("@import")) return [];
    const ast = parseCss(cssText);
    const urls = [];
    for (let i = 0; i < ast.children.length; i++) {
      const node = ast.children[i];
      if (node.type !== "at-statement" || node.name !== "import") continue;
      const prelude = node.prelude.trim();
      if (!prelude) continue;

      let rawUrl = null;
      let rest = "";
      if (prelude[0] === '"' || prelude[0] === "'") {
        const q = prelude[0];
        let end = 1;
        while (end < prelude.length) {
          if (prelude[end] === "\\" && end + 1 < prelude.length) {
            end += 2;
            continue;
          }
          if (prelude[end] === q) break;
          end++;
        }
        if (end < prelude.length) {
          rawUrl = prelude.slice(1, end);
          rest = prelude.slice(end + 1).trim();
        }
      } else if (/^url\s*\(/i.test(prelude)) {
        const open = prelude.indexOf("(");
        const close = findMatchingParen(prelude, open);
        if (close !== -1) {
          let inner = prelude.slice(open + 1, close).trim();
          if (
            (inner.startsWith('"') && inner.endsWith('"')) ||
            (inner.startsWith("'") && inner.endsWith("'"))
          ) {
            inner = inner.slice(1, -1);
          }
          rawUrl = inner;
          rest = prelude.slice(close + 1).trim();
        }
      }

      if (!rawUrl) continue;
      // Skip print-only @import
      if (rest && /(?:^|\s)(?:only\s+)?print(?:\s|$|\()/i.test(rest) && !/\b(?:screen|all)\b/i.test(rest)) {
        continue;
      }

      if (baseUrl) {
        try {
          urls.push(new URL(rawUrl, baseUrl).href);
        } catch (_) {
          // Invalid URL, skip
        }
      } else {
        urls.push(rawUrl);
      }
    }
    return urls;
  }

  // --- Relative url(...) resolution for CORS sheets ---
  function resolveRelativeUrls(cssValue, baseUrl) {
    if (!baseUrl || typeof cssValue !== "string" || !/url\s*\(/i.test(cssValue)) {
      return cssValue;
    }
    let out = "";
    let cursor = 0;
    const len = cssValue.length;
    let quote = "";

    for (let i = 0; i < len; i++) {
      const ch = cssValue[i];
      if (quote) {
        if (ch === "\\" && i + 1 < len) {
          i++;
          continue;
        }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (
        (ch === "u" || ch === "U") &&
        (i === 0 || !/[a-zA-Z0-9_-]/.test(cssValue[i - 1])) &&
        /^url\s*\(/i.test(cssValue.slice(i, i + 8))
      ) {
        const open = cssValue.indexOf("(", i);
        const close = findMatchingParen(cssValue, open);
        if (close === -1) break;
        const innerRaw = cssValue.slice(open + 1, close).trim();
        let unquoted = innerRaw;
        if (
          (unquoted.startsWith('"') && unquoted.endsWith('"')) ||
          (unquoted.startsWith("'") && unquoted.endsWith("'"))
        ) {
          unquoted = unquoted.slice(1, -1);
        }
        if (unquoted && !RE_RELATIVE_SKIP.test(unquoted)) {
          try {
            const resolved = new URL(unquoted, baseUrl).href;
            out += cssValue.slice(cursor, open + 1) + '"' + resolved.replace(/"/g, '\\"') + '"';
            cursor = close;
          } catch (_) {
            // Keep original if URL resolution fails
          }
        }
        i = close;
      }
    }

    if (cursor === 0) return cssValue;
    return out + cssValue.slice(cursor);
  }

  // --- Var scanning & Pass 1 Role Collection ---
  function getPropRole(prop) {
    if (BG_PROPS.has(prop)) return "bg";
    if (FG_ROLE_PROPS.has(prop)) return "fg";
    if (BORDER_PROPS.has(prop) || OUTLINE_PROPS.has(prop) || prop === "stroke") return "bd";
    if (SHADOW_PROPS.has(prop)) return "shadow";
    return null;
  }

  function ensureVarEntry(varRoles, name) {
    let entry = varRoles.get(name);
    if (!entry) {
      entry = { roles: new Set(), rgbChannel: false, aliases: new Set() };
      varRoles.set(name, entry);
    }
    return entry;
  }

  function findVarRefs(valueStr, inRgbFunc) {
    const refs = [];
    if (typeof valueStr !== "string" || !valueStr.includes("var(")) return refs;
    let quote = "";
    const len = valueStr.length;

    for (let i = 0; i < len; i++) {
      const ch = valueStr[i];
      if (quote) {
        if (ch === "\\" && i + 1 < len) {
          i++;
          continue;
        }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      // Track rgb( / rgba( context
      if (
        (ch === "r" || ch === "R") &&
        (i === 0 || !/[a-zA-Z0-9_-]/.test(valueStr[i - 1])) &&
        /^rgba?\s*\(/i.test(valueStr.slice(i, i + 8))
      ) {
        const open = valueStr.indexOf("(", i);
        const close = findMatchingParen(valueStr, open);
        if (close !== -1) {
          const inner = valueStr.slice(open + 1, close);
          const nested = findVarRefs(inner, true);
          for (let k = 0; k < nested.length; k++) refs.push(nested[k]);
          i = close;
          continue;
        }
      }
      if (
        (ch === "v" || ch === "V") &&
        (i === 0 || !/[a-zA-Z0-9_-]/.test(valueStr[i - 1])) &&
        /^var\s*\(/i.test(valueStr.slice(i, i + 6))
      ) {
        const open = valueStr.indexOf("(", i);
        const close = findMatchingParen(valueStr, open);
        if (close === -1) break;
        const inner = valueStr.slice(open + 1, close);
        const parts = splitTopLevelCommas(inner);
        if (parts && parts.length >= 1) {
          const name = parts[0].trim();
          if (name.startsWith("--")) {
            refs.push({ name, rgbChannel: Boolean(inRgbFunc) });
          }
          if (parts.length > 1) {
            const fallback = parts.slice(1).join(",");
            const nested = findVarRefs(fallback, inRgbFunc);
            for (let k = 0; k < nested.length; k++) refs.push(nested[k]);
          }
        }
        i = close;
      }
    }
    return refs;
  }

  function scanAstForRoles(node, varRoles) {
    if (!node) return;
    if (node.declarations) {
      for (let i = 0; i < node.declarations.length; i++) {
        const decl = node.declarations[i];
        if (!decl.value.includes("var(")) continue;
        if (decl.isCustom) {
          const refs = findVarRefs(decl.value, false);
          if (refs.length > 0) {
            const target = ensureVarEntry(varRoles, decl.prop);
            for (let r = 0; r < refs.length; r++) {
              target.aliases.add(refs[r].name);
              if (refs[r].rgbChannel) {
                ensureVarEntry(varRoles, refs[r].name).rgbChannel = true;
              }
            }
          }
          continue;
        }
        const role = getPropRole(decl.prop);
        if (!role) continue;
        const refs = findVarRefs(decl.value, false);
        for (let r = 0; r < refs.length; r++) {
          const entry = ensureVarEntry(varRoles, refs[r].name);
          entry.roles.add(role);
          if (refs[r].rgbChannel) entry.rgbChannel = true;
        }
      }
    }
    if (node.children) {
      for (let i = 0; i < node.children.length; i++) {
        scanAstForRoles(node.children[i], varRoles);
      }
    }
  }

  function propagateAliasRoles(varRoles) {
    for (let pass = 0; pass < MAX_VAR_PROPAGATION_PASSES; pass++) {
      let changed = false;
      for (const [, entry] of varRoles) {
        if (entry.aliases.size === 0 || entry.roles.size === 0) continue;
        for (const aliasName of entry.aliases) {
          const target = ensureVarEntry(varRoles, aliasName);
          for (const role of entry.roles) {
            if (!target.roles.has(role)) {
              target.roles.add(role);
              changed = true;
            }
          }
        }
      }
      if (!changed) break;
    }
  }

  function collectVarRoles(cssInput, existingMap) {
    const varRoles = existingMap || new Map();
    if (typeof cssInput === "string") {
      const ast = parseCss(cssInput);
      scanAstForRoles(ast, varRoles);
    } else if (cssInput && typeof cssInput === "object") {
      scanAstForRoles(cssInput, varRoles);
    }
    propagateAliasRoles(varRoles);
    return varRoles;
  }

  // --- Value / Variable Mapping Helpers ---
  function inferRoleFromVarName(name) {
    if (RE_VAR_SHADOW_NAME.test(name)) return "shadow";
    if (RE_VAR_BG_SUFFIX.test(name)) return "bg";
    if (RE_VAR_BD_NAME.test(name)) return "bd";
    if (RE_VAR_FG_NAME.test(name)) return "fg";
    if (RE_VAR_BG_NAME.test(name)) return "bg";
    return null;
  }

  function parseRawRgbTriplet(val) {
    let m = RE_RGB_SPACE_TRIPLET.exec(val);
    let sep = " ";
    if (!m) {
      m = RE_RGB_COMMA_TRIPLET.exec(val);
      sep = ", ";
    }
    if (!m) return null;
    const r = Number(m[1]);
    const g = Number(m[2]);
    const b = Number(m[3]);
    if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) return null;
    return { rgba: { r: Math.round(r), g: Math.round(g), b: Math.round(b), a: 1 }, sep };
  }

  function mapColorForRole(rgba, role, colorApi, refBgRgb) {
    if (!rgba || rgba.isLightDark) return { changed: false, css: "" };
    if (role === "bg") return colorApi.mapBackground(rgba);
    if (role === "fg") return colorApi.mapForeground(rgba, refBgRgb);
    if (role === "bd") return colorApi.mapBorder(rgba);
    if (role === "outline") return colorApi.mapOutline(rgba, refBgRgb);
    if (role === "shadow") {
      if (rgba.a <= 0.01) return { changed: false, css: "" };
      const L = colorApi.rgbToOklch(rgba.r, rgba.g, rgba.b)[0];
      if (L > 0.65) return colorApi.mapBorder(rgba);
      return { changed: false, css: "" };
    }
    return { changed: false, css: "" };
  }

  function mapCustomPropValueForRole(val, role, entry, propName, colorApi) {
    // 1. Standard CSS color
    const parsed = colorApi.parseColor(val);
    if (parsed) {
      if (parsed.isLightDark) return { changed: false, value: val };
      const mapped = mapColorForRole(parsed, role, colorApi);
      if (mapped.changed) return { changed: true, value: mapped.css };
      return { changed: false, value: val };
    }

    // 2. Raw RGB channel triplet (e.g. "255 255 255" or "255, 255, 255")
    const isRgbCandidate =
      (entry && (entry.rgbChannel || entry.roles.size > 0)) ||
      RE_VAR_RGB_NAME.test(propName) ||
      inferRoleFromVarName(propName) !== null;
    if (isRgbCandidate) {
      const triplet = parseRawRgbTriplet(val);
      if (triplet) {
        const mapped = mapColorForRole(triplet.rgba, role, colorApi);
        if (mapped.changed) {
          const out = mapped.rgb[0] + triplet.sep + mapped.rgb[1] + triplet.sep + mapped.rgb[2];
          return { changed: true, value: out };
        }
        return { changed: false, value: val };
      }
    }

    // 3. Gradient variable (bg role)
    if (role === "bg" && /gradient\s*\(/i.test(val)) {
      const grad = colorApi.transformGradient(val);
      if (grad.changed) return { changed: true, value: grad.css };
    }

    // 4. Shadow variable (shadow role)
    if (role === "shadow") {
      const sh = colorApi.transformShadow(val);
      if (sh.changed) return { changed: true, value: sh.css };
    }

    return { changed: false, value: val };
  }

  // Pass 1.5: Determine which multi-role (varName, role) companions actually change on at least one definition
  function collectActiveCompanions(astList, varRoles, colorApi) {
    const active = new Map(); // varName -> Set<role>

    function markActive(name, role) {
      let set = active.get(name);
      if (!set) {
        set = new Set();
        active.set(name, set);
      }
      if (!set.has(role)) {
        set.add(role);
        return true;
      }
      return false;
    }

    function walk(node, checkVarRefs) {
      let added = false;
      if (!node) return false;
      if (node.declarations) {
        for (let i = 0; i < node.declarations.length; i++) {
          const decl = node.declarations[i];
          if (!decl.isCustom) continue;
          const entry = varRoles.get(decl.prop);
          if (!entry || entry.roles.size <= 1) continue;
          for (const role of entry.roles) {
            if (!checkVarRefs) {
              const res = mapCustomPropValueForRole(decl.value, role, entry, decl.prop, colorApi);
              if (res.changed && markActive(decl.prop, role)) added = true;
            } else if (decl.value.includes("var(")) {
              const vr = rewriteVarReferences(decl.value, role, active, colorApi);
              if (vr.changed && markActive(decl.prop, role)) added = true;
            }
          }
        }
      }
      if (node.children) {
        for (let i = 0; i < node.children.length; i++) {
          if (walk(node.children[i], checkVarRefs)) added = true;
        }
      }
      return added;
    }

    for (let i = 0; i < astList.length; i++) {
      walk(astList[i], false);
    }
    for (let pass = 0; pass < MAX_VAR_PROPAGATION_PASSES; pass++) {
      let added = false;
      for (let i = 0; i < astList.length; i++) {
        if (walk(astList[i], true)) added = true;
      }
      if (!added) break;
    }
    return active;
  }

  function companionVarName(varName, role) {
    const stripped = varName.startsWith("--") ? varName.slice(2) : varName;
    return "--sl-" + role + "--" + stripped;
  }

  function rewriteVarReferences(valueStr, role, activeCompanions, colorApi, refBgRgb) {
    if (typeof valueStr !== "string" || !valueStr.includes("var(")) {
      return { changed: false, value: valueStr };
    }
    const companionRole = role === "outline" ? "bd" : role;
    let out = "";
    let cursor = 0;
    let anyChanged = false;
    let quote = "";
    const len = valueStr.length;

    for (let i = 0; i < len; i++) {
      const ch = valueStr[i];
      if (quote) {
        if (ch === "\\" && i + 1 < len) {
          i++;
          continue;
        }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (
        (ch === "v" || ch === "V") &&
        (i === 0 || !/[a-zA-Z0-9_-]/.test(valueStr[i - 1])) &&
        /^var\s*\(/i.test(valueStr.slice(i, i + 6))
      ) {
        const open = valueStr.indexOf("(", i);
        const close = findMatchingParen(valueStr, open);
        if (close === -1) break;

        const inner = valueStr.slice(open + 1, close);
        const parts = splitTopLevelCommas(inner);
        if (parts && parts.length >= 1) {
          const varName = parts[0].trim();
          const hasFallback = parts.length > 1;
          let fallback = hasFallback ? parts.slice(1).join(",").trim() : "";
          let fallbackChanged = false;

          if (hasFallback && fallback) {
            if (fallback.includes("var(")) {
              const nested = rewriteVarReferences(fallback, role, activeCompanions, colorApi, refBgRgb);
              if (nested.changed) {
                fallback = nested.value;
                fallbackChanged = true;
              }
            } else if (role === "bg" && /gradient\s*\(/i.test(fallback)) {
              const gradFb = colorApi.transformGradient(fallback);
              if (gradFb.changed) {
                fallback = gradFb.css;
                fallbackChanged = true;
              }
            } else {
              const parsedFb = colorApi.parseColor(fallback);
              if (parsedFb && !parsedFb.isLightDark) {
                const mappedFb = mapColorForRole(parsedFb, role, colorApi, refBgRgb);
                if (mappedFb.changed) {
                  fallback = mappedFb.css;
                  fallbackChanged = true;
                }
              } else {
                const tripletFb = parseRawRgbTriplet(fallback);
                if (tripletFb) {
                  const mappedFb = mapColorForRole(tripletFb.rgba, role, colorApi, refBgRgb);
                  if (mappedFb.changed) {
                    fallback = mappedFb.rgb[0] + tripletFb.sep + mappedFb.rgb[1] + tripletFb.sep + mappedFb.rgb[2];
                    fallbackChanged = true;
                  }
                }
              }
            }
          }

          const companions = activeCompanions && activeCompanions.get(varName);
          const needsCompanion = companions && companions.has(companionRole);
          if (needsCompanion) {
            const innerRef = hasFallback ? "var(" + varName + ", " + fallback + ")" : "var(" + varName + ")";
            const replacement = "var(" + companionVarName(varName, companionRole) + ", " + innerRef + ")";
            out += valueStr.slice(cursor, i) + replacement;
            cursor = close + 1;
            anyChanged = true;
          } else if (fallbackChanged) {
            const replacement = "var(" + varName + ", " + fallback + ")";
            out += valueStr.slice(cursor, i) + replacement;
            cursor = close + 1;
            anyChanged = true;
          }
        }
        i = close;
      }
    }

    if (!anyChanged) return { changed: false, value: valueStr };
    out += valueStr.slice(cursor);
    return { changed: true, value: out };
  }

  // --- Rule-level background context resolution ---
  function extractRuleMappedBgRgb(declarations, colorApi) {
    let bestBg = null;
    let bestImportant = false;
    for (let i = 0; i < declarations.length; i++) {
      const decl = declarations[i];
      if (decl.prop !== "background-color" && decl.prop !== "background") continue;
      if (bestImportant && !decl.important) continue;

      let parsed = null;
      if (decl.prop === "background-color") {
        parsed = colorApi.parseColor(decl.value);
      } else {
        // background shorthand: check last layer for standalone color token
        const layers = splitTopLevelCommas(decl.value);
        if (layers && layers.length > 0) {
          const tokens = splitTopLevelTokens(layers[layers.length - 1]);
          if (tokens) {
            for (let t = 0; t < tokens.length; t++) {
              if (isLikelyNonColorToken(tokens[t].text)) continue;
              const c = colorApi.parseColor(tokens[t].text);
              if (c) {
                parsed = c;
                break;
              }
            }
          }
        }
      }

      if (parsed && parsed.a >= 0.7) {
        bestBg = parsed;
        bestImportant = decl.important;
      }
    }

    if (!bestBg) return null;
    if (bestBg.isLightDark) return [bestBg.r, bestBg.g, bestBg.b];
    const mapped = colorApi.mapBackground(bestBg);
    return mapped.rgb;
  }

  // --- Property Rewriters ---
  function rewriteTokenListColors(valueStr, role, activeCompanions, colorApi, refBgRgb) {
    let working = valueStr;
    let changed = false;

    const varRes = rewriteVarReferences(working, role, activeCompanions, colorApi, refBgRgb);
    if (varRes.changed) {
      working = varRes.value;
      changed = true;
    }

    const tokens = splitTopLevelTokens(working);
    if (!tokens || tokens.length === 0) return { changed, value: working };

    let out = working;
    let offset = 0;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (isLikelyNonColorToken(tok.text)) continue;
      const parsed = colorApi.parseColor(tok.text);
      if (!parsed || parsed.isLightDark) continue;
      const mapped = mapColorForRole(parsed, role, colorApi, refBgRgb);
      if (mapped.changed) {
        const s = tok.start + offset;
        const e = tok.end + offset;
        out = out.slice(0, s) + mapped.css + out.slice(e);
        offset += mapped.css.length - (tok.end - tok.start);
        changed = true;
      }
    }

    return { changed, value: out };
  }

  function rewriteBackgroundShorthand(valueStr, activeCompanions, colorApi, baseUrl) {
    const layers = splitTopLevelCommas(valueStr);
    if (!layers) return { changed: false, value: valueStr };

    let anyChanged = false;
    const outLayers = [];

    for (let i = 0; i < layers.length; i++) {
      let layer = layers[i].trim();

      // 1. Rewrite multi-role var() references
      const varRes = rewriteVarReferences(layer, "bg", activeCompanions, colorApi);
      if (varRes.changed) {
        layer = varRes.value;
        anyChanged = true;
      }

      // 2. Transform gradient functions
      if (/gradient\s*\(/i.test(layer)) {
        const gradRes = colorApi.transformGradient(layer);
        if (gradRes.changed) {
          layer = gradRes.css;
          anyChanged = true;
        }
      }

      // 3. Transform standalone color tokens while preserving url(...), repeat, position/size, etc.
      const tokens = splitTopLevelTokens(layer);
      if (tokens && tokens.length > 0) {
        let layerOut = layer;
        let offset = 0;
        for (let t = 0; t < tokens.length; t++) {
          const tok = tokens[t];
          if (isLikelyNonColorToken(tok.text)) continue;
          const parsed = colorApi.parseColor(tok.text);
          if (!parsed || parsed.isLightDark) continue;
          const mapped = colorApi.mapBackground(parsed);
          if (mapped.changed) {
            const s = tok.start + offset;
            const e = tok.end + offset;
            layerOut = layerOut.slice(0, s) + mapped.css + layerOut.slice(e);
            offset += mapped.css.length - (tok.end - tok.start);
            anyChanged = true;
          }
        }
        layer = layerOut;
      }

      outLayers.push(layer);
    }

    if (!anyChanged) return { changed: false, value: valueStr };
    let joined = outLayers.join(", ");
    if (baseUrl) joined = resolveRelativeUrls(joined, baseUrl);
    return { changed: true, value: joined };
  }

  function rewriteBackgroundImage(valueStr, activeCompanions, colorApi, baseUrl) {
    let working = valueStr;
    let changed = false;

    const varRes = rewriteVarReferences(working, "bg", activeCompanions, colorApi);
    if (varRes.changed) {
      working = varRes.value;
      changed = true;
    }

    if (/gradient\s*\(/i.test(working)) {
      const gradRes = colorApi.transformGradient(working);
      if (gradRes.changed) {
        working = gradRes.css;
        changed = true;
      }
    }

    if (!changed) return { changed: false, value: valueStr };
    if (baseUrl) working = resolveRelativeUrls(working, baseUrl);
    return { changed: true, value: working };
  }

  function rewriteColorMixWithVars(valueStr, role, activeCompanions, colorApi, refBgRgb) {
    // Rewrite literal color stops inside color-mix(in <space>, <stop1>, <stop2>) while preserving var(...)
    const m = /^color-mix\s*\(/i.exec(valueStr.trim());
    if (!m) return { changed: false, value: valueStr };
    const trimmed = valueStr.trim();
    const open = trimmed.indexOf("(");
    const close = findMatchingParen(trimmed, open);
    if (close !== trimmed.length - 1) return { changed: false, value: valueStr };
    const parts = splitTopLevelCommas(trimmed.slice(open + 1, close));
    if (!parts || parts.length !== 3) return { changed: false, value: valueStr };

    let changed = false;
    const outParts = [parts[0]];
    for (let p = 1; p <= 2; p++) {
      const part = parts[p];
      if (part.includes("var(")) {
        const vr = rewriteVarReferences(part, role, activeCompanions, colorApi, refBgRgb);
        outParts.push(vr.changed ? vr.value : part);
        if (vr.changed) changed = true;
        continue;
      }
      const items = splitTopLevelTokens(part);
      if (!items || items.length === 0) {
        outParts.push(part);
        continue;
      }
      let out = part;
      let offset = 0;
      for (let t = 0; t < items.length; t++) {
        const tok = items[t];
        if (isLikelyNonColorToken(tok.text)) continue;
        const parsed = colorApi.parseColor(tok.text);
        if (!parsed || parsed.isLightDark || parsed.a <= 0.01) continue;
        const mapped = mapColorForRole(parsed, role, colorApi, refBgRgb);
        if (mapped.changed) {
          out = out.slice(0, tok.start + offset) + mapped.css + out.slice(tok.end + offset);
          offset += mapped.css.length - (tok.end - tok.start);
          changed = true;
        }
      }
      outParts.push(out);
    }
    if (!changed) return { changed: false, value: valueStr };
    return { changed: true, value: trimmed.slice(0, open + 1) + outParts.join(",") + ")" };
  }

  function rewriteSingleColorProp(valueStr, role, activeCompanions, colorApi, refBgRgb) {
    if (valueStr.includes("var(")) {
      if (/^color-mix\s*\(/i.test(valueStr.trim())) {
        return rewriteColorMixWithVars(valueStr, role, activeCompanions, colorApi, refBgRgb);
      }
      return rewriteVarReferences(valueStr, role, activeCompanions, colorApi, refBgRgb);
    }
    const parsed = colorApi.parseColor(valueStr);
    if (!parsed || parsed.isLightDark) return { changed: false, value: valueStr };
    const mapped = mapColorForRole(parsed, role, colorApi, refBgRgb);
    if (!mapped.changed) return { changed: false, value: valueStr };
    return { changed: true, value: mapped.css };
  }

  function rewriteShadowProp(valueStr, activeCompanions, colorApi) {
    let working = valueStr;
    let changed = false;

    if (working.includes("var(")) {
      const varRes = rewriteVarReferences(working, "shadow", activeCompanions, colorApi);
      if (varRes.changed) {
        working = varRes.value;
        changed = true;
      }
    }

    const shRes = colorApi.transformShadow(working);
    if (shRes.changed) {
      working = shRes.css;
      changed = true;
    }

    return { changed, value: working };
  }

  function hasMaskImageUrl(declarations) {
    for (let i = 0; i < declarations.length; i++) {
      const p = declarations[i].prop;
      if (p === "mask-image" || p === "-webkit-mask-image" || p === "mask" || p === "-webkit-mask") {
        const v = declarations[i].value.toLowerCase();
        if (v.includes("url(") && !v.startsWith("none")) return true;
      }
    }
    return false;
  }

  function rewriteDeclarations(declarations, varRoles, activeCompanions, colorApi, baseUrl, forceImportant) {
    const out = [];
    const refBgRgb = extractRuleMappedBgRgb(declarations, colorApi);
    const isMaskIcon = hasMaskImageUrl(declarations);

    for (let i = 0; i < declarations.length; i++) {
      const decl = declarations[i];
      const suffix = decl.important || forceImportant ? " !important" : "";

      if (decl.isCustom) {
        const entry = varRoles.get(decl.prop);
        const roles = entry && entry.roles.size > 0 ? Array.from(entry.roles) : [];

        if (roles.length === 0) {
          let inferred = inferRoleFromVarName(decl.prop);
          if (!inferred && RE_VAR_FILL_NAME.test(decl.prop) && !decl.value.includes("var(")) {
            const parsedFill = colorApi.parseColor(decl.value);
            if (parsedFill && !parsedFill.isLightDark && parsedFill.a > 0.2) {
              const fillL = colorApi.rgbToOklch(parsedFill.r, parsedFill.g, parsedFill.b)[0];
              if (fillL > 0.68) inferred = "bg";
            }
          }
          if (inferred) {
            if (decl.value.includes("var(")) {
              const vr = rewriteVarReferences(decl.value, inferred, activeCompanions, colorApi);
              if (vr.changed) {
                out.push(decl.prop + ": " + vr.value + suffix + ";");
              }
            } else {
              const res = mapCustomPropValueForRole(decl.value, inferred, entry, decl.prop, colorApi);
              if (res.changed) {
                out.push(decl.prop + ": " + res.value + suffix + ";");
              }
            }
          }
          continue;
        }

        if (roles.length === 1) {
          const role = roles[0];
          if (decl.value.includes("var(")) {
            const vr = rewriteVarReferences(decl.value, role, activeCompanions, colorApi);
            if (vr.changed) {
              out.push(decl.prop + ": " + vr.value + suffix + ";");
            }
          } else {
            const res = mapCustomPropValueForRole(decl.value, role, entry, decl.prop, colorApi);
            if (res.changed) {
              out.push(decl.prop + ": " + res.value + suffix + ";");
            }
          }
          continue;
        }

        // Multi-role custom property: never clobber --name; emit role-typed companions for active roles
        const activeRoles = activeCompanions && activeCompanions.get(decl.prop);
        if (activeRoles && activeRoles.size > 0) {
          for (const role of activeRoles) {
            let emitVal = decl.value;
            if (decl.value.includes("var(")) {
              const vr = rewriteVarReferences(decl.value, role, activeCompanions, colorApi);
              if (vr.changed) emitVal = vr.value;
            } else {
              const res = mapCustomPropValueForRole(decl.value, role, entry, decl.prop, colorApi);
              if (res.changed) emitVal = res.value;
            }
            out.push(companionVarName(decl.prop, role) + ": " + emitVal + suffix + ";");
          }
        }
        continue;
      }

      const prop = decl.prop;
      let res = null;

      if (prop === "color-scheme") {
        // Author `color-scheme: light` / `only light` breaks light-dark() and system colors (CanvasText -> #000)
        if (/\blight\b/i.test(decl.value)) {
          res = { changed: true, value: "dark" };
        }
      } else if (prop === "background-color") {
        // Only treat mask-image background-color as icon ink when it is dark (L < 0.48);
        // light masked surfaces (e.g. hero fade masks with background: #fff) still map as bg!
        let useMaskFg = false;
        if (isMaskIcon && !decl.value.includes("var(")) {
          const pc = colorApi.parseColor(decl.value);
          if (pc && !pc.isLightDark && pc.a > 0.2 && colorApi.rgbToOklch(pc.r, pc.g, pc.b)[0] < 0.48) {
            useMaskFg = true;
          }
        }
        res = rewriteSingleColorProp(decl.value, useMaskFg ? "fg" : "bg", activeCompanions, colorApi, useMaskFg ? null : undefined);
      } else if (prop === "background") {
        let useMaskFg = false;
        if (isMaskIcon && !decl.value.includes("var(") && !/gradient\s*\(/i.test(decl.value)) {
          const pc = colorApi.parseColor(decl.value.trim());
          if (pc && !pc.isLightDark && pc.a > 0.2 && colorApi.rgbToOklch(pc.r, pc.g, pc.b)[0] < 0.48) {
            useMaskFg = true;
          }
        }
        res = useMaskFg
          ? rewriteSingleColorProp(decl.value, "fg", activeCompanions, colorApi, null)
          : rewriteBackgroundShorthand(decl.value, activeCompanions, colorApi, baseUrl);
      } else if (prop === "background-image") {
        res = rewriteBackgroundImage(decl.value, activeCompanions, colorApi, baseUrl);
      } else if (FG_PROPS.has(prop)) {
        if ((prop === "color" || prop === "-webkit-text-fill-color") && decl.value.trim().toLowerCase() === "initial") {
          const refIsBright = refBgRgb && colorApi.rgbToOklch(refBgRgb[0], refBgRgb[1], refBgRgb[2])[0] > 0.65;
          if (!refIsBright) {
            res = { changed: true, value: colorApi.DARK_FG_HEX || "#e3e6ec" };
          }
        } else {
          res = rewriteSingleColorProp(decl.value, "fg", activeCompanions, colorApi, refBgRgb);
        }
      } else if (BORDER_PROPS.has(prop)) {
        res = rewriteTokenListColors(decl.value, "bd", activeCompanions, colorApi);
      } else if (OUTLINE_PROPS.has(prop)) {
        res = rewriteTokenListColors(decl.value, "outline", activeCompanions, colorApi, refBgRgb);
      } else if (SHADOW_PROPS.has(prop)) {
        res = rewriteShadowProp(decl.value, activeCompanions, colorApi);
      }
      // Intentionally leave fill / stroke / stop-color untouched in stylesheets (media.js handles inline SVGs)

      if (res && res.changed) {
        out.push(prop + ": " + res.value + suffix + ";");
      }
    }

    return out;
  }

  function emitAstNode(node, varRoles, activeCompanions, colorApi, baseUrl, stats, indent, forceImportant) {
    const pad = indent || "";
    const childPad = node.type === "root" ? "" : pad + "  ";
    const declLines =
      node.declarations && node.declarations.length > 0
        ? rewriteDeclarations(node.declarations, varRoles, activeCompanions, colorApi, baseUrl, forceImportant)
        : [];
    stats.rewrittenCount += declLines.length;

    const childBlocks = [];
    if (node.children && node.children.length > 0) {
      for (let i = 0; i < node.children.length; i++) {
        const ch = node.children[i];
        if (ch.type === "at-statement") continue;
        if (ch.type === "at-block" && !CONDITIONAL_AT_RULES.has(ch.name)) continue;
        const rendered = emitAstNode(ch, varRoles, activeCompanions, colorApi, baseUrl, stats, childPad, forceImportant);
        if (rendered) childBlocks.push(rendered);
      }
    }

    if (declLines.length === 0 && childBlocks.length === 0) return "";

    if (node.type === "root") {
      const parts = [];
      for (let i = 0; i < declLines.length; i++) parts.push(declLines[i]);
      for (let i = 0; i < childBlocks.length; i++) parts.push(childBlocks[i]);
      return parts.join("\n");
    }

    let header = "";
    if (node.type === "style-rule") {
      header = node.selector;
    } else if (node.type === "at-block") {
      header = node.prelude ? "@" + node.name + " " + node.prelude : "@" + node.name;
    }

    // Compact single-line output when leaf rule has only declarations and no nested blocks
    if (childBlocks.length === 0 && node.type === "style-rule") {
      return pad + header + " { " + declLines.join(" ") + " }";
    }

    const bodyParts = [];
    for (let i = 0; i < declLines.length; i++) {
      bodyParts.push(childPad + declLines[i]);
    }
    for (let i = 0; i < childBlocks.length; i++) {
      bodyParts.push(childBlocks[i]);
    }
    return pad + header + " {\n" + bodyParts.join("\n") + "\n" + pad + "}";
  }

  function rewriteAst(ast, varRoles, activeCompanions, colorApi, baseUrl, forceImportant) {
    const stats = { rewrittenCount: 0 };
    const rootNode = { type: "root", declarations: ast.declarations, children: ast.children };
    const css = emitAstNode(rootNode, varRoles, activeCompanions, colorApi, baseUrl, stats, "", forceImportant);
    return { css, rewrittenCount: stats.rewrittenCount };
  }

  function rewriteCssText(cssText, colorApi, options) {
    if (typeof cssText !== "string" || !cssText.trim()) {
      return { css: "", rewrittenCount: 0 };
    }
    const api = resolveColorApi(colorApi);
    const opts = options || {};
    const ast = parseCss(cssText);

    const varRoles = opts.varRoles || collectVarRoles(ast);
    const activeCompanions = opts.activeCompanions || collectActiveCompanions([ast], varRoles, api);

    return rewriteAst(ast, varRoles, activeCompanions, api, opts.baseUrl || null);
  }

  function wrapSheetMedia(cssText, mediaText) {
    if (!cssText || !mediaText) return cssText;
    const norm = mediaText.trim().toLowerCase();
    if (!norm || norm === "all" || norm === "screen" || norm === "screen, print" || norm === "print, screen") {
      return cssText;
    }
    return "@media " + mediaText.trim() + " {\n" + cssText + "\n}";
  }

  // --- StyleSheet Reading & Rewriting ---
  function serializeStyleSheet(sheet, corsHrefs) {
    const href = sheet && typeof sheet.href === "string" ? sheet.href : null;
    if (!sheet || sheet.disabled) {
      return { text: "", corsBlocked: false, href, mediaText: "", needsRawFetch: false };
    }
    let mediaText = "";
    try {
      if (sheet.media && sheet.media.mediaText) {
        mediaText = String(sheet.media.mediaText).trim();
        if (isPrintOnlyMedia(mediaText)) {
          return { text: "", corsBlocked: false, href, mediaText, needsRawFetch: false };
        }
      }
    } catch (_) {
      // Ignore media access issues
    }

    let rules;
    try {
      rules = sheet.cssRules;
    } catch (_) {
      return { text: "", corsBlocked: true, href, mediaText, needsRawFetch: false };
    }
    if (!rules || rules.length === 0) {
      return { text: "", corsBlocked: false, href, mediaText, needsRawFetch: false };
    }

    const chunks = [];
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (!rule) continue;
      // CSSImportRule (type === 3)
      if (rule.type === 3 && rule.styleSheet) {
        const sub = serializeStyleSheet(rule.styleSheet, corsHrefs);
        if (sub.corsBlocked && sub.href && corsHrefs) {
          corsHrefs.push(sub.href);
        } else if (sub.text) {
          chunks.push(sub.text);
        }
        continue;
      }
      if (typeof rule.cssText === "string" && rule.cssText) {
        chunks.push(rule.cssText);
      }
    }
    let joined = chunks.join("\n");
    let needsRawFetch = false;

    // Detect CSSOM pending-substitution shorthand serialization loss (e.g.
    // `background: linear-gradient(..., var(--x)); background-repeat: no-repeat;`
    // serializes as `background-image: ; background-color: ;` in Blink/Gecko CSSOM).
    if (RE_PENDING_SUBST_CORRUPT.test(joined)) {
      const owner = sheet.ownerNode;
      if (owner && owner.tagName && owner.tagName.toUpperCase() === "STYLE" && typeof owner.textContent === "string" && owner.textContent.trim()) {
        joined = owner.textContent;
      } else if (href) {
        needsRawFetch = true;
      }
    }

    return { text: wrapSheetMedia(joined, mediaText), corsBlocked: false, href, mediaText, needsRawFetch };
  }

  function rewriteStyleSheet(sheet, colorApi, options) {
    const api = resolveColorApi(colorApi);
    const serialized = serializeStyleSheet(sheet, null);
    if (serialized.corsBlocked) {
      return { css: "", corsBlocked: true, href: serialized.href };
    }
    if (!serialized.text) {
      return { css: "", corsBlocked: false, href: serialized.href };
    }
    const baseUrl = (options && options.baseUrl) || serialized.href || null;
    const rewritten = rewriteCssText(serialized.text, api, { ...(options || {}), baseUrl });
    return { css: rewritten.css, corsBlocked: false, href: serialized.href };
  }

  // --- DOM Helpers ---
  function isShadowRootNode(root) {
    if (!root) return false;
    if (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) return true;
    return root.nodeType === 11;
  }

  function getRootDocument(root) {
    if (!root) return typeof document !== "undefined" ? document : null;
    if (root.nodeType === 9) return root;
    return root.ownerDocument || (typeof document !== "undefined" ? document : null);
  }

  function findStyleEl(root, id) {
    if (!root) return null;
    try {
      if (typeof root.getElementById === "function") {
        return root.getElementById(id);
      }
      if (typeof root.querySelector === "function") {
        return root.querySelector("#" + id);
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function ensureStyleEl(root, id, cssText, keepAtEnd) {
    const container = isShadowRootNode(root) ? root : root.documentElement || root.head;
    let styleEl = findStyleEl(root, id);
    if (!styleEl) {
      const doc = getRootDocument(root);
      if (!doc || typeof doc.createElement !== "function") return null;
      styleEl = doc.createElement("style");
      styleEl.id = id;
      styleEl.setAttribute("data-superlevels", "1");
      if (!container) return null;
      container.appendChild(styleEl);
    } else if (keepAtEnd && container && typeof container.appendChild === "function") {
      if (styleEl.parentNode !== container || styleEl.nextElementSibling != null) {
        container.appendChild(styleEl);
      }
    }
    if (typeof cssText === "string" && styleEl.textContent !== cssText) {
      styleEl.textContent = cssText;
    }
    return styleEl;
  }

  function ensureOrderedRootStyles(root, isShadow) {
    const container = isShadow ? root : root.documentElement || root.head;
    let dynamicEl = findStyleEl(root, DYNAMIC_STYLE_ID);
    let baseEl = findStyleEl(root, BASE_STYLE_ID);

    // Avoid ping-pong detach/re-insert when [dynamicEl, baseEl] are already the final pair
    const alreadyOrdered =
      Boolean(dynamicEl && baseEl && container) &&
      dynamicEl.parentNode === container &&
      baseEl.parentNode === container &&
      dynamicEl.nextElementSibling === baseEl &&
      baseEl.nextElementSibling == null;

    if (!alreadyOrdered) {
      dynamicEl = ensureStyleEl(root, DYNAMIC_STYLE_ID, null, true);
      baseEl = ensureStyleEl(root, BASE_STYLE_ID, buildBaseCss(isShadow), true);
    } else {
      const baseCss = buildBaseCss(isShadow);
      if (baseEl.textContent !== baseCss) baseEl.textContent = baseCss;
    }
    return { dynamicEl, baseEl };
  }

  function astHasCascadeLayers(node) {
    if (!node || !node.children) return false;
    for (let i = 0; i < node.children.length; i++) {
      const ch = node.children[i];
      if (ch.name === "layer") return true;
      if (ch.children && astHasCascadeLayers(ch)) return true;
    }
    return false;
  }

  function getCorsCss(corsCssMap, href) {
    if (!corsCssMap || !href) return null;
    if (typeof corsCssMap.get === "function") {
      return corsCssMap.has(href) ? corsCssMap.get(href) : null;
    }
    if (Object.prototype.hasOwnProperty.call(corsCssMap, href)) {
      return corsCssMap[href];
    }
    return null;
  }

  function isSuperLevelsSheet(sheet) {
    try {
      const owner = sheet && sheet.ownerNode;
      if (!owner) return false;
      if (typeof owner.id === "string" && (owner.id.startsWith("superlevels-") || owner.id.startsWith("sl-"))) return true;
      if (typeof owner.getAttribute === "function" && owner.getAttribute("data-superlevels") === "1") return true;
    } catch (_) {
      return false;
    }
    return false;
  }

  function getAdoptedStyleSheets(root) {
    const out = [];
    try {
      const direct = root && root.adoptedStyleSheets;
      const raw =
        direct && direct.length
          ? direct
          : (root && root.wrappedJSObject && root.wrappedJSObject.adoptedStyleSheets) || direct;
      if (raw && raw.length) {
        for (let i = 0; i < raw.length; i++) {
          if (raw[i]) out.push(raw[i]);
        }
      }
    } catch (_) {
      // Ignore cross-compartment or unsupported adoptedStyleSheets
    }
    return out;
  }

  function applyDynamicToRoot(root, colorApi, options) {
    const api = resolveColorApi(colorApi);
    const opts = options || {};
    const isShadow = isShadowRootNode(root);
    const corsCssMap = opts.corsCssMap || null;

    // Keep DYNAMIC_STYLE_ID after all author <head>/<body> stylesheets, and BASE_STYLE_ID
    // right after DYNAMIC_STYLE_ID without ping-pong DOM re-insertion when already ordered.
    const { dynamicEl } = ensureOrderedRootStyles(root, isShadow);

    const corsHrefSet = new Set();
    const sources = []; // { ast, baseUrl }
    const seenCorsHrefs = new Set();

    function addCorsCssRecursive(href, cssText, depth, mediaText) {
      if (!cssText || depth > 4) return;
      const wrapped = mediaText ? wrapSheetMedia(cssText, mediaText) : cssText;
      sources.push({ ast: parseCss(wrapped), baseUrl: href });
      const importUrls = extractImportUrls(cssText, href);
      for (let i = 0; i < importUrls.length; i++) {
        const impUrl = importUrls[i];
        if (seenCorsHrefs.has(impUrl)) continue;
        seenCorsHrefs.add(impUrl);
        const impCss = getCorsCss(corsCssMap, impUrl);
        if (typeof impCss === "string") {
          addCorsCssRecursive(impUrl, impCss, depth + 1, "");
        } else {
          corsHrefSet.add(impUrl);
        }
      }
    }

    // 1. root.styleSheets
    try {
      const sheets = root && root.styleSheets ? Array.from(root.styleSheets) : [];
      for (let i = 0; i < sheets.length; i++) {
        const sheet = sheets[i];
        if (!sheet || isSuperLevelsSheet(sheet)) continue;
        const subCors = [];
        const ser = serializeStyleSheet(sheet, subCors);
        for (let k = 0; k < subCors.length; k++) {
          const impHref = subCors[k];
          if (seenCorsHrefs.has(impHref)) continue;
          seenCorsHrefs.add(impHref);
          const impCss = getCorsCss(corsCssMap, impHref);
          if (typeof impCss === "string") {
            addCorsCssRecursive(impHref, impCss, 1, "");
          } else {
            corsHrefSet.add(impHref);
          }
        }
        if (ser.corsBlocked) {
          if (ser.href && !seenCorsHrefs.has(ser.href)) {
            seenCorsHrefs.add(ser.href);
            const fetched = getCorsCss(corsCssMap, ser.href);
            if (typeof fetched === "string") {
              addCorsCssRecursive(ser.href, fetched, 0, ser.mediaText);
            } else {
              corsHrefSet.add(ser.href);
            }
          }
        } else if (ser.needsRawFetch && ser.href) {
          const fetched = getCorsCss(corsCssMap, ser.href);
          if (typeof fetched === "string") {
            seenCorsHrefs.add(ser.href);
            addCorsCssRecursive(ser.href, fetched, 0, ser.mediaText);
          } else {
            if (!seenCorsHrefs.has(ser.href)) {
              seenCorsHrefs.add(ser.href);
              corsHrefSet.add(ser.href);
            }
            if (ser.text) sources.push({ ast: parseCss(ser.text), baseUrl: ser.href });
          }
        } else if (ser.text) {
          sources.push({ ast: parseCss(ser.text), baseUrl: ser.href });
        }
      }
    } catch (_) {
      // Ignore stylesheet iteration failures
    }

    // 2. root.adoptedStyleSheets (cascade after <style> per CSSOM spec, so emit !important)
    const adopted = getAdoptedStyleSheets(root);
    for (let i = 0; i < adopted.length; i++) {
      const ser = serializeStyleSheet(adopted[i], null);
      if (!ser.corsBlocked && ser.text) {
        sources.push({ ast: parseCss(ser.text), baseUrl: ser.href, fromAdopted: true });
      }
    }

    // Combined Pass 1 across all sheets in this root
    const varRoles = new Map();
    const astList = [];
    let hasCascadeLayers = false;
    for (let i = 0; i < sources.length; i++) {
      astList.push(sources[i].ast);
      scanAstForRoles(sources[i].ast, varRoles);
      if (!hasCascadeLayers && astHasCascadeLayers(sources[i].ast)) {
        hasCascadeLayers = true;
      }
    }
    propagateAliasRoles(varRoles);
    const activeCompanions = collectActiveCompanions(astList, varRoles, api);

    // Combined Pass 2
    const chunks = [];
    let ruleCount = 0;
    for (let i = 0; i < sources.length; i++) {
      const res = rewriteAst(sources[i].ast, varRoles, activeCompanions, api, sources[i].baseUrl, Boolean(sources[i].fromAdopted));
      if (res.css) {
        chunks.push(res.css);
        ruleCount += res.rewrittenCount;
      }
    }

    const finalCss = chunks.join("\n");
    const cssChanged = Boolean(dynamicEl && dynamicEl.textContent !== finalCss);
    if (dynamicEl && cssChanged) {
      dynamicEl.textContent = finalCss;
    }

    if (root && typeof root === "object") {
      rootVarContext.set(root, { varRoles, activeCompanions });
    }
    applyInlineStylesInRoot(root, api, varRoles, activeCompanions);

    return { corsHrefs: Array.from(corsHrefSet), ruleCount, hasCascadeLayers, cssChanged };
  }

  // --- Inline Style & Legacy Attribute Rewriting ---
  function setSlOverride(el, attr, varName, cssVal, isFallback) {
    if (el.getAttribute(attr) !== "1") {
      el.setAttribute(attr, "1");
    }
    if (el.style.getPropertyValue(varName) !== cssVal) {
      el.style.setProperty(varName, cssVal);
    }
    if (isFallback) {
      let set = fallbackAttrs.get(el);
      if (!set) {
        set = new Set();
        fallbackAttrs.set(el, set);
      }
      set.add(attr);
    } else {
      const set = fallbackAttrs.get(el);
      if (set) set.delete(attr);
    }
  }

  function removeSlOverride(el, attr, varName) {
    if (el.hasAttribute && el.hasAttribute(attr)) {
      el.removeAttribute(attr);
    }
    const set = fallbackAttrs.get(el);
    if (set) set.delete(attr);
    // Keep --sl-fg if the sibling attribute (data-sl-fg vs data-sl-fg-fill) still uses it
    if (varName === "--sl-fg") {
      const other = attr === "data-sl-fg" ? "data-sl-fg-fill" : "data-sl-fg";
      if (el.hasAttribute && el.hasAttribute(other)) return;
    }
    if (el.style && typeof el.style.removeProperty === "function") {
      el.style.removeProperty(varName);
    }
  }

  function applyInlineStylesToElement(el, colorApi, varRoles, activeCompanions) {
    if (!el || el.nodeType !== 1) return false;
    if (typeof el.id === "string" && el.id.startsWith("superlevels-")) return false;
    if (el.tagName && SKIP_INLINE_TAGS.has(el.tagName.toUpperCase())) return false;

    const api = resolveColorApi(colorApi);
    const parse = api.parseColorWithFallback || api.parseColor;
    let changedAny = false;
    let refBgRgb = null;

    const style = el.style;
    if (!style) return false;

    // 0. Inline CSS custom properties (e.g. style="--card-bg: #fff; --text-color: #111")
    if (typeof style.length === "number" && style.length > 0) {
      const customProps = [];
      for (let i = 0; i < style.length; i++) {
        const p = style[i];
        if (typeof p === "string" && p.startsWith("--") && !p.startsWith("--sl-")) {
          customProps.push(p);
        }
      }
      for (let i = 0; i < customProps.length; i++) {
        const prop = customProps[i];
        const rawVal = style.getPropertyValue(prop);
        if (!rawVal || rawVal.includes("var(")) continue;
        const entry = varRoles && varRoles.get(prop);
        const roles = entry && entry.roles.size > 0 ? Array.from(entry.roles) : [];
        if (roles.length > 1) {
          const activeRoles = activeCompanions && activeCompanions.get(prop);
          if (activeRoles && activeRoles.size > 0) {
            for (const role of activeRoles) {
              const res = mapCustomPropValueForRole(rawVal, role, entry, prop, api);
              if (res.changed) {
                const cName = companionVarName(prop, role);
                if (style.getPropertyValue(cName) !== res.value) {
                  let origMap = inlineVarOriginals.get(el);
                  if (!origMap) { origMap = new Map(); inlineVarOriginals.set(el, origMap); }
                  if (!origMap.has(cName)) origMap.set(cName, { value: style.getPropertyValue(cName), priority: typeof style.getPropertyPriority === "function" ? style.getPropertyPriority(cName) : "" });
                  style.setProperty(cName, res.value);
                  changedAny = true;
                }
              }
            }
          }
          continue;
        }
        const role = roles.length === 1 ? roles[0] : inferRoleFromVarName(prop);
        if (!role) continue;
        const res = mapCustomPropValueForRole(rawVal, role, entry, prop, api);
        if (res.changed) {
          let origMap = inlineVarOriginals.get(el);
          if (!origMap) { origMap = new Map(); inlineVarOriginals.set(el, origMap); }
          if (!origMap.has(prop)) {
            origMap.set(prop, {
              value: rawVal,
              priority: typeof style.getPropertyPriority === "function" ? style.getPropertyPriority(prop) : "",
            });
          }
          style.setProperty(prop, res.value);
          changedAny = true;
        }
      }
    }

    // 1. Background color (inline style or legacy bgcolor attribute)
    const inlineBg = style.getPropertyValue("background-color") || (el.getAttribute && el.getAttribute("bgcolor")) || "";
    if (inlineBg) {
      const parsedBg = parse(inlineBg);
      if (parsedBg && !parsedBg.isLightDark) {
        const mappedBg = api.mapBackground(parsedBg);
        if (parsedBg.a >= 0.7) refBgRgb = mappedBg.rgb;
        if (mappedBg.changed) {
          setSlOverride(el, "data-sl-bg", "--sl-bg", mappedBg.css, false);
          changedAny = true;
        }
      }
    }

    // 2. Background image gradient
    const inlineBgi = style.getPropertyValue("background-image") || "";
    if (inlineBgi && /gradient\s*\(/i.test(inlineBgi)) {
      const gradRes = api.transformGradient(inlineBgi);
      if (gradRes.changed) {
        setSlOverride(el, "data-sl-bgi", "--sl-bgi", gradRes.css, false);
        changedAny = true;
      }
    }

    // 3. Foreground color (inline style, -webkit-text-fill-color, or legacy color/text attributes)
    let inlineFg = style.getPropertyValue("color") || "";
    if (!inlineFg && el.getAttribute) {
      inlineFg = el.getAttribute("color") || "";
      if (!inlineFg && el.tagName && el.tagName.toUpperCase() === "BODY") {
        inlineFg = el.getAttribute("text") || "";
      }
    }
    if (inlineFg) {
      const parsedFg = parse(inlineFg);
      if (parsedFg && !parsedFg.isLightDark) {
        const mappedFg = api.mapForeground(parsedFg, refBgRgb);
        if (mappedFg.changed) {
          setSlOverride(el, "data-sl-fg", "--sl-fg", mappedFg.css, false);
          changedAny = true;
        }
      }
    }

    const inlineFill = style.getPropertyValue("-webkit-text-fill-color") || "";
    if (inlineFill) {
      const bgClip = (style.getPropertyValue("background-clip") || style.getPropertyValue("-webkit-background-clip") || "").toLowerCase();
      if (!bgClip.includes("text")) {
        const parsedFill = parse(inlineFill);
        if (parsedFill && !parsedFill.isLightDark && parsedFill.a > 0.1) {
          const mappedFill = api.mapForeground(parsedFill, refBgRgb);
          if (mappedFill.changed) {
            setSlOverride(el, "data-sl-fg-fill", "--sl-fg", mappedFill.css, false);
            changedAny = true;
          }
        }
      }
    }

    // 0b. Inline color-scheme: light -> dark
    const inlineScheme = style.getPropertyValue("color-scheme") || "";
    if (inlineScheme && /\blight\b/i.test(inlineScheme)) {
      let origMap = inlineVarOriginals.get(el);
      if (!origMap) { origMap = new Map(); inlineVarOriginals.set(el, origMap); }
      if (!origMap.has("color-scheme")) {
        origMap.set("color-scheme", {
          value: inlineScheme,
          priority: typeof style.getPropertyPriority === "function" ? style.getPropertyPriority("color-scheme") : "",
        });
      }
      style.setProperty("color-scheme", "dark");
      changedAny = true;
    }

    // 4. Border color (keep per-side borders isolated so CSS triangles / mixed borders are preserved)
    const borderAll = style.getPropertyValue("border-color") || "";
    if (borderAll) {
      const bdRes = rewriteTokenListColors(borderAll, "bd", null, api);
      if (bdRes.changed) {
        setSlOverride(el, "data-sl-bd", "--sl-bd", bdRes.value, false);
        changedAny = true;
      }
    } else {
      const sideSpecs = [
        ["border-top-color", "data-sl-bd-t", "--sl-bd-t"],
        ["border-right-color", "data-sl-bd-r", "--sl-bd-r"],
        ["border-bottom-color", "data-sl-bd-b", "--sl-bd-b"],
        ["border-left-color", "data-sl-bd-l", "--sl-bd-l"],
      ];
      for (let s = 0; s < sideSpecs.length; s++) {
        const rawSide = style.getPropertyValue(sideSpecs[s][0]) || "";
        if (!rawSide) continue;
        const sideRes = rewriteTokenListColors(rawSide, "bd", null, api);
        if (sideRes.changed) {
          setSlOverride(el, sideSpecs[s][1], sideSpecs[s][2], sideRes.value, false);
          changedAny = true;
        }
      }
    }

    // 5. Box shadow
    const shadowRaw = style.getPropertyValue("box-shadow") || "";
    if (shadowRaw) {
      const shRes = api.transformShadow(shadowRaw);
      if (shRes.changed) {
        setSlOverride(el, "data-sl-shadow", "--sl-shadow", shRes.css, false);
        changedAny = true;
      }
    }

    return changedAny;
  }

  function applyInlineStylesInRoot(root, colorApi, varRoles, activeCompanions) {
    if (!root || typeof root.querySelectorAll !== "function") return 0;
    const api = resolveColorApi(colorApi);
    let cachedCtx = null;
    if (!varRoles && root && typeof root === "object") {
      cachedCtx =
        rootVarContext.get(root) ||
        (typeof root.getRootNode === "function" && rootVarContext.get(root.getRootNode())) ||
        (root.ownerDocument && rootVarContext.get(root.ownerDocument)) ||
        null;
    }
    const vr = varRoles || (cachedCtx && cachedCtx.varRoles) || null;
    const ac = activeCompanions || (cachedCtx && cachedCtx.activeCompanions) || null;
    let count = 0;
    try {
      if (root.nodeType === 1 && applyInlineStylesToElement(root, api, vr, ac)) count++;
      const els = root.querySelectorAll("[style], [bgcolor], [color], [text]");
      for (let i = 0; i < els.length; i++) {
        if (applyInlineStylesToElement(els[i], api, vr, ac)) count++;
      }
    } catch (_) {
      // Ignore query failures
    }
    return count;
  }

  // --- Computed Fallback Pass (Zero-Reflow Batched + Contrast-Guaranteed) ---
  function hasDirectTextContent(el) {
    const nodes = el.childNodes;
    if (!nodes) return false;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n && n.nodeType === 3 && n.nodeValue && /\S/.test(n.nodeValue)) {
        return true;
      }
    }
    return false;
  }

  function isEditableTextEl(el) {
    if (!el) return false;
    if (el.isContentEditable) return true;
    if (typeof el.getAttribute === "function") {
      const ce = el.getAttribute("contenteditable");
      if (ce === "" || ce === "true" || ce === "plaintext-only") return true;
    }
    return false;
  }

  function averageOpaqueGradientColor(bgiStr, colorApi) {
    if (!bgiStr || !bgiStr.includes("gradient(") || typeof colorApi.extractGradientColors !== "function") {
      return null;
    }
    const stops = colorApi.extractGradientColors(bgiStr);
    if (!stops || stops.length === 0) return null;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let aSum = 0;
    let weight = 0;
    for (let i = 0; i < stops.length; i++) {
      const s = stops[i];
      if (!s || s.a <= 0.05) continue;
      rSum += s.r * s.a;
      gSum += s.g * s.a;
      bSum += s.b * s.a;
      aSum += s.a;
      weight += 1;
    }
    if (weight === 0 || aSum <= 0.05) return null;
    return {
      r: Math.round(rSum / aSum),
      g: Math.round(gSum / aSum),
      b: Math.round(bSum / aSum),
      a: Math.min(1, aSum / weight),
    };
  }

  function resolveEffectiveBgRgb(el, getCS, colorApi, pendingBg, pendingBgi) {
    const layers = [];
    let cur = el;
    let steps = 0;
    while (cur && cur.nodeType === 1 && steps < 28) {
      steps++;
      let parsed = null;
      if (pendingBg && pendingBg.has(cur)) {
        parsed = pendingBg.get(cur);
      }
      if (!parsed && cur.hasAttribute && cur.hasAttribute("data-sl-bg") && cur.style) {
        const slBg = cur.style.getPropertyValue("--sl-bg");
        if (slBg) parsed = colorApi.parseColor(slBg);
      }
      let cs = null;
      if (!parsed) {
        try {
          cs = getCS(cur);
          if (cs && cs.backgroundColor) parsed = colorApi.parseColor(cs.backgroundColor);
        } catch (_) {
          // Ignore
        }
      }
      if ((!parsed || parsed.a <= 0.05) && cur) {
        const bgiStr =
          (pendingBgi && pendingBgi.get(cur)) ||
          (cur.hasAttribute && cur.hasAttribute("data-sl-bgi") && cur.style && cur.style.getPropertyValue("--sl-bgi")) ||
          (cs && cs.backgroundImage) ||
          "";
        if (bgiStr && bgiStr.includes("gradient(")) {
          const gradAvg = averageOpaqueGradientColor(bgiStr, colorApi);
          if (gradAvg && gradAvg.a > 0.25) parsed = gradAvg;
        }
      }
      if (parsed && parsed.a > 0.01) {
        layers.push(parsed);
        if (parsed.a >= 0.99) break;
      }
      cur = cur.parentElement;
    }

    const base = colorApi.DARK_BG_RGB || [20, 21, 25];
    let acc = { r: base[0], g: base[1], b: base[2], a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) {
      acc = colorApi.compositeOver(layers[i], acc);
    }
    return [acc.r, acc.g, acc.b];
  }

  function isFallbackOwned(el, attr) {
    const set = fallbackAttrs.get(el);
    return Boolean(set && set.has(attr));
  }

  function applyComputedFallback(root, colorApi, options) {
    const api = resolveColorApi(colorApi);
    const opts = options || {};
    const maxNodes = typeof opts.maxNodes === "number" && opts.maxNodes > 0 ? opts.maxNodes : 600;
    const viewportOnly = Boolean(opts.viewportOnly);
    const hasCascadeLayers = Boolean(opts.hasCascadeLayers);
    const doc = getRootDocument(root);
    const win = (doc && doc.defaultView) || (typeof globalThis !== "undefined" ? globalThis : null);
    const getCS =
      typeof opts.getComputedStyle === "function"
        ? opts.getComputedStyle
        : win && typeof win.getComputedStyle === "function"
          ? win.getComputedStyle.bind(win)
          : null;
    if (!getCS) return { visited: 0, adjusted: 0 };

    const vpHeight = (win && typeof win.innerHeight === "number" && win.innerHeight) || 900;
    const vpWidth = (win && typeof win.innerWidth === "number" && win.innerWidth) || 1440;

    // If revalidating mutated roots, strip stale fallback-only bg/fg and escalated inline !important
    // on the explicit roots first so tab/class toggles never keep stale overrides.
    if (opts.revalidateExisting && opts.roots && opts.roots.length > 0) {
      for (let i = 0; i < opts.roots.length; i++) {
        const rNode = opts.roots[i];
        if (!rNode || rNode.nodeType !== 1) continue;
        if (isFallbackOwned(rNode, "data-sl-bg")) removeSlOverride(rNode, "data-sl-bg", "--sl-bg");
        if (isFallbackOwned(rNode, "data-sl-fg")) removeSlOverride(rNode, "data-sl-fg", "--sl-fg");
        if (isFallbackOwned(rNode, "data-sl-fg-fill")) removeSlOverride(rNode, "data-sl-fg-fill", "--sl-fg");
        if (rNode.hasAttribute && rNode.hasAttribute("data-sl-esc")) {
          rNode.removeAttribute("data-sl-esc");
        }
        restoreInlineMap(rNode, inlineImportantOriginals);
      }
    }

    const seen = new Set();
    const pendingBg = new Map(); // el -> { r, g, b, a }
    const pendingBgi = new Map(); // el -> css string
    const pendingWrites = []; // { op: "set"|"remove", el, attr, varName, css }
    const fgVerifyQueue = []; // { el, css, bgRgb, isFill }
    const bgVerifyQueue = []; // { el, css }

    let visited = 0;
    let adjusted = 0;

    function processQueue(initialNodes, budget) {
      const queue = [];
      const enqueue = (node) => {
        if (node && node.nodeType === 1 && !seen.has(node)) {
          seen.add(node);
          queue.push(node);
        }
      };
      for (let i = 0; i < initialNodes.length; i++) enqueue(initialNodes[i]);

      let head = 0;
      let localVisited = 0;

      while (head < queue.length && visited < maxNodes && localVisited < budget) {
        const el = queue[head++];
        if (!el || el.nodeType !== 1) continue;
        if (typeof el.id === "string" && el.id.startsWith("superlevels-")) continue;
        const tag = el.tagName ? el.tagName.toUpperCase() : "";
        if (SKIP_COMPUTED_TAGS.has(tag)) continue;
        if (el.namespaceURI === "http://www.w3.org/2000/svg") continue;

        let cs;
        try {
          cs = getCS(el);
        } catch (_) {
          continue;
        }
        if (!cs || cs.display === "none") continue;

        // Viewport pruning for scroll sweeps (still allow fixed/sticky/dialog containers through)
        if (viewportOnly && typeof el.getBoundingClientRect === "function") {
          const pos = cs.position || "";
          if (pos !== "fixed" && pos !== "sticky" && tag !== "BODY" && tag !== "HTML") {
            const rect = el.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              if (rect.bottom < -200 || rect.top > vpHeight + 200 || rect.right < -100 || rect.left > vpWidth + 100) {
                continue;
              }
            }
          }
        }

        // Enqueue children (BFS keeps container backgrounds ahead of their descendant text nodes!)
        const children = el.children;
        if (children && children.length > 0 && queue.length < maxNodes * 4) {
          for (let i = 0; i < children.length; i++) {
            enqueue(children[i]);
          }
        }

        if (cs.visibility === "hidden") continue;
        visited++;
        localVisited++;
        let elAdjusted = false;

        // 1. Bright background straggler (or dark CSS mask-image icon whose backgroundColor is icon ink)
        const maskImg = String(cs.maskImage || cs.webkitMaskImage || "").toLowerCase();
        const isMaskIconEl = maskImg.includes("url(") && maskImg !== "none";
        if (!el.hasAttribute("data-sl-bg") && cs.backgroundColor) {
          const bg = api.parseColor(cs.backgroundColor);
          if (bg && bg.a > 0.25) {
            const L = api.rgbToOklch(bg.r, bg.g, bg.b)[0];
            if (isMaskIconEl && L < 0.48) {
              // Dark monochrome CSS mask icon on dark surface -> lift backgroundColor as foreground ink
              const effParentBg = el.parentElement
                ? resolveEffectiveBgRgb(el.parentElement, getCS, api, pendingBg, pendingBgi)
                : api.DARK_BG_RGB || [20, 21, 25];
              const parentL = api.rgbToOklch(effParentBg[0], effParentBg[1], effParentBg[2])[0];
              if (parentL < 0.48) {
                const mapped = api.mapForeground(bg, effParentBg);
                if (mapped.changed) {
                  pendingWrites.push({ op: "set", el, attr: "data-sl-bg", varName: "--sl-bg", css: mapped.css });
                  elAdjusted = true;
                }
              }
            } else if (!isMaskIconEl && L > 0.68) {
              const mapped = api.mapBackground(bg);
              if (mapped.changed) {
                pendingBg.set(el, { r: mapped.rgb[0], g: mapped.rgb[1], b: mapped.rgb[2], a: mapped.a });
                pendingWrites.push({ op: "set", el, attr: "data-sl-bg", varName: "--sl-bg", css: mapped.css });
                if (hasCascadeLayers) {
                  bgVerifyQueue.push({ el, css: mapped.css });
                }
                elAdjusted = true;
              }
            } else if (isMaskIconEl && L > 0.68) {
              // Large masked light container (e.g. hero fade mask with white bg): only darken if large, keep small light icons
              const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
              if (rect && (rect.width > 128 || rect.height > 128)) {
                const mapped = api.mapBackground(bg);
                if (mapped.changed) {
                  pendingBg.set(el, { r: mapped.rgb[0], g: mapped.rgb[1], b: mapped.rgb[2], a: mapped.a });
                  pendingWrites.push({ op: "set", el, attr: "data-sl-bg", varName: "--sl-bg", css: mapped.css });
                  elAdjusted = true;
                }
              }
            }
          }
        }

        // 2. Bright gradient straggler
        if (!el.hasAttribute("data-sl-bgi") && cs.backgroundImage && cs.backgroundImage.includes("gradient(")) {
          const grad = api.transformGradient(cs.backgroundImage);
          if (grad.changed) {
            pendingBgi.set(el, grad.css);
            pendingWrites.push({ op: "set", el, attr: "data-sl-bgi", varName: "--sl-bgi", css: grad.css });
            elAdjusted = true;
          }
        }

        // 3. Bright border stragglers across all 4 sides (per-side overrides preserve CSS triangles)
        if (!el.hasAttribute("data-sl-bd")) {
          const borderSides = [
            ["Top", "data-sl-bd-t", "--sl-bd-t"],
            ["Right", "data-sl-bd-r", "--sl-bd-r"],
            ["Bottom", "data-sl-bd-b", "--sl-bd-b"],
            ["Left", "data-sl-bd-l", "--sl-bd-l"],
          ];
          for (let s = 0; s < borderSides.length; s++) {
            const [side, attr, varName] = borderSides[s];
            if (el.hasAttribute(attr)) continue;
            const bw = parseFloat(cs["border" + side + "Width"]) || 0;
            const bStyle = cs["border" + side + "Style"] || "";
            const bCol = cs["border" + side + "Color"];
            if (bw > 0 && bStyle !== "none" && bStyle !== "hidden" && bCol) {
              const bd = api.parseColor(bCol);
              if (bd && bd.a > 0.25) {
                const bdL = api.rgbToOklch(bd.r, bd.g, bd.b)[0];
                if (bdL > 0.78) {
                  const mapped = api.mapBorder(bd);
                  if (mapped.changed) {
                    // Preserve backwards-compat data-sl-bd when only Top is present in mock DOMs
                    if (side === "Top" && !cs.borderBottomWidth && !cs.borderLeftWidth && !cs.borderRightWidth) {
                      pendingWrites.push({ op: "set", el, attr: "data-sl-bd", varName: "--sl-bd", css: mapped.css });
                    } else {
                      pendingWrites.push({ op: "set", el, attr, varName, css: mapped.css });
                    }
                    elAdjusted = true;
                  }
                }
              }
            }
          }
        }

        // 4. Perceptual contrast guard (dark-on-dark, low-contrast chromatic/gray on dark, white-on-white, -webkit-text-fill-color)
        if (FORM_TEXT_TAGS.has(tag) || hasDirectTextContent(el) || isEditableTextEl(el)) {
          const bgClip = String(cs.backgroundClip || cs.webkitBackgroundClip || "").toLowerCase();
          const isClipText = bgClip.includes("text");
          const rawFill = !isClipText && cs.webkitTextFillColor && cs.webkitTextFillColor !== cs.color ? cs.webkitTextFillColor : "";
          const rawFg = rawFill || cs.color || "";
          const fg = rawFg ? api.parseColor(rawFg) : null;

          if (fg && fg.a > 0.15) {
            const effBgRgb = resolveEffectiveBgRgb(el, getCS, api, pendingBg, pendingBgi);
            const effBgObj = { r: effBgRgb[0], g: effBgRgb[1], b: effBgRgb[2], a: 1 };
            const effFg = api.compositeOver(fg, effBgObj);
            const effFgRgb = [effFg.r, effFg.g, effFg.b];
            const fgL = api.rgbToOklch(effFg.r, effFg.g, effFg.b)[0];
            const bgL = api.rgbToOklch(effBgRgb[0], effBgRgb[1], effBgRgb[2])[0];
            const cr = api.wcagContrast(effFgRgb, effBgRgb);
            const lc = Math.abs(api.apcaLc(effFgRgb, effBgRgb));
            const opacityVal = cs.opacity === undefined || cs.opacity === "" ? 1 : parseFloat(cs.opacity);
            const isDimmed = Number.isFinite(opacityVal) && opacityVal < 0.55;

            if (bgL < 0.48) {
              // Dark surface: catch dark-on-dark AND low-contrast mid-gray / dark chromatic text
              const needsFix = isDimmed
                ? fgL < 0.58 && cr < 3.0
                : fgL < 0.85 && (cr < 4.2 || lc < 50);

              if (needsFix) {
                const mapped = api.mapForeground(fg, effBgRgb);
                if (mapped.changed) {
                  pendingWrites.push({ op: "set", el, attr: "data-sl-fg", varName: "--sl-fg", css: mapped.css });
                  if (rawFill) {
                    pendingWrites.push({ op: "set", el, attr: "data-sl-fg-fill", varName: "--sl-fg", css: mapped.css });
                  }
                  if (hasCascadeLayers) {
                    fgVerifyQueue.push({ el, css: mapped.css, bgRgb: effBgRgb, isFill: Boolean(rawFill) });
                  }
                  elAdjusted = true;
                }
              }
            } else if (bgL > 0.68 && fgL > 0.60 && cr < 3.5) {
              // Light-on-light guard: ONLY apply dark ink when the bright background itself is
              // locked/preserved (never when an unvisited white ancestor will be darkened next,
              // which would otherwise create #141519 text on #141519 background!).
              let bgIsLockedBright = false;
              let anc = el;
              let ancSteps = 0;
              while (anc && anc.nodeType === 1 && ancSteps < 16) {
                ancSteps++;
                if (anc.hasAttribute && anc.hasAttribute("data-sl-bg") && anc.style) {
                  const slb = api.parseColor(anc.style.getPropertyValue("--sl-bg"));
                  if (slb && slb.a > 0.5 && api.rgbToOklch(slb.r, slb.g, slb.b)[0] > 0.68) {
                    bgIsLockedBright = true;
                    break;
                  }
                }
                const ancCs = anc === el ? cs : (() => { try { return getCS(anc); } catch (_) { return null; } })();
                const ancBg = ancCs && ancCs.backgroundColor ? api.parseColor(ancCs.backgroundColor) : null;
                if (ancBg && ancBg.a > 0.5) {
                  if (!api.mapBackground(ancBg).changed) bgIsLockedBright = true;
                  break;
                }
                anc = anc.parentElement;
              }
              if (bgIsLockedBright) {
                if (isFallbackOwned(el, "data-sl-fg")) {
                  pendingWrites.push({ op: "remove", el, attr: "data-sl-fg", varName: "--sl-fg" });
                  if (isFallbackOwned(el, "data-sl-fg-fill")) {
                    pendingWrites.push({ op: "remove", el, attr: "data-sl-fg-fill", varName: "--sl-fg" });
                  }
                  elAdjusted = true;
                } else {
                  const darkInk = api.DARK_BG_HEX || "#141519";
                  pendingWrites.push({ op: "set", el, attr: "data-sl-fg", varName: "--sl-fg", css: darkInk });
                  if (rawFill) {
                    pendingWrites.push({ op: "set", el, attr: "data-sl-fg-fill", varName: "--sl-fg", css: darkInk });
                  }
                  elAdjusted = true;
                }
              }
            }
          }
        }

        if (elAdjusted) adjusted++;
      }
    }

    // Tiered walk: explicit roots first, then active open dialogs/modals, then main document.
    if (opts.roots && opts.roots.length !== undefined) {
      processQueue(opts.roots, maxNodes);
    } else if (isShadowRootNode(root)) {
      processQueue(root.children || [], maxNodes);
    } else if (root) {
      if (typeof root.querySelectorAll === "function") {
        try {
          const modals = root.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]');
          if (modals.length > 0) {
            const modalRoots = [];
            for (let i = 0; i < modals.length && i < 40; i++) modalRoots.push(modals[i]);
            processQueue(modalRoots, Math.max(400, Math.floor(maxNodes * 0.55)));
          }
        } catch (_) {}
      }
      const start = root.body || root.documentElement;
      if (start && visited < maxNodes) {
        processQueue([start], maxNodes - visited);
      }
    }

    // Single batched write flush (zero mid-loop layout/style thrashing!)
    for (let i = 0; i < pendingWrites.length; i++) {
      const w = pendingWrites[i];
      if (w.op === "set") {
        setSlOverride(w.el, w.attr, w.varName, w.css, true);
      } else if (w.op === "remove") {
        removeSlOverride(w.el, w.attr, w.varName);
      }
    }

    // Post-flush verification ONLY when @layer rules exist: if a layered `!important` rule
    // defeated unlayered `[data-sl-fg]`/`[data-sl-bg] !important`, escalate that specific element
    // to inline `!important` (which beats every @layer !important per CSS Cascade Level 5) and
    // mark `data-sl-esc="1"` + record original for lossless teardown.
    if (hasCascadeLayers && (fgVerifyQueue.length > 0 || bgVerifyQueue.length > 0)) {
      for (let i = 0; i < bgVerifyQueue.length; i++) {
        const item = bgVerifyQueue[i];
        try {
          const postBg = api.parseColor(getCS(item.el).backgroundColor);
          if (postBg && postBg.a > 0.25 && api.rgbToOklch(postBg.r, postBg.g, postBg.b)[0] > 0.68 && item.el.style) {
            let orig = inlineImportantOriginals.get(item.el);
            if (!orig) { orig = new Map(); inlineImportantOriginals.set(item.el, orig); }
            if (!orig.has("background-color")) {
              orig.set("background-color", {
                value: item.el.style.getPropertyValue("background-color"),
                priority: typeof item.el.style.getPropertyPriority === "function" ? item.el.style.getPropertyPriority("background-color") : "",
              });
            }
            item.el.setAttribute("data-sl-esc", "1");
            item.el.style.setProperty("background-color", item.css, "important");
          }
        } catch (_) {}
      }
      for (let i = 0; i < fgVerifyQueue.length; i++) {
        const item = fgVerifyQueue[i];
        try {
          const postCS = getCS(item.el);
          const actualRaw = item.isFill && postCS.webkitTextFillColor ? postCS.webkitTextFillColor : postCS.color;
          const actualFg = actualRaw ? api.parseColor(actualRaw) : null;
          if (actualFg) {
            const eff = api.compositeOver(actualFg, { r: item.bgRgb[0], g: item.bgRgb[1], b: item.bgRgb[2], a: 1 });
            if (api.wcagContrast([eff.r, eff.g, eff.b], item.bgRgb) < 3.5 && item.el.style) {
              let orig = inlineImportantOriginals.get(item.el);
              if (!orig) { orig = new Map(); inlineImportantOriginals.set(item.el, orig); }
              const prop = item.isFill ? "-webkit-text-fill-color" : "color";
              if (!orig.has(prop)) {
                orig.set(prop, {
                  value: item.el.style.getPropertyValue(prop),
                  priority: typeof item.el.style.getPropertyPriority === "function" ? item.el.style.getPropertyPriority(prop) : "",
                });
              }
              item.el.setAttribute("data-sl-esc", "1");
              item.el.style.setProperty(prop, item.css, "important");
            }
          }
        } catch (_) {}
      }
    }

    return { visited, adjusted };
  }

  function restoreInlineMap(el, weakMap) {
    const orig = weakMap.get(el);
    if (!orig || !el.style) return;
    for (const [prop, saved] of orig) {
      if (saved.value) {
        el.style.setProperty(prop, saved.value, saved.priority || "");
      } else if (typeof el.style.removeProperty === "function") {
        el.style.removeProperty(prop);
      }
    }
    weakMap.delete(el);
  }

  function clearFallbackOverrides(root) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    const selector = SL_ATTRS.map((pair) => "[" + pair[0] + "]").join(", ") + ", [data-sl-esc]";
    try {
      const els = root.querySelectorAll(selector);
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        const owned = fallbackAttrs.get(el);
        if (owned && owned.size > 0) {
          for (let j = 0; j < SL_ATTRS.length; j++) {
            const [attr, varName] = SL_ATTRS[j];
            if (owned.has(attr)) {
              removeSlOverride(el, attr, varName);
            }
          }
        }
        if (el.hasAttribute && el.hasAttribute("data-sl-esc")) {
          el.removeAttribute("data-sl-esc");
        }
        restoreInlineMap(el, inlineImportantOriginals);
      }
    } catch (_) {}
  }

  // --- Teardown ---
  function stripElementOverrides(el) {
    if (!el || el.nodeType !== 1) return;
    for (let i = 0; i < SL_ATTRS.length; i++) {
      const [attr, varName] = SL_ATTRS[i];
      if (el.hasAttribute && el.hasAttribute(attr)) {
        el.removeAttribute(attr);
      }
      if (el.style && typeof el.style.removeProperty === "function") {
        el.style.removeProperty(varName);
      }
    }
    if (el.hasAttribute && el.hasAttribute("data-sl-esc")) {
      el.removeAttribute("data-sl-esc");
    }
    fallbackAttrs.delete(el);
    restoreInlineMap(el, inlineVarOriginals);
    restoreInlineMap(el, inlineImportantOriginals);
  }

  function clearRoot(root) {
    if (!root) return;
    if (typeof root === "object") rootVarContext.delete(root);
    const styleIds = [BASE_STYLE_ID, DYNAMIC_STYLE_ID, NATIVE_STYLE_ID];
    for (let i = 0; i < styleIds.length; i++) {
      const el = findStyleEl(root, styleIds[i]);
      if (el && typeof el.remove === "function") {
        el.remove();
      } else if (el && el.parentNode) {
        el.parentNode.removeChild(el);
      }
    }

    const selector = SL_ATTRS.map((pair) => "[" + pair[0] + "]").join(", ") + ", [data-sl-esc], [style]";
    try {
      if (typeof root.querySelectorAll === "function") {
        const els = root.querySelectorAll(selector);
        for (let i = 0; i < els.length; i++) {
          stripElementOverrides(els[i]);
        }
      }
      if (root.nodeType === 9 && root.documentElement) {
        stripElementOverrides(root.documentElement);
      }
    } catch (_) {
      // Ignore teardown errors
    }
  }

  const api = {
    BASE_STYLE_ID,
    DYNAMIC_STYLE_ID,
    NATIVE_STYLE_ID,
    buildBaseCss,
    extractImportUrls,
    collectVarRoles,
    rewriteCssText,
    rewriteStyleSheet,
    applyDynamicToRoot,
    applyInlineStylesToElement,
    applyInlineStylesInRoot,
    applyComputedFallback,
    clearFallbackOverrides,
    clearRoot,
  };

  if (typeof globalThis !== "undefined") {
    globalThis.__SuperLevelsDark = globalThis.__SuperLevelsDark || {};
    globalThis.__SuperLevelsDark.cssEngine = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
