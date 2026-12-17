(() => {
  "use strict";

  // Only run in the top-level document and prevent duplicate initialization.
  if (window !== window.top || window.__firefoxMobileSwipeLoaded) {
    return;
  }
  Object.defineProperty(window, "__firefoxMobileSwipeLoaded", {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false,
  });

  /**
   * Configurable gesture thresholds and activation areas (all distances in CSS px).
   *
   * Android Gesture Navigation note:
   * Android's OS-level back gesture claims a thin strip (~16-32dp) along both
   * screen edges. Keeping EDGE_INSET_PX at 0 and EDGE_ZONE_WIDTH_PX at 72 lets
   * 3-button navigation users swipe from the bezel while gesture-navigation users
   * can start slightly inward past the OS strip. Increase EDGE_INSET_PX (e.g. 24)
   * if you want to explicitly exclude the outer OS edge strip.
   */
  const CONFIG = Object.freeze({
    EDGE_INSET_PX: 0,
    EDGE_ZONE_WIDTH_PX: 72,
    TOP_EXCLUDED_PX: 0,
    BOTTOM_EXCLUDED_PX: 0,

    PRELOCK_PREVENT_PX: 4,
    LOCK_DISTANCE_PX: 10,
    TRIGGER_DISTANCE_PX: 100,
    MAX_VISUAL_TRAVEL_PX: 64,
    PAGE_SLIDE_MAX_PX: 48,

    DIRECTION_RATIO: 1.5,
    VERTICAL_CANCEL_PX: 10,
    REVERSE_CANCEL_PX: 28,

    MAX_VIEWPORT_SCALE: 1.05,
    INDICATOR_SIZE_PX: 36,
    HAPTIC_MS: 10,
    RETRACT_DURATION_MS: 180,
  });

  const SVG_NS = "http://www.w3.org/2000/svg";

  // --- History availability tracking (in-memory only, zero storage) ---
  let leftViaBack = false;
  let hasCrossOriginBack = detectInitialCrossOriginBack();
  let hasCrossOriginForward = detectInitialCrossOriginForward();

  // --- Gesture state ---
  let state = "idle"; // "idle" | "pending" | "active"
  let direction = null; // "back" | "forward" | null
  let activeTouchId = null;
  let startX = 0;
  let startY = 0;
  let currentDirectionalDx = 0;
  let maxDirectionalDx = 0;
  let isArmed = false;
  let rafId = 0;

  // --- Indicator UI (lazily mounted in a closed Shadow DOM) ---
  let indicatorHost = null;
  let indicatorPill = null;
  let indicatorPath = null;
  let hideTimerId = 0;

  // --- Page slide state (restored cleanly after every gesture) ---
  let pageSlideActive = false;
  let pageSlideTimerId = 0;
  let savedBodyTransform = "";
  let savedBodyTransition = "";
  let savedBodyWillChange = "";
  let savedRootOverflowX = "";
  let savedRootOverscroll = "";

  function hasCrossOriginEntries() {
    if (!window.history) {
      return false;
    }
    const nav = window.navigation;
    if (nav && typeof nav.entries === "function") {
      try {
        return window.history.length > nav.entries().length;
      } catch (_) {
        return true;
      }
    }
    return true;
  }

  function detectInitialCrossOriginBack() {
    if (window.history && window.history.length <= 1) {
      return false;
    }
    const nav = window.navigation;
    if (nav && typeof nav.canGoBack === "boolean") {
      if (nav.canGoBack) {
        return true;
      }
      if (!hasCrossOriginEntries()) {
        return false;
      }
      // Cross-origin entries exist: a push/navigate load sits at the tip of history,
      // so entries exist behind it; a cross-origin traverse may also have back entries.
      return true;
    }
    return !window.history || window.history.length > 1;
  }

  function detectInitialCrossOriginForward() {
    if (window.history && window.history.length <= 1) {
      return false;
    }
    const nav = window.navigation;
    if (nav && typeof nav.canGoForward === "boolean") {
      if (nav.canGoForward) {
        return true;
      }
      if (!hasCrossOriginEntries()) {
        return false;
      }
      // Navigation API only reports same-origin entries; if this document loaded
      // via a cross-origin back/forward traverse, activation.from is null.
      if (
        nav.activation &&
        nav.activation.navigationType === "traverse" &&
        nav.activation.from === null
      ) {
        return true;
      }
      return false;
    }

    // Fallback when Navigation API is unavailable: only treat back_forward
    // document loads as potentially having forward history.
    if (
      window.performance &&
      typeof window.performance.getEntriesByType === "function"
    ) {
      const entries = window.performance.getEntriesByType("navigation");
      if (entries && entries.length > 0) {
        return entries[0].type === "back_forward";
      }
    }
    return false;
  }

  function canNavigate(candidateDirection) {
    if (window.history && window.history.length <= 1) {
      return false;
    }

    const nav = window.navigation;
    if (candidateDirection === "forward") {
      if (nav && typeof nav.canGoForward === "boolean") {
        if (nav.canGoForward) {
          return true;
        }
        if (!hasCrossOriginEntries()) {
          return false;
        }
      }
      return hasCrossOriginForward;
    }

    if (candidateDirection === "back") {
      if (nav && typeof nav.canGoBack === "boolean") {
        if (nav.canGoBack) {
          return true;
        }
        if (!hasCrossOriginEntries()) {
          return false;
        }
      }
      return hasCrossOriginBack;
    }

    return false;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function getViewportSize() {
    if (window.visualViewport) {
      return {
        width: window.visualViewport.width,
        height: window.visualViewport.height,
      };
    }
    return {
      width: window.innerWidth,
      height: window.innerHeight,
    };
  }

  function isPinchZoomed() {
    return Boolean(
      window.visualViewport &&
        window.visualViewport.scale > CONFIG.MAX_VIEWPORT_SCALE
    );
  }

  function hasActiveTextSelection() {
    const selection = window.getSelection();
    return Boolean(selection && !selection.isCollapsed);
  }

  function getParentElementCrossingShadow(node) {
    if (!node) {
      return null;
    }
    if (node.parentElement) {
      return node.parentElement;
    }
    const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
    if (root && root instanceof ShadowRoot && root.host) {
      return root.host;
    }
    return null;
  }

  /**
   * Returns true if the touch target or any ancestor should own horizontal
   * gestures (horizontally scrollable containers, carousels, sliders, editors).
   */
  function hasConflictingAncestor(target, swipeDirection) {
    let el = target instanceof Element ? target : getParentElementCrossingShadow(target);

    while (el) {
      // Native horizontal range sliders, editable regions, and focused text inputs.
      if (el.tagName === "INPUT" && el.type === "range") {
        return true;
      }
      if (el.isContentEditable) {
        return true;
      }
      if (
        el === document.activeElement &&
        (el.tagName === "INPUT" || el.tagName === "TEXTAREA")
      ) {
        return true;
      }

      const style = window.getComputedStyle(el);

      // Respect explicit CSS touch-action declarations used by carousels,
      // maps, drawing surfaces, and custom swipe widgets.
      const touchAction = style.touchAction || "";
      if (touchAction) {
        const tokens = touchAction.split(/\s+/);
        if (tokens.includes("none")) {
          return true;
        }
        const isRoot = el === document.documentElement || el === document.body;
        if (!isRoot && tokens.includes("pan-y") && !tokens.includes("pan-x")) {
          return true;
        }
      }

      // Check horizontally scrollable containers in the intended swipe direction.
      const overflowX = style.overflowX;
      if (
        (overflowX === "auto" || overflowX === "scroll" || overflowX === "overlay") &&
        el.scrollWidth > el.clientWidth + 1
      ) {
        const maxScroll = el.scrollWidth - el.clientWidth;
        const isRtl = style.direction === "rtl";

        if (swipeDirection === "back") {
          // Swiping right reveals content to the left of the container.
          const canScrollLeft = isRtl
            ? Math.abs(el.scrollLeft) < maxScroll - 1
            : el.scrollLeft > 1;
          if (canScrollLeft) {
            return true;
          }
        } else {
          // Swiping left reveals content to the right of the container.
          const canScrollRight = isRtl
            ? el.scrollLeft < -1
            : el.scrollLeft < maxScroll - 1;
          if (canScrollRight) {
            return true;
          }
        }
      }

      el = getParentElementCrossingShadow(el);
    }

    return false;
  }

  function ensureIndicator() {
    if (indicatorHost && indicatorHost.isConnected) {
      return;
    }
    if (!(document.documentElement instanceof HTMLElement)) {
      return;
    }

    indicatorHost = document.createElement("div");
    indicatorHost.setAttribute("aria-hidden", "true");
    indicatorHost.style.cssText =
      "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;contain:layout style paint;";

    const shadow = indicatorHost.attachShadow({ mode: "closed" });

    const styleEl = document.createElement("style");
    styleEl.textContent = `
      :host {
        all: initial;
      }
      .pill {
        position: fixed;
        top: 0;
        left: 0;
        width: ${CONFIG.INDICATOR_SIZE_PX}px;
        height: ${CONFIG.INDICATOR_SIZE_PX}px;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #ffffff;
        color: #5f6368;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2), 0 0 0 1px rgba(0, 0, 0, 0.06);
        opacity: 0;
        transform: translate3d(-100px, 0, 0) scale(0.85);
        will-change: transform, opacity;
        pointer-events: none;
        user-select: none;
        transition: color 120ms ease;
      }
      .pill.armed {
        color: #1a73e8;
      }
      .pill.retracting {
        transition: transform ${CONFIG.RETRACT_DURATION_MS}ms ease-out,
          opacity ${CONFIG.RETRACT_DURATION_MS}ms ease-out,
          color 120ms ease;
      }
      .pill svg {
        width: 18px;
        height: 18px;
        display: block;
      }
      @media (prefers-color-scheme: dark) {
        .pill {
          background: #303134;
          color: #9aa0a6;
          box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.08);
        }
        .pill.armed {
          color: #8ab4f8;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .pill,
        .pill.retracting {
          transition: none;
        }
      }
    `;

    indicatorPill = document.createElement("div");
    indicatorPill.className = "pill";

    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2.4");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");

    indicatorPath = document.createElementNS(SVG_NS, "path");
    svg.appendChild(indicatorPath);
    indicatorPill.appendChild(svg);

    shadow.appendChild(styleEl);
    shadow.appendChild(indicatorPill);

    (document.documentElement || document.body).appendChild(indicatorHost);
  }

  function setIndicatorArrow(swipeDirection) {
    if (!indicatorPath) {
      return;
    }
    // Chromium-style full arrow (shaft + head): left for Back, right for Forward.
    indicatorPath.setAttribute(
      "d",
      swipeDirection === "back"
        ? "M19 12H5M12 19L5 12L12 5"
        : "M5 12H19M12 5L19 12L12 19"
    );
  }

  function prefersReducedMotion() {
    return Boolean(
      typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function triggerHaptic() {
    if (
      CONFIG.HAPTIC_MS > 0 &&
      typeof navigator !== "undefined" &&
      typeof navigator.vibrate === "function"
    ) {
      try {
        navigator.vibrate(CONFIG.HAPTIC_MS);
      } catch (_) {
        // Ignore if vibration is blocked by browser policy.
      }
    }
  }

  function computeRubberBandTravel(dx, maxTravel) {
    if (dx <= 0) {
      return 0;
    }
    const ratio = dx / CONFIG.TRIGGER_DISTANCE_PX;
    // Linear up to trigger threshold, logarithmic resistance beyond it.
    const eased = ratio <= 1 ? ratio : 1 + Math.log1p(ratio - 1) * 0.28;
    return Math.min(eased * maxTravel, maxTravel * 1.25);
  }

  function applyPageSlide(offsetPx, animate) {
    if (CONFIG.PAGE_SLIDE_MAX_PX <= 0 || prefersReducedMotion()) {
      return;
    }
    const body = document.body;
    const root = document.documentElement;
    if (!body || !(root instanceof HTMLElement)) {
      return;
    }

    if (pageSlideTimerId) {
      window.clearTimeout(pageSlideTimerId);
      pageSlideTimerId = 0;
    }

    if (!pageSlideActive) {
      savedBodyTransform = body.style.transform;
      savedBodyTransition = body.style.transition;
      savedBodyWillChange = body.style.willChange;
      savedRootOverflowX = root.style.overflowX;
      savedRootOverscroll = root.style.overscrollBehavior;
      root.style.overflowX = "clip";
      root.style.overscrollBehavior = "none";
      body.style.willChange = "transform";
      pageSlideActive = true;
    }

    body.style.transition = animate
      ? `transform ${CONFIG.RETRACT_DURATION_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`
      : "none";
    body.style.transform = `translate3d(${offsetPx.toFixed(1)}px, 0, 0)`;
  }

  function restorePageSlideStyles() {
    if (!pageSlideActive) {
      return;
    }
    if (pageSlideTimerId) {
      window.clearTimeout(pageSlideTimerId);
      pageSlideTimerId = 0;
    }
    const body = document.body;
    const root = document.documentElement;
    if (body) {
      body.style.transform = savedBodyTransform;
      body.style.transition = savedBodyTransition;
      body.style.willChange = savedBodyWillChange;
    }
    if (root instanceof HTMLElement) {
      root.style.overflowX = savedRootOverflowX;
      root.style.overscrollBehavior = savedRootOverscroll;
    }
    pageSlideActive = false;
  }

  function clearPageSlide(immediate, commitDirection) {
    if (!pageSlideActive) {
      return;
    }
    if (immediate) {
      restorePageSlideStyles();
      return;
    }

    const targetPx =
      commitDirection === "back"
        ? CONFIG.PAGE_SLIDE_MAX_PX * 1.4
        : commitDirection === "forward"
          ? -CONFIG.PAGE_SLIDE_MAX_PX * 1.4
          : 0;
    applyPageSlide(targetPx, true);
    pageSlideTimerId = window.setTimeout(() => {
      pageSlideTimerId = 0;
      restorePageSlideStyles();
    }, CONFIG.RETRACT_DURATION_MS + 40);
  }

  function renderIndicator() {
    rafId = 0;
    if (state !== "active" || !indicatorPill) {
      return;
    }

    const { width, height } = getViewportSize();
    const size = CONFIG.INDICATOR_SIZE_PX;
    const travel = computeRubberBandTravel(
      currentDirectionalDx,
      CONFIG.MAX_VISUAL_TRAVEL_PX
    );
    const pageShift = computeRubberBandTravel(
      currentDirectionalDx,
      CONFIG.PAGE_SLIDE_MAX_PX
    );
    const progress = clamp(currentDirectionalDx / CONFIG.TRIGGER_DISTANCE_PX, 0, 1);

    const y = (height - size) / 2;

    const x =
      direction === "back"
        ? -size + travel
        : width - travel;

    const scale = isArmed ? 1.04 : 0.85 + 0.15 * progress;
    const opacity = clamp(progress * 1.35, 0.15, 1);

    indicatorPill.classList.remove("retracting");
    indicatorPill.classList.toggle("armed", isArmed);
    indicatorPill.style.opacity = String(opacity);
    indicatorPill.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;

    applyPageSlide(direction === "back" ? pageShift : -pageShift, false);
  }

  function scheduleRender() {
    if (!rafId) {
      rafId = window.requestAnimationFrame(renderIndicator);
    }
  }

  function hideIndicator(immediate) {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (hideTimerId) {
      window.clearTimeout(hideTimerId);
      hideTimerId = 0;
    }
    if (!indicatorPill) {
      return;
    }

    const { width, height } = getViewportSize();
    const size = CONFIG.INDICATOR_SIZE_PX;
    const y = (height - size) / 2;
    const offscreenX = direction === "forward" ? width + size : -size * 1.5;

    indicatorPill.classList.toggle("retracting", !immediate);
    indicatorPill.classList.remove("armed");
    indicatorPill.style.opacity = "0";
    indicatorPill.style.transform = `translate3d(${offscreenX.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(0.8)`;

    if (immediate) {
      indicatorPill.classList.remove("retracting");
    } else {
      hideTimerId = window.setTimeout(() => {
        hideTimerId = 0;
        if (indicatorPill) {
          indicatorPill.classList.remove("retracting");
        }
      }, CONFIG.RETRACT_DURATION_MS + 20);
    }
  }

  function findActiveTouch(touchList) {
    for (let i = 0; i < touchList.length; i += 1) {
      if (touchList[i].identifier === activeTouchId) {
        return touchList[i];
      }
    }
    return null;
  }

  function resetGesture(immediateHide, commitDirection) {
    const wasActive = state === "active";
    if (wasActive) {
      hideIndicator(immediateHide);
      clearPageSlide(immediateHide, commitDirection || null);
    }
    state = "idle";
    direction = null;
    activeTouchId = null;
    currentDirectionalDx = 0;
    maxDirectionalDx = 0;
    isArmed = false;
  }

  function onTouchStart(event) {
    // Abort any in-progress gesture if a second finger touches down (multitouch / pinch).
    if (event.touches.length !== 1) {
      if (state !== "idle") {
        resetGesture(false, null);
      }
      return;
    }

    if (state !== "idle") {
      resetGesture(true, null);
    }

    if (event.defaultPrevented || isPinchZoomed() || hasActiveTextSelection()) {
      return;
    }

    const touch = event.touches[0];
    const { width, height } = getViewportSize();

    if (
      touch.clientY < CONFIG.TOP_EXCLUDED_PX ||
      touch.clientY > height - CONFIG.BOTTOM_EXCLUDED_PX
    ) {
      return;
    }

    let candidateDirection = null;
    if (
      touch.clientX >= CONFIG.EDGE_INSET_PX &&
      touch.clientX <= CONFIG.EDGE_INSET_PX + CONFIG.EDGE_ZONE_WIDTH_PX
    ) {
      candidateDirection = "back";
    } else if (
      touch.clientX <= width - CONFIG.EDGE_INSET_PX &&
      touch.clientX >= width - CONFIG.EDGE_INSET_PX - CONFIG.EDGE_ZONE_WIDTH_PX
    ) {
      candidateDirection = "forward";
    } else {
      return;
    }

    if (!canNavigate(candidateDirection)) {
      return;
    }

    if (hasConflictingAncestor(event.target, candidateDirection)) {
      return;
    }

    state = "pending";
    direction = candidateDirection;
    activeTouchId = touch.identifier;
    startX = touch.clientX;
    startY = touch.clientY;
    currentDirectionalDx = 0;
    maxDirectionalDx = 0;
    isArmed = false;
  }

  function onTouchMove(event) {
    if (state === "idle") {
      return;
    }

    if (event.touches.length !== 1) {
      resetGesture(false, null);
      return;
    }

    const touch = findActiveTouch(event.touches);
    if (!touch) {
      resetGesture(false, null);
      return;
    }

    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    const absDy = Math.abs(dy);
    const directionalDx = direction === "back" ? dx : -dx;

    if (state === "pending") {
      // Respect page-handled drags, already-started browser scrolls, text selection,
      // vertical scrolling, or wrong-way movement.
      if (
        event.defaultPrevented ||
        !event.cancelable ||
        hasActiveTextSelection() ||
        absDy > CONFIG.VERTICAL_CANCEL_PX ||
        directionalDx < -CONFIG.LOCK_DISTANCE_PX
      ) {
        resetGesture(true, null);
        return;
      }

      // Claim the touch sequence early once horizontal intent is clear so Gecko APZ
      // does not hand the gesture off to compositor scrolling before LOCK_DISTANCE_PX.
      if (
        directionalDx >= CONFIG.PRELOCK_PREVENT_PX &&
        directionalDx >= absDy * CONFIG.DIRECTION_RATIO
      ) {
        event.preventDefault();
      }

      if (directionalDx >= CONFIG.LOCK_DISTANCE_PX) {
        if (directionalDx < absDy * CONFIG.DIRECTION_RATIO) {
          resetGesture(true, null);
          return;
        }

        state = "active";
        ensureIndicator();
        setIndicatorArrow(direction);
      } else {
        return;
      }
    }

    // Active state: block page scrolling while dragging indicator and screen.
    if (event.cancelable) {
      event.preventDefault();
    }

    currentDirectionalDx = Math.max(0, directionalDx);
    if (currentDirectionalDx > maxDirectionalDx) {
      maxDirectionalDx = currentDirectionalDx;
    }

    const wasArmed = isArmed;
    const reversedFromPeak = maxDirectionalDx - currentDirectionalDx >= CONFIG.REVERSE_CANCEL_PX;
    isArmed =
      currentDirectionalDx >= CONFIG.TRIGGER_DISTANCE_PX && !reversedFromPeak;

    if (!wasArmed && isArmed) {
      triggerHaptic();
    }

    scheduleRender();
  }

  function onTouchEnd(event) {
    if (state === "idle") {
      return;
    }

    // Only react when our tracked finger lifts.
    if (!findActiveTouch(event.changedTouches)) {
      return;
    }

    const shouldNavigate = state === "active" && isArmed;
    const navDirection = direction;

    resetGesture(false, shouldNavigate ? navDirection : null);

    if (shouldNavigate) {
      if (navDirection === "back") {
        leftViaBack = true;
        window.history.back();
      } else if (navDirection === "forward") {
        leftViaBack = false;
        window.history.forward();
      }
    }
  }

  function onTouchCancel() {
    if (state !== "idle") {
      resetGesture(true, null);
    }
  }

  function onPageVisibilityOrHide() {
    if (state !== "idle") {
      resetGesture(true, null);
    } else {
      if (indicatorPill) {
        hideIndicator(true);
      }
      if (pageSlideActive) {
        restorePageSlideStyles();
      }
    }
  }

  function onPageShow(event) {
    if (event.persisted) {
      // Restored from bfcache: if we left this page moving forward (not via back),
      // there is now a forward history entry even if it was cross-origin.
      if (!leftViaBack) {
        hasCrossOriginForward = true;
      }
      leftViaBack = false;
      restorePageSlideStyles();
    }
  }

  // Register touchmove with passive: false at startup so Gecko APZ honors
  // event.preventDefault() reliably to block scrolling once an edge swipe locks.
  window.addEventListener("touchstart", onTouchStart, { passive: true });
  window.addEventListener("touchmove", onTouchMove, { passive: false });
  window.addEventListener("touchend", onTouchEnd, { passive: true });
  window.addEventListener("touchcancel", onTouchCancel, { passive: true });
  window.addEventListener("pagehide", onPageVisibilityOrHide, { passive: true });
  window.addEventListener("pageshow", onPageShow, { passive: true });
  if (window.navigation && typeof window.navigation.addEventListener === "function") {
    window.navigation.addEventListener("currententrychange", (event) => {
      if (event && event.navigationType === "push") {
        hasCrossOriginForward = false;
      }
    });
  }
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        onPageVisibilityOrHide();
      }
    },
    { passive: true }
  );
})();
