if (typeof importScripts === "function" && !globalThis.__SuperLevelsDark?.media) {
  try {
    importScripts("darkmode/media.js");
  } catch {}
}

normalizeExtensionApi(["scripting"], ["executeScript"]);
normalizeExtensionApi(["storage", "local"], ["remove"]);

function normalizeExtensionApi(path, methods) {
  if (typeof chrome === "undefined") return;
  const chromeNs = path.reduce((obj, key) => obj?.[key], chrome);
  const browserNs =
    typeof browser !== "undefined" ? path.reduce((obj, key) => obj?.[key], browser) : null;
  if (!chromeNs) return;

  for (const method of methods) {
    if (chromeNs[method]?.__superlevelsPromiseWrapped) continue;
    const browserMethod = browserNs && typeof browserNs[method] === "function"
      ? browserNs[method].bind(browserNs)
      : null;
    const chromeMethod = typeof chromeNs[method] === "function" ? chromeNs[method].bind(chromeNs) : null;
    const sourceMethod = browserMethod || chromeMethod;
    if (!sourceMethod) continue;

    const wrapped = (...args) => {
      const callback = typeof args[args.length - 1] === "function" ? args.pop() : null;

      if (browserMethod) {
        const promise = browserMethod(...args);
        if (!callback) return promise;
        promise.then((value) => callback(value), () => callback());
        return undefined;
      }

      if (callback) {
        chromeMethod(...args, (...callbackArgs) => callback(...callbackArgs));
        return undefined;
      }

      return new Promise((resolve, reject) => {
        chromeMethod(...args, (...callbackArgs) => {
          const error = chrome.runtime?.lastError;
          if (error) {
            reject(new Error(error.message || String(error)));
            return;
          }
          resolve(callbackArgs.length > 1 ? callbackArgs : callbackArgs[0]);
        });
      });
    };

    Object.defineProperty(wrapped, "__superlevelsPromiseWrapped", { value: true });
    chromeNs[method] = wrapped;
  }
}

// ═══════════════════════════════════
//  Redirect Tracer
// ═══════════════════════════════════
// { tabId: { chain: [{url, statusCode, statusLine}], finalUrl, finalStatus } }
const redirectData = {};

function redactUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    url.username = "";
    url.password = "";
    url.hash = "";
    for (const key of url.searchParams.keys()) {
      url.searchParams.set(key, "[redacted]");
    }
    return url.toString().replace(/=%5Bredacted%5D/g, "=[redacted]");
  } catch {
    return String(rawUrl || "").split("#")[0];
  }
}

// When a new main-frame navigation starts, reset the chain
if (typeof chrome !== "undefined" && chrome.webNavigation?.onBeforeNavigate) {
  chrome.webNavigation.onBeforeNavigate.addListener((details) => {
    if (details.frameId !== 0 || details.tabId < 0) return;
    const existing = redirectData[details.tabId];
    // Firefox fires onBeforeNavigate again for redirect targets after webRequest.onBeforeRedirect;
    // preserve the recorded redirect hops when continuing to that pending target.
    if (existing && existing.pendingRedirectUrl && existing.pendingRedirectUrl === redactUrl(details.url)) {
      existing.pendingRedirectUrl = null;
      return;
    }
    redirectData[details.tabId] = { chain: [], finalUrl: null, finalStatus: null, pendingRedirectUrl: null };
  });
}

// Capture each redirect hop
if (typeof chrome !== "undefined" && chrome.webRequest?.onBeforeRedirect) {
  chrome.webRequest.onBeforeRedirect.addListener(
    (details) => {
      if (details.type !== "main_frame" || details.tabId < 0) return;
      if (!redirectData[details.tabId]) {
        redirectData[details.tabId] = { chain: [], finalUrl: null, finalStatus: null, pendingRedirectUrl: null };
      }
      const targetUrl = redactUrl(details.redirectUrl);
      redirectData[details.tabId].chain.push({
        url: redactUrl(details.url),
        statusCode: details.statusCode,
        statusLine: details.statusLine || "",
        redirectUrl: targetUrl,
      });
      redirectData[details.tabId].pendingRedirectUrl = targetUrl;
    },
    { urls: ["http://*/*", "https://*/*"] }
  );
}

// Capture final completed request
if (typeof chrome !== "undefined" && chrome.webRequest?.onCompleted) {
  chrome.webRequest.onCompleted.addListener(
    (details) => {
      if (details.type !== "main_frame" || details.tabId < 0) return;
      if (!redirectData[details.tabId]) {
        redirectData[details.tabId] = { chain: [], finalUrl: null, finalStatus: null, pendingRedirectUrl: null };
      }
      redirectData[details.tabId].finalUrl = redactUrl(details.url);
      redirectData[details.tabId].finalStatus = details.statusCode;
      redirectData[details.tabId].pendingRedirectUrl = null;
    },
    { urls: ["http://*/*", "https://*/*"] }
  );
}

// Clean up on tab close or replacement
if (typeof chrome !== "undefined" && chrome.tabs?.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    delete redirectData[tabId];
  });
}
if (typeof chrome !== "undefined" && chrome.tabs?.onReplaced) {
  chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
    if (redirectData[removedTabId]) {
      redirectData[addedTabId] = redirectData[removedTabId];
      delete redirectData[removedTabId];
    }
  });
}

function isExtensionPageSender(sender) {
  if (!sender) return false;
  if (
    typeof chrome !== "undefined" &&
    chrome.runtime?.id &&
    sender.id &&
    sender.id !== chrome.runtime.id
  ) {
    return false;
  }
  const url = String(sender.url || "");
  if (typeof chrome !== "undefined" && typeof chrome.runtime?.getURL === "function") {
    return url.startsWith(chrome.runtime.getURL(""));
  }
  return !sender.tab && /^(?:chrome|moz)-extension:\/\//i.test(url);
}

// Respond to popup requests (restricted to extension pages, never web content scripts)
if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== "object" || !isExtensionPageSender(sender)) return undefined;
    if (msg.type === "getRedirects") {
      const entry = redirectData[msg.tabId];
      sendResponse(
        entry
          ? { chain: entry.chain, finalUrl: entry.finalUrl, finalStatus: entry.finalStatus }
          : { chain: [], finalUrl: null, finalStatus: null }
      );
    }
    if (msg.type === "pip") {
      chrome.scripting.executeScript({
        target: { tabId: msg.tabId },
        func: () => {
          if (document.pictureInPictureElement) {
            document.exitPictureInPicture();
            return { action: "exited" };
          }
          const videos = Array.from(document.querySelectorAll("video"));
          if (!videos.length) return { error: "No video found on this page" };
          const playing = videos.filter(v => !v.paused && !v.ended);
          let video;
          if (playing.length) {
            video = playing.reduce((a, b) =>
              (b.videoWidth * b.videoHeight) > (a.videoWidth * a.videoHeight) ? b : a
            );
          } else {
            video = videos.reduce((a, b) =>
              (b.videoWidth * b.videoHeight) > (a.videoWidth * a.videoHeight) ? b : a
            );
          }
          if (typeof video.requestPictureInPicture !== "function") {
            return { error: "Picture-in-Picture is not supported by this browser" };
          }
          return video.requestPictureInPicture()
            .then(() => ({ action: "entered" }))
            .catch(e => ({ error: e.message }));
        },
      }).then(results => {
        sendResponse(results[0]?.result || { error: "No result" });
      }).catch(err => {
        sendResponse({ error: err.message });
      });
      return true; // async sendResponse
    }
    return undefined;
  });
}

const DEPRECATED_PRIVATE_KEYS = [
  "acr_host",
  "acr_key",
  "acr_secret",
  "music_history",
  "closed_tabs",
  "enabled",
  "timeoutMin",
  "exclusions",
];

function cleanupDeprecatedPrivateData() {
  if (typeof chrome !== "undefined" && chrome.storage?.local?.remove) {
    chrome.storage.local.remove(DEPRECATED_PRIVATE_KEYS).catch(() => {});
  }
}

// ═══════════════════════════════════
//  Chromium tab-audio capture
// ═══════════════════════════════════
const OFFSCREEN_DOCUMENT = "offscreen.html";
let creatingOffscreenDocument = null;
const tabVolumeSeq = new Map();

function hasChromiumTabCapture() {
  return Boolean(
    chrome.offscreen?.createDocument &&
    chrome.runtime?.getContexts &&
    chrome.tabCapture?.getMediaStreamId
  );
}

async function findOffscreenDocument() {
  if (!chrome.runtime?.getContexts) return false;
  const documentUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [documentUrl],
  });
  return contexts.length > 0;
}

async function ensureOffscreenDocument() {
  if (await findOffscreenDocument()) return;
  if (!creatingOffscreenDocument) {
    creatingOffscreenDocument = chrome.offscreen.createDocument({
      url: OFFSCREEN_DOCUMENT,
      reasons: ["USER_MEDIA", "AUDIO_PLAYBACK"],
      justification: "Boost and replay audio captured from the active tab.",
    });
  }

  try {
    await creatingOffscreenDocument;
  } finally {
    creatingOffscreenDocument = null;
  }
}

async function sendToOffscreen(message) {
  return chrome.runtime.sendMessage({
    ...message,
    target: "superlevels-offscreen",
  });
}

async function setCapturedTabVolume(tabId, percent) {
  if (!hasChromiumTabCapture()) {
    return { supported: false };
  }

  const seq = (tabVolumeSeq.get(tabId) || 0) + 1;
  tabVolumeSeq.set(tabId, seq);

  const normalizedPercent = Math.max(100, Math.min(500, Number(percent) || 100));
  const hasDocument = await findOffscreenDocument();
  if (tabVolumeSeq.get(tabId) !== seq) {
    return { supported: true, active: false, stale: true, percent: normalizedPercent };
  }

  if (normalizedPercent === 100) {
    if (!hasDocument) {
      return { supported: true, active: false, percent: normalizedPercent };
    }
    return sendToOffscreen({
      type: "volume_capture_stop",
      tabId,
      percent: normalizedPercent,
    });
  }

  if (!hasDocument) {
    await ensureOffscreenDocument();
    if (tabVolumeSeq.get(tabId) !== seq) {
      return { supported: true, active: false, stale: true, percent: normalizedPercent };
    }
  }

  const existing = await sendToOffscreen({
    type: "volume_capture_query",
    tabId,
  });
  if (tabVolumeSeq.get(tabId) !== seq) {
    return { supported: true, active: false, stale: true, percent: normalizedPercent };
  }
  if (existing?.active) {
    return sendToOffscreen({
      type: "volume_capture_gain",
      tabId,
      percent: normalizedPercent,
    });
  }

  const streamId = await chrome.tabCapture.getMediaStreamId({
    targetTabId: tabId,
  });
  if (tabVolumeSeq.get(tabId) !== seq) {
    return { supported: true, active: false, stale: true, percent: normalizedPercent };
  }
  return sendToOffscreen({
    type: "volume_capture_start",
    tabId,
    percent: normalizedPercent,
    streamId,
  });
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== "object" || !isExtensionPageSender(sender) || msg.type !== "volume_capture_set") {
      return undefined;
    }

    setCapturedTabVolume(msg.tabId, msg.percent)
      .then(sendResponse)
      .catch((err) => {
        sendResponse({
          supported: hasChromiumTabCapture(),
          active: false,
          error: err?.message || "Could not capture this tab's audio.",
        });
      });
    return true;
  });
}

cleanupDeprecatedPrivateData();
if (typeof chrome !== "undefined" && chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(cleanupDeprecatedPrivateData);
}

// ═══════════════════════════════════
//  Dark Mode CORS CSS & Image Analyzer
// ═══════════════════════════════════
const DM_CSS_CACHE = new Map();
const DM_CSS_CACHE_MAX = 120;
const DM_IMG_CACHE = new Map();
const DM_IMG_CACHE_MAX = 500;
const DM_CSS_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
const DM_IMG_MAX_BYTES = 8 * 1024 * 1024; // 8 MB

function dmCacheGet(map, key) {
  if (!map.has(key)) return undefined;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

function dmCacheSet(map, key, val, max) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > max) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function normalizeHostForSecurity(hostname) {
  return String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
}

function isLoopbackHost(hostname) {
  const h = normalizeHostForSecurity(hostname);
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h.endsWith(".localhost")
  );
}

function isPrivateOrLocalHost(hostname) {
  const h = normalizeHostForSecurity(hostname);
  if (!h) return true;
  if (isLoopbackHost(h)) return true;
  if (
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".lan") ||
    h.endsWith(".localdomain") ||
    h === "home.arpa" ||
    h.endsWith(".home.arpa")
  ) {
    return true;
  }
  // Block single-integer / hex / octal IPv4 obfuscations (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(h)) return true;
  if (/^\d{1,3}(\.\d{1,3}){1,3}$/.test(h)) {
    const parts = h.split(".");
    if (parts.some((p) => p.length > 1 && p.startsWith("0"))) return true;
    const [a, b] = parts.map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true; // Multicast (224/4), reserved & broadcast (240/4, 255.255.255.255)
    return false;
  }
  // IPv6 special-use, private, loopback, embedded-IPv4, NAT64, 6to4, site-local, link-local, multicast
  if (h.includes(":")) {
    if (h === "::" || h === "::1" || /^0+(?::0+)*:[01]$/.test(h)) return true;
    if (h.startsWith("::") && h.length > 2) return true; // ::/96 IPv4-compatible & ::ffff:0:0/96
    if (h.includes("::ffff:") || /^0*:0*:0*:0*:0*:ffff:/i.test(h)) return true;
    if (/^(?:fc|fd|ff)[0-9a-f]{0,2}:/i.test(h)) return true; // ULA fc00::/7 & multicast ff00::/8 (incl. compressed fd::1)
    if (/^fe[89ab][0-9a-f]{0,1}:/i.test(h)) return true; // Link-local fe80::/10
    if (/^fe[cdef][0-9a-f]{0,1}:/i.test(h)) return true; // Deprecated site-local fec0::/10
    if (/^64:ff9b(?::1)?:/i.test(h)) return true; // NAT64 well-known & local-use prefixes
    if (/^2002:/i.test(h)) return true; // 6to4 embedded IPv4
    if (/^100::/i.test(h)) return true; // Discard-only prefix
    return false;
  }
  // Single-label intranet hostnames (e.g. "metadata", "intranet", "router")
  if (!h.includes(".")) return true;
  return false;
}

function isAllowedDarkmodeFetchUrl(rawUrl, pageOrigin) {
  let target;
  try {
    target = new URL(rawUrl);
  } catch {
    return false;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return false;
  const targetHost = normalizeHostForSecurity(target.hostname);
  if (isPrivateOrLocalHost(targetHost)) {
    // Allow loopback/private fetches only when the requesting FRAME itself is loopback/private
    // (supports local dev servers and automated tests without exposing LAN to public pages/iframes).
    let pageHost = "";
    try {
      pageHost = normalizeHostForSecurity(new URL(pageOrigin || "").hostname);
    } catch {
      return false;
    }
    if (!pageHost) return false;
    if (isLoopbackHost(targetHost) && isLoopbackHost(pageHost)) return true;
    if (targetHost === pageHost) return true;
    return false;
  }
  return true;
}

const DM_MAX_REDIRECTS = 3;
const DM_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DM_NON_CSS_TYPES = [
  "text/html",
  "application/xhtml",
  "application/json",
  "application/javascript",
  "text/javascript",
  "application/pdf",
  "application/octet-stream",
  "image/",
  "video/",
  "audio/",
  "font/",
];

function isPrivateUrlHost(rawUrl) {
  try {
    return isPrivateOrLocalHost(new URL(rawUrl).hostname);
  } catch {
    return true;
  }
}

async function fetchBoundedBytes(url, maxBytes, incognito, pageOrigin) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    let currentUrl = url;
    let resp = null;
    for (let hop = 0; hop <= DM_MAX_REDIRECTS; hop++) {
      resp = await fetch(currentUrl, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: incognito ? "no-store" : "force-cache",
        redirect: "manual",
        signal: controller.signal,
      });
      if (resp.type === "opaqueredirect") {
        return { ok: false, error: "blocked-redirect" };
      }
      if (DM_REDIRECT_STATUSES.has(resp.status)) {
        try { await resp.body?.cancel?.(); } catch {}
        if (hop === DM_MAX_REDIRECTS) {
          return { ok: false, error: "blocked-redirect" };
        }
        const locationHeader = resp.headers && resp.headers.get("location");
        if (!locationHeader) {
          return { ok: false, error: "blocked-redirect" };
        }
        let nextUrl;
        try {
          nextUrl = new URL(locationHeader, currentUrl).href;
        } catch {
          return { ok: false, error: "blocked-redirect" };
        }
        // Never let a public URL redirect into loopback/LAN even when requested by a localhost page
        const hopOrigin = isPrivateUrlHost(currentUrl) ? (pageOrigin || "") : "";
        if (!isAllowedDarkmodeFetchUrl(nextUrl, hopOrigin)) {
          return { ok: false, error: "blocked-redirect" };
        }
        currentUrl = nextUrl;
        continue;
      }
      if (resp.status >= 300 && resp.status < 400) {
        try { await resp.body?.cancel?.(); } catch {}
        return { ok: false, status: resp.status };
      }
      break;
    }
    if (!resp || !resp.ok) return { ok: false, status: (resp && resp.status) || 0 };
    const contentLength = Number(resp.headers.get("content-length") || 0);
    if (contentLength > maxBytes) {
      controller.abort();
      return { ok: false, error: "too-large" };
    }
    const contentType = (resp.headers.get("content-type") || "").toLowerCase();

    // Stream body incrementally to cap RAM even when Content-Length is absent (chunked transfer).
    if (resp.body && typeof resp.body.getReader === "function") {
      const reader = resp.body.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch {}
          controller.abort();
          return { ok: false, error: "too-large" };
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { ok: true, buffer: merged.buffer, contentType };
    }

    const buf = await resp.arrayBuffer();
    if (buf.byteLength > maxBytes) return { ok: false, error: "too-large" };
    return { ok: true, buffer: buf, contentType };
  } catch (err) {
    return { ok: false, error: err?.message || "fetch-failed" };
  } finally {
    clearTimeout(timer);
  }
}

async function handleDarkmodeFetchCss(msg, sender) {
  const url = String(msg.url || "");
  // Always trust only browser-provided sender.url (frame origin), never msg.pageOrigin or outer tab.url,
  // so sandboxed/third-party iframes cannot spoof localhost and fetch loopback/LAN assets.
  const pageOrigin = sender?.url || "";
  if (!isAllowedDarkmodeFetchUrl(url, pageOrigin)) {
    return { ok: false, error: "blocked-url" };
  }
  const incognito = Boolean(sender?.tab?.incognito);
  if (!incognito) {
    const cached = dmCacheGet(DM_CSS_CACHE, url);
    if (cached !== undefined) return { ok: true, css: cached, cached: true };
  }
  const res = await fetchBoundedBytes(url, DM_CSS_MAX_BYTES, incognito, pageOrigin);
  if (!res.ok) return res;
  const ct = (res.contentType || "").toLowerCase();
  if (ct && DM_NON_CSS_TYPES.some((bad) => ct.includes(bad))) {
    return { ok: false, error: "non-css" };
  }
  const css = new TextDecoder("utf-8", { fatal: false }).decode(res.buffer);
  if (!incognito) dmCacheSet(DM_CSS_CACHE, url, css, DM_CSS_CACHE_MAX);
  return { ok: true, css };
}

async function handleDarkmodeAnalyzeImage(msg, sender) {
  const media = globalThis.__SuperLevelsDark?.media;
  if (!media) return { ok: false, error: "media-unavailable" };

  const url = String(msg.url || "");
  const pageOrigin = sender?.url || "";
  if (!isAllowedDarkmodeFetchUrl(url, pageOrigin)) {
    return { ok: false, error: "blocked-url" };
  }
  const incognito = Boolean(sender?.tab?.incognito);
  const baseHints = { ...(msg.hints || {}), src: url };
  const cacheKey =
    typeof media.buildImageCacheKey === "function"
      ? media.buildImageCacheKey(url, baseHints)
      : url;
  if (!incognito) {
    const cached = dmCacheGet(DM_IMG_CACHE, cacheKey);
    if (cached !== undefined) return { ok: true, ...cached, cached: true };
  }

  const res = await fetchBoundedBytes(url, DM_IMG_MAX_BYTES, incognito, pageOrigin);
  if (!res.ok) return res;

  // SVG assets: classify directly from XML markup without OffscreenCanvas raster quirks
  if (
    res.contentType.includes("image/svg") ||
    /\.svg(?:$|[?#])/i.test(url)
  ) {
    const svgText = new TextDecoder("utf-8", { fatal: false }).decode(res.buffer);
    const result = media.classifySvgMarkup(svgText);
    const out = { action: result.action, reason: result.reason };
    if (!incognito) dmCacheSet(DM_IMG_CACHE, cacheKey, out, DM_IMG_CACHE_MAX);
    return { ok: true, ...out };
  }

  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") {
    return { ok: false, error: "offscreen-unavailable" };
  }

  let bitmap = null;
  try {
    const blob = new Blob([res.buffer], { type: res.contentType || "image/png" });
    bitmap = await createImageBitmap(blob);
    const natW = bitmap.width;
    const natH = bitmap.height;
    if (natW <= 2 || natH <= 2) {
      const out = { action: "none", reason: "degenerate" };
      if (!incognito) dmCacheSet(DM_IMG_CACHE, cacheKey, out, DM_IMG_CACHE_MAX);
      return { ok: true, ...out };
    }

    const scale = Math.min(1, media.SAMPLE_MAX / Math.max(natW, natH));
    const sw = Math.max(1, Math.round(natW * scale));
    const sh = Math.max(1, Math.round(natH * scale));
    const canvas = new OffscreenCanvas(sw, sh);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.clearRect(0, 0, sw, sh);
    ctx.drawImage(bitmap, 0, 0, sw, sh);
    const imgData = ctx.getImageData(0, 0, sw, sh);

    const hints = {
      ...baseHints,
      naturalWidth: natW,
      naturalHeight: natH,
      src: url,
    };

    let classified = media.classifyPixels(imgData.data, sw, sh, hints);

    // Conditional 128px QR finder verification on square-ish monochrome bimodal candidates
    const aspect = natW / natH;
    if (
      classified.action === "invert-diagram" &&
      aspect >= 0.75 &&
      aspect <= 1.33 &&
      !classified.features.isColorful &&
      classified.features.bimodalScore >= 0.85 &&
      Math.max(natW, natH) >= 48
    ) {
      const qrSize = Math.min(media.QR_SAMPLE, Math.max(natW, natH));
      const qrW = Math.max(21, Math.round(natW * (qrSize / Math.max(natW, natH))));
      const qrH = Math.max(21, Math.round(natH * (qrSize / Math.max(natW, natH))));
      const qrCanvas = new OffscreenCanvas(qrW, qrH);
      const qrCtx = qrCanvas.getContext("2d", { willReadFrequently: true });
      qrCtx.imageSmoothingEnabled = false;
      qrCtx.drawImage(bitmap, 0, 0, qrW, qrH);
      const qrData = qrCtx.getImageData(0, 0, qrW, qrH);
      if (media.detectQrFinderPattern(qrData.data, qrW, qrH)) {
        classified = { action: "qr-preserve", reason: "qr-finder-pattern" };
      }
    }

    const out = { action: classified.action, reason: classified.reason };
    if (!incognito) dmCacheSet(DM_IMG_CACHE, cacheKey, out, DM_IMG_CACHE_MAX);
    return { ok: true, ...out };
  } catch (err) {
    return { ok: false, error: err?.message || "decode-failed" };
  } finally {
    try {
      bitmap?.close();
    } catch {}
  }
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return undefined;
    if (msg.type === "darkmode_fetch_css") {
      handleDarkmodeFetchCss(msg, sender)
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || "error" }));
      return true;
    }
    if (msg.type === "darkmode_analyze_image") {
      handleDarkmodeAnalyzeImage(msg, sender)
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || "error" }));
      return true;
    }
    return undefined;
  });
}

// ═══════════════════════════════════
//  Unpacked installs follow their files
// ═══════════════════════════════════
// Loaded unpacked from a git checkout, the extension reloads itself once when
// its files on disk change (after a `git pull` or `lmice checkouts update`),
// so no browser needs its extensions page opened. Store installs never do.
const BUILD_FILES = [
  "manifest.json",
  "background.js",
  "content.js",
  "popup.html",
  "popup.js",
  "offscreen.html",
  "offscreen.js",
  "darkmode/color.js",
  "darkmode/detect.js",
  "darkmode/media.js",
  "darkmode/css-engine.js",
  "darkmode/engine.js",
];

async function reloadWhenFilesChange() {
  if (typeof chrome === "undefined" || !chrome.management?.getSelf) return;
  try {
    const self = await chrome.management.getSelf();
    if (self.installType !== "development") return;
    const texts = await Promise.all(
      BUILD_FILES.map((file) => fetch(chrome.runtime.getURL(file), { cache: "no-store" }).then((r) => r.text()))
    );
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texts.join("\u0000")));
    const build = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    const { superlevelsBuild } = await chrome.storage.local.get("superlevelsBuild");
    if (superlevelsBuild === build) return;
    await chrome.storage.local.set({ superlevelsBuild: build });
    // The first run only remembers the files; a later change reloads.
    if (superlevelsBuild) chrome.runtime.reload();
  } catch (_) {
    // Not available (an older browser): nothing to do.
  }
}

reloadWhenFilesChange();

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    redactUrl,
    isExtensionPageSender,
    isLoopbackHost,
    isPrivateOrLocalHost,
    isAllowedDarkmodeFetchUrl,
    fetchBoundedBytes,
    setCapturedTabVolume,
    handleDarkmodeFetchCss,
    handleDarkmodeAnalyzeImage,
    BUILD_FILES,
  };
}
