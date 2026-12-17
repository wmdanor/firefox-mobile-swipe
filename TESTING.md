# Manual Testing Checklist

Use this checklist to verify gesture behavior, conflict handling, and edge cases on Firefox for Android (and desktop Firefox Responsive Design Mode during development).

## 1. Core Navigation & Indicator

- [ ] **Back navigation**: Visit Page A -> click link to Page B -> swipe right from the left edge past the trigger threshold (`100 px`) -> indicator turns armed (accent color, slight scale-up) -> release -> navigates back to Page A.
- [ ] **Forward navigation**: From Page A (after going back from Page B) -> swipe left from the right edge past the trigger threshold -> indicator turns armed -> release -> navigates forward to Page B.
- [ ] **Smooth tracking**: Indicator smoothly slides out from the corresponding edge in sync with finger movement and slows down with rubber-band resistance past the trigger distance.
- [ ] **Vertical placement**: Regardless of where your finger touches vertically along the edge, the indicator always appears centered vertically in the middle of the screen (Chromium-style).
- [ ] **No history boundary**: On a newly opened page or after clicking a new link (no forward history), swiping left from the right edge does **not** display the forward indicator.

## 2. Gesture Cancellation

- [ ] **Short swipe**: Start from left or right edge, drag less than `100 px`, and release -> indicator retracts smoothly; no navigation occurs.
- [ ] **Reverse after arming**: Drag past `100 px` (indicator arms), then pull back toward the starting edge by at least `28 px` (even if still above `100 px`) -> indicator un-arms -> release -> no navigation occurs.
- [ ] **Reverse then re-arm**: Drag past `100 px`, pull back to un-arm, then drag forward past the previous peak -> indicator re-arms -> release -> navigates as expected.

## 3. Scroll & Interactive Element Conflicts

- [ ] **Vertical scrolling**: Fast and slow vertical scrolls starting near the left or right edge scroll the page normally without triggering the indicator.
- [ ] **Diagonal scrolling**: Steep diagonal scrolls (`|dy|` dominant) scroll the page and do not lock into a horizontal swipe.
- [ ] **Horizontally scrollable container (LTR)**: On a page with an `overflow-x: auto` table or strip (e.g. wide code block or mobile nav bar):
  - When scrolled partway right (`scrollLeft > 0`), swiping right from the left edge scrolls the container instead of navigating back.
  - When at `scrollLeft === 0`, swiping right from the left edge triggers Back navigation.
  - When not yet at the right end, swiping left from the right edge scrolls the container instead of navigating forward.
- [ ] **Horizontally scrollable container (RTL)**: On an RTL page (`dir="rtl"`) with horizontal overflow, verify the container scrolls when content remains in the swipe direction and triggers navigation only at the scroll boundary.
- [ ] **JS / CSS carousels & maps**: On a swipeable photo carousel (e.g. Swiper/Embla with `touch-action: pan-y` or `preventDefault()`) or interactive map (OpenStreetMap/Leaflet with `touch-action: none`), swiping horizontally interacts with the widget and does not trigger browser navigation.
- [ ] **Range slider**: Dragging an `<input type="range">` near a screen edge adjusts the slider without triggering navigation.
- [ ] **Text selection**: Long-press to select text, then drag selection handles near the screen edge -> gesture does not activate while a non-collapsed selection exists.
- [ ] **Editable inputs**: Focus a `<textarea>`, `<input type="text">`, or `contenteditable` editor near the edge and drag horizontally -> gesture yields to the editor.

## 4. Multitouch & Zoom

- [ ] **Pinch-to-zoom**: Start a two-finger pinch near either edge -> indicator never appears; page zooms normally.
- [ ] **Second finger mid-swipe**: Start a single-finger edge swipe until the indicator appears, then touch a second finger to the screen -> indicator immediately cancels and retracts; no navigation occurs.
- [ ] **Panning while zoomed in**: Pinch-zoom into a page (`scale > 1.05`), then drag horizontally starting from the left or right edge -> pans the zoomed viewport instead of navigating.

## 5. Android System Gesture Conflicts

- [ ] **Android Gesture Navigation**: With system gesture navigation enabled, start a swipe from the physical screen edge (inside Android's OS back strip) -> Android handles OS back and fires `touchcancel`; verify the extension does not double-navigate or leave a stuck indicator.
- [ ] **Android Gesture Navigation (inward start)**: Start a swipe ~30–50 px inward from the bezel -> extension captures cleanly and shows the indicator without triggering Android's OS back gesture.
- [ ] **Android 3-button Navigation**: Start a swipe directly from the bezel on both left and right edges -> extension activates smoothly on both sides.

## 6. Lifecycle, Accessibility & Restricted Pages

- [ ] **bfcache / back-forward cache**: Navigate back via swipe, then navigate forward again -> confirm no frozen/leftover indicator pill appears on the restored page.
- [ ] **App switching mid-swipe**: Trigger an edge swipe and switch apps or lock the screen mid-gesture -> returning to Firefox shows no stuck indicator.
- [ ] **Dark mode**: Switch Android / Firefox to Dark theme -> indicator uses dark surface and high-contrast light/cyan accent.
- [ ] **Reduced motion**: Enable "Remove animations" / `prefers-reduced-motion: reduce` -> indicator still tracks smoothly with transition animations disabled.
- [ ] **Non-HTML page**: Open a raw `.svg` image URL over `https://` -> swiping navigates cleanly without console errors.
- [ ] **Restricted pages**: Confirm expected Firefox limitation — extension does not run on `about:*`, `addons.mozilla.org`, or built-in PDF viewer pages.
