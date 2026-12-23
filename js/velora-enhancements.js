/* ============================================================================
 * VÉLORA — Production Enhancements Module (Phase 6, 8, 9, 10, 11)
 *  1. Mobile Splash Screen (matching VÉLORA Wear Your Vibe brand reference)
 *  2. Full-Screen Product Image Lightbox (pinch-to-zoom, double-tap, swipe, kb)
 *  3. Native Web Share + WhatsApp / Copy Link fallback + permanent ?product= URLs
 *  4. Safe-area mobile bottom navigation & policy links polish
 * Zero mock data. Zero secret keys.
 * ============================================================================ */
(function () {
  "use strict";

  function injectEnhancementStyles() {
    if (document.getElementById("veloraEnhStyles")) return;
    const style = document.createElement("style");
    style.id = "veloraEnhStyles";
    style.textContent = `
      /* Mobile Splash Screen (once per session, mobile viewports) */
      #velSplash {
        position: fixed; inset: 0; z-index: 99999; background: #0B0B0A; color: #FAF8F4;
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

      /* Full-Screen Product Image Lightbox Viewer */
      #velLightbox {
        position: fixed; inset: 0; z-index: 99990; background: rgba(10,10,9,0.96);
        display: none; flex-direction: column; align-items: center; justify-content: center;
        touch-action: none; user-select: none;
      }
      #velLightbox.is-open { display: flex; }
      .vel-lb-top {
        position: absolute; top: 0; left: 0; right: 0; padding: max(14px, env(safe-area-inset-top)) 16px 12px;
        display: flex; align-items: center; justify-content: space-between; z-index: 3; color: #FAF8F4;
      }
      .vel-lb-btn {
        background: rgba(250,248,244,0.14); color: #FAF8F4; border: 1px solid rgba(250,248,244,0.28);
        border-radius: 99px; min-width: 38px; height: 38px; padding: 0 12px; cursor: pointer;
        font-family: "Inter", system-ui, sans-serif; font-size: 14px; font-weight: 600;
      }
      .vel-lb-btn:hover { background: rgba(250,248,244,0.26); }
      .vel-lb-stage {
        flex: 1; width: 100%; display: flex; align-items: center; justify-content: center; overflow: hidden; position: relative;
      }
      .vel-lb-img {
        max-width: 94vw; max-height: 80vh; object-fit: contain; transform-origin: center center;
        transition: transform 0.16s ease-out; cursor: zoom-in;
      }
      .vel-lb-arrow {
        position: absolute; top: 50%; transform: translateY(-50%); z-index: 2;
        background: rgba(250,248,244,0.14); color: #FAF8F4; border: none; width: 42px; height: 42px;
        border-radius: 50%; font-size: 20px; cursor: pointer; display: flex; align-items: center; justify-content: center;
      }
      .vel-lb-arrow.prev { left: 12px; }
      .vel-lb-arrow.next { right: 12px; }
      .vel-lb-dots {
        position: absolute; bottom: max(18px, env(safe-area-inset-bottom)); left: 0; right: 0;
        display: flex; justify-content: center; gap: 7px; z-index: 3;
      }
      .vel-lb-dot { width: 7px; height: 7px; border-radius: 50%; background: rgba(250,248,244,0.35); border: none; padding: 0; cursor: pointer; }
      .vel-lb-dot.is-active { background: #FAF8F4; width: 18px; border-radius: 99px; }

      /* Share button & fallback modal */
      .vel-share-card-btn {
        position: absolute; left: 8px; bottom: 8px; z-index: 4; width: 32px; height: 32px;
        border-radius: 50%; background: rgba(255,255,255,0.92); color: #111110; border: 1px solid rgba(17,17,16,0.12);
        display: inline-flex; align-items: center; justify-content: center; cursor: pointer; font-size: 13px;
        box-shadow: 0 2px 8px rgba(0,0,0,0.08);
      }
      #velShareModal {
        position: fixed; inset: 0; z-index: 99985; background: rgba(0,0,0,0.55);
        display: none; align-items: center; justify-content: center; padding: 16px;
      }
      #velShareModal.is-open { display: flex; }
      .vel-share-box {
        background: #FAF8F4; color: #111110; border-radius: 10px; padding: 20px; width: 100%; max-width: 380px;
        box-shadow: 0 18px 48px rgba(0,0,0,0.3); font-family: "Inter", system-ui, sans-serif;
      }

      /* Safe-area spacing for mobile bottom navigation */
      @media (max-width: 767px) {
        body { padding-bottom: calc(74px + env(safe-area-inset-bottom, 0px)) !important; }
      }
    `;
    document.head.appendChild(style);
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
   * 2. Full-Screen Product Image Lightbox (Zoom, Pinch, Swipe, Keyboard)
   * ------------------------------------------------------------------ */
  const lbState = { images: [], idx: 0, scale: 1, tx: 0, ty: 0, startX: 0, startDist: 0, startScale: 1, lastTap: 0 };

  function ensureLightbox() {
    let el = document.getElementById("velLightbox");
    if (el) return el;
    el = document.createElement("div");
    el.id = "velLightbox";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Product image viewer");
    el.innerHTML = `
      <div class="vel-lb-top">
        <span id="velLbCount" style="font-size:13px;font-weight:600;">1 / 1</span>
        <div style="display:flex;gap:8px;align-items:center;">
          <button type="button" class="vel-lb-btn" id="velLbZoomOut" aria-label="Zoom out">−</button>
          <button type="button" class="vel-lb-btn" id="velLbZoomIn" aria-label="Zoom in">+</button>
          <button type="button" class="vel-lb-btn" id="velLbClose" aria-label="Close viewer">✕</button>
        </div>
      </div>
      <div class="vel-lb-stage" id="velLbStage">
        <button type="button" class="vel-lb-arrow prev" id="velLbPrev" aria-label="Previous image">‹</button>
        <img class="vel-lb-img" id="velLbImg" alt="Product view" />
        <button type="button" class="vel-lb-arrow next" id="velLbNext" aria-label="Next image">›</button>
      </div>
      <div class="vel-lb-dots" id="velLbDots"></div>
    `;
    document.body.appendChild(el);

    const img = el.querySelector("#velLbImg");
    const applyTransform = () => {
      img.style.transform = `translate(${lbState.tx}px, ${lbState.ty}px) scale(${lbState.scale})`;
      img.style.cursor = lbState.scale > 1 ? "zoom-out" : "zoom-in";
    };
    const resetZoom = () => { lbState.scale = 1; lbState.tx = 0; lbState.ty = 0; applyTransform(); };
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
        ? lbState.images.map((_, i) => `<button type="button" class="vel-lb-dot ${i === lbState.idx ? "is-active" : ""}" data-lb-dot="${i}" aria-label="Image ${i + 1}"></button>`).join("")
        : "";
      el.querySelectorAll("[data-lb-dot]").forEach((d) => {
        d.onclick = () => { lbState.idx = Number(d.dataset.lbDot); resetZoom(); renderLb(); };
      });
    }

    el._open = (imgs, startIdx = 0) => {
      lbState.images = imgs.filter(Boolean);
      if (!lbState.images.length) return;
      lbState.idx = Math.min(Math.max(0, startIdx), lbState.images.length - 1);
      resetZoom();
      renderLb();
      el.classList.add("is-open");
      document.body.style.overflow = "hidden";
    };

    const closeLb = () => { el.classList.remove("is-open"); document.body.style.overflow = ""; };
    el.querySelector("#velLbClose").onclick = closeLb;
    el.querySelector("#velLbPrev").onclick = () => go(-1);
    el.querySelector("#velLbNext").onclick = () => go(1);
    el.querySelector("#velLbZoomIn").onclick = () => { lbState.scale = Math.min(4, +(lbState.scale + 0.5).toFixed(2)); applyTransform(); };
    el.querySelector("#velLbZoomOut").onclick = () => { lbState.scale = Math.max(1, +(lbState.scale - 0.5).toFixed(2)); if (lbState.scale === 1) { lbState.tx = 0; lbState.ty = 0; } applyTransform(); };

    img.addEventListener("dblclick", () => { lbState.scale = lbState.scale > 1 ? 1 : 2.2; if (lbState.scale === 1) { lbState.tx = 0; lbState.ty = 0; } applyTransform(); });

    const stage = el.querySelector("#velLbStage");
    stage.addEventListener("touchstart", (e) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        lbState.startDist = Math.hypot(dx, dy);
        lbState.startScale = lbState.scale;
      } else if (e.touches.length === 1) {
        lbState.startX = e.touches[0].clientX;
        const now = Date.now();
        if (now - lbState.lastTap < 280) {
          lbState.scale = lbState.scale > 1 ? 1 : 2.2;
          if (lbState.scale === 1) { lbState.tx = 0; lbState.ty = 0; }
          applyTransform();
        }
        lbState.lastTap = now;
      }
    }, { passive: true });
    stage.addEventListener("touchmove", (e) => {
      if (e.touches.length === 2 && lbState.startDist > 0) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        lbState.scale = Math.max(1, Math.min(4, lbState.startScale * (Math.hypot(dx, dy) / lbState.startDist)));
        applyTransform();
      }
    }, { passive: true });
    stage.addEventListener("touchend", (e) => {
      if (lbState.scale === 1 && e.changedTouches.length === 1) {
        const dx = e.changedTouches[0].clientX - lbState.startX;
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
      }
    }, { passive: true });

    document.addEventListener("keydown", (e) => {
      if (!el.classList.contains("is-open")) return;
      if (e.key === "Escape") closeLb();
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
    });

    return el;
  }

  function openLightbox(images, startIdx = 0) {
    ensureLightbox()._open(images, startIdx);
  }

  /* ------------------------------------------------------------------
   * 3. Native Web Share + WhatsApp / Copy Link fallback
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
    m.innerHTML = `
      <div class="vel-share-box">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <strong style="font-size:15px;">Share Product</strong>
          <button type="button" id="velShareClose" style="border:none;background:none;font-size:18px;cursor:pointer;">✕</button>
        </div>
        <div id="velShareName" style="font-size:13px;color:#625D55;margin-bottom:10px;"></div>
        <input id="velShareUrlInp" readonly style="width:100%;padding:8px 10px;border:1px solid #D9D3C7;border-radius:4px;font-size:12px;margin-bottom:12px;" />
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" id="velShareCopyBtn" style="flex:1;padding:10px;border:none;border-radius:4px;background:#111110;color:#FAF8F4;font-weight:600;cursor:pointer;">Copy Link</button>
          <a id="velShareWaBtn" target="_blank" rel="noopener" style="flex:1;text-align:center;padding:10px;border:1px solid #15803D;border-radius:4px;color:#15803D;text-decoration:none;font-weight:600;">WhatsApp</a>
        </div>
      </div>
    `;
    document.body.appendChild(m);
    m.querySelector("#velShareClose").onclick = () => m.classList.remove("is-open");
    m.onclick = (e) => { if (e.target === m) m.classList.remove("is-open"); };
    m.querySelector("#velShareCopyBtn").onclick = async () => {
      const url = m.querySelector("#velShareUrlInp").value;
      try { await navigator.clipboard.writeText(url); m.querySelector("#velShareCopyBtn").textContent = "Copied!"; }
      catch { m.querySelector("#velShareUrlInp").select(); document.execCommand("copy"); }
    };
    return m;
  }

  async function shareProduct(productId) {
    const prods = window.VeloraStorefrontSync?.getCurrentCatalog?.() || [];
    const p = prods.find((x) => String(x.id) === String(productId));
    const url = getShareUrl(productId);
    const title = p ? `${p.name} — VÉLORA` : "VÉLORA — WEAR YOUR VIBE.";
    const text = p ? `Check out ${p.name} (₹${p.price}) on VÉLORA — WEAR YOUR VIBE.` : "Discover VÉLORA — Direct Garment House, Erode.";

    if (navigator.share) {
      try { await navigator.share({ title, text, url }); return; }
      catch (err) { if (err && err.name === "AbortError") return; }
    }
    const m = ensureShareModal();
    m.querySelector("#velShareName").textContent = p ? `${p.name} · ₹${p.price}` : "VÉLORA Garment";
    m.querySelector("#velShareUrlInp").value = url;
    m.querySelector("#velShareCopyBtn").textContent = "Copy Link";
    m.querySelector("#velShareWaBtn").href = `https://wa.me/?text=${encodeURIComponent(text + " " + url)}`;
    m.classList.add("is-open");
  }

  /* ------------------------------------------------------------------
   * 4. Wire click-to-zoom on PDP photos & add Share buttons dynamically
   * ------------------------------------------------------------------ */
  function decorateCards() {
    document.querySelectorAll(".product-card[data-product-id], .mob-product-card[data-product-id]").forEach((card) => {
      const pid = card.getAttribute("data-product-id");
      const media = card.querySelector(".card-media, .mob-card-media");
      if (!pid || !media || media.querySelector(".vel-share-card-btn")) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "vel-share-card-btn";
      b.setAttribute("aria-label", "Share product");
      b.title = "Share product";
      b.textContent = "↗";
      b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); shareProduct(pid); };
      media.appendChild(b);
    });
  }

  function bindGlobal() {
    // Click any PDP gallery <img> to open full-screen zoom/pinch lightbox
    document.addEventListener("click", (e) => {
      const img = e.target?.closest?.(".pdp-gallery img, .pdp-main-media img, .mob-pdp-gallery img");
      if (!img) return;
      const container = img.closest(".pdp-gallery, .pdp-main-media, .mob-pdp-gallery") || document;
      const imgs = Array.from(container.querySelectorAll("img")).map((i) => i.currentSrc || i.src).filter(Boolean);
      const startIdx = Math.max(0, imgs.indexOf(img.currentSrc || img.src));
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

    const mo = new MutationObserver(() => decorateCards());
    mo.observe(document.body, { childList: true, subtree: true });
    decorateCards();
  }

  function init() {
    injectEnhancementStyles();
    mountSplash();
    bindGlobal();
  }

  window.VeloraEnhancements = { openLightbox, shareProduct };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
