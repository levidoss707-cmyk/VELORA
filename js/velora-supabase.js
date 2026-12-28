/**
 * VÉLORA — Customer Backend Integration Layer (Supabase + Razorpay + MSG91 OTP)
 * Preserves the existing VÉLORA editorial design, 8-style architecture, and clean 2-button PDP.
 * SECURITY: Uses ONLY public config from js/config.js. Zero secrets in frontend code.
 * HONESTY: Never simulates successful payments, OTP verification, shipments, or notifications.
 */
(function () {
  "use strict";

  const CFG = window.VELORA_CONFIG || {};
  const SUPABASE_URL = (CFG.SUPABASE_URL || "").trim();
  const SUPABASE_ANON_KEY = (CFG.SUPABASE_ANON_KEY || "").trim();
  const IS_CONFIGURED = Boolean(
    SUPABASE_URL &&
    SUPABASE_ANON_KEY &&
    window.supabase &&
    typeof window.supabase.createClient === "function"
  );

  const client = IS_CONFIGURED
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
        },
      })
    : null;

  const state = {
    configured: IS_CONFIGURED,
    user: null,
    profile: null,
    session: null,
    products: [],
    variantsByProduct: {},
    highlightedSections: [],
    relevantGroups: [],
    siteAppearance: {
      announcements: { desktop: null, mobile: null },
      themes: [],
      active_theme_desktop: null,
      active_theme_mobile: null,
    },
    shippingRules: { standard_fee_paise: 9900, express_fee_paise: 24900, free_threshold_paise: 199900 },
    codEnabled: false,
    imagesByProduct: {},
    orders: [],
    addresses: [],
    wishlistProductIds: new Set(),
    categories: [],
    banners: [],
    websiteBanners: [],
    categoryBanners: [],
    realtimeChannel: null,
    activeTab: "account",
    otpCooldownUntil: 0,
    otpTimerId: null,
    pendingPhone: "",
  };


  function applyShippingRulesToUi(rules, codEnabled) {
    if (rules && typeof rules === "object") {
      const std = Number(rules.standard_fee_paise ?? rules.standard_shipping_paise ?? 9900);
      const exp = Number(rules.express_fee_paise ?? 24900);
      const free = Number(rules.free_threshold_paise ?? rules.free_shipping_threshold_paise ?? 199900);
      state.shippingRules = {
        standard_fee_paise: Number.isFinite(std) && std >= 0 ? std : 9900,
        express_fee_paise: Number.isFinite(exp) && exp >= 0 ? exp : 24900,
        free_threshold_paise: Number.isFinite(free) && free >= 0 ? free : 199900,
      };
      if (window.VeloraConfig && typeof window.VeloraConfig === "object") {
        window.VeloraConfig.standardShipping = Math.round(state.shippingRules.standard_fee_paise / 100);
        window.VeloraConfig.expressShipping = Math.round(state.shippingRules.express_fee_paise / 100);
        window.VeloraConfig.freeShippingThreshold = Math.round(state.shippingRules.free_threshold_paise / 100);
      }
      // Keep announcement bar copy synced dynamically
      try {
        const bar = document.getElementById("openOffersFromBarBtn");
        if (bar) {
          const spans = bar.querySelectorAll("span");
          if (spans.length >= 3) {
            const freeRs = Math.round(state.shippingRules.free_threshold_paise / 100).toLocaleString("en-IN");
            spans[2].textContent = state.shippingRules.standard_fee_paise === 0
              ? "LOCALLY SOURCED · INSPECTED · FREE SHIPPING ON ALL ORDERS · VIEW OFFERS"
              : `LOCALLY SOURCED · INSPECTED · FREE SHIPPING OVER ₹${freeRs} · VIEW OFFERS`;
          }
        }
      } catch {}
    }
    if (typeof codEnabled === "boolean") {
      state.codEnabled = codEnabled;
    }
    try {
      window.dispatchEvent(new CustomEvent("velora:shipping-updated", {
        detail: { ...state.shippingRules, cod_enabled: state.codEnabled },
      }));
    } catch {}
  }

  const SWR_KEY = "velora_swr_cache_v1";
  const SWR_MAX_AGE_MS = 24 * 60 * 60 * 1000;

  function readSwrCache() {
    try {
      const raw = localStorage.getItem(SWR_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.ts || (Date.now() - parsed.ts > SWR_MAX_AGE_MS)) return null;
      if (!Array.isArray(parsed.products) || !parsed.products.length) return null;
      return parsed;
    } catch { return null; }
  }

  function writeSwrCache() {
    try {
      if (!Array.isArray(state.products) || !state.products.length) return;
      localStorage.setItem(SWR_KEY, JSON.stringify({
        ts: Date.now(),
        categories: state.categories || [],
        products: state.products || [],
        imagesByProduct: state.imagesByProduct || {},
        variantsByProduct: state.variantsByProduct || {},
        highlightedSections: state.highlightedSections || [],
        relevantGroups: state.relevantGroups || [],
        siteAppearance: state.siteAppearance || { announcements: { desktop: null, mobile: null }, themes: [], active_theme_desktop: null, active_theme_mobile: null },
        shippingRules: state.shippingRules,
        codEnabled: state.codEnabled,
      }));
    } catch {}
  }

  function applySwrCacheIfAvailable() {
    const cached = readSwrCache();
    if (!cached) return false;
    try {
      state.categories = Array.isArray(cached.categories) ? cached.categories : [];
      state.products = cached.products;
      state.imagesByProduct = cached.imagesByProduct || {};
      state.variantsByProduct = cached.variantsByProduct || {};
      state.highlightedSections = Array.isArray(cached.highlightedSections) ? cached.highlightedSections : [];
      state.relevantGroups = Array.isArray(cached.relevantGroups) ? cached.relevantGroups : [];
      if (cached.siteAppearance && typeof cached.siteAppearance === "object") {
        state.siteAppearance = cached.siteAppearance;
      }
      if (cached.shippingRules) applyShippingRulesToUi(cached.shippingRules, Boolean(cached.codEnabled));
      if (window.VeloraStorefrontSync && typeof window.VeloraStorefrontSync.applyCatalog === "function") {
        const mapped = mapSupabaseProductsToStorefront(
          state.products,
          state.categories,
          state.imagesByProduct,
          state.variantsByProduct
        );
        window.VeloraStorefrontSync.applyCatalog(mapped);
      }
      try { window.VeloraHighlightedSections?.render?.(); } catch {}
      try { window.VeloraMobileApp?.render?.(); } catch {}
      try { window.dispatchEvent(new CustomEvent("velora:sections-updated", { detail: state.highlightedSections })); } catch {}
      try { window.dispatchEvent(new CustomEvent("velora:relevant-updated", { detail: state.relevantGroups })); } catch {}
      try { window.dispatchEvent(new CustomEvent("velora:appearance-updated", { detail: state.siteAppearance })); } catch {}
      try { window.dispatchEvent(new CustomEvent("velora:cache-applied")); } catch {}
      return true;
    } catch { return false; }
  }


  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }


  function applyDesktopHeroTemplate(tpl) {
    if (!tpl || typeof tpl !== "object") return;
    if (window.innerWidth < 768) return; // Desktop ONLY — mobile untouched
    const shell = document.getElementById("desktopHomeShell");
    if (!shell) return;
    const hero = shell.querySelector(".hero");
    if (!hero) return;

    if (typeof tpl.scrimPct === "number") {
      hero.style.setProperty("--vl-hero-scrim", (Math.max(0, Math.min(95, tpl.scrimPct)) / 100).toFixed(2));
    }
    if (typeof tpl.bgPosY === "number") {
      hero.style.setProperty("--vl-hero-bg-y", Math.max(0, Math.min(100, tpl.bgPosY)) + "%");
    }

    const place = (el, c) => {
      if (!el || !c) return;
      if (typeof c.x === "number") el.style.left = c.x + "%";
      if (typeof c.y === "number") el.style.top = c.y + "%";
      if (c.visible === false) el.style.display = "none";
      else if (c.visible === true) el.style.display = "";
    };

    const eb = hero.querySelector(".hero-copy .eyebrow");
    if (eb && tpl.eyebrow) {
      place(eb, tpl.eyebrow);
      if (tpl.eyebrow.size) eb.style.fontSize = tpl.eyebrow.size + "px";
      if (tpl.eyebrow.color) eb.style.color = tpl.eyebrow.color;
      if (tpl.eyebrow.text) eb.textContent = tpl.eyebrow.text;
    }

    const ti = hero.querySelector(".hero-copy .hero-title");
    if (ti && tpl.title) {
      place(ti, tpl.title);
      if (tpl.title.size) ti.style.fontSize = tpl.title.size + "px";
      if (tpl.title.lh) ti.style.lineHeight = String(tpl.title.lh);
      if (tpl.title.color) ti.style.color = tpl.title.color;
      if (tpl.title.text) {
        const parts = String(tpl.title.text).split("/").map((s) => s.trim()).filter(Boolean);
        ti.innerHTML = parts.map((p, i) => (i === parts.length - 1 && parts.length > 1 ? `<em>${esc(p)}</em>` : esc(p))).join("\n");
      }
    }

    const ld = hero.querySelector(".hero-copy .hero-lead");
    if (ld && tpl.lead) {
      place(ld, tpl.lead);
      if (tpl.lead.size) ld.style.fontSize = tpl.lead.size + "px";
      if (tpl.lead.width) ld.style.maxWidth = tpl.lead.width + "px";
      if (tpl.lead.color) ld.style.color = tpl.lead.color;
      if (tpl.lead.text) ld.textContent = tpl.lead.text;
    }

    const bt = hero.querySelector(".hero-copy .hero-cta-row");
    if (bt && tpl.buttons) {
      place(bt, tpl.buttons);
      if (typeof tpl.buttons.scale === "number") bt.style.transform = `scale(${tpl.buttons.scale})`;
    }

    const an = hero.querySelector("#heroAnnouncementSlot");
    if (an && tpl.ann) {
      place(an, tpl.ann);
      if (tpl.ann.width) { an.style.width = tpl.ann.width + "px"; an.style.maxWidth = tpl.ann.width + "px"; }
      if (typeof tpl.ann.scale === "number") an.style.transform = `scale(${tpl.ann.scale})`;
    }
  }

  function isPaidConfirmedOrder(o) {
    if (!o) return false;
    const ps = String(o.payment_status || "").toLowerCase();
    const os = String(o.order_status || "").toLowerCase();
    const pm = String(o.payment_method || "").toLowerCase();
    if (["captured", "paid", "refunded", "partially_refunded"].includes(ps)) return true;
    if (pm === "cod" && os !== "pending_payment") return true;
    return false;
  }

  function shipmentStageIndex(status) {
    const s = String(status || "").toLowerCase();
    if (s === "delivered") return 5;
    if (s === "out_for_delivery") return 4;
    if (s === "shipped") return 3;
    if (s === "packed") return 2;
    if (s === "processing") return 1;
    return 0;
  }

  function renderShipmentProgress(status, compact) {
    const idx = shipmentStageIndex(status);
    const steps = [
      { full: "Order Confirmed", short: "Confirmed" },
      { full: "Processing", short: "Processing" },
      { full: "Packed", short: "Packed" },
      { full: "Shipped", short: "Shipped" },
      { full: "Out for Delivery", short: "Out for Del." },
      { full: "Delivered", short: "Delivered" },
    ];
    const pct = Math.round((idx / (steps.length - 1)) * 100);
    const currLabel = steps[idx].full;
    return `
      <div class="vl-ship-prog" style="margin:${compact ? "8px 0 4px" : "12px 0 10px"};">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:${compact ? "10px" : "10.5px"};margin-bottom:6px;gap:8px;">
          <span style="font-weight:700;color:#111110;">${currLabel}</span>
          <span style="color:#7C766C;font-weight:600;white-space:nowrap;">Step ${idx + 1} of ${steps.length}</span>
        </div>
        <div style="position:relative;display:flex;justify-content:space-between;align-items:center;margin:0 4px;">
          <div style="position:absolute;left:0;right:0;top:50%;height:3px;transform:translateY(-50%);background:#E5E0D5;border-radius:99px;z-index:0;"></div>
          <div style="position:absolute;left:0;width:${pct}%;top:50%;height:3px;transform:translateY(-50%);background:#111110;border-radius:99px;z-index:1;transition:width .25s ease;"></div>
          ${steps.map((st, i) => {
            const done = i <= idx;
            const curr = i === idx;
            const sz = curr ? (compact ? 11 : 13) : (compact ? 8 : 9);
            return `<span title="${st.full}" style="position:relative;z-index:2;width:${sz}px;height:${sz}px;border-radius:99px;background:${done ? "#111110" : "#FAF8F3"};border:2px solid ${done ? "#111110" : "#CFC8BA"};box-shadow:${curr ? "0 0 0 3px rgba(17,17,16,.12)" : "none"};display:inline-block;"></span>`;
          }).join("")}
        </div>
        <div style="display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:2px;margin-top:6px;">
          ${steps.map((st, i) => {
            const done = i <= idx;
            const curr = i === idx;
            const align = i === 0 ? "left" : i === steps.length - 1 ? "right" : "center";
            return `<span style="font-size:${compact ? "8.5px" : "9.5px"};line-height:1.2;text-align:${align};font-weight:${curr ? "700" : done ? "600" : "500"};color:${done ? "#111110" : "#9E988E"};word-break:break-word;">${compact ? st.short : st.full}</span>`;
          }).join("")}
        </div>
      </div>`;
  }

  function openOrderDetailModal(o) {
    if (!o) return;
    const prev = document.getElementById("vbOrderDetailBackdrop");
    if (prev) prev.remove();
    const items = Array.isArray(o.order_items) ? o.order_items : [];
    const sh = Array.isArray(o.shipments) ? o.shipments[0] : o.shipments;
    const addr = o.shipping_address || {};
    const addrParts = [
      addr.full_name || addr.name,
      addr.line1 || addr.address_line1 || addr.address,
      addr.line2 || addr.address_line2,
      addr.landmark ? `Landmark: ${addr.landmark}` : "",
      [addr.city, addr.state].filter(Boolean).join(", "),
      addr.pincode || addr.pin ? `PIN: ${addr.pincode || addr.pin}` : "",
      addr.phone ? `Phone: ${addr.phone}` : "",
    ].filter(Boolean);
    const rupee = (v, p) => (p != null ? Math.round(Number(p) / 100) : Number(v || 0));
    const totalRs = rupee(o.total_amount, o.total_paise);
    const subRs = rupee(o.subtotal_amount, o.subtotal_paise);
    const shipRs = rupee(o.shipping_amount, o.shipping_paise ?? o.shipping_fee_paise);
    const discRs = rupee(o.discount_amount, o.discount_paise);
    const payStatus = String(o.payment_status || "").toUpperCase();
    const ordStatusLabel = String(o.order_status || "order_confirmed").replace(/_/g, " ").toUpperCase();

    const wrap = document.createElement("div");
    wrap.id = "vbOrderDetailBackdrop";
    wrap.style.cssText = "position:fixed;inset:0;z-index:99999;background:rgba(17,17,16,.58);display:flex;align-items:center;justify-content:center;padding:16px;";
    wrap.innerHTML = `
      <div style="background:#FAF8F3;color:#111110;border:1px solid #E2DDD2;border-radius:10px;width:100%;max-width:640px;max-height:88vh;overflow:auto;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,.28);">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;border-bottom:1px solid #E2DDD2;padding-bottom:12px;margin-bottom:14px;">
          <div>
            <div style="font-size:10px;letter-spacing:.14em;color:#625D55;text-transform:uppercase;">Order Details</div>
            <div style="font-size:19px;font-weight:600;margin-top:2px;">${esc(o.order_number || o.id)}</div>
            <div style="font-size:12px;color:#625D55;">Placed on ${fmtDate(o.created_at)}</div>
          </div>
          <button type="button" id="vbOdCloseBtn" style="border:1px solid #D5CFC2;background:#fff;color:#111110;border-radius:6px;width:32px;height:32px;font-size:18px;line-height:1;cursor:pointer;">×</button>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <span style="font-size:11px;font-weight:700;padding:3px 9px;border-radius:99px;background:#DCFCE7;color:#166534;">${esc(payStatus || "PAID")}</span>
          <span style="font-size:11px;font-weight:700;padding:3px 9px;border-radius:99px;background:#F0ECE1;color:#111110;">${esc(ordStatusLabel)}</span>
          ${o.razorpay_payment_id ? `<span style="font-size:11px;color:#625D55;padding:3px 6px;font-family:monospace;">ID: ${esc(o.razorpay_payment_id)}</span>` : ""}
        </div>

        <div style="background:#fff;border:1px solid #E2DDD2;border-radius:8px;padding:12px 14px;margin-bottom:14px;">
          <div style="font-size:10px;font-weight:700;letter-spacing:.1em;color:#625D55;margin-bottom:4px;">LIVE DELIVERY PROGRESS</div>
          ${renderShipmentProgress(o.order_status)}
          ${(sh?.awb_number || sh?.shiprocket_order_id) ? (() => {
            const st = String(o.order_status || "").toLowerCase();
            const dIdx = st === "delivered" ? 2 : (st === "out_for_delivery" ? 1 : (st === "shipped" ? 0 : -1));
            const trackUrl = sh.tracking_url || (sh.awb_number ? `https://shiprocket.co/tracking/${encodeURIComponent(sh.awb_number)}` : "");
            const dSteps = ["Shipped", "Out for Delivery", "Delivered"];
            return `
              <div style="margin-top:12px;padding-top:10px;border-top:1px dashed #E2DDD2;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
                  <span style="font-size:10px;font-weight:700;letter-spacing:.1em;color:#625D55;">COURIER DELIVERY TRACKING</span>
                  ${trackUrl ? `<a href="${esc(trackUrl)}" target="_blank" rel="noopener" style="font-size:11px;font-weight:700;color:#111110;text-decoration:underline;">Track Parcel ↗</a>` : ""}
                </div>
                <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:6px;">
                  ${dSteps.map((lbl, i) => {
                    const done = i <= dIdx;
                    return `<div>
                      <div style="height:4px;border-radius:99px;background:${done ? "#166534" : "#E5E0D5"};margin-bottom:3px;"></div>
                      <div style="font-size:9.5px;font-weight:${done ? "700" : "500"};color:${done ? "#166534" : "#9E988E"};">${lbl}</div>
                    </div>`;
                  }).join("")}
                </div>
                <div style="font-size:11.5px;color:#44403A;">
                  <strong>${esc(sh.courier_name || "Shiprocket")}</strong>
                  ${sh.awb_number ? ` · AWB: <code style="font-family:monospace;">${esc(sh.awb_number)}</code>` : ""}
                  ${sh.current_status ? ` · <span style="color:#625D55;">${esc(sh.current_status)}</span>` : ""}
                </div>
              </div>`;
          })() : ""}
        </div>

        <div style="background:#fff;border:1px solid #E2DDD2;border-radius:8px;padding:12px 14px;margin-bottom:14px;">
          <div style="font-size:10px;font-weight:700;letter-spacing:.1em;color:#625D55;margin-bottom:8px;">ITEMS ORDERED</div>
          ${items.length ? items.map((i) => {
            const qty = Math.max(1, Number(i.quantity || 1));
            const lineRs = rupee(i.line_total, i.line_total_paise) || (rupee(i.unit_price, i.unit_price_paise) * qty);
            const variant = [i.selected_color || i.color_name, i.selected_size || i.size].filter(Boolean).join(" / ");
            return `<div style="display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid #F0ECE1;font-size:13px;">
              <div>
                <strong>${esc(i.product_name || "Garment")}</strong>
                <div style="font-size:11.5px;color:#625D55;">${variant ? esc(variant) + " · " : ""}Qty: ${qty}${i.product_sku ? " · SKU: " + esc(i.product_sku) : ""}</div>
              </div>
              <strong style="white-space:nowrap;">${fmtINR(lineRs)}</strong>
            </div>`;
          }).join("") : `<div style="font-size:12.5px;color:#625D55;">No item lines recorded.</div>`}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:10px;">
          <div style="background:#fff;border:1px solid #E2DDD2;border-radius:8px;padding:12px 14px;font-size:12px;line-height:1.5;">
            <div style="font-size:10px;font-weight:700;letter-spacing:.1em;color:#625D55;margin-bottom:6px;">DELIVERY ADDRESS</div>
            ${addrParts.length ? addrParts.map((ln) => `<div>${esc(ln)}</div>`).join("") : `<div style="color:#625D55;">—</div>`}
          </div>
          <div style="background:#fff;border:1px solid #E2DDD2;border-radius:8px;padding:12px 14px;font-size:12px;line-height:1.65;">
            <div style="font-size:10px;font-weight:700;letter-spacing:.1em;color:#625D55;margin-bottom:6px;">PAYMENT SUMMARY</div>
            ${subRs > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Subtotal</span><span>${fmtINR(subRs)}</span></div>` : ""}
            ${discRs > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Discount</span><span>−${fmtINR(discRs)}</span></div>` : ""}
            <div style="display:flex;justify-content:space-between;"><span>Shipping</span><span>${shipRs > 0 ? fmtINR(shipRs) : "Free"}</span></div>
            <div style="display:flex;justify-content:space-between;font-size:14px;font-weight:700;border-top:1px solid #E2DDD2;margin-top:6px;padding-top:6px;"><span>Total Paid</span><span>${fmtINR(totalRs)}</span></div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    wrap.addEventListener("click", (e) => { if (e.target === wrap) wrap.remove(); });
    wrap.querySelector("#vbOdCloseBtn").onclick = () => wrap.remove();
  }

  function calcAgeFromDob(dobStr) {
    if (!dobStr) return null;
    const dob = new Date(dobStr + "T00:00:00");
    if (Number.isNaN(dob.getTime())) return null;
    const now = new Date();
    let age = now.getFullYear() - dob.getFullYear();
    const m = now.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
    return age;
  }

  function fmtINR(amount) {
    const n = Number(amount || 0);
    return "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    } catch {
      return iso;
    }
  }

  function toast(msg, kind) {
    let el = document.getElementById("veloraBackendToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "veloraBackendToast";
      el.className = "vb-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.dataset.kind = kind || "info";
    el.classList.add("is-show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("is-show"), 4200);
  }

  async function invokeFunction(name, payload) {
    if (!client) {
      throw new Error(
        "Supabase backend is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY in js/config.js."
      );
    }
    const { data: sessData } = await client.auth.getSession();
    const token = sessData?.session?.access_token;
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload || {}),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `Request failed (${resp.status})`);
    }
    return data;
  }

  // Inject minimal scoped styles for the Account / Auth / OTP / Orders / Review modal
  function injectStyles() {
    if (document.getElementById("velora-backend-ui-css")) return;
    const s = document.createElement("style");
    s.id = "velora-backend-ui-css";
    s.textContent = `
      .vb-backdrop{position:fixed;inset:0;background:rgba(17,17,16,.58);backdrop-filter:blur(3px);z-index:12000;display:none;align-items:center;justify-content:center;padding:16px;}
      .vb-backdrop.is-open{display:flex;}
      .vb-modal{background:#FAF8F4;color:#111110;border:1px solid #DDD3C4;width:min(760px,100%);max-height:92vh;display:flex;flex-direction:column;font-family:Inter,system-ui,-apple-system,sans-serif;box-shadow:0 24px 64px rgba(0,0,0,.22);}
      @media (max-width:767px){
        .vb-backdrop{padding:0;align-items:flex-end;z-index:999900;}
        .vb-modal{width:100vw;max-width:100vw;height:100vh;height:100dvh;max-height:100dvh;border:0;border-radius:0;box-shadow:none;}
        .vb-head{padding:max(14px,env(safe-area-inset-top)) 16px 12px;}
        .vb-title{font-size:21px;}
        .vb-close{width:38px;height:38px;border-radius:50%;font-size:20px;}
        .vb-body{padding:16px 16px max(28px,env(safe-area-inset-bottom));overflow-x:hidden;-webkit-overflow-scrolling:touch;}
      }
      .vb-head{display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid #DDD3C4;background:#ECE5DA;}
      .vb-title{font-family:'Cormorant Garamond',Georgia,serif;font-size:24px;font-weight:600;letter-spacing:.03em;margin:0;}
      .vb-close{background:transparent;border:1px solid #111110;color:#111110;width:32px;height:32px;cursor:pointer;font-size:16px;line-height:1;}
      .vb-tabs{display:flex;gap:0;border-bottom:1px solid #DDD3C4;background:#FAF8F4;overflow-x:auto;scrollbar-width:none;}
      .vb-tab{background:transparent;border:0;border-bottom:2px solid transparent;padding:12px 16px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;font-weight:600;color:#625D55;cursor:pointer;white-space:nowrap;}
      .vb-tab.is-active{color:#111110;border-bottom-color:#111110;}
      .vb-body{padding:20px;overflow-y:auto;flex:1;font-size:14px;line-height:1.5;}
      .vb-field{margin-bottom:14px;}
      .vb-label{display:block;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#625D55;margin-bottom:6px;}
      .vb-input,.vb-select,.vb-textarea{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #DDD3C4;background:#FFF;color:#111110;font-size:16px;font-family:inherit;}
      .vb-input:focus,.vb-select:focus,.vb-textarea:focus{outline:none;border-color:#111110;}
      .vb-row{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
      @media(max-width:600px){.vb-row{grid-template-columns:1fr;}}
      .vb-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:11px 18px;border:1px solid #111110;background:#111110;color:#FAF8F4;font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;cursor:pointer;}
      .vb-btn:disabled{opacity:.5;cursor:not-allowed;}
      .vb-btn.outline{background:transparent;color:#111110;}
      .vb-btn.danger{background:#8B2635;border-color:#8B2635;color:#FAF8F4;}
      .vb-btn.sm{padding:7px 12px;font-size:11px;}
      .vb-note{padding:12px 14px;border:1px solid #DDD3C4;background:#ECE5DA;font-size:13px;margin-bottom:14px;}
      .vb-note.warn{background:#FDF3E7;border-color:#D8A86C;color:#5D3E11;}
      .vb-note.err{background:#FBECEE;border-color:#D88A95;color:#6E1D2A;}
      .vb-note.ok{background:#EEF5EE;border-color:#8FB78F;color:#1E4A1E;}
      .vb-card{border:1px solid #DDD3C4;background:#FFF;padding:14px;margin-bottom:12px;}
      .vb-card-head{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;}
      .vb-badge{display:inline-block;padding:3px 8px;font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;border:1px solid #DDD3C4;background:#ECE5DA;color:#111110;}
      .vb-badge.ok{background:#E8F2E8;border-color:#98BC98;color:#1B4D1B;}
      .vb-badge.warn{background:#FDF3E7;border-color:#D8A86C;color:#6D4912;}
      .vb-badge.err{background:#FDECEC;border-color:#E09A9A;color:#8A1F1F;}
      .vb-order-items{border:1px solid #ECE6DA;background:#FAF8F4;border-radius:4px;padding:8px 10px;margin:8px 0;}
      .vb-order-item{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:6px 0;border-bottom:1px solid #EAE4D8;font-size:12.5px;line-height:1.4;}
      .vb-order-item:last-child{border-bottom:none;padding-bottom:2px;}
      .vb-order-meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:8px 0;padding:8px 10px;background:#FFFFFF;border:1px solid #ECE6DA;border-radius:4px;font-size:12px;color:#3E3A34;}
      .vb-order-meta div strong{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#625D55;margin-bottom:2px;}
      .vb-order-totals{margin:6px 0 10px;padding-top:6px;border-top:1px dashed #DDD3C4;font-size:12.5px;color:#3E3A34;}
      .vb-order-totals .row{display:flex;justify-content:space-between;gap:8px;padding:2px 0;}
      .vb-order-totals .row.grand{font-size:13.5px;font-weight:700;color:#111110;padding-top:5px;margin-top:3px;border-top:1px solid #DDD3C4;}
      .vb-divider{display:flex;align-items:center;gap:10px;margin:16px 0;color:#625D55;font-size:11px;text-transform:uppercase;letter-spacing:.08em;}
      .vb-divider::before,.vb-divider::after{content:"";flex:1;height:1px;background:#DDD3C4;}
      .vb-timeline{list-style:none;padding:0;margin:10px 0 0;border-left:2px solid #DDD3C4;}
      .vb-timeline li{position:relative;padding:4px 0 10px 14px;font-size:12px;}
      .vb-timeline li::before{content:"";position:absolute;left:-5px;top:9px;width:8px;height:8px;background:#111110;border-radius:50%;}
      .vb-toast{position:fixed;left:50%;bottom:74px;transform:translateX(-50%) translateY(16px);opacity:0;pointer-events:none;background:#111110;color:#FAF8F4;padding:10px 16px;font-size:13px;z-index:13000;transition:opacity .2s,transform .2s;max-width:calc(100vw - 32px);text-align:center;}
      .vb-toast.is-show{opacity:1;transform:translateX(-50%) translateY(0);}
      .vb-toast[data-kind="error"]{background:#7A1F2B;}
      .vb-toast[data-kind="success"]{background:#1E4A1E;}
      .vb-pill-launch{position:fixed;right:14px;bottom:76px;z-index:900;background:#111110;color:#FAF8F4;border:1px solid #DDD3C4;padding:9px 13px;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.18);}
      @media(min-width:768px){.vb-pill-launch{bottom:20px;right:20px;}}
      .vb-link{background:none;border:0;color:#111110;text-decoration:underline;cursor:pointer;font-size:inherit;padding:0;}
    `;
    document.head.appendChild(s);
  }

  function ensureModal() {
    let el = document.getElementById("veloraBackendBackdrop");
    if (el) return el;
    el = document.createElement("div");
    el.id = "veloraBackendBackdrop";
    el.className = "vb-backdrop";
    el.innerHTML = `
      <div class="vb-modal" role="dialog" aria-modal="true" aria-labelledby="vbModalTitle">
        <div class="vb-head">
          <h2 class="vb-title" id="vbModalTitle">VÉLORA Account</h2>
          <button type="button" class="vb-close" id="vbCloseBtn" aria-label="Close">×</button>
        </div>
        <div class="vb-tabs" id="vbTabs"></div>
        <div class="vb-body" id="vbBody"></div>
      </div>
    `;
    el.addEventListener("click", (e) => {
      if (e.target === el) closeModal();
    });
    document.body.appendChild(el);
    document.getElementById("vbCloseBtn").addEventListener("click", closeModal);
    return el;
  }

  function openModal(tab) {
    ensureModal();
    state.activeTab = tab || state.activeTab || "account";
    document.getElementById("veloraBackendBackdrop").classList.add("is-open");
    renderModal();
  }

  function closeModal() {
    const el = document.getElementById("veloraBackendBackdrop");
    if (el) el.classList.remove("is-open"); document.body.style.overflow = "";
  }

  async function refreshSessionAndProfile() {
    if (!client) return;
    const { data } = await client.auth.getSession();
    state.session = data?.session || null;
    state.user = state.session?.user || null;
    if (!state.user) {
      state.profile = null;
      state.orders = [];
      state.addresses = [];
      state.wishlistProductIds.clear();
      return;
    }
    const { data: prof } = await client
      .from("profiles")
      .select("*")
      .eq("id", state.user.id)
      .maybeSingle();
    state.profile = prof || null;

    // Phone OTP verification not required to order.
  }

  function inferWeaveAndFabric(p) {
    const raw = `${p.weave || ""} ${p.fabric || ""} ${p.material || ""} ${p.name || ""}`.toLowerCase();
    let weave = "oxford";
    if (raw.includes("linen")) weave = "linen";
    else if (raw.includes("poplin")) weave = "poplin";
    else if (raw.includes("twill") || raw.includes("chino")) weave = "twill";
    else if (raw.includes("herringbone")) weave = "herringbone";
    else if (raw.includes("slub")) weave = "slub";
    else if (raw.includes("pleat") || raw.includes("dress")) weave = "tropical";

    let fabricGroup = "cotton";
    if (raw.includes("linen")) fabricGroup = "linen";
    else if (raw.includes("twill") || raw.includes("chino")) fabricGroup = "twill";
    else if (raw.includes("poplin") || raw.includes("herringbone") || raw.includes("blend")) fabricGroup = "blend";
    return { weave, fabricGroup };
  }

  function resolveProductImageUrl(imgRow) {
    if (!imgRow) return "";
    const direct = String(imgRow.image_url || "").trim();
    if (/^https?:\/\//i.test(direct) || direct.startsWith("data:")) return direct;
    const sp = String(imgRow.storage_path || direct).trim();
    if (sp && client?.storage) {
      try {
        const { data } = client.storage.from("product-images").getPublicUrl(sp);
        if (data?.publicUrl) return data.publicUrl;
      } catch {}
    }
    return direct || "";
  }

  function mapSupabaseProductsToStorefront(products, categories, imagesByProduct, variantsByProduct) {
    const catById = {};
    (categories || []).forEach((c) => { catById[c.id] = c; });

    const existingList = window.VeloraStorefrontSync?.getCurrentCatalog?.() || [];
    const existingById = {};
    existingList.forEach((ep) => { existingById[ep.id] = ep; });

    return products.map((p) => {
      const id = p.slug || p.id;
      const base = existingById[id] || {};
      const imgs = (imagesByProduct[p.id] || []).slice().sort((a, b) => {
        if (Boolean(a.is_primary) !== Boolean(b.is_primary)) return a.is_primary ? -1 : 1;
        return Number(a.position || 0) - Number(b.position || 0);
      });
      const primaryImgUrl = resolveProductImageUrl(imgs[0]) || base.imageUrl || "";
      const allResolvedImgs = imgs
        .map((im) => ({
          url: resolveProductImageUrl(im),
          label: String(im.image_name || "").trim(),
          color_name: String(im.color_name || "").trim().toLowerCase(),
          is_primary: Boolean(im.is_primary),
        }))
        .filter((x) => Boolean(x.url));
      const generalImgs = allResolvedImgs.filter((x) => !x.color_name);
      const vars = (variantsByProduct[p.id] || []).filter((v) => v.is_available !== false);

      // Build colour list with full per-colour photo galleries (unlimited photos per colour)
      const colorMap = new Map();
      const stockMap = {};
      const sizeSet = new Set();

      vars.forEach((v) => {
        const cName = v.color_name || "Default";
        const avail = Math.max(0, Number(v.stock_quantity || 0));
        if (v.size) {
          sizeSet.add(v.size);
          stockMap[v.size] = (stockMap[v.size] || 0) + avail;
        }
        if (!colorMap.has(cName)) {
          const cKey = cName.toLowerCase();
          const specificImgs = allResolvedImgs.filter((im) => im.color_name === cKey);
          const colorGallery = specificImgs.length
            ? specificImgs.concat(generalImgs)
            : (generalImgs.length ? generalImgs : allResolvedImgs);
          colorMap.set(cName, {
            name: cName,
            hex: v.color_hex || "#1A1817",
            accent: v.color_accent_hex || v.color_hex || "#1A1817",
            imageUrl: (specificImgs[0]?.url) || (generalImgs[0]?.url) || primaryImgUrl || "",
            galleryUrls: colorGallery.map((x) => x.url),
            galleryLabels: colorGallery.map((x, idx) => x.label || `View ${idx + 1}`),
          });
        }
      });

      const sizes = sizeSet.size ? Array.from(sizeSet) : (base.sizes || ["S", "M", "L", "XL"]);
      const colors = colorMap.size
        ? Array.from(colorMap.values())
        : (base.colors || [{ name: "Obsidian", hex: "#1A1817", accent: "#0F0E0D", imageUrl: "" }]);

      // Normalize database prices to INR. Prefer paise columns, with rupee-column
      // fallbacks for older/imported records. Never treat an invalid/zero sale as a discount.
      const regularPaise = Number(p.regular_price_paise || 0);
      const salePaise = p.sale_price_paise == null ? 0 : Number(p.sale_price_paise);
      let regularInr = regularPaise > 0 ? Math.round(regularPaise / 100) : Number(p.regular_price || p.mrp || 0);
      const saleInr = salePaise > 0 ? Math.round(salePaise / 100) : Number(p.sale_price || 0);
      const discountPct = Math.min(99, Math.max(0, Number(p.discount_pct || 0)));
      if (!(regularInr > 0) && saleInr > 0 && discountPct > 0) {
        regularInr = Math.round(saleInr / (1 - discountPct / 100));
      }
      const validSale = saleInr > 0 && regularInr > 0 && saleInr < regularInr;
      const effectivePrice = validSale ? saleInr : (regularInr || saleInr || Number(base.price) || 0);

      const cat = catById[p.category_id];
      const catSlug = String(cat?.slug || p.subcategory || base.type || "shirts").toLowerCase().trim();
      const catName = String(cat?.name || p.subcategory || "").trim();
      const typeSource = `${catSlug} ${catName}`.toLowerCase();
      const type = (/(pant|trouser|chino|bottom)/.test(typeSource)) ? "pants" : "shirts";

      const { weave, fabricGroup } = inferWeaveAndFabric(p);
      const tagArr = Array.isArray(p.tags) && p.tags.length ? p.tags : (base.tags || [type]);

      return {
        ...base,
        id,
        dbId: p.id,
        categoryId: p.category_id || null,
        categorySlug: catSlug,
        categoryName: catName,
        subcategory: p.subcategory || base.subcategory || "",
        sku: p.sku || base.sku || "",
        name: p.name || base.name || "VÉLORA Garment",
        type,
        tags: Array.from(new Set([type, ...tagArr.map((t) => String(t).toLowerCase())])),
        fabricGroup: base.fabricGroup || fabricGroup,
        weave: (p.weave || base.weave || weave).toLowerCase(),
        gsm: p.gsm || base.gsm || "160 GSM",
        composition: p.material || p.fabric || base.composition || "100% Cotton",
        fit: p.fit_type || base.fit || "Regular-Tailored",
        price: effectivePrice,
        regularPrice: regularInr || effectivePrice,
        salePrice: saleInr,
        shopCost: base.shopCost || Math.max(0, effectivePrice - 85),
        platformFee: base.platformFee ?? 0,
        packingPay: base.packingPay ?? 85,
        sizes,
        colors,
        stock: Object.keys(stockMap).length ? stockMap : (base.stock || Object.fromEntries(sizes.map((s) => [s, 0]))),
        description: p.description || base.description || "",
        care: p.care_instructions || base.care || "Cold gentle wash inside out. Line dry in shade.",
        badge: p.badge_text || (p.is_new_arrival ? "New Arrival" : p.is_best_seller ? "Bestseller" : base.badge || ""),
        popularity: Number(p.popularity_score || base.popularity || (p.is_featured ? 95 : 75)),
        addedAt: (p.published_at || p.created_at || base.addedAt || "2026-12-01").slice(0, 10),
        bundleEligible: p.bundle_eligible !== false,
        imageUrl: primaryImgUrl,
        galleryUrls: allResolvedImgs.map((x) => x.url),
        galleryLabels: allResolvedImgs.map((x, idx) => x.label || `View ${idx + 1}`),
      };
    });
  }

  async function hydrateStorefrontFromSupabase() {
    if (!client) return;
    try {
      // Announcement bar, public store settings, published website/category banners & homepage sections
      const [{ data: settings }, wsRes, cbRes, { data: sections }] = await Promise.all([
        client
          .from("store_settings")
          .select("key, value")
          .in("key", ["announcement_bar", "cod_enabled", "shipping_rules"]),
        client
          .from("website_banners")
          .select("*")
          .eq("is_active", true)
          .eq("status", "published")
          .order("display_order", { ascending: true }),
        client
          .from("category_banners")
          .select("*")
          .eq("is_active", true)
          .eq("status", "published"),
        client
          .from("homepage_sections")
          .select("*")
          .order("display_order", { ascending: true }),
      ]);

      const nowMs = Date.now();
      const inWindow = (b) => {
        if (!b) return false;
        if (b.starts_at && new Date(b.starts_at).getTime() > nowMs) return false;
        if (b.ends_at && new Date(b.ends_at).getTime() < nowMs) return false;
        return true;
      };

      let banners = [];
      if (!wsRes.error && Array.isArray(wsRes.data)) {
        state.websiteBanners = wsRes.data.filter(inWindow);
        banners = state.websiteBanners.map((b) => ({
          ...b,
          heading: b.title || b.heading || "",
          subheading: b.subtitle || b.subheading || "",
          placement: b.placement === "desktop_hero" ? "hero_desktop" : (b.placement === "mobile_hero" ? "hero_mobile" : b.placement),
        }));
      } else {
        // Transitional fallback only when website_banners migration hasn't been applied yet
        const leg = await client
          .from("banners")
          .select("*")
          .eq("is_active", true)
          .eq("status", "published")
          .order("display_order", { ascending: true });
        banners = Array.isArray(leg.data) ? leg.data.filter(inWindow) : [];
      }
      state.categoryBanners = (!cbRes.error && Array.isArray(cbRes.data)) ? cbRes.data : [];

      if (Array.isArray(settings)) {
        const ann = settings.find((r) => r.key === "announcement_bar")?.value;
        const annEl = document.querySelector("#announcementBar, .announcement-bar");
        if (ann && annEl) {
          const isVisible = (ann.visible !== undefined ? Boolean(ann.visible) : true) &&
                            (ann.enabled !== undefined ? Boolean(ann.enabled) : true);
          annEl.style.display = isVisible && ann.text ? "" : "none";
          if (isVisible && ann.text) {
            const inner = annEl.querySelector("p, span, .announcement-text") || annEl;
            inner.textContent = ann.text;
          }
        }
      }

      const activeBanners = Array.isArray(banners) ? banners : [];
      state.banners = activeBanners;
      const heroVis = document.getElementById("heroVisual");
      if (heroVis && heroVis.dataset.veloraOrigSaved !== "1") {
        heroVis.dataset.veloraOrigSaved = "1";
        window.__veloraOrigHeroDeskHtml = heroVis.innerHTML;
      }
      const heroDesk = activeBanners.find((b) => b.placement === "hero_desktop" && b.image_url);
      if (heroVis) {
        if (heroDesk) {
          heroVis.style.position = "relative";
          heroVis.style.overflow = "hidden";
          heroVis.innerHTML = `<img src="${esc(heroDesk.image_url)}" alt="${esc(heroDesk.heading || "VÉLORA")}" data-velora-banner-id="${esc(heroDesk.id || "")}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center;display:block;border-radius:inherit;z-index:2;" />`;
          const hTitle = document.querySelector(".hero-title, #heroTitle");
          if (hTitle && heroDesk.heading) hTitle.textContent = heroDesk.heading;
          const hSub = document.querySelector(".hero-subtitle, .hero-copy p");
          if (hSub && heroDesk.subheading) hSub.textContent = heroDesk.subheading;
          const hCta = document.getElementById("heroExploreBtn");
          if (hCta) {
            if (heroDesk.cta_text) hCta.textContent = heroDesk.cta_text;
            if (heroDesk.cta_url) {
              hCta.dataset.veloraBannerCtaUrl = heroDesk.cta_url;
              if (!hCta.dataset.veloraBannerCtaBound) {
                hCta.dataset.veloraBannerCtaBound = "1";
                hCta.addEventListener("click", (ev) => {
                  const dest = hCta.dataset.veloraBannerCtaUrl;
                  if (!dest) return;
                  if (dest.startsWith("#")) {
                    const target = document.querySelector(dest);
                    if (target) { ev.stopImmediatePropagation(); target.scrollIntoView({ behavior: "smooth" }); }
                  } else if (/^https?:\/\//i.test(dest)) {
                    ev.stopImmediatePropagation();
                    window.open(dest, "_blank", "noopener");
                  }
                }, true);
              }
            }
          }
        } else if (window.__veloraOrigHeroDeskHtml !== undefined) {
          heroVis.innerHTML = window.__veloraOrigHeroDeskHtml;
        }
      }
      const mobHeroEl = document.querySelector(".mob-hero-media, #mobHeroMedia");
      if (mobHeroEl && mobHeroEl.dataset.veloraOrigSaved !== "1") {
        mobHeroEl.dataset.veloraOrigSaved = "1";
        window.__veloraOrigHeroMobHtml = mobHeroEl.innerHTML;
      }
      const heroMob = activeBanners.find((b) => b.placement === "hero_mobile" && b.image_url);
      if (mobHeroEl) {
        if (heroMob) {
          mobHeroEl.style.position = "relative";
          mobHeroEl.style.overflow = "hidden";
          mobHeroEl.innerHTML = `<img src="${esc(heroMob.image_url)}" alt="${esc(heroMob.heading || "VÉLORA")}" data-velora-banner-id="${esc(heroMob.id || "")}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center;display:block;z-index:2;" />`;
        } else if (window.__veloraOrigHeroMobHtml !== undefined) {
          mobHeroEl.innerHTML = window.__veloraOrigHeroMobHtml;
        }
      }

      if (Array.isArray(sections) && sections.length) {
        sections.forEach((sec) => {
          const el = document.querySelector(`[data-section-key="${sec.section_key}"], #${sec.section_key}Section`);
          if (el) {
            el.style.display = sec.is_visible === false ? "none" : "";
            const heading = el.querySelector("h2, .section-title");
            if (heading && sec.title) heading.textContent = sec.title;
          }
        });
      }

      // Published categories + products + images (ordered by `position`) + variants
      const [{ data: categories }, { data: products, error: prodErr }] = await Promise.all([
        client.from("categories").select("*").eq("is_active", true),
        client
          .from("products")
          .select("*")
          .eq("status", "published")
          .order("is_featured", { ascending: false })
          .order("created_at", { ascending: true }),
      ]);
      if (Array.isArray(categories)) state.categories = categories;
      try { window.VeloraMobileApp?.onCatalogUpdated?.(); } catch {}
      try { window.dispatchEvent(new CustomEvent("velora:catalog-ready", { detail: { categories: state.categories } })); } catch {}
      if (prodErr) {
        console.warn("[VÉLORA] Product fetch error:", prodErr.message);
        return;
      }

      if (Array.isArray(products) && products.length) {
        state.products = products;
        const pIds = products.map((p) => p.id);
        const [{ data: imgs, error: imgErr }, { data: vars, error: varErr }] = await Promise.all([
          client
            .from("product_images")
            .select("*")
            .in("product_id", pIds)
            .order("position", { ascending: true }),
          client
            .from("product_variants")
            .select("*")
            .in("product_id", pIds)
            .order("color_name", { ascending: true }),
        ]);
        if (imgErr) console.warn("[VÉLORA] Image fetch error:", imgErr.message);
        if (varErr) console.warn("[VÉLORA] Variant fetch error:", varErr.message);

        state.imagesByProduct = {};
        (imgs || []).forEach((img) => {
          if (!state.imagesByProduct[img.product_id]) state.imagesByProduct[img.product_id] = [];
          state.imagesByProduct[img.product_id].push(img);
        });
        state.variantsByProduct = {};
        (vars || []).forEach((v) => {
          if (!state.variantsByProduct[v.product_id]) state.variantsByProduct[v.product_id] = [];
          state.variantsByProduct[v.product_id].push(v);
        });

        // Push live Supabase catalogue directly into the storefront DOM & re-render
        if (window.VeloraStorefrontSync && typeof window.VeloraStorefrontSync.applyCatalog === "function") {
          const mapped = mapSupabaseProductsToStorefront(
            products,
            categories || [],
            state.imagesByProduct,
            state.variantsByProduct
          );
          window.VeloraStorefrontSync.applyCatalog(mapped);
        }
      }

      // Always load Admin-managed Highlighted Sections from store_settings
      try {
        const { data: ssRows, error: ssErr } = await client
          .from("store_settings")
          .select("key, value")
          .in("key", ["highlighted_sections", "shipping_rules", "cod_enabled", "desktop_hero_template"]);
        if (ssErr) console.warn("[VÉLORA] store_settings read error:", ssErr.message);
        const rowsMap = new Map((ssRows || []).map((r) => [r.key, r.value]));
        state.desktopHeroTemplate = rowsMap.get("desktop_hero_template") || null;
        if (typeof applyDesktopHeroTemplate === "function") applyDesktopHeroTemplate(state.desktopHeroTemplate);
        const hsSetting = rowsMap.get("highlighted_sections") || {};
        const rawSections = hsSetting.sections;
        state.highlightedSections = Array.isArray(rawSections)
          ? rawSections.filter((s) => s && s.title).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
          : [];
        const rawRelevant = hsSetting.relevant_groups;
        state.relevantGroups = Array.isArray(rawRelevant)
          ? rawRelevant.filter((g) => g && g.title && Array.isArray(g.product_ids)).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
          : [];
        const rawApp = hsSetting.site_appearance;
        state.siteAppearance = (rawApp && typeof rawApp === "object")
          ? {
              announcements: {
                desktop: rawApp.announcements?.desktop || null,
                mobile: rawApp.announcements?.mobile || null,
              },
              themes: Array.isArray(rawApp.themes) ? rawApp.themes : [],
              active_theme_desktop: rawApp.active_theme_desktop || null,
              active_theme_mobile: rawApp.active_theme_mobile || null,
            }
          : { announcements: { desktop: null, mobile: null }, themes: [], active_theme_desktop: null, active_theme_mobile: null };
        const shipRuleVal = rowsMap.get("shipping_rules");
        const codVal = rowsMap.get("cod_enabled");
        applyShippingRulesToUi(shipRuleVal || state.shippingRules, typeof codVal?.enabled === "boolean" ? codVal.enabled : state.codEnabled);
      } catch (hsEx) {
        console.warn("[VÉLORA] highlighted_sections fetch failed:", hsEx?.message || hsEx);
        state.highlightedSections = [];
      }
      try { window.VeloraHighlightedSections?.render?.(); } catch {}
      try { window.VeloraMobileApp?.render?.(); } catch {}
      writeSwrCache();
      try {
        window.dispatchEvent(new CustomEvent("velora:boot-progress", {
          detail: { stage: "hydrated", pct: 72, msg: "Latest prices, banners & theme ready" }
        }));
      } catch {}
      try { window.dispatchEvent(new CustomEvent("velora:sections-updated", { detail: state.highlightedSections })); } catch {}
      try { window.dispatchEvent(new CustomEvent("velora:relevant-updated", { detail: state.relevantGroups })); } catch {}
      try { window.dispatchEvent(new CustomEvent("velora:appearance-updated", { detail: state.siteAppearance })); } catch {}
    } catch (err) {
      console.warn("[VÉLORA] Storefront hydration skipped:", err.message);
      try { window.dispatchEvent(new CustomEvent("velora:boot-error", { detail: { message: err?.message || "Connection interrupted" } })); } catch {}
    }
  }

  async function loadCustomerOrders() {
    if (!client || !state.user) return [];
    const { data, error } = await client
      .from("orders")
      .select(`
        *,
        order_items(*),
        order_status_history(*),
        shipments(*, shipment_events(*))
      `)
      .eq("user_id", state.user.id)
      .order("created_at", { ascending: false });
    if (error) {
      toast(error.message, "error");
      return [];
    }
    state.orders = data || [];
    return state.orders;
  }

  async function loadCustomerAddresses() {
    if (!client || !state.user) return [];
    const { data } = await client
      .from("addresses")
      .select("*")
      .eq("user_id", state.user.id)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: false });
    state.addresses = data || [];
    return state.addresses;
  }

  async function loadWishlist() {
    if (!client || !state.user) return [];
    const { data: wl } = await client
      .from("wishlists")
      .select("id")
      .eq("user_id", state.user.id)
      .maybeSingle();
    if (!wl) return [];
    const { data: items } = await client
      .from("wishlist_items")
      .select("product_id, products(id, name, slug, sale_price, regular_price)")
      .eq("wishlist_id", wl.id);
    state.wishlistProductIds = new Set((items || []).map((i) => i.product_id));
    try { window.VeloraStorefrontSync?.onWishlistChange?.(Array.from(state.wishlistProductIds)); } catch {}
    return items || [];
  }

  async function toggleWishlist(productId) {
    if (!client || !state.user) {
      openModal("account");
      toast("Please sign in to save items to your wishlist.");
      return;
    }
    let { data: wl } = await client
      .from("wishlists")
      .select("id")
      .eq("user_id", state.user.id)
      .maybeSingle();
    if (!wl) {
      const created = await client
        .from("wishlists")
        .insert({ user_id: state.user.id })
        .select("id")
        .single();
      wl = created.data;
    }
    if (state.wishlistProductIds.has(productId)) {
      await client
        .from("wishlist_items")
        .delete()
        .eq("wishlist_id", wl.id)
        .eq("product_id", productId);
      state.wishlistProductIds.delete(productId);
      toast("Removed from wishlist.");
    } else {
      await client
        .from("wishlist_items")
        .insert({ wishlist_id: wl.id, product_id: productId });
      state.wishlistProductIds.add(productId);
      toast("Saved to wishlist.", "success");
    }
    try { window.VeloraStorefrontSync?.onWishlistChange?.(Array.from(state.wishlistProductIds)); } catch {}
  }

  async function syncCartToSupabase(cartItems) {
    if (!client || !state.user || !Array.isArray(cartItems)) return;
    try {
      let { data: cart } = await client
        .from("carts")
        .select("id")
        .eq("user_id", state.user.id)
        .maybeSingle();
      if (!cart) {
        const res = await client
          .from("carts")
          .insert({ user_id: state.user.id })
          .select("id")
          .single();
        cart = res.data;
      }
      if (!cart) return;
      await client.from("cart_items").delete().eq("cart_id", cart.id);
      const valid = cartItems
        .filter((i) => i.variant_id && Number(i.quantity) > 0)
        .map((i) => ({
          cart_id: cart.id,
          variant_id: i.variant_id,
          quantity: Number(i.quantity),
        }));
      if (valid.length) await client.from("cart_items").insert(valid);
    } catch (err) {
      console.warn("[VÉLORA] Cart sync failed:", err.message);
    }
  }

  /**
   * Authoritative Razorpay checkout launcher.
   * Requires signed-in customer with verified +91 mobile number.
   * Never trusts frontend payment success — verifies HMAC signature via Edge Function.
   */
  /**
   * Canonical UUID & variant resolver for checkout (shared by Desktop & Mobile).
   * Always sends real Supabase UUIDs when loaded, while still allowing slug fallback server-side.
   */
  function resolveCartItemsForCheckout(rawItems) {
    const list = Array.isArray(rawItems) ? rawItems : [];
    const byKey = new Map();
    (state.products || []).forEach((p) => {
      if (p?.id) byKey.set(String(p.id), p);
      if (p?.slug) byKey.set(String(p.slug), p);
    });
    return list.map((i) => {
      const rawKey = String(i.product_id || i.productId || i.id || "").trim();
      const prod = byKey.get(rawKey) || null;
      const size = String(i.size || "Free Size").trim();
      const colorName = String(i.color_name || i.colorName || i.color || "Standard").trim();
      let variantId = i.variant_id || null;
      if (prod && !variantId) {
        const vars = (state.variantsByProduct?.[prod.id] || []).filter((v) => v.is_available !== false);
        const match =
          vars.find((v) => String(v.size || "").toLowerCase() === size.toLowerCase() &&
            (!colorName || colorName === "Default" || colorName === "Standard" || String(v.color_name || "").toLowerCase() === colorName.toLowerCase())) ||
          vars.find((v) => String(v.size || "").toLowerCase() === size.toLowerCase());
        if (match?.id) variantId = match.id;
      }
      return {
        product_id: prod?.id || rawKey,
        variant_id: variantId,
        size,
        color_name: colorName,
        qty: Math.max(1, Math.floor(Number(i.qty || i.quantity || 1))),
      };
    });
  }

  /**
   * Single frontend pricing & GST preview formula mirroring create-razorpay-order/index.ts.
   * Informational only — server ALWAYS recalculates authoritatively during checkout.
   */
  function computeOrderBreakdown(rawItems, opts = {}) {
    const resolved = resolveCartItemsForCheckout(rawItems);
    const byId = new Map((state.products || []).map((p) => [String(p.id), p]));
    let totalMrpPaise = 0;
    let subtotalPaise = 0;
    let taxableValuePaise = 0;
    let totalGstPaise = 0;

    resolved.forEach((it) => {
      const p = byId.get(String(it.product_id));
      const mrpPaise = Number(p?.regular_price_paise || 0);
      const unitPaise = p?.sale_price_paise > 0 && p.sale_price_paise < mrpPaise
        ? Number(p.sale_price_paise)
        : (mrpPaise || Math.round(Number(opts.fallbackPriceByKey?.[it.product_id] || 0) * 100));
      const linePaise = unitPaise * it.qty;
      const lineMrp = (mrpPaise > 0 ? mrpPaise : unitPaise) * it.qty;
      const gstPct = Number(p?.gst_rate_pct || 0) > 0 ? Number(p.gst_rate_pct) : (unitPaise <= 262500 ? 5 : 18);
      const lineTaxable = Math.round(linePaise / (1 + gstPct / 100));
      totalMrpPaise += lineMrp;
      subtotalPaise += linePaise;
      taxableValuePaise += lineTaxable;
      totalGstPaise += (linePaise - lineTaxable);
    });

    const discountPaise = Math.min(subtotalPaise, Math.max(0, Number(opts.discount_paise || 0)));
    const freeThreshold = opts.free_shipping_threshold_paise != null ? Number(opts.free_shipping_threshold_paise) : Number(state.shippingRules?.free_threshold_paise ?? 199900);
    const flatShipping = opts.standard_shipping_paise != null ? Number(opts.standard_shipping_paise) : Number(state.shippingRules?.standard_fee_paise ?? 9900);
    const netMerch = Math.max(0, subtotalPaise - discountPaise);
    const shippingPaise = netMerch > 0 && netMerch < freeThreshold ? flatShipping : 0;
    const shipState = String(opts.state || "Tamil Nadu").trim().toLowerCase();
    const isTN = !shipState || shipState === "tamil nadu" || shipState === "tn";
    const cgstPaise = isTN ? Math.floor(totalGstPaise / 2) : 0;
    const sgstPaise = isTN ? (totalGstPaise - cgstPaise) : 0;
    const igstPaise = isTN ? 0 : totalGstPaise;

    return {
      total_mrp_paise: totalMrpPaise,
      product_discount_paise: Math.max(0, totalMrpPaise - subtotalPaise),
      subtotal_paise: subtotalPaise,
      discount_paise: discountPaise,
      taxable_value_paise: taxableValuePaise,
      cgst_paise: cgstPaise,
      sgst_paise: sgstPaise,
      igst_paise: igstPaise,
      tax_paise: totalGstPaise,
      shipping_paise: shippingPaise,
      total_paise: netMerch + shippingPaise,
    };
  }

  function makeIdempotencyKey() {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return `vl-${crypto.randomUUID()}`;
      }
    } catch {}
    return `vl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  async function startRazorpayCheckout({ items, shipping_address, coupon_code, payment_method = "razorpay", delivery_method = "standard", preferred_method = null, idempotency_key = null, expected_total_paise = null }) {
    if (!client) {
      toast("Live backend is not configured. Add Supabase credentials in js/config.js.", "error");
      openModal("account");
      return null;
    }
    if (!state.user) {
      openModal("account");
      toast("Please sign in to complete your order.");
      return null;
    }
    await refreshSessionAndProfile();

    const canonicalItems = resolveCartItemsForCheckout(items);
    const idemKey = idempotency_key || makeIdempotencyKey();
    const orderPayload = await invokeFunction("create-razorpay-order", {
      items: canonicalItems,
      shipping_address,
      coupon_code: coupon_code || null,
      payment_method,
      delivery_method: String(delivery_method || "standard").toLowerCase(),
      idempotency_key: idemKey,
    });

    // Flipkart-grade Price-Lock Guard: never silently charge a different amount than displayed!
    const serverAmountPaise = Number(orderPayload.amount_paise || 0);
    if (
      expected_total_paise !== null &&
      Number.isFinite(expected_total_paise) &&
      expected_total_paise > 0 &&
      Math.abs(serverAmountPaise - expected_total_paise) >= 100
    ) {
      const uiRs = (expected_total_paise / 100).toFixed(2);
      const srvRs = (serverAmountPaise / 100).toFixed(2);
      const ps = orderPayload.pricing_snapshot || {};
      const srvSubRs = (Number(ps.subtotal_paise || 0) / 100).toFixed(2);
      const srvDiscRs = (Number(ps.coupon_discount_paise || 0) / 100).toFixed(2);
      const srvShipRs = (Number(ps.shipping_paise || 0) / 100).toFixed(2);
      const proceed = window.confirm(
        `Price updated from server:\n\nDisplayed Checkout Total: ₹${uiRs}\nAuthoritative Payable Total: ₹${srvRs}\n(Items sent: ${canonicalItems.length}, Subtotal: ₹${srvSubRs}, Coupon: -₹${srvDiscRs}, Shipping: ₹${srvShipRs})\n\nPress OK to pay the verified server amount (₹${srvRs}), or Cancel to review your cart.`
      );
      if (!proceed) {
        toast(`Checkout paused so you can review the updated total (₹${srvRs}).`);
        return null;
      }
    }

    // Cash on Delivery (if enabled in store_settings)
    if (payment_method === "cod") {
      toast(`Order ${orderPayload.order_number} confirmed (Cash on Delivery).`, "success");
      await loadCustomerOrders();
      openModal("orders");
      return orderPayload;
    }

    if (typeof window.Razorpay !== "function") {
      throw new Error("Razorpay Checkout script failed to load.");
    }

    return new Promise((resolve, reject) => {
      const normMethod = String(preferred_method || "").toLowerCase();
      const methodMap = {
        upi: { key: "upi", label: "Pay via UPI" },
        card: { key: "card", label: "Pay via Card" },
        netbanking: { key: "netbanking", label: "Pay via Netbanking" },
        "net banking": { key: "netbanking", label: "Pay via Netbanking" },
      };
      const picked = methodMap[normMethod] || null;

      const rzpOptions = {
        key: orderPayload.razorpay_key_id || CFG.RAZORPAY_KEY_ID,
        amount: orderPayload.amount_paise,
        currency: orderPayload.currency || "INR",
        name: CFG.STORE_NAME || "VÉLORA",
        description: `Order ${orderPayload.order_number}`,
        order_id: orderPayload.razorpay_order_id,
        prefill: {
          name: state.profile?.full_name || "",
          email: state.profile?.email || state.user?.email || "",
          contact: (shipping_address?.phone ? `+91${String(shipping_address.phone).replace(/\D/g, "").slice(-10)}` : "") || state.profile?.phone_e164 || "",
        },
        theme: { color: "#111110" },
        ...(picked ? {
          config: {
            display: {
              blocks: {
                selected: {
                  name: picked.label,
                  instruments: [{ method: picked.key }],
                },
              },
              sequence: ["block.selected"],
              preferences: { show_default_blocks: true },
            },
          },
        } : {}),
        handler: async function (response) {
          try {
            toast("Verifying payment securely with server...");
            const verified = await invokeFunction("verify-razorpay-payment", {
              order_id: orderPayload.order_id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            toast(`Payment verified! Order ${verified.order_number || orderPayload.order_number} confirmed.`, "success");
            await loadCustomerOrders();
            // Confirmation screen (Desktop Step 7 / Mobile order_confirmed) handles View in My Orders button
            resolve(verified);
          } catch (err) {
            toast(err.message || "Payment verification failed.", "error");
            reject(err);
          }
        },
        modal: {
          ondismiss: function () {
            toast("Payment cancelled. Your order remains pending until paid.");
            reject(new Error("Payment dismissed by customer"));
          },
        },
      };
      const rzp = new window.Razorpay(rzpOptions);
      rzp.on("payment.failed", function (resp) {
        const desc = resp?.error?.description || "Payment failed. Please try another method.";
        toast(desc, "error");
        reject(new Error(desc));
      });
      rzp.open();
    });
  }

  function printInvoice(order) {
    if (!order) return;
    const addr = order.shipping_address_snapshot || {};
    const itemsHtml = (order.order_items || [])
      .map(
        (it) => `
        <tr>
          <td>${esc(it.product_name)}<br><small>${esc(it.color_name || "")} ${it.size ? "/ " + esc(it.size) : ""} · SKU: ${esc(it.sku || "—")}</small></td>
          <td style="text-align:center;">${Number(it.quantity)}</td>
          <td style="text-align:right;">${fmtINR(it.unit_price)}</td>
          <td style="text-align:right;">${fmtINR(it.line_total)}</td>
        </tr>`
      )
      .join("");
    const w = window.open("", "_blank", "width=820,height=900");
    if (!w) {
      toast("Allow pop-ups to print your invoice.", "error");
      return;
    }
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Invoice ${esc(order.order_number)}</title>
      <style>
        body{font-family:Inter,Arial,sans-serif;color:#111110;padding:32px;max-width:760px;margin:0 auto;}
        h1{font-family:Georgia,serif;letter-spacing:.12em;margin:0;}
        .muted{color:#625D55;font-size:12px;}
        .grid{display:flex;justify-content:space-between;gap:24px;margin:20px 0;padding:16px 0;border-top:1px solid #DDD3C4;border-bottom:1px solid #DDD3C4;}
        table{width:100%;border-collapse:collapse;margin-top:16px;font-size:13px;}
        th,td{padding:10px 8px;border-bottom:1px solid #DDD3C4;text-align:left;}
        .totals{margin-left:auto;width:280px;margin-top:16px;font-size:13px;}
        .totals div{display:flex;justify-content:space-between;padding:4px 0;}
        .totals .grand{font-weight:700;font-size:15px;border-top:2px solid #111110;padding-top:8px;margin-top:6px;}
      </style></head><body>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        <div><h1>VÉLORA</h1><div class="muted">Direct Garment House · Erode, Tamil Nadu, India</div></div>
        <div style="text-align:right;"><strong>TAX INVOICE</strong><br><span class="muted">Order ID: ${esc(order.order_number)}<br>Date: ${fmtDate(order.created_at)}<br>Payment: ${esc(order.payment_status)}</span></div>
      </div>
      <div class="grid">
        <div><div class="muted">BILLED &amp; SHIPPED TO</div><strong>${esc(order.customer_name || addr.full_name || "Customer")}</strong><br>${esc(addr.address_line1 || "")} ${esc(addr.address_line2 || "")}<br>${esc(addr.city || "")}, ${esc(addr.state || "")} - ${esc(addr.pincode || "")}<br>${esc(order.customer_phone_e164 || "")}</div>
        <div style="text-align:right;"><div class="muted">ORDER STATUS</div><strong>${esc(String(order.order_status || "").replace(/_/g, " ").toUpperCase())}</strong><br><span class="muted">${esc(order.customer_email || "")}</span></div>
      </div>
      <table><thead><tr><th>Garment</th><th style="text-align:center;">Qty</th><th style="text-align:right;">Unit</th><th style="text-align:right;">Total</th></tr></thead><tbody>${itemsHtml}</tbody></table>
      <div class="totals">
        <div><span>Subtotal</span><span>${fmtINR(order.subtotal)}</span></div>
        ${Number(order.discount_total || 0) > 0 ? `<div><span>Discount</span><span>-${fmtINR(order.discount_total)}</span></div>` : ""}
        <div><span>Packing + Delivery Fee</span><span>${Number(order.delivery_fee || 0) > 0 ? fmtINR(order.delivery_fee) : "Free"}</span></div>
        ${Number(order.tax_total || 0) > 0 ? `<div><span>Included GST</span><span>${fmtINR(order.tax_total)}</span></div>` : ""}
        <div class="grand"><span>Total Paid</span><span>${fmtINR(order.total_amount)}</span></div>
      </div>
      <p class="muted" style="margin-top:32px;text-align:center;">Thank you for choosing VÉLORA. For support, quote Order ID ${esc(order.order_number)}.</p>
      <script>window.onload=function(){window.print();}</script>
      </body></html>`);
    w.document.close();
  }

  function renderTabs() {
    const tabsEl = document.getElementById("vbTabs");
    if (!tabsEl) return;
    if (!state.user) {
      tabsEl.innerHTML = `<button class="vb-tab is-active" data-tab="account">Sign In / Register</button>`;
      return;
    }
    const items = [
      ["account", "Profile"],
      ["orders", "Orders & Tracking"],
      ["addresses", "Addresses"],
      ["reviews", "Verified Reviews"],
    ];
    tabsEl.innerHTML = items
      .map(
        ([id, label]) =>
          `<button type="button" class="vb-tab ${state.activeTab === id ? "is-active" : ""}" data-tab="${id}">${esc(label)}</button>`
      )
      .join("");
    tabsEl.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = btn.dataset.tab;
        renderModal();
      });
    });
  }

  async function renderModal() {
    renderTabs();
    const body = document.getElementById("vbBody");
    if (!body) return;

    if (!IS_CONFIGURED) {
      body.innerHTML = `
        <div class="vb-note warn">
          <strong>Backend configuration required</strong><br>
          This storefront is wired to Supabase, Google OAuth, MSG91 DLT OTP, Razorpay, Resend, and Shiprocket.
          Add your public <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> in <code>js/config.js</code>
          (see <code>docs/DEPLOYMENT_GUIDE.md</code>) to enable live customer accounts, mobile OTP verification, and payments.
        </div>
        <p style="color:#625D55;">No fake logins, simulated OTPs, or dummy payments are enabled in this production build.</p>
      `;
      return;
    }

    if (!state.user) {
      body.innerHTML = `
        <div id="vbAuthMsg"></div>
        <div style="margin-bottom:14px;">
          <button type="button" class="vb-btn outline" style="width:100%;" id="vbGoogleBtn">Continue with Google</button>
        </div>
        <div class="vb-divider">or use email</div>
        <form id="vbLoginForm">
          <div class="vb-field">
            <label class="vb-label" for="vbEmail">Email Address</label>
            <input class="vb-input" id="vbEmail" type="email" required placeholder="you@example.com" />
          </div>
          <div class="vb-field">
            <label class="vb-label" for="vbPassword">Password</label>
            <input class="vb-input" id="vbPassword" type="password" required minlength="6" placeholder="Minimum 6 characters" />
          </div>
          <div class="vb-field" id="vbNameWrap" style="display:none;">
            <label class="vb-label" for="vbFullName">Full Name</label>
            <input class="vb-input" id="vbFullName" type="text" placeholder="Your full name" />
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            <button type="submit" class="vb-btn" id="vbAuthSubmit">Sign In</button>
            <button type="button" class="vb-btn outline" id="vbToggleSignup">Create Account</button>
            <button type="button" class="vb-link" id="vbForgotBtn" style="margin-left:auto;">Forgot Password?</button>
          </div>
        </form>
        <p style="font-size:12px;color:#625D55;margin-top:14px;">
          Sign in with Google or email to place orders, track shipments, and manage your delivery addresses.
        </p>
      `;
      let isSignup = false;
      const msgEl = () => document.getElementById("vbAuthMsg");
      document.getElementById("vbToggleSignup").addEventListener("click", (e) => {
        isSignup = !isSignup;
        document.getElementById("vbNameWrap").style.display = isSignup ? "block" : "none";
        document.getElementById("vbAuthSubmit").textContent = isSignup ? "Create Account" : "Sign In";
        e.target.textContent = isSignup ? "Already have an account?" : "Create Account";
      });
      document.getElementById("vbGoogleBtn").addEventListener("click", async () => {
        const { error } = await client.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo: window.location.href.split("#")[0] },
        });
        if (error) msgEl().innerHTML = `<div class="vb-note err">${esc(error.message)}</div>`;
      });
      document.getElementById("vbForgotBtn").addEventListener("click", async () => {
        const email = document.getElementById("vbEmail").value.trim();
        if (!email) {
          msgEl().innerHTML = `<div class="vb-note warn">Enter your email address first, then click Forgot Password.</div>`;
          return;
        }
        const { error } = await client.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.href.split("#")[0],
        });
        msgEl().innerHTML = error
          ? `<div class="vb-note err">${esc(error.message)}</div>`
          : `<div class="vb-note ok">Password reset email sent to ${esc(email)}.</div>`;
      });
      document.getElementById("vbLoginForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const email = document.getElementById("vbEmail").value.trim();
        const password = document.getElementById("vbPassword").value;
        const fullName = document.getElementById("vbFullName").value.trim();
        msgEl().innerHTML = "";
        if (isSignup) {
          const { error } = await client.auth.signUp({
            email,
            password,
            options: { data: { full_name: fullName } },
          });
          if (error) {
            msgEl().innerHTML = `<div class="vb-note err">${esc(error.message)}</div>`;
          } else {
            msgEl().innerHTML = `<div class="vb-note ok">Account created! Please check your email to confirm, or sign in to continue.</div>`;
          }
        } else {
          const { error } = await client.auth.signInWithPassword({ email, password });
          if (error) {
            msgEl().innerHTML = `<div class="vb-note err">${esc(error.message)}</div>`;
          } else {
            await refreshSessionAndProfile();
            toast("Signed in to VÉLORA.", "success");
            state.activeTab = "account";
            renderModal();
          }
        }
      });
      return;
    }

    if (state.activeTab === "verify-phone") {
      const rem = Math.max(0, Math.ceil((state.otpCooldownUntil - Date.now()) / 1000));
      body.innerHTML = `
        <div class="vb-note warn">
          <strong>Mandatory mobile verification</strong><br>
          Every VÉLORA customer account requires a verified <strong>+91 mobile number</strong> via OTP before placing orders.
        </div>
        <div id="vbOtpMsg"></div>
        <form id="vbSendOtpForm">
          <div class="vb-row">
            <div class="vb-field">
              <label class="vb-label">Country Code</label>
              <input class="vb-input" id="vbCountryCode" value="+91" readonly />
            </div>
            <div class="vb-field">
              <label class="vb-label" for="vbPhone">Mobile Number</label>
              <input class="vb-input" id="vbPhone" inputmode="numeric" maxlength="10" required placeholder="9876543210" value="${esc(state.pendingPhone || state.profile?.phone_number || "")}" />
            </div>
          </div>
          <button type="submit" class="vb-btn" id="vbSendOtpBtn" ${rem > 0 ? "disabled" : ""}>${rem > 0 ? `Resend OTP in ${rem}s` : "Send 6-Digit OTP"}</button>
        </form>
        <form id="vbVerifyOtpForm" style="margin-top:18px;border-top:1px solid #DDD3C4;padding-top:16px;">
          <div class="vb-field">
            <label class="vb-label" for="vbOtpCode">Enter 6-Digit OTP</label>
            <input class="vb-input" id="vbOtpCode" inputmode="numeric" maxlength="6" pattern="\d{6}" required placeholder="000000" />
          </div>
          <button type="submit" class="vb-btn">Verify Mobile Number</button>
        </form>
      `;
      document.getElementById("vbSendOtpForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const phone = document.getElementById("vbPhone").value.trim();
        const msg = document.getElementById("vbOtpMsg");
        try {
          await invokeFunction("send-otp", { country_code: "+91", phone_number: phone });
          state.pendingPhone = phone;
          state.otpCooldownUntil = Date.now() + 45000;
          msg.innerHTML = `<div class="vb-note ok">OTP dispatched via MSG91 DLT to +91 ${esc(phone)}.</div>`;
          clearInterval(state.otpTimerId);
          state.otpTimerId = setInterval(() => {
            const btn = document.getElementById("vbSendOtpBtn");
            if (!btn) return clearInterval(state.otpTimerId);
            const left = Math.max(0, Math.ceil((state.otpCooldownUntil - Date.now()) / 1000));
            btn.disabled = left > 0;
            btn.textContent = left > 0 ? `Resend OTP in ${left}s` : "Resend 6-Digit OTP";
            if (left <= 0) clearInterval(state.otpTimerId);
          }, 1000);
        } catch (err) {
          msg.innerHTML = `<div class="vb-note err">${esc(err.message)}</div>`;
        }
      });
      document.getElementById("vbVerifyOtpForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const phone = document.getElementById("vbPhone").value.trim() || state.pendingPhone;
        const otp = document.getElementById("vbOtpCode").value.trim();
        const msg = document.getElementById("vbOtpMsg");
        try {
          await invokeFunction("verify-otp", { country_code: "+91", phone_number: phone, otp });
          await refreshSessionAndProfile();
          toast("Mobile number verified!", "success");
          state.activeTab = "account";
          renderModal();
        } catch (err) {
          msg.innerHTML = `<div class="vb-note err">${esc(err.message)}</div>`;
        }
      });
      return;
    }

    if (state.activeTab === "orders") {
      body.innerHTML = `<p style="color:#625D55;">Loading your orders…</p>`;
      const rawOrders = await loadCustomerOrders();
      const orders = (rawOrders || []).filter((o) => {
        const ps = String(o.payment_status || "").toLowerCase();
        const os = String(o.order_status || "").toLowerCase();
        const pm = String(o.payment_method || "").toLowerCase();
        if (["captured", "paid", "refunded", "partially_refunded"].includes(ps)) return true;
        if (pm === "cod" && os !== "pending_payment") return true;
        return ["payment_verified", "order_confirmed", "payment_confirmed", "processing", "packed", "shipped", "out_for_delivery", "delivered", "return_requested"].includes(os);
      });
      if (!orders.length) {
        body.innerHTML = `<div class="vb-note">No confirmed orders yet. Once your payment is verified, your order receipt, invoice, and live tracking timeline appear here.</div>`;
        return;
      }
      const payMeta = (ps, pm) => {
        const s = String(ps || "").toLowerCase();
        const m = String(pm || "").toLowerCase();
        if (s === "captured" || s === "paid") return { cls: "ok", label: "Payment Verified" };
        if (s === "refunded") return { cls: "warn", label: "Refunded" };
        if (s === "partially_refunded") return { cls: "warn", label: "Partially Refunded" };
        if (s === "failed") return { cls: "err", label: "Payment Failed" };
        if (m === "cod" || s === "cod") return { cls: "", label: "COD · Pay on Delivery" };
        return { cls: "warn", label: "Payment Pending" };
      };
      const ordStatusLabel = (os) => {
        const map = {
          pending_payment: "Pending Payment",
          payment_verified: "Payment Verified",
          order_confirmed: "Order Confirmed",
          processing: "Processing",
          packed: "Packed",
          shipped: "Shipped",
          out_for_delivery: "Out for Delivery",
          delivered: "Delivered",
          cancelled: "Cancelled",
          refunded: "Refunded",
          return_requested: "Return Requested",
        };
        return map[String(os || "").toLowerCase()] || String(os || "Order Placed").replace(/_/g, " ");
      };
      const rupeeOf = (amt, paise) => {
        if (Number.isFinite(Number(amt)) && Number(amt) > 0) return Number(amt);
        if (Number.isFinite(Number(paise)) && Number(paise) > 0) return Number(paise) / 100;
        return 0;
      };
      const fmtAddr = (a) => {
        if (!a) return "";
        if (typeof a === "string") return a;
        return [a.full_name, a.line1, a.line2, a.city, a.state, a.pincode].filter(Boolean).join(", ");
      };

      body.innerHTML = orders
        .map((o) => {
          const hist = (o.order_status_history || []).sort(
            (a, b) => new Date(b.created_at) - new Date(a.created_at)
          );
          const ship = (o.shipments || [])[0];
          const canCancel = ["pending_payment", "payment_verified", "order_confirmed", "packed"].includes(o.order_status);
          const canReturn = o.order_status === "delivered";
          const pm = payMeta(o.payment_status, o.payment_method);
          const osLabel = ordStatusLabel(o.order_status);
          const items = o.order_items || [];
          const totalRs = rupeeOf(o.total_amount, o.total_paise);
          const subRs = rupeeOf(o.subtotal_amount, o.subtotal_paise);
          const discRs = rupeeOf(o.discount_amount, o.discount_paise);
          const shipRs = o.shipping_paise != null ? Number(o.shipping_paise) / 100 : (o.shipping_amount != null ? Number(o.shipping_amount) : 0);
          const taxRs = rupeeOf(o.tax_amount, o.tax_paise);
          const payMethodLabel = String(o.payment_method || "razorpay").toUpperCase() === "COD" ? "Cash on Delivery" : "Razorpay (Online)";
          const addrText = fmtAddr(o.shipping_address);
          const isActiveOrder = !["delivered", "cancelled", "refunded", "failed"].includes(String(o.order_status || "").toLowerCase());
          const estFrom = new Date(o.created_at || Date.now()); estFrom.setDate(estFrom.getDate() + 5);
          const estTo = new Date(o.created_at || Date.now()); estTo.setDate(estTo.getDate() + 7);
          const estShort = `${estFrom.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} – ${estTo.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`;

          return `
            <div class="vb-card">
              <div class="vb-card-head">
                <div>
                  <strong style="font-size:14px;">${esc(o.order_number)}</strong>
                  <span style="color:#625D55;font-size:12px;"> · ${fmtDate(o.created_at)}</span>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <span class="vb-badge ${pm.cls}">${esc(pm.label)}</span>
                  <span class="vb-badge">${esc(osLabel)}</span>
                </div>
              </div>
              ${renderShipmentProgress(o.order_status)}

              <div class="vb-order-items">
                ${items.length ? items.map((i) => {
                  const qty = Math.max(1, Number(i.quantity || 1));
                  const unitRs = rupeeOf(i.unit_price, i.unit_price_paise);
                  const lineRs = rupeeOf(i.line_total, i.line_total_paise) || (unitRs * qty);
                  const variant = [i.selected_color || i.color_name, i.selected_size || i.size].filter(Boolean).join(" / ");
                  return `<div class="vb-order-item">
                    <div>
                      <strong style="color:#111110;">${esc(i.product_name || "Garment")}</strong>
                      <div style="color:#625D55;font-size:11.5px;">
                        ${variant ? esc(variant) + " · " : ""}Qty: ${qty}${unitRs > 0 ? ` × ${fmtINR(unitRs)}` : ""}${i.product_sku ? ` · SKU: ${esc(i.product_sku)}` : ""}
                      </div>
                    </div>
                    <strong style="white-space:nowrap;color:#111110;">${lineRs > 0 ? fmtINR(lineRs) : "—"}</strong>
                  </div>`;
                }).join("") : `<div style="font-size:12px;color:#625D55;">Item details unavailable.</div>`}
              </div>

              <div class="vb-order-meta">
                <div><strong>Payment Method</strong>${esc(payMethodLabel)}</div>
                <div><strong>Payment Status</strong>${esc(pm.label)}${o.paid_at ? ` · ${fmtDate(o.paid_at)}` : ""}</div>
                ${o.razorpay_payment_id ? `<div><strong>Payment ID</strong><span style="word-break:break-all;font-family:monospace;font-size:11px;">${esc(o.razorpay_payment_id)}</span></div>` : ""}
                ${isActiveOrder ? `<div><strong>Estimated Delivery</strong>Within the next week (${esc(estShort)})</div>` : ""}
                ${addrText ? `<div style="grid-column:1/-1;"><strong>Delivery Address</strong>${esc(addrText)}</div>` : ""}
              </div>

              <div class="vb-order-totals">
                ${subRs > 0 ? `<div class="row"><span>Subtotal</span><span>${fmtINR(subRs)}</span></div>` : ""}
                ${discRs > 0 ? `<div class="row"><span>Discount${o.coupon_code ? ` (${esc(o.coupon_code)})` : ""}</span><span>-${fmtINR(discRs)}</span></div>` : ""}
                <div class="row"><span>Shipping</span><span>${shipRs > 0 ? fmtINR(shipRs) : "Free"}</span></div>
                ${taxRs > 0 ? `<div class="row"><span>GST (included)</span><span>${fmtINR(taxRs)}</span></div>` : ""}
                <div class="row grand"><span>Total ${o.payment_status === "captured" || o.payment_status === "paid" ? "Paid" : "Amount"}</span><span>${fmtINR(totalRs)}</span></div>
              </div>

              ${ship ? `<div class="vb-note" style="margin-bottom:8px;padding:8px 10px;">
                <strong>Courier:</strong> ${esc(ship.courier_name || "Assigned")} · <strong>AWB:</strong> ${esc(ship.awb_number || "Pending")}
                <span class="vb-badge" style="margin-left:6px;">${ship.tracking_source === "shiprocket" ? "Courier Confirmed" : "Manual Admin Update"}</span>
              </div>` : ""}
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="vb-btn outline sm" data-inv="${esc(o.id)}">Download Invoice</button>
                ${canCancel ? `<button type="button" class="vb-btn outline sm" data-cancel="${esc(o.id)}">Request Cancellation</button>` : ""}
                ${canReturn ? `<button type="button" class="vb-btn outline sm" data-return="${esc(o.id)}">Request Return</button>` : ""}
              </div>
              ${hist.length ? `<ul class="vb-timeline">${hist.slice(0, 6).map((h) => `<li><strong>${esc(ordStatusLabel(h.status))}</strong> — ${fmtDate(h.created_at)}${h.notes ? `<br><span style="color:#625D55;">${esc(h.notes)}</span>` : ""}</li>`).join("")}</ul>` : ""}
            </div>
          `;
        })
        .join("");

      body.querySelectorAll("[data-inv]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const order = state.orders.find((x) => x.id === btn.dataset.inv);
          printInvoice(order);
        });
      });
      body.querySelectorAll("[data-cancel]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const reason = window.prompt("Optional reason for cancellation:");
          if (reason === null) return;
          const { error } = await client.from("order_status_history").insert({
            order_id: btn.dataset.cancel,
            status: "cancellation_requested",
            notes: reason || "Requested by customer",
          });
          if (error) return toast(error.message, "error");
          toast("Cancellation request submitted.", "success");
          renderModal();
        });
      });
      body.querySelectorAll("[data-return]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const reason = window.prompt("Reason for return or size exchange:");
          if (!reason) return;
          const { error } = await client.from("order_status_history").insert({
            order_id: btn.dataset.return,
            status: "return_requested",
            notes: reason,
          });
          if (error) return toast(error.message, "error");
          toast("Return request submitted. Our Erode team will review it.", "success");
          renderModal();
        });
      });
      return;
    }

    if (state.activeTab === "addresses") {
      await loadCustomerAddresses();
      body.innerHTML = `
        <div id="vbAddrMsg"></div>
        ${state.addresses.length
          ? state.addresses
              .map(
                (a) => `
              <div class="vb-card">
                <div class="vb-card-head">
                  <strong>${esc(a.label || "Address")} — ${esc(a.full_name)}</strong>
                  <div>
                    ${a.is_default ? `<span class="vb-badge ok">Default</span>` : ""}
                    <button type="button" class="vb-btn outline sm" data-del-addr="${esc(a.id)}">Remove</button>
                  </div>
                </div>
                <div style="font-size:13px;color:#3E3A34;">
                  ${esc(a.address_line1)}${a.address_line2 ? ", " + esc(a.address_line2) : ""}<br>
                  ${esc(a.city)}, ${esc(a.state)} - ${esc(a.pincode)}<br>
                  Phone: ${esc(a.phone_e164 || state.profile?.phone_e164 || "")}
                </div>
              </div>`
              )
              .join("")
          : `<div class="vb-note">No saved delivery addresses yet.</div>`}
        <form id="vbAddAddrForm" class="vb-card" style="background:#FAF8F4;">
          <strong style="display:block;margin-bottom:10px;">Add New Delivery Address</strong>
          <div class="vb-row">
            <div class="vb-field"><label class="vb-label">Full Name</label><input class="vb-input" id="addrName" required value="${esc(state.profile?.full_name || "")}" /></div>
            <div class="vb-field"><label class="vb-label">Label</label><input class="vb-input" id="addrLabel" placeholder="Home / Office" value="Home" /></div>
          </div>
          <div class="vb-field"><label class="vb-label">Address Line 1</label><input class="vb-input" id="addrLine1" required /></div>
          <div class="vb-field"><label class="vb-label">Landmark / Line 2</label><input class="vb-input" id="addrLine2" /></div>
          <div class="vb-row">
            <div class="vb-field"><label class="vb-label">City</label><input class="vb-input" id="addrCity" required /></div>
            <div class="vb-field"><label class="vb-label">State</label><input class="vb-input" id="addrState" required value="Tamil Nadu" /></div>
          </div>
          <div class="vb-row">
            <div class="vb-field"><label class="vb-label">PIN Code</label><input class="vb-input" id="addrPin" required pattern="\\d{6}" maxlength="6" /></div>
            <div class="vb-field" style="display:flex;align-items:center;gap:8px;padding-top:20px;">
              <input type="checkbox" id="addrDefault" ${!state.addresses.length ? "checked" : ""} />
              <label for="addrDefault" style="font-size:13px;">Set as default address</label>
            </div>
          </div>
          <button type="submit" class="vb-btn">Save Address</button>
        </form>
      `;
      body.querySelectorAll("[data-del-addr]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          await client.from("addresses").delete().eq("id", btn.dataset.delAddr);
          toast("Address removed.");
          renderModal();
        });
      });
      document.getElementById("vbAddAddrForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const isDef = document.getElementById("addrDefault").checked;
        if (isDef) {
          await client.from("addresses").update({ is_default: false }).eq("user_id", state.user.id);
        }
        const { error } = await client.from("addresses").insert({
          user_id: state.user.id,
          label: document.getElementById("addrLabel").value.trim() || "Home",
          full_name: document.getElementById("addrName").value.trim(),
          address_line1: document.getElementById("addrLine1").value.trim(),
          address_line2: document.getElementById("addrLine2").value.trim() || null,
          city: document.getElementById("addrCity").value.trim(),
          state: document.getElementById("addrState").value.trim(),
          pincode: document.getElementById("addrPin").value.trim(),
          phone_e164: state.profile?.phone_e164 || null,
          is_default: isDef,
        });
        if (error) return toast(error.message, "error");
        toast("Address saved.", "success");
        renderModal();
      });
      return;
    }

    if (state.activeTab === "reviews") {
      await loadCustomerOrders();
      const deliveredItems = [];
      const seen = new Set();
      state.orders
        .filter((o) => o.order_status === "delivered")
        .forEach((o) => {
          (o.order_items || []).forEach((it) => {
            if (it.product_id && !seen.has(it.product_id)) {
              seen.add(it.product_id);
              deliveredItems.push({ product_id: it.product_id, product_name: it.product_name, order_id: o.id, order_number: o.order_number });
            }
          });
        });

      body.innerHTML = deliveredItems.length
        ? deliveredItems
            .map(
              (item) => `
            <form class="vb-card" data-rev-form="${esc(item.product_id)}" data-ord-id="${esc(item.order_id)}">
              <strong>${esc(item.product_name)}</strong>
              <span class="vb-badge ok" style="margin-left:6px;">Verified Purchase · ${esc(item.order_number)}</span>
              <div class="vb-row" style="margin-top:10px;">
                <div class="vb-field">
                  <label class="vb-label">Rating</label>
                  <select class="vb-select" name="rating" required>
                    <option value="5">5 — Excellent</option>
                    <option value="4">4 — Good</option>
                    <option value="3">3 — Average</option>
                    <option value="2">2 — Below Expectations</option>
                    <option value="1">1 — Poor</option>
                  </select>
                </div>
                <div class="vb-field">
                  <label class="vb-label">Title</label>
                  <input class="vb-input" name="title" placeholder="Short summary" maxlength="100" />
                </div>
              </div>
              <div class="vb-field">
                <label class="vb-label">Your Review</label>
                <textarea class="vb-textarea" name="comment" rows="3" required placeholder="Share fit, fabric feel, and finish…"></textarea>
              </div>
              <button type="submit" class="vb-btn sm">Submit Verified Review</button>
            </form>`
            )
            .join("")
        : `<div class="vb-note">Only customers with a <strong>delivered</strong> order can submit verified-purchase reviews. Once your order is delivered, it appears here automatically.</div>`;

      body.querySelectorAll("[data-rev-form]").forEach((form) => {
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          const { error } = await client.from("product_reviews").insert({
            product_id: form.dataset.revForm,
            order_id: form.dataset.ordId,
            user_id: state.user.id,
            rating: Number(form.rating.value),
            title: form.title.value.trim() || null,
            comment: form.comment.value.trim(),
            is_verified_purchase: true,
          });
          if (error) return toast(error.message, "error");
          toast("Thank you! Your verified review has been submitted.", "success");
          form.reset();
        });
      });
      return;
    }

    // Default: Profile tab
    const p = state.profile || {};
    const displayName = p.full_name || state.user?.user_metadata?.full_name || state.user?.email?.split("@")[0] || "Customer";
    const displayPhone = p.phone_e164 || p.phone || state.user?.phone || state.user?.user_metadata?.phone || "";
    const initials = displayName.trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "V";
    body.innerHTML = `
      <div class="vb-card" style="padding:18px;background:#FAF8F4;">
        <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px;">
          <div style="width:48px;height:48px;border-radius:50%;background:#111110;color:#FAF8F4;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:17px;flex-shrink:0;">${esc(initials)}</div>
          <div style="min-width:0;flex:1;">
            <div style="font-size:18px;font-weight:600;color:#111110;line-height:1.2;">${esc(displayName)}</div>
            <div style="font-size:12px;color:#625D55;margin-top:2px;">Customer ID: ${esc(p.customer_code || state.user.id.slice(0, 8).toUpperCase())}</div>
          </div>
          <span class="vb-badge ${p.phone_verified ? "ok" : "warn"}">
            ${p.phone_verified ? "Verified" : "Unverified"}
          </span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;border-top:1px solid #E5E0D5;padding-top:12px;font-size:13px;">
          <div>
            <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.08em;color:#868076;margin-bottom:2px;">Phone Number</div>
            <div style="font-weight:600;color:#111110;">${displayPhone ? esc(displayPhone) : `<span style="color:#868076;font-weight:400;">Add below</span>`}</div>
          </div>
          <div>
            <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.08em;color:#868076;margin-bottom:2px;">Email Address</div>
            <div style="font-weight:500;color:#3E3A34;word-break:break-all;">${esc(p.email || state.user.email || "")}</div>
          </div>
        </div>
        
      </div>
      <form id="vbProfileForm" class="vb-card">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div class="vb-field" style="margin-bottom:10px;">
            <label class="vb-label" for="profName">Full Name *</label>
            <input class="vb-input" id="profName" value="${esc(displayName)}" required />
          </div>
          <div class="vb-field" style="margin-bottom:10px;">
            <label class="vb-label" for="profPhone">Phone Number</label>
            <input class="vb-input" id="profPhone" type="tel" value="${esc(displayPhone)}" placeholder="+91 98765 43210" />
          </div>
          <div class="vb-field" style="margin-bottom:10px;">
            <label class="vb-label" for="profDob">Date of Birth * (18+ required)</label>
            <input class="vb-input" id="profDob" type="date" max="${new Date().toISOString().slice(0,10)}" value="${esc(p.date_of_birth || "")}" required />
          </div>
          <div class="vb-field" style="margin-bottom:10px;">
            <label class="vb-label" for="profAge">Age (Auto-calculated)</label>
            <input class="vb-input" id="profAge" type="text" readonly value="${p.date_of_birth ? esc(String(calcAgeFromDob(p.date_of_birth) ?? "")) + " yrs" : "—"}" style="background:#F2EEE6;" />
          </div>
        </div>
        <div class="vb-field" style="margin-bottom:12px;">
          <label class="vb-label" for="profGender">Gender</label>
          <select class="vb-input" id="profGender">
            <option value="">Select…</option>
            <option value="male" ${p.gender === "male" ? "selected" : ""}>Male</option>
            <option value="female" ${p.gender === "female" ? "selected" : ""}>Female</option>
            <option value="non_binary" ${p.gender === "non_binary" ? "selected" : ""}>Non-binary</option>
            <option value="prefer_not_to_say" ${p.gender === "prefer_not_to_say" ? "selected" : ""}>Prefer not to say</option>
          </select>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:4px;">
          <button type="submit" class="vb-btn">Save Profile</button>
          <button type="button" class="vb-btn outline" id="vbLogoutBtn">Sign Out</button>
          <button type="button" class="vb-btn outline" id="vbDelAcctBtn" style="color:#B42318;border-color:rgba(180,35,24,0.35);">Request Account Deletion</button>
        </div>
      </form>
      <div style="font-size:12px;color:#625D55;margin-top:8px;display:flex;gap:12px;flex-wrap:wrap;">
        <a href="./policies.html#privacy" style="color:#111110;">Privacy Policy</a>
        <a href="./policies.html#terms" style="color:#111110;">Terms &amp; Conditions</a>
        <a href="./policies.html#refunds" style="color:#111110;">Refund &amp; Return Policy</a>
        <a href="./admin/index.html" style="color:#111110;font-weight:600;">Admin Console</a>
      </div>
    `;
    const goVerify = document.getElementById("vbGoVerify");
    if (goVerify) {
      goVerify.addEventListener("click", () => {
        state.activeTab = "verify-phone";
        renderModal();
      });
    }
    document.getElementById("vbProfileForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const rawPhone = (document.getElementById("profPhone")?.value || "").replace(/[^\d+]/g, "");
      const normPhone = rawPhone ? (rawPhone.startsWith("+") ? rawPhone : (rawPhone.length === 10 ? "+91" + rawPhone : "+" + rawPhone)) : null;
      const dobVal = (document.getElementById("profDob")?.value || "").trim();
      if (!dobVal) return toast("Date of birth is required.", "error");
      const age = calcAgeFromDob(dobVal);
      if (dobVal > new Date().toISOString().slice(0, 10)) return toast("Date of birth cannot be in the future.", "error");
      if (age === null || age < 18) return toast("You must be at least 18 years old to use a VÉLORA account.", "error");
      const genderVal = document.getElementById("profGender")?.value || null;
      const updatePayload = {
        full_name: document.getElementById("profName").value.trim(),
        date_of_birth: dobVal,
        gender: genderVal || null,
      };
      if (normPhone) updatePayload.phone_e164 = normPhone;
      const { error } = await client
        .from("profiles")
        .update(updatePayload)
        .eq("id", state.user.id);
      if (error) return toast(error.message, "error");
      await refreshSessionAndProfile();
      toast("Profile updated.", "success");
      renderModal();
    });
    const dobInp = document.getElementById("profDob");
    if (dobInp) dobInp.addEventListener("input", () => {
      const a = calcAgeFromDob(dobInp.value);
      const ae = document.getElementById("profAge");
      if (ae) ae.value = a !== null ? `${a} yrs` : "—";
    });
    const delBtn = document.getElementById("vbDelAcctBtn");
    if (delBtn) delBtn.addEventListener("click", async () => {
      if (!confirm("Request permanent deletion of your VÉLORA account? Completed GST invoices remain archived as required by Indian tax law.")) return;
      const { error } = await client.from("profiles").update({ deletion_requested_at: new Date().toISOString() }).eq("id", state.user.id);
      if (error) return toast("Could not submit deletion request: " + error.message, "error");
      toast("Account deletion request recorded. Our team will process it within 7 business days.", "success");
    });
    document.getElementById("vbLogoutBtn").addEventListener("click", async () => {
      await client.auth.signOut();
      sessionStorage.removeItem("velora_otp_prompted");
      await refreshSessionAndProfile();
      toast("Signed out securely.");
      renderModal();
    });
  }

  function syncLauncherVisibility() {
    const btn = document.getElementById("vbAccountLauncher");
    if (!btn) return;
    if (state.user) {
      btn.style.display = "none";
    } else {
      btn.style.display = "";
      btn.textContent = "Sign In";
    }
    try { window.VeloraMobileApp?.render?.(); } catch (e) {}
  }

  function mountLauncher() {
    if (document.getElementById("vbAccountLauncher")) { syncLauncherVisibility(); return; }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "vbAccountLauncher";
    btn.className = "vb-pill-launch";
    btn.textContent = "Sign In";
    btn.addEventListener("click", () => openModal("account"));
    document.body.appendChild(btn);
    syncLauncherVisibility();
  }

  async function init() {
    injectStyles();
    applySwrCacheIfAvailable();
    try { window.dispatchEvent(new CustomEvent("velora:boot-progress", { detail: { stage: "connect", pct: 24, msg: "Syncing live catalogue, theme & offers…" } })); } catch {}
    if (client) {
      await Promise.all([
        refreshSessionAndProfile().catch(() => {}),
        hydrateStorefrontFromSupabase().catch(() => {}),
        loadCategories().catch(() => {}),
      ]);
      client.auth.onAuthStateChange(async (_event, session) => {
        state.session = session;
        state.user = session?.user || null;
        if (state.user) {
          await refreshSessionAndProfile();
        } else {
          state.profile = null;
        }
        syncLauncherVisibility();
        if (window.VeloraStorefrontSync?.onAuthChange) {
          window.VeloraStorefrontSync.onAuthChange(state.user, state.profile);
        }
      });
    }
    mountLauncher();
    setupRealtimeSync();
    if (window.VeloraStorefrontSync?.onAuthChange) {
      window.VeloraStorefrontSync.onAuthChange(state.user, state.profile);
    }
    window.__VELORA_LIVE_READY__ = true;
    try { window.dispatchEvent(new CustomEvent("velora:boot-ready", { detail: { source: "live_complete" } })); } catch {}
  }

  async function loadCategories() {
    if (!client) return [];
    try {
      const { data, error } = await client
        .from("categories")
        .select("*")
        .eq("is_active", true)
        .order("display_order", { ascending: true });
      if (!error && Array.isArray(data)) {
        state.categories = data;
        try { window.VeloraMobileApp?.onCatalogUpdated?.(); } catch {}
      try { window.dispatchEvent(new CustomEvent("velora:catalog-ready", { detail: { categories: state.categories } })); } catch {}
      }
    } catch (err) {
      console.warn("[VÉLORA] Categories sync skipped:", err.message);
    }
    return state.categories;
  }

  /**
   * Indexed live product search against Supabase (no full-table re-download).
   * Excludes archived/inactive products. Falls back cleanly on network error.
   */
  async function searchProducts(rawQuery) {
    const q = String(rawQuery || "").trim().replace(/\s+/g, " ");
    if (!q) return { mode: "local", items: [] };
    if (!client) return { mode: "local", items: [] };

    // Keep PostgREST filter syntax safe while preserving ordinary garment terms.
    const terms = q
      .toLowerCase()
      .replace(/[(),.%_*]/g, " ")
      .replace(/[^\p{L}\p{N}\s-]/gu, " ")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 4);
    if (!terms.length) return { mode: "local", items: [] };

    const columns = [
      "name", "slug", "sku", "description", "subcategory",
      "brand", "gender", "fabric", "material", "fit_type"
    ];
    const selectFields = [
      "id", "name", "slug", "sku", "description", "subcategory",
      "brand", "gender", "fabric", "material", "fit_type",
      "category_id", "regular_price_paise", "sale_price_paise",
      "discount_pct", "status"
    ].join(",");

    try {
      const requests = terms.map(async (term) => {
        const pattern = `%${term}%`;
        const orFilter = columns.map((column) => `${column}.ilike.${pattern}`).join(",");
        const { data, error } = await client
          .from("products")
          .select(selectFields)
          .eq("status", "published")
          .or(orFilter)
          .limit(40);
        if (error) throw error;
        return data || [];
      });

      const batches = await Promise.all(requests);
      const byId = new Map();
      batches.flat().forEach((product) => {
        if (product?.id) byId.set(String(product.id), product);
      });

      // Match category names/slugs too, then retrieve products in those categories.
      const matchedCategoryIds = (state.categories || [])
        .filter((category) => {
          const haystack = `${category.name || ""} ${category.slug || ""}`.toLowerCase();
          return terms.some((term) => haystack.includes(term));
        })
        .map((category) => category.id)
        .filter(Boolean);

      if (matchedCategoryIds.length) {
        const { data, error } = await client
          .from("products")
          .select(selectFields)
          .eq("status", "published")
          .in("category_id", matchedCategoryIds)
          .limit(40);
        if (error) throw error;
        (data || []).forEach((product) => {
          if (product?.id) byId.set(String(product.id), product);
        });
      }

      return { mode: "remote", items: Array.from(byId.values()).slice(0, 40) };
    } catch (err) {
      console.error("[VÉLORA] Live product search failed:", err);
      return { mode: "error", items: [], error: err?.message || "Search is temporarily unavailable." };
    }
  }

  async function updateProfile(patch) {
    if (!client || !state.user) return { error: { message: "Please sign in first." } };
    const cleanName = String(patch?.full_name || "").trim();
    if (!cleanName) return { error: { message: "Full name is required." } };
    const dob = String(patch?.date_of_birth || "").trim();
    if (dob) {
      const age = calcAgeFromDob(dob);
      if (age === null || age < 18) return { error: { message: "You must be at least 18 years old." } };
    }
    const payload = {
      full_name: cleanName,
      date_of_birth: dob || null,
      gender: patch?.gender || null,
      ...(dob ? { age_verified_at: new Date().toISOString() } : {}),
    };
    const { data, error } = await client
      .from("profiles")
      .update(payload)
      .eq("id", state.user.id)
      .select("*")
      .single();
    if (error) return { error };
    state.profile = data;
    if (window.VeloraStorefrontSync?.onAuthChange) window.VeloraStorefrontSync.onAuthChange(state.user, state.profile);
    return { data, error: null };
  }

  async function saveCustomerAddress(addr, editId = null) {
    if (!client || !state.user) return { error: { message: "Please sign in first." } };
    const pin = String(addr?.pincode || "").replace(/\D/g, "");
    if (!/^[1-9][0-9]{5}$/.test(pin)) return { error: { message: "Enter a valid 6-digit Indian PIN code." } };
    if (!String(addr?.full_name || "").trim() || !String(addr?.address_line1 || "").trim() || !String(addr?.city || "").trim() || !String(addr?.state || "").trim()) {
      return { error: { message: "Fill all required address fields." } };
    }
    if (addr.is_default) {
      await client.from("addresses").update({ is_default: false }).eq("user_id", state.user.id);
    }
    const payload = {
      user_id: state.user.id,
      label: String(addr.label || "Home").trim() || "Home",
      full_name: String(addr.full_name).trim(),
      phone_e164: String(addr.phone_e164 || state.profile?.phone_e164 || "").trim() || null,
      address_line1: String(addr.address_line1).trim(),
      address_line2: String(addr.address_line2 || "").trim() || null,
      city: String(addr.city).trim(),
      state: String(addr.state).trim(),
      pincode: pin,
      is_default: Boolean(addr.is_default),
    };
    const res = editId
      ? await client.from("addresses").update(payload).eq("id", editId).eq("user_id", state.user.id).select("*").single()
      : await client.from("addresses").insert(payload).select("*").single();
    if (!res.error) await loadCustomerAddresses();
    return res;
  }

  async function deleteCustomerAddress(addrId) {
    if (!client || !state.user || !addrId) return { error: { message: "Invalid address." } };
    const res = await client.from("addresses").delete().eq("id", addrId).eq("user_id", state.user.id);
    if (!res.error) await loadCustomerAddresses();
    return res;
  }

  async function setDefaultAddress(addrId) {
    if (!client || !state.user || !addrId) return { error: { message: "Invalid address." } };
    await client.from("addresses").update({ is_default: false }).eq("user_id", state.user.id);
    const res = await client.from("addresses").update({ is_default: true }).eq("id", addrId).eq("user_id", state.user.id);
    if (!res.error) await loadCustomerAddresses();
    return res;
  }

  let realtimeTimer = null;
  function setupRealtimeSync() {
    if (!client || state.realtimeChannel || typeof client.channel !== "function") return;
    try {
      const scheduleRefresh = () => {
        clearTimeout(realtimeTimer);
        realtimeTimer = setTimeout(() => {
          loadCategories().catch(() => {});
          hydrateStorefrontFromSupabase().catch(() => {});
        }, 400);
      };
      const ch = client
        .channel("velora-storefront-live-sync")
        .on("postgres_changes", { event: "*", schema: "public", table: "products" }, scheduleRefresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "product_variants" }, scheduleRefresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "product_images" }, scheduleRefresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "categories" }, scheduleRefresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "coupons" }, scheduleRefresh)
        .on("postgres_changes", { event: "*", schema: "public", table: "store_settings" }, scheduleRefresh)
        .subscribe();
      state.realtimeChannel = ch;
    } catch (err) {
      console.warn("[VÉLORA] Realtime channel unavailable; using visibility refetch:", err.message);
    }
  }

  // Auto-sync storefront when returning to the tab after editing in /admin/
  let lastAutoSync = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && client && Date.now() - lastAutoSync > 10000) {
      lastAutoSync = Date.now();
      loadCategories();
      hydrateStorefrontFromSupabase();
      if (state.user) loadWishlist();
    }
  });

  // Expose public API for storefront scripts and checkout hooks
  window.VeloraBackend = {
    isConfigured: () => IS_CONFIGURED,
    getState: () => state,
    getClient: () => client,
    openAccount: (tab) => openModal(tab || "account"),
    openOrders: () => openModal("orders"),
    openPhoneVerification: () => openModal("verify-phone"),
    resolveCartItemsForCheckout,
    computeOrderBreakdown,
    syncCartToSupabase,
    toggleWishlist,
    startRazorpayCheckout,
    loadCustomerOrders,
    hydrateStorefrontFromSupabase,
    loadCategories,
    getCategories: () => state.categories || [],
    getHighlightedSections: () => state.highlightedSections || [],
    getRelevantGroups: () => state.relevantGroups || [],
    getSiteAppearance: () => state.siteAppearance || { announcements: { desktop: null, mobile: null }, themes: [], active_theme_desktop: null, active_theme_mobile: null },
    getShippingRules: () => ({ ...(state.shippingRules || { standard_fee_paise: 9900, express_fee_paise: 24900, free_threshold_paise: 199900 }) }),
    isCodEnabled: () => Boolean(state.codEnabled),
    getBanners: () => state.banners || [],
    getWebsiteBanners: () => state.websiteBanners || [],
    getDesktopHeroBanner: () => (state.websiteBanners || []).find((b) => b.placement === "desktop_hero") || (state.banners || []).find((b) => b.placement === "hero_desktop") || null,
    getMobileHeroBanner: () => (state.websiteBanners || []).find((b) => b.placement === "mobile_hero") || (state.banners || []).find((b) => b.placement === "hero_mobile") || null,
    getCategoryBanners: () => state.categoryBanners || [],
    getCategoryBanner: (cat) => {
      if (!cat) return null;
      const cid = typeof cat === "object" ? cat.id : null;
      return (state.categoryBanners || []).find((b) => b.category_id && (String(b.category_id) === String(cid || cat))) || null;
    },
    searchProducts,
    loadWishlist,
    updateProfile,
    loadCustomerAddresses,
    saveCustomerAddress,
    deleteCustomerAddress,
    setDefaultAddress,
    isPaidConfirmedOrder,
    renderShipmentProgress,
    openOrderDetailModal,
    shipmentStageIndex,
    signOut: async () => {
      if (!client) return;
      await client.auth.signOut();
      state.user = null; state.profile = null; state.session = null;
      syncLauncherVisibility();
      if (window.VeloraStorefrontSync?.onAuthChange) window.VeloraStorefrontSync.onAuthChange(null, null);
    },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();