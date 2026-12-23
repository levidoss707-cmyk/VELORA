/* ============================================================================
 * VÉLORA — Production Enhancements Module (Share, Fullscreen Lightbox, Splash)
 *  1. Mobile Splash Screen (once per session on mobile viewports)
 *  2. Full-Screen Product Image Lightbox (Desktop & Mobile):
 *     - Centered object-fit: contain, dark premium backdrop, z-index 999999
 *     - Close button (top-right), Prev/Next arrows, dot indicators
 *     - Mouse wheel zoom, click-to-zoom, drag/pan when zoomed, reset on switch
 *     - Keyboard: ArrowLeft, ArrowRight, Escape, +/-, 0
 *     - Touch: pinch-to-zoom, double-tap zoom, swipe navigation
 *     - Body & html scroll lock while open, cleanly restored on close
 *  3. Native Web Share + WhatsApp / Copy Link fallback (PDP-only, NO card btns)
 *     - Permanent ?product=<id> deep-link URLs
 *     - Product image attached via files[] when browser supports it
 * Zero mock data. Zero secret keys.
 * ============================================================================ */
(function () {
  "use strict";

  const SHARE_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`;

  function injectEnhancementStyles() {
    let style = document.getElementById("veloraEnhStyles");
    if (!style) {
      style = document.createElement("style");
      style.id = "veloraEnhStyles";
      document.head.appendChild(style);
    }
    style.textContent = `
      /* Mobile Splash Screen (once per session, mobile viewports) */
      #velSplash {
        position: fixed; inset: 0; z-index: 999995; background: #0B0B0A; color: #FAF8F4;
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        gap: 12px; transition: opacity 0.45s ease, visibility 0.45s ease;
      }
      #velSplash.is-done { opacity: 0; visibility: hidden; pointer-events: none; }
      .vel-splash-v { font-family: "Cormorant Garamond", Georgia, serif; font-size: 64px; font-weight: 600; line-height: 1; letter-spacing: 0.04em; }
      .vel-splash-brand { font-family: "Cormorant Garamond", Georgia, serif; font-size: 32px; letter-spacing: 0.24em; font-weight: 500; }
      .vel-splash-tag { font-family: "Inter", system-ui, sans-serif; font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase; color: #C9C3B8; }
      .vel-splash-bar { position: absolute; bottom: 28px; width: 120px; height: 3px; border-radius: 99px; background: rgba(250,248,244,0.35); overflow: hidden; }
      .vel-splash-bar::after { content: ""; display: block; width: 45%; height: 100%; background: #FAF8F4; border-radius: 99px; animation: velSplashMove 0.85s ease forwards; }
      @keyframes velSplashMove { from { transform: translateX(-20%); width: 30%; } to { transform: translateX(0); width: 100%; } }

      /* PDP Top-Right Gallery Action Area & Minimal Circular Share Button */
      .pdp-stage { position: relative; cursor: zoom-in; }
      .mobile-pdp-carousel { position: relative; }
      .pdp-gallery-actions {
        position: absolute; top: 14px; right: 14px; z-index: 12;
        display: flex; flex-direction: column; gap: 8px; align-items: center;
      }
      .pdp-share-btn {
        width: 40px; height: 40px; border-radius: 50%;
        background: rgba(255,255,255,0.94); color: #111110;
        border: 1px solid rgba(17,17,16,0.14);
        display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer; padding: 0;
        box-shadow: 0 4px 14px rgba(0,0,0,0.08);
        backdrop-filter: blur(8px);
        transition: transform 0.18s ease, background 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;
        -webkit-tap-highlight-color: transparent;
      }
      .pdp-share-btn:hover {
        background: #111110; color: #FAF8F4; border-color: #111110;
        transform: translateY(-1px) scale(1.04);
        box-shadow: 0 6px 18px rgba(0,0,0,0.16);
      }
      .pdp-share-btn:active { transform: scale(0.94); }
      .pdp-share-btn:focus-visible { outline: 2px solid #111110; outline-offset: 2px; }
      @media (max-width: 767px) {
        .pdp-gallery-actions { top: 12px; right: 12px; }
        .pdp-share-btn { width: 38px; height: 38px; }
      }

      /* Full-Screen Product Image Lightbox Viewer (Desktop & Mobile) */
      #velLightbox {
        position: fixed !important; inset: 0 !important; z-index: 999999 !important;
        width: 100vw; height: 100vh; height: 100dvh;
        background: rgba(8,8,7,0.97);
        display: none; flex-direction: column; align-items: center; justify-content: center;
        overflow: hidden; margin: 0; padding: 0;
        touch-action: none; user-select: none; -webkit-user-select: none;
        isolation: isolate;
      }
      #velLightbox.is-open { display: flex !important; }
      .vel-lb-top {
        position: absolute; top: 0; left: 0; right: 0;
        padding: max(16px, env(safe-area-inset-top)) 20px 14px;
        display: flex; align-items: center; justify-content: space-between;
        z-index: 6; color: #FAF8F4;
        background: linear-gradient(to bottom, rgba(8,8,7,0.72), transparent);
        pointer-events: none;
      }
      .vel-lb-top > * { pointer-events: auto; }
      .vel-lb-count {
        font-family: "Inter", system-ui, sans-serif; font-size: 13px; font-weight: 600;
        letter-spacing: 0.06em; color: #FAF8F4;
        background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.18);
        padding: 6px 12px; border-radius: 99px;
      }
      .vel-lb-controls { display: flex; gap: 8px; align-items: center; }
      .vel-lb-zoom-pct {
        font-family: "Inter", system-ui, sans-serif; font-size: 12px; font-weight: 600;
        color: rgba(250,248,244,0.85); min-width: 44px; text-align: center;
      }
      .vel-lb-btn {
        background: rgba(250,248,244,0.12); color: #FAF8F4;
        border: 1px solid rgba(250,248,244,0.26);
        border-radius: 99px; min-width: 40px; height: 40px; padding: 0 12px; cursor: pointer;
        font-family: "Inter", system-ui, sans-serif; font-size: 15px; font-weight: 600;
        display: inline-flex; align-items: center; justify-content: center;
        transition: background 0.16s ease, transform 0.16s ease;
      }
      .vel-lb-btn:hover { background: rgba(250,248,244,0.26); }
      .vel-lb-btn:active { transform: scale(0.95); }
      .vel-lb-close {
        background: rgba(250,248,244,0.18); border-color: rgba(250,248,244,0.4);
        width: 42px; height: 42px; padding: 0; font-size: 18px;
      }
      .vel-lb-close:hover { background: #FAF8F4; color: #111110; }
      .vel-lb-stage {
        flex: 1; width: 100%; height: 100%;
        display: flex; align-items: center; justify-content: center;
        overflow: hidden; position: relative; padding: 64px 72px; box-sizing: border-box;
      }
      @media (max-width: 767px) {
        .vel-lb-stage { padding: 60px 12px; }
        .vel-lb-zoom-pct { display: none; }
      }
      .vel-lb-img {
        display: block; max-width: 92vw; max-height: 82vh; width: auto; height: auto;
        object-fit: contain; object-position: center center;
        transform-origin: center center; will-change: transform;
        transition: transform 0.18s ease-out;
        cursor: zoom-in; -webkit-user-drag: none;
        background: transparent;
      }
      .vel-lb-img.is-dragging { transition: none !important; cursor: grabbing !important; }
      .vel-lb-img.is-zoomed { cursor: grab; }
      .vel-lb-arrow {
        position: absolute; top: 50%; transform: translateY(-50%); z-index: 5;
        background: rgba(250,248,244,0.14); color: #FAF8F4;
        border: 1px solid rgba(250,248,244,0.28);
        width: 48px; height: 48px; border-radius: 50%;
        font-size: 24px; line-height: 1; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        transition: background 0.16s ease, transform 0.16s ease;
      }
      .vel-lb-arrow:hover { background: #FAF8F4; color: #111110; transform: translateY(-50%) scale(1.06); }
      .vel-lb-arrow.prev { left: 20px; }
      .vel-lb-arrow.next { right: 20px; }
      @media (max-width: 767px) {
        .vel-lb-arrow { width: 40px; height: 40px; font-size: 20px; }
        .vel-lb-arrow.prev { left: 10px; }
        .vel-lb-arrow.next { right: 10px; }
      }
      .vel-lb-dots {
        position: absolute; bottom: max(20px, env(safe-area-inset-bottom)); left: 0; right: 0;
        display: flex; justify-content: center; align-items: center; gap: 8px; z-index: 6;
      }
      .vel-lb-dot {
        width: 8px; height: 8px; border-radius: 50%; background: rgba(250,248,244,0.35);
        border: none; padding: 0; cursor: pointer; transition: all 0.2s ease;
      }
      .vel-lb-dot.is-active { background: #FAF8F4; width: 22px; border-radius: 99px; }

      /* Share Fallback Modal (Copy Link + WhatsApp only, no raw URL on page) */
      #velShareModal {
        position: fixed !important; inset: 0 !important; z-index: 999990 !important;
        background: rgba(0,0,0,0.6); display: none; align-items: center; justify-content: center; padding: 16px;
        backdrop-filter: blur(4px);
      }
      #velShareModal.is-open { display: flex !important; }
      .vel-share-box {
        background: #FAF8F4; color: #111110; border-radius: 12px; padding: 22px; width: 100%; max-width: 380px;
        box-shadow: 0 20px 56px rgba(0,0,0,0.35); font-family: "Inter", system-ui, sans-serif;
        border: 1px solid rgba(17,17,16,0.08);
      }
      .vel-share-title { font-family: "Cormorant Garamond", Georgia, serif; font-size: 22px; font-weight: 600; letter-spacing: 0.04em; }
      .vel-share-actions { display: flex; flex-direction: column; gap: 10px; margin-top: 14px; }
      .vel-share-primary {
        width: 100%; padding: 12px 14px; border: 1px solid #111110; border-radius: 8px;
        background: #111110; color: #FAF8F4; font-weight: 600; font-size: 13px; letter-spacing: 0.04em;
        cursor: pointer; transition: opacity 0.16s ease;
      }
      .vel-share-primary:hover { opacity: 0.9; }
      .vel-share-wa {
        width: 100%; text-align: center; padding: 12px 14px; border: 1px solid #15803D; border-radius: 8px;
        color: #15803D; background: #fff; text-decoration: none; font-weight: 600; font-size: 13px;
        box-sizing: border-box; transition: background 0.16s ease, color 0.16s ease;
      }
      .vel-share-wa:hover { background: #15803D; color: #fff; }

      /* Safe-area spacing for mobile bottom navigation */
      @media (max-width: 767px) {
        body { padding-bottom: calc(74px + env(safe-area-inset-bottom, 0px)) !important; }
      }
    `;
  }

  /* ------------------------------------------------------------------
   * 1. Mobile Splash Screen (once per browser session on phones)
   * ------------------------------------------------------------------ */
  function mountSplash() {
    if (window.innerWidth > 767) return;
    if (sessionStorage.getItem("velora_splash_seen") === "1") return;
    sessionStorage.setItem("velora_splash_seen", "1");
    const el = document.createElement("div");
    el.id = "velSplash";
    el.innerHTML = `
      <div class="vel-splash-v">V</div>
      <div class="vel-splash-brand">VÉLORA</div>
      <div class="vel-splash-tag">Wear Your Vibe</div>
      <div class="vel-splash-bar"></div>
    `;
    document.body.appendChild(el);
    setTimeout(() => { el.classList.add("is-done"); setTimeout(() => el.remove(), 500); }, 950);
  }

  /* ------------------------------------------------------------------
   * 2. Full-Screen Product Image Lightbox (Desktop & Mobile)
   * ------------------------------------------------------------------ */
  const lbState = {
    images: [],
    idx: 0,
    scale: 1,
    tx: 0,
    ty: 0,
    startX: 0,
    startDist: 0,
    startScale: 1,
    lastTap: 0,
    dragging: false,
    dragMoved: false,
    dragStartX: 0,
    dragStartY: 0,
    dragBaseTx: 0,
    dragBaseTy: 0,
    prevBodyOverflow: "",
    prevHtmlOverflow: "",
  };

  function svgToDataUrl(svgEl) {
    try {
      const clone = svgEl.cloneNode(true);
      if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      const str = new XMLSerializer().serializeToString(clone);
      return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(str);
    } catch {
      return "";
    }
  }

  function extractMediaSource(el) {
    if (!el) return "";
    if (el.tagName === "IMG") return el.currentSrc || el.src || "";
    if (el.tagName === "SVG" || el.tagName === "svg") return svgToDataUrl(el);
    const img = el.querySelector?.("img");
    if (img) return img.currentSrc || img.src || "";
    const svg = el.querySelector?.("svg");
    if (svg) return svgToDataUrl(svg);
    return "";
  }

  function ensureLightbox() {
    let el = document.getElementById("velLightbox");
    if (el && el.parentElement !== document.body) {
      document.body.appendChild(el);
    }
    if (el) return el;

    el = document.createElement("div");
    el.id = "velLightbox";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Fullscreen product image viewer");
    el.innerHTML = `
      <div class="vel-lb-top">
        <span class="vel-lb-count" id="velLbCount">1 / 1</span>
        <div class="vel-lb-controls">
          <button type="button" class="vel-lb-btn" id="velLbZoomOut" aria-label="Zoom out">−</button>
          <span class="vel-lb-zoom-pct" id="velLbZoomPct">100%</span>
          <button type="button" class="vel-lb-btn" id="velLbZoomIn" aria-label="Zoom in">+</button>
          <button type="button" class="vel-lb-btn" id="velLbReset" aria-label="Reset zoom" style="font-size:12px;">1:1</button>
          <button type="button" class="vel-lb-btn vel-lb-close" id="velLbClose" aria-label="Close fullscreen viewer">✕</button>
        </div>
      </div>
      <div class="vel-lb-stage" id="velLbStage">
        <button type="button" class="vel-lb-arrow prev" id="velLbPrev" aria-label="Previous image">‹</button>
        <img class="vel-lb-img" id="velLbImg" alt="Product view" draggable="false" />
        <button type="button" class="vel-lb-arrow next" id="velLbNext" aria-label="Next image">›</button>
      </div>
      <div class="vel-lb-dots" id="velLbDots"></div>
    `;
    document.body.appendChild(el);

    const img = el.querySelector("#velLbImg");
    const stage = el.querySelector("#velLbStage");
    const zoomPct = el.querySelector("#velLbZoomPct");

    const clampPan = () => {
      if (lbState.scale <= 1) { lbState.tx = 0; lbState.ty = 0; return; }
      const rect = stage.getBoundingClientRect();
      const maxX = Math.max(0, (rect.width * (lbState.scale - 1)) / 2);
      const maxY = Math.max(0, (rect.height * (lbState.scale - 1)) / 2);
      lbState.tx = Math.max(-maxX, Math.min(maxX, lbState.tx));
      lbState.ty = Math.max(-maxY, Math.min(maxY, lbState.ty));
    };

    const applyTransform = () => {
      clampPan();
      img.style.transform = `translate(${lbState.tx}px, ${lbState.ty}px) scale(${lbState.scale})`;
      img.classList.toggle("is-zoomed", lbState.scale > 1);
      if (zoomPct) zoomPct.textContent = `${Math.round(lbState.scale * 100)}%`;
    };

    const resetZoom = () => {
      lbState.scale = 1;
      lbState.tx = 0;
      lbState.ty = 0;
      img.classList.remove("is-dragging");
      applyTransform();
    };

    const setZoom = (nextScale) => {
      const s = Math.max(1, Math.min(4, +nextScale.toFixed(2)));
      lbState.scale = s;
      if (s === 1) { lbState.tx = 0; lbState.ty = 0; }
      applyTransform();
    };

    const go = (delta) => {
      if (lbState.images.length <= 1) return;
      lbState.idx = (lbState.idx + delta + lbState.images.length) % lbState.images.length;
      resetZoom();
      renderLb();
    };

    function renderLb() {
      img.src = lbState.images[lbState.idx] || "";
      el.querySelector("#velLbCount").textContent = `${lbState.idx + 1} / ${lbState.images.length}`;
      el.querySelector("#velLbPrev").style.display = lbState.images.length > 1 ? "" : "none";
      el.querySelector("#velLbNext").style.display = lbState.images.length > 1 ? "" : "none";
      el.querySelector("#velLbDots").innerHTML = lbState.images.length > 1
        ? lbState.images.map((_, i) => `<button type="button" class="vel-lb-dot ${i === lbState.idx ? "is-active" : ""}" data-lb-dot="${i}" aria-label="View image ${i + 1}"></button>`).join("")
        : "";
      el.querySelectorAll("[data-lb-dot]").forEach((d) => {
        d.onclick = (ev) => {
          ev.stopPropagation();
          lbState.idx = Number(d.dataset.lbDot);
          resetZoom();
          renderLb();
        };
      });
    }

    const closeLb = () => {
      if (!el.classList.contains("is-open")) return;
      el.classList.remove("is-open");
      resetZoom();
      document.body.style.overflow = lbState.prevBodyOverflow;
      document.documentElement.style.overflow = lbState.prevHtmlOverflow;
    };

    el._open = (imgs, startIdx = 0) => {
      const clean = (imgs || []).filter(Boolean);
      if (!clean.length) return;
      if (!el.classList.contains("is-open")) {
        lbState.prevBodyOverflow = document.body.style.overflow;
        lbState.prevHtmlOverflow = document.documentElement.style.overflow;
      }
      lbState.images = clean;
      lbState.idx = Math.min(Math.max(0, startIdx), clean.length - 1);
      resetZoom();
      renderLb();
      el.classList.add("is-open");
      document.body.style.overflow = "hidden";
      document.documentElement.style.overflow = "hidden";
    };

    // Buttons
    el.querySelector("#velLbClose").onclick = (e) => { e.stopPropagation(); closeLb(); };
    el.querySelector("#velLbPrev").onclick = (e) => { e.stopPropagation(); go(-1); };
    el.querySelector("#velLbNext").onclick = (e) => { e.stopPropagation(); go(1); };
    el.querySelector("#velLbZoomIn").onclick = (e) => { e.stopPropagation(); setZoom(lbState.scale + 0.5); };
    el.querySelector("#velLbZoomOut").onclick = (e) => { e.stopPropagation(); setZoom(lbState.scale - 0.5); };
    el.querySelector("#velLbReset").onclick = (e) => { e.stopPropagation(); resetZoom(); };

    // Clicking dark backdrop closes viewer
    stage.addEventListener("click", (e) => {
      if (e.target === stage) closeLb();
    });

    // Desktop click-to-zoom (ignoring drags) + double-click toggle
    img.addEventListener("click", (e) => {
      e.stopPropagation();
      if (lbState.dragMoved) { lbState.dragMoved = false; return; }
      setZoom(lbState.scale > 1 ? 1 : 2);
    });
    img.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      setZoom(lbState.scale > 1 ? 1 : 2.5);
    });

    // Desktop mouse wheel zoom
    stage.addEventListener("wheel", (e) => {
      if (!el.classList.contains("is-open")) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setZoom(lbState.scale + delta);
    }, { passive: false });

    // Desktop mouse drag / pan when zoomed in
    img.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      lbState.dragMoved = false;
      if (lbState.scale <= 1) return;
      e.preventDefault();
      lbState.dragging = true;
      lbState.dragStartX = e.clientX;
      lbState.dragStartY = e.clientY;
      lbState.dragBaseTx = lbState.tx;
      lbState.dragBaseTy = lbState.ty;
      img.classList.add("is-dragging");
    });
    window.addEventListener("mousemove", (e) => {
      if (!lbState.dragging) return;
      const dx = e.clientX - lbState.dragStartX;
      const dy = e.clientY - lbState.dragStartY;
      if (Math.hypot(dx, dy) > 4) lbState.dragMoved = true;
      lbState.tx = lbState.dragBaseTx + dx;
      lbState.ty = lbState.dragBaseTy + dy;
      applyTransform();
    });
    window.addEventListener("mouseup", () => {
      if (!lbState.dragging) return;
      lbState.dragging = false;
      img.classList.remove("is-dragging");
    });

    // Mobile touch pinch-to-zoom, double-tap zoom & swipe navigation
    stage.addEventListener("touchstart", (e) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        lbState.startDist = Math.hypot(dx, dy);
        lbState.startScale = lbState.scale;
      } else if (e.touches.length === 1) {
        lbState.startX = e.touches[0].clientX;
        lbState.dragStartX = e.touches[0].clientX;
        lbState.dragStartY = e.touches[0].clientY;
        lbState.dragBaseTx = lbState.tx;
        lbState.dragBaseTy = lbState.ty;
        const now = Date.now();
        if (now - lbState.lastTap < 280) {
          setZoom(lbState.scale > 1 ? 1 : 2.2);
        }
        lbState.lastTap = now;
      }
    }, { passive: true });
    stage.addEventListener("touchmove", (e) => {
      if (e.touches.length === 2 && lbState.startDist > 0) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        setZoom(lbState.startScale * (Math.hypot(dx, dy) / lbState.startDist));
      } else if (e.touches.length === 1 && lbState.scale > 1) {
        lbState.tx = lbState.dragBaseTx + (e.touches[0].clientX - lbState.dragStartX);
        lbState.ty = lbState.dragBaseTy + (e.touches[0].clientY - lbState.dragStartY);
        applyTransform();
      }
    }, { passive: true });
    stage.addEventListener("touchend", (e) => {
      if (lbState.scale === 1 && e.changedTouches.length === 1) {
        const dx = e.changedTouches[0].clientX - lbState.startX;
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
      }
    }, { passive: true });

    // Keyboard navigation
    document.addEventListener("keydown", (e) => {
      if (!el.classList.contains("is-open")) return;
      if (e.key === "Escape") { e.preventDefault(); closeLb(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
      else if (e.key === "+" || e.key === "=") { e.preventDefault(); setZoom(lbState.scale + 0.5); }
      else if (e.key === "-") { e.preventDefault(); setZoom(lbState.scale - 0.5); }
      else if (e.key === "0") { e.preventDefault(); resetZoom(); }
    });

    return el;
  }

  function openLightbox(images, startIdx = 0) {
    ensureLightbox()._open(images, startIdx);
  }

  /* ------------------------------------------------------------------
   * 3. Native Web Share + WhatsApp / Copy Link fallback (PDP Only)
   * ------------------------------------------------------------------ */
  function getShareUrl(productId) {
    const u = new URL(location.href);
    u.searchParams.set("product", productId);
    u.hash = `product/${encodeURIComponent(productId)}`;
    return u.toString();
  }

  function ensureShareModal() {
    let m = document.getElementById("velShareModal");
    if (m) return m;
    m = document.createElement("div");
    m.id = "velShareModal";
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-label", "Share product");
    m.innerHTML = `
      <div class="vel-share-box">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <div class="vel-share-title">Share Garment</div>
          <button type="button" id="velShareClose" aria-label="Close share dialog" style="border:none;background:none;font-size:20px;cursor:pointer;color:#111110;padding:4px 8px;">✕</button>
        </div>
        <div id="velShareName" style="font-size:13px;color:#625D55;line-height:1.45;"></div>
        <div class="vel-share-actions">
          <button type="button" id="velShareCopyBtn" class="vel-share-primary">Copy Product Link</button>
          <a id="velShareWaBtn" class="vel-share-wa" target="_blank" rel="noopener">Share on WhatsApp</a>
        </div>
      </div>
    `;
    document.body.appendChild(m);
    m.querySelector("#velShareClose").onclick = () => m.classList.remove("is-open");
    m.onclick = (e) => { if (e.target === m) m.classList.remove("is-open"); };
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && m.classList.contains("is-open")) m.classList.remove("is-open");
    });
    m.querySelector("#velShareCopyBtn").onclick = async () => {
      const url = m.dataset.shareUrl || "";
      const btn = m.querySelector("#velShareCopyBtn");
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        const tmp = document.createElement("textarea");
        tmp.value = url;
        tmp.style.position = "fixed";
        tmp.style.opacity = "0";
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand("copy");
        tmp.remove();
      }
      btn.textContent = "Link Copied";
      setTimeout(() => { btn.textContent = "Copy Product Link"; }, 1800);
    };
    return m;
  }

  async function fetchProductImageFile(product) {
    try {
      const imgUrl = product?.images?.[0]?.url || product?.primaryImage || product?.image || "";
      if (!imgUrl || !/^https?:\/\//i.test(imgUrl)) return null;
      const resp = await fetch(imgUrl);
      if (!resp.ok) return null;
      const blob = await resp.blob();
      if (!blob.type.startsWith("image/")) return null;
      const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
      return new File([blob], `velora-${product.id || "product"}.${ext}`, { type: blob.type });
    } catch {
      return null;
    }
  }

  async function shareProduct(productId) {
    const prods = window.VeloraStorefrontSync?.getCurrentCatalog?.() || [];
    const p = prods.find((x) => String(x.id) === String(productId));
    const url = getShareUrl(productId);
    const priceStr = p && Number.isFinite(Number(p.price)) ? `₹${Number(p.price).toLocaleString("en-IN")}` : "";
    const title = p ? `${p.name} — VÉLORA` : "VÉLORA — WEAR YOUR VIBE.";
    const text = p
      ? `${p.name}${priceStr ? ` (${priceStr})` : ""} · VÉLORA — WEAR YOUR VIBE.`
      : "Discover VÉLORA — WEAR YOUR VIBE. Direct Garment House, Erode.";

    if (navigator.share) {
      try {
        const shareData = { title, text, url };
        if (navigator.canShare) {
          const imgFile = await fetchProductImageFile(p);
          if (imgFile && navigator.canShare({ files: [imgFile] })) {
            shareData.files = [imgFile];
          }
        }
        await navigator.share(shareData);
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }

    const m = ensureShareModal();
    m.dataset.shareUrl = url;
    m.querySelector("#velShareName").textContent = p
      ? `${p.name}${priceStr ? ` · ${priceStr}` : ""} — VÉLORA`
      : "VÉLORA — WEAR YOUR VIBE.";
    m.querySelector("#velShareCopyBtn").textContent = "Copy Product Link";
    m.querySelector("#velShareWaBtn").href = `https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`;
    m.classList.add("is-open");
  }

  /* ------------------------------------------------------------------
   * 4. Global Bindings (NO homepage/card share buttons!)
   * ------------------------------------------------------------------ */
  function bindGlobal() {
    // Fallback delegation for any standalone PDP <img> click inside mobile/legacy PDP gallery
    document.addEventListener("click", (e) => {
      if (e.target?.closest?.(".pdp-share-btn, .pdp-nav-arrow, .pdp-thumb, .mob-pdp-dot, .vm-pdp-fab")) return;
      const slide = e.target?.closest?.(".mob-pdp-slide, .mob-pdp-gallery img, .pdp-main-media img");
      if (!slide) return;
      if (slide.classList.contains("mob-pdp-slide")) {
        const track = slide.closest(".mob-pdp-track");
        const slides = track ? Array.from(track.querySelectorAll(".mob-pdp-slide")) : [slide];
        const imgs = slides.map(extractMediaSource).filter(Boolean);
        const startIdx = Math.max(0, slides.indexOf(slide));
        if (imgs.length) openLightbox(imgs, startIdx);
        return;
      }
      const container = slide.closest(".mob-pdp-gallery, .pdp-main-media") || document;
      const imgs = Array.from(container.querySelectorAll("img")).map((i) => i.currentSrc || i.src).filter(Boolean);
      const startIdx = Math.max(0, imgs.indexOf(slide.currentSrc || slide.src));
      if (imgs.length) openLightbox(imgs, startIdx);
    });

    // Honor shared ?product=<id> URLs automatically
    const params = new URLSearchParams(location.search);
    const sharedPid = params.get("product");
    if (sharedPid) {
      setTimeout(() => {
        if (!location.hash.includes(sharedPid)) location.hash = `#product/${encodeURIComponent(sharedPid)}`;
      }, 350);
    }
  }

  function init() {
    injectEnhancementStyles();
    mountSplash();
    bindGlobal();
  }

  window.VeloraEnhancements = {
    openLightbox,
    shareProduct,
    extractMediaSource,
    SHARE_SVG,
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
