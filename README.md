# Firefox Mobile Swipe

A minimal, security-focused Firefox for Android WebExtension that replicates Chromium-style horizontal edge-swipe navigation using vanilla JavaScript, HTML, and CSS with zero external dependencies and no build step.

## Features

- **Swipe right from the left edge** to navigate back (`window.history.back()`).
- **Swipe left from the right edge** to navigate forward (`window.history.forward()`).
- **Smooth directional indicator** rendered inside a closed Shadow DOM that follows gesture progress and highlights when armed.
- **Reversal cancellation**: pulling back toward the starting edge before releasing cancels navigation cleanly.
- **Conflict avoidance**: yields to vertical scrolling, horizontally scrollable containers (LTR and RTL), JS/CSS carousels (`touch-action`), `<input type="range">`, focused text inputs, active text selection, pinch-to-zoom, and multitouch.
- **Zero dependencies, zero build system, zero telemetry**: only three small plain-text files inside `extension/`.

## Repository Layout

```text
extension/
├── manifest.json     # Manifest V3, zero API permissions, gecko_android support
├── content.js        # Gesture state machine, conflict detection, and Shadow DOM indicator
└── icons/
    └── icon.svg      # Plain-text SVG extension icon
README.md             # Setup, configuration, packaging, signing, and installation
SECURITY.md           # Security assessment, permissions, attack surface, trust model
TESTING.md            # Manual testing checklist for gesture conflicts and edge cases
```

## Configuration

All gesture thresholds and activation areas are defined in the `CONFIG` object at the top of `extension/content.js`:

| Constant | Default | Purpose |
| --- | --- | --- |
| `EDGE_INSET_PX` | `0` | Inner offset from the screen edge before the activation band starts (CSS px). Raise to e.g. `24` to explicitly exclude Android's OS gesture strip. |
| `EDGE_ZONE_WIDTH_PX` | `72` | Width of the left/right activation band (CSS px). |
| `TOP_EXCLUDED_PX` | `0` | Optional excluded band at the top of the viewport (CSS px). |
| `BOTTOM_EXCLUDED_PX` | `0` | Optional excluded band at the bottom of the viewport (CSS px). |
| `PRELOCK_PREVENT_PX` | `4` | Early horizontal travel threshold to prevent browser scroll takeover before lock-in. |
| `LOCK_DISTANCE_PX` | `10` | Horizontal travel before locking into a swipe and showing the indicator. |
| `TRIGGER_DISTANCE_PX` | `100` | Horizontal travel required to arm navigation. |
| `MAX_VISUAL_TRAVEL_PX` | `64` | Maximum horizontal slide distance of the indicator pill (with rubber-band resistance beyond trigger). |
| `PAGE_SLIDE_MAX_PX` | `48` | Maximum horizontal shift of the page during an active swipe (CSS px; set `0` to disable). |
| `DIRECTION_RATIO` | `1.5` | Required `\|dx\| / \|dy\|` ratio to lock horizontally instead of scrolling vertically. |
| `VERTICAL_CANCEL_PX` | `10` | Vertical drift before lock-in that aborts the gesture immediately. |
| `REVERSE_CANCEL_PX` | `28` | Pull-back distance from peak travel that cancels an armed gesture before release. |
| `MAX_VIEWPORT_SCALE` | `1.05` | Disables edge swipe when `visualViewport.scale` exceeds this value (pinch-zoomed). |
| `INDICATOR_SIZE_PX` | `36` | Diameter of the circular directional indicator pill (CSS px). |
| `HAPTIC_MS` | `10` | Subtle vibration duration when crossing the armed threshold (ms; set `0` to disable). |
| `RETRACT_DURATION_MS` | `180` | Retract animation duration on cancel/release (ms). |

## Android System Gestures & Firefox API Limitations

- **Android Gesture Navigation**: Android 10+ claims a thin strip (~16–32 dp) along both screen edges for the system Back gesture. WebExtensions cannot call Android's native `setSystemGestureExclusionRects` API.
  - With **Android Gesture Navigation** enabled, start your swipe slightly inward from the physical screen bezel (within the 72 px activation band), or lower Android's *Back sensitivity* in **Settings -> System -> Navigation mode -> Gesture navigation**.
  - If Android's OS gesture intercepts a touch mid-drag, Firefox fires `touchcancel` and this extension aborts cleanly without navigating.
  - With **Android 3-button navigation**, the entire edge from `0 px` is conflict-free.
- **Restricted browser pages**: Firefox blocks content scripts on privileged and protected pages (`about:*`, `moz-extension:*`, `view-source:*`, the built-in PDF viewer, and `addons.mozilla.org`). Edge-swipe navigation cannot run on those pages.
- **History availability**: Standard WebExtensions in Firefox cannot reliably query whether a back or forward session-history entry exists before navigating. Triggering a swipe at the start or end of a tab's history is a safe no-op.
- **Minimum Firefox version**: `manifest.json` declares `data_collection_permissions: { "required": ["none"] }` (required by AMO for new submissions since November 2025), targeting Firefox Desktop 140+ and Firefox for Android 142+.

## Development & Testing

No Node.js packages or build tools are required.

### 1. Quick Desktop Testing (Touch Simulation)

1. Open desktop Firefox and navigate to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select `extension/manifest.json`.
3. Open any `http://` or `https://` page, open DevTools (`F12`), and toggle **Responsive Design Mode** (`Ctrl+Shift+M`) with **Touch Simulation** enabled.
4. Click and drag horizontally from the left or right edge to verify the gesture and indicator.

### 2. Live Testing on Firefox for Android (USB Debugging)

1. On your Android device, enable **Developer options** and **USB debugging**.
2. In Firefox for Android, open **Settings -> Remote debugging via USB** and enable it.
3. Connect the phone to your computer via USB and confirm the device is visible with `adb devices`.
4. In desktop Firefox, open `about:debugging`, enable **USB Devices**, and click **Connect** next to your Android device.
5. On the connected device runtime page, click **Load Temporary Add-on…** (or inspect tabs directly while testing a signed `.xpi`) to test on real touch hardware.

See [TESTING.md](TESTING.md) for the full manual verification checklist.

## Packaging

Create an `.xpi` archive containing only the contents of `extension/` (with `manifest.json` at the root of the archive):

```bash
(cd extension && zip -r -FS ../firefox-mobile-swipe.xpi manifest.json content.js icons/icon.svg)
```

Verify the archive contents before signing:

```bash
unzip -l firefox-mobile-swipe.xpi
```

Only `manifest.json`, `content.js`, and `icons/icon.svg` should appear.

## Mozilla Unlisted Signing (Self-Distribution)

Stable Firefox for Android requires all installed extensions to be cryptographically signed by Mozilla. To sign the extension privately without publishing it to the public Add-ons store:

1. Before submitting, update `browser_specific_settings.gecko.id` in `extension/manifest.json` to your own unique add-on ID if you fork this project (e.g. `my-swipe@example.com`).
2. Package `firefox-mobile-swipe.xpi` as shown above.
3. Sign in to the [Mozilla Add-ons Developer Hub](https://addons.mozilla.org/developers/addon/submit/distribution).
4. Choose **On your own** (unlisted / self-distributed).
5. Upload `firefox-mobile-swipe.xpi`. Automated validation will check the manifest and source code (no source-code archive is needed because the extension is unminified vanilla JS).
6. Once signed, download the signed `.xpi` file from the version page.

Because `manifest.json` intentionally omits `update_url`, the signed extension will **never** check for or download automatic updates from external servers.

## Local Installation on Stable Firefox for Android

1. Transfer the Mozilla-signed `.xpi` file to your Android device (via USB, local file transfer, etc.).
2. Open **Firefox for Android** (stable release).
3. Open **Settings -> About Firefox**.
4. Tap the **Firefox logo five times** in quick succession to unlock the hidden debug menu.
5. Return to **Settings** and tap **Install Extension from File**.
6. Browse to and select the signed `.xpi` file.
7. Review the permission prompt and tap **Add**.

To update the extension later after making changes, increment `"version"` in `extension/manifest.json`, repackage, sign a new unlisted version on AMO, and install the new signed `.xpi` using **Install Extension from File**.
