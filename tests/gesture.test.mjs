import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const CONTENT_JS_PATH = path.join(ROOT_DIR, "extension", "content.js");
const MANIFEST_PATH = path.join(ROOT_DIR, "extension", "manifest.json");
const CONTENT_JS = fs.readFileSync(CONTENT_JS_PATH, "utf8");

function createMockBrowser(options = {}) {
  const windowListeners = new Map();
  const docListeners = new Map();
  const rafQueue = [];
  let backCount = 0;
  let forwardCount = 0;
  let selectionCollapsed = options.selectionCollapsed ?? true;
  let viewportScale = options.scale ?? 1;

  class MockElement {
    constructor(tagName = "DIV", props = {}) {
      this.tagName = tagName.toUpperCase();
      this.type = props.type || "";
      this.isContentEditable = Boolean(props.isContentEditable);
      this.parentElement = props.parentElement || null;
      this.scrollWidth = props.scrollWidth ?? 100;
      this.clientWidth = props.clientWidth ?? 100;
      this.scrollLeft = props.scrollLeft ?? 0;
      this._style = props.computedStyle || {
        overflowX: "visible",
        touchAction: "auto",
        direction: "ltr",
      };
      this.style = { cssText: "", opacity: "", transform: "" };
      this.className = "";
      this._classes = new Set();
      this.classList = {
        add: (c) => this._classes.add(c),
        remove: (c) => this._classes.delete(c),
        toggle: (c, force) => {
          if (force === undefined) {
            if (this._classes.has(c)) this._classes.delete(c);
            else this._classes.add(c);
          } else if (force) {
            this._classes.add(c);
          } else {
            this._classes.delete(c);
          }
        },
        contains: (c) => this._classes.has(c),
      };
      this.children = [];
      this.isConnected = true;
      this.attributes = {};
      this.textContent = "";
    }
    setAttribute(name, value) {
      this.attributes[name] = value;
    }
    appendChild(child) {
      this.children.push(child);
      return child;
    }
    attachShadow({ mode }) {
      const shadowRoot = new MockShadowRoot(this, mode);
      this._shadow = shadowRoot;
      return shadowRoot;
    }
    getRootNode() {
      return this.parentElement ? this.parentElement.getRootNode() : document;
    }
  }

  class MockHTMLElement extends MockElement {}

  class MockShadowRoot {
    constructor(host, mode) {
      this.host = host;
      this.mode = mode;
      this.children = [];
    }
    appendChild(child) {
      this.children.push(child);
      return child;
    }
  }

  const rootEl = options.nonHtmlRoot
    ? new MockElement("SVG")
    : new MockHTMLElement("HTML");
  const bodyEl = new MockHTMLElement("BODY", { parentElement: rootEl });

  const document = {
    documentElement: rootEl,
    body: bodyEl,
    hidden: false,
    activeElement: options.activeElement || null,
    createElement: (tag) => new MockHTMLElement(tag),
    createElementNS: (_ns, tag) => new MockElement(tag),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
  };

  const windowObj = {
    innerWidth: options.width ?? 400,
    innerHeight: options.height ?? 800,
    visualViewport: {
      width: options.width ?? 400,
      height: options.height ?? 800,
      get scale() {
        return viewportScale;
      },
    },
    history: {
      length: options.historyLength ?? 2,
      back: () => {
        backCount += 1;
      },
      forward: () => {
        forwardCount += 1;
      },
    },
    navigation: {
      canGoBack: options.canGoBack ?? true,
      canGoForward: options.canGoForward ?? false,
      activation: options.activation ?? { navigationType: "push", from: null },
      addEventListener: (type, fn) => {
        if (!windowListeners.has(`nav:${type}`)) windowListeners.set(`nav:${type}`, new Set());
        windowListeners.get(`nav:${type}`).add(fn);
      },
    },
    getSelection: () => ({ isCollapsed: selectionCollapsed }),
    getComputedStyle: (el) => el._style,
    requestAnimationFrame: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    cancelAnimationFrame: () => {},
    setTimeout: (cb) => {
      cb();
      return 1;
    },
    clearTimeout: () => {},
    addEventListener: (type, fn) => {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      if (windowListeners.has(type)) windowListeners.get(type).delete(fn);
    },
  };
  windowObj.top = options.inIframe ? {} : windowObj;

  vm.runInNewContext(CONTENT_JS, {
    window: windowObj,
    document,
    Element: MockElement,
    HTMLElement: MockHTMLElement,
    ShadowRoot: MockShadowRoot,
    Math,
    Object,
    Boolean,
    String,
  });

  function dispatch(type, ev) {
    const fns = windowListeners.get(type);
    if (!fns) return;
    for (const fn of [...fns]) fn(ev);
  }

  function flushRaf() {
    const queue = rafQueue.splice(0);
    for (const cb of queue) cb();
  }

  function touchEvent(touches, changedTouches, target = bodyEl, extra = {}) {
    let prevented = false;
    return {
      touches,
      changedTouches: changedTouches || touches,
      target,
      cancelable: true,
      get defaultPrevented() {
        return prevented || Boolean(extra.defaultPrevented);
      },
      preventDefault() {
        prevented = true;
      },
    };
  }

  return {
    MockElement,
    MockHTMLElement,
    rootEl,
    bodyEl,
    document,
    dispatch,
    flushRaf,
    touchEvent,
    get backCount() {
      return backCount;
    },
    get forwardCount() {
      return forwardCount;
    },
    setScale: (s) => {
      viewportScale = s;
    },
    setSelectionCollapsed: (c) => {
      selectionCollapsed = c;
    },
    hasActiveMoveListener: () => (windowListeners.get("touchmove")?.size || 0) > 0,
  };
}

const touch = (x, y, id = 1) => ({ identifier: id, clientX: x, clientY: y });

test("manifest.json adheres to minimal MV3 Firefox Android requirements", () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.doesNotMatch(manifest.name, /\b(firefox|mozilla)\b/i);
  assert.equal(manifest.permissions, undefined);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.background, undefined);
  assert.deepEqual(manifest.content_scripts[0].matches, ["http://*/*", "https://*/*"]);
  assert.equal(manifest.content_scripts[0].all_frames, false);
  assert.equal(manifest.browser_specific_settings.gecko.update_url, undefined);
  assert.deepEqual(
    manifest.browser_specific_settings.gecko.data_collection_permissions,
    { required: ["none"] }
  );
  assert.ok(manifest.browser_specific_settings.gecko_android);
});

test("swipe right from left edge navigates back, centers vertically, and mounts closed Shadow DOM", () => {
  const env = createMockBrowser({ height: 800 });
  env.dispatch("touchstart", env.touchEvent([touch(24, 140)]));
  assert.equal(env.hasActiveMoveListener(), true);

  env.dispatch("touchmove", env.touchEvent([touch(60, 142)]));
  env.dispatch("touchmove", env.touchEvent([touch(150, 144)]));
  env.flushRaf();

  assert.equal(env.rootEl.children.length, 1);
  assert.equal(env.rootEl.children[0]._shadow.mode, "closed");
  const pill = env.rootEl.children[0]._shadow.children[1];
  // Centered vertically on 800px viewport with 44px pill: (800 - 44) / 2 = 378.0px
  assert.match(pill.style.transform, /, 378\.0px, 0\)/);

  env.dispatch("touchend", env.touchEvent([], [touch(150, 144)]));
  assert.equal(env.backCount, 1);
  assert.equal(env.forwardCount, 0);
  assert.equal(env.hasActiveMoveListener(), false);
});

test("swipe left from right edge is suppressed when there is no forward history", () => {
  const env = createMockBrowser({ canGoForward: false, historyLength: 2 });
  env.dispatch("touchstart", env.touchEvent([touch(372, 400)]));
  assert.equal(env.hasActiveMoveListener(), false);
  assert.equal(env.rootEl.children.length, 0);
});

test("swipe left from right edge navigates forward when forward history exists", () => {
  const env = createMockBrowser({ canGoForward: true, historyLength: 2 });
  env.dispatch("touchstart", env.touchEvent([touch(372, 400)]));
  env.dispatch("touchmove", env.touchEvent([touch(330, 400)]));
  env.dispatch("touchmove", env.touchEvent([touch(250, 400)]));
  env.dispatch("touchend", env.touchEvent([], [touch(250, 400)]));

  assert.equal(env.forwardCount, 1);
  assert.equal(env.backCount, 0);
});

test("cross-origin bfcache restore enables forward swipe cleanly", () => {
  const env = createMockBrowser({ canGoForward: false, historyLength: 2 });
  env.dispatch("pageshow", { persisted: true });
  env.dispatch("touchstart", env.touchEvent([touch(372, 400)]));
  assert.equal(env.hasActiveMoveListener(), true);
  env.dispatch("touchmove", env.touchEvent([touch(250, 400)]));
  env.dispatch("touchend", env.touchEvent([], [touch(250, 400)]));
  assert.equal(env.forwardCount, 1);
});

test("reversing gesture before release cancels navigation", () => {
  const env = createMockBrowser();
  env.dispatch("touchstart", env.touchEvent([touch(20, 400)]));
  env.dispatch("touchmove", env.touchEvent([touch(200, 400)]));
  env.dispatch("touchmove", env.touchEvent([touch(150, 400)]));
  env.dispatch("touchend", env.touchEvent([], [touch(150, 400)]));

  assert.equal(env.backCount, 0);
});

test("short swipe below trigger threshold cancels navigation", () => {
  const env = createMockBrowser();
  env.dispatch("touchstart", env.touchEvent([touch(20, 400)]));
  env.dispatch("touchmove", env.touchEvent([touch(80, 400)]));
  env.dispatch("touchend", env.touchEvent([], [touch(80, 400)]));

  assert.equal(env.backCount, 0);
});

test("vertical scroll cancels before locking", () => {
  const env = createMockBrowser();
  env.dispatch("touchstart", env.touchEvent([touch(20, 400)]));
  env.dispatch("touchmove", env.touchEvent([touch(24, 430)]));

  assert.equal(env.hasActiveMoveListener(), false);
  env.dispatch("touchend", env.touchEvent([], [touch(24, 430)]));
  assert.equal(env.backCount, 0);
});

test("multitouch mid-swipe cancels navigation", () => {
  const env = createMockBrowser();
  env.dispatch("touchstart", env.touchEvent([touch(20, 400, 1)]));
  env.dispatch("touchmove", env.touchEvent([touch(160, 400, 1)]));
  env.dispatch("touchstart", env.touchEvent([touch(160, 400, 1), touch(220, 450, 2)]));

  assert.equal(env.hasActiveMoveListener(), false);
  env.dispatch("touchend", env.touchEvent([], [touch(160, 400, 1)]));
  assert.equal(env.backCount, 0);
});

test("pinch-zoomed viewport blocks activation", () => {
  const env = createMockBrowser({ scale: 1.4 });
  env.dispatch("touchstart", env.touchEvent([touch(20, 400)]));
  assert.equal(env.hasActiveMoveListener(), false);
});

test("active text selection blocks activation", () => {
  const env = createMockBrowser({ selectionCollapsed: false });
  env.dispatch("touchstart", env.touchEvent([touch(20, 400)]));
  assert.equal(env.hasActiveMoveListener(), false);
});

test("horizontally scrollable LTR container yields until scroll boundary", () => {
  const env = createMockBrowser();
  const scroller = new env.MockHTMLElement("DIV", {
    parentElement: env.bodyEl,
    scrollWidth: 800,
    clientWidth: 400,
    scrollLeft: 60,
    computedStyle: { overflowX: "auto", touchAction: "auto", direction: "ltr" },
  });

  env.dispatch("touchstart", env.touchEvent([touch(20, 400)], null, scroller));
  assert.equal(env.hasActiveMoveListener(), false);

  scroller.scrollLeft = 0;
  env.dispatch("touchstart", env.touchEvent([touch(20, 400)], null, scroller));
  assert.equal(env.hasActiveMoveListener(), true);
  env.dispatch("touchcancel", env.touchEvent([], null, scroller));
  assert.equal(env.hasActiveMoveListener(), false);
});

test("carousel with touch-action: pan-y and range inputs block activation", () => {
  const env = createMockBrowser();
  const carousel = new env.MockHTMLElement("DIV", {
    parentElement: env.bodyEl,
    computedStyle: { overflowX: "hidden", touchAction: "pan-y", direction: "ltr" },
  });
  const slider = new env.MockHTMLElement("INPUT", {
    parentElement: env.bodyEl,
    type: "range",
  });

  env.dispatch("touchstart", env.touchEvent([touch(20, 400)], null, carousel));
  assert.equal(env.hasActiveMoveListener(), false);

  env.dispatch("touchstart", env.touchEvent([touch(20, 400)], null, slider));
  assert.equal(env.hasActiveMoveListener(), false);
});

test("non-HTML root (e.g. raw SVG document) navigates without throwing", () => {
  const env = createMockBrowser({ nonHtmlRoot: true });
  env.dispatch("touchstart", env.touchEvent([touch(20, 400)]));
  env.dispatch("touchmove", env.touchEvent([touch(150, 400)]));
  env.dispatch("touchend", env.touchEvent([], [touch(150, 400)]));

  assert.equal(env.backCount, 1);
});

test("does not initialize inside iframes", () => {
  const env = createMockBrowser({ inIframe: true });
  env.dispatch("touchstart", env.touchEvent([touch(20, 400)]));
  assert.equal(env.hasActiveMoveListener(), false);
});
