# 🚀 SuperLevels Privacy Fork

A compact, open-source browser extension that replaces several separate privacy and focus tools with one auditable package.

This fork targets Firefox, Brave, Chromium, and Microsoft Edge.

## Privacy Hardening

- Removed music recognition, ACRCloud upload code, and stored ACR credentials (`tabCapture` is retained only for local Chromium Volume Booster audio processing; nothing leaves the browser).
- Removed Tab Cleaner runtime/UI and clears stale Tab Cleaner storage keys on install/startup.
- Removed Google Search/Images injections, including Google Maps links and View Image.
- Limited page access to `http://*/*` and `https://*/*` instead of `<all_urls>`.
- Redacted redirect query-string values before showing or copying redirect chains.
- Separated page injections into a modular dark mode engine (`darkmode/`, all frames) and one guarded top-frame content script (`content.js`).

## Features

- 🍪 Cookie Editor: view, edit, add, delete, and export cookies for the current site.
- 🔀 Redirect Tracer: inspect redacted redirect chains for the active tab.
- 🌙 Dark Mode: on by default, powered by a zero-dependency dynamic dark theme engine (`darkmode/`). Activates a site's native `@media (prefers-color-scheme: dark)` theme when verified readable, leaves already-dark pages (including CSS Color 4 `oklch()`, `color-scheme: dark`, dark gradients, and dark Shadow DOM) untouched, and transforms light and mixed pages in OKLCH with APCA/WCAG contrast floors using a prepended `@layer superlevels-base` default layer so Tailwind v4 and other `@layer` rules keep dark navbars, code blocks, brand buttons, `position: fixed` layouts, and iframes intact. Classifies images, canvases, and inline SVGs — and neutralizes darkening `mix-blend-mode`/`background-blend-mode` (`darken`, `multiply`, `color-burn`) — so already-dark images, photos, product shots, and QR codes stay intact while dark-on-transparent logos and white-background line diagrams darken cleanly. Per-site or global overrides, with a Force invert fallback.
- ☀ Brightness: reduce any site's brightness from 100% down to 20% without enabling Dark Mode, saved per site.
- 𝕏 X Theme: custom dim palettes for X/Twitter.
- 𝕏 X Unhook: hide X/Twitter sidebar panels and Explore links.
- ⚡ JS Toggle: disable JavaScript per site where the browser exposes `contentSettings.javascript`.
- 🎨 Live CSS Editor: per-domain custom CSS with live preview.
- 📺 YouTube Unhook: hide recommendations, Shorts shelves, sidebar suggestions, and end screens.
- ✨ YouTube Ambient Light: continue the video past the player by mirroring its edges outward, sharp near the picture and softly blurred further out (default, theater, and fullscreen), with intensity, outer blur, spread, edge size, detail, saturation, brightness, video size, framerate cap, and automatic black-bar removal. Rendered locally from a tiny canvas; nothing leaves the page.
- 🖼 Picture-in-Picture: pop the largest video on the current tab into PiP.
- `{}` JSON Formatter: format pure JSON response pages with highlighting and collapsible sections.
- 🔊 Volume Booster: amplify audio and video from 100–500%, saved per site. Brave Origin/Chromium captures the tab's final audio output for DRM-friendly processing; Firefox uses the Web Audio API on page media.

## Install

### Brave / Chromium / Microsoft Edge

1. Download or clone this repo.
2. Open your browser's extensions page:
   - Brave: `brave://extensions/`
   - Microsoft Edge: `edge://extensions/`
   - Chrome / Chromium: `chrome://extensions/`
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the `superlevels` folder.

In managed Microsoft Edge profiles, your organization can block unpacked extensions, force extension allowlists, or lock the JavaScript content setting. When that happens, the extension reports the blocked/managed state instead of failing silently.

### Firefox

1. Open Firefox and go to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...**.
3. Select `manifest.json` from this folder.

Firefox 140 or newer is supported through an MV3 background-script fallback. The JS toggle may be unavailable because Firefox does not expose Chromium's `contentSettings.javascript` API, and Firefox's built-in JSON viewer (`devtools.jsonview.enabled`) handles `application/json` responses unless disabled.

After loading the extension, reload any already-open media tab before using Volume Booster. Some DRM-protected or cross-origin media can reject Web Audio processing; Superlevels reports that failure instead of silently changing the player.

On Brave Origin/Chromium 116 or newer, Volume Booster uses `tabCapture` and an offscreen audio graph. Captured tab audio is connected back to the default output so playback continues after the popup closes. Setting the slider to 100% stops capture and restores normal tab playback.

## Testing

Run the zero-dependency unit test suite with Node 20+:

```sh
node --test tests/*.test.mjs
```

## Audit Notes

- No analytics, tracking, or network phone-home.
- Settings stay local in `chrome.storage.local`; dark mode never caches visited hostnames on disk.
- Cross-origin stylesheet and image analysis runs in the background worker with `credentials: "omit"`, `referrerPolicy: "no-referrer"`, size caps, and private-network SSRF checks.
- Redirect tracing strips usernames, passwords, hashes, and query-string values before display/copy.
- Source is intentionally small enough to review directly.

## License

MIT
