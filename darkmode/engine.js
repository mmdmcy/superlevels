(() => {
  const ns = (globalThis.__SuperLevelsDark = globalThis.__SuperLevelsDark || {});
  const color = ns.color;
  const detect = ns.detect;
  const media = ns.media;
  const cssEngine = ns.cssEngine;

  if (!color || !detect || !media || !cssEngine) return;
  if (globalThis.__SuperLevelsDarkEngineLoaded) return;
  globalThis.__SuperLevelsDarkEngineLoaded = true;

  const CURTAIN_ID = "superlevels-darkmode-curtain";
  const PAGEDIM_STYLE_ID = "superlevels-pagedim";
  const FORCE_STYLE_ID = "superlevels-darkmode-force";
  const FORCE_SVG_ID = "superlevels-darkmode-svg";
  const FORCE_UNDERLAY_ID = "superlevels-dark-underlay";
  const PAGE_FILTER_ID = "superlevels-dark-page";
  const MEDIA_FILTER_ID = "superlevels-dark-media";
  const SVG_NS = "http://www.w3.org/2000/svg";

  const DARK_LO = { r: 0.055, g: 0.058, b: 0.066 };
  const HI_LIGHT = 0.85;

  const host = location.hostname;
  const darkStorageKey = "darkmode_" + host;
  const dimStorageKey = "page_dim_" + host;
  const globalKey = "darkmode_global";
  const modeStorageKey = "darkmode_mode_" + host;
  const globalModeKey = "darkmode_mode_global";

  const isTopFrame = (() => {
    try {
      return window === window.top;
    } catch {
      return false;
    }
  })();

  let darkEnabled = true; // ON by default
  let dimBrightness = 100;
  let strategy = "auto"; // "auto" (SOTA dynamic) | "force" (SVG filter fallback)
  let pageKind = "light"; // "light" | "mixed" | "dark"
  let modeApplied = "off"; // "off" | "dynamic" | "native-dark" | "dark-untouched" | "dark-islands" | "builtin" | "force"
  let lastReason = "";
  let prevVerdict = null;

  let storageSynced = false;
  let curtainTimer = 0;
  let evaluateTimer = 0;
  let mutationTimer = 0;
  let scrollTimer = 0;
  let scrollListenerBound = false;
  let mutationBurstCount = 0;
  let mutationBurstReset = 0;
  let hasCascadeLayers = false;
  let lastCssomSignature = "";
  let interactionCheckAt = 0;
  let interactionListenerBound = false;
  let isApplying = false;

  const MAX_DIRTY_ROOTS = 80;
  const pendingDirtyRoots = new Set();
  const dirtyShadowRoots = new Set();
  let pendingDirtyOverflow = false;
  let pendingDirtyAttrChange = false;
  let pendingShadowPrune = false;

  const NON_RETRYABLE_CORS_ERRORS = new Set(["blocked-url", "blocked-redirect", "too-large", "non-css"]);

  let headObserver = null;
  let rootAttrObserver = null;
  let bodyObserver = null;
  const shadowObservers = new Map(); // ShadowRoot -> MutationObserver
  const processedShadowRoots = new Set();

  let lastExternalHtmlClass = "";
  let lastExternalBodyClass = "";

  function stripOwnClasses(className) {
    return String(className || "")
      .split(/\s+/)
      .filter((c) => c && c !== "sl-dark-active" && !c.startsWith("superlevels-"))
      .join(" ");
  }

  function drainObservers() {
    try { headObserver?.takeRecords(); } catch {}
    try { rootAttrObserver?.takeRecords(); } catch {}
    try { bodyObserver?.takeRecords(); } catch {}
    for (const obs of shadowObservers.values()) {
      try { obs.takeRecords(); } catch {}
    }
    if (document.documentElement) {
      lastExternalHtmlClass = stripOwnClasses(document.documentElement.className);
    }
    if (document.body) {
      lastExternalBodyClass = stripOwnClasses(document.body.className);
    }
  }

  function pruneDetachedShadowRoots() {
    for (const sr of Array.from(processedShadowRoots)) {
      if (!sr.host || !sr.host.isConnected) {
        clearShadowRoot(sr);
      }
    }
    for (const [sr] of Array.from(shadowObservers.entries())) {
      if (!sr.host || !sr.host.isConnected) {
        clearShadowRoot(sr);
      }
    }
    for (const sr of Array.from(dirtyShadowRoots)) {
      if (!sr || !sr.host || !sr.host.isConnected) {
        dirtyShadowRoots.delete(sr);
      }
    }
  }

  const MAX_CORS_CSS_ENTRIES = 48;
  const MAX_CORS_FAILED_ENTRIES = 128;
  const MAX_CORS_EVICTED_ENTRIES = 256;
  const MAX_CORS_RETRIES = 2;
  const corsCssMap = new Map();
  const corsPending = new Set();
  const corsFailures = new Map(); // href -> failure count
  const corsEvicted = new Set(); // hrefs skipped/evicted after hitting budget

  // ═══════════════════════════════════
  //  Privacy-safe FOUC curtain (document_start)
  // ═══════════════════════════════════
  function installCurtain() {
    if (document.readyState !== "loading") return;
    if (document.getElementById(CURTAIN_ID)) return;
    const style = document.createElement("style");
    style.id = CURTAIN_ID;
    style.setAttribute("data-sl-internal", "1");
    style.textContent =
      "html:not([data-sl-ready]) { background-color: #141519 !important; color-scheme: dark !important; }";
    (document.head || document.documentElement).appendChild(style);
    curtainTimer = setTimeout(liftCurtain, 280);
  }

  function liftCurtain() {
    if (curtainTimer) {
      clearTimeout(curtainTimer);
      curtainTimer = 0;
    }
    if (document.documentElement) {
      document.documentElement.setAttribute("data-sl-ready", "1");
    }
    document.getElementById(CURTAIN_ID)?.remove();
  }

  // Install curtain synchronously at document_start since dark mode defaults ON.
  installCurtain();

  // ═══════════════════════════════════
  //  Page Dim (Brightness 20–100%)
  // ═══════════════════════════════════
  function renderPageDim() {
    const active = isTopFrame && dimBrightness < 100 && !(darkEnabled && strategy === "force");
    document.documentElement.classList.toggle("superlevels-pagedim", active);
    let style = document.getElementById(PAGEDIM_STYLE_ID);
    if (active) {
      if (!style) {
        style = document.createElement("style");
        style.id = PAGEDIM_STYLE_ID;
        style.setAttribute("data-sl-internal", "1");
        (document.head || document.documentElement).appendChild(style);
      }
      const b = (isTopFrame ? dimBrightness / 100 : 1).toFixed(3);
      style.textContent = `html.superlevels-pagedim { filter: brightness(${b}) !important; }`;
    } else if (style) {
      style.remove();
    }
  }

  // ═══════════════════════════════════
  //  Force Invert Fallback (opt-in strategy === "force")
  // ═══════════════════════════════════
  function clearForceFilter() {
    document.documentElement.classList.remove("superlevels-force-dark");
    document.getElementById(FORCE_STYLE_ID)?.remove();
    document.getElementById(FORCE_SVG_ID)?.remove();
    document.getElementById(FORCE_UNDERLAY_ID)?.remove();
  }

  function applyForceFilter() {
    clearDynamicAll();
    document.documentElement.classList.add("superlevels-force-dark");

    let svg = document.getElementById(FORCE_SVG_ID);
    if (!svg) {
      svg = document.createElementNS(SVG_NS, "svg");
      svg.id = FORCE_SVG_ID;
      svg.setAttribute("data-sl-internal", "1");
      svg.setAttribute("width", "0");
      svg.setAttribute("height", "0");
      svg.setAttribute("aria-hidden", "true");
      svg.style.position = "absolute";
      const channels = ["r", "g", "b"];
      for (const id of [PAGE_FILTER_ID, MEDIA_FILTER_ID]) {
        const filter = document.createElementNS(SVG_NS, "filter");
        filter.id = id;
        filter.setAttribute("color-interpolation-filters", "sRGB");
        const transfer = document.createElementNS(SVG_NS, "feComponentTransfer");
        ["R", "G", "B"].forEach((ch, i) => {
          const func = document.createElementNS(SVG_NS, "feFunc" + ch);
          func.setAttribute("type", "table");
          const lo = DARK_LO[channels[i]];
          const hi = HI_LIGHT;
          func.setAttribute(
            "tableValues",
            id === PAGE_FILTER_ID
              ? `${hi.toFixed(4)} ${lo.toFixed(4)}`
              : `${(hi / (hi - lo)).toFixed(4)} ${((hi - 1) / (hi - lo)).toFixed(4)}`
          );
          transfer.appendChild(func);
        });
        filter.appendChild(transfer);
        svg.appendChild(filter);
      }
      (document.head || document.documentElement).appendChild(svg);
    }

    let underlay = document.getElementById(FORCE_UNDERLAY_ID);
    if (!underlay && (document.body || document.documentElement)) {
      underlay = document.createElement("div");
      underlay.id = FORCE_UNDERLAY_ID;
      underlay.setAttribute("data-sl-internal", "1");
      (document.body || document.documentElement).appendChild(underlay);
    }

    let style = document.getElementById(FORCE_STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = FORCE_STYLE_ID;
      style.setAttribute("data-sl-internal", "1");
      (document.head || document.documentElement).appendChild(style);
    }
    const b = (isTopFrame ? dimBrightness / 100 : 1).toFixed(3);
    // Notice: do NOT put `picture` in the counter-filter selector (prevents double-inversion
    // on <picture><img>), reset nested media inside [style*="background-image"], and reset :fullscreen.
    style.textContent = `
      html.superlevels-force-dark {
        filter: url(#${PAGE_FILTER_ID}) hue-rotate(180deg) brightness(${b}) !important;
      }
      html.superlevels-force-dark #${FORCE_UNDERLAY_ID} {
        position: fixed;
        inset: 0;
        z-index: -2147483647;
        background: #fff;
        pointer-events: none;
      }
      html.superlevels-force-dark img,
      html.superlevels-force-dark video,
      html.superlevels-force-dark canvas,
      html.superlevels-force-dark svg image,
      html.superlevels-force-dark [style*="background-image"] {
        filter: hue-rotate(180deg) url(#${MEDIA_FILTER_ID}) !important;
      }
      html.superlevels-force-dark [style*="background-image"] img,
      html.superlevels-force-dark [style*="background-image"] video,
      html.superlevels-force-dark [style*="background-image"] canvas,
      html.superlevels-force-dark :fullscreen,
      html.superlevels-force-dark :-webkit-full-screen {
        filter: none !important;
      }
    `;

    pageKind = "light";
    modeApplied = "force";
    lastReason = "force-invert";
    renderPageDim();
    liftCurtain();
  }

  // ═══════════════════════════════════
  //  Shadow DOM discovery & cleanup
  // ═══════════════════════════════════
  function discoverShadowRoots(root, out = [], depth = 0) {
    if (!root || depth > 6 || out.length >= 120) return out;
    if (root.nodeType === 1 && root.shadowRoot) {
      out.push(root.shadowRoot);
      discoverShadowRoots(root.shadowRoot, out, depth + 1);
      if (out.length >= 120) return out;
    }
    let walker;
    try {
      walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    } catch {
      return out;
    }
    let count = 0;
    let node = walker.nextNode();
    while (node && count < 4000) {
      count++;
      if (node.shadowRoot) {
        out.push(node.shadowRoot);
        discoverShadowRoots(node.shadowRoot, out, depth + 1);
      }
      node = walker.nextNode();
    }
    return out;
  }

  function clearShadowRoot(sr) {
    const obs = shadowObservers.get(sr);
    if (obs) {
      try { obs.disconnect(); } catch {}
      shadowObservers.delete(sr);
    }
    try {
      cssEngine.clearRoot(sr);
      media.clearMediaInRoot(sr);
    } catch {}
    processedShadowRoots.delete(sr);
  }

  function clearDynamicAll() {
    document.documentElement.classList.remove("sl-dark-active");
    cssEngine.clearRoot(document);
    media.clearMediaInRoot(document);
    for (const sr of Array.from(processedShadowRoots)) {
      clearShadowRoot(sr);
    }
  }

  // ═══════════════════════════════════
  //  Cross-Origin Stylesheet Fetch (via background.js)
  // ═══════════════════════════════════
  function collectCorsHrefs(doc) {
    const hrefs = [];
    for (const sheet of Array.from(doc.styleSheets || [])) {
      const owner = sheet.ownerNode;
      if (owner && owner.id && owner.id.startsWith("superlevels-")) continue;
      if (!sheet.href) continue;
      try {
        // Touching cssRules throws SecurityError on cross-origin sheets without CORS headers.
        void sheet.cssRules;
      } catch {
        hrefs.push(sheet.href);
      }
    }
    return hrefs;
  }

  function pruneInactiveCorsStylesheets() {
    if (corsCssMap.size < MAX_CORS_CSS_ENTRIES && corsCssMap.size + corsPending.size < MAX_CORS_CSS_ENTRIES) {
      return 0;
    }
    const active = new Set();
    const collectFromRoot = (root) => {
      const sheets = root && root.styleSheets;
      if (!sheets) return;
      for (const sheet of Array.from(sheets)) {
        const owner = sheet && sheet.ownerNode;
        if (owner && owner.id && owner.id.startsWith("superlevels-")) continue;
        if (sheet && sheet.href) active.add(sheet.href);
      }
    };
    collectFromRoot(document);
    for (const sr of processedShadowRoots) {
      if (sr && sr.host && sr.host.isConnected) collectFromRoot(sr);
    }
    if (typeof document.querySelectorAll === "function") {
      const links = document.querySelectorAll('link[rel~="stylesheet"][href]');
      for (const link of Array.from(links)) {
        if (link.id && link.id.startsWith("superlevels-")) continue;
        if (link.href) active.add(link.href);
      }
    }
    let pruned = 0;
    for (const cachedHref of Array.from(corsCssMap.keys())) {
      if (!active.has(cachedHref)) {
        corsCssMap.delete(cachedHref);
        pruned++;
      }
    }
    if (pruned > 0) {
      corsEvicted.clear();
    }
    return pruned;
  }

  function requestCorsStylesheets(hrefs) {
    if (!hrefs || !hrefs.length) return;
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;

    if (corsCssMap.size + corsPending.size >= MAX_CORS_CSS_ENTRIES) {
      pruneInactiveCorsStylesheets();
    }

    let launched = 0;
    for (const href of hrefs) {
      if (!href || corsCssMap.has(href) || corsPending.has(href) || corsEvicted.has(href)) continue;
      if (corsCssMap.size + corsPending.size >= MAX_CORS_CSS_ENTRIES) break;
      const failCount = corsFailures.get(href) || 0;
      if (failCount >= MAX_CORS_RETRIES) continue;
      if (launched >= 16) break;
      launched++;
      corsPending.add(href);
      try {
        chrome.runtime.sendMessage(
          { type: "darkmode_fetch_css", url: href, pageOrigin: location.origin },
          (resp) => {
            corsPending.delete(href);
            const lastErr = chrome.runtime?.lastError;
            if (lastErr || !resp || !resp.ok || typeof resp.css !== "string") {
              if (corsFailures.size >= MAX_CORS_FAILED_ENTRIES) corsFailures.clear();
              const isPermanent =
                !lastErr &&
                resp &&
                (NON_RETRYABLE_CORS_ERRORS.has(resp.error) || (resp.status >= 400 && resp.status < 500));
              const nextFails = isPermanent ? MAX_CORS_RETRIES : (corsFailures.get(href) || 0) + 1;
              corsFailures.set(href, nextFails);
              // Allow one retry ONLY on transient failures (e.g. MV3 service worker waking up / 5xx)
              if (nextFails < MAX_CORS_RETRIES) {
                setTimeout(() => {
                  if (darkEnabled && strategy === "auto" && !corsCssMap.has(href) && !corsEvicted.has(href)) {
                    requestCorsStylesheets([href]);
                  }
                }, 1200);
              }
              return;
            }
            corsFailures.delete(href);
            if (!corsCssMap.has(href) && corsCssMap.size >= MAX_CORS_CSS_ENTRIES) {
              pruneInactiveCorsStylesheets();
              if (corsCssMap.size >= MAX_CORS_CSS_ENTRIES) {
                if (corsEvicted.size < MAX_CORS_EVICTED_ENTRIES) corsEvicted.add(href);
                return;
              }
            }
            corsCssMap.set(href, resp.css);
            scheduleEvaluate(30);
          }
        );
      } catch {
        corsPending.delete(href);
        if (corsFailures.size >= MAX_CORS_FAILED_ENTRIES) corsFailures.clear();
        corsFailures.set(href, (corsFailures.get(href) || 0) + 1);
      }
    }
  }

  function computeCssomSignature(doc) {
    let sheetCount = 0;
    let totalRules = 0;
    let corsCount = 0;
    let tailLen = 0;
    try {
      const sheets = doc && doc.styleSheets;
      if (sheets) {
        for (let i = 0; i < sheets.length; i++) {
          const s = sheets[i];
          const owner = s && s.ownerNode;
          if (owner && typeof owner.id === "string" && (owner.id.startsWith("superlevels-") || owner.id.startsWith("sl-"))) {
            continue;
          }
          if (!s || s.disabled) continue;
          sheetCount++;
          try {
            const rules = s.cssRules;
            const len = rules ? rules.length : 0;
            totalRules += len;
            if (len > 0) tailLen = (tailLen * 31 + (rules[len - 1].cssText || "").length) | 0;
          } catch {
            corsCount++;
          }
        }
      }
    } catch {}
    let adoptedCount = 0;
    let adoptedRules = 0;
    try {
      const adopted = doc && doc.adoptedStyleSheets;
      if (adopted && adopted.length) {
        adoptedCount = adopted.length;
        for (let i = 0; i < adopted.length; i++) {
          try {
            adoptedRules += adopted[i]?.cssRules?.length || 0;
          } catch {}
        }
      }
    } catch {}
    return `${sheetCount}:${totalRules}:${corsCount}:${adoptedCount}:${adoptedRules}:${tailLen}`;
  }

  function syncDynamicIfCssomChanged() {
    if (modeApplied !== "dynamic") return false;
    const sig = computeCssomSignature(document);
    if (sig === lastCssomSignature) return false;
    lastCssomSignature = sig;
    const result = cssEngine.applyDynamicToRoot(document, color, { corsCssMap });
    hasCascadeLayers = Boolean(result.hasCascadeLayers);
    if (result.corsHrefs && result.corsHrefs.length) {
      requestCorsStylesheets(result.corsHrefs);
    }
    if (result.cssChanged && typeof cssEngine.clearFallbackOverrides === "function") {
      cssEngine.clearFallbackOverrides(document);
    }
    return Boolean(result.cssChanged);
  }

  function onInteractionCssomCheck() {
    if (isApplying || !darkEnabled || strategy !== "auto" || modeApplied !== "dynamic") return;
    const now = Date.now();
    if (now - interactionCheckAt < 500) return;
    interactionCheckAt = now;
    if (computeCssomSignature(document) !== lastCssomSignature) {
      scheduleMutationPass();
    }
  }

  // ═══════════════════════════════════
  //  Synchronous Self-Style Suppression for Clean Detection
  // ═══════════════════════════════════
  function createNoTransitionStyle() {
    const s = document.createElement("style");
    s.id = "superlevels-darkmode-notrans";
    s.setAttribute("data-sl-internal", "1");
    s.textContent = "*, *::before, *::after { transition: none !important; }";
    (document.head || document.documentElement)?.appendChild(s);
    return s;
  }

  function withOwnStylesDisabled(fn) {
    const ids = [
      CURTAIN_ID,
      cssEngine.BASE_DEFAULTS_STYLE_ID,
      cssEngine.BASE_STYLE_ID,
      cssEngine.DYNAMIC_STYLE_ID,
      cssEngine.NATIVE_STYLE_ID,
      FORCE_STYLE_ID,
    ].filter(Boolean);
    const saved = [];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el && el.sheet) {
        saved.push([el.sheet, el.sheet.disabled]);
        el.sheet.disabled = true;
      }
    }
    const hadActive = document.documentElement.classList.contains("sl-dark-active");
    if (hadActive) document.documentElement.classList.remove("sl-dark-active");
    const restoreInline =
      typeof cssEngine.suspendInlineOverrides === "function"
        ? cssEngine.suspendInlineOverrides(document)
        : null;
    // Cancel active CSS color/background transitions synchronously so getComputedStyle()
    // reads the true underlying page color instead of a mid-transition dark value from our own sheet!
    const noTrans = createNoTransitionStyle();
    try {
      return fn();
    } finally {
      if (restoreInline) restoreInline();
      if (hadActive) document.documentElement.classList.add("sl-dark-active");
      for (const [sheet, wasDisabled] of saved) {
        try {
          sheet.disabled = wasDisabled;
        } catch {}
      }
      // Flush restored styles BEFORE removing noTrans so elements with CSS transitions
      // snap back cleanly instead of flashing white->dark over 300ms!
      try { void document.documentElement.offsetHeight; } catch {}
      noTrans?.remove();
    }
  }

  // ═══════════════════════════════════
  //  Native @media (prefers-color-scheme: dark) Activation
  // ═══════════════════════════════════
  function tryActivateNativeDark(extraCssTexts) {
    const osDark =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (osDark) return false; // Browser already activates native prefers-color-scheme: dark

    const extracted = detect.extractNativeDarkRules(document, extraCssTexts);
    if (!extracted.hasNativeDark || !extracted.cssText.trim()) return false;

    // Test synchronously inside a single frame: inject ONLY the native dark CSS + color-scheme: dark
    // while our dynamic styles are disabled, and verify it actually makes the page dark!
    let nativeEl = document.getElementById(cssEngine.NATIVE_STYLE_ID);
    if (!nativeEl) {
      nativeEl = document.createElement("style");
      nativeEl.id = cssEngine.NATIVE_STYLE_ID;
      nativeEl.setAttribute("data-sl-internal", "1");
      (document.head || document.documentElement).appendChild(nativeEl);
    }
    nativeEl.textContent =
      `:root, html { color-scheme: dark !important; }\n` + extracted.cssText;

    let verifiedDark = false;
    const idsToSuppress = [
      CURTAIN_ID,
      cssEngine.BASE_DEFAULTS_STYLE_ID,
      cssEngine.BASE_STYLE_ID,
      cssEngine.DYNAMIC_STYLE_ID,
      FORCE_STYLE_ID,
    ].filter(Boolean);
    const saved = [];
    for (const id of idsToSuppress) {
      const el = document.getElementById(id);
      if (el && el.sheet) {
        saved.push([el.sheet, el.sheet.disabled]);
        el.sheet.disabled = true;
      }
    }
    const hadActive = document.documentElement.classList.contains("sl-dark-active");
    if (hadActive) document.documentElement.classList.remove("sl-dark-active");
    const restoreInline =
      typeof cssEngine.suspendInlineOverrides === "function"
        ? cssEngine.suspendInlineOverrides(document)
        : null;
    const noTrans = createNoTransitionStyle();
    if (nativeEl.sheet) nativeEl.sheet.disabled = false;

    try {
      const probe = detect.detectPageTheme(document, { colorApi: color, prevVerdict: null });
      const s = probe.signals || {};
      const textReadable =
        (s.textWeight || 0) === 0 ||
        ((s.darkTextShare ?? 0) < 0.25 && (s.lightTextShare ?? 0) >= 0.5);
      const viewportDarkEnough = (s.viewportLightShare ?? 0) < 0.3;
      const contentDarkEnough = s.contentLightShare == null || s.contentLightShare < 0.3;
      verifiedDark =
        probe.verdict === "dark" && textReadable && viewportDarkEnough && contentDarkEnough;
    } finally {
      if (restoreInline) restoreInline();
      if (hadActive) document.documentElement.classList.add("sl-dark-active");
      for (const [sheet, wasDisabled] of saved) {
        try {
          sheet.disabled = wasDisabled;
        } catch {}
      }
      try { void document.documentElement.offsetHeight; } catch {}
      noTrans?.remove();
    }

    if (!verifiedDark) {
      nativeEl.remove();
      return false;
    }
    return true;
  }

  // ═══════════════════════════════════
  //  Shadow DOM Pipeline (Per-Shadow-Root Dark/Light Check)
  // ═══════════════════════════════════
  function processShadowRoot(sr) {
    if (!sr || !sr.host || !sr.host.isConnected) return;
    // Suppress our styles inside this shadow root during its own theme check
    const srBase = sr.getElementById?.(cssEngine.BASE_STYLE_ID);
    const srDyn = sr.getElementById?.(cssEngine.DYNAMIC_STYLE_ID);
    const prevBase = srBase?.sheet ? srBase.sheet.disabled : null;
    const prevDyn = srDyn?.sheet ? srDyn.sheet.disabled : null;
    if (srBase?.sheet) srBase.sheet.disabled = true;
    if (srDyn?.sheet) srDyn.sheet.disabled = true;

    let srTheme = "light";
    try {
      srTheme = detect.detectShadowRootTheme(sr, color);
    } finally {
      if (srBase?.sheet && prevBase !== null) srBase.sheet.disabled = prevBase;
      if (srDyn?.sheet && prevDyn !== null) srDyn.sheet.disabled = prevDyn;
    }

    if (srTheme === "dark") {
      clearShadowRoot(sr);
    } else {
      const srRes = cssEngine.applyDynamicToRoot(sr, color, { isShadowRoot: true, corsCssMap });
      if (srRes.corsHrefs && srRes.corsHrefs.length) {
        requestCorsStylesheets(srRes.corsHrefs);
      }
      cssEngine.applyComputedFallback(sr, color, {
        maxNodes: 300,
        hasCascadeLayers: Boolean(srRes.hasCascadeLayers),
      });
      media.processMediaInRoot(sr, { colorApi: color });
      processedShadowRoots.add(sr);
      observeShadowRoot(sr);
    }
  }

  function processAllShadowRoots() {
    pruneDetachedShadowRoots();
    dirtyShadowRoots.clear();
    const roots = discoverShadowRoots(document);
    for (const sr of roots) {
      processShadowRoot(sr);
    }
  }

  function observeShadowRoot(sr) {
    if (shadowObservers.has(sr)) return;
    try {
      const obs = new MutationObserver(() => {
        if (isApplying || !darkEnabled || strategy !== "auto") return;
        dirtyShadowRoots.add(sr);
        scheduleMutationPass();
      });
      obs.observe(sr, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
      shadowObservers.set(sr, obs);
    } catch {}
  }

  // ═══════════════════════════════════
  //  Main Evaluation & Application Loop
  // ═══════════════════════════════════
  function ensureMinimalAttributeStyle() {
    let style = document.getElementById(cssEngine.BASE_STYLE_ID);
    const container = document.documentElement || document.head;
    if (!style) {
      style = document.createElement("style");
      style.id = cssEngine.BASE_STYLE_ID;
      style.setAttribute("data-sl-internal", "1");
      if (container) container.appendChild(style);
    } else if (container && (style.parentNode !== container || style.nextElementSibling != null)) {
      container.appendChild(style);
    }
    style.textContent = `
      [data-sl-bg][data-sl-bg][data-sl-bg] { background-color: var(--sl-bg) !important; }
      [data-sl-fg][data-sl-fg][data-sl-fg] { color: var(--sl-fg) !important; }
      [data-sl-fg-fill][data-sl-fg-fill][data-sl-fg-fill] { -webkit-text-fill-color: var(--sl-fg) !important; }
      [data-sl-bd][data-sl-bd][data-sl-bd] { border-color: var(--sl-bd) !important; }
      [data-sl-bd-t][data-sl-bd-t][data-sl-bd-t] { border-top-color: var(--sl-bd-t) !important; }
      [data-sl-bd-r][data-sl-bd-r][data-sl-bd-r] { border-right-color: var(--sl-bd-r) !important; }
      [data-sl-bd-b][data-sl-bd-b][data-sl-bd-b] { border-bottom-color: var(--sl-bd-b) !important; }
      [data-sl-bd-l][data-sl-bd-l][data-sl-bd-l] { border-left-color: var(--sl-bd-l) !important; }
      [data-sl-bgi][data-sl-bgi][data-sl-bgi] { background-image: var(--sl-bgi) !important; }
      [data-sl-shadow][data-sl-shadow][data-sl-shadow] { box-shadow: var(--sl-shadow) !important; }
      [data-sl-unblend][data-sl-unblend][data-sl-unblend] { mix-blend-mode: normal !important; }
      [data-sl-unblend-bg][data-sl-unblend-bg][data-sl-unblend-bg] { background-blend-mode: normal !important; }
      [data-sl-media="invert-mono"] { filter: invert(1) hue-rotate(180deg) brightness(0.92) !important; }
      [data-sl-media="invert-diagram"] { filter: invert(0.92) hue-rotate(180deg) contrast(0.95) !important; }
      [data-sl-media="dim-bright"] { filter: brightness(0.88) contrast(0.97) !important; }
      [data-sl-media="dim-surface"] { filter: brightness(0.18) !important; }
      [data-sl-media="qr-preserve"] { filter: brightness(0.90) !important; }
      [data-sl-media="halo"] { filter: brightness(1.25) drop-shadow(0 0 1px rgba(255,255,255,0.9)) drop-shadow(0 0 2.5px rgba(255,255,255,0.55)) !important; }
      [data-sl-svg-bg] { fill: #141519 !important; }
      [data-sl-svg-fg] { fill: #e3e6ec !important; }
      [data-sl-svg-stroke] { stroke: #e3e6ec !important; }
    `;
  }

  function evaluateAndApply() {
    if (isApplying) return;
    isApplying = true;
    try {
      renderPageDim();

      if (!darkEnabled) {
        clearForceFilter();
        clearDynamicAll();
        modeApplied = "off";
        lastReason = "disabled";
        liftCurtain();
        document.documentElement?.removeAttribute("data-sl-ready");
        if (typeof color.cleanupProbe === "function") color.cleanupProbe();
        syncObservers();
        return;
      }

      if (strategy === "force") {
        applyForceFilter();
        syncObservers();
        return;
      }

      clearForceFilter();

      if (!document.body) {
        // Wait for body before classifying; curtain keeps canvas calm until then.
        return;
      }

      // Trigger async fetch of any CORS-blocked stylesheets (deduped)
      const corsHrefs = collectCorsHrefs(document);
      if (corsHrefs.length) requestCorsStylesheets(corsHrefs);

      // Step 1: Measure true underlying page theme (with SuperLevels styles suppressed synchronously)
      const detection = withOwnStylesDisabled(() =>
        detect.detectPageTheme(document, { colorApi: color, prevVerdict })
      );

      pageKind = detection.verdict;
      lastReason = detection.reason || "";
      prevVerdict = detection.verdict;

      // Built-in SuperLevels dark UI (X Theme / JSON Formatter)
      if (detection.reason === "superlevels-builtin-dark") {
        clearDynamicAll();
        modeApplied = "builtin";
        liftCurtain();
        syncObservers();
        return;
      }

      // Case A: Page is already dark
      if (detection.verdict === "dark") {
        // Clear full-page dynamic styles so already-dark sites stay pixel-pure!
        document.documentElement.classList.remove("sl-dark-active");
        cssEngine.clearRoot(document);
        media.clearMediaInRoot(document);

        // Check for glaring bright light islands (e.g. white embedded widget on dark dashboard)
        const islands = detection.lightIslands || [];
        if (islands.length > 0) {
          ensureMinimalAttributeStyle();
          cssEngine.applyComputedFallback(document, color, { roots: islands, maxNodes: 300 });
          for (const island of islands) {
            media.processMediaInRoot(island, { colorApi: color });
          }
          modeApplied = "dark-islands";
        } else {
          modeApplied = "dark-untouched";
        }

        // Still inspect open Shadow DOMs independently (a dark page may host a light widget)
        processAllShadowRoots();
        liftCurtain();
        syncObservers();
        return;
      }

      // Case B: Page is currently light/mixed — check if it has a native @media (prefers-color-scheme: dark) theme!
      const extraCssTexts = Array.from(corsCssMap.values());
      if (tryActivateNativeDark(extraCssTexts)) {
        // Save the verified native style text, clear any stale dynamic data-sl-* attributes/styles,
        // then re-attach only the clean native dark style.
        const nativeCss = document.getElementById(cssEngine.NATIVE_STYLE_ID)?.textContent || "";
        document.documentElement.classList.remove("sl-dark-active");
        cssEngine.clearRoot(document);
        media.clearMediaInRoot(document);
        if (nativeCss) {
          const nativeEl = document.createElement("style");
          nativeEl.id = cssEngine.NATIVE_STYLE_ID;
          nativeEl.setAttribute("data-sl-internal", "1");
          nativeEl.textContent = nativeCss;
          (document.head || document.documentElement).appendChild(nativeEl);
        }

        // Tame any remaining light islands & light Shadow DOMs on top of native dark
        const postIslands = detect.findLightIslands(document, color);
        if (postIslands.length > 0) {
          ensureMinimalAttributeStyle();
          cssEngine.applyComputedFallback(document, color, { roots: postIslands, maxNodes: 250 });
        }
        processAllShadowRoots();
        modeApplied = "native-dark";
        lastReason = "native-prefers-color-scheme-dark";
        liftCurtain();
        syncObservers();
        return;
      }

      // Case C: Light or mixed page -> run full SOTA OKLCH+APCA Dynamic Engine!
      document.getElementById(cssEngine.NATIVE_STYLE_ID)?.remove();
      document.documentElement.classList.add("sl-dark-active");

      const result = cssEngine.applyDynamicToRoot(document, color, { corsCssMap });
      hasCascadeLayers = Boolean(result.hasCascadeLayers);
      lastCssomSignature = computeCssomSignature(document);
      if (result.corsHrefs && result.corsHrefs.length) {
        requestCorsStylesheets(result.corsHrefs);
      }
      // When the dynamic stylesheet changed (e.g. newly arrived CORS sheets), clear stale
      // pre-CORS fallback attributes so clean rewritten CSS rules take over natively, then
      // immediately sweep both the main budget and current viewport (covers scrolled SPAs).
      if (result.cssChanged && typeof cssEngine.clearFallbackOverrides === "function") {
        cssEngine.clearFallbackOverrides(document);
      }

      cssEngine.applyComputedFallback(document, color, { maxNodes: 3500, hasCascadeLayers });
      if (window.scrollY > 200) {
        cssEngine.applyComputedFallback(document, color, { maxNodes: 1500, viewportOnly: true, hasCascadeLayers });
      }
      media.processMediaInRoot(document, { colorApi: color });
      processAllShadowRoots();

      modeApplied = "dynamic";
      liftCurtain();
      syncObservers();
    } finally {
      drainObservers();
      isApplying = false;
    }
  }

  function scheduleEvaluate(delayMs = 60) {
    if (evaluateTimer) clearTimeout(evaluateTimer);
    evaluateTimer = setTimeout(() => {
      evaluateTimer = 0;
      evaluateAndApply();
    }, delayMs);
  }

  function queueDirtyRoot(node, isAttrChange) {
    if (!node || node.nodeType !== 1) return;
    if (isAttrChange) pendingDirtyAttrChange = true;
    if (pendingDirtyOverflow) return;
    if (pendingDirtyRoots.size >= MAX_DIRTY_ROOTS) {
      pendingDirtyOverflow = true;
      pendingDirtyRoots.clear();
      return;
    }
    pendingDirtyRoots.add(node);
  }

  // Incremental pass for dynamically added DOM nodes (infinite scroll, modals, tabs, lazy images)
  function runIncrementalPass() {
    if (isApplying || !darkEnabled || strategy !== "auto" || !document.body) return;
    const now = Date.now();
    if (now > mutationBurstReset) {
      mutationBurstCount = 0;
      mutationBurstReset = now + 10000;
    }
    mutationBurstCount++;

    const dirtyRoots = !pendingDirtyOverflow && pendingDirtyRoots.size > 0
      ? Array.from(pendingDirtyRoots).filter((n) => n && n.isConnected)
      : null;
    const hadAttrChange = pendingDirtyAttrChange;
    const dirtyShadows = Array.from(dirtyShadowRoots);
    pendingDirtyRoots.clear();
    dirtyShadowRoots.clear();
    pendingDirtyOverflow = false;
    pendingDirtyAttrChange = false;

    isApplying = true;
    try {
      if (modeApplied === "dynamic") {
        // Restore sl-dark-active if SPA/React hydration wiped documentElement.className
        if (document.documentElement && !document.documentElement.classList.contains("sl-dark-active")) {
          document.documentElement.classList.add("sl-dark-active");
        }
        const cssomChanged = syncDynamicIfCssomChanged();
        if (!cssomChanged && dirtyRoots && dirtyRoots.length > 0) {
          for (let i = 0; i < dirtyRoots.length; i++) {
            cssEngine.applyInlineStylesInRoot(dirtyRoots[i], color);
          }
          cssEngine.applyComputedFallback(document, color, {
            roots: dirtyRoots,
            maxNodes: 2000,
            revalidateExisting: hadAttrChange,
            hasCascadeLayers,
          });
          for (let i = 0; i < dirtyRoots.length; i++) {
            media.processMediaInRoot(dirtyRoots[i], { colorApi: color });
            const subShadows = discoverShadowRoots(dirtyRoots[i]);
            for (const sr of subShadows) dirtyShadows.push(sr);
          }
        } else {
          cssEngine.applyInlineStylesInRoot(document, color);
          cssEngine.applyComputedFallback(document, color, { maxNodes: 2400, hasCascadeLayers });
          media.processMediaInRoot(document, { colorApi: color });
        }
      } else if (modeApplied === "dark-untouched" || modeApplied === "dark-islands") {
        const islands = detect.findLightIslands(document, color);
        if (islands.length > 0) {
          ensureMinimalAttributeStyle();
          cssEngine.applyComputedFallback(document, color, { roots: islands, maxNodes: 400 });
          for (const island of islands) media.processMediaInRoot(island, { colorApi: color });
          modeApplied = "dark-islands";
        }
      }
      // Only re-process shadow roots that were newly discovered or observed mutating
      if (dirtyShadows.length > 0 || pendingShadowPrune) {
        pendingShadowPrune = false;
        pruneDetachedShadowRoots();
        const uniq = new Set(dirtyShadows);
        for (const sr of uniq) processShadowRoot(sr);
      }
    } finally {
      drainObservers();
      isApplying = false;
    }
  }

  function scheduleMutationPass() {
    if (mutationTimer) return;
    // Coalesce high-frequency animation bursts into a slower trailing pass instead of dropping updates
    const delay = mutationBurstCount > 40 ? 450 : 120;
    mutationTimer = setTimeout(() => {
      mutationTimer = 0;
      runIncrementalPass();
    }, delay);
  }

  function onScrollSweep() {
    if (scrollTimer || isApplying || !darkEnabled || strategy !== "auto" || modeApplied !== "dynamic") return;
    scrollTimer = setTimeout(() => {
      scrollTimer = 0;
      if (isApplying || !darkEnabled || strategy !== "auto" || modeApplied !== "dynamic" || !document.body) return;
      isApplying = true;
      try {
        syncDynamicIfCssomChanged();
        cssEngine.applyComputedFallback(document, color, {
          maxNodes: 1500,
          viewportOnly: true,
          hasCascadeLayers,
        });
      } finally {
        drainObservers();
        isApplying = false;
      }
    }, 240);
  }

  // ═══════════════════════════════════
  //  Observers (SPA Hydration, Theme Toggles, Stylesheets, Dynamic Content)
  // ═══════════════════════════════════
  function syncObservers() {
    const wanted = darkEnabled && strategy === "auto" && Boolean(document.body);

    if (!wanted) {
      headObserver?.disconnect();
      headObserver = null;
      rootAttrObserver?.disconnect();
      rootAttrObserver = null;
      bodyObserver?.disconnect();
      bodyObserver = null;
      for (const obs of shadowObservers.values()) {
        try { obs.disconnect(); } catch {}
      }
      shadowObservers.clear();
      if (scrollListenerBound) {
        window.removeEventListener("scroll", onScrollSweep);
        scrollListenerBound = false;
      }
      if (interactionListenerBound) {
        document.removeEventListener("pointerover", onInteractionCssomCheck, true);
        document.removeEventListener("focusin", onInteractionCssomCheck, true);
        interactionListenerBound = false;
      }
      if (evaluateTimer) {
        clearTimeout(evaluateTimer);
        evaluateTimer = 0;
      }
      if (mutationTimer) {
        clearTimeout(mutationTimer);
        mutationTimer = 0;
      }
      if (scrollTimer) {
        clearTimeout(scrollTimer);
        scrollTimer = 0;
      }
      pendingDirtyRoots.clear();
      dirtyShadowRoots.clear();
      pendingDirtyOverflow = false;
      pendingDirtyAttrChange = false;
      pendingShadowPrune = false;
      return;
    }

    if (!scrollListenerBound) {
      window.addEventListener("scroll", onScrollSweep, { passive: true });
      scrollListenerBound = true;
    }
    if (!interactionListenerBound) {
      document.addEventListener("pointerover", onInteractionCssomCheck, { passive: true, capture: true });
      document.addEventListener("focusin", onInteractionCssomCheck, { passive: true, capture: true });
      interactionListenerBound = true;
    }

    // 1. Watch <head> for new/changed <style>, <link rel="stylesheet"> (including preload -> stylesheet flips), <meta>
    if (!headObserver && document.head) {
      headObserver = new MutationObserver((mutations) => {
        if (isApplying) return;
        let relevant = false;
        for (const m of mutations) {
          if (m.type === "attributes") {
            const target = m.target;
            if (target && target.nodeType === 1 && target.tagName === "LINK") {
              relevant = true;
              if (/(?:^|\s)stylesheet(?:\s|$)/i.test(target.rel || "")) {
                target.addEventListener("load", () => scheduleEvaluate(40), { once: true });
              }
            }
            continue;
          }
          for (const node of [...m.addedNodes, ...m.removedNodes]) {
            if (node.nodeType !== 1) continue;
            if (node.id && node.id.startsWith("superlevels-")) continue;
            const tag = node.tagName;
            if (tag === "STYLE" || tag === "LINK" || tag === "META") {
              relevant = true;
              if (tag === "LINK" && /(?:^|\s)stylesheet(?:\s|$)/i.test(node.rel || "")) {
                node.addEventListener("load", () => scheduleEvaluate(40), { once: true });
              }
            }
          }
          if (
            m.type === "childList" &&
            m.target?.nodeType === 1 &&
            m.target.tagName === "STYLE" &&
            !m.target.id?.startsWith("superlevels-")
          ) {
            relevant = true;
          }
          if (
            m.type === "characterData" &&
            m.target?.parentElement?.tagName === "STYLE" &&
            !m.target.parentElement.id?.startsWith("superlevels-")
          ) {
            relevant = true;
          }
        }
        if (relevant) scheduleEvaluate(60);
      });
      headObserver.observe(document.head, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["rel", "href", "media", "disabled"],
      });
    }

    // 2. Watch html & body theme attributes/classes (SPA hydration & in-page light/dark toggles!)
    if (!rootAttrObserver) {
      lastExternalHtmlClass = stripOwnClasses(document.documentElement?.className);
      lastExternalBodyClass = stripOwnClasses(document.body?.className);
      rootAttrObserver = new MutationObserver((mutations) => {
        if (isApplying) return;
        for (const m of mutations) {
          if (m.attributeName === "data-sl-ready") continue;
          if (m.attributeName === "class") {
            if (m.target === document.documentElement) {
              // If SPA/React hydration stripped our own sl-dark-active class, restore it immediately!
              if (modeApplied === "dynamic" && !document.documentElement.classList.contains("sl-dark-active")) {
                isApplying = true;
                try {
                  document.documentElement.classList.add("sl-dark-active");
                } finally {
                  drainObservers();
                  isApplying = false;
                }
              }
              const ext = stripOwnClasses(m.target?.className);
              if (ext === lastExternalHtmlClass) continue;
              lastExternalHtmlClass = ext;
            } else if (m.target === document.body) {
              const ext = stripOwnClasses(m.target?.className);
              if (ext === lastExternalBodyClass) continue;
              lastExternalBodyClass = ext;
            }
          }
          scheduleEvaluate(50);
          return;
        }
      });
      const attrFilter = [
        "class",
        "style",
        "data-theme",
        "data-color-mode",
        "data-color-scheme",
        "data-bs-theme",
        "data-mode",
        "data-dark-theme",
        "theme",
      ];
      rootAttrObserver.observe(document.documentElement, { attributes: true, attributeFilter: attrFilter });
      if (document.body) {
        rootAttrObserver.observe(document.body, { attributes: true, attributeFilter: attrFilter });
      }
    }

    // 3. Watch body subtree for dynamically loaded content, modals/tab toggles, images, shadow hosts, style tags
    if (!bodyObserver && document.body) {
      bodyObserver = new MutationObserver((mutations) => {
        if (isApplying) return;
        let hasStyleTag = false;
        let hasContent = false;
        let hasShadowRemoval = false;
        for (const m of mutations) {
          if (m.type === "attributes") {
            const el = m.target;
            if (!el || el.nodeType !== 1) continue;
            if (el.id && el.id.startsWith("superlevels-")) continue;
            if (el === document.body) continue;
            hasContent = true;
            queueDirtyRoot(el, true);
          } else {
            if (
              m.type === "childList" &&
              m.target?.nodeType === 1 &&
              m.target.tagName === "STYLE" &&
              !m.target.id?.startsWith("superlevels-")
            ) {
              hasStyleTag = true;
            }
            if (
              m.removedNodes &&
              m.removedNodes.length > 0 &&
              (processedShadowRoots.size > 0 || shadowObservers.size > 0)
            ) {
              for (const node of m.removedNodes) {
                if (node && node.nodeType === 1 && !(node.id && node.id.startsWith("superlevels-"))) {
                  hasShadowRemoval = true;
                  break;
                }
              }
            }
            for (const node of m.addedNodes) {
              if (node.nodeType !== 1) continue;
              if (node.id && node.id.startsWith("superlevels-")) continue;
              if (node.tagName === "STYLE" || node.tagName === "LINK") {
                hasStyleTag = true;
                if (node.tagName === "LINK" && /(?:^|\s)stylesheet(?:\s|$)/i.test(node.rel || "")) {
                  node.addEventListener("load", () => scheduleEvaluate(40), { once: true });
                }
              } else {
                hasContent = true;
                queueDirtyRoot(node, false);
              }
            }
          }
        }
        if (hasShadowRemoval) pendingShadowPrune = true;
        if (hasStyleTag) scheduleEvaluate(60);
        else if (hasContent || hasShadowRemoval) scheduleMutationPass();
      });
      bodyObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style", "class", "hidden", "aria-hidden", "open", "aria-selected", "aria-expanded"],
      });
    }
  }

  // ═══════════════════════════════════
  //  Storage & Messaging Sync
  // ═══════════════════════════════════
  function applyDarkMode(enabled, nextStrategy) {
    darkEnabled = Boolean(enabled);
    if (nextStrategy === "auto" || nextStrategy === "force") {
      strategy = nextStrategy;
    }
    prevVerdict = null;
    evaluateAndApply();
  }

  function applyPageDim(brightness) {
    dimBrightness = Math.max(20, Math.min(100, Number(brightness) || 100));
    if (!isTopFrame) return;
    if (darkEnabled && strategy === "force") {
      applyForceFilter();
    } else {
      renderPageDim();
    }
  }

  function syncFromStorage() {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      storageSynced = true;
      evaluateAndApply();
      return;
    }
    chrome.storage.local.get(
      [darkStorageKey, dimStorageKey, globalKey, modeStorageKey, globalModeKey],
      (data) => {
        storageSynced = true;
        const siteState = data[darkStorageKey];
        const globalState = data[globalKey];
        // ON BY DEFAULT when neither site nor global preference is saved
        darkEnabled =
          siteState !== undefined
            ? Boolean(siteState)
            : globalState !== undefined
              ? Boolean(globalState)
              : true;

        dimBrightness = Math.max(20, Math.min(100, Number(data[dimStorageKey]) || 100));

        const siteMode = data[modeStorageKey];
        const globalMode = data[globalModeKey];
        strategy =
          siteMode === "auto" || siteMode === "force"
            ? siteMode
            : globalMode === "auto" || globalMode === "force"
              ? globalMode
              : "auto";

        if (!darkEnabled) {
          liftCurtain();
        }
        evaluateAndApply();
      }
    );
  }

  syncFromStorage();

  // Lifecycle hooks: DOMContentLoaded, load, and bounded SPA hydration re-checks
  function onBodyReady() {
    if (!storageSynced) return;
    evaluateAndApply();
    // Attach load listeners to any pending <link rel="stylesheet">
    for (const link of document.querySelectorAll('link[rel~="stylesheet"]')) {
      if (!link.sheet) {
        link.addEventListener("load", () => scheduleEvaluate(40), { once: true });
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", onBodyReady, { once: true });
  } else {
    setTimeout(onBodyReady, 0);
  }

  window.addEventListener(
    "load",
    () => {
      if (darkEnabled && strategy === "auto") {
        scheduleEvaluate(40);
        // Bounded hydration follow-ups for SPAs that style asynchronously after load
        setTimeout(() => {
          if (darkEnabled && strategy === "auto") evaluateAndApply();
        }, 550);
        setTimeout(() => {
          if (darkEnabled && strategy === "auto") evaluateAndApply();
        }, 1600);
      }
    },
    { once: true }
  );

  // React to OS color-scheme switches live
  try {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    if (mq && typeof mq.addEventListener === "function") {
      mq.addEventListener("change", () => {
        if (darkEnabled && strategy === "auto") {
          prevVerdict = null;
          scheduleEvaluate(40);
        }
      });
    }
  } catch {}

  // React to SPA navigations
  window.addEventListener("popstate", () => {
    if (darkEnabled && strategy === "auto") scheduleEvaluate(120);
  });
  window.addEventListener("hashchange", () => {
    if (darkEnabled && strategy === "auto") scheduleEvaluate(120);
  });
  try {
    if (window.navigation && typeof window.navigation.addEventListener === "function") {
      window.navigation.addEventListener("navigatesuccess", () => {
        if (darkEnabled && strategy === "auto") scheduleEvaluate(150);
      });
    }
  } catch {}

  // Storage change sync across all open tabs and frames
  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      const watched = [darkStorageKey, dimStorageKey, globalKey, modeStorageKey, globalModeKey];
      if (!watched.some((key) => key in changes)) return;
      prevVerdict = null;
      syncFromStorage();
    });
  }

  // Popup RPC messages (top frame answers darkmode_query; all frames follow toggles/dim)
  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg.type === "darkmode_toggle") {
        applyDarkMode(msg.enabled, msg.mode);
        if (isTopFrame) sendResponse({ ok: true });
        return undefined;
      }
      if (msg.type === "darkmode_query") {
        if (!isTopFrame) return undefined;
        sendResponse({
          active: darkEnabled,
          host,
          strategy,
          pageKind,
          modeApplied,
          reason: lastReason,
          inverting:
            darkEnabled &&
            (strategy === "force" ||
              modeApplied === "dynamic" ||
              modeApplied === "native-dark" ||
              modeApplied === "dark-islands"),
        });
        return undefined;
      }
      if (msg.type === "page_dim_set") {
        applyPageDim(msg.brightness);
        if (isTopFrame) sendResponse({ ok: true, brightness: dimBrightness });
        return undefined;
      }
      return undefined;
    });
  }
})();
