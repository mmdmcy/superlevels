(() => {
  const contentHost = location.hostname;
  const isYouTube = contentHost === "www.youtube.com" || contentHost === "m.youtube.com";
  const isX =
    contentHost === "x.com" ||
    contentHost === "twitter.com" ||
    contentHost === "mobile.x.com" ||
    contentHost === "mobile.twitter.com";

  function whenBodyReady(fn) {
    if (document.body) {
      fn();
      return;
    }
    const run = () => {
      if (document.body) fn();
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", run, { once: true });
    } else {
      setTimeout(run, 0);
    }
  }

  (() => {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    const usesPageAudioFallback = /\bFirefox\//.test(navigator.userAgent);
    const storageKey = `volume_boost_${contentHost}`;
    const connectedMedia = new WeakMap();
    let audioContext = null;
    let gainNode = null;
    let observer = null;
    let currentPercent = 100;
    let lastError = "";

    function clampPercent(value) {
      return Math.max(100, Math.min(500, Number(value) || 100));
    }

    function ensureGraph() {
      if (!AudioContextClass) {
        lastError = "Web Audio is unavailable in this browser.";
        return false;
      }
      if (audioContext) return true;

      try {
        audioContext = new AudioContextClass();
        gainNode = audioContext.createGain();
        gainNode.connect(audioContext.destination);
        observer = new MutationObserver(() => scanMedia());
        observer.observe(document.documentElement, { childList: true, subtree: true });
        return true;
      } catch (err) {
        lastError = err?.message || "Could not start Web Audio.";
        return false;
      }
    }

    function connectMedia(media) {
      if (connectedMedia.has(media)) return true;
      try {
        const source = audioContext.createMediaElementSource(media);
        source.connect(gainNode);
        connectedMedia.set(media, source);
        return true;
      } catch (err) {
        lastError = err?.message || "This player refused Web Audio processing.";
        return false;
      }
    }

    function scanMedia() {
      const media = Array.from(document.querySelectorAll("audio, video"));
      let boostedCount = 0;

      if (audioContext) {
        for (const element of media) {
          if (connectMedia(element)) boostedCount += 1;
        }
      }

      return { mediaCount: media.length, boostedCount };
    }

    function setVolume(percent) {
      currentPercent = clampPercent(percent);
      lastError = "";

      if (currentPercent === 100 && !audioContext) {
        const mediaCount = document.querySelectorAll("audio, video").length;
        return { ok: true, percent: currentPercent, mediaCount, boostedCount: 0 };
      }

      if (!ensureGraph()) {
        return { ok: false, error: lastError };
      }

      gainNode.gain.setValueAtTime(currentPercent / 100, audioContext.currentTime);
      const counts = scanMedia();
      audioContext.resume().catch(() => {});

      return {
        ok: counts.mediaCount === 0 || counts.boostedCount > 0,
        error: counts.mediaCount > 0 && counts.boostedCount === 0 ? lastError : "",
        percent: currentPercent,
        ...counts,
      };
    }

    document.addEventListener("play", () => {
      if (currentPercent !== 100 && ensureGraph()) {
        scanMedia();
        audioContext.resume().catch(() => {});
      }
    }, true);

    chrome.storage.local.get([storageKey], (data) => {
      const saved = clampPercent(data[storageKey]);
      if (usesPageAudioFallback && saved !== 100) setVolume(saved);
    });

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg.type === "volume_set") {
        sendResponse(setVolume(msg.percent));
      }
      if (msg.type === "volume_query") {
        sendResponse({ ok: true, percent: currentPercent, ...scanMedia() });
      }
    });
  })();

  (() => {
    const STYLE_ID = "superlevels-darkmode";
    const SVG_ID = "superlevels-darkmode-svg";
    const SVG_NS = "http://www.w3.org/2000/svg";
    const PAGE_FILTER_ID = "superlevels-dark-page";
    const MEDIA_FILTER_ID = "superlevels-dark-media";
    const host = location.hostname;
    const darkStorageKey = "darkmode_" + host;
    const dimStorageKey = "page_dim_" + host;
    const globalKey = "darkmode_global";
    const modeStorageKey = "darkmode_mode_" + host;
    const globalModeKey = "darkmode_mode_global";

    // The page filter inverts each channel linearly, like plain invert, but
    // compresses the result into [lo, hi]: white backgrounds land near-black
    // and former black regions top out at `hi` instead of blinding white.
    // The media filter is the exact algebraic inverse of the page filter, so
    // photos and videos keep their natural colors (only the extremes of the
    // range are slightly crushed, which reads as a natural dark-mode look).
    const DARK_LO = { r: 0.055, g: 0.058, b: 0.066 };
    const HI_LIGHT = 0.85;
    const HI_MIXED = 0.62;

    let darkEnabled = false;
    let dimBrightness = 100;
    let strategy = "auto"; // "auto" adapts per page, "force" always inverts
    let pageKind = "light"; // classification: "light" | "mixed" | "dark"
    let classifyTimer = 0;
    let classifyObserver = null;

    function ensureSvg() {
      let svg = document.getElementById(SVG_ID);
      if (!svg) {
        svg = document.createElementNS(SVG_NS, "svg");
        svg.id = SVG_ID;
        svg.setAttribute("width", "0");
        svg.setAttribute("height", "0");
        svg.setAttribute("aria-hidden", "true");
        svg.style.position = "absolute";
        for (const id of [PAGE_FILTER_ID, MEDIA_FILTER_ID]) {
          const filter = document.createElementNS(SVG_NS, "filter");
          filter.id = id;
          // Work in sRGB so the table endpoints below mean what they say.
          filter.setAttribute("color-interpolation-filters", "sRGB");
          const transfer = document.createElementNS(SVG_NS, "feComponentTransfer");
          for (const channel of ["R", "G", "B"]) {
            const func = document.createElementNS(SVG_NS, "feFunc" + channel);
            func.setAttribute("type", "table");
            transfer.appendChild(func);
          }
          filter.appendChild(transfer);
          svg.appendChild(filter);
        }
        (document.head || document.documentElement).appendChild(svg);
      }
      updateSvgTables();
    }

    // feComponentTransfer maps input 0 to the first table value and input 1
    // to the second, linearly in between. The media pair is the inverse of
    // the page pair; its endpoints intentionally fall outside [0, 1] and the
    // clamped output is what caps bright media instead of restoring it.
    function updateSvgTables() {
      const svg = document.getElementById(SVG_ID);
      if (!svg) return;
      const hi = strategy === "auto" && pageKind === "mixed" ? HI_MIXED : HI_LIGHT;
      const channels = ["r", "g", "b"];
      for (const filter of svg.querySelectorAll("filter")) {
        const isPage = filter.id === PAGE_FILTER_ID;
        const transfer = filter.querySelector("feComponentTransfer");
        [...transfer.children].forEach((func, i) => {
          const lo = DARK_LO[channels[i]];
          func.setAttribute(
            "tableValues",
            isPage
              ? `${hi.toFixed(4)} ${lo.toFixed(4)}`
              : `${(hi / (hi - lo)).toFixed(4)} ${((hi - 1) / (hi - lo)).toFixed(4)}`
          );
        });
      }
    }

    function buildCSS(inverting) {
      const b = dimBrightness / 100;
      let css = `
        html.superlevels-visual-filter {
          filter: ${inverting ? `url(#${PAGE_FILTER_ID}) hue-rotate(180deg) ` : ""}brightness(${b}) !important;
        }`;
      if (inverting) {
        // The fallback surface is our own fixed underlay rather than an
        // overridden body background: a root-element background would
        // propagate to the canvas outside the html filter (unfiltered white
        // below short bodies), and forcing body's color would both flatten
        // site themes and feed the classifier a fake white page.
        css += `
          html.superlevels-dark #superlevels-dark-underlay {
            position: fixed;
            inset: 0;
            z-index: -2147483647;
            background: #fff;
            pointer-events: none;
          }
          html.superlevels-dark img,
          html.superlevels-dark video,
          html.superlevels-dark canvas,
          html.superlevels-dark svg image,
          html.superlevels-dark picture,
          html.superlevels-dark [style*="background-image"],
          html.superlevels-dark iframe {
            filter: hue-rotate(180deg) url(#${MEDIA_FILTER_ID}) !important;
          }
          html.superlevels-dark input,
          html.superlevels-dark textarea,
          html.superlevels-dark select {
            background-color: inherit !important;
            color: inherit !important;
          }`;
      }
      return css;
    }

    function ensureUnderlay() {
      let underlay = document.getElementById("superlevels-dark-underlay");
      if (!underlay) {
        underlay = document.createElement("div");
        underlay.id = "superlevels-dark-underlay";
        (document.body || document.documentElement).appendChild(underlay);
      }
    }

    function renderVisualFilter() {
      const inverting = darkEnabled && (strategy === "force" || pageKind !== "dark");
      const active = darkEnabled || dimBrightness < 100;
      document.documentElement.classList.toggle("superlevels-dark", darkEnabled);
      document.documentElement.classList.toggle("superlevels-visual-filter", active);

      let style = document.getElementById(STYLE_ID);
      if (active) {
        if (inverting) {
          ensureSvg();
          ensureUnderlay();
        } else {
          document.getElementById(SVG_ID)?.remove();
          document.getElementById("superlevels-dark-underlay")?.remove();
        }
        if (!style) {
          style = document.createElement("style");
          style.id = STYLE_ID;
          (document.head || document.documentElement).appendChild(style);
        }
        style.textContent = buildCSS(inverting);
      } else {
        document.getElementById(SVG_ID)?.remove();
        document.getElementById("superlevels-dark-underlay")?.remove();
        if (style) style.remove();
      }
      syncClassifier();
    }

    function parseRgbColor(value) {
      if (typeof value !== "string" || !value.startsWith("rgb")) return null;
      const parts = value.slice(value.indexOf("(") + 1, -1).split(/[,\s/]+/).filter(Boolean);
      if (parts.length < 3) return null;
      const rgb = parts.slice(0, 3).map(Number);
      if (rgb.some((n) => !Number.isFinite(n))) return null;
      const alpha = parts.length > 3 ? Number(parts[3]) : 1;
      return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, Number.isFinite(alpha) ? alpha : 1];
    }

    // Measure the actually-painted background on a coarse grid: at each
    // sample point the topmost element with an opaque background is the
    // surface the user sees. Pages vote dark when dark surfaces dominate;
    // a large dark minority (a light site with a big dark region, say)
    // counts as mixed so its inverted blacks get a tighter brightness cap.
    let canvasLuminance = null;

    function luminanceOf(el) {
      const bg = parseRgbColor(getComputedStyle(el).backgroundColor);
      if (!bg || bg[3] < 0.9) return null;
      return 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2];
    }

    function surfaceLuminanceAt(x, y) {
      for (const el of document.elementsFromPoint(x, y)) {
        // Our own fallback underlay paints white; it is not the site's choice.
        if (el.id === "superlevels-dark-underlay") continue;
        const lum = luminanceOf(el);
        if (lum === null) continue;
        return lum;
      }
      // A short body's background propagates to the canvas, so points past
      // the body box still paint the body (or html) color.
      return canvasLuminance;
    }

    function classifyPage() {
      if (!document.body) return "light";
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (!w || !h) return "light";
      canvasLuminance = luminanceOf(document.documentElement);
      if (canvasLuminance === null) canvasLuminance = luminanceOf(document.body);
      const step = Math.max(24, Math.round(Math.min(w, h) / 24));
      let light = 0;
      let dark = 0;
      for (let y = step / 2; y < h; y += step) {
        for (let x = step / 2; x < w; x += step) {
          const lum = surfaceLuminanceAt(x, y);
          if (lum === null) continue;
          if (lum < 0.4) dark++;
          else light++;
        }
      }
      const total = light + dark;
      if (!total) return "light";
      const darkShare = dark / total;
      if (darkShare >= 0.5) return "dark";
      return darkShare >= 0.2 ? "mixed" : "light";
    }

    function scheduleClassify() {
      if (classifyTimer) return;
      classifyTimer = setTimeout(() => {
        classifyTimer = 0;
        if (!darkEnabled || strategy !== "auto") return;
        const prev = pageKind;
        pageKind = classifyPage();
        if (pageKind !== prev) renderVisualFilter();
      }, 1200);
    }

    function syncClassifier() {
      const wanted = darkEnabled && strategy === "auto" && !!document.body;
      if (wanted && !classifyObserver) {
        classifyObserver = new MutationObserver(scheduleClassify);
        classifyObserver.observe(document.documentElement, { childList: true, subtree: true });
        scheduleClassify();
      } else if (!wanted && classifyObserver) {
        classifyObserver.disconnect();
        classifyObserver = null;
        clearTimeout(classifyTimer);
        classifyTimer = 0;
      }
    }

    function applyDarkMode(enabled, nextStrategy) {
      darkEnabled = enabled;
      if (nextStrategy === "auto" || nextStrategy === "force") strategy = nextStrategy;
      if (enabled && strategy === "auto") pageKind = classifyPage();
      renderVisualFilter();
    }

    function applyPageDim(brightness) {
      dimBrightness = Math.max(20, Math.min(100, Number(brightness) || 100));
      renderVisualFilter();
    }

    function syncFromStorage() {
      chrome.storage.local.get(
        [darkStorageKey, dimStorageKey, globalKey, modeStorageKey, globalModeKey],
        (data) => {
          const siteState = data[darkStorageKey];
          const globalState = data[globalKey];
          darkEnabled = siteState !== undefined ? siteState : (globalState || false);
          dimBrightness = Math.max(20, Math.min(100, Number(data[dimStorageKey]) || 100));
          const siteMode = data[modeStorageKey];
          const globalMode = data[globalModeKey];
          strategy = siteMode !== undefined ? siteMode
            : globalMode !== undefined ? globalMode
            : "auto";
          if (darkEnabled && strategy === "auto") pageKind = classifyPage();
          renderVisualFilter();
        }
      );
    }

    syncFromStorage();

    // Once the body exists, the classification can see real backgrounds;
    // before that it runs on the "light" default, like the old behavior.
    whenBodyReady(() => {
      if (darkEnabled && strategy === "auto") {
        pageKind = classifyPage();
        renderVisualFilter();
      }
    });

    // Keep following preference changes after load, so every open tab picks
    // up toggles — not just the active one the popup messages directly.
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      // `key in changes`, not truthiness: a change's new value can be false
      // (turning dark mode off) and must still trigger a re-sync.
      const watched = [darkStorageKey, dimStorageKey, globalKey, modeStorageKey, globalModeKey];
      if (!watched.some((key) => key in changes)) return;
      syncFromStorage();
    });

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg.type === "darkmode_toggle") {
        applyDarkMode(msg.enabled, msg.mode);
        sendResponse({ ok: true });
      }
      if (msg.type === "darkmode_query") {
        sendResponse({
          active: darkEnabled,
          host,
          strategy,
          pageKind,
          inverting: darkEnabled && (strategy === "force" || pageKind !== "dark"),
        });
      }
      if (msg.type === "page_dim_set") {
        applyPageDim(msg.brightness);
        sendResponse({ ok: true, brightness: dimBrightness });
      }
    });
  })();

  (() => {
    const STYLE_ID = "sl-livecss";

    function applyCSS(css) {
      let el = document.getElementById(STYLE_ID);
      if (!el) {
        el = document.createElement("style");
        el.id = STYLE_ID;
        (document.head || document.documentElement).appendChild(el);
      }
      el.textContent = css || "";
    }

    const host = location.hostname;
    if (host) {
      chrome.storage.local.get(["livecss_" + host], (data) => {
        const css = data["livecss_" + host];
        if (css) applyCSS(css);
      });
    }

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === "livecss_update") {
        applyCSS(msg.css);
      }
    });
  })();

  (() => {
    const STYLE_ID = "sl-jsonformat";

    function isJsonPage() {
      const ct = document.contentType || "";
      if (ct.includes("json")) return true;

      const body = document.body;
      if (!body) return false;

      const children = body.children;
      if (children.length !== 1) return false;
      if (children[0].tagName !== "PRE") return false;

      const text = children[0].textContent.trim();
      if (!text || (text[0] !== "{" && text[0] !== "[")) return false;
      try {
        JSON.parse(text);
        return true;
      } catch {
        return false;
      }
    }

    function syntaxHighlight(json) {
      json = json.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return json.replace(
        /("(\\u[\da-fA-F]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
        (match) => {
          let cls = "sl-jf-number";
          if (/^"/.test(match)) {
            cls = /:$/.test(match) ? "sl-jf-key" : "sl-jf-string";
          } else if (/true|false/.test(match)) {
            cls = "sl-jf-bool";
          } else if (/null/.test(match)) {
            cls = "sl-jf-null";
          }
          return `<span class="${cls}">${match}</span>`;
        }
      );
    }

    function buildCollapsible(obj, indent) {
      indent = indent || 0;
      const pad = "  ".repeat(indent);
      const padInner = "  ".repeat(indent + 1);

      if (obj === null) return '<span class="sl-jf-null">null</span>';
      if (typeof obj !== "object") {
        return syntaxHighlight(JSON.stringify(obj));
      }

      const isArray = Array.isArray(obj);
      const open = isArray ? "[" : "{";
      const close = isArray ? "]" : "}";
      const entries = isArray ? obj : Object.keys(obj);

      if (entries.length === 0) {
        return isArray ? "[]" : "{}";
      }

      let html = `<span class="sl-jf-toggle" data-collapsed="false">${open}</span>`;
      html += '<span class="sl-jf-collapsible">';
      html += "\n";

      entries.forEach((entry, i) => {
        const key = isArray ? null : entry;
        const val = isArray ? entry : obj[entry];
        const comma = i < entries.length - 1 ? "," : "";

        html += padInner;
        if (key !== null) {
          html += `<span class="sl-jf-key">"${escHtml(key)}"</span>: `;
        }
        html += buildCollapsible(val, indent + 1);
        html += comma + "\n";
      });

      html += "</span>";
      html += '<span class="sl-jf-ellipsis" style="display:none">...</span>';
      html += pad + close;

      return html;
    }

    function escHtml(s) {
      return String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function applyJsonFormat() {
      if (!document.body) return;

      let raw = "";
      if (document.body.children.length === 1 && document.body.children[0].tagName === "PRE") {
        raw = document.body.children[0].textContent;
      } else if (document.body.querySelector("pre")) {
        raw = document.body.querySelector("pre").textContent;
      } else {
        raw = document.body.textContent;
      }

      let parsed;
      try {
        parsed = JSON.parse(raw.trim());
      } catch {
        return;
      }

      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = `
        body {
          margin: 0; padding: 0;
          background: #1a1a2e !important;
          color: #e0e0e0 !important;
          font-family: 'SF Mono', 'Consolas', 'Monaco', 'Menlo', monospace !important;
          font-size: 13px !important;
          line-height: 1.5 !important;
        }
        .sl-jf-wrap {
          padding: 16px 20px;
          white-space: pre;
          overflow-x: auto;
          tab-size: 2;
        }
        .sl-jf-key { color: #e94560; }
        .sl-jf-string { color: #a8d8a8; }
        .sl-jf-number { color: #6ab0f3; }
        .sl-jf-bool { color: #f3d86a; }
        .sl-jf-null { color: #888; font-style: italic; }
        .sl-jf-toggle {
          cursor: pointer;
          user-select: none;
          position: relative;
        }
        .sl-jf-toggle:hover { text-decoration: underline; }
        .sl-jf-toggle::before {
          content: "v";
          display: inline-block;
          width: 1em;
          margin-left: -1em;
          font-size: 10px;
          color: #666;
          transition: transform 0.15s;
        }
        .sl-jf-toggle[data-collapsed="true"]::before {
          transform: rotate(-90deg);
        }
        .sl-jf-ellipsis {
          color: #666;
          cursor: pointer;
        }
        .sl-jf-toolbar {
          position: fixed; top: 8px; right: 12px;
          display: flex; gap: 6px; z-index: 99999;
        }
        .sl-jf-toolbar button {
          padding: 5px 10px;
          background: #16213e;
          color: #aaa;
          border: 1px solid #2a2a4a;
          border-radius: 5px;
          font-size: 11px;
          font-family: -apple-system, sans-serif;
          cursor: pointer;
          transition: background 0.15s, color 0.15s;
        }
        .sl-jf-toolbar button:hover {
          background: #1b2a4a;
          color: #fff;
        }
      `;

      (document.head || document.documentElement).appendChild(style);
      document.body.innerHTML = "";

      const toolbar = document.createElement("div");
      toolbar.className = "sl-jf-toolbar";

      const copyBtn = document.createElement("button");
      copyBtn.textContent = "Copy";
      copyBtn.addEventListener("click", async () => {
        const copied = await copyText(JSON.stringify(parsed, null, 2));
        copyBtn.textContent = copied ? "Copied!" : "Copy failed";
        setTimeout(() => { copyBtn.textContent = "Copy"; }, 1500);
      });

      const rawBtn = document.createElement("button");
      rawBtn.textContent = "Raw";
      rawBtn.addEventListener("click", () => {
        const el = document.getElementById(STYLE_ID);
        if (el) el.remove();
        document.body.innerHTML = "";
        const pre = document.createElement("pre");
        pre.textContent = raw.trim();
        document.body.appendChild(pre);
      });

      const collapseBtn = document.createElement("button");
      collapseBtn.textContent = "Collapse All";
      collapseBtn.addEventListener("click", () => {
        const all = document.querySelectorAll(".sl-jf-toggle");
        const shouldCollapse = collapseBtn.textContent === "Collapse All";
        all.forEach((t) => {
          t.dataset.collapsed = shouldCollapse ? "true" : "false";
          const block = t.nextElementSibling;
          const ellipsis = block.nextElementSibling;
          if (block) block.style.display = shouldCollapse ? "none" : "";
          if (ellipsis) ellipsis.style.display = shouldCollapse ? "inline" : "none";
        });
        collapseBtn.textContent = shouldCollapse ? "Expand All" : "Collapse All";
      });

      toolbar.appendChild(copyBtn);
      toolbar.appendChild(collapseBtn);
      toolbar.appendChild(rawBtn);
      document.body.appendChild(toolbar);

      const wrap = document.createElement("div");
      wrap.className = "sl-jf-wrap";
      wrap.innerHTML = buildCollapsible(parsed, 0);
      document.body.appendChild(wrap);

      wrap.addEventListener("click", (e) => {
        const toggle = e.target.closest(".sl-jf-toggle");
        if (!toggle) return;
        const collapsed = toggle.dataset.collapsed === "true";
        toggle.dataset.collapsed = collapsed ? "false" : "true";
        const block = toggle.nextElementSibling;
        const ellipsis = block.nextElementSibling;
        if (block) block.style.display = collapsed ? "" : "none";
        if (ellipsis) ellipsis.style.display = collapsed ? "none" : "inline";
      });
    }

    function removeFormat() {
      const el = document.getElementById(STYLE_ID);
      if (el) el.remove();
    }

    async function copyText(text) {
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {}
      }

      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();

      try {
        return document.execCommand("copy");
      } catch {
        return false;
      } finally {
        textarea.remove();
      }
    }

    whenBodyReady(() => {
      chrome.storage.local.get(["jsonformat_enabled"], (data) => {
        if (data.jsonformat_enabled !== false && isJsonPage()) {
          applyJsonFormat();
        }
      });
    });

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === "jsonformat_toggle") {
        whenBodyReady(() => {
          if (msg.enabled && isJsonPage()) applyJsonFormat();
          else removeFormat();
        });
      }
    });
  })();

  if (isYouTube) {
    (() => {
      const STYLE_ID = "sl-unhook";

      const UNHOOK_CSS = `
        ytd-browse[page-subtype="home"] #contents.ytd-rich-grid-renderer,
        ytd-browse[page-subtype="home"] ytd-rich-grid-renderer,
        ytd-browse[page-subtype="home"] #primary > ytd-rich-grid-renderer,
        ytd-browse[page-subtype="home"] ytd-rich-section-list-renderer,
        ytd-browse[page-subtype="home"] #header,
        ytd-browse[page-subtype="home"] .ytd-browse-chips-wrapper {
          display: none !important;
        }
        ytd-browse[page-subtype="home"] #primary {
          display: flex !important;
          justify-content: center;
          align-items: center;
          min-height: 60vh;
        }
        ytd-browse[page-subtype="home"] #primary::before {
          content: 'Focus Mode - Use the search bar';
          font-size: 20px;
          color: #444;
          font-family: 'YouTube Sans', 'Roboto', sans-serif;
          font-weight: 500;
        }
        #secondary.ytd-watch-flexy,
        ytd-watch-next-secondary-results-renderer,
        #related {
          display: none !important;
        }
        ytd-watch-flexy[flexy][is-two-columns_] #primary.ytd-watch-flexy {
          max-width: 100% !important;
        }
        .ytp-ce-element,
        .ytp-endscreen-content,
        .ytp-suggestion-set,
        .ytp-cards-teaser,
        .ytp-ce-covering-overlay,
        .ytp-ce-element-show {
          display: none !important;
        }
        ytd-browse[page-subtype="trending"] #contents {
          display: none !important;
        }
        #chips-wrapper.ytd-feed-filter-chip-bar-renderer,
        ytd-feed-filter-chip-bar-renderer {
          display: none !important;
        }
        ytd-rich-shelf-renderer[is-shorts],
        ytd-reel-shelf-renderer {
          display: none !important;
        }
        ytd-rich-shelf-renderer {
          display: none !important;
        }
      `;

      function inject() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = UNHOOK_CSS;
        (document.head || document.documentElement).appendChild(style);
      }

      function remove() {
        const el = document.getElementById(STYLE_ID);
        if (el) el.remove();
      }

      chrome.storage.local.get(["unhook_enabled"], (data) => {
        if (data.unhook_enabled !== false) inject();
      });

      chrome.runtime.onMessage.addListener((msg) => {
        if (msg.type === "unhook_toggle") {
          if (msg.enabled) inject();
          else remove();
        }
      });
    })();

    (() => {
      // Ambient light: the frame's border strips are mirrored outward so the
      // picture continues past the player. A lightly blurred "near" layer keeps
      // that continuation crisp at the edges and fades into a heavily blurred
      // "far" layer further out. Bars are detected on a small sample canvas
      // and clipped off the video so the light shows through where they were.
      const STYLE_ID = "sl-ambient-style";
      const ROOT_ID = "sl-ambient";
      const ACTIVE_CLASS = "sl-ambient";
      const TOP_CLASS = "sl-ambient-top";
      const DEFAULTS = {
        enabled: true,
        intensity: 80,
        blur: 30,
        spread: 45,
        edge: 15,
        detail: 60,
        saturation: 120,
        brightness: 100,
        fps: 30,
        videoSize: 100,
        removeBars: true,
      };

      const AMBIENT_CSS = `
        html.${ACTIVE_CLASS} body,
        html.${ACTIVE_CLASS} ytd-app,
        html.${ACTIVE_CLASS} ytd-app #content,
        html.${ACTIVE_CLASS} ytd-page-manager,
        html.${ACTIVE_CLASS} ytd-watch-flexy,
        html.${ACTIVE_CLASS} ytd-watch-flexy #columns,
        html.${ACTIVE_CLASS} #full-bleed-container,
        html.${ACTIVE_CLASS} #player-full-bleed-container,
        html.${ACTIVE_CLASS} #player-container-outer,
        html.${ACTIVE_CLASS} #player-container-inner,
        html.${ACTIVE_CLASS} #player-container,
        html.${ACTIVE_CLASS} #ytd-player,
        html.${ACTIVE_CLASS} #ytd-player #container,
        html.${ACTIVE_CLASS} #movie_player,
        html.${ACTIVE_CLASS} .html5-video-player,
        html.${ACTIVE_CLASS} .html5-video-container {
          background: transparent !important;
        }
        html.${ACTIVE_CLASS} #cinematics,
        html.${ACTIVE_CLASS} #cinematics-container {
          display: none !important;
        }
        html.${ACTIVE_CLASS}.${TOP_CLASS} ytd-masthead #background {
          opacity: 0 !important;
        }
        #${ROOT_ID} {
          position: absolute; left: 0; top: 0; width: 100%; height: 0;
          overflow: hidden; z-index: -1; pointer-events: none;
        }
        #${ROOT_ID}.sl-ambient-fixed {
          position: fixed; height: 100%;
        }
        #${ROOT_ID} .sl-ambient-glow {
          position: absolute; opacity: 0; transition: opacity 1s ease;
        }
        #${ROOT_ID} canvas {
          position: absolute; inset: 0; width: 100%; height: 100%; display: block;
        }
      `;

      let settings = { ...DEFAULTS };
      let root = null;
      let glow = null;
      let near = null;
      let nearCtx = null;
      let far = null;
      let farCtx = null;
      let frameCtx = null;
      let sampleCtx = null;
      let geometry = null;
      let video = null;
      let resizeObserver = null;
      let healthTimer = 0;
      let frameHandle = 0;
      let frameIsVideoCallback = false;
      let lastDraw = 0;
      let lastDetect = 0;
      let bars = { top: 0, bottom: 0, left: 0, right: 0 };
      let pendingBars = null;
      let samplingBlocked = false;
      let source = { x: 0, y: 0, w: 0, h: 0 };

      function clamp(value, min, max, fallback) {
        const n = Number(value);
        return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
      }

      function normalize(raw) {
        const s = raw && typeof raw === "object" ? raw : {};
        return {
          enabled: s.enabled !== undefined ? !!s.enabled : DEFAULTS.enabled,
          intensity: clamp(s.intensity, 0, 100, DEFAULTS.intensity),
          blur: clamp(s.blur, 0, 100, DEFAULTS.blur),
          spread: clamp(s.spread, 0, 100, DEFAULTS.spread),
          edge: clamp(s.edge, 2, 50, DEFAULTS.edge),
          detail: clamp(s.detail, 0, 100, DEFAULTS.detail),
          saturation: clamp(s.saturation, 0, 200, DEFAULTS.saturation),
          brightness: clamp(s.brightness, 20, 200, DEFAULTS.brightness),
          fps: clamp(s.fps, 5, 60, DEFAULTS.fps),
          videoSize: clamp(s.videoSize, 50, 100, DEFAULTS.videoSize),
          removeBars: s.removeBars !== undefined ? !!s.removeBars : DEFAULTS.removeBars,
        };
      }

      function isWatchPage() {
        return location.pathname === "/watch";
      }

      function findVideo() {
        return document.querySelector("#movie_player video.html5-main-video") ||
          document.querySelector("#movie_player video");
      }

      function shouldRun() {
        return settings.enabled && isWatchPage() && !!document.body;
      }

      function ensureStyle() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = AMBIENT_CSS;
        (document.head || document.documentElement).appendChild(style);
      }

      function mount() {
        ensureStyle();
        if (!root) {
          root = document.createElement("div");
          root.id = ROOT_ID;
          glow = document.createElement("div");
          glow.className = "sl-ambient-glow";
          far = document.createElement("canvas");
          near = document.createElement("canvas");
          farCtx = far.getContext("2d", { alpha: false });
          nearCtx = near.getContext("2d", { alpha: false });
          const frame = document.createElement("canvas");
          frameCtx = frame.getContext("2d", { alpha: false });
          glow.append(far, near);
          root.appendChild(glow);
        }
        placeRoot();
        document.documentElement.classList.add(ACTIVE_CLASS);
        updateTopClass();
        if (!healthTimer) healthTimer = setInterval(checkHealth, 1000);
      }

      function unmount() {
        cancelFrame();
        clearInterval(healthTimer);
        healthTimer = 0;
        detachVideo();
        if (root) root.remove();
        root = null;
        glow = near = far = null;
        nearCtx = farCtx = frameCtx = null;
        geometry = null;
        document.documentElement.classList.remove(ACTIVE_CLASS, TOP_CLASS);
        const style = document.getElementById(STYLE_ID);
        if (style) style.remove();
      }

      // The fullscreen element sits in the top layer, so the glow has to live
      // inside it to stay visible.
      function placeRoot() {
        if (!root) return;
        const parent = document.fullscreenElement || document.body;
        root.classList.toggle("sl-ambient-fixed", !!document.fullscreenElement);
        if (root.parentNode !== parent) parent.insertBefore(root, parent.firstChild);
      }

      function attachVideo(next) {
        if (video === next) return;
        detachVideo();
        video = next;
        if (!video) return;
        for (const type of ["play", "seeked", "loadeddata", "pause", "resize"]) {
          video.addEventListener(type, onVideoEvent);
        }
        resizeObserver = new ResizeObserver(() => layout());
        resizeObserver.observe(video);
        resetBars();
        layout();
        drawFrame(performance.now());
        scheduleFrame();
        requestAnimationFrame(() => {
          if (glow) glow.style.opacity = String(settings.intensity / 100);
        });
      }

      function detachVideo() {
        if (!video) return;
        cancelFrame();
        for (const type of ["play", "seeked", "loadeddata", "pause", "resize"]) {
          video.removeEventListener(type, onVideoEvent);
        }
        if (resizeObserver) resizeObserver.disconnect();
        resizeObserver = null;
        video.style.removeProperty("clip-path");
        const container = video.closest(".html5-video-container");
        if (container) container.style.removeProperty("transform");
        video = null;
        samplingBlocked = false;
        if (glow) glow.style.opacity = "0";
      }

      function onVideoEvent(e) {
        if (e.type === "resize" || e.type === "loadeddata") layout();
        drawFrame(performance.now(), true);
        if (e.type === "play") scheduleFrame();
      }

      function resetBars() {
        bars = { top: 0, bottom: 0, left: 0, right: 0 };
        pendingBars = null;
        lastDetect = 0;
      }

      function scheduleFrame() {
        if (frameHandle || !video || video.paused) return;
        if (typeof video.requestVideoFrameCallback === "function") {
          frameIsVideoCallback = true;
          frameHandle = video.requestVideoFrameCallback(onFrame);
        } else {
          frameIsVideoCallback = false;
          frameHandle = requestAnimationFrame(onFrame);
        }
      }

      function cancelFrame() {
        if (!frameHandle) return;
        if (frameIsVideoCallback && video) video.cancelVideoFrameCallback(frameHandle);
        else if (!frameIsVideoCallback) cancelAnimationFrame(frameHandle);
        frameHandle = 0;
      }

      function onFrame(now) {
        frameHandle = 0;
        drawFrame(now);
        scheduleFrame();
      }

      function drawFrame(now, force = false) {
        if (!video || !frameCtx || !geometry || video.readyState < 2 || !video.videoWidth) return;
        if (!force && now - lastDraw < 1000 / settings.fps - 2) return;
        lastDraw = now;

        if (settings.removeBars && !samplingBlocked && now - lastDetect > 800) {
          lastDetect = now;
          if (detectBars()) {
            layout();
            return;
          }
        }

        if (!source.w || !source.h) return;
        const { fw, fh, s } = geometry;
        const frame = frameCtx.canvas;
        frameCtx.drawImage(video, source.x, source.y, source.w, source.h, 0, 0, fw, fh);

        nearCtx.drawImage(frame, s, s);
        if (s > 0) {
          const ex = Math.max(1, Math.round(fw * settings.edge / 100));
          const ey = Math.max(1, Math.round(fh * settings.edge / 100));
          // Each border strip is flipped so its outermost row touches the
          // picture, then stretched across the spread: the image continues.
          mirror(0, 0, fw, ey, s, 0, fw, s, false, true);
          mirror(0, fh - ey, fw, ey, s, s + fh, fw, s, false, true);
          mirror(0, 0, ex, fh, 0, s, s, fh, true, false);
          mirror(fw - ex, 0, ex, fh, s + fw, s, s, fh, true, false);
          mirror(0, 0, ex, ey, 0, 0, s, s, true, true);
          mirror(fw - ex, 0, ex, ey, s + fw, 0, s, s, true, true);
          mirror(0, fh - ey, ex, ey, 0, s + fh, s, s, true, true);
          mirror(fw - ex, fh - ey, ex, ey, s + fw, s + fh, s, s, true, true);
        }
        farCtx.drawImage(near, 0, 0);
      }

      function mirror(sx, sy, sw, sh, dx, dy, dw, dh, flipX, flipY) {
        nearCtx.save();
        nearCtx.translate(dx + (flipX ? dw : 0), dy + (flipY ? dh : 0));
        nearCtx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
        nearCtx.drawImage(frameCtx.canvas, sx, sy, sw, sh, 0, 0, dw, dh);
        nearCtx.restore();
      }

      // Returns true when the detected bars changed.
      function detectBars() {
        const size = 128;
        if (!sampleCtx) {
          const sample = document.createElement("canvas");
          sample.width = size;
          sample.height = size;
          sampleCtx = sample.getContext("2d", { willReadFrequently: true });
        }

        let data;
        try {
          sampleCtx.drawImage(video, 0, 0, size, size);
          data = sampleCtx.getImageData(0, 0, size, size).data;
        } catch {
          samplingBlocked = true;
          return false;
        }

        const isDark = (offset) =>
          data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114 < 24;
        const rowDark = (y) => {
          let bright = 0;
          for (let x = 0; x < size; x++) if (!isDark((y * size + x) * 4)) bright++;
          return bright <= size * 0.03;
        };
        const colDark = (x) => {
          let bright = 0;
          for (let y = 0; y < size; y++) if (!isDark((y * size + x) * 4)) bright++;
          return bright <= size * 0.03;
        };

        const max = Math.floor(size * 0.3);
        let top = 0;
        while (top < max && rowDark(top)) top++;
        let bottom = 0;
        while (bottom < max && rowDark(size - 1 - bottom)) bottom++;
        let left = 0;
        while (left < max && colDark(left)) left++;
        let right = 0;
        while (right < max && colDark(size - 1 - right)) right++;

        // A fully dark frame (fade to black) says nothing about the bars.
        if (top >= max && bottom >= max) return false;

        // Round up by one sample so no bar line peeks through.
        const toFraction = (n) => (n ? Math.min(0.3, (n + 1) / size) : 0);
        const next = {
          top: toFraction(top),
          bottom: toFraction(bottom),
          left: toFraction(left),
          right: toFraction(right),
        };

        // Shrink right away (picture appeared where we thought a bar was);
        // grow only when two samples in a row agree, so dark scenes don't crop.
        const merged = {};
        let changed = false;
        for (const side of ["top", "bottom", "left", "right"]) {
          if (next[side] < bars[side]) {
            merged[side] = next[side];
          } else if (pendingBars && Math.abs(pendingBars[side] - next[side]) < 0.01) {
            merged[side] = next[side];
          } else {
            merged[side] = bars[side];
          }
          if (merged[side] !== bars[side]) changed = true;
        }
        pendingBars = next;
        bars = merged;
        return changed;
      }

      function layout() {
        if (!video || !glow || !root) return;
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const cw = video.clientWidth;
        const ch = video.clientHeight;

        const container = video.closest(".html5-video-container");
        if (container) {
          if (settings.videoSize < 100) {
            container.style.setProperty("transform", `scale(${settings.videoSize / 100})`);
            container.style.setProperty("transform-origin", "center center");
          } else {
            container.style.removeProperty("transform");
          }
        }

        const rect = video.getBoundingClientRect();
        if (!vw || !vh || !cw || !ch || rect.width < 2) {
          glow.style.display = "none";
          return;
        }
        glow.style.display = "";

        const b = settings.removeBars ? bars : { top: 0, bottom: 0, left: 0, right: 0 };

        // Picture area inside the element (object-fit: contain), local px.
        const fit = Math.min(cw / vw, ch / vh);
        const w = vw * fit;
        const h = vh * fit;
        const x = (cw - w) / 2 + b.left * w;
        const y = (ch - h) / 2 + b.top * h;
        const pw = w * (1 - b.left - b.right);
        const ph = h * (1 - b.top - b.bottom);

        if (b.top || b.bottom || b.left || b.right) {
          video.style.setProperty(
            "clip-path",
            `inset(${y}px ${cw - x - pw}px ${ch - y - ph}px ${x}px)`
          );
        } else {
          video.style.removeProperty("clip-path");
        }

        source = {
          x: b.left * vw,
          y: b.top * vh,
          w: vw * (1 - b.left - b.right),
          h: vh * (1 - b.top - b.bottom),
        };
        // Convert to page (or viewport, in fullscreen) coordinates.
        const k = rect.width / cw;
        const fixed = !!document.fullscreenElement;
        const offsetX = fixed ? 0 : window.scrollX;
        const offsetY = fixed ? 0 : window.scrollY;
        const left = rect.left + x * k + offsetX;
        const top = rect.top + y * k + offsetY;
        const width = pw * k;
        const height = ph * k;

        // Canvas geometry: the picture at a fixed small width plus the spread
        // on every side, all in canvas pixels.
        const fw = 160;
        const fh = Math.max(20, Math.min(320, Math.round(fw * source.h / source.w)));
        const s = Math.round(fh * settings.spread / 100);
        const key = `${fw}x${fh}+${s}`;
        if (!geometry || geometry.key !== key) {
          geometry = { key, fw, fh, s };
          frameCtx.canvas.width = fw;
          frameCtx.canvas.height = fh;
          near.width = far.width = fw + 2 * s;
          near.height = far.height = fh + 2 * s;
        }

        const kx = width / fw;
        const ky = height / fh;
        const sx = s * kx;
        const sy = s * ky;
        const boxW = width + 2 * sx;
        const boxH = height + 2 * sy;

        Object.assign(glow.style, {
          left: `${left - sx}px`,
          top: `${top - sy}px`,
          width: `${boxW}px`,
          height: `${boxH}px`,
          opacity: String(settings.intensity / 100),
        });

        const pct = (value, total) => `${(100 * value / total).toFixed(2)}%`;
        const colorFilter = `saturate(${settings.saturation}%) brightness(${settings.brightness}%)`;

        // Near layer: barely blurred, so the mirrored picture reads as a
        // continuation, fading out over `detail` of the spread.
        const reachX = sx * settings.detail / 100;
        const reachY = sy * settings.detail / 100;
        const nearMask = [
          `linear-gradient(to right, transparent ${pct(sx - reachX, boxW)}, #000 ${pct(sx - reachX * 0.2, boxW)}, #000 ${pct(sx + width + reachX * 0.2, boxW)}, transparent ${pct(sx + width + reachX, boxW)})`,
          `linear-gradient(to bottom, transparent ${pct(sy - reachY, boxH)}, #000 ${pct(sy - reachY * 0.2, boxH)}, #000 ${pct(sy + height + reachY * 0.2, boxH)}, transparent ${pct(sy + height + reachY, boxH)})`,
        ].join(", ");
        Object.assign(near.style, {
          display: settings.detail > 0 && s > 0 ? "" : "none",
          filter: `blur(${(kx * 0.8).toFixed(1)}px) ${colorFilter}`,
          maskImage: nearMask,
          webkitMaskImage: nearMask,
          maskComposite: "intersect",
          webkitMaskComposite: "source-in",
        });

        // Far layer: heavy blur that carries the light to the outer edge.
        const farMask = [
          `linear-gradient(to right, transparent 0%, #000 ${pct(sx * 0.7, boxW)}, #000 ${pct(boxW - sx * 0.7, boxW)}, transparent 100%)`,
          `linear-gradient(to bottom, transparent 0%, #000 ${pct(sy * 0.7, boxH)}, #000 ${pct(boxH - sy * 0.7, boxH)}, transparent 100%)`,
        ].join(", ");
        Object.assign(far.style, {
          filter: `blur(${(height * settings.blur / 100 * 0.3).toFixed(1)}px) ${colorFilter}`,
          maskImage: farMask,
          webkitMaskImage: farMask,
          maskComposite: "intersect",
          webkitMaskComposite: "source-in",
        });

        if (!fixed) root.style.height = `${top + height + sy}px`;
        else root.style.removeProperty("height");

        drawFrame(performance.now(), true);
      }

      function updateTopClass() {
        document.documentElement.classList.toggle(TOP_CLASS, !!root && window.scrollY < 40);
      }

      function checkHealth() {
        if (!shouldRun()) {
          unmount();
          return;
        }
        placeRoot();
        const next = findVideo();
        if (next !== video) attachVideo(next);
        else layout();
      }

      function sync() {
        if (!shouldRun()) {
          unmount();
          return;
        }
        mount();
        const next = findVideo();
        if (next !== video) attachVideo(next);
        else layout();
      }

      window.addEventListener("resize", () => layout(), { passive: true });
      window.addEventListener("scroll", updateTopClass, { passive: true });
      document.addEventListener("fullscreenchange", () => {
        placeRoot();
        requestAnimationFrame(() => layout());
      });
      document.addEventListener("yt-navigate-finish", () => {
        resetBars();
        sync();
      });

      chrome.storage.local.get(["ambient_settings"], (data) => {
        settings = normalize(data.ambient_settings);
        whenBodyReady(sync);
      });

      chrome.storage.onChanged.addListener((changes) => {
        if (!changes.ambient_settings) return;
        const prev = settings;
        settings = normalize(changes.ambient_settings.newValue);
        if (prev.removeBars !== settings.removeBars) resetBars();
        sync();
      });
    })();
  }

  if (isX) {
    (() => {
      const DIM_BASE_ID = "x-dim-base-ext";
      const DIM_CLASS = "x-dim-active";

      const THEMES = {
        dim: { hue: 210, sat: 34 },
        slate: { hue: 210, sat: 8 },
        jade: { hue: 150, sat: 34 },
        plum: { hue: 270, sat: 34 },
        dusk: { hue: 330, sat: 34 },
        ember: { hue: 25, sat: 34 },
      };

      let _theme = "dim";
      let _customHue = 210;

      function getLocalPreference(key) {
        try {
          return localStorage.getItem(key);
        } catch {
          return null;
        }
      }

      function paletteFromHue(h, s) {
        const bSat = Math.round(s * 0.47);
        return {
          bg: `hsl(${h}, ${s}%, 13%)`,
          bgHover: `hsl(${h}, ${Math.round(s * 0.74)}%, 16%)`,
          bgElevated: `hsl(${h}, ${Math.round(s * 0.71)}%, 20%)`,
          backdrop: `hsla(${h}, ${s}%, 13%, 0.85)`,
          text: `hsl(${h}, ${Math.round(s * 0.32)}%, 60%)`,
          border: `hsl(${h}, ${bSat}%, 26%)`,
          bgRaw: `${h} ${s}% 13%`,
          borderRaw: `${h} ${bSat}% 26%`,
          mutedRaw: `${h} ${bSat}% 55%`,
          grayRaw60: `${h} ${bSat}% 60%`,
          grayRaw50: `${h} ${bSat}% 50%`,
        };
      }

      function getActiveHueSat() {
        if (_theme === "custom") return { hue: _customHue, sat: 34 };
        return THEMES[_theme] || THEMES.dim;
      }

      function buildThemeCSS() {
        const { hue: h, sat: s } = getActiveHueSat();
        const p = paletteFromHue(h, s);
        return `
          html.${DIM_CLASS} {
            --xdm-bg: ${p.bg};
            --xdm-bg-hover: ${p.bgHover};
            --xdm-bg-elevated: ${p.bgElevated};
            --xdm-backdrop: ${p.backdrop};
            --xdm-text: ${p.text};
            --xdm-border: ${p.border};
          }
          html.${DIM_CLASS} body.LightsOut {
            --color: var(--xdm-text);
            --border: ${p.borderRaw};
            --input: ${p.borderRaw};
            --border-color: var(--xdm-border);
          }
          html.${DIM_CLASS}[data-theme="dark"],
          html.${DIM_CLASS} [data-theme="dark"] {
            --background: ${p.bgRaw};
            --border: ${p.borderRaw};
            --input: ${p.borderRaw};
            --muted-foreground: ${p.mutedRaw};
            --color-background: ${p.bgRaw};
            --color-gray-0: ${p.bgRaw};
            --color-gray-50: ${p.borderRaw};
            --color-gray-100: ${p.borderRaw};
            --color-gray-700: ${p.grayRaw60};
            --color-gray-800: ${p.grayRaw50};
          }`;
      }

      const STATIC_CSS = `
        html.${DIM_CLASS},
        html.${DIM_CLASS} body {
          background-color: var(--xdm-bg) !important;
        }
        html.${DIM_CLASS} [style*="background-color: rgb(0, 0, 0)"],
        html.${DIM_CLASS} [style*="background-color: rgba(0, 0, 0, 1)"] {
          background-color: var(--xdm-bg) !important;
        }
        html.${DIM_CLASS} [style*="background-color: rgb(24, 24, 27)"] {
          background-color: var(--xdm-bg-hover) !important;
        }
        html.${DIM_CLASS} [role="link"] > div > div:first-child div:has(> svg:only-child) {
          background-color: var(--xdm-bg-elevated) !important;
        }
        html.${DIM_CLASS} .r-kemksi,
        html.${DIM_CLASS} .r-1niwhzg,
        html.${DIM_CLASS} .r-yfoy6g,
        html.${DIM_CLASS} .r-14lw9ot {
          background-color: var(--xdm-bg) !important;
        }
        html.${DIM_CLASS} form[role="search"] input {
          background-color: transparent !important;
        }
        html.${DIM_CLASS} .r-1niwhzg.r-sdzlij {
          background-color: transparent !important;
        }
        html.${DIM_CLASS} .r-5zmot {
          background-color: var(--xdm-backdrop) !important;
        }
        html.${DIM_CLASS} .r-1shrkeu {
          background-color: var(--xdm-border) !important;
        }
        html.${DIM_CLASS} .r-1hdo0pc {
          background-color: var(--xdm-bg-hover) !important;
        }
        html.${DIM_CLASS} .r-g2wdr4 {
          background-color: var(--xdm-bg-hover) !important;
        }
        html.${DIM_CLASS} .r-g2wdr4 [role="link"]:hover {
          background-color: var(--xdm-bg-elevated) !important;
        }
        html.${DIM_CLASS} .r-1kqtdi0,
        html.${DIM_CLASS} .r-1roi411 {
          border-color: var(--xdm-border) !important;
        }
        html.${DIM_CLASS} .r-2sztyj {
          border-top-color: var(--xdm-border) !important;
        }
        html.${DIM_CLASS} .r-1igl3o0,
        html.${DIM_CLASS} .r-rull8r {
          border-bottom-color: var(--xdm-border) !important;
        }
        html.${DIM_CLASS} .r-gu4em3,
        html.${DIM_CLASS} .r-1bnu78o {
          background-color: var(--xdm-border) !important;
        }
        html.${DIM_CLASS} .r-1bwzh9t {
          color: var(--xdm-text) !important;
        }
        html.${DIM_CLASS} .draftjs-styles_0 .public-DraftEditorPlaceholder-root,
        html.${DIM_CLASS} .public-DraftEditorPlaceholder-inner {
          color: var(--xdm-text) !important;
        }
        html.${DIM_CLASS} [style*="color: rgb(113, 118, 123)"],
        html.${DIM_CLASS} [style*="-webkit-line-clamp: 3; color: rgb(113, 118, 123)"],
        html.${DIM_CLASS} [style*="-webkit-line-clamp: 2; color: rgb(113, 118, 123)"] {
          color: var(--xdm-text) !important;
        }
        html.${DIM_CLASS} ::placeholder {
          color: var(--xdm-text) !important;
        }
        html.${DIM_CLASS} .bg-gray-0 {
          background-color: var(--xdm-bg) !important;
        }
        html.${DIM_CLASS} .border-gray-50,
        html.${DIM_CLASS} .border-gray-100 {
          border-color: var(--xdm-border) !important;
        }
        html.${DIM_CLASS} [style*="border-color: rgb(47, 51, 54)"].r-1che71a {
          background-color: var(--xdm-bg-hover) !important;
        }
        html.${DIM_CLASS} .xdm-dimmed {
          background-color: var(--xdm-bg) !important;
        }
        html.${DIM_CLASS} .xdm-dimmed-elevated {
          background-color: var(--xdm-bg-hover) !important;
        }
        html.${DIM_CLASS} .jf-element:has(> span:only-child > svg:only-child) {
          background-color: var(--xdm-bg-elevated) !important;
        }
        html.${DIM_CLASS} .xdm-dimmed-elevated .jf-element:empty {
          background-color: var(--xdm-border) !important;
          border-color: var(--xdm-border) !important;
        }
      `;

      function buildFullCSS() {
        return buildThemeCSS() + STATIC_CSS;
      }

      function ensureBaseCSS() {
        const css = buildFullCSS();
        let style = document.getElementById(DIM_BASE_ID);
        if (!style) {
          style = document.createElement("style");
          style.id = DIM_BASE_ID;
          (document.head || document.documentElement).appendChild(style);
        }
        if (style.textContent !== css) style.textContent = css;
      }

      ensureBaseCSS();

      if (
        getLocalPreference("__xdm_enabled") !== "0" &&
        (!window.matchMedia || window.matchMedia("(prefers-color-scheme: dark)").matches)
      ) {
        document.documentElement.classList.add(DIM_CLASS);
      }

      let _originalThemeColor = null;
      let _themeColorObserver = null;

      function syncThemeColor() {
        let meta = document.querySelector('meta[name="theme-color"]');
        if (!meta) {
          if (!document.head) return;
          meta = document.createElement("meta");
          meta.name = "theme-color";
          document.head.appendChild(meta);
        }
        if (_originalThemeColor === null) _originalThemeColor = meta.getAttribute("content");
        const { hue, sat } = getActiveHueSat();
        const desired = `hsl(${hue}, ${sat}%, 13%)`;
        if (meta.getAttribute("content") !== desired) meta.setAttribute("content", desired);
      }

      function startThemeColorObserver() {
        if (_themeColorObserver || !document.head) return;
        _themeColorObserver = new MutationObserver(() => {
          if (_enabled && document.documentElement.classList.contains(DIM_CLASS)) syncThemeColor();
        });
        _themeColorObserver.observe(document.head, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["content"],
        });
      }

      function stopThemeColorObserver() {
        if (_themeColorObserver) {
          _themeColorObserver.disconnect();
          _themeColorObserver = null;
        }
      }

      function restoreThemeColor() {
        if (_originalThemeColor === null) return;
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute("content", _originalThemeColor);
        _originalThemeColor = null;
      }

      function applyDim() {
        ensureBaseCSS();
        document.documentElement.classList.add(DIM_CLASS);
        syncThemeColor();
        startThemeColorObserver();
        if (document.body) queueScan([document.body]);
      }

      function removeDim() {
        document.documentElement.classList.remove(DIM_CLASS);
        stopThemeColorObserver();
        restoreThemeColor();
        if (_scanFrame) {
          cancelAnimationFrame(_scanFrame);
          _scanFrame = 0;
          _pending.clear();
        }
        for (const el of document.querySelectorAll(".xdm-dimmed, .xdm-dimmed-elevated")) {
          el.classList.remove("xdm-dimmed", "xdm-dimmed-elevated");
        }
      }

      let _bodyObserver;
      let _suspendedForLight = false;
      let _seenLightsOut = false;

      function syncDimWithTheme() {
        if (!_enabled || !document.body) return;
        const hasLightsOut = document.body.classList.contains("LightsOut");
        const dimActive = document.documentElement.classList.contains(DIM_CLASS);
        if (hasLightsOut) {
          _suspendedForLight = false;
          applyDim();
          if (!dimActive) {
            for (const ms of [500, 1500, 3000, 5000]) setTimeout(fullRescan, ms);
          }
        } else if (dimActive && _seenLightsOut) {
          _suspendedForLight = true;
          removeDim();
        }
      }

      function startBodyObserver() {
        if (_bodyObserver || !document.body) return;
        if (document.body.classList.contains("LightsOut")) _seenLightsOut = true;
        _bodyObserver = new MutationObserver(() => {
          if (document.body.classList.contains("LightsOut")) _seenLightsOut = true;
          syncDimWithTheme();
        });
        _bodyObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
      }

      function stopBodyObserver() {
        if (_bodyObserver) {
          _bodyObserver.disconnect();
          _bodyObserver = null;
        }
      }

      let _scanFrame = 0;
      const _pending = new Set();

      function queueScan(nodes) {
        for (const n of nodes) {
          if (n && n.nodeType === 1) _pending.add(n);
        }
        if (_pending.size && !_scanFrame) _scanFrame = requestAnimationFrame(flushScan);
      }

      function flushScan() {
        _scanFrame = 0;
        if (!document.documentElement.classList.contains(DIM_CLASS)) {
          _pending.clear();
          return;
        }
        const batch = [..._pending];
        _pending.clear();
        for (const node of batch) dimSubtree(node);
      }

      function dimSubtree(root) {
        dimElement(root);
        for (const el of root.querySelectorAll("div,main,aside,header,nav,section,article,footer,button")) {
          dimElement(el);
        }
      }

      function dimElement(el) {
        if (
          !el ||
          el.nodeType !== 1 ||
          el.classList.contains("xdm-dimmed") ||
          el.classList.contains("xdm-dimmed-elevated")
        ) {
          return;
        }
        const bg = el.classList.contains("jf-element")
          ? (() => {
              try {
                return getComputedStyle(el).backgroundColor;
              } catch {
                return "";
              }
            })()
          : el.style.backgroundColor;
        if (bg === "rgb(0, 0, 0)" || bg === "rgba(0, 0, 0, 1)") {
          el.classList.add("xdm-dimmed");
        } else if (bg === "rgb(24, 24, 27)") {
          el.classList.add("xdm-dimmed-elevated");
        }
      }

      let _enabled = false;
      let _observer;

      function startObserver() {
        if (_observer) return;
        _observer = new MutationObserver((mutations) => {
          try {
            if (_enabled && !_suspendedForLight && !document.documentElement.classList.contains(DIM_CLASS)) {
              applyDim();
            }
            if (_enabled && document.documentElement.classList.contains(DIM_CLASS)) {
              for (const m of mutations) {
                if (m.addedNodes.length) queueScan(m.addedNodes);
              }
            }
            if (_enabled && document.body && !_bodyObserver) startBodyObserver();
          } catch {
            _observer.disconnect();
          }
        });
        _observer.observe(document.documentElement, { childList: true, subtree: true });
      }

      function fullRescan() {
        if (_enabled && document.body) queueScan([document.body]);
      }

      chrome.storage.local.get(["xdim_enabled", "xdim_theme", "xdim_customHue"], (data) => {
        _theme = data.xdim_theme ?? "dim";
        _customHue = data.xdim_customHue ?? 210;

        if (data.xdim_enabled === undefined) {
          _enabled = false;
        } else {
          _enabled = !!data.xdim_enabled;
        }
        try {
          localStorage.setItem("__xdm_enabled", _enabled ? "1" : "0");
        } catch {}

        ensureBaseCSS();

        if (_enabled) {
          const systemDark = !window.matchMedia || window.matchMedia("(prefers-color-scheme: dark)").matches;
          if (systemDark) {
            applyDim();
            for (const ms of [500, 1500, 3000, 5000]) setTimeout(fullRescan, ms);
          }
        } else {
          removeDim();
        }

        startObserver();
        if (_enabled && document.body) startBodyObserver();
      });

      chrome.storage.onChanged.addListener((changes) => {
        if (changes.xdim_enabled) {
          _enabled = !!changes.xdim_enabled.newValue;
          try {
            localStorage.setItem("__xdm_enabled", _enabled ? "1" : "0");
          } catch {}
          if (_enabled) {
            _suspendedForLight = false;
            startBodyObserver();
            applyDim();
          } else {
            stopBodyObserver();
            removeDim();
          }
        }
        if (changes.xdim_theme || changes.xdim_customHue) {
          if (changes.xdim_theme) _theme = changes.xdim_theme.newValue ?? "dim";
          if (changes.xdim_customHue) _customHue = changes.xdim_customHue.newValue ?? 210;
          ensureBaseCSS();
          syncThemeColor();
        }
      });

      chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg.type === "xdim_toggle") {
          _enabled = msg.enabled;
          if (_enabled) {
            applyDim();
            startBodyObserver();
          } else {
            removeDim();
            stopBodyObserver();
          }
          sendResponse({ ok: true });
        }
        if (msg.type === "xdim_query") {
          sendResponse({ active: document.documentElement.classList.contains(DIM_CLASS) });
        }
      });
    })();

    (() => {
      const STYLE_ID = "sl-xunhook";

      const XUNHOOK_CSS = `
        div[data-testid="sidebarColumn"] > div > div > div > div > div > div:not(:first-of-type) {
          display: none !important;
        }
        header[role="banner"] nav a[href="/explore"] {
          display: none !important;
        }
        div[aria-labelledby="modal-header"] a[href="/explore"] {
          display: none !important;
        }
      `;

      function inject() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = XUNHOOK_CSS;
        (document.head || document.documentElement).appendChild(style);
      }

      function remove() {
        const el = document.getElementById(STYLE_ID);
        if (el) el.remove();
      }

      chrome.storage.local.get(["xunhook_enabled"], (data) => {
        if (data.xunhook_enabled !== false) inject();
      });

      chrome.runtime.onMessage.addListener((msg) => {
        if (msg.type === "xunhook_toggle") {
          if (msg.enabled) inject();
          else remove();
        }
      });
    })();
  }
})();
