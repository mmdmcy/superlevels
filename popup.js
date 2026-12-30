normalizeExtensionApi(["storage", "local"], ["get", "set", "remove"]);
normalizeExtensionApi(["tabs"], ["query", "sendMessage", "reload"]);
normalizeExtensionApi(["cookies"], ["getAll", "remove", "set"]);
normalizeExtensionApi(["runtime"], ["sendMessage"]);
normalizeExtensionApi(["contentSettings", "javascript"], ["get", "set"]);
normalizeExtensionApi(["scripting"], ["executeScript"]);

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
//  Navigation
// ═══════════════════════════════════
function switchToPage(page) {
  const btn = document.querySelector(`.nav button[data-page="${page}"]`);
  const pageEl = document.getElementById("page-" + page);
  if (!btn || !pageEl) return false;
  document.querySelectorAll(".nav button").forEach((b) => b.classList.remove("active"));
  document.querySelectorAll(".page").forEach((p) => p.classList.remove("active"));
  btn.classList.add("active");
  pageEl.classList.add("active");
  if (page === "cookies") loadCookies();
  if (page === "redirects") loadRedirects();
  if (page === "darkmode") loadDarkMode();
  if (page === "pagedim") loadPageDim();
  if (page === "xdim") loadXDim();
  if (page === "jstoggle") loadJsToggle();
  if (page === "livecss") loadLiveCSS();
  if (page === "unhook") {
    loadUnhook();
    loadAmbient();
  }
  if (page === "xunhook") loadXUnhook();
  if (page === "volume") loadVolume();
  if (page === "jsonformat") loadJsonFormat();
  chrome.storage.local.set({ last_tab: page }).catch(() => {});
  return true;
}

document.querySelectorAll(".nav button").forEach((btn) => {
  btn.addEventListener("click", () => switchToPage(btn.dataset.page));
});

// Restore last open tab
chrome.storage.local.get(["last_tab"], (data) => {
  if (!data.last_tab || !switchToPage(data.last_tab)) {
    switchToPage("cookies");
  }
});

// ═══════════════════════════════════
//  Cookie Editor
// ═══════════════════════════════════
const cookieDomainEl = document.getElementById("cookieDomain");
const cookieCountEl = document.getElementById("cookieCount");
const cookieListEl = document.getElementById("cookieList");
const cookieStatusEl = document.getElementById("cookieStatus");
const btnAddEl = document.getElementById("btnAdd");
const btnDeleteAllEl = document.getElementById("btnDeleteAll");
const btnExportEl = document.getElementById("btnExport");

let currentUrl = "";
let currentDomain = "";
let allCookies = [];
let cookieLoadSeq = 0;

function hasCookiesApi() {
  return Boolean(
    typeof chrome !== "undefined" &&
    chrome.cookies &&
    typeof chrome.cookies.getAll === "function"
  );
}

function setCookieStatus(message = "") {
  if (cookieStatusEl) cookieStatusEl.textContent = message;
}

function updateCookieToolbar() {
  const hasSupportedPage = Boolean(currentUrl);
  const hasCookies = allCookies.length > 0;
  if (btnAddEl) btnAddEl.disabled = !hasSupportedPage || !hasCookiesApi();
  if (btnDeleteAllEl) btnDeleteAllEl.disabled = !hasCookies || !hasCookiesApi();
  if (btnExportEl) btnExportEl.disabled = !hasCookies;
}

async function loadCookies() {
  const seq = ++cookieLoadSeq;
  allCookies = [];
  currentUrl = "";
  currentDomain = "";
  cookieCountEl.textContent = "0";
  setCookieStatus("");
  updateCookieToolbar();

  let tab = null;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (err) {
    if (seq !== cookieLoadSeq) return;
    cookieDomainEl.textContent = "Unable to inspect active tab";
    cookieListEl.innerHTML = '<div class="empty">Cannot read cookies from this page</div>';
    setCookieStatus(err?.message || "Failed to query active tab.");
    updateCookieToolbar();
    return;
  }
  if (seq !== cookieLoadSeq) return;

  if (!tab || !tab.url || !/^https?:/i.test(tab.url)) {
    cookieDomainEl.textContent = "No accessible page";
    cookieCountEl.textContent = "0";
    cookieListEl.innerHTML = '<div class="empty">Cannot read cookies from this page</div>';
    updateCookieToolbar();
    return;
  }

  let parsedUrl = null;
  try {
    parsedUrl = new URL(tab.url);
  } catch {
    cookieDomainEl.textContent = "No accessible page";
    cookieCountEl.textContent = "0";
    cookieListEl.innerHTML = '<div class="empty">Cannot read cookies from this page</div>';
    updateCookieToolbar();
    return;
  }

  if (!hasCookiesApi()) {
    cookieDomainEl.textContent = parsedUrl.hostname || "Cookies unavailable";
    cookieCountEl.textContent = "0";
    cookieListEl.innerHTML = '<div class="empty">Cookie API is unavailable in this environment</div>';
    updateCookieToolbar();
    return;
  }

  currentUrl = tab.url;
  currentDomain = parsedUrl.hostname;
  cookieDomainEl.textContent = currentDomain;

  let cookies;
  try {
    cookies = await chrome.cookies.getAll({ url: tab.url });
  } catch (err) {
    if (seq !== cookieLoadSeq) return;
    allCookies = [];
    cookieCountEl.textContent = "0";
    cookieListEl.innerHTML = '<div class="empty">Could not load cookies for this site</div>';
    setCookieStatus(err?.message || "Failed to read cookies.");
    updateCookieToolbar();
    return;
  }
  if (seq !== cookieLoadSeq) return;

  const list = Array.isArray(cookies) ? cookies.slice() : [];
  list.sort((a, b) => a.name.localeCompare(b.name));
  allCookies = list;
  cookieCountEl.textContent = list.length;
  renderCookies(list);
  updateCookieToolbar();
}

function renderCookies(cookies) {
  if (!cookies.length) {
    cookieListEl.innerHTML = '<div class="empty">No cookies for this site</div>';
    return;
  }
  cookieListEl.innerHTML = cookies.map((c, i) => `
    <div class="cookie-item" data-idx="${i}">
      <div class="cookie-row">
        <button type="button" class="cookie-row-toggle" aria-expanded="false" aria-controls="cookie-details-${i}">
          <span class="cookie-chevron" aria-hidden="true">&#9660;</span>
          <span class="cookie-name">${esc(c.name)}</span>
        </button>
        <button type="button" class="cookie-del" data-delidx="${i}" aria-label="Delete cookie ${escA(c.name)}" title="Delete">&times;</button>
      </div>
      <div class="cookie-details" id="cookie-details-${i}">
        <div class="cookie-field">
          <label for="cookie-name-${i}">Name</label>
          <input id="cookie-name-${i}" type="text" value="${escA(c.name)}" data-field="name" data-i="${i}">
        </div>
        <div class="cookie-field">
          <label for="cookie-value-${i}">Value</label>
          <textarea id="cookie-value-${i}" data-field="value" data-i="${i}">${esc(c.value)}</textarea>
        </div>
        <button type="button" class="advanced-toggle" data-adv="${i}" aria-expanded="false" aria-controls="advanced-fields-${i}">Show Advanced</button>
        <div class="advanced-fields" id="advanced-fields-${i}" data-advf="${i}">
          <div class="cookie-field">
            <label for="cookie-domain-${i}">Domain</label>
            <input id="cookie-domain-${i}" type="text" value="${escA(c.domain)}" data-field="domain" data-i="${i}">
          </div>
          <div class="cookie-field">
            <label for="cookie-path-${i}">Path</label>
            <input id="cookie-path-${i}" type="text" value="${escA(c.path)}" data-field="path" data-i="${i}">
          </div>
          <div class="cookie-field">
            <label for="cookie-samesite-${i}">SameSite</label>
            <input id="cookie-samesite-${i}" type="text" value="${escA(c.sameSite || "unspecified")}" data-field="sameSite" data-i="${i}">
          </div>
          <div class="cookie-field">
            <label>Secure: ${c.secure ? "Yes" : "No"} &nbsp;|&nbsp; HttpOnly: ${c.httpOnly ? "Yes" : "No"}</label>
          </div>
        </div>
        <div class="cookie-actions">
          <button type="button" class="btn-save" data-saveidx="${i}">&#128190; Save</button>
          <button type="button" class="btn-del2" data-delidx="${i}">&#128465; Delete</button>
        </div>
      </div>
    </div>
  `).join("");

  // Expand / collapse
  cookieListEl.querySelectorAll(".cookie-row-toggle").forEach((toggle) => {
    toggle.addEventListener("click", () => {
      const item = toggle.closest(".cookie-item");
      const expanded = item.classList.toggle("expanded");
      toggle.setAttribute("aria-expanded", String(expanded));
    });
  });

  // Show Advanced
  cookieListEl.querySelectorAll(".advanced-toggle").forEach((t) => {
    t.addEventListener("click", () => {
      const fields = cookieListEl.querySelector(`.advanced-fields[data-advf="${t.dataset.adv}"]`);
      const shown = fields.classList.toggle("show");
      t.setAttribute("aria-expanded", String(shown));
      t.textContent = shown ? "Hide Advanced" : "Show Advanced";
    });
  });

  // Delete buttons
  cookieListEl.querySelectorAll("[data-delidx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const target = allCookies[parseInt(btn.dataset.delidx, 10)];
      if (target) deleteCookie(target);
    });
  });

  // Save buttons
  cookieListEl.querySelectorAll("[data-saveidx]").forEach((btn) => {
    btn.addEventListener("click", () => saveCookie(parseInt(btn.dataset.saveidx, 10)));
  });
}

function cookieIdentity(cookie) {
  const identity = {};
  if (cookie?.storeId) identity.storeId = cookie.storeId;
  if (cookie?.partitionKey) identity.partitionKey = cookie.partitionKey;
  return identity;
}

async function deleteCookie(cookie) {
  if (!cookie) return;
  setCookieStatus("");
  const protocol = cookie.secure ? "https" : "http";
  const url = `${protocol}://${cookie.domain.replace(/^\./, "")}${cookie.path}`;
  try {
    const removed = await chrome.cookies.remove({ url, name: cookie.name, ...cookieIdentity(cookie) });
    if (!removed) {
      setCookieStatus(`Could not delete cookie "${cookie.name}".`);
      return;
    }
    await loadCookies();
  } catch (err) {
    setCookieStatus(err?.message || `Failed to delete cookie "${cookie.name}".`);
  }
}

const VALID_COOKIE_SAMESITE = new Set(["no_restriction", "lax", "strict", "unspecified"]);

function showCookieError(item, message) {
  let errEl = item.querySelector(".cookie-error");
  if (!errEl) {
    errEl = document.createElement("div");
    errEl.className = "cookie-error";
    errEl.setAttribute("role", "alert");
    errEl.style.cssText = "color:#ff6b81;font-size:11px;margin-top:4px;";
    const actions = item.querySelector(".cookie-actions");
    if (actions) actions.before(errEl);
    else item.appendChild(errEl);
  }
  errEl.textContent = message;
}

async function saveCookie(idx) {
  const original = allCookies[idx];
  const item = cookieListEl.querySelector(`.cookie-item[data-idx="${idx}"]`);
  const existingErr = item.querySelector(".cookie-error");
  if (existingErr) existingErr.remove();

  const nameEl = item.querySelector('[data-field="name"]');
  const valueEl = item.querySelector('[data-field="value"]');
  const domainEl = item.querySelector('[data-field="domain"]');
  const pathEl = item.querySelector('[data-field="path"]');
  const sameSiteEl = item.querySelector('[data-field="sameSite"]');

  const protocol = original.secure ? "https" : "http";
  const name = nameEl.value.trim();
  const domain = (domainEl ? domainEl.value : original.domain).trim();
  const path = (pathEl ? pathEl.value : original.path).trim();
  const sameSite = (sameSiteEl ? sameSiteEl.value : original.sameSite || "unspecified").trim().toLowerCase();

  if (!name) {
    showCookieError(item, "Cookie name cannot be empty.");
    return;
  }
  if (!domain.replace(/^\./, "")) {
    showCookieError(item, "Cookie domain cannot be empty.");
    return;
  }
  if (!path.startsWith("/")) {
    showCookieError(item, "Cookie path must start with '/'.");
    return;
  }
  if (!VALID_COOKIE_SAMESITE.has(sameSite)) {
    showCookieError(item, "SameSite must be lax, strict, no_restriction, or unspecified.");
    return;
  }

  const newUrl = `${protocol}://${domain.replace(/^\./, "")}${path}`;
  const details = {
    url: newUrl,
    name,
    value: valueEl.value,
    path,
    secure: original.secure,
    httpOnly: original.httpOnly,
    sameSite,
  };
  if (!original.hostOnly) details.domain = domain;
  if (original.expirationDate) details.expirationDate = original.expirationDate;
  if (original.storeId) details.storeId = original.storeId;
  if (original.partitionKey) details.partitionKey = original.partitionKey;

  let saved;
  try {
    saved = await chrome.cookies.set(details);
  } catch (err) {
    showCookieError(item, err?.message || "Failed to save cookie.");
    return;
  }
  if (!saved) {
    showCookieError(item, "Failed to save cookie.");
    return;
  }

  const origNormDomain = original.domain.replace(/^\./, "").toLowerCase();
  const savedNormDomain = (saved.domain ?? domain).replace(/^\./, "").toLowerCase();
  const savedName = saved.name ?? name;
  const savedPath = saved.path ?? path;
  const identityChanged =
    savedName !== original.name ||
    savedNormDomain !== origNormDomain ||
    savedPath !== original.path;
  if (identityChanged) {
    const oldUrl = `${protocol}://${original.domain.replace(/^\./, "")}${original.path}`;
    const removeDetails = { url: oldUrl, name: original.name };
    if (original.storeId) removeDetails.storeId = original.storeId;
    if (original.partitionKey) removeDetails.partitionKey = original.partitionKey;
    try {
      await chrome.cookies.remove(removeDetails);
    } catch (err) {
      showCookieError(item, err?.message || "Saved new cookie, but failed to remove old one.");
      return;
    }
  }
  loadCookies();
}

// Delete All
document.getElementById("btnDeleteAll").addEventListener("click", async () => {
  if (!allCookies.length || !hasCookiesApi()) return;
  const targetDomain = currentDomain || "this site";
  if (typeof window !== "undefined" && typeof window.confirm === "function") {
    const ok = window.confirm(`Delete all ${allCookies.length} cookie${allCookies.length === 1 ? "" : "s"} for ${targetDomain}?`);
    if (!ok) return;
  }
  const snapshot = allCookies.slice();
  let failed = 0;
  for (const c of snapshot) {
    const protocol = c.secure ? "https" : "http";
    const url = `${protocol}://${c.domain.replace(/^\./, "")}${c.path}`;
    try {
      const removed = await chrome.cookies.remove({ url, name: c.name, ...cookieIdentity(c) });
      if (!removed) failed += 1;
    } catch {
      failed += 1;
    }
  }
  await loadCookies();
  if (failed > 0) {
    setCookieStatus(`Deleted ${snapshot.length - failed} of ${snapshot.length} cookies (${failed} failed).`);
  }
});

// Refresh
document.getElementById("btnRefresh").addEventListener("click", () => loadCookies());

// Export
document.getElementById("btnExport").addEventListener("click", () => {
  if (!allCookies.length) return;
  const data = JSON.stringify(allCookies, null, 2);
  const blob = new Blob([data], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `cookies-${currentDomain || "site"}-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

function isHostOnlyDomain(host) {
  const h = String(host || "").trim().replace(/^\./, "");
  if (!h) return true;
  if (!h.includes(".")) return true; // localhost or single-label intranet host
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true; // IPv4
  if (h.includes(":")) return true; // IPv6
  return false;
}

// Add Cookie Modal
const addModal = document.getElementById("addModal");
const modalErrorEl = document.getElementById("modalError");
const newNameInput = document.getElementById("newName");

function openAddModal() {
  if (!currentUrl || !hasCookiesApi()) return;
  document.getElementById("newDomain").value = currentDomain
    ? (isHostOnlyDomain(currentDomain) ? currentDomain : "." + currentDomain)
    : "";
  document.getElementById("newPath").value = "/";
  newNameInput.value = "";
  document.getElementById("newValue").value = "";
  if (modalErrorEl) modalErrorEl.textContent = "";
  if (typeof addModal.showModal === "function") {
    addModal.showModal();
  } else {
    addModal.setAttribute("open", "");
  }
  newNameInput.focus();
}

function closeAddModal() {
  if (typeof addModal.close === "function") {
    if (addModal.open) addModal.close();
  } else {
    addModal.removeAttribute("open");
  }
  btnAddEl?.focus();
}

btnAddEl.addEventListener("click", openAddModal);
document.getElementById("modalCancel").addEventListener("click", closeAddModal);
addModal.addEventListener("cancel", (e) => {
  e.preventDefault();
  closeAddModal();
});
addModal.addEventListener("click", (e) => {
  if (e.target === addModal) closeAddModal();
});
document.getElementById("modalSave").addEventListener("click", async () => {
  if (modalErrorEl) modalErrorEl.textContent = "";
  const name = newNameInput.value.trim();
  if (!name) {
    if (modalErrorEl) modalErrorEl.textContent = "Cookie name is required.";
    newNameInput.focus();
    return;
  }
  const rawDomain = document.getElementById("newDomain").value.trim();
  const cleanHost = rawDomain.replace(/^\./, "") || currentDomain;
  if (!cleanHost) {
    if (modalErrorEl) modalErrorEl.textContent = "Cookie domain is required.";
    document.getElementById("newDomain").focus();
    return;
  }
  const path = document.getElementById("newPath").value.trim() || "/";
  if (!path.startsWith("/")) {
    if (modalErrorEl) modalErrorEl.textContent = "Cookie path must start with '/'.";
    document.getElementById("newPath").focus();
    return;
  }
  let protocol = "https:";
  try {
    if (currentUrl) protocol = new URL(currentUrl).protocol;
  } catch {}
  if (protocol !== "http:" && protocol !== "https:") protocol = "https:";
  const url = `${protocol}//${cleanHost}${path}`;
  const details = {
    url,
    name,
    value: document.getElementById("newValue").value,
    path,
  };
  if (rawDomain && !isHostOnlyDomain(rawDomain)) {
    details.domain = rawDomain;
  }
  try {
    const saved = await chrome.cookies.set(details);
    if (!saved) {
      if (modalErrorEl) modalErrorEl.textContent = "Browser rejected the cookie.";
      return;
    }
    closeAddModal();
    await loadCookies();
  } catch (err) {
    if (modalErrorEl) modalErrorEl.textContent = err?.message || "Could not save cookie.";
  }
});

// ═══════════════════════════════════
//  Redirect Tracer
// ═══════════════════════════════════
const redirectChainEl = document.getElementById("redirectChain");
const btnRedirectCopy = document.getElementById("btnRedirectCopy");
let lastRedirectText = "";
let redirectLoadSeq = 0;

function redactUrlForDisplay(rawUrl) {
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

async function loadRedirects() {
  const seq = typeof redirectLoadSeq === "number" ? ++redirectLoadSeq : 0;
  lastRedirectText = "";
  const copyBtn = typeof btnRedirectCopy !== "undefined" ? btnRedirectCopy : null;
  if (copyBtn) copyBtn.disabled = true;

  let tab = null;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (err) {
    if (typeof redirectLoadSeq === "number" && seq !== redirectLoadSeq) return;
    redirectChainEl.innerHTML = `<div class="redirect-empty"><div class="big-icon">🔀</div><p>${esc(err?.message || "Cannot inspect active tab")}</p></div>`;
    return;
  }
  if (typeof redirectLoadSeq === "number" && seq !== redirectLoadSeq) return;

  if (!tab || !tab.url || !/^https?:/i.test(tab.url)) {
    redirectChainEl.innerHTML = '<div class="redirect-empty"><div class="big-icon">🔀</div><p>No accessible active tab</p></div>';
    return;
  }

  let data;
  try {
    data = await chrome.runtime.sendMessage({ type: "getRedirects", tabId: tab.id });
  } catch (err) {
    if (typeof redirectLoadSeq === "number" && seq !== redirectLoadSeq) return;
    redirectChainEl.innerHTML = `<div class="redirect-empty"><div class="big-icon">🔀</div><p>${esc(err?.message || "Could not load redirects")}</p></div>`;
    return;
  }
  if (typeof redirectLoadSeq === "number" && seq !== redirectLoadSeq) return;

  const chain = data?.chain || [];
  const finalUrl = redactUrlForDisplay(data?.finalUrl || tab.url);
  const finalStatus =
    typeof data?.finalStatus === "number" && Number.isFinite(data.finalStatus)
      ? data.finalStatus
      : null;
  const finalStatusLabel = finalStatus === null ? "Unknown" : String(finalStatus);

  if (!chain.length) {
    // No redirects — just show the final URL
    redirectChainEl.innerHTML = renderStep(finalUrl, finalStatus, true, false);
    lastRedirectText = `${finalUrl}\n${finalStatusLabel}: Final destination`;
    if (copyBtn) copyBtn.disabled = false;
    return;
  }

  let html = "";
  let text = "";
  chain.forEach((hop) => {
    const label = getRedirectLabel(hop.statusCode);
    html += renderStep(hop.url, hop.statusCode, false, true);
    text += `${hop.url}\n${hop.statusCode}: ${label} to ${hop.redirectUrl}\n\n`;
  });
  // Final destination
  html += renderStep(finalUrl, finalStatus, true, false);
  text += `${finalUrl}\n${finalStatusLabel}: Final destination`;

  redirectChainEl.innerHTML = html;
  lastRedirectText = text;
  if (copyBtn) copyBtn.disabled = false;
}

function renderStep(url, statusCode, isFinal, hasConnector) {
  const hasStatus = typeof statusCode === "number" && Number.isFinite(statusCode);
  const isErrorFinal = isFinal && hasStatus && statusCode >= 400;
  const isPendingFinal = isFinal && !hasStatus;
  const iconClass = isFinal
    ? (isErrorFinal ? "error" : isPendingFinal ? "pending" : "final")
    : "redirect";
  const codeClass = !hasStatus
    ? "code-unknown"
    : statusCode >= 500
      ? "code-5xx"
      : statusCode >= 400
        ? "code-4xx"
        : `code-${statusCode}`;
  const label = isFinal
    ? (hasStatus ? "Final destination" : "Pending / status unknown")
    : getRedirectLabel(statusCode);
  const codeText = hasStatus ? String(statusCode) : "—";
  let arrow;
  if (!isFinal) {
    arrow = '<svg viewBox="0 0 24 24" fill="none" stroke="#8bc6ff" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>';
  } else if (isErrorFinal) {
    arrow = '<svg viewBox="0 0 24 24" fill="none" stroke="#ff9090" stroke-width="2.5" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>';
  } else if (isPendingFinal) {
    arrow = '<svg viewBox="0 0 24 24" fill="none" stroke="#ebd26a" stroke-width="2.5" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="7" x2="12" y2="13"/><line x1="12" y1="16.5" x2="12.01" y2="16.5"/></svg>';
  } else {
    arrow = '<svg viewBox="0 0 24 24" fill="none" stroke="#7ff59d" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>';
  }

  return `
    <div class="redirect-step">
      <div style="display:flex;flex-direction:column;align-items:center;">
        <div class="step-icon ${iconClass}">${arrow}</div>
        ${hasConnector ? '<div class="step-connector"></div>' : ''}
      </div>
      <div class="step-content">
        <div class="step-url">${esc(url)}</div>
        <div class="step-status"><span class="code ${codeClass}">${esc(codeText)}</span> ${esc(label)}</div>
      </div>
    </div>
  `;
}

function getRedirectLabel(code) {
  const labels = {
    301: "Permanent redirect",
    302: "Temporary redirect (Found)",
    303: "See Other",
    307: "Temporary redirect",
    308: "Permanent redirect",
  };
  return labels[code] || `Redirect (${code})`;
}

document.getElementById("btnRedirectRefresh").addEventListener("click", () => loadRedirects());

document.getElementById("btnRedirectCopy").addEventListener("click", async () => {
  if (!lastRedirectText) return;
  const btn = document.getElementById("btnRedirectCopy");
  const orig = btn.querySelector("span").textContent;
  const copied = await copyText(lastRedirectText);
  btn.querySelector("span").textContent = copied ? "Copied!" : "Copy failed";
  setTimeout(() => { btn.querySelector("span").textContent = orig; }, 1500);
});

// ═══════════════════════════════════
//  Dark Mode
// ═══════════════════════════════════
const darkToggle = document.getElementById("darkToggle");
const darkStatus = document.getElementById("darkStatus");
const darkHostEl = document.getElementById("darkHost");
const darkStrategyRow = document.getElementById("darkStrategy");
const strategySmart = document.getElementById("strategySmart");
const strategyForce = document.getElementById("strategyForce");
const darkDetect = document.getElementById("darkDetect");
const scopeSite = document.getElementById("scopeSite");
const scopeGlobal = document.getElementById("scopeGlobal");

let darkHost = "";
let darkScope = "site"; // "site" or "global"
let darkStrategy = "auto"; // "auto" adapts per page, "force" always inverts

function setDarkControlsDisabled(disabled) {
  darkToggle.disabled = disabled;
  scopeSite.disabled = disabled;
  scopeGlobal.disabled = disabled;
  strategySmart.disabled = disabled;
  strategyForce.disabled = disabled;
}

async function loadDarkMode() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url || !/^https?:/i.test(tab.url)) {
    darkHost = "";
    darkHostEl.textContent = "This page cannot be modified";
    darkDetect.textContent = "Open a normal website to configure Dark Mode.";
    setDarkControlsDisabled(true);
    return;
  }

  setDarkControlsDisabled(false);
  try { darkHost = new URL(tab.url).hostname; } catch { darkHost = ""; }
  darkHostEl.textContent = darkHost ? `Current site: ${darkHost}` : "";

  const siteKey = "darkmode_" + darkHost;
  const modeKey = "darkmode_mode_" + darkHost;
  const data = await chrome.storage.local.get([siteKey, "darkmode_global", modeKey, "darkmode_mode_global"]);

  const siteState = data[siteKey];
  const globalState = data.darkmode_global !== undefined ? Boolean(data.darkmode_global) : true;
  const enabled = darkScope === "global"
    ? globalState
    : (siteState !== undefined ? Boolean(siteState) : globalState);

  const siteMode = data[modeKey];
  const globalMode = data.darkmode_mode_global;
  darkStrategy = darkScope === "global"
    ? (globalMode !== undefined ? globalMode : "auto")
    : (siteMode !== undefined ? siteMode : globalMode !== undefined ? globalMode : "auto");

  darkToggle.checked = enabled;
  updateDarkStatus(enabled);
  updateDarkStrategy();
  updateDarkStrategyVisibility();
  queryDarkDetection();
}

function updateDarkStatus(on) {
  darkStatus.textContent = on ? "ON" : "OFF";
  darkStatus.className = "status " + (on ? "on" : "off");
}

function updateDarkStrategy() {
  strategySmart.classList.toggle("active", darkStrategy !== "force");
  strategyForce.classList.toggle("active", darkStrategy === "force");
}

function updateDarkStrategyVisibility() {
  darkStrategyRow.style.display = darkToggle.checked ? "" : "none";
  if (!darkToggle.checked) darkDetect.textContent = "";
}

async function queryDarkDetection() {
  darkDetect.textContent = "";
  if (!darkToggle.checked || !darkHost) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  let info = null;
  try {
    info = await chrome.tabs.sendMessage(tab.id, { type: "darkmode_query" });
  } catch {
    return;
  }
  if (!info) return;
  if (info.strategy === "force") {
    darkDetect.textContent = "Force invert: SVG filter applied to every page.";
  } else if (info.modeApplied === "native-dark") {
    darkDetect.textContent = "Smart: activated this site's native dark theme.";
  } else if (info.modeApplied === "builtin") {
    darkDetect.textContent = "Smart: built-in dark theme is already active.";
  } else if (info.modeApplied === "dark-islands") {
    darkDetect.textContent = "Smart: already dark — tamed bright embedded cards.";
  } else if (info.pageKind === "dark") {
    darkDetect.textContent = "Smart: already dark — left untouched.";
  } else if (info.pageKind === "mixed") {
    darkDetect.textContent = "Smart: darkened light sections; dark sections & media preserved.";
  } else {
    darkDetect.textContent = "Smart: dynamic dark theme; photos & dark images preserved.";
  }
}

const DARKMODE_SCRIPT_FILES = [
  "darkmode/color.js",
  "darkmode/detect.js",
  "darkmode/media.js",
  "darkmode/css-engine.js",
  "darkmode/engine.js",
];

// Tabs opened before the extension was loaded or reloaded have no live content
// script, so their first message fails; inject the scripts and retry once.
async function sendToContentScript(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
    return true;
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: DARKMODE_SCRIPT_FILES,
      });
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["content.js"],
      });
      await chrome.tabs.sendMessage(tabId, message);
      return true;
    } catch {
      return false;
    }
  }
}

async function applyDark() {
  const enabled = darkToggle.checked;
  updateDarkStatus(enabled);
  updateDarkStrategyVisibility();

  // Save preference
  if (darkScope === "global") {
    await chrome.storage.local.set({ darkmode_global: enabled });
    if (darkHost) {
      await chrome.storage.local.remove("darkmode_" + darkHost);
    }
  } else {
    if (!darkHost) return;
    const siteKey = "darkmode_" + darkHost;
    await chrome.storage.local.set({ [siteKey]: enabled });
  }
  // Send to active tab's content script
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    const applied = await sendToContentScript(tab.id, {
      type: "darkmode_toggle",
      enabled,
      mode: darkStrategy,
    });
    if (!applied) {
      darkDetect.textContent = "Preference saved, but could not apply to this tab. Reload the page to apply.";
      return;
    }
  }
  queryDarkDetection();
}

darkToggle.addEventListener("change", applyDark);

async function applyDarkStrategy() {
  updateDarkStrategy();
  if (!darkHost) return;
  if (darkScope === "global") {
    await chrome.storage.local.set({ darkmode_mode_global: darkStrategy });
    await chrome.storage.local.remove("darkmode_mode_" + darkHost);
  } else {
    const key = "darkmode_mode_" + darkHost;
    await chrome.storage.local.set({ [key]: darkStrategy });
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    const applied = await sendToContentScript(tab.id, {
      type: "darkmode_toggle",
      enabled: darkToggle.checked,
      mode: darkStrategy,
    });
    if (!applied) {
      darkDetect.textContent = "Preference saved, but could not apply to this tab. Reload the page to apply.";
      return;
    }
  }
  queryDarkDetection();
}

strategySmart.addEventListener("click", () => {
  darkStrategy = "auto";
  applyDarkStrategy();
});

strategyForce.addEventListener("click", () => {
  darkStrategy = "force";
  applyDarkStrategy();
});

async function refreshDarkScopeState() {
  if (!darkHost) return;
  const siteKey = "darkmode_" + darkHost;
  const modeKey = "darkmode_mode_" + darkHost;
  const data = await chrome.storage.local.get([siteKey, "darkmode_global", modeKey, "darkmode_mode_global"]);
  const globalState = data.darkmode_global !== undefined ? Boolean(data.darkmode_global) : true;
  const enabled = darkScope === "global"
    ? globalState
    : (data[siteKey] !== undefined ? Boolean(data[siteKey]) : globalState);
  darkToggle.checked = enabled;
  updateDarkStatus(enabled);
  updateDarkStrategyVisibility();

  const globalMode = data.darkmode_mode_global;
  darkStrategy = darkScope === "global"
    ? (globalMode !== undefined ? globalMode : "auto")
    : (data[modeKey] !== undefined ? data[modeKey] : globalMode !== undefined ? globalMode : "auto");
  updateDarkStrategy();
  queryDarkDetection();
}

scopeSite.addEventListener("click", () => {
  darkScope = "site";
  scopeSite.classList.add("active");
  scopeGlobal.classList.remove("active");
  refreshDarkScopeState();
});
scopeGlobal.addEventListener("click", () => {
  darkScope = "global";
  scopeGlobal.classList.add("active");
  scopeSite.classList.remove("active");
  refreshDarkScopeState();
});

// ═══════════════════════════════════
//  Brightness
// ═══════════════════════════════════
const pageDimSlider = document.getElementById("pageDimSlider");
const pageDimValue = document.getElementById("pageDimValue");
const pageDimHost = document.getElementById("pageDimHost");
const pageDimPreview = document.getElementById("pageDimPreview");
const pageDimStatus = document.getElementById("pageDimStatus");
const pageDimReset = document.getElementById("pageDimReset");

let pageDimTab = null;
let pageDimStorageKey = "";
let pageDimApplyTimer = null;

function updatePageDimLabel(brightness) {
  pageDimValue.textContent = `${brightness}%`;
  pageDimPreview.style.setProperty("--dim-overlay", String(1 - brightness / 100));
}

async function loadPageDim() {
  [pageDimTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!pageDimTab?.url || !/^https?:/i.test(pageDimTab.url)) {
    pageDimStorageKey = "";
    pageDimHost.textContent = "This page cannot be modified";
    pageDimSlider.disabled = true;
    pageDimReset.disabled = true;
    pageDimStatus.textContent = "Open a normal website to adjust its brightness.";
    pageDimStatus.className = "volume-status err";
    return;
  }

  const host = new URL(pageDimTab.url).hostname;
  pageDimStorageKey = `page_dim_${host}`;
  pageDimHost.textContent = host;
  pageDimSlider.disabled = false;
  pageDimReset.disabled = false;
  pageDimStatus.textContent = "Saved for this site and applied on future visits.";
  pageDimStatus.className = "volume-status";

  const data = await chrome.storage.local.get([pageDimStorageKey]);
  const brightness = Math.max(20, Math.min(100, Number(data[pageDimStorageKey]) || 100));
  pageDimSlider.value = String(brightness);
  updatePageDimLabel(brightness);
}

async function applyPageDim(brightness) {
  if (!pageDimTab?.id || !pageDimStorageKey) return;
  updatePageDimLabel(brightness);
  await chrome.storage.local.set({ [pageDimStorageKey]: brightness });

  const delivered = await sendToContentScript(pageDimTab.id, {
    type: "page_dim_set",
    brightness,
  });
  if (delivered) {
    pageDimStatus.textContent = brightness === 100
      ? "Normal brightness restored for this site."
      : `This site will stay at ${brightness}% brightness.`;
    pageDimStatus.className = "volume-status ok";
  } else {
    pageDimStatus.textContent = "Reload this tab after updating the extension, then try again.";
    pageDimStatus.className = "volume-status err";
  }
}

pageDimSlider.addEventListener("input", () => {
  const brightness = Number(pageDimSlider.value);
  updatePageDimLabel(brightness);
  clearTimeout(pageDimApplyTimer);
  pageDimApplyTimer = setTimeout(() => applyPageDim(brightness), 50);
});

pageDimReset.addEventListener("click", () => {
  clearTimeout(pageDimApplyTimer);
  pageDimApplyTimer = null;
  pageDimSlider.value = "100";
  applyPageDim(100);
});

// ═══════════════════════════════════
//  X Dim Mode
// ═══════════════════════════════════
const xdimToggle = document.getElementById("xdimToggle");
const xdimStatus = document.getElementById("xdimStatus");
const xdimPreview = document.getElementById("xdimPreview");
const xdimHueSlider = document.getElementById("xdimHueSlider");
const xdimHueVal = document.getElementById("xdimHueVal");
const xdimCustomHueSection = document.getElementById("xdimCustomHueSection");
const xdimDots = document.querySelectorAll(".xdim-dot");

const XDIM_THEMES = {
  dim:   { hue: 210, sat: 34 },
  slate: { hue: 210, sat: 8  },
  jade:  { hue: 150, sat: 34 },
  plum:  { hue: 270, sat: 34 },
  dusk:  { hue: 330, sat: 34 },
  ember: { hue: 25,  sat: 34 },
};

let xdimTheme = "dim";
let xdimCustomHue = 210;

async function loadXDim() {
  const data = await chrome.storage.local.get(["xdim_enabled", "xdim_theme", "xdim_customHue"]);
  const enabled = data.xdim_enabled || false;
  xdimTheme = data.xdim_theme || "dim";
  xdimCustomHue = data.xdim_customHue ?? 210;

  xdimToggle.checked = enabled;
  xdimHueSlider.value = xdimCustomHue;
  xdimHueVal.textContent = xdimCustomHue + "°";

  updateXDimStatus(enabled);
  updateXDimThemeDots();
  updateXDimPreview();
}

function updateXDimStatus(on) {
  xdimStatus.textContent = on ? "ON" : "OFF";
  xdimStatus.className = "status " + (on ? "on" : "off");
}

function updateXDimThemeDots() {
  xdimDots.forEach((dot) => {
    const active = dot.dataset.theme === xdimTheme;
    dot.classList.toggle("active", active);
    dot.setAttribute("aria-checked", String(active));
  });
  xdimCustomHueSection.classList.toggle("show", xdimTheme === "custom");
}

function getXDimHueSat() {
  if (xdimTheme === "custom") return { hue: xdimCustomHue, sat: 34 };
  return XDIM_THEMES[xdimTheme] || XDIM_THEMES.dim;
}

function updateXDimPreview() {
  const { hue: h, sat: s } = getXDimHueSat();
  const bSat = Math.round(s * 0.47);
  const bar = xdimPreview.querySelector(".xdim-preview-bar");
  const tweet = xdimPreview.querySelector(".xdim-preview-tweet");
  bar.style.background = `hsl(${h}, ${s}%, 16%)`;
  bar.style.color = `hsl(${h}, ${Math.round(s * 0.32)}%, 60%)`;
  tweet.style.background = `hsl(${h}, ${s}%, 13%)`;
  tweet.style.color = `hsl(${h}, ${Math.round(s * 0.32)}%, 60%)`;
  tweet.style.borderColor = `hsl(${h}, ${bSat}%, 26%)`;
}

xdimToggle.addEventListener("change", async () => {
  const enabled = xdimToggle.checked;
  updateXDimStatus(enabled);
  await chrome.storage.local.set({ xdim_enabled: enabled });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    chrome.tabs.sendMessage(tab.id, { type: "xdim_toggle", enabled }).catch(() => {});
  }
});

xdimDots.forEach((dot) => {
  dot.addEventListener("click", async () => {
    xdimTheme = dot.dataset.theme;
    updateXDimThemeDots();
    updateXDimPreview();
    await chrome.storage.local.set({ xdim_theme: xdimTheme });
  });
});

xdimHueSlider.addEventListener("input", () => {
  xdimCustomHue = parseInt(xdimHueSlider.value);
  xdimHueVal.textContent = xdimCustomHue + "°";
  updateXDimPreview();
});
xdimHueSlider.addEventListener("change", async () => {
  xdimCustomHue = parseInt(xdimHueSlider.value);
  await chrome.storage.local.set({ xdim_customHue: xdimCustomHue });
});

// ═══════════════════════════════════
//  Live CSS Editor
// ═══════════════════════════════════
const livecssHostEl = document.getElementById("livecssHost");
const livecssEditor = document.getElementById("livecssEditor");
const livecssSave = document.getElementById("livecssSave");
const livecssClear = document.getElementById("livecssClear");
const livecssStatus = document.getElementById("livecssStatus");

let livecssHost = "";
const livecssDrafts = new Map();

function setLiveCssStatus(text = "") {
  if (livecssStatus) livecssStatus.textContent = text;
}

async function loadLiveCSS() {
  let tab = null;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch {
    tab = null;
  }
  if (!tab || !tab.url) {
    livecssHost = "";
    livecssHostEl.textContent = "No accessible page";
    livecssEditor.value = "";
    setLiveCssStatus("");
    return;
  }

  try { livecssHost = new URL(tab.url).hostname; } catch { livecssHost = ""; }
  livecssHostEl.textContent = livecssHost ? `Editing CSS for: ${livecssHost}` : "No accessible page";

  if (livecssDrafts.has(livecssHost)) {
    livecssEditor.value = livecssDrafts.get(livecssHost);
    setLiveCssStatus("Unsaved draft");
    return;
  }

  const key = "livecss_" + livecssHost;
  const data = await chrome.storage.local.get([key]);
  livecssEditor.value = data[key] || "";
  setLiveCssStatus(livecssEditor.value ? "Saved" : "");
}

// Live preview as user types (keep dirty draft across tab/panel switches)
livecssEditor.addEventListener("input", async () => {
  if (livecssHost) livecssDrafts.set(livecssHost, livecssEditor.value);
  setLiveCssStatus("Unsaved draft");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    chrome.tabs.sendMessage(tab.id, { type: "livecss_update", css: livecssEditor.value }).catch(() => {
      setLiveCssStatus("Unsaved draft (reload tab for live preview)");
    });
  }
});

livecssSave.addEventListener("click", async () => {
  const key = "livecss_" + livecssHost;
  try {
    await chrome.storage.local.set({ [key]: livecssEditor.value });
    livecssDrafts.delete(livecssHost);
    setLiveCssStatus("Saved");
    livecssSave.textContent = "Saved!";
    setTimeout(() => { livecssSave.textContent = "Save"; }, 1500);
  } catch (err) {
    setLiveCssStatus(`Save failed: ${err?.message || "storage error"}`);
  }
});

livecssClear.addEventListener("click", async () => {
  livecssEditor.value = "";
  livecssDrafts.delete(livecssHost);
  const key = "livecss_" + livecssHost;
  try {
    await chrome.storage.local.remove(key);
    setLiveCssStatus("Cleared");
  } catch (err) {
    setLiveCssStatus(`Clear failed: ${err?.message || "storage error"}`);
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    chrome.tabs.sendMessage(tab.id, { type: "livecss_update", css: "" }).catch(() => {});
  }
});

// ═══════════════════════════════════
//  YouTube Unhook
// ═══════════════════════════════════
const unhookToggle = document.getElementById("unhookToggle");
const unhookStatus = document.getElementById("unhookStatus");

async function loadUnhook() {
  const data = await chrome.storage.local.get(["unhook_enabled"]);
  const enabled = data.unhook_enabled !== false;
  unhookToggle.checked = enabled;
  updateUnhookUI(enabled);
}

function updateUnhookUI(on) {
  unhookStatus.textContent = on ? "ON" : "OFF";
  unhookStatus.className = "status " + (on ? "on" : "off");
}

unhookToggle.addEventListener("change", async () => {
  const enabled = unhookToggle.checked;
  updateUnhookUI(enabled);
  await chrome.storage.local.set({ unhook_enabled: enabled });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    chrome.tabs.sendMessage(tab.id, { type: "unhook_toggle", enabled }).catch(() => {});
  }
});

// ═══════════════════════════════════
//  YouTube Ambient Light
// ═══════════════════════════════════
const ambientToggle = document.getElementById("ambientToggle");
const ambientSliders = document.getElementById("ambientSliders");
const ambientRemoveBars = document.getElementById("ambientRemoveBars");
const ambientReset = document.getElementById("ambientReset");
const ambientRanges = ambientSliders.querySelectorAll('input[type="range"]');

const AMBIENT_DEFAULTS = {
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

let ambientSettings = { ...AMBIENT_DEFAULTS };
let ambientSaveTimer = null;

function renderAmbient() {
  ambientToggle.checked = ambientSettings.enabled;
  ambientSliders.classList.toggle("off", !ambientSettings.enabled);
  ambientRemoveBars.checked = ambientSettings.removeBars;
  ambientRanges.forEach((range) => {
    range.value = String(ambientSettings[range.dataset.key]);
    const label = range.nextElementSibling;
    label.textContent = `${range.value}${label.dataset.unit}`;
  });
}

function saveAmbient(delay = 0) {
  clearTimeout(ambientSaveTimer);
  ambientSaveTimer = setTimeout(() => {
    chrome.storage.local.set({ ambient_settings: ambientSettings }).catch(() => {});
  }, delay);
}

async function loadAmbient() {
  const data = await chrome.storage.local.get(["ambient_settings"]);
  ambientSettings = { ...AMBIENT_DEFAULTS, ...(data.ambient_settings || {}) };
  renderAmbient();
}

ambientToggle.addEventListener("change", () => {
  ambientSettings.enabled = ambientToggle.checked;
  renderAmbient();
  saveAmbient();
});

ambientRemoveBars.addEventListener("change", () => {
  ambientSettings.removeBars = ambientRemoveBars.checked;
  saveAmbient();
});

ambientRanges.forEach((range) => {
  range.addEventListener("input", () => {
    ambientSettings[range.dataset.key] = Number(range.value);
    renderAmbient();
    saveAmbient(60);
  });
});

ambientReset.addEventListener("click", () => {
  ambientSettings = { ...AMBIENT_DEFAULTS };
  renderAmbient();
  saveAmbient();
});

// ═══════════════════════════════════
//  X Unhook
// ═══════════════════════════════════
const xunhookToggle = document.getElementById("xunhookToggle");
const xunhookStatus = document.getElementById("xunhookStatus");

async function loadXUnhook() {
  const data = await chrome.storage.local.get(["xunhook_enabled"]);
  const enabled = data.xunhook_enabled !== false;
  xunhookToggle.checked = enabled;
  updateXUnhookUI(enabled);
}

function updateXUnhookUI(on) {
  xunhookStatus.textContent = on ? "ON" : "OFF";
  xunhookStatus.className = "status " + (on ? "on" : "off");
}

xunhookToggle.addEventListener("change", async () => {
  const enabled = xunhookToggle.checked;
  updateXUnhookUI(enabled);
  await chrome.storage.local.set({ xunhook_enabled: enabled });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    chrome.tabs.sendMessage(tab.id, { type: "xunhook_toggle", enabled }).catch(() => {});
  }
});

// ═══════════════════════════════════
//  JavaScript Toggle
// ═══════════════════════════════════
const jsToggle = document.getElementById("jsToggle");
const jsStatus = document.getElementById("jsStatus");
const jsIndicator = document.getElementById("jsIndicator");
const jsHostLabel = document.getElementById("jsHostLabel");

let jsHost = "";
let jsActiveTabUrl = "";
let jsLastEnabled = true;

function parseHttpTabUrl(tab) {
  try {
    const url = new URL(tab?.url || "");
    if (url.protocol === "http:" || url.protocol === "https:") return url;
  } catch {}
  return null;
}

function hasJsContentSettingsApi() {
  return Boolean(
    chrome.contentSettings &&
    chrome.contentSettings.javascript &&
    typeof chrome.contentSettings.javascript.get === "function" &&
    typeof chrome.contentSettings.javascript.set === "function"
  );
}

function formatExtensionError(err) {
  const message = err?.message || String(err || "");
  return message || "blocked by browser policy";
}

function showJsUnavailable(message) {
  jsToggle.disabled = true;
  jsToggle.checked = false;
  jsToggle.title = message;
  updateJsUI(false, "UNAVAILABLE");
  jsHostLabel.textContent = message;
}

function jsPatternsForHost(host) {
  return [`https://${host}/*`, `http://${host}/*`];
}

async function loadJsToggle() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabUrl = parseHttpTabUrl(tab);

  jsHost = tabUrl?.hostname || "";
  jsActiveTabUrl = tabUrl?.href || "";

  if (!tabUrl || !jsHost) {
    showJsUnavailable("Open an http:// or https:// page to use the JS toggle");
    return;
  }

  jsHostLabel.textContent = jsHost;
  jsToggle.title = "";

  if (!hasJsContentSettingsApi()) {
    showJsUnavailable(`${jsHost} (JS toggle unsupported in this browser/profile)`);
    return;
  }

  try {
    const details = await chrome.contentSettings.javascript.get({ primaryUrl: jsActiveTabUrl });
    const enabled = details?.setting !== "block";
    const managed = details?.source === "policy";

    jsToggle.checked = enabled;
    jsToggle.disabled = managed;
    jsToggle.title = managed ? "This JavaScript setting is managed by your organization" : "";
    jsHostLabel.textContent = managed ? `${jsHost} (managed by organization)` : jsHost;
    jsLastEnabled = enabled;
    updateJsUI(enabled);
  } catch (err) {
    showJsUnavailable(`${jsHost} (${formatExtensionError(err)})`);
  }
}

function updateJsUI(enabled, label) {
  jsStatus.textContent = label || (enabled ? "ENABLED" : "DISABLED");
  jsStatus.className = "status " + (enabled ? "on" : "off");
  jsIndicator.className = "indicator " + (enabled ? "on" : "off");
}

jsToggle.addEventListener("change", async () => {
  const enabled = jsToggle.checked;
  updateJsUI(enabled);

  if (!jsHost || !hasJsContentSettingsApi()) {
    await loadJsToggle();
    return;
  }

  jsToggle.disabled = true;

  try {
    for (const primaryPattern of jsPatternsForHost(jsHost)) {
      await chrome.contentSettings.javascript.set({
        primaryPattern,
        setting: enabled ? "allow" : "block",
      });
    }

    jsLastEnabled = enabled;

    // Reload the tab so the change takes effect.
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab) await chrome.tabs.reload(tab.id);
    jsToggle.disabled = false;
  } catch (err) {
    const errMsg = formatExtensionError(err);
    let actualEnabled = jsLastEnabled;
    let managed = false;
    try {
      const details = await chrome.contentSettings.javascript.get({ primaryUrl: jsActiveTabUrl });
      if (details) {
        actualEnabled = details.setting !== "block";
        managed = details.source === "policy";
      }
    } catch {}
    jsLastEnabled = actualEnabled;
    jsToggle.checked = actualEnabled;
    jsToggle.disabled = managed;
    jsToggle.title = managed
      ? "This JavaScript setting is managed by your organization"
      : "Failed to update JavaScript setting — click to retry";
    jsHostLabel.textContent = managed
      ? `${jsHost} (managed by organization)`
      : `${jsHost} (error: ${errMsg})`;
    updateJsUI(actualEnabled, managed ? "MANAGED" : "ERROR");
  }
});

// ═══════════════════════════════════
//  Volume Booster
// ═══════════════════════════════════
const volumeSlider = document.getElementById("volumeSlider");
const volumeValue = document.getElementById("volumeValue");
const volumeHost = document.getElementById("volumeHost");
const volumeStatus = document.getElementById("volumeStatus");
const volumeReset = document.getElementById("volumeReset");

let volumeTab = null;
let volumeStorageKey = "";
let volumeApplyTimer = null;
let volumeApplySeq = 0;

function updateVolumeLabel(percent) {
  volumeValue.textContent = `${percent}%`;
}

function showVolumeStatus(message, kind = "") {
  volumeStatus.textContent = message;
  volumeStatus.className = `volume-status${kind ? ` ${kind}` : ""}`;
}

async function loadVolume() {
  [volumeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!volumeTab?.url || !/^https?:/i.test(volumeTab.url)) {
    volumeStorageKey = "";
    volumeHost.textContent = "This page cannot be modified";
    volumeSlider.disabled = true;
    volumeReset.disabled = true;
    showVolumeStatus("Open a normal website with audio or video.", "err");
    return;
  }

  const host = new URL(volumeTab.url).hostname;
  volumeStorageKey = `volume_boost_${host}`;
  volumeHost.textContent = host;
  volumeSlider.disabled = false;
  volumeReset.disabled = false;

  const data = await chrome.storage.local.get([volumeStorageKey]);
  const percent = Math.max(100, Math.min(500, Number(data[volumeStorageKey]) || 100));
  volumeSlider.value = String(percent);
  updateVolumeLabel(percent);
  await applyVolume(percent, false);
}

async function applyVolume(percent, persist = true) {
  if (!volumeTab?.id || !volumeStorageKey) return;
  const seq = ++volumeApplySeq;
  updateVolumeLabel(percent);

  if (persist) {
    await chrome.storage.local.set({ [volumeStorageKey]: percent });
    if (seq !== volumeApplySeq) return;
  }

  try {
    const captureResult = await chrome.runtime.sendMessage({
      type: "volume_capture_set",
      tabId: volumeTab.id,
      percent,
    });
    if (seq !== volumeApplySeq) return;

    if (captureResult?.supported) {
      if (captureResult.error) {
        showVolumeStatus(captureResult.error, "err");
      } else if (percent === 100) {
        showVolumeStatus("Normal volume for this tab.", "ok");
      } else if (captureResult.active) {
        showVolumeStatus(`Brave Origin tab audio boosted to ${percent}%.`, "ok");
      } else {
        showVolumeStatus("Could not start tab-audio capture.", "err");
      }
      return;
    }

    const result = await chrome.tabs.sendMessage(volumeTab.id, {
      type: "volume_set",
      percent,
    });
    if (seq !== volumeApplySeq) return;

    if (!result?.ok) {
      showVolumeStatus(result?.error || "Could not process media on this page.", "err");
      return;
    }

    if (percent === 100) {
      showVolumeStatus("Normal volume for this site.", "ok");
    } else if (result.mediaCount === 0) {
      showVolumeStatus("Ready—start audio or video on this page.");
    } else {
      const noun = result.mediaCount === 1 ? "media element" : "media elements";
      showVolumeStatus(`Applied to ${result.boostedCount}/${result.mediaCount} ${noun}.`, "ok");
    }
  } catch (err) {
    if (seq !== volumeApplySeq) return;
    showVolumeStatus(
      "Reload this tab after installing the extension, then try again.",
      "err",
    );
  }
}

volumeSlider.addEventListener("input", () => {
  const percent = Number(volumeSlider.value);
  updateVolumeLabel(percent);
  clearTimeout(volumeApplyTimer);
  volumeApplyTimer = setTimeout(() => applyVolume(percent), 80);
});

volumeReset.addEventListener("click", () => {
  clearTimeout(volumeApplyTimer);
  volumeSlider.value = "100";
  applyVolume(100);
});

// ═══════════════════════════════════
//  Picture-in-Picture
// ═══════════════════════════════════
const pipBtn = document.getElementById("pipBtn");
const pipLabel = document.getElementById("pipLabel");
const pipStatus = document.getElementById("pipStatus");

pipBtn.addEventListener("click", enterPiP);

function setPiPActive(active) {
  pipBtn.classList.toggle("active", Boolean(active));
  pipBtn.setAttribute("aria-pressed", String(Boolean(active)));
}

async function enterPiP() {
  pipStatus.textContent = "";
  pipStatus.className = "pip-status";

  let tab = null;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (err) {
    setPiPActive(false);
    pipStatus.textContent = err?.message || "No active tab";
    pipStatus.className = "pip-status err";
    return;
  }
  if (!tab) {
    setPiPActive(false);
    pipStatus.textContent = "No active tab";
    pipStatus.className = "pip-status err";
    return;
  }

  try {
    const result = await chrome.runtime.sendMessage({ type: "pip", tabId: tab.id });
    if (!result) {
      setPiPActive(false);
      pipStatus.textContent = "Could not access page";
      pipStatus.className = "pip-status err";
    } else if (result.error) {
      setPiPActive(Boolean(result.active));
      pipStatus.textContent = result.error;
      pipStatus.className = "pip-status err";
    } else if (result.action === "entered") {
      pipStatus.textContent = "Video in Picture-in-Picture";
      pipStatus.className = "pip-status ok";
      setPiPActive(true);
    } else if (result.action === "exited") {
      pipStatus.textContent = "Exited Picture-in-Picture";
      pipStatus.className = "pip-status ok";
      setPiPActive(false);
    }
  } catch (err) {
    setPiPActive(false);
    pipStatus.textContent = err.message;
    pipStatus.className = "pip-status err";
  }
}

// ═══════════════════════════════════
//  JSON Formatter
// ═══════════════════════════════════
const jsonformatToggle = document.getElementById("jsonformatToggle");
const jsonformatStatus = document.getElementById("jsonformatStatus");

async function loadJsonFormat() {
  const data = await chrome.storage.local.get(["jsonformat_enabled"]);
  const enabled = data.jsonformat_enabled !== false;
  jsonformatToggle.checked = enabled;
  updateJsonFormatUI(enabled);
}

function updateJsonFormatUI(on) {
  jsonformatStatus.textContent = on ? "ON" : "OFF";
  jsonformatStatus.className = "status " + (on ? "on" : "off");
}

jsonformatToggle.addEventListener("change", async () => {
  const enabled = jsonformatToggle.checked;
  updateJsonFormatUI(enabled);
  await chrome.storage.local.set({ jsonformat_enabled: enabled });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    chrome.tabs.sendMessage(tab.id, { type: "jsonformat_toggle", enabled }).catch(() => {});
  }
});

// ═══════════════════════════════════
//  Helpers
// ═══════════════════════════════════
function esc(s) {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}
function escA(s) {
  return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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
