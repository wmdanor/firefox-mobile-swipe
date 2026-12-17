# Security Assessment

This document describes the permission model, attack surface, defensive controls, and remaining trust dependencies of **Firefox Mobile Swipe**.

## 1. Permissions & Manifest Posture

| Manifest Field | Value | Rationale |
| --- | --- | --- |
| `manifest_version` | `3` | Current WebExtension security model; supported on Firefox for Android 127+. |
| `permissions` | *(omitted / none)* | Zero WebExtension API permissions requested (no `tabs`, `storage`, `scripting`, `cookies`, `webRequest`, etc.). |
| `host_permissions` | *(omitted / none)* | No background or cross-origin network privileges. |
| `content_scripts.matches` | `http://*/*`, `https://*/*` | Minimum match scope required to detect touch gestures on standard web pages. Excludes `file://`, `ftp://`, and privileged browser origins. |
| `content_scripts.all_frames` | `false` | Runs only in the top-level document, never inside third-party iframes. |
| `background` | *(omitted / none)* | Navigation uses `window.history.back()` / `window.history.forward()` directly; no background script or service worker is needed. |
| `browser_specific_settings.gecko.data_collection_permissions` | `{ "required": ["none"] }` | Explicitly declares zero data collection to Firefox and AMO. |
| `browser_specific_settings.gecko.update_url` | *(omitted / none)* | Disables external self-update checks; updates occur only when the user manually installs a newly signed `.xpi`. |

## 2. Threat Model & Attack Surface

### What the Extension Can Access
Because the extension injects `content.js` into `http://*/*` and `https://*/*` top-level documents, the content script technically executes with DOM read/write access to visited web pages. This is an unavoidable requirement of any WebExtension that listens for touch gestures and renders an on-page visual indicator.

### How the Implementation Minimizes Risk
- **No network or storage APIs**: `content.js` makes zero network requests (`fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`), accesses zero cookies or `localStorage`/`indexedDB`/`browser.storage`, and never reads page text, form values, or URLs.
- **No dynamic code execution or HTML parsing**: Never uses `eval`, `Function`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, or `document.write`. All indicator DOM and SVG elements are created via `document.createElement`, `document.createElementNS`, and `textContent`.
- **UI isolation via closed Shadow DOM**: The directional indicator is mounted inside a `closed` Shadow DOM (`attachShadow({ mode: "closed" })`) with `all: initial` CSS isolation. Page scripts cannot inspect or manipulate the indicator's internal DOM, and page stylesheets cannot alter its styling or trigger clickjacking/UI spoofing through it (`pointer-events: none`).
- **Gecko Xray vision & isolated world**: Firefox runs content scripts in an isolated JavaScript compartment with Xray wrappers around DOM objects, preventing hostile page scripts from poisoning built-in prototypes (`Array`, `Object`, `History.prototype.back`, etc.) as observed by `content.js`.
- **Single-file auditability**: The entire runtime logic lives in a single unminified, zero-dependency vanilla JavaScript file (`extension/content.js`), making full line-by-line review straightforward before packaging or signing.

### Potential Malicious-Page Edge Cases
- A hostile page could intentionally call `event.preventDefault()` on `touchstart`/`touchmove` or set `touch-action: none` to suppress the swipe gesture on its own origin (denial of convenience only; Firefox's native toolbar Back/Forward buttons and Android's system Back gesture remain unaffected).
- A hostile page could remove the indicator host `<div>` from `document.documentElement`; `ensureIndicator()` safely re-creates it if `indicatorHost.isConnected` is false, and navigation does not depend on the indicator DOM.

## 3. Remaining Trust Dependencies

Eliminating third-party npm packages, build pipelines, and third-party extension authors removes the largest supply-chain vectors, but the following trust dependencies remain:

1. **Mozilla Add-ons (AMO) Signing Infrastructure**: Stable Firefox for Android enforces Mozilla cryptographic signatures on installed `.xpi` files. Submitting an unlisted `.xpi` to AMO trusts Mozilla's signing service to sign your uploaded archive faithfully without modification. You can verify the signed `.xpi` after download by unzipping it and diffing `manifest.json`, `content.js`, and `icons/icon.svg` against your local source (only `META-INF/` signature files should be added).
2. **Firefox for Android / Gecko Runtime**: Trusts Firefox's WebExtension sandbox, Xray vision isolation, and `window.history` implementation.
3. **Android OS & Device Security**: Trusts the Android OS touch input pipeline, filesystem integrity when transferring the `.xpi`, and local device security.
4. **Local Packaging Environment**: Trusts your local OS, `zip` utility, and git checkout when assembling the `.xpi` prior to signing.
