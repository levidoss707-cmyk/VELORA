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
  const RECENT_SEARCH_KEY = "velora_recent_searches_v1";
  const mState = {
    view: "home", // home | categories | collection | search | pdp | cart | wishlist | account | orders | order_detail | support | about
    orderFilter: "all",
    orderSearch: "",
    activeOrderId: null,
    ordersLoading: false,
    ordersCache: [],
    profileEditing: false,
    addressesCache: [],
    addressesLoading: false,
    addrFormOpen: false,
    addrEditId: null,
    catFilter: "all",
    search: "",
    searchLoading: false,
    searchError: "",
    searchResults: null,
    sort: "featured",
    pdpId: null,
    pdpSize: "M",
    pdpColorIdx: 0,
  };
  let searchDebounce = null;
  let searchSeq = 0;

  function sync() { return window.VeloraStorefrontSync || null; }
  function getCart() { return sync()?.getCart?.() || []; }
  function getWishlist() { return sync()?.getWishlist?.() || []; }
  function getRecentSearches() {
    try {
      const arr = JSON.parse(localStorage.getItem(RECENT_SEARCH_KEY) || "[]");
      return Array.isArray(arr) ? arr.slice(0, 6) : [];
    } catch { return []; }
  }
  function pushRecentSearch(q) {
    const clean = String(q || "").trim().replace(/\s+/g, " ");
    if (clean.length < 2) return;
    try {
      const next = [clean, ...getRecentSearches().filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
      localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
    } catch {}
  }
  function clearRecentSearches() {
    try { localStorage.removeItem(RECENT_SEARCH_KEY); } catch {}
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
  function getPrimaryProdImg(p) {
    // Always respect Admin's designated is_primary image first!
    if (p?.imageUrl) return p.imageUrl;
    if (p?.galleryUrls?.length) return p.galleryUrls[0];
    if (p?.colors?.[0]?.imageUrl) return p.colors[0].imageUrl;
    return "";
  }
  function getProdImg(p, colorIdx = -1) {
    if (colorIdx >= 0) {
      const col = p?.colors?.[colorIdx];
      if (col?.imageUrl) return col.imageUrl;
    }
    return getPrimaryProdImg(p);
  }
  function calcAge(dob) {
    if (!dob) return null;
    const d = new Date(dob + "T00:00:00");
    if (Number.isNaN(d.getTime())) return null;
    const now = new Date();
    let age = now.getFullYear() - d.getFullYear();
    const m = now.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
    return age >= 0 && age <= 130 ? age : null;
  }
  function fmtGender(g) {
    const m = { male: "Male", female: "Female", non_binary: "Non-binary", prefer_not_to_say: "Prefer not to say" };
    return m[String(g || "").toLowerCase()] || "Not provided";
  }
  function fmtDob(dob) {
    if (!dob) return "Not provided";
    const d = new Date(dob + "T00:00:00");
    return Number.isNaN(d.getTime()) ? "Not provided" : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }
  function fmtOrderStatus(st) {
    const m = {
      pending_payment: "Payment Pending",
      payment_confirmed: "Confirmed",
      order_confirmed: "Confirmed",
      processing: "Processing",
      packed: "Packed",
      shipped: "Shipped",
      out_for_delivery: "Out for Delivery",
      delivered: "Delivered",
      cancelled: "Cancelled",
      return_requested: "Return Requested",
      return_approved: "Return Approved",
      returned: "Returned",
      refund_initiated: "Refund Initiated",
      refund_completed: "Refunded",
      delivery_failed: "Delivery Failed",
    };
    return m[String(st || "").toLowerCase()] || String(st || "Pending");
  }
  function orderFilterBucket(st) {
    const s = String(st || "").toLowerCase();
    if (["pending_payment"].includes(s)) return "pending";
    if (["payment_confirmed", "order_confirmed", "processing", "packed"].includes(s)) return "processing";
    if (["shipped", "out_for_delivery"].includes(s)) return "shipped";
    if (["delivered"].includes(s)) return "delivered";
    if (["cancelled", "returned", "refund_initiated", "refund_completed", "return_requested", "return_approved"].includes(s)) return "cancelled";
    return "pending";
  }
  function priceParts(p) {
    const price = Number(p?.price || 0);
    const mrp = Number(p?.regularPrice || price);
    const off = mrp > price && price > 0 ? Math.round(((mrp - price) / mrp) * 100) : 0;
    return { price, mrp, off };
  }
  function cartCount() {
    return sync()?.getCartCount?.() ?? getCart().reduce((s, it) => s + Number(it.qty || 1), 0);
  }
  function toggleWish(pid) {
    const saved = sync()?.toggleWishlist?.(pid);
    toastMsg(saved ? "Saved to wishlist" : "Removed from wishlist");
  }
  function addToCart(pid, colorName, size, qty = 1) {
    const ok = sync()?.addToCart?.(pid, colorName, size, qty);
    if (ok) toastMsg("Added to bag");
    return Boolean(ok);
  }
  function getStockForSize(p, size) {
    if (!p) return 0;
    if (sync()?.getStock) return Number(sync().getStock(p.id, size));
    return Number(p.stockBySize?.[size] ?? p.totalStock ?? 10);
  }
  function localSearchCatalog(prods, rawQuery) {
    const q = String(rawQuery || "").trim().replace(/\s+/g, " ").toLowerCase();
    if (!q) return [];
    const tokens = q.split(" ").filter(Boolean);
    const seen = new Set();
    return prods.filter((p) => {
      if (!p || String(p.status || "active").toLowerCase() === "archived") return false;
      const pid = String(p.id);
      if (seen.has(pid)) return false;
      const hay = [
        p.name, p.title, p.sku, p.description, p.type, p.category,
        p.subcategory, p.brand, p.fabric, p.material, p.composition, p.fit,
        ...(Array.isArray(p.tags) ? p.tags : []),
        ...(Array.isArray(p.colors) ? p.colors.map((c) => c?.name || "") : []),
      ].filter(Boolean).join(" ").toLowerCase();
      const matched = tokens.every((t) => hay.includes(t));
      if (matched) seen.add(pid);
      return matched;
    });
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
        body.vm-active #mainContent,
        body.vm-active #mobileBottomNav,
        body.vm-active .mobile-bottom-nav,
        body.vm-active #mobileStickyAtc,
        body.vm-active .mobile-sticky-atc,
        body.vm-active #compareFloatBar,
        body.vm-active .compare-float-bar,
        body.vm-active #backToTopBtn,
        body.vm-active .back-to-top,
        body.vm-active #mobileNavDrawer,
        body.vm-active #mobileCategoryDrawer,
        body.vm-active #mobileFilterSheet,
        body.vm-active #searchOverlay,
        body.vm-active #wishlistDrawer,
        body.vm-active #cartDrawer,
        body.vm-active #vbAccountLauncher { display: none !important; visibility: hidden !important; pointer-events: none !important; }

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
    const img = getPrimaryProdImg(p);
    const { price, mrp, off } = priceParts(p);
    const saved = getWishlist().includes(p.id);
    return `
      <div class="vm-card">
        <div class="vm-card-media" data-vm-pdp="${esc(p.id)}">
          ${img
            ? `<img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy" decoding="async" onerror="console.warn('[VÉLORA] Image failed:', this.src);this.style.display='none';this.nextElementSibling.style.display='flex';" /><div class="vm-card-ph" style="display:none;">${esc(p.name)}</div>`
            : `<div class="vm-card-ph">${esc(p.name)}</div>`}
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
    const trending = prods.slice(0, 6);
    const liveCats = sync()?.getCategories?.() || [];
    const catMeta = liveCats.length
      ? liveCats.slice(0, 4).map((c) => ({ key: c.slug, label: c.name, img: c.image || getProdImg(prods.find((p) => String(p.type || "").toLowerCase() === c.slug) || prods[0]) }))
      : [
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
        <button type="button" class="vm-search-box" id="vmOpenSearchBtn" style="width:100%;border:1px solid #EAE6DE;text-align:left;cursor:pointer;background:#F4F2EE;" aria-label="Search garments">
          ${svgIcon("search").replace("<svg ", '<svg width="17" height="17" ')}
          <span style="font-size:14px;color:#7C766C;flex:1;">Search shirts, pants, SKU…</span>
        </button>
      </div>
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
          <button type="button" class="vm-cc-btn" data-vm-cat="${esc(c.key)}">
            <div class="vm-cc-ring">${c.img ? `<img src="${esc(c.img)}" alt="${esc(c.label)}" />` : esc(c.label[0] || "V")}</div>
            <span class="vm-cc-lbl">${esc(c.label)}</span>
          </button>
        `).join("")}
      </div>
      <div class="vm-sec-head">
        <h2 class="vm-sec-title">Trending Picks</h2>
        <button type="button" class="vm-sec-link" data-vm-cat="all">See all →</button>
      </div>
      <div class="vm-grid">${trending.length ? trending.map(cardHtml).join("") : `<div style="grid-column:1/-1;text-align:center;padding:24px;color:#7C766C;">Loading live catalogue…</div>`}</div>
    `;
  }

  function renderSearchResultsInner(prods) {
    const q = mState.search.trim();
    if (!q) {
      const recents = getRecentSearches();
      const suggestions = ["Shirts", "Pants", "Linen", "Formal", "Women", "Accessories"];
      return `
        <div style="padding:14px;">
          ${recents.length ? `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <strong style="font-size:12.5px;text-transform:uppercase;letter-spacing:0.06em;color:#625D55;">Recent Searches</strong>
              <button type="button" id="vmClearRecentsBtn" style="border:none;background:none;color:#B42318;font-size:12px;font-weight:600;cursor:pointer;">Clear</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:18px;">
              ${recents.map((r) => `<button type="button" class="vm-pill" data-vm-q="${esc(r)}">${esc(r)}</button>`).join("")}
            </div>
          ` : ""}
          <strong style="display:block;font-size:12.5px;text-transform:uppercase;letter-spacing:0.06em;color:#625D55;margin-bottom:8px;">Popular Categories</strong>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            ${suggestions.map((s) => `<button type="button" class="vm-pill" data-vm-q="${esc(s)}">${esc(s)}</button>`).join("")}
          </div>
        </div>
      `;
    }
    if (mState.searchLoading) {
      return `<div style="text-align:center;padding:36px 20px;color:#625D55;font-size:13.5px;">Searching live catalogue…</div>`;
    }
    if (mState.searchError) {
      return `<div style="text-align:center;padding:32px 20px;color:#B42318;font-size:13px;">${esc(mState.searchError)}</div>`;
    }
    const list = mState.searchResults || localSearchCatalog(prods, q);
    if (!list.length) {
      return `<div style="text-align:center;padding:40px 20px;color:#625D55;">
        <div style="font-size:15px;font-weight:700;color:#111110;margin-bottom:6px;">No garments found for “${esc(q)}”</div>
        <div style="font-size:12.5px;">Try a product name, SKU, fabric, or category.</div>
      </div>`;
    }
    return `
      <div style="padding:10px 14px 4px;font-size:12px;color:#625D55;font-weight:600;">${list.length} result${list.length === 1 ? "" : "s"} for “${esc(q)}”</div>
      <div class="vm-grid">${list.map(cardHtml).join("")}</div>
    `;
  }

  function renderSearchView(prods) {
    return `
      <div class="vm-top" style="gap:8px;">
        <button type="button" class="vm-icon-btn" data-vm-nav="home" aria-label="Back">${svgIcon("back")}</button>
        <div class="vm-search-box" style="flex:1;margin:0;background:#F4F2EE;border:1px solid #111110;">
          ${svgIcon("search").replace("<svg ", '<svg width="17" height="17" ')}
          <input id="vmSearchInp" type="search" enterkeyhint="search" autocomplete="off" placeholder="Search name, SKU, category…" value="${esc(mState.search)}" />
          <button type="button" id="vmSearchClearBtn" aria-label="Clear search" style="border:none;background:none;font-size:16px;color:#625D55;cursor:pointer;padding:2px 6px;display:${mState.search ? "inline-flex" : "none"};">✕</button>
        </div>
      </div>
      <div id="vmSearchResults" style="padding-bottom:96px;min-height:60vh;">${renderSearchResultsInner(prods)}</div>
    `;
  }

  function renderCategories(prods) {
    const liveCats = sync()?.getCategories?.() || [];
    const tiles = liveCats.length
      ? liveCats.map((c) => ({
          key: c.slug,
          label: `${c.name}${c.count ? ` (${c.count})` : ""} →`,
          pill: c.name,
          img: c.image || getProdImg(prods.find((p) => String(p.type || "").toLowerCase() === c.slug) || prods[0]),
        }))
      : [
          { key: "shirts", label: "Shirts Collection →", pill: "Shirts", img: getProdImg(prods.find((p) => p.type === "shirts") || prods[0]) },
          { key: "pants", label: "Trousers & Pants →", pill: "Pants", img: getProdImg(prods.find((p) => p.type === "pants") || prods[1]) },
          { key: "men", label: "Men's Fashion →", pill: "Men", img: getProdImg(prods[2] || prods[0]) },
          { key: "women", label: "Women's Fashion →", pill: "Women", img: getProdImg(prods[3] || prods[0]) },
          { key: "unisex", label: "Unisex Collection →", pill: "Unisex", img: getProdImg(prods[4] || prods[0]) },
          { key: "accessories", label: "Accessories →", pill: "Accessories", img: getProdImg(prods[5] || prods[0]) },
        ];
    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="home">${svgIcon("back")}</button>
        <span class="vm-top-title">Categories</span>
        <button type="button" class="vm-icon-btn" data-vm-nav="search" aria-label="Search">${svgIcon("search")}</button>
      </div>
      <div class="vm-pills">
        <button type="button" class="vm-pill ${mState.catFilter === "all" ? "is-active" : ""}" data-vm-cat="all">All</button>
        ${tiles.slice(0, 6).map((t) => `<button type="button" class="vm-pill ${mState.catFilter === t.key ? "is-active" : ""}" data-vm-cat="${esc(t.key)}">${esc(t.pill)}</button>`).join("")}
      </div>
      <div class="vm-cat-grid">
        ${tiles.map((t) => `
          <button type="button" class="vm-cat-tile" data-vm-cat="${esc(t.key)}">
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
        <div class="vm-sz-row">${sizes.map((s) => {
          const st = getStockForSize(p, s);
          return `<button type="button" class="vm-sz-btn ${mState.pdpSize === s ? "is-active" : ""}" data-vm-sz="${esc(s)}" style="${st <= 0 ? "opacity:0.42;text-decoration:line-through;" : ""}">${esc(s)}</button>`;
        }).join("")}</div>
        <div style="font-size:12px;margin:6px 0 10px;font-weight:600;color:${getStockForSize(p, mState.pdpSize) <= 0 ? "#B42318" : (getStockForSize(p, mState.pdpSize) <= 5 ? "#B54708" : "#15803D")};">
          ${getStockForSize(p, mState.pdpSize) <= 0 ? "Out of stock for selected size" : (getStockForSize(p, mState.pdpSize) <= 5 ? `Only ${getStockForSize(p, mState.pdpSize)} left in stock` : "In stock · Ready to dispatch")}
        </div>
        <strong style="font-size:13px;">Color · <span style="font-weight:500;color:#625D55;">${esc(colors[colIdx].name)}</span></strong>
        <div class="vm-col-row">${colors.map((c, i) => `<button type="button" class="vm-col-dot ${i === colIdx ? "is-active" : ""}" style="background:${esc(c.hex || "#111110")};" data-vm-col="${i}" aria-label="${esc(c.name)}"></button>`).join("")}</div>
        <div class="vm-pdp-actions">
          <button type="button" class="vm-btn-outline" id="vmAddBagBtn" ${getStockForSize(p, mState.pdpSize) <= 0 ? "disabled style='opacity:0.45;cursor:not-allowed;'" : ""}>${getStockForSize(p, mState.pdpSize) <= 0 ? "Out of Stock" : "Add to Cart"}</button>
          <button type="button" class="vm-btn-dark" id="vmBuyNowBtn" ${getStockForSize(p, mState.pdpSize) <= 0 ? "disabled style='opacity:0.45;cursor:not-allowed;'" : ""}>Buy Now</button>
        </div>
      </div>
    `;
  }

  function renderCart(prods) {
    const cart = getCart();
    const rows = cart.map((it, idx) => {
      const pid = it.productId ?? it.id;
      const colName = it.colorName ?? it.color ?? "Standard";
      const p = prods.find((x) => String(x.id) === String(pid));
      if (!p) return "";
      const line = Number(p.price || 0) * Number(it.qty || 1);
      const colIdx = Math.max(0, (p.colors || []).findIndex((c) => c.name === colName));
      const img = getProdImg(p, colIdx);
      return `
        <div class="vm-list-card">
          ${img ? `<img class="vm-list-img" src="${esc(img)}" alt="${esc(p.name)}" data-vm-pdp="${esc(p.id)}" />` : `<div class="vm-list-img"></div>`}
          <div style="flex:1;min-width:0;">
            <div style="font-size:13.5px;font-weight:700;" data-vm-pdp="${esc(p.id)}">${esc(p.name)}</div>
            <div style="font-size:11.5px;color:#6E685E;">Size: ${esc(it.size)} | ${esc(colName)}</div>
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
    const totals = sync()?.getTotals?.() || { mrp: 0, subtotal: 0, discount: 0, shipping: 0, total: 0 };

    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="home">${svgIcon("back")}</button>
        <span class="vm-top-title">My Cart (${cartCount()})</span>
        <span style="width:38px;"></span>
      </div>
      <div style="padding-top:12px;">
        ${rows || `<div style="text-align:center;padding:42px 20px;color:#6E685E;">Your bag is empty.<br><button type="button" class="vm-btn-dark" style="padding:0 24px;margin-top:14px;" data-vm-cat="all">Shop Collection</button></div>`}
      </div>
      ${totals.subtotal > 0 ? `
        <div class="vm-summary-card">
          ${totals.discount > 0 ? `<div style="display:flex;justify-content:space-between;font-size:13px;color:#15803D;margin-bottom:6px;"><span>Discount</span><strong>−${inr(totals.discount)}</strong></div>` : ""}
          <div style="display:flex;justify-content:space-between;font-size:13.5px;margin-bottom:6px;"><span>Subtotal</span><strong>${inr(totals.subtotal)}</strong></div>
          <div style="display:flex;justify-content:space-between;font-size:12.5px;color:#6E685E;margin-bottom:6px;"><span>Shipping</span><span>${totals.shipping === 0 ? "Free" : inr(totals.shipping)}</span></div>
          <div style="display:flex;justify-content:space-between;font-size:12.5px;color:#6E685E;margin-bottom:10px;"><span>Taxes</span><span>Incl. GST</span></div>
          <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:800;border-top:1px solid #EFECE6;padding-top:10px;margin-bottom:12px;"><span>Total</span><span>${inr(totals.total)}</span></div>
          <button type="button" class="vm-btn-dark" style="width:100%;opacity:0.75;" id="vmCheckoutDisabledBtn">Online Payment Temporarily Unavailable</button>
          <div style="font-size:11px;color:#6E685E;text-align:center;margin-top:6px;">Live Razorpay verification is being finalized.</div>
        </div>
      ` : ""}
    `;
  }

  function renderWishlist(prods) {
    const items = getWishlist().map((id) => prods.find((x) => String(x.id) === String(id))).filter(Boolean);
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
    const initial = String(name || "V").trim().charAt(0).toUpperCase() || "V";
    const age = calcAge(p.date_of_birth);
    const verified = Boolean(p.phone_verified);

    return `
      <div class="vm-acc-head">
        <div class="vm-acc-row-top">
          <div class="vm-acc-avatar">${u ? esc(initial) : "V"}</div>
          <div style="flex:1;min-width:0;">
            <div style="font-family:'Cormorant Garamond',serif;font-size:19px;letter-spacing:0.14em;font-weight:600;">VÉLORA</div>
            <div style="font-size:15px;font-weight:700;margin-top:2px;">${u ? esc(name) : "Welcome to VÉLORA"}</div>
            <div style="font-size:11.5px;color:#C8C2B8;word-break:break-all;">${u ? esc(p.email || u.email || "Not provided") : "Sign in to manage orders &amp; profile"}</div>
            ${u ? `<div style="font-size:11px;color:${verified ? "#86EFAC" : "#FCD34D"};margin-top:3px;font-weight:600;">${esc(p.phone_e164 || "Mobile not added")} · ${verified ? "Verified" : "Unverified"}</div>` : ""}
          </div>
          ${u ? `<button type="button" id="vmEditProfBtn" style="border:1px solid rgba(255,255,255,0.35);background:transparent;color:#FAF8F4;border-radius:99px;padding:6px 12px;font-size:11.5px;font-weight:600;cursor:pointer;flex-shrink:0;">Edit</button>` : ""}
        </div>
        ${!u ? `<button type="button" class="vm-hero-cta" style="margin-top:14px;width:100%;justify-content:center;" id="vmSignInBtn">Sign In / Create Account</button>` : ""}
      </div>

      ${u ? `
        <div style="margin:12px 14px 4px;background:#fff;border:1px solid #EAE6DE;border-radius:14px;padding:12px 14px;display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:12px;">
          <div><div style="color:#7C766C;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;">Date of Birth</div><strong style="color:#111110;">${esc(fmtDob(p.date_of_birth))}</strong></div>
          <div><div style="color:#7C766C;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;">Age</div><strong style="color:#111110;">${age !== null ? `${age} years` : "Not provided"}</strong></div>
          <div><div style="color:#7C766C;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;">Gender</div><strong style="color:#111110;">${esc(fmtGender(p.gender))}</strong></div>
          <div><div style="color:#7C766C;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;">Mobile Status</div><strong style="color:${verified ? "#15803D" : "#B54708"};">${verified ? "Verified" : "Pending"}</strong></div>
        </div>
      ` : ""}

      <div class="vm-acc-menu">
        <button type="button" class="vm-acc-item" id="vmMenuProfile"><span>My Profile</span><span>›</span></button>
        <button type="button" class="vm-acc-item" id="vmMenuOrders"><span>My Orders</span><span>›</span></button>
        <button type="button" class="vm-acc-item" id="vmMenuAddresses"><span>My Addresses</span><span>›</span></button>
        <button type="button" class="vm-acc-item" data-vm-nav="wishlist"><span>My Wishlist</span><span>›</span></button>
        <button type="button" class="vm-acc-item" id="vmMenuCoupons"><span>Coupons &amp; Offers</span><span>›</span></button>
        <button type="button" class="vm-acc-item" data-vm-nav="support"><span>Help &amp; Support</span><span>›</span></button>
        <button type="button" class="vm-acc-item" data-vm-nav="about"><span>About VÉLORA</span><span>›</span></button>
        <a class="vm-acc-item" href="./policies.html#privacy"><span>Privacy Policy</span><span>›</span></a>
        <a class="vm-acc-item" href="./policies.html#terms"><span>Terms &amp; Conditions</span><span>›</span></a>
        <a class="vm-acc-item" href="./policies.html#refunds"><span>Refund &amp; Return Policy</span><span>›</span></a>
      </div>
      ${u ? `<button type="button" class="vm-logout-btn" id="vmLogoutBtn">Logout</button>` : ""}
    `;
  }

  function renderOrders(prods) {
    const sb = window.VeloraBackend?.getState?.();
    if (!sb?.user) {
      return `
        <div class="vm-top">
          <button type="button" class="vm-icon-btn" data-vm-nav="account">${svgIcon("back")}</button>
          <span class="vm-top-title">My Orders</span>
          <span style="width:38px;"></span>
        </div>
        <div style="text-align:center;padding:52px 24px;color:#6E685E;">
          <div style="font-size:16px;font-weight:700;color:#111110;margin-bottom:6px;">Sign in to view your orders</div>
          <div style="font-size:13px;margin-bottom:16px;">Your real order history and tracking appear here.</div>
          <button type="button" class="vm-btn-dark" style="padding:0 24px;" id="vmOrdersSignInBtn">Sign In</button>
        </div>`;
    }

    const q = mState.orderSearch.trim().toLowerCase();
    const all = mState.ordersCache || [];
    const filtered = all.filter((o) => {
      if (mState.orderFilter !== "all" && orderFilterBucket(o.order_status) !== mState.orderFilter) return false;
      if (!q) return true;
      const itemsText = (o.order_items || []).map((i) => i.product_name || "").join(" ").toLowerCase();
      return String(o.order_number || "").toLowerCase().includes(q) || itemsText.includes(q);
    });

    const tabs = [["all","All"],["pending","Pending"],["processing","Processing"],["shipped","Shipped"],["delivered","Delivered"],["cancelled","Cancelled"]];
    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="account">${svgIcon("back")}</button>
        <span class="vm-top-title">My Orders (${all.length})</span>
        <span style="width:38px;"></span>
      </div>
      <div class="vm-search-wrap" style="padding-bottom:6px;">
        <div class="vm-search-box" style="background:#F4F2EE;border:1px solid #EAE6DE;">
          ${svgIcon("search").replace("<svg ", '<svg width="16" height="16" ')}
          <input id="vmOrderSearchInp" placeholder="Search order ID or garment…" value="${esc(mState.orderSearch)}" />
        </div>
      </div>
      <div class="vm-pills">
        ${tabs.map(([k,l]) => `<button type="button" class="vm-pill ${mState.orderFilter === k ? "is-active" : ""}" data-vm-of="${k}">${l}</button>`).join("")}
      </div>
      <div style="padding:8px 14px 96px;display:flex;flex-direction:column;gap:12px;">
        ${mState.ordersLoading ? `<div style="text-align:center;padding:36px;color:#6E685E;">Loading your orders…</div>` : ""}
        ${!mState.ordersLoading && !filtered.length ? `
          <div style="text-align:center;padding:48px 20px;background:#fff;border:1px solid #EAE6DE;border-radius:14px;">
            <div style="font-size:32px;margin-bottom:8px;">🛍</div>
            <div style="font-size:16px;font-weight:800;color:#111110;margin-bottom:6px;">No orders yet.</div>
            <div style="font-size:12.5px;color:#6E685E;margin-bottom:16px;">When you place an order, its status and invoice will appear right here.</div>
            <button type="button" class="vm-btn-dark" style="padding:0 24px;" data-vm-cat="all">Continue Shopping</button>
          </div>
        ` : filtered.map((o) => {
          const first = (o.order_items || [])[0] || {};
          const matchedProd = prods.find((x) => String(x.id) === String(first.product_id) || String(x.sku || "") === String(first.product_sku || ""));
          const thumb = first.image_url || (matchedProd ? getPrimaryProdImg(matchedProd) : "");
          const qtyTotal = (o.order_items || []).reduce((s, i) => s + Number(i.quantity || 1), 0);
          return `
            <button type="button" data-vm-oid="${esc(o.id)}" style="text-align:left;width:100%;background:#fff;border:1px solid #EAE6DE;border-radius:14px;padding:12px;cursor:pointer;display:flex;flex-direction:column;gap:10px;">
              <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #F1EEE8;padding-bottom:8px;">
                <div>
                  <div style="font-size:12px;font-weight:800;color:#111110;">#${esc(o.order_number || o.id)}</div>
                  <div style="font-size:11px;color:#7C766C;">${o.created_at ? new Date(o.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : ""}</div>
                </div>
                <span style="font-size:10.5px;font-weight:700;padding:4px 9px;border-radius:99px;background:#F4F2EE;color:#111110;">${esc(fmtOrderStatus(o.order_status))}</span>
              </div>
              <div style="display:flex;gap:10px;align-items:center;">
                ${thumb ? `<img src="${esc(thumb)}" alt="" style="width:56px;height:68px;object-fit:cover;border-radius:8px;background:#F4F2EE;flex-shrink:0;" onerror="this.style.display='none';" />` : `<div style="width:56px;height:68px;border-radius:8px;background:#F4F2EE;flex-shrink:0;"></div>`}
                <div style="flex:1;min-width:0;">
                  <div style="font-size:13px;font-weight:700;color:#111110;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(first.product_name || "VÉLORA Garment")}</div>
                  <div style="font-size:11.5px;color:#6E685E;margin-top:2px;">Qty: ${qtyTotal}${first.selected_size ? ` · Size ${esc(first.selected_size)}` : ""}${first.selected_color ? ` · ${esc(first.selected_color)}` : ""}</div>
                  <div style="font-size:13.5px;font-weight:800;color:#111110;margin-top:4px;">${inr(Number(o.total_paise || 0) / 100)} <span style="font-size:11px;font-weight:600;color:#6E685E;">· ${esc(String(o.payment_status || "pending"))}</span></div>
                </div>
                <span style="color:#7C766C;font-size:18px;">›</span>
              </div>
            </button>`;
        }).join("")}
      </div>`;
  }

  function renderOrderDetail(prods) {
    const o = (mState.ordersCache || []).find((x) => String(x.id) === String(mState.activeOrderId));
    if (!o) return renderOrders(prods);
    const addr = o.shipping_address || {};
    const addrStr = [addr.house || addr.line1, addr.street || addr.line2, addr.landmark, addr.city, addr.state].filter(Boolean).join(", ");
    const sh = Array.isArray(o.shipments) ? o.shipments[0] : o.shipments;
    const stages = [
      ["order_confirmed", "Order Placed"],
      ["payment_confirmed", "Payment Confirmed"],
      ["processing", "Processing"],
      ["packed", "Packed"],
      ["shipped", "Shipped"],
      ["out_for_delivery", "Out for Delivery"],
      ["delivered", "Delivered"],
    ];
    const orderIdx = { pending_payment: -1, order_confirmed: 0, payment_confirmed: 1, processing: 2, packed: 3, shipped: 4, out_for_delivery: 5, delivered: 6 };
    const curIdx = orderIdx[String(o.order_status || "").toLowerCase()] ?? 0;
    const isCancelled = String(o.order_status || "").toLowerCase() === "cancelled";

    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="orders">${svgIcon("back")}</button>
        <span class="vm-top-title">Order #${esc(o.order_number || o.id)}</span>
        <span style="width:38px;"></span>
      </div>
      <div style="padding:12px 14px 96px;display:flex;flex-direction:column;gap:12px;font-size:13px;">
        <div style="background:#fff;border:1px solid #EAE6DE;border-radius:14px;padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:13.5px;">Order Status</strong>
            <span style="font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;background:#111110;color:#FAF8F4;">${esc(fmtOrderStatus(o.order_status))}</span>
          </div>
          <div style="font-size:11.5px;color:#6E685E;">Placed ${o.created_at ? new Date(o.created_at).toLocaleString("en-IN") : "—"} · Payment: <strong>${esc(o.payment_status || "pending")}</strong></div>
          ${!isCancelled ? `
            <div style="margin-top:12px;display:flex;flex-direction:column;gap:8px;">
              ${stages.map(([_, lbl], i) => `
                <div style="display:flex;align-items:center;gap:10px;">
                  <span style="width:12px;height:12px;border-radius:50%;background:${i <= curIdx ? "#111110" : "#E5E0D7"};flex-shrink:0;"></span>
                  <span style="font-size:12.5px;font-weight:${i <= curIdx ? "700" : "500"};color:${i <= curIdx ? "#111110" : "#8A8378"};">${lbl}</span>
                </div>`).join("")}
            </div>` : `<div style="margin-top:10px;color:#B42318;font-weight:600;">This order has been cancelled.</div>`}
        </div>

        <div style="background:#fff;border:1px solid #EAE6DE;border-radius:14px;padding:14px;">
          <strong style="display:block;margin-bottom:10px;">Products (${(o.order_items || []).length})</strong>
          ${(o.order_items || []).map((i) => {
            const matchedProd = prods.find((x) => String(x.id) === String(i.product_id) || String(x.sku || "") === String(i.product_sku || ""));
            const img = i.image_url || (matchedProd ? getPrimaryProdImg(matchedProd) : "");
            return `
              <div style="display:flex;gap:10px;align-items:center;padding:8px 0;border-top:1px solid #F1EEE8;">
                ${img ? `<img src="${esc(img)}" alt="" style="width:52px;height:64px;object-fit:cover;border-radius:8px;background:#F4F2EE;" onerror="this.style.display='none';" />` : `<div style="width:52px;height:64px;border-radius:8px;background:#F4F2EE;"></div>`}
                <div style="flex:1;min-width:0;">
                  <div style="font-weight:700;font-size:13px;">${esc(i.product_name || "Garment")}</div>
                  <div style="font-size:11.5px;color:#6E685E;">${esc(i.selected_size || "")}${i.selected_color ? ` · ${esc(i.selected_color)}` : ""} · Qty ${i.quantity || 1}</div>
                </div>
                <strong>${inr(Number(i.line_total_paise || (Number(i.unit_price_paise || 0) * Number(i.quantity || 1))) / 100)}</strong>
              </div>`;
          }).join("")}
        </div>

        <div style="background:#fff;border:1px solid #EAE6DE;border-radius:14px;padding:14px;">
          <strong style="display:block;margin-bottom:8px;">Payment Summary</strong>
          <div style="display:flex;justify-content:space-between;margin-bottom:5px;color:#524E47;"><span>Subtotal</span><span>${inr(Number(o.subtotal_paise || o.total_paise || 0) / 100)}</span></div>
          ${Number(o.discount_paise || 0) > 0 ? `<div style="display:flex;justify-content:space-between;margin-bottom:5px;color:#15803D;"><span>Discount</span><span>−${inr(Number(o.discount_paise) / 100)}</span></div>` : ""}
          <div style="display:flex;justify-content:space-between;margin-bottom:5px;color:#524E47;"><span>Shipping</span><span>${Number(o.shipping_paise || 0) > 0 ? inr(Number(o.shipping_paise) / 100) : "Free"}</span></div>
          <div style="display:flex;justify-content:space-between;margin-top:8px;padding-top:8px;border-top:1px solid #EFECE6;font-size:15px;font-weight:800;"><span>Total</span><span>${inr(Number(o.total_paise || 0) / 100)}</span></div>
        </div>

        <div style="background:#fff;border:1px solid #EAE6DE;border-radius:14px;padding:14px;line-height:1.5;">
          <strong style="display:block;margin-bottom:6px;">Delivery Information</strong>
          <div>${esc(o.customer_name || "Customer")}</div>
          <div style="color:#524E47;">${esc(addrStr || "Address not provided")}${addr.pin || addr.pincode ? ` — ${esc(addr.pin || addr.pincode)}` : ""}</div>
          <div style="color:#524E47;">Phone: ${esc(o.customer_phone_e164 || "Not provided")}</div>
          ${sh?.courier_name ? `<div style="margin-top:6px;"><strong>Courier:</strong> ${esc(sh.courier_name)}</div>` : ""}
          ${sh?.awb_number ? `<div><strong>AWB:</strong> <code>${esc(sh.awb_number)}</code></div>` : ""}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button type="button" class="vm-btn-outline" data-vm-nav="support">Contact Support</button>
          <button type="button" class="vm-btn-dark" id="vmOdInvoiceBtn">View Invoice</button>
        </div>
      </div>`;
  }

  function renderProfile() {
    const sb = window.VeloraBackend?.getState?.();
    const u = sb?.user;
    const p = sb?.profile || {};
    if (!u) {
      return `
        <div class="vm-top">
          <button type="button" class="vm-icon-btn" data-vm-nav="account">${svgIcon("back")}</button>
          <span class="vm-top-title">My Profile</span>
          <span style="width:38px;"></span>
        </div>
        <div style="text-align:center;padding:52px 24px;color:#6E685E;">
          <div style="font-size:15px;font-weight:700;color:#111110;margin-bottom:8px;">Sign in to manage your profile</div>
          <button type="button" class="vm-btn-dark" style="padding:0 24px;" id="vmProfSignInBtn">Sign In</button>
        </div>`;
    }
    const age = calcAge(p.date_of_birth);
    const verified = Boolean(p.phone_verified);
    const maxDob = (() => {
      const d = new Date();
      d.setFullYear(d.getFullYear() - 18);
      return d.toISOString().slice(0, 10);
    })();

    if (mState.profileEditing) {
      return `
        <div class="vm-top">
          <button type="button" class="vm-icon-btn" id="vmProfCancelBtn" aria-label="Cancel">${svgIcon("back")}</button>
          <span class="vm-top-title">Edit Profile</span>
          <span style="width:38px;"></span>
        </div>
        <form id="vmProfForm" style="padding:14px 14px 96px;display:flex;flex-direction:column;gap:12px;">
          <div style="background:#fff;border:1px solid #EAE6DE;border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px;">
            <div>
              <label style="display:block;font-size:11.5px;font-weight:700;color:#524E47;margin-bottom:4px;">Full Name *</label>
              <input id="vmPfName" required value="${esc(p.full_name || "")}" style="width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #D9D3C7;border-radius:10px;font-size:14px;" />
            </div>
            <div>
              <label style="display:block;font-size:11.5px;font-weight:700;color:#524E47;margin-bottom:4px;">Email Address (read-only)</label>
              <input readonly value="${esc(p.email || u.email || "")}" style="width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #ECE8E0;border-radius:10px;font-size:14px;background:#F6F5F2;color:#6E685E;" />
            </div>
            <div>
              <label style="display:block;font-size:11.5px;font-weight:700;color:#524E47;margin-bottom:4px;">Date of Birth (18+ required) *</label>
              <input id="vmPfDob" type="date" max="${maxDob}" value="${esc(p.date_of_birth || "")}" style="width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #D9D3C7;border-radius:10px;font-size:14px;" />
              <div id="vmPfAgeHint" style="font-size:11.5px;color:#6E685E;margin-top:4px;">Calculated Age: ${age !== null ? `${age} years` : "Not provided"}</div>
            </div>
            <div>
              <label style="display:block;font-size:11.5px;font-weight:700;color:#524E47;margin-bottom:4px;">Gender</label>
              <select id="vmPfGender" style="width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #D9D3C7;border-radius:10px;font-size:14px;background:#fff;">
                <option value="">Select gender</option>
                <option value="male" ${p.gender === "male" ? "selected" : ""}>Male</option>
                <option value="female" ${p.gender === "female" ? "selected" : ""}>Female</option>
                <option value="non_binary" ${p.gender === "non_binary" ? "selected" : ""}>Non-binary</option>
                <option value="prefer_not_to_say" ${p.gender === "prefer_not_to_say" ? "selected" : ""}>Prefer not to say</option>
              </select>
            </div>
            <div id="vmPfErr" style="display:none;color:#B42318;font-size:12.5px;font-weight:600;"></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:4px;">
              <button type="button" class="vm-btn-outline" id="vmProfCancelBtn2">Cancel</button>
              <button type="submit" class="vm-btn-dark" id="vmProfSaveBtn">Save Profile</button>
            </div>
          </div>
        </form>`;
    }

    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="account">${svgIcon("back")}</button>
        <span class="vm-top-title">My Profile</span>
        <button type="button" id="vmStartEditProfBtn" style="border:none;background:none;font-size:13px;font-weight:700;color:#111110;cursor:pointer;padding:6px 8px;">Edit</button>
      </div>
      <div style="padding:14px 14px 96px;display:flex;flex-direction:column;gap:12px;font-size:13.5px;">
        <div style="background:#fff;border:1px solid #EAE6DE;border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px;">
          <div><div style="font-size:11px;color:#7C766C;text-transform:uppercase;letter-spacing:0.06em;">Full Name</div><strong>${esc(p.full_name || "Not provided")}</strong></div>
          <div><div style="font-size:11px;color:#7C766C;text-transform:uppercase;letter-spacing:0.06em;">Email Address</div><strong>${esc(p.email || u.email || "Not provided")}</strong></div>
          <div><div style="font-size:11px;color:#7C766C;text-transform:uppercase;letter-spacing:0.06em;">Mobile Number</div><strong>${esc(p.phone_e164 || "Not provided")}</strong> <span style="font-size:11px;font-weight:700;color:${verified ? "#15803D" : "#B54708"};margin-left:6px;">${verified ? "Verified" : "Unverified"}</span></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <div><div style="font-size:11px;color:#7C766C;text-transform:uppercase;letter-spacing:0.06em;">Date of Birth</div><strong>${esc(fmtDob(p.date_of_birth))}</strong></div>
            <div><div style="font-size:11px;color:#7C766C;text-transform:uppercase;letter-spacing:0.06em;">Calculated Age</div><strong>${age !== null ? `${age} years` : "Not provided"}</strong></div>
          </div>
          <div><div style="font-size:11px;color:#7C766C;text-transform:uppercase;letter-spacing:0.06em;">Gender</div><strong>${esc(fmtGender(p.gender))}</strong></div>
          <div><div style="font-size:11px;color:#7C766C;text-transform:uppercase;letter-spacing:0.06em;">Member Since</div><strong>${p.created_at ? new Date(p.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "Not provided"}</strong></div>
        </div>
        <button type="button" class="vm-btn-dark" style="width:100%;" id="vmStartEditProfBtn2">Edit Profile</button>
      </div>`;
  }

  function renderAddresses() {
    const sb = window.VeloraBackend?.getState?.();
    if (!sb?.user) {
      return `
        <div class="vm-top">
          <button type="button" class="vm-icon-btn" data-vm-nav="account">${svgIcon("back")}</button>
          <span class="vm-top-title">My Addresses</span>
          <span style="width:38px;"></span>
        </div>
        <div style="text-align:center;padding:52px 24px;color:#6E685E;">
          <div style="font-size:15px;font-weight:700;color:#111110;margin-bottom:8px;">Sign in to manage delivery addresses</div>
          <button type="button" class="vm-btn-dark" style="padding:0 24px;" id="vmAddrSignInBtn">Sign In</button>
        </div>`;
    }

    const list = mState.addressesCache || [];
    const editObj = mState.addrEditId ? (list.find((a) => String(a.id) === String(mState.addrEditId)) || {}) : {};

    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="account">${svgIcon("back")}</button>
        <span class="vm-top-title">My Addresses (${list.length})</span>
        <button type="button" id="vmNewAddrBtn" style="border:none;background:none;font-size:13px;font-weight:700;color:#111110;cursor:pointer;padding:6px 8px;">+ Add</button>
      </div>
      <div style="padding:14px 14px 96px;display:flex;flex-direction:column;gap:12px;">
        ${mState.addrFormOpen ? `
          <form id="vmAddrForm" style="background:#fff;border:1px solid #111110;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:10px;font-size:13px;">
            <strong style="font-size:14px;">${mState.addrEditId ? "Edit Address" : "Add Delivery Address"}</strong>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <input id="vmAfName" required placeholder="Full name *" value="${esc(editObj.full_name || sb.profile?.full_name || "")}" style="padding:10px;border:1px solid #D9D3C7;border-radius:8px;font-size:13px;" />
              <input id="vmAfPhone" placeholder="Mobile number" value="${esc(editObj.phone_e164 || sb.profile?.phone_e164 || "")}" style="padding:10px;border:1px solid #D9D3C7;border-radius:8px;font-size:13px;" />
            </div>
            <input id="vmAfLine1" required placeholder="House / Flat / Building &amp; Street *" value="${esc(editObj.address_line1 || "")}" style="padding:10px;border:1px solid #D9D3C7;border-radius:8px;font-size:13px;" />
            <input id="vmAfLine2" placeholder="Area / Landmark (optional)" value="${esc(editObj.address_line2 || "")}" style="padding:10px;border:1px solid #D9D3C7;border-radius:8px;font-size:13px;" />
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <input id="vmAfCity" required placeholder="City / District *" value="${esc(editObj.city || "")}" style="padding:10px;border:1px solid #D9D3C7;border-radius:8px;font-size:13px;" />
              <input id="vmAfState" required placeholder="State *" value="${esc(editObj.state || "Tamil Nadu")}" style="padding:10px;border:1px solid #D9D3C7;border-radius:8px;font-size:13px;" />
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <input id="vmAfPin" required maxlength="6" inputmode="numeric" placeholder="6-digit PIN *" value="${esc(editObj.pincode || "")}" style="padding:10px;border:1px solid #D9D3C7;border-radius:8px;font-size:13px;" />
              <select id="vmAfLabel" style="padding:10px;border:1px solid #D9D3C7;border-radius:8px;font-size:13px;background:#fff;">
                <option value="Home" ${(editObj.label || "Home") === "Home" ? "selected" : ""}>Home</option>
                <option value="Work" ${editObj.label === "Work" ? "selected" : ""}>Work</option>
                <option value="Other" ${editObj.label === "Other" ? "selected" : ""}>Other</option>
              </select>
            </div>
            <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;"><input id="vmAfDef" type="checkbox" ${editObj.is_default || !list.length ? "checked" : ""} /> Set as default delivery address</label>
            <div id="vmAfErr" style="display:none;color:#B42318;font-size:12px;font-weight:600;"></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <button type="button" class="vm-btn-outline" id="vmAddrCancelBtn">Cancel</button>
              <button type="submit" class="vm-btn-dark" id="vmAddrSaveBtn">${mState.addrEditId ? "Update" : "Save"}</button>
            </div>
          </form>
        ` : ""}

        ${mState.addressesLoading ? `<div style="text-align:center;padding:32px;color:#6E685E;">Loading addresses…</div>` : ""}
        ${!mState.addressesLoading && !list.length && !mState.addrFormOpen ? `
          <div style="text-align:center;padding:44px 20px;background:#fff;border:1px solid #EAE6DE;border-radius:14px;color:#6E685E;">
            <div style="font-size:15px;font-weight:700;color:#111110;margin-bottom:6px;">No saved addresses yet.</div>
            <div style="font-size:12.5px;margin-bottom:14px;">Add your delivery address for faster checkout.</div>
            <button type="button" class="vm-btn-dark" style="padding:0 24px;" id="vmEmptyAddAddrBtn">Add Address</button>
          </div>
        ` : list.map((a) => `
          <div style="background:#fff;border:1px solid ${a.is_default ? "#111110" : "#EAE6DE"};border-radius:14px;padding:14px;font-size:13px;line-height:1.45;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <strong>${esc(a.full_name)} <span style="font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:99px;background:#F4F2EE;margin-left:4px;">${esc(a.label || "Home")}</span></strong>
              ${a.is_default ? `<span style="font-size:10.5px;font-weight:700;color:#15803D;">Default</span>` : ""}
            </div>
            <div style="color:#524E47;">${esc(a.address_line1)}${a.address_line2 ? `, ${esc(a.address_line2)}` : ""}</div>
            <div style="color:#524E47;">${esc(a.city)}, ${esc(a.state)} — <strong>${esc(a.pincode)}</strong></div>
            ${a.phone_e164 ? `<div style="color:#524E47;margin-top:2px;">Phone: ${esc(a.phone_e164)}</div>` : ""}
            <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
              ${!a.is_default ? `<button type="button" class="vm-pill" data-vm-adef="${esc(a.id)}">Set Default</button>` : ""}
              <button type="button" class="vm-pill" data-vm-aedit="${esc(a.id)}">Edit</button>
              <button type="button" class="vm-pill" style="color:#B42318;border-color:#FECDCA;" data-vm-adel="${esc(a.id)}">Delete</button>
            </div>
          </div>`).join("")}
      </div>`;
  }

  function renderSupport() {
    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="account">${svgIcon("back")}</button>
        <span class="vm-top-title">Help &amp; Support</span>
        <span style="width:38px;"></span>
      </div>
      <div style="padding:16px 14px 96px;display:flex;flex-direction:column;gap:12px;font-size:13.5px;">
        <div style="background:#fff;border:1px solid #EAE6DE;border-radius:14px;padding:16px;line-height:1.6;">
          <strong style="font-size:15px;display:block;margin-bottom:6px;">VÉLORA Direct Garment House</strong>
          <div style="color:#524E47;">Erode, Tamil Nadu, India</div>
          <div style="color:#524E47;margin-top:8px;">For order issues, sizing guidance, or statutory return/exchange claims under the Consumer Protection Act, 2019, please contact support with your Order ID.</div>
        </div>
        <div class="vm-acc-menu" style="margin:0;">
          <a class="vm-acc-item" href="./policies.html#refunds"><span>Return &amp; Exchange Policy</span><span>›</span></a>
          <a class="vm-acc-item" href="./policies.html#privacy"><span>Privacy Policy</span><span>›</span></a>
          <a class="vm-acc-item" href="./policies.html#terms"><span>Terms &amp; Conditions</span><span>›</span></a>
        </div>
      </div>`;
  }

  function renderAbout() {
    return `
      <div class="vm-top">
        <button type="button" class="vm-icon-btn" data-vm-nav="account">${svgIcon("back")}</button>
        <span class="vm-top-title">About VÉLORA</span>
        <span style="width:38px;"></span>
      </div>
      <div style="padding:16px 14px 96px;">
        <div style="background:#111110;color:#FAF8F4;border-radius:16px;padding:24px 18px;text-align:center;margin-bottom:14px;">
          <div style="font-family:'Cormorant Garamond',serif;font-size:32px;letter-spacing:0.2em;">VÉLORA</div>
          <div style="font-size:11px;letter-spacing:0.18em;color:#C8C2B8;margin-top:4px;">WEAR YOUR VIBE.</div>
        </div>
        <div style="background:#fff;border:1px solid #EAE6DE;border-radius:14px;padding:16px;font-size:13.5px;color:#524E47;line-height:1.6;">
          VÉLORA is a Direct Garment House based in Erode, Tamil Nadu, India. Every garment listed on mobile and desktop comes straight from one live inventory managed through our central catalogue.
        </div>
      </div>`;
  }

  function render() {
    if (!MQ.matches) {
      document.body.classList.remove("vm-active");
      return;
    }
    document.body.classList.add("vm-active");
    document.body.classList.remove("has-mob-nav");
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
    else if (mState.view === "search") body = renderSearchView(prods);
    else if (mState.view === "pdp") body = renderPdp(prods);
    else if (mState.view === "cart") body = renderCart(prods);
    else if (mState.view === "wishlist") body = renderWishlist(prods);
    else if (mState.view === "account") body = renderAccount();
    else if (mState.view === "profile") body = renderProfile();
    else if (mState.view === "addresses") body = renderAddresses();
    else if (mState.view === "orders") body = renderOrders(prods);
    else if (mState.view === "order_detail") body = renderOrderDetail(prods);
    else if (mState.view === "support") body = renderSupport();
    else if (mState.view === "about") body = renderAbout();
    else body = renderHome(prods);

    const bnav = `
      <nav class="vm-bnav" aria-label="Mobile navigation">
        <button type="button" class="vm-bnav-btn ${mState.view === "home" ? "is-active" : ""}" data-vm-nav="home">${svgIcon("home")}<span>Home</span></button>
        <button type="button" class="vm-bnav-btn ${mState.view === "categories" || mState.view === "collection" ? "is-active" : ""}" data-vm-nav="categories">${svgIcon("grid")}<span>Categories</span></button>
        <button type="button" class="vm-bnav-btn ${mState.view === "wishlist" ? "is-active" : ""}" data-vm-nav="wishlist">${svgIcon("heart")}<span>Wishlist</span></button>
        <button type="button" class="vm-bnav-btn ${["account","profile","addresses","orders","order_detail","support","about"].includes(mState.view) ? "is-active" : ""}" data-vm-nav="account">${svgIcon("user")}<span>Account</span></button>
        <button type="button" class="vm-bnav-btn ${mState.view === "cart" ? "is-active" : ""}" data-vm-nav="cart">${svgIcon("cart")}${cartCount() ? `<span class="vm-badge">${cartCount()}</span>` : ""}<span>Cart</span></button>
      </nav>
    `;
    saveRoute();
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

    const openSearch = root.querySelector("#vmOpenSearchBtn");
    if (openSearch) openSearch.onclick = () => {
      mState.view = "search";
      render();
      setTimeout(() => { const inp = document.getElementById("vmSearchInp"); if (inp) inp.focus(); }, 30);
    };

    const bindSearchResultCards = (container) => {
      if (!container) return;
      container.querySelectorAll("[data-vm-pdp]").forEach((b) => {
        b.onclick = () => {
          pushRecentSearch(mState.search);
          mState.pdpId = b.dataset.vmPdp;
          mState.pdpColorIdx = 0;
          mState.view = "pdp";
          window.scrollTo(0, 0);
          render();
        };
      });
      container.querySelectorAll("[data-vm-wish]").forEach((b) => {
        b.onclick = (e) => { e.stopPropagation(); toggleWish(b.dataset.vmWish); };
      });
      container.querySelectorAll("[data-vm-q]").forEach((b) => {
        b.onclick = () => {
          const inp = root.querySelector("#vmSearchInp");
          mState.search = b.dataset.vmQ;
          if (inp) { inp.value = mState.search; inp.focus(); }
          runDebouncedSearch(mState.search, root, prods, true);
        };
      });
      const clrRec = container.querySelector("#vmClearRecentsBtn");
      if (clrRec) clrRec.onclick = () => { clearRecentSearches(); container.innerHTML = renderSearchResultsInner(prods); bindSearchResultCards(container); };
    };

    const runDebouncedSearch = (rawVal, rootEl, catalog, immediate = false) => {
      const resultsEl = rootEl.querySelector("#vmSearchResults");
      const clearBtn = rootEl.querySelector("#vmSearchClearBtn");
      if (clearBtn) clearBtn.style.display = rawVal ? "inline-flex" : "none";
      clearTimeout(searchDebounce);
      const q = String(rawVal || "").trim();
      if (!q) {
        mState.searchLoading = false;
        mState.searchError = "";
        mState.searchResults = null;
        if (resultsEl) { resultsEl.innerHTML = renderSearchResultsInner(catalog); bindSearchResultCards(resultsEl); }
        return;
      }
      const exec = async () => {
        const seq = ++searchSeq;
        mState.searchLoading = true;
        mState.searchError = "";
        if (resultsEl) resultsEl.innerHTML = renderSearchResultsInner(catalog);
        const remote = window.VeloraBackend?.searchProducts
          ? await window.VeloraBackend.searchProducts(q)
          : { mode: "local", items: [] };
        if (seq !== searchSeq) return;
        const liveCatalog = getProducts();
        if (remote.mode === "remote" && Array.isArray(remote.items)) {
          const idSet = new Set(remote.items.map((r) => String(r.id)));
          const mapped = liveCatalog.filter((p) => idSet.has(String(p.id)));
          const localExtra = localSearchCatalog(liveCatalog, q);
          const mergedIds = new Set(mapped.map((p) => String(p.id)));
          localExtra.forEach((p) => { if (!mergedIds.has(String(p.id))) mapped.push(p); });
          mState.searchResults = mapped;
        } else {
          mState.searchResults = localSearchCatalog(liveCatalog, q);
        }
        mState.searchLoading = false;
        const curEl = document.getElementById("vmSearchResults");
        if (curEl) { curEl.innerHTML = renderSearchResultsInner(liveCatalog); bindSearchResultCards(curEl); }
      };
      if (immediate) exec();
      else searchDebounce = setTimeout(exec, 280);
    };

    const si = root.querySelector("#vmSearchInp");
    if (si) {
      si.oninput = (e) => {
        mState.search = e.target.value;
        runDebouncedSearch(mState.search, root, prods, false);
      };
      si.onkeydown = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          pushRecentSearch(si.value);
          runDebouncedSearch(si.value, root, prods, true);
        }
      };
      const clr = root.querySelector("#vmSearchClearBtn");
      if (clr) clr.onclick = () => {
        mState.search = "";
        si.value = "";
        si.focus();
        runDebouncedSearch("", root, prods, true);
      };
      bindSearchResultCards(root.querySelector("#vmSearchResults"));
    }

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

    // Cart actions (shared with Desktop + Supabase)
    root.querySelectorAll("[data-vm-qinc]").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.vmQinc);
        const cur = getCart()[i];
        if (cur) sync()?.updateCartQty?.(i, Number(cur.qty || 1) + 1);
      };
    });
    root.querySelectorAll("[data-vm-qdec]").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.vmQdec);
        const cur = getCart()[i];
        if (cur) sync()?.updateCartQty?.(i, Number(cur.qty || 1) - 1);
      };
    });
    root.querySelectorAll("[data-vm-cdel]").forEach((b) => {
      b.onclick = () => sync()?.removeCartItem?.(Number(b.dataset.vmCdel));
    });
    const chkBtn = root.querySelector("#vmCheckoutDisabledBtn");
    if (chkBtn) chkBtn.onclick = () => toastMsg("Online payment is temporarily unavailable.");

    // Account & Orders actions (wired directly to real Supabase backend)
    const openOrdersView = async () => {
      mState.view = "orders";
      mState.ordersLoading = true;
      window.scrollTo(0, 0);
      render();
      try {
        const list = window.VeloraBackend?.loadCustomerOrders
          ? await window.VeloraBackend.loadCustomerOrders()
          : [];
        mState.ordersCache = Array.isArray(list) ? list : [];
      } catch { mState.ordersCache = []; }
      mState.ordersLoading = false;
      if (mState.view === "orders") render();
    };
    const signIn = root.querySelector("#vmSignInBtn") || root.querySelector("#vmOrdersSignInBtn");
    if (signIn) signIn.onclick = () => window.VeloraBackend?.openAccount?.("account");
    const openProfileView = (editing = false) => {
      mState.profileEditing = editing;
      mState.view = "profile";
      window.scrollTo(0, 0);
      render();
    };
    const openAddressesView = async () => {
      mState.view = "addresses";
      mState.addressesLoading = true;
      mState.addrFormOpen = false;
      mState.addrEditId = null;
      window.scrollTo(0, 0);
      render();
      try {
        const list = window.VeloraBackend?.loadCustomerAddresses
          ? await window.VeloraBackend.loadCustomerAddresses()
          : [];
        mState.addressesCache = Array.isArray(list) ? list : [];
      } catch { mState.addressesCache = []; }
      mState.addressesLoading = false;
      if (mState.view === "addresses") render();
    };

    const editProf = root.querySelector("#vmEditProfBtn");
    if (editProf) editProf.onclick = () => openProfileView(true);
    const mProf = root.querySelector("#vmMenuProfile");
    if (mProf) mProf.onclick = () => openProfileView(false);
    const mAddr = root.querySelector("#vmMenuAddresses");
    if (mAddr) mAddr.onclick = openAddressesView;
    const pSign = root.querySelector("#vmProfSignInBtn") || root.querySelector("#vmAddrSignInBtn");
    if (pSign) pSign.onclick = () => window.VeloraBackend?.openAccount?.("account");

    // Mobile Profile Edit Handlers
    root.querySelectorAll("#vmStartEditProfBtn, #vmStartEditProfBtn2").forEach((b) => { b.onclick = () => openProfileView(true); });
    root.querySelectorAll("#vmProfCancelBtn, #vmProfCancelBtn2").forEach((b) => { b.onclick = () => openProfileView(false); });
    const pfDob = root.querySelector("#vmPfDob");
    if (pfDob) pfDob.onchange = () => {
      const a = calcAge(pfDob.value);
      const hint = root.querySelector("#vmPfAgeHint");
      if (hint) hint.textContent = `Calculated Age: ${a !== null ? `${a} years` : "Not provided"}`;
    };
    const pfForm = root.querySelector("#vmProfForm");
    if (pfForm) pfForm.onsubmit = async (e) => {
      e.preventDefault();
      const errEl = root.querySelector("#vmPfErr");
      const saveBtn = root.querySelector("#vmProfSaveBtn");
      errEl.style.display = "none";
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
      const res = await window.VeloraBackend?.updateProfile?.({
        full_name: root.querySelector("#vmPfName")?.value,
        date_of_birth: root.querySelector("#vmPfDob")?.value,
        gender: root.querySelector("#vmPfGender")?.value,
      });
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Profile";
      if (res?.error) {
        errEl.textContent = res.error.message || "Could not update profile.";
        errEl.style.display = "block";
        return;
      }
      toastMsg("Profile updated");
      mState.profileEditing = false;
      render();
    };

    // Mobile Address CRUD Handlers
    root.querySelectorAll("#vmNewAddrBtn, #vmEmptyAddAddrBtn").forEach((b) => {
      b.onclick = () => { mState.addrEditId = null; mState.addrFormOpen = true; render(); };
    });
    const aCancel = root.querySelector("#vmAddrCancelBtn");
    if (aCancel) aCancel.onclick = () => { mState.addrFormOpen = false; mState.addrEditId = null; render(); };
    const aForm = root.querySelector("#vmAddrForm");
    if (aForm) aForm.onsubmit = async (e) => {
      e.preventDefault();
      const errEl = root.querySelector("#vmAfErr");
      const saveBtn = root.querySelector("#vmAddrSaveBtn");
      errEl.style.display = "none";
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
      const res = await window.VeloraBackend?.saveCustomerAddress?.({
        full_name: root.querySelector("#vmAfName")?.value,
        phone_e164: root.querySelector("#vmAfPhone")?.value,
        address_line1: root.querySelector("#vmAfLine1")?.value,
        address_line2: root.querySelector("#vmAfLine2")?.value,
        city: root.querySelector("#vmAfCity")?.value,
        state: root.querySelector("#vmAfState")?.value,
        pincode: root.querySelector("#vmAfPin")?.value,
        label: root.querySelector("#vmAfLabel")?.value,
        is_default: root.querySelector("#vmAfDef")?.checked,
      }, mState.addrEditId);
      saveBtn.disabled = false;
      saveBtn.textContent = mState.addrEditId ? "Update" : "Save";
      if (res?.error) {
        errEl.textContent = res.error.message || "Could not save address.";
        errEl.style.display = "block";
        return;
      }
      mState.addressesCache = await window.VeloraBackend.loadCustomerAddresses();
      mState.addrFormOpen = false;
      mState.addrEditId = null;
      toastMsg("Address saved");
      render();
    };
    root.querySelectorAll("[data-vm-aedit]").forEach((b) => {
      b.onclick = () => { mState.addrEditId = b.dataset.vmAedit; mState.addrFormOpen = true; render(); };
    });
    root.querySelectorAll("[data-vm-adef]").forEach((b) => {
      b.onclick = async () => {
        await window.VeloraBackend?.setDefaultAddress?.(b.dataset.vmAdef);
        mState.addressesCache = await window.VeloraBackend.loadCustomerAddresses();
        toastMsg("Default address updated");
        render();
      };
    });
    root.querySelectorAll("[data-vm-adel]").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("Delete this saved address?")) return;
        await window.VeloraBackend?.deleteCustomerAddress?.(b.dataset.vmAdel);
        mState.addressesCache = await window.VeloraBackend.loadCustomerAddresses();
        toastMsg("Address deleted");
        render();
      };
    });
    const mCoup = root.querySelector("#vmMenuCoupons");
    if (mCoup) mCoup.onclick = () => toastMsg("Active coupons apply at checkout when enabled.");
    const mOrd = root.querySelector("#vmMenuOrders");
    if (mOrd) mOrd.onclick = openOrdersView;
    const osInp = root.querySelector("#vmOrderSearchInp");
    if (osInp) osInp.oninput = (e) => { mState.orderSearch = e.target.value; render(); const el = document.getElementById("vmOrderSearchInp"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } };
    root.querySelectorAll("[data-vm-of]").forEach((b) => { b.onclick = () => { mState.orderFilter = b.dataset.vmOf; render(); }; });
    root.querySelectorAll("[data-vm-oid]").forEach((b) => { b.onclick = () => { mState.activeOrderId = b.dataset.vmOid; mState.view = "order_detail"; window.scrollTo(0, 0); render(); }; });
    const invBtn = root.querySelector("#vmOdInvoiceBtn");
    if (invBtn) invBtn.onclick = () => toastMsg("Invoice becomes available once GST invoice is issued.");
    const lo = root.querySelector("#vmLogoutBtn");
    if (lo) lo.onclick = async () => {
      if (!confirm("Log out of your VÉLORA account?")) return;
      await window.VeloraBackend?.signOut?.();
      mState.ordersCache = [];
      toastMsg("Signed out");
      render();
    };
  }

  const ROUTE_KEY = "velora_mobile_route_v1";
  const VALID_VIEWS = ["home", "categories", "collection", "search", "pdp", "cart", "wishlist", "account", "profile", "addresses", "orders", "order_detail", "support", "about"];
  function saveRoute() {
    try {
      sessionStorage.setItem(ROUTE_KEY, JSON.stringify({
        view: mState.view,
        catFilter: mState.catFilter,
        pdpId: mState.pdpId,
        sort: mState.sort,
      }));
    } catch {}
  }
  function restoreRoute() {
    try {
      const r = JSON.parse(sessionStorage.getItem(ROUTE_KEY) || "null");
      if (r && VALID_VIEWS.includes(r.view)) {
        mState.view = r.view;
        if (r.catFilter) mState.catFilter = r.catFilter;
        if (r.pdpId) mState.pdpId = r.pdpId;
        if (r.sort) mState.sort = r.sort;
      }
    } catch {}
    // Honor shared ?product=<id> deep-link on mobile
    try {
      const sp = new URLSearchParams(location.search).get("product");
      if (sp) { mState.pdpId = sp; mState.view = "pdp"; }
    } catch {}
  }

  function init() {
    restoreRoute();
    injectStyles();
    MQ.addEventListener?.("change", render);
    window.addEventListener("resize", render);
    // Re-render once Supabase catalog finishes loading & guard vm-active
    setTimeout(render, 200);
    setTimeout(render, 1200);
    render();
  }

  window.VeloraMobileApp = {
    render,
    onCatalogUpdated() {
      if (mState.view === "search" && document.getElementById("vmSearchInp")) {
        const resEl = document.getElementById("vmSearchResults");
        if (resEl && mState.search.trim()) {
          mState.searchResults = localSearchCatalog(getProducts(), mState.search);
          resEl.innerHTML = renderSearchResultsInner(getProducts());
        }
        return;
      }
      render();
    },
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
