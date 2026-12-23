/* ============================================================================
 * VÉLORA — Dedicated Mobile Fashion App Experience (<= 767px ONLY)
 * Built strictly from the VÉLORA mobile reference design.
 * Desktop (>= 768px) is 100% untouched.
 * Shares real live catalog, auth, wishlist, cart, share & lightbox systems.
 * Zero mock products, zero fake reviews, zero demo checkout.
 * ============================================================================ */
(function () {
  "use strict";

  const MQ = window.matchMedia("(max-width: 767px)");
  const mState = {
    view: "home", // home | categories | collection | pdp | cart | wishlist | account
    catFilter: "all",
    search: "",
    sort: "featured",
    pdpId: null,
    pdpSize: "M",
    pdpColorIdx: 0,
    cart: [],
    wishlist: [],
  };

  // Load persisted wishlist & cart keys safely (no passwords/secrets)
  function loadLocalBag() {
    try {
      const raw = JSON.parse(localStorage.getItem("velora_mobile_bag_v1") || "[]");
      if (Array.isArray(raw)) mState.cart = raw;
    } catch {}
    try {
      const wl = JSON.parse(localStorage.getItem("velora_mobile_wl_v1") || "[]");
      if (Array.isArray(wl)) mState.wishlist = wl;
    } catch {}
  }
  function saveLocalBag() {
    try { localStorage.setItem("velora_mobile_bag_v1", JSON.stringify(mState.cart)); } catch {}
    try { localStorage.setItem("velora_mobile_wl_v1", JSON.stringify(mState.wishlist)); } catch {}
  }

  function esc(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function inr(n) {
    return "₹" + Math.round(Number(n || 0)).toLocaleString("en-IN");
  }
  function getProducts() {
    return window.VeloraStorefrontSync?.getCurrentCatalog?.() || [];
  }
  function getProdImg(p, colorIdx = 0) {
    const col = p?.colors?.[colorIdx];
    if (col?.imageUrl) return col.imageUrl;
    if (p?.imageUrl) return p.imageUrl;
    if (p?.galleryUrls?.length) return p.galleryUrls[0];
    return "";
  }
  function priceParts(p) {
    const price = Number(p?.price || 0);
    const mrp = Number(p?.regularPrice || price);
    const off = mrp > price && price > 0 ? Math.round(((mrp - price) / mrp) * 100) : 0;
    return { price, mrp, off };
  }
  function cartCount() {
    return mState.cart.reduce((s, it) => s + Number(it.qty || 1), 0);
  }
  function toggleWish(pid) {
    const i = mState.wishlist.indexOf(pid);
    if (i >= 0) mState.wishlist.splice(i, 1);
    else mState.wishlist.push(pid);
    saveLocalBag();
    render();
  }
  function addToCart(pid, colorName, size, qty = 1) {
    const ex = mState.cart.find((it) => it.id === pid && it.color === colorName && it.size === size);
    if (ex) ex.qty += qty;
    else mState.cart.push({ id: pid, color: colorName, size, qty });
    saveLocalBag();
    toastMsg("Added to bag");
    render();
  }
  function toastMsg(txt) {
    let t = document.getElementById("vmToast");
    if (!t) {
      t = document.createElement("div");
      t.id = "vmToast";
      t.style.cssText = "position:fixed;left:50%;bottom:88px;transform:translateX(-50%);z-index:100001;background:#111110;color:#FAF8F4;padding:9px 16px;border-radius:99px;font-size:12px;font-weight:600;box-shadow:0 6px 20px rgba(0,0,0,0.28);pointer-events:none;opacity:0;transition:opacity 0.2s;";
      document.body.appendChild(t);
    }
    t.textContent = txt;
    t.style.opacity = "1";
    clearTimeout(t._tm);
    t._tm = setTimeout(() => { t.style.opacity = "0"; }, 1800);
  }

  function injectStyles() {
    if (document.getElementById("veloraMobileAppCSS")) return;
    const st = document.createElement("style");
    st.id = "veloraMobileAppCSS";
    st.textContent = `
      #veloraMobileApp { display: none; }
      @media (max-width: 767px) {
        body.vm-active > header,
        body.vm-active > main,
        body.vm-active > footer,
        body.vm-active > .desktop-shell,
        body.vm-active > .site-header,
        body.vm-active > .site-footer,
        body.vm-active > .mobile-shell,
        body.vm-active > .announcement-bar,
        body.vm-active #announcementBar,
        body.vm-active #vbAccountLauncher { display: none !important; }

        body.vm-active {
          margin: 0 !important;
          background: #F6F5F2 !important;
          color: #111110 !important;
          font-family: "Inter", system-ui, -apple-system, sans-serif !important;
          padding-bottom: calc(74px + env(safe-area-inset-bottom, 0px)) !important;
          overflow-x: hidden !important;
        }
        #veloraMobileApp {
          display: block;
          min-height: 100vh;
          background: #F6F5F2;
          color: #111110;
          padding-bottom: calc(82px + env(safe-area-inset-bottom, 0px));
        }

        /* Header */
        .vm-top {
          position: sticky; top: 0; z-index: 40;
          background: #FFFFFF;
          padding: max(10px, env(safe-area-inset-top)) 16px 10px;
          display: flex; align-items: center; justify-content: space-between;
          border-bottom: 1px solid #EFECE6;
        }
        .vm-logo {
          font-family: "Cormorant Garamond", Georgia, serif;
          font-size: 23px; font-weight: 600; letter-spacing: 0.14em; color: #111110;
        }
        .vm-top-title { font-size: 16px; font-weight: 700; color: #111110; }
        .vm-icon-row { display: flex; align-items: center; gap: 10px; }
        .vm-icon-btn {
          position: relative; width: 38px; height: 38px; border-radius: 50%;
          border: none; background: transparent; color: #111110;
          display: inline-flex; align-items: center; justify-content: center; cursor: pointer; padding: 0;
        }
        .vm-icon-btn svg { width: 21px; height: 21px; stroke-width: 1.9; }
        .vm-badge {
          position: absolute; top: 3px; right: 2px; min-width: 16px; height: 16px;
          border-radius: 99px; background: #D92D20; color: #fff; font-size: 10px; font-weight: 700;
          display: inline-flex; align-items: center; justify-content: center; padding: 0 4px;
        }

        /* Search Bar */
        .vm-search-wrap { padding: 10px 14px 12px; background: #FFFFFF; }
        .vm-search-box {
          display: flex; align-items: center; gap: 8px;
          background: #F1F0EC; border-radius: 99px; padding: 10px 14px;
        }
        .vm-search-box input {
          flex: 1; border: none; background: transparent; outline: none;
          font-size: 14px; color: #111110; font-family: inherit;
        }

        /* Campaign Hero Banner */
        .vm-hero {
          margin: 12px 14px 16px; border-radius: 18px; overflow: hidden;
          background: #141413; color: #FAF8F4; position: relative;
          min-height: 210px; display: flex; align-items: center;
          box-shadow: 0 10px 26px rgba(0,0,0,0.14);
        }
        .vm-hero-img {
          position: absolute; inset: 0; width: 100%; height: 100%;
          object-fit: cover; opacity: 0.48;
        }
        .vm-hero-copy { position: relative; z-index: 2; padding: 22px 20px; max-width: 72%; }
        .vm-hero-h {
          font-family: "Inter", system-ui, sans-serif; font-size: 26px; font-weight: 800;
          line-height: 1.1; margin: 0 0 8px; letter-spacing: -0.02em;
        }
        .vm-hero-sub { font-size: 12.5px; color: #E2DED5; margin: 0 0 14px; line-height: 1.4; }
        .vm-hero-cta {
          display: inline-flex; align-items: center; gap: 6px;
          background: #FFFFFF; color: #111110; border: none; border-radius: 99px;
          padding: 9px 18px; font-size: 13px; font-weight: 700; cursor: pointer;
        }

        /* Circular Category Shortcuts */
        .vm-cat-circles {
          display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px;
          padding: 0 14px 16px;
        }
        .vm-cc-btn {
          border: none; background: transparent; padding: 0; cursor: pointer;
          display: flex; flex-direction: column; align-items: center; gap: 6px;
        }
        .vm-cc-ring {
          width: 68px; height: 68px; border-radius: 50%; overflow: hidden;
          background: #EAE7E0; border: 1px solid #DFDAD0;
          display: flex; align-items: center; justify-content: center;
          font-weight: 700; font-size: 11px; color: #3D3A35;
        }
        .vm-cc-ring img { width: 100%; height: 100%; object-fit: cover; }
        .vm-cc-lbl { font-size: 11.5px; font-weight: 600; color: #111110; }

        /* Section Headings */
        .vm-sec-head {
          display: flex; align-items: center; justify-content: space-between;
          padding: 4px 14px 10px;
        }
        .vm-sec-title { font-size: 16px; font-weight: 800; color: #111110; margin: 0; }
        .vm-sec-link { border: none; background: transparent; color: #111110; font-size: 12.5px; font-weight: 600; cursor: pointer; }

        /* 2-Col Product Grid & Cards */
        .vm-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 11px; padding: 0 14px 18px; }
        .vm-card {
          background: #FFFFFF; border-radius: 14px; overflow: hidden;
          border: 1px solid #ECE8E0; display: flex; flex-direction: column;
        }
        .vm-card-media {
          position: relative; aspect-ratio: 3/3.6; background: #EFEDE8; overflow: hidden; cursor: pointer;
          display: flex; align-items: center; justify-content: center;
        }
        .vm-card-media img { width: 100%; height: 100%; object-fit: cover; display: block; }
        .vm-card-ph { font-size: 11px; color: #7C766C; font-weight: 600; text-align: center; padding: 8px; }
        .vm-wish-fab {
          position: absolute; top: 8px; right: 8px; width: 30px; height: 30px; border-radius: 50%;
          border: none; background: rgba(255,255,255,0.94); color: #111110;
          display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
          box-shadow: 0 2px 6px rgba(0,0,0,0.08);
        }
        .vm-wish-fab.is-saved { color: #D92D20; }
        .vm-card-body { padding: 9px 10px 10px; }
        .vm-card-title {
          font-size: 12.5px; font-weight: 700; color: #111110; margin: 0 0 4px;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;
        }
        .vm-price-row { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
        .vm-price-now { font-size: 13.5px; font-weight: 800; color: #111110; }
        .vm-price-mrp { font-size: 11px; color: #8A847A; text-decoration: line-through; }
        .vm-off-pill {
          background: #111110; color: #FFFFFF; border-radius: 99px;
          padding: 2px 6px; font-size: 9.5px; font-weight: 700;
        }
        .vm-off-pill.is-red { background: #DC2626; }

        /* Filter Pill Strip */
        .vm-pills {
          display: flex; gap: 8px; overflow-x: auto; padding: 10px 14px;
          scrollbar-width: none; background: #FFFFFF;
        }
        .vm-pills::-webkit-scrollbar { display: none; }
        .vm-pill {
          flex-shrink: 0; border: 1px solid #DFDAD0; background: #FFFFFF; color: #111110;
          border-radius: 99px; padding: 7px 14px; font-size: 12.5px; font-weight: 600; cursor: pointer;
        }
        .vm-pill.is-active { background: #111110; color: #FFFFFF; border-color: #111110; }

        /* Category Tall Cards */
        .vm-cat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 11px; padding: 12px 14px; }
        .vm-cat-tile {
          position: relative; aspect-ratio: 3/3.8; border-radius: 14px; overflow: hidden;
          border: none; padding: 0; cursor: pointer; background: #1C1B19; color: #FFFFFF; text-align: left;
        }
        .vm-cat-tile img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0.72; }
        .vm-cat-tile-lbl {
          position: absolute; left: 10px; right: 10px; bottom: 10px; z-index: 2;
          font-size: 14px; font-weight: 700; line-height: 1.2; text-shadow: 0 2px 8px rgba(0,0,0,0.45);
        }

        /* PDP */
        .vm-pdp-media { position: relative; background: #EFEDE8; aspect-ratio: 4/4.6; overflow: hidden; }
        .vm-pdp-media img { width: 100%; height: 100%; object-fit: cover; display: block; cursor: zoom-in; }
        .vm-pdp-fab {
          position: absolute; top: max(12px, env(safe-area-inset-top)); z-index: 4;
          width: 38px; height: 38px; border-radius: 50%; border: none;
          background: rgba(255,255,255,0.92); color: #111110;
          display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
          box-shadow: 0 4px 12px rgba(0,0,0,0.12);
        }
        .vm-pdp-body { background: #FFFFFF; padding: 16px 14px 20px; }
        .vm-sz-row { display: flex; gap: 8px; flex-wrap: wrap; margin: 8px 0 14px; }
        .vm-sz-btn {
          min-width: 44px; height: 38px; border-radius: 99px; border: 1px solid #D9D4C9;
          background: #FFFFFF; color: #111110; font-size: 12.5px; font-weight: 700; cursor: pointer;
        }
        .vm-sz-btn.is-active { background: #111110; color: #FFFFFF; border-color: #111110; }
        .vm-col-row { display: flex; gap: 10px; align-items: center; margin: 8px 0 16px; }
        .vm-col-dot {
          width: 28px; height: 28px; border-radius: 50%; border: 2px solid #D9D4C9;
          cursor: pointer; padding: 0;
        }
        .vm-col-dot.is-active { outline: 2px solid #111110; outline-offset: 2px; border-color: #FFFFFF; }
        .vm-pdp-actions {
          display: grid; grid-template-columns: 1fr 1fr; gap: 10px;
          padding-top: 8px;
        }
        .vm-btn-outline {
          height: 46px; border-radius: 12px; border: 1.5px solid #111110;
          background: #FFFFFF; color: #111110; font-size: 13.5px; font-weight: 700; cursor: pointer;
        }
        .vm-btn-dark {
          height: 46px; border-radius: 12px; border: none;
          background: #111110; color: #FFFFFF; font-size: 13.5px; font-weight: 700; cursor: pointer;
        }

        /* Account Dark Header (matching reference) */
        .vm-acc-head {
          background: #111110; color: #FAF8F4; padding: max(22px, env(safe-area-inset-top)) 16px 20px;
          border-radius: 0 0 22px 22px; margin-bottom: 14px;
        }
        .vm-acc-row-top { display: flex; align-items: center; gap: 12px; }
        .vm-acc-avatar {
          width: 52px; height: 52px; border-radius: 50%; border: 1.5px solid rgba(250,248,244,0.45);
          display: flex; align-items: center; justify-content: center;
          font-family: "Cormorant Garamond", serif; font-size: 24px; font-weight: 600;
        }
        .vm-acc-menu {
          margin: 0 14px; background: #FFFFFF; border-radius: 16px;
          border: 1px solid #ECE8E0; overflow: hidden;
        }
        .vm-acc-item {
          width: 100%; border: none; background: #FFFFFF; color: #111110;
          padding: 14px 16px; display: flex; align-items: center; justify-content: space-between;
          font-size: 14px; font-weight: 600; cursor: pointer; text-align: left;
          border-bottom: 1px solid #F1EFEA; text-decoration: none;
        }
        .vm-acc-item:last-child { border-bottom: none; }
        .vm-logout-btn {
          display: block; width: calc(100% - 28px); margin: 14px 14px 0;
          padding: 13px; border-radius: 12px; border: none;
          background: #FEE4E2; color: #B42318; font-size: 14px; font-weight: 700; cursor: pointer;
        }

        /* Cart / Wishlist Rows */
        .vm-list-card {
          display: flex; gap: 12px; background: #FFFFFF; border-radius: 14px;
          border: 1px solid #ECE8E0; padding: 11px; margin: 0 14px 10px;
        }
        .vm-list-img { width: 76px; height: 92px; border-radius: 10px; object-fit: cover; background: #EFEDE8; flex-shrink: 0; }
        .vm-qty-box {
          display: inline-flex; align-items: center; gap: 10px;
          border: 1px solid #E2DDD2; border-radius: 99px; padding: 3px 10px; margin-top: 6px;
        }
        .vm-qty-box button { border: none; background: transparent; font-size: 15px; font-weight: 700; cursor: pointer; color: #111110; }
        .vm-summary-card {
          margin: 12px 14px; background: #FFFFFF; border-radius: 14px;
          border: 1px solid #ECE8E0; padding: 14px;
        }

        /* Fixed 5-Item Mobile Bottom Navigation */
        .vm-bnav {
          position: fixed; left: 0; right: 0; bottom: 0; z-index: 60;
          background: rgba(255,255,255,0.97); backdrop-filter: blur(14px);
          border-top: 1px solid #EAE6DD; border-radius: 20px 20px 0 0;
          box-shadow: 0 -6px 24px rgba(0,0,0,0.08);
          display: grid; grid-template-columns: repeat(5, 1fr);
          padding: 7px 6px max(9px, env(safe-area-inset-bottom, 0px));
        }
        .vm-bnav-btn {
          position: relative; border: none; background: transparent; color: #6E685E;
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          gap: 3px; font-size: 10px; font-weight: 600; cursor: pointer; padding: 4px 2px;
        }
        .vm-bnav-btn svg { width: 20px; height: 20px; stroke-width: 1.85; }
        .vm-bnav-btn.is-active { color: #111110; font-weight: 800; }
        .vm-bnav-btn .vm-badge { top: -2px; right: 10px; }
      }
    `;
    document.head.appendChild(st);
  }

  function svgIcon(name) {
    const icons = {
      home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>`,
      grid: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`,
      heart: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`,
      user: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg>`,
      cart: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`,
      bell: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
      search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
      back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M15 18l-6-6 6-6"/></svg>`,
      share: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg>`,
    };
    return icons[name] || "";
  }

  function cardHtml(p) {
    const img = getProdImg(p, 0);
    const { price, mrp, off } = priceParts(p);
    const saved = mState.wishlist.includes(p.id);
    return `
      <div class="vm-card">
        <div class="vm-card-media" data-vm-pdp="${esc(p.id)}">
          ${img ? `<img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy" />` : `<div class="vm-card-ph">${esc(p.name)}</div>`}
          <button type="button" class="vm-wish-fab ${saved ? "is-saved" : ""}" data-vm-wish="${esc(p.id)}" aria-label="Toggle wishlist">${svgIcon("heart")}</button>
        </div>
        <div class="vm-card-body">
          <div class="vm-card-title" data-vm-pdp="${esc(p.id)}">${esc(p.name)}</div>
          <div class="vm-price-row">
            <span class="vm-price-now">${inr(price)}</span>
            ${off > 0 ? `<span class="vm-price-mrp">${inr(mrp)}</span><span class="vm-off-pill">${off}% OFF</span>` : ""}
          </div>
        </div>
      </div>
    `;
  }

  function renderHome(prods) {
    const heroImg = prods.map((p) => getProdImg(p, 0)).find(Boolean) || "";
    const filtered = mState.search.trim()
      ? prods.filter((p) => (p.name + " " + (p.tags || []).join(" ") + " " + (p.type || "")).toLowerCase().includes(mState.search.trim().toLowerCase()))
      : prods;
    const trending = filtered.slice(0, 6);
    const catMeta = [
      { key: "shirts", label: "Shirts", img: getProdImg(prods.find((p) => p.type === "shirts") || prods[0]) },
      { key: "pants", label: "Pants", img: getProdImg(prods.find((p) => p.type === "pants") || prods[1]) },
      { key: "women", label: "Women", img: getProdImg(prods[2] || prods[0]) },
      { key: "accessories", label: "Accessories", img: getProdImg(prods[3] || prods[0]) },
    ];
    return `
      <div class="vm-top">
        <span class="vm-logo">VÉLORA</span>
        <div class="vm-icon-row">
          <button type="button" class="vm-icon-btn" id="vmBellBtn" aria-label="Notifications">${svgIcon("bell")}</button>
          <button type="button" class="vm-icon-btn" data-vm-nav="cart" aria-label="Cart">${svgIcon("cart")}${cartCount() ? `<span class="vm-badge">${cartCount()}</span>` : ""}</button>
        </div>
      </div>
      <div class="vm-search-wrap">
        <div class="vm-search-box">${svgIcon("search").replace("<svg ", '<svg width="17" height="17" ')}<input id="vmSearchInp" placeholder="Search clothes..." value="${esc(mState.search)}" /></div>
      </div>
      ${!mState.search.trim() ? `
        <div class="vm-hero">
          ${heroImg ? `<img class="vm-hero-img" src="${esc(heroImg)}" alt="VÉLORA Campaign" />` : ""}
          <div class="vm-hero-copy">
            <h1 class="vm-hero-h">New Season<br>New You</h1>
            <p class="vm-hero-sub">Premium Direct Garment House · Erode</p>
            <button type="button" class="vm-hero-cta" data-vm-cat="all">Shop Now →</button>
          </div>
        </div>
        <div class="vm-cat-circles">
          ${catMeta.map((c) => `
            <button type="button" class="vm-cc-btn" data-vm-cat="${c.key}">
              <div class="vm-cc-ring">${c.img ? `<img src="${esc(c.img)}" alt="${c.label}" />` : c.label[0]}</div>
              <span class="vm-cc-lbl">${c.label}</span>
            </button>
          `).join("")}
        </div>
      ` : ""}
      <div class="vm-sec-head">
        <h2 class="vm-sec-title">${mState.search.trim() ? "Search Results" : "Trending Picks"}</h2>
        <button type="button" class="vm-sec-link" data-vm-cat="all">See all →</button>
      </div>
      <div class="vm-grid">${trending.length ? trending.map(cardHtml).join("") : `<div style="grid-column:1/-1;text-align:center;padding:24px;color:#7C766C;">No matching garments found.</div>`}</div>
    `;
  }

  function renderCategories(prods) {
    const tiles = [
      { key: "shirts", label: "Shirts Collection →", img: getProdImg(prods.find((p) => p.type === "shirts") || prods[0]) },
      { key: "pants", label: "Trousers & Pants →", img: getProdImg(prods.find((p) => p.type === "pants") || prods[1]) },
      { key: "men", label: "Men's Fashion →", img: getProdImg(prods[2] || prods[0]) },
      { key: "women", label: "Women's Fashion →", img: getProdImg(prods[3] || prods[0]) },
      { key: "unisex", label: "Unisex Collection →", img: getProdImg(prods[4] || prods[0]) },
      { key: "accessories", label: "Accessories →", img: getProdImg(prods[5] || prods[0]) },
    ];
    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="home">${svgIcon("back")}</button>
        <span class="vm-top-title">Categories</span>
        <button type="button" class="vm-icon-btn" data-vm-nav="home">${svgIcon("search")}</button>
      </div>
      <div class="vm-pills">
        ${[["all","All"],["shirts","Shirts"],["pants","Pants"],["women","Women"],["accessories","Accessories"]].map(([k,l]) => `<button type="button" class="vm-pill ${mState.catFilter === k ? "is-active" : ""}" data-vm-cat="${k}">${l}</button>`).join("")}
      </div>
      <div class="vm-cat-grid">
        ${tiles.map((t) => `
          <button type="button" class="vm-cat-tile" data-vm-cat="${t.key}">
            ${t.img ? `<img src="${esc(t.img)}" alt="${esc(t.label)}" />` : ""}
            <span class="vm-cat-tile-lbl">${esc(t.label)}</span>
          </button>
        `).join("")}
      </div>
    `;
  }

  function renderCollection(prods) {
    let list = prods;
    if (mState.catFilter && mState.catFilter !== "all") {
      const f = mState.catFilter.toLowerCase();
      const matched = prods.filter((p) => (p.type || "").toLowerCase().includes(f) || (p.tags || []).some((t) => String(t).toLowerCase().includes(f)));
      if (matched.length) list = matched;
    }
    if (mState.sort === "low") list = list.slice().sort((a, b) => a.price - b.price);
    else if (mState.sort === "high") list = list.slice().sort((a, b) => b.price - a.price);

    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="categories">${svgIcon("back")}</button>
        <span class="vm-top-title">${esc(mState.catFilter === "all" ? "All Garments" : mState.catFilter.charAt(0).toUpperCase() + mState.catFilter.slice(1))} (${list.length})</span>
        <button type="button" class="vm-icon-btn" data-vm-nav="cart">${svgIcon("cart")}${cartCount() ? `<span class="vm-badge">${cartCount()}</span>` : ""}</button>
      </div>
      <div class="vm-pills">
        ${[["all","All"],["shirts","Shirts"],["pants","Pants"],["linen","Linen"],["formal","Formal"]].map(([k,l]) => `<button type="button" class="vm-pill ${mState.catFilter === k ? "is-active" : ""}" data-vm-cat="${k}">${l}</button>`).join("")}
        <button type="button" class="vm-pill" id="vmSortCycleBtn">Sort: ${mState.sort === "low" ? "Price ↑" : mState.sort === "high" ? "Price ↓" : "Featured"}</button>
      </div>
      <div class="vm-grid">${list.map(cardHtml).join("")}</div>
    `;
  }

  function renderPdp(prods) {
    const p = prods.find((x) => String(x.id) === String(mState.pdpId)) || prods[0];
    if (!p) return renderHome(prods);
    const colors = p.colors?.length ? p.colors : [{ name: "Standard", hex: "#111110", imageUrl: p.imageUrl }];
    const colIdx = Math.min(mState.pdpColorIdx, colors.length - 1);
    const img = getProdImg(p, colIdx);
    const sizes = p.sizes?.length ? p.sizes : ["S", "M", "L", "XL"];
    if (!sizes.includes(mState.pdpSize)) mState.pdpSize = sizes[0];
    const { price, mrp, off } = priceParts(p);

    return `
      <div class="vm-pdp-media">
        <button type="button" class="vm-pdp-fab" style="left:12px;" data-vm-nav="collection" aria-label="Back">${svgIcon("back")}</button>
        <button type="button" class="vm-pdp-fab" style="right:12px;" id="vmPdpShareBtn" aria-label="Share">${svgIcon("share")}</button>
        ${img ? `<img src="${esc(img)}" alt="${esc(p.name)}" id="vmPdpHeroImg" />` : `<div class="vm-card-ph" style="height:100%;display:flex;align-items:center;justify-content:center;">${esc(p.name)}</div>`}
      </div>
      <div class="vm-pdp-body">
        <h1 style="font-size:20px;font-weight:800;margin:0 0 8px;">${esc(p.name)}</h1>
        <div class="vm-price-row" style="margin-bottom:10px;">
          <span style="font-size:22px;font-weight:800;">${inr(price)}</span>
          ${off > 0 ? `<span class="vm-price-mrp" style="font-size:14px;">${inr(mrp)}</span><span class="vm-off-pill is-red" style="font-size:11px;padding:3px 9px;">${off}% OFF</span>` : ""}
        </div>
        <p style="font-size:13px;color:#524E47;line-height:1.5;margin:0 0 14px;">${esc(p.description || `${p.composition || "Premium Cotton"} · ${p.gsm || ""} · ${p.fit || "Tailored"}`)}</p>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:13px;">Size</strong>
          <span style="font-size:12px;color:#625D55;">${esc(p.fit || "Regular-Tailored")}</span>
        </div>
        <div class="vm-sz-row">${sizes.map((s) => `<button type="button" class="vm-sz-btn ${mState.pdpSize === s ? "is-active" : ""}" data-vm-sz="${esc(s)}">${esc(s)}</button>`).join("")}</div>
        <strong style="font-size:13px;">Color · <span style="font-weight:500;color:#625D55;">${esc(colors[colIdx].name)}</span></strong>
        <div class="vm-col-row">${colors.map((c, i) => `<button type="button" class="vm-col-dot ${i === colIdx ? "is-active" : ""}" style="background:${esc(c.hex || "#111110")};" data-vm-col="${i}" aria-label="${esc(c.name)}"></button>`).join("")}</div>
        <div class="vm-pdp-actions">
          <button type="button" class="vm-btn-outline" id="vmAddBagBtn">Add to Cart</button>
          <button type="button" class="vm-btn-dark" id="vmBuyNowBtn">Buy Now</button>
        </div>
      </div>
    `;
  }

  function renderCart(prods) {
    let sub = 0;
    const rows = mState.cart.map((it, idx) => {
      const p = prods.find((x) => String(x.id) === String(it.id));
      if (!p) return "";
      const line = Number(p.price || 0) * Number(it.qty || 1);
      sub += line;
      const img = getProdImg(p, 0);
      return `
        <div class="vm-list-card">
          ${img ? `<img class="vm-list-img" src="${esc(img)}" alt="${esc(p.name)}" />` : `<div class="vm-list-img"></div>`}
          <div style="flex:1;min-width:0;">
            <div style="font-size:13.5px;font-weight:700;">${esc(p.name)}</div>
            <div style="font-size:11.5px;color:#6E685E;">Size: ${esc(it.size)} | ${esc(it.color)}</div>
            <div style="font-size:14px;font-weight:800;margin-top:4px;">${inr(line)}</div>
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div class="vm-qty-box">
                <button type="button" data-vm-qdec="${idx}">−</button>
                <span style="font-size:13px;font-weight:700;">${it.qty}</span>
                <button type="button" data-vm-qinc="${idx}">+</button>
              </div>
              <button type="button" data-vm-cdel="${idx}" style="border:none;background:none;color:#B42318;font-size:12px;font-weight:600;cursor:pointer;">Remove</button>
            </div>
          </div>
        </div>`;
    }).join("");

    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="home">${svgIcon("back")}</button>
        <span class="vm-top-title">My Cart (${cartCount()})</span>
        <span style="width:38px;"></span>
      </div>
      <div style="padding-top:12px;">
        ${rows || `<div style="text-align:center;padding:42px 20px;color:#6E685E;">Your bag is empty.<br><button type="button" class="vm-btn-dark" style="padding:0 24px;margin-top:14px;" data-vm-cat="all">Shop Collection</button></div>`}
      </div>
      ${sub > 0 ? `
        <div class="vm-summary-card">
          <div style="display:flex;justify-content:space-between;font-size:13.5px;margin-bottom:6px;"><span>Subtotal</span><strong>${inr(sub)}</strong></div>
          <div style="display:flex;justify-content:space-between;font-size:12.5px;color:#6E685E;margin-bottom:10px;"><span>Taxes</span><span>Incl. GST</span></div>
          <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:800;border-top:1px solid #EFECE6;padding-top:10px;margin-bottom:12px;"><span>Total</span><span>${inr(sub)}</span></div>
          <button type="button" class="vm-btn-dark" style="width:100%;opacity:0.75;" id="vmCheckoutDisabledBtn">Online Payment Temporarily Unavailable</button>
          <div style="font-size:11px;color:#6E685E;text-align:center;margin-top:6px;">Live Razorpay verification is being finalized.</div>
        </div>
      ` : ""}
    `;
  }

  function renderWishlist(prods) {
    const items = mState.wishlist.map((id) => prods.find((x) => String(x.id) === String(id))).filter(Boolean);
    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="home">${svgIcon("back")}</button>
        <span class="vm-top-title">My Wishlist (${items.length})</span>
        <span style="width:38px;"></span>
      </div>
      <div style="padding-top:12px;">
        ${items.length ? items.map((p) => {
          const img = getProdImg(p, 0);
          return `
            <div class="vm-list-card">
              ${img ? `<img class="vm-list-img" src="${esc(img)}" alt="${esc(p.name)}" data-vm-pdp="${esc(p.id)}" />` : `<div class="vm-list-img"></div>`}
              <div style="flex:1;min-width:0;display:flex;flex-direction:column;justify-content:space-between;">
                <div>
                  <div style="display:flex;justify-content:space-between;gap:8px;">
                    <strong style="font-size:13.5px;">${esc(p.name)}</strong>
                    <button type="button" data-vm-wish="${esc(p.id)}" style="border:none;background:none;color:#D92D20;font-size:16px;cursor:pointer;">♥</button>
                  </div>
                  <div style="font-size:14px;font-weight:800;margin-top:3px;">${inr(p.price)}</div>
                </div>
                <button type="button" class="vm-btn-dark" style="height:36px;border-radius:99px;font-size:12.5px;" data-vm-w2c="${esc(p.id)}">Add to Cart</button>
              </div>
            </div>`;
        }).join("") : `<div style="text-align:center;padding:42px 20px;color:#6E685E;">No saved items yet.<br><button type="button" class="vm-btn-dark" style="padding:0 24px;margin-top:14px;" data-vm-cat="all">Explore Styles</button></div>`}
      </div>
    `;
  }

  function renderAccount() {
    const sb = window.VeloraBackend?.getState?.();
    const u = sb?.user;
    const p = sb?.profile || {};
    const name = p.full_name || u?.user_metadata?.full_name || "Guest";
    const sub = u ? (p.phone_e164 || u.email || "") : "Sign in to manage orders & profile";
    return `
      <div class="vm-acc-head">
        <div class="vm-acc-row-top">
          <div class="vm-acc-avatar">V</div>
          <div style="flex:1;min-width:0;">
            <div style="font-family:'Cormorant Garamond',serif;font-size:20px;letter-spacing:0.14em;font-weight:600;">VÉLORA</div>
            <div style="font-size:14px;font-weight:700;margin-top:2px;">${u ? `Welcome Back, ${esc(name)}` : "Welcome to VÉLORA"}</div>
            <div style="font-size:11.5px;color:#C8C2B8;word-break:break-all;">${esc(sub)}</div>
          </div>
        </div>
        ${!u ? `<button type="button" class="vm-hero-cta" style="margin-top:14px;width:100%;justify-content:center;" id="vmSignInBtn">Sign In / Create Account</button>` : ""}
      </div>
      <div class="vm-acc-menu">
        <button type="button" class="vm-acc-item" id="vmMenuProfile"><span>Profile (Name, Phone, 18+ DOB)</span><span>›</span></button>
        <button type="button" class="vm-acc-item" id="vmMenuOrders"><span>My Orders</span><span>›</span></button>
        <button type="button" class="vm-acc-item" data-vm-nav="wishlist"><span>Wishlist</span><span>›</span></button>
        <a class="vm-acc-item" href="./policies.html#privacy"><span>Privacy Policy</span><span>›</span></a>
        <a class="vm-acc-item" href="./policies.html#terms"><span>Terms &amp; Conditions</span><span>›</span></a>
        <a class="vm-acc-item" href="./policies.html#refunds"><span>Refund &amp; Return Policy</span><span>›</span></a>
      </div>
      ${u ? `<button type="button" class="vm-logout-btn" id="vmLogoutBtn">Logout</button>` : ""}
    `;
  }

  function render() {
    if (!MQ.matches) {
      document.body.classList.remove("vm-active");
      return;
    }
    document.body.classList.add("vm-active");
    let root = document.getElementById("veloraMobileApp");
    if (!root) {
      root = document.createElement("div");
      root.id = "veloraMobileApp";
      document.body.appendChild(root);
    }

    const prods = getProducts();
    let body = "";
    if (mState.view === "categories") body = renderCategories(prods);
    else if (mState.view === "collection") body = renderCollection(prods);
    else if (mState.view === "pdp") body = renderPdp(prods);
    else if (mState.view === "cart") body = renderCart(prods);
    else if (mState.view === "wishlist") body = renderWishlist(prods);
    else if (mState.view === "account") body = renderAccount();
    else body = renderHome(prods);

    const bnav = `
      <nav class="vm-bnav" aria-label="Mobile navigation">
        <button type="button" class="vm-bnav-btn ${mState.view === "home" ? "is-active" : ""}" data-vm-nav="home">${svgIcon("home")}<span>Home</span></button>
        <button type="button" class="vm-bnav-btn ${mState.view === "categories" || mState.view === "collection" ? "is-active" : ""}" data-vm-nav="categories">${svgIcon("grid")}<span>Categories</span></button>
        <button type="button" class="vm-bnav-btn ${mState.view === "wishlist" ? "is-active" : ""}" data-vm-nav="wishlist">${svgIcon("heart")}<span>Wishlist</span></button>
        <button type="button" class="vm-bnav-btn ${mState.view === "account" ? "is-active" : ""}" data-vm-nav="account">${svgIcon("user")}<span>Account</span></button>
        <button type="button" class="vm-bnav-btn ${mState.view === "cart" ? "is-active" : ""}" data-vm-nav="cart">${svgIcon("cart")}${cartCount() ? `<span class="vm-badge">${cartCount()}</span>` : ""}<span>Cart</span></button>
      </nav>
    `;
    root.innerHTML = body + bnav;
    bindEvents(root, prods);
  }

  function bindEvents(root, prods) {
    root.querySelectorAll("[data-vm-nav]").forEach((b) => {
      b.onclick = () => { mState.view = b.dataset.vmNav; window.scrollTo(0, 0); render(); };
    });
    root.querySelectorAll("[data-vm-cat]").forEach((b) => {
      b.onclick = () => { mState.catFilter = b.dataset.vmCat; mState.view = "collection"; window.scrollTo(0, 0); render(); };
    });
    root.querySelectorAll("[data-vm-pdp]").forEach((b) => {
      b.onclick = () => { mState.pdpId = b.dataset.vmPdp; mState.pdpColorIdx = 0; mState.view = "pdp"; window.scrollTo(0, 0); render(); };
    });
    root.querySelectorAll("[data-vm-wish]").forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); toggleWish(b.dataset.vmWish); };
    });
    root.querySelectorAll("[data-vm-w2c]").forEach((b) => {
      b.onclick = () => {
        const p = prods.find((x) => String(x.id) === String(b.dataset.vmW2c));
        if (p) addToCart(p.id, p.colors?.[0]?.name || "Standard", p.sizes?.[0] || "M", 1);
      };
    });

    const si = root.querySelector("#vmSearchInp");
    if (si) si.oninput = (e) => { mState.search = e.target.value; render(); const n = root.querySelector("#vmSearchInp"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } };

    const sortBtn = root.querySelector("#vmSortCycleBtn");
    if (sortBtn) sortBtn.onclick = () => { mState.sort = mState.sort === "featured" ? "low" : (mState.sort === "low" ? "high" : "featured"); render(); };

    const bell = root.querySelector("#vmBellBtn");
    if (bell) bell.onclick = () => toastMsg("No new notifications.");

    // PDP actions
    root.querySelectorAll("[data-vm-sz]").forEach((b) => { b.onclick = () => { mState.pdpSize = b.dataset.vmSz; render(); }; });
    root.querySelectorAll("[data-vm-col]").forEach((b) => { b.onclick = () => { mState.pdpColorIdx = Number(b.dataset.vmCol); render(); }; });
    const shareBtn = root.querySelector("#vmPdpShareBtn");
    if (shareBtn) shareBtn.onclick = () => window.VeloraEnhancements?.shareProduct?.(mState.pdpId);
    const heroImg = root.querySelector("#vmPdpHeroImg");
    if (heroImg) heroImg.onclick = () => {
      const p = prods.find((x) => String(x.id) === String(mState.pdpId));
      const imgs = p?.galleryUrls?.length ? p.galleryUrls : [heroImg.src];
      window.VeloraEnhancements?.openLightbox?.(imgs, 0);
    };
    const addBtn = root.querySelector("#vmAddBagBtn");
    if (addBtn) addBtn.onclick = () => {
      const p = prods.find((x) => String(x.id) === String(mState.pdpId));
      if (p) addToCart(p.id, p.colors?.[mState.pdpColorIdx]?.name || "Standard", mState.pdpSize, 1);
    };
    const buyBtn = root.querySelector("#vmBuyNowBtn");
    if (buyBtn) buyBtn.onclick = () => {
      const p = prods.find((x) => String(x.id) === String(mState.pdpId));
      if (p) { addToCart(p.id, p.colors?.[mState.pdpColorIdx]?.name || "Standard", mState.pdpSize, 1); mState.view = "cart"; render(); }
    };

    // Cart actions
    root.querySelectorAll("[data-vm-qinc]").forEach((b) => { b.onclick = () => { mState.cart[b.dataset.vmQinc].qty++; saveLocalBag(); render(); }; });
    root.querySelectorAll("[data-vm-qdec]").forEach((b) => { b.onclick = () => { const i = b.dataset.vmQdec; if (mState.cart[i].qty > 1) mState.cart[i].qty--; else mState.cart.splice(i, 1); saveLocalBag(); render(); }; });
    root.querySelectorAll("[data-vm-cdel]").forEach((b) => { b.onclick = () => { mState.cart.splice(b.dataset.vmCdel, 1); saveLocalBag(); render(); }; });
    const chkBtn = root.querySelector("#vmCheckoutDisabledBtn");
    if (chkBtn) chkBtn.onclick = () => toastMsg("Online payment is temporarily unavailable.");

    // Account actions (wired directly to real Supabase modal)
    const signIn = root.querySelector("#vmSignInBtn");
    if (signIn) signIn.onclick = () => window.VeloraBackend?.openAccount?.("account");
    const mProf = root.querySelector("#vmMenuProfile");
    if (mProf) mProf.onclick = () => window.VeloraBackend?.openAccount?.("account");
    const mOrd = root.querySelector("#vmMenuOrders");
    if (mOrd) mOrd.onclick = () => window.VeloraBackend?.openOrders?.();
    const lo = root.querySelector("#vmLogoutBtn");
    if (lo) lo.onclick = async () => { await window.VeloraBackend?.signOut?.(); toastMsg("Signed out"); render(); };
  }

  function init() {
    loadLocalBag();
    injectStyles();
    MQ.addEventListener?.("change", render);
    window.addEventListener("resize", render);
    // Re-render once Supabase catalog finishes loading
    setTimeout(render, 200);
    setTimeout(render, 1200);
    render();
  }

  window.VeloraMobileApp = { render };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
