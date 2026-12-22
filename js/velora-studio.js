/**
 * VÉLORA — Editable Canvas Studio (Zero-Breakage Live Visual Editor)
 * Inspired by the Editable Canvas Studio architecture:
 *  - Click any word/heading/button/badge on the live VÉLORA storefront to edit it
 *  - Double-click any leaf text to type inline directly on the page
 *  - Alt+Click triggers links/buttons normally while in Edit Mode
 *  - Device Switcher: Auto / PC View / Mobile Frame (420px) / Mobile Full
 *  - 4-Tab Dockable Inspector Drawer:
 *      1. Word (Selected Element text, color, font scale, visibility, section order, reset)
 *      2. Page (Searchable inventory of every text slot on the current view)
 *      3. Catalog (Structured editor for products, prices, GSM, descriptions & announcement bar)
 *      4. Diff (Change log, 1-click Undo, Publish Live to Supabase, Copy Blueprint, Export HTML)
 *  - SECURITY: Regular visitors see zero Studio UI; only published edits load from Supabase.
 *    The Studio Bar unlocks ONLY for signed-in Admin 01 (admin_catalogue) or Super Admin (super_admin).
 */
(function () {
  "use strict";

  const STORAGE_KEY = "velora_editable_studio_state_v1";
  const STUDIO_SETTINGS_KEY = "velora_studio_state";

  const emptyState = () => ({
    textEdits: {},             // key -> { key, page, device, section, tag, origText, newText, color, fontScale, hidden, note }
    sectionCustomizations: {}, // key -> { key, page, device, sectionId, orderOffset, hidden, layoutNote }
    catalogOverrides: {},      // productId -> { name, price, gsm, composition, fit, badge, description, care, imageUrl }
    globalInstructions: "",
  });

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyState();
      const p = JSON.parse(raw);
      return {
        textEdits: p.textEdits || {},
        sectionCustomizations: p.sectionCustomizations || {},
        catalogOverrides: p.catalogOverrides || {},
        globalInstructions: p.globalInstructions || "",
      };
    } catch {
      return emptyState();
    }
  }

  function saveLocalState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(studio.state));
    } catch {}
  }

  const studio = {
    isAdmin: false,
    adminRole: null,
    isOpen: false,          // Top bar expanded vs minimized pill
    mode: "preview",        // "edit" | "preview"
    drawerOpen: false,
    tab: "inspector",       // "inspector" | "pagewords" | "catalog" | "export"
    deviceMode: "auto",     // "auto" | "pc" | "mobile-frame"
    wordFilter: "",
    selectedProductEditId: "",
    state: window.__VELORA_PRELOADED_STUDIO_STATE__ || loadLocalState(),
    selectedNode: null,
    activeDomEl: null,
    inventory: [],
    sbClient: null,
    observer: null,
    reconcileTimer: null,
  };

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getSbClient() {
    if (studio.sbClient) return studio.sbClient;
    const cfg = window.VELORA_CONFIG || {};
    if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase?.createClient) {
      studio.sbClient = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    }
    return studio.sbClient;
  }

  function currentPageName() {
    const active = document.querySelector(".page-view.is-active, section.is-active[id$='View']");
    if (active && active.id) return active.id.replace(/View$/, "");
    const h = (location.hash || "").replace(/^#\/?/, "");
    return h || "home";
  }

  function currentDeviceTag() {
    if (studio.deviceMode === "mobile-frame") return "Mobile";
    if (studio.deviceMode === "pc") return "PC";
    return window.innerWidth < 768 ? "Mobile" : "PC";
  }

  function studioToast(msg, kind) {
    let el = document.getElementById("vsStudioToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "vsStudioToast";
      el.className = "vs-studio-ui vs-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.dataset.kind = kind || "info";
    el.classList.add("is-show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("is-show"), 3600);
  }

  function injectStyles() {
    if (document.getElementById("velora-studio-css")) return;
    const st = document.createElement("style");
    st.id = "velora-studio-css";
    st.textContent = `
      .vs-studio-ui { font-family: Inter, system-ui, -apple-system, sans-serif; box-sizing: border-box; }
      .vs-studio-ui * { box-sizing: border-box; }
      .vs-launcher {
        position: fixed; left: 14px; bottom: 76px; z-index: 11050;
        background: #111110; color: #FAF8F4; border: 1px solid #C8BFA8;
        padding: 9px 14px; font-size: 11px; font-weight: 700; letter-spacing: .08em;
        text-transform: uppercase; cursor: pointer; display: inline-flex; align-items: center; gap: 8px;
        box-shadow: 0 10px 28px rgba(0,0,0,.32); border-radius: 999px;
      }
      @media(min-width:768px){ .vs-launcher { left: 18px; bottom: 20px; } }
      .vs-dot { width: 8px; height: 8px; border-radius: 50%; background: #34D399; display: inline-block; }
      .vs-topbar {
        position: fixed; top: 0; left: 0; right: 0; z-index: 11100;
        background: rgba(17,17,16,.97); color: #FAF8F4;
        border-bottom: 2px solid #C8BFA8;
        padding: 8px 14px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
        box-shadow: 0 12px 32px rgba(0,0,0,.35);
      }
      body.vs-bar-open { padding-top: 52px !important; }
      .vs-group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .vs-brand { font-size: 11px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; display: flex; align-items: center; gap: 7px; padding-right: 10px; border-right: 1px solid #35332E; }
      .vs-btn {
        background: #23221F; color: #EAE4D9; border: 1px solid #3E3B35;
        padding: 6px 10px; font-size: 11px; font-weight: 700; cursor: pointer; border-radius: 6px;
        display: inline-flex; align-items: center; gap: 5px; white-space: nowrap;
      }
      .vs-btn:hover { background: #32302B; color: #FFF; }
      .vs-btn.is-active { background: #2563EB; border-color: #60A5FA; color: #FFF; }
      .vs-btn.is-green { background: #059669; border-color: #34D399; color: #FFF; }
      .vs-btn.is-danger { background: #7F1D1D; border-color: #EF4444; color: #FEE2E2; }
      .vs-badge { background: #111110; color: #6EE7B7; border-radius: 999px; padding: 1px 6px; font-size: 10px; font-weight: 800; }
      .vs-drawer {
        position: fixed; top: 52px; right: 0; bottom: 0; width: min(390px, 100vw); z-index: 11090;
        background: #FAF8F4; color: #111110; border-left: 2px solid #111110;
        display: flex; flex-direction: column; box-shadow: -12px 0 40px rgba(0,0,0,.22);
      }
      body.vs-drawer-open { padding-right: 390px !important; }
      @media(max-width:960px){ body.vs-drawer-open { padding-right: 0 !important; } }
      .vs-drawer-head { padding: 12px 14px; background: #ECE5DA; border-bottom: 1px solid #DDD3C4; }
      .vs-drawer-title { display: flex; align-items: center; justify-content: space-between; font-size: 11px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; margin-bottom: 8px; }
      .vs-tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; background: #DDD3C4; padding: 3px; border-radius: 7px; }
      .vs-tab { background: transparent; border: 0; padding: 7px 4px; font-size: 10px; font-weight: 800; text-transform: uppercase; color: #4C473F; cursor: pointer; border-radius: 5px; }
      .vs-tab.is-active { background: #111110; color: #FAF8F4; }
      .vs-drawer-body { flex: 1; overflow-y: auto; padding: 14px; font-size: 13px; }
      .vs-card { background: #FFF; border: 1px solid #DDD3C4; padding: 12px; margin-bottom: 12px; border-radius: 8px; }
      .vs-label { display: block; font-size: 10px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #625D55; margin-bottom: 5px; }
      .vs-input, .vs-select, .vs-textarea {
        width: 100%; padding: 8px 10px; border: 1px solid #CFC4B2; background: #FFF; color: #111110;
        font-size: 14px; font-family: inherit; border-radius: 6px;
      }
      .vs-input:focus, .vs-select:focus, .vs-textarea:focus { outline: none; border-color: #111110; }
      .vs-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .vs-swatches { display: flex; flex-wrap: wrap; gap: 5px; }
      .vs-swatch { padding: 4px 8px; font-size: 10px; font-weight: 700; border: 1px solid #CFC4B2; background: #FAF8F4; color: #111110; cursor: pointer; border-radius: 5px; }
      .vs-swatch.is-active { background: #111110; color: #FAF8F4; border-color: #111110; }
      .vs-editable-hover { outline: 2px dashed #2563EB !important; outline-offset: 2px !important; background-color: rgba(37,99,235,.07) !important; cursor: text !important; }
      .vs-editable-selected { outline: 2.5px solid #2563EB !important; outline-offset: 3px !important; background-color: rgba(37,99,235,.12) !important; box-shadow: 0 0 0 4px rgba(37,99,235,.18) !important; }
      .vs-edited-node { outline: 1.5px solid rgba(5,150,105,.72); outline-offset: 2px; border-radius: 2px; }
      html.vs-mobile-frame body { max-width: 420px !important; margin: 18px auto 36px !important; border: 8px solid #1E1D1B !important; border-radius: 36px !important; box-shadow: 0 24px 70px rgba(0,0,0,.45) !important; overflow-x: hidden !important; background: #FAF8F4 !important; }
      .vs-toast {
        position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%) translateY(14px);
        opacity: 0; pointer-events: none; z-index: 12500;
        background: #111110; color: #FAF8F4; padding: 10px 16px; border-radius: 8px; font-size: 12px; font-weight: 700;
        transition: opacity .2s, transform .2s; box-shadow: 0 12px 32px rgba(0,0,0,.3);
      }
      .vs-toast.is-show { opacity: 1; transform: translateX(-50%) translateY(0); }
      .vs-toast[data-kind="error"] { background: #7A1F2B; }
      .vs-toast[data-kind="success"] { background: #065F46; }
      .vs-word-item { background: #FFF; border: 1px solid #DDD3C4; border-radius: 7px; padding: 8px; margin-bottom: 8px; cursor: pointer; }
      .vs-word-item.is-edited { border-color: #059669; background: #F0FDF4; }
    `;
    document.head.appendChild(st);
  }

  function countChanges() {
    let n = 0;
    Object.values(studio.state.textEdits || {}).forEach((e) => {
      if (e.newText !== e.origText || e.color || e.fontScale || e.hidden || (e.note && e.note.trim())) n++;
    });
    Object.values(studio.state.sectionCustomizations || {}).forEach((s) => {
      if (s.orderOffset || s.hidden) n++;
    });
    n += Object.keys(studio.state.catalogOverrides || {}).length;
    if (studio.state.globalInstructions && studio.state.globalInstructions.trim()) n++;
    return n;
  }

  function getSectionLabel(el) {
    const sec = el.closest?.("section[id], header, footer, nav, [id]");
    if (!sec) return "page";
    return sec.id || sec.tagName.toLowerCase();
  }

  function getTextGroups(parentEl) {
    const groups = [];
    let cur = [];
    for (let i = 0; i < parentEl.childNodes.length; i++) {
      const c = parentEl.childNodes[i];
      if (c.nodeType === 3) {
        cur.push(c);
      } else if (c.nodeType === 1 && c.tagName.toLowerCase() !== "svg") {
        if (cur.length) { groups.push(cur); cur = []; }
      }
    }
    if (cur.length) groups.push(cur);
    return groups.filter((g) => g.map((n) => n.__vsOrig ?? n.nodeValue ?? "").join("").trim().length > 0);
  }

  // Reconcile every text node & section on the storefront against studio.state
  function reconcileDom() {
    const root = document.body;
    if (!root) return;
    const page = currentPageName();
    const device = currentDeviceTag();
    const occ = {};
    const inv = [];
    const seen = new Set();

    const els = root.querySelectorAll("h1,h2,h3,h4,h5,p,a,button,span,li,label,strong,em,small,div");
    els.forEach((el) => {
      if (el.closest(".vs-studio-ui, .vb-backdrop, svg, script, style")) return;
      const groups = getTextGroups(el);
      if (!groups.length) return;
      const secId = getSectionLabel(el);
      const tag = el.tagName.toLowerCase();
      const firstKeys = [];

      groups.forEach((gNodes, gIdx) => {
        gNodes.forEach((n) => { if (n.__vsOrig === undefined) n.__vsOrig = n.nodeValue || ""; });
        const orig = gNodes.map((n) => n.__vsOrig).join("");
        if (!orig.trim()) return;
        const baseSig = `${page}::${device}::${secId}::${tag}::g${gIdx}::${orig.trim().slice(0, 60)}`;
        occ[baseSig] = (occ[baseSig] || 0) + 1;
        const first = gNodes[0];
        if (!first.__vsKey || first.__vsPage !== page) {
          first.__vsKey = `${baseSig}::#${occ[baseSig]}`;
          first.__vsPage = page;
          first.__vsOrigGroup = orig;
          first.__vsTag = tag;
          first.__vsSec = secId;
        }
        first.__vsGroupNodes = gNodes;
        const key = first.__vsKey;
        firstKeys.push(key);

        const edit = studio.state.textEdits[key];
        if (edit) {
          if (edit.newText !== undefined) {
            if (first.nodeValue !== edit.newText) first.nodeValue = edit.newText;
            for (let k = 1; k < gNodes.length; k++) if (gNodes[k].nodeValue !== "") gNodes[k].nodeValue = "";
          }
          el.style.color = edit.color || "";
          el.style.backgroundColor = edit.bgColor || "";
          el.style.fontSize = edit.fontSizePx ? (edit.fontSizePx + "px") : (edit.fontScale || "");
          el.style.fontWeight = edit.fontWeight || "";
          el.style.letterSpacing = (edit.letterSpacingPx !== undefined && edit.letterSpacingPx !== "") ? (edit.letterSpacingPx + "px") : "";
          el.style.lineHeight = edit.lineHeight || "";
          el.style.textAlign = edit.textAlign || "";
          if (edit.padY !== undefined && edit.padY !== "") { el.style.paddingTop = edit.padY + "px"; el.style.paddingBottom = edit.padY + "px"; }
          if (edit.padX !== undefined && edit.padX !== "") { el.style.paddingLeft = edit.padX + "px"; el.style.paddingRight = edit.padX + "px"; }
          if (edit.marginTop !== undefined && edit.marginTop !== "") el.style.marginTop = edit.marginTop + "px";
          if (edit.marginBottom !== undefined && edit.marginBottom !== "") el.style.marginBottom = edit.marginBottom + "px";
          if (edit.borderRadius !== undefined && edit.borderRadius !== "") el.style.borderRadius = edit.borderRadius + "px";
          const opVal = (edit.opacityPct !== undefined && edit.opacityPct !== "") ? String(Number(edit.opacityPct) / 100) : "";
          el.style.opacity = edit.hidden ? (studio.mode === "edit" && studio.isOpen ? "0.28" : "0") : opVal;
          if (edit.hidden && !(studio.mode === "edit" && studio.isOpen)) el.style.pointerEvents = "none";
          else if (!edit.hidden) el.style.pointerEvents = "";
          if (studio.isOpen && studio.mode === "edit") el.classList.add("vs-edited-node");
          else el.classList.remove("vs-edited-node");
        } else {
          el.classList.remove("vs-edited-node");
        }

        if (!seen.has(key)) {
          seen.add(key);
          inv.push({
            key,
            section: secId,
            tag: tag.toUpperCase(),
            origText: orig,
            currentText: edit && edit.newText !== undefined ? edit.newText : orig,
            isEdited: Boolean(edit && (edit.newText !== orig || edit.color || edit.bgColor || edit.fontScale || edit.fontSizePx || edit.fontWeight || edit.letterSpacingPx || edit.lineHeight || edit.textAlign || edit.padY || edit.padX || edit.marginTop || edit.marginBottom || edit.borderRadius || edit.opacityPct || edit.hidden || (edit.note && edit.note.trim()))),
          });
        }
      });

      if (firstKeys.length) el.setAttribute("data-vs-key", firstKeys[0]);
    });

    // Apply section ordering/visibility
    document.querySelectorAll("main section[id]").forEach((sec) => {
      const sKey = `${page}::${sec.id}`;
      const cfg = studio.state.sectionCustomizations[sKey];
      if (cfg) {
        if (cfg.orderOffset) {
          if (sec.parentElement) {
            sec.parentElement.style.display = "flex";
            sec.parentElement.style.flexDirection = "column";
          }
          sec.style.order = String(cfg.orderOffset);
        } else {
          sec.style.order = "";
        }
        sec.style.opacity = cfg.hidden ? (studio.mode === "edit" && studio.isOpen ? "0.25" : "0") : "";
        sec.style.pointerEvents = cfg.hidden && !(studio.mode === "edit" && studio.isOpen) ? "none" : "";
      }
    });

    studio.inventory = inv;
  }

  function applyCatalogOverridesToStorefront() {
    const co = studio.state.catalogOverrides || {};
    if (!Object.keys(co).length || !window.VeloraStorefrontSync?.applyCatalog) return;
    const current = window.VeloraStorefrontSync.getCurrentCatalog?.() || [];
    if (!current.length) return;
    const merged = current.map((p) => {
      const ov = co[p.id];
      if (!ov) return p;
      return {
        ...p,
        ...(ov.name ? { name: ov.name } : {}),
        ...(ov.price !== undefined && ov.price !== "" ? { price: Number(ov.price) } : {}),
        ...(ov.gsm ? { gsm: ov.gsm } : {}),
        ...(ov.composition ? { composition: ov.composition } : {}),
        ...(ov.fit ? { fit: ov.fit } : {}),
        ...(ov.badge !== undefined ? { badge: ov.badge } : {}),
        ...(ov.description ? { description: ov.description } : {}),
        ...(ov.care ? { care: ov.care } : {}),
        ...(ov.imageUrl ? { imageUrl: ov.imageUrl } : {}),
      };
    });
    window.VeloraStorefrontSync.applyCatalog(merged);
  }

  function findFirstNodeByKey(el, key) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    let n = w.nextNode();
    while (n) {
      if (n.__vsKey === key) return n;
      n = w.nextNode();
    }
    return null;
  }

  function selectElement(el) {
    if (!el) return;
    const target = el.closest("[data-vs-key]");
    if (!target || target.closest(".vs-studio-ui")) return;
    if (studio.activeDomEl && studio.activeDomEl !== target) {
      studio.activeDomEl.classList.remove("vs-editable-selected");
    }
    studio.activeDomEl = target;
    target.classList.add("vs-editable-selected");
    const key = target.getAttribute("data-vs-key");
    const node = findFirstNodeByKey(target, key);
    const orig = node?.__vsOrigGroup ?? target.textContent ?? "";
    const existing = studio.state.textEdits[key] || {};
    studio.selectedNode = {
      key,
      page: currentPageName(),
      device: currentDeviceTag(),
      section: getSectionLabel(target),
      tag: target.tagName,
      origText: orig,
      currentText: existing.newText !== undefined ? existing.newText : orig,
      color: existing.color || "",
      bgColor: existing.bgColor || "",
      fontScale: existing.fontScale || "",
      fontSizePx: existing.fontSizePx ?? "",
      fontWeight: existing.fontWeight || "",
      letterSpacingPx: existing.letterSpacingPx ?? "",
      lineHeight: existing.lineHeight || "",
      textAlign: existing.textAlign || "",
      padY: existing.padY ?? "",
      padX: existing.padX ?? "",
      marginTop: existing.marginTop ?? "",
      marginBottom: existing.marginBottom ?? "",
      borderRadius: existing.borderRadius ?? "",
      opacityPct: existing.opacityPct ?? "",
      hidden: Boolean(existing.hidden),
      note: existing.note || "",
    };
    studio.tab = "inspector";
    studio.drawerOpen = true;
    renderStudioUI();
  }

  function setTextEditField(key, field, value, origFallback) {
    const prev = studio.state.textEdits[key] || {
      key,
      page: currentPageName(),
      device: currentDeviceTag(),
      section: studio.selectedNode?.section || "section",
      tag: studio.selectedNode?.tag || "TEXT",
      origText: origFallback ?? studio.selectedNode?.origText ?? "",
      newText: origFallback ?? studio.selectedNode?.origText ?? "",
      color: "",
      fontScale: "",
      hidden: false,
      note: "",
    };
    studio.state.textEdits[key] = { ...prev, [field]: value };
    if (studio.selectedNode && studio.selectedNode.key === key) {
      studio.selectedNode[field === "newText" ? "currentText" : field] = value;
    }
    saveLocalState();
    reconcileDom();
    updateBadgeOnly();
  }

  function updateBadgeOnly() {
    const b = document.getElementById("vsChangeBadge");
    if (b) b.textContent = String(countChanges());
    const t = document.getElementById("vsDiffTabBtn");
    if (t) t.textContent = `4. Diff (${countChanges()})`;
  }

  async function publishToSupabase() {
    const sb = getSbClient();
    if (!sb) return studioToast("Supabase is not configured in js/config.js.", "error");
    try {
      const { error } = await sb.from("store_settings").upsert({
        key: STUDIO_SETTINGS_KEY,
        value: studio.state,
        description: "Published VÉLORA Editable Canvas Studio state",
      });
      if (error) throw error;
      studioToast("Published live to Supabase! Every visitor now sees your edits.", "success");
    } catch (err) {
      studioToast("Publish failed: " + (err.message || err), "error");
    }
  }

  function generateBlueprint() {
    const lines = ["# VÉLORA — EDITABLE CANVAS STUDIO BLUEPRINT", ""];
    if (studio.state.globalInstructions?.trim()) {
      lines.push("## Global Instructions", studio.state.globalInstructions.trim(), "");
    }
    const te = Object.values(studio.state.textEdits || {}).filter(
      (e) => e.newText !== e.origText || e.color || e.fontScale || e.hidden || (e.note && e.note.trim())
    );
    if (te.length) {
      lines.push("## Word & Element Edits");
      te.forEach((e, i) => {
        lines.push(`${i + 1}. [${e.device} · ${e.page} · #${e.section} · <${e.tag}>] "${e.origText}" -> "${e.newText}"` +
          (e.color ? ` | Color: ${e.color}` : "") +
          (e.fontScale ? ` | Size: ${e.fontScale}` : "") +
          (e.hidden ? " | HIDDEN" : "") +
          (e.note ? ` | Note: ${e.note}` : ""));
      });
      lines.push("");
    }
    const co = studio.state.catalogOverrides || {};
    if (Object.keys(co).length) {
      lines.push("## Product Catalog Overrides", "```json", JSON.stringify(co, null, 2), "```", "");
    }
    return lines.join("\n");
  }

  function exportHtmlSnapshot(lockProduction) {
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll(".vs-studio-ui").forEach((n) => n.remove());
    clone.querySelector("body")?.classList.remove("vs-bar-open", "vs-drawer-open");
    clone.classList.remove("vs-mobile-frame");
    const injectScript = clone.ownerDocument.createElement("script");
    injectScript.textContent = `window.__VELORA_PRELOADED_STUDIO_STATE__ = ${JSON.stringify(studio.state)};`;
    clone.querySelector("head")?.appendChild(injectScript);
    const blob = new Blob(["<!DOCTYPE html>\n" + clone.outerHTML], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = lockProduction ? "velora_storefront_updated.html" : "velora_editable_canvas_saved.html";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1200);
    studioToast(lockProduction ? "Downloaded updated storefront (.html)" : "Downloaded saved Editable Canvas (.html)", "success");
  }

  function renderStudioUI() {
    if (!studio.isAdmin) return;
    document.body.classList.toggle("vs-bar-open", studio.isOpen);
    document.body.classList.toggle("vs-drawer-open", studio.isOpen && studio.drawerOpen);
    document.documentElement.classList.toggle("vs-mobile-frame", studio.isOpen && studio.deviceMode === "mobile-frame");

    // Launcher pill (when minimized)
    let launcher = document.getElementById("vsLauncher");
    if (!studio.isOpen) {
      if (!launcher) {
        launcher = document.createElement("button");
        launcher.id = "vsLauncher";
        launcher.type = "button";
        launcher.className = "vs-studio-ui vs-launcher";
        launcher.onclick = () => {
          studio.isOpen = true;
          studio.mode = "edit";
          studio.drawerOpen = true;
          reconcileDom();
          renderStudioUI();
        };
        document.body.appendChild(launcher);
      }
      launcher.innerHTML = `<span class="vs-dot"></span> Studio Canvas (${countChanges()})`;
      document.getElementById("vsTopbar")?.remove();
      document.getElementById("vsDrawer")?.remove();
      return;
    }
    launcher?.remove();

    // Top Studio Bar
    let topbar = document.getElementById("vsTopbar");
    if (!topbar) {
      topbar = document.createElement("div");
      topbar.id = "vsTopbar";
      topbar.className = "vs-studio-ui vs-topbar";
      document.body.appendChild(topbar);
    }
    topbar.innerHTML = `
      <div class="vs-group">
        <div class="vs-brand"><span class="vs-dot"></span> VÉLORA Studio</div>
        <button type="button" class="vs-btn ${studio.mode === "edit" ? "is-active" : ""}" id="vsModeEdit">✏️ Edit Mode</button>
        <button type="button" class="vs-btn ${studio.mode === "preview" ? "is-green" : ""}" id="vsModePrev">▶️ Live Preview</button>
      </div>
      <div class="vs-group">
        <button type="button" class="vs-btn ${studio.deviceMode === "auto" ? "is-active" : ""}" data-dev="auto">Auto</button>
        <button type="button" class="vs-btn ${studio.deviceMode === "pc" ? "is-active" : ""}" data-dev="pc">🖥️ PC</button>
        <button type="button" class="vs-btn ${studio.deviceMode === "mobile-frame" ? "is-active" : ""}" data-dev="mobile-frame">📱 Mobile Frame</button>
      </div>
      <div class="vs-group">
        <button type="button" class="vs-btn is-green" id="vsPublishBtn">Publish Live <span class="vs-badge" id="vsChangeBadge">${countChanges()}</span></button>
        <button type="button" class="vs-btn ${studio.drawerOpen ? "is-active" : ""}" id="vsToggleDrawer">${studio.drawerOpen ? "Hide Panel" : "Editor Panel"}</button>
        <button type="button" class="vs-btn" id="vsMinBtn" title="Minimize Studio">✕</button>
      </div>
    `;
    topbar.querySelector("#vsModeEdit").onclick = () => { studio.mode = "edit"; studio.drawerOpen = true; reconcileDom(); renderStudioUI(); };
    topbar.querySelector("#vsModePrev").onclick = () => { studio.mode = "preview"; reconcileDom(); renderStudioUI(); };
    topbar.querySelectorAll("[data-dev]").forEach((b) => {
      b.onclick = () => { studio.deviceMode = b.dataset.dev; reconcileDom(); renderStudioUI(); };
    });
    topbar.querySelector("#vsPublishBtn").onclick = publishToSupabase;
    topbar.querySelector("#vsToggleDrawer").onclick = () => { studio.drawerOpen = !studio.drawerOpen; renderStudioUI(); };
    topbar.querySelector("#vsMinBtn").onclick = () => {
      studio.isOpen = false;
      studio.mode = "preview";
      if (studio.activeDomEl) studio.activeDomEl.classList.remove("vs-editable-selected");
      reconcileDom();
      renderStudioUI();
    };

    // Right-Side Inspector Drawer
    let drawer = document.getElementById("vsDrawer");
    if (!studio.drawerOpen) { drawer?.remove(); return; }
    if (!drawer) {
      drawer = document.createElement("aside");
      drawer.id = "vsDrawer";
      drawer.className = "vs-studio-ui vs-drawer";
      document.body.appendChild(drawer);
    }
    drawer.innerHTML = `
      <div class="vs-drawer-head">
        <div class="vs-drawer-title">
          <span>Editing: ${esc(currentPageName().toUpperCase())} · ${esc(currentDeviceTag())}</span>
          <button type="button" class="vs-btn" id="vsCloseDrawer" style="padding:3px 7px;font-size:10px;">Close</button>
        </div>
        <div class="vs-tabs">
          <button type="button" class="vs-tab ${studio.tab === "inspector" ? "is-active" : ""}" data-tab="inspector">1. Word</button>
          <button type="button" class="vs-tab ${studio.tab === "pagewords" ? "is-active" : ""}" data-tab="pagewords">2. Page (${studio.inventory.length})</button>
          <button type="button" class="vs-tab ${studio.tab === "catalog" ? "is-active" : ""}" data-tab="catalog">3. Catalog</button>
          <button type="button" class="vs-tab ${studio.tab === "export" ? "is-active" : ""}" id="vsDiffTabBtn" data-tab="export">4. Diff (${countChanges()})</button>
        </div>
      </div>
      <div class="vs-drawer-body" id="vsDrawerBody"></div>
    `;
    drawer.querySelector("#vsCloseDrawer").onclick = () => { studio.drawerOpen = false; renderStudioUI(); };
    drawer.querySelectorAll("[data-tab]").forEach((t) => {
      t.onclick = () => { studio.tab = t.dataset.tab; renderDrawerBody(); drawer.querySelectorAll(".vs-tab").forEach((x) => x.classList.toggle("is-active", x === t)); };
    });
    renderDrawerBody();
  }

  function renderDrawerBody() {
    const body = document.getElementById("vsDrawerBody");
    if (!body) return;

    if (studio.tab === "inspector") {
      const n = studio.selectedNode;
      if (!n) {
        body.innerHTML = `
          <div class="vs-card" style="text-align:center;padding:24px 16px;">
            <strong style="display:block;margin-bottom:8px;">Click any word on the website</strong>
            <p style="color:#625D55;font-size:12px;margin:0;line-height:1.55;">
              In Edit Mode, click any heading, paragraph, badge, or button to edit it word-by-word here. Double-click text to type directly on the page, or hold <strong>Alt + Click</strong> to open a button/link.
            </p>
          </div>
        `;
        return;
      }
      const colors = [["Default", ""], ["Obsidian", "#111110"], ["Ivory", "#FAF8F4"], ["Gold", "#9A7B4F"], ["Emerald", "#065F46"], ["Burgundy", "#7F1D1D"]];
      body.innerHTML = `
        <div class="vs-card">
          <div style="font-size:10px;font-weight:800;color:#2563EB;margin-bottom:6px;">${esc(n.device)} · ${esc(n.page)} · #${esc(n.section)} · &lt;${esc(n.tag)}&gt;</div>
          <label class="vs-label">Original Text</label>
          <div style="background:#FAF8F4;border:1px solid #DDD3C4;padding:7px;font-size:11px;color:#524C44;border-radius:5px;word-break:break-word;">${esc(n.origText)}</div>
        </div>
        <div class="vs-card">
          <label class="vs-label">Edit Text Word-by-Word</label>
          <textarea class="vs-textarea" id="vsNodeText" rows="3">${esc(n.currentText)}</textarea>
          <div style="margin-top:10px;">
            <label class="vs-label">Text Color</label>
            <div class="vs-swatches">
              ${colors.map(([label, val]) => `<button type="button" class="vs-swatch ${n.color === val ? "is-active" : ""}" data-col="${esc(val)}">${label}</button>`).join("")}
            </div>
          </div>
          <div class="vs-row" style="margin-top:10px;">
            <div>
              <label class="vs-label">Custom Text Hex</label>
              <input type="color" id="vsColorPick" value="${esc(n.color || "#111110")}" style="width:100%;height:32px;border:1px solid #D9D3C7;border-radius:4px;cursor:pointer;" />
            </div>
            <div>
              <label class="vs-label">Background Fill</label>
              <div style="display:flex;gap:4px;">
                <input type="color" id="vsBgPick" value="${esc(n.bgColor || "#FAF8F4")}" style="flex:1;height:32px;border:1px solid #D9D3C7;border-radius:4px;cursor:pointer;" />
                <button type="button" class="vs-swatch" id="vsBgClear" title="Clear background" style="padding:0 8px;">×</button>
              </div>
            </div>
          </div>
          <div class="vs-row" style="margin-top:10px;">
            <div>
              <label class="vs-label">Font Size (px)</label>
              <input type="number" min="8" max="120" step="1" class="vs-input" id="vsFontPx" placeholder="auto" value="${esc(n.fontSizePx)}" />
            </div>
            <div>
              <label class="vs-label">Font Weight</label>
              <select class="vs-select" id="vsFontWeight">
                <option value="" ${!n.fontWeight ? "selected" : ""}>Default</option>
                ${["300","400","500","600","700","800"].map(w => `<option value="${w}" ${n.fontWeight === w ? "selected" : ""}>${w}</option>`).join("")}
              </select>
            </div>
          </div>
          <div class="vs-row" style="margin-top:8px;">
            <div>
              <label class="vs-label">Letter Space (px)</label>
              <input type="number" min="-4" max="20" step="0.5" class="vs-input" id="vsLetterSp" placeholder="0" value="${esc(n.letterSpacingPx)}" />
            </div>
            <div>
              <label class="vs-label">Line Height</label>
              <input type="number" min="0.8" max="3" step="0.05" class="vs-input" id="vsLineH" placeholder="1.4" value="${esc(n.lineHeight)}" />
            </div>
          </div>
          <div class="vs-row" style="margin-top:8px;">
            <div>
              <label class="vs-label">Text Align</label>
              <select class="vs-select" id="vsAlign">
                <option value="" ${!n.textAlign ? "selected" : ""}>Default</option>
                <option value="left" ${n.textAlign === "left" ? "selected" : ""}>Left</option>
                <option value="center" ${n.textAlign === "center" ? "selected" : ""}>Center</option>
                <option value="right" ${n.textAlign === "right" ? "selected" : ""}>Right</option>
              </select>
            </div>
            <div>
              <label class="vs-label">Visibility</label>
              <button type="button" class="vs-swatch ${n.hidden ? "is-active" : ""}" id="vsToggleVis" style="width:100%;padding:8px;">${n.hidden ? "Hidden (Show)" : "Visible (Hide)"}</button>
            </div>
          </div>
        </div>
        <div class="vs-card">
          <label class="vs-label" style="margin-bottom:8px;">Precision Box Spacing &amp; Radius</label>
          <div class="vs-row">
            <div><label class="vs-label">Pad Y (px)</label><input type="number" min="0" max="160" class="vs-input" id="vsPadY" placeholder="auto" value="${esc(n.padY)}" /></div>
            <div><label class="vs-label">Pad X (px)</label><input type="number" min="0" max="160" class="vs-input" id="vsPadX" placeholder="auto" value="${esc(n.padX)}" /></div>
          </div>
          <div class="vs-row" style="margin-top:8px;">
            <div><label class="vs-label">Margin Top</label><input type="number" min="-80" max="200" class="vs-input" id="vsMarT" placeholder="auto" value="${esc(n.marginTop)}" /></div>
            <div><label class="vs-label">Margin Bot</label><input type="number" min="-80" max="200" class="vs-input" id="vsMarB" placeholder="auto" value="${esc(n.marginBottom)}" /></div>
          </div>
          <div class="vs-row" style="margin-top:8px;">
            <div><label class="vs-label">Radius (px)</label><input type="number" min="0" max="100" class="vs-input" id="vsRadius" placeholder="auto" value="${esc(n.borderRadius)}" /></div>
            <div><label class="vs-label">Opacity (%)</label><input type="number" min="0" max="100" class="vs-input" id="vsOpacity" placeholder="100" value="${esc(n.opacityPct)}" /></div>
          </div>
        </div>
        <div class="vs-card">
          <label class="vs-label">Section Layout (#${esc(n.section)})</label>
          <div class="vs-row">
            <button type="button" class="vs-swatch" id="vsSecUp">↑ Move Up</button>
            <button type="button" class="vs-swatch" id="vsSecDown">↓ Move Down</button>
          </div>
        </div>
        <div class="vs-card">
          <label class="vs-label">Custom Note (for Blueprint)</label>
          <textarea class="vs-textarea" id="vsNodeNote" rows="2" placeholder="Optional layout instruction…">${esc(n.note)}</textarea>
        </div>
        <div class="vs-row">
          <button type="button" class="vs-btn" id="vsTriggerEl">⚡ Trigger Click</button>
          <button type="button" class="vs-btn is-danger" id="vsResetEl">↺ Reset Element</button>
        </div>
      `;
      body.querySelector("#vsNodeText").oninput = (e) => setTextEditField(n.key, "newText", e.target.value, n.origText);
      body.querySelector("#vsNodeNote").oninput = (e) => setTextEditField(n.key, "note", e.target.value, n.origText);
      const bindPrec = (id, field) => {
        const el = body.querySelector(id);
        if (!el) return;
        const ev = el.tagName === "SELECT" ? "onchange" : "oninput";
        el[ev] = (e) => setTextEditField(n.key, field, e.target.value, n.origText);
      };
      bindPrec("#vsColorPick", "color");
      bindPrec("#vsBgPick", "bgColor");
      const bgClr = body.querySelector("#vsBgClear");
      if (bgClr) bgClr.onclick = () => { setTextEditField(n.key, "bgColor", "", n.origText); renderDrawerBody(); };
      bindPrec("#vsFontPx", "fontSizePx");
      bindPrec("#vsFontWeight", "fontWeight");
      bindPrec("#vsLetterSp", "letterSpacingPx");
      bindPrec("#vsLineH", "lineHeight");
      bindPrec("#vsAlign", "textAlign");
      bindPrec("#vsPadY", "padY");
      bindPrec("#vsPadX", "padX");
      bindPrec("#vsMarT", "marginTop");
      bindPrec("#vsMarB", "marginBottom");
      bindPrec("#vsRadius", "borderRadius");
      bindPrec("#vsOpacity", "opacityPct");
      body.querySelectorAll("[data-col]").forEach((b) => {
        b.onclick = () => {
          setTextEditField(n.key, "color", b.dataset.col, n.origText);
          renderDrawerBody();
        };
      });
      body.querySelector("#vsToggleVis").onclick = () => {
        setTextEditField(n.key, "hidden", !n.hidden, n.origText);
        renderDrawerBody();
      };
      body.querySelector("#vsSecUp").onclick = () => {
        const sKey = `${currentPageName()}::${n.section}`;
        const prev = studio.state.sectionCustomizations[sKey] || { orderOffset: 0 };
        studio.state.sectionCustomizations[sKey] = { ...prev, orderOffset: (prev.orderOffset || 0) - 1 };
        saveLocalState(); reconcileDom(); updateBadgeOnly(); studioToast(`Moved #${n.section} up`);
      };
      body.querySelector("#vsSecDown").onclick = () => {
        const sKey = `${currentPageName()}::${n.section}`;
        const prev = studio.state.sectionCustomizations[sKey] || { orderOffset: 0 };
        studio.state.sectionCustomizations[sKey] = { ...prev, orderOffset: (prev.orderOffset || 0) + 1 };
        saveLocalState(); reconcileDom(); updateBadgeOnly(); studioToast(`Moved #${n.section} down`);
      };
      body.querySelector("#vsTriggerEl").onclick = () => {
        const el = studio.activeDomEl?.closest("button,a") || studio.activeDomEl;
        if (!el) return;
        const prevMode = studio.mode;
        studio.mode = "preview";
        el.click();
        setTimeout(() => { studio.mode = prevMode; }, 60);
      };
      body.querySelector("#vsResetEl").onclick = () => {
        delete studio.state.textEdits[n.key];
        const el = document.querySelector(`[data-vs-key="${CSS.escape(n.key)}"]`);
        if (el) {
          const node = findFirstNodeByKey(el, n.key);
          if (node && node.__vsOrigGroup !== undefined) node.nodeValue = node.__vsOrigGroup;
          el.style.color = ""; el.style.fontSize = ""; el.style.opacity = ""; el.style.pointerEvents = "";
          el.classList.remove("vs-edited-node");
        }
        studio.selectedNode = null;
        saveLocalState(); reconcileDom(); updateBadgeOnly(); renderDrawerBody();
        studioToast("Element reset to original.");
      };
      return;
    }

    if (studio.tab === "pagewords") {
      const q = studio.wordFilter.toLowerCase().trim();
      const list = studio.inventory.filter((it) => !q || it.currentText.toLowerCase().includes(q) || it.section.toLowerCase().includes(q));
      body.innerHTML = `
        <div style="margin-bottom:10px;">
          <input class="vs-input" id="vsWordSearch" placeholder="Filter ${studio.inventory.length} text slots…" value="${esc(studio.wordFilter)}" />
        </div>
        <div id="vsWordList">
          ${list.slice(0, 120).map((it) => `
            <div class="vs-word-item ${it.isEdited ? "is-edited" : ""}" data-wkey="${esc(it.key)}">
              <div style="font-size:10px;font-weight:700;color:#625D55;margin-bottom:4px;display:flex;justify-content:space-between;">
                <span>#${esc(it.section)} · &lt;${esc(it.tag)}&gt;</span>
                ${it.isEdited ? `<span style="color:#059669;">✓ Edited</span>` : ""}
              </div>
              <input class="vs-input" style="font-size:12px;padding:6px 8px;" data-winput="${esc(it.key)}" data-worig="${esc(it.origText)}" value="${esc(it.currentText)}" />
            </div>
          `).join("")}
        </div>
      `;
      body.querySelector("#vsWordSearch").oninput = (e) => { studio.wordFilter = e.target.value; renderDrawerBody(); };
      body.querySelectorAll("[data-winput]").forEach((inp) => {
        inp.onclick = (e) => e.stopPropagation();
        inp.oninput = (e) => setTextEditField(inp.dataset.winput, "newText", e.target.value, inp.dataset.worig);
      });
      body.querySelectorAll("[data-wkey]").forEach((row) => {
        row.onclick = () => {
          const el = document.querySelector(`[data-vs-key="${CSS.escape(row.dataset.wkey)}"]`);
          if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); selectElement(el); }
        };
      });
      return;
    }

    if (studio.tab === "catalog") {
      const prods = window.VeloraStorefrontSync?.getCurrentCatalog?.() || [];
      if (!studio.selectedProductEditId && prods.length) studio.selectedProductEditId = prods[0].id;
      const p = prods.find((x) => x.id === studio.selectedProductEditId) || prods[0];
      if (!p) {
        body.innerHTML = `<div class="vs-card">No products loaded yet.</div>`;
        return;
      }
      body.innerHTML = `
        <div class="vs-card">
          <label class="vs-label">Select VÉLORA Product (${prods.length})</label>
          <select class="vs-select" id="vsProdSel">
            ${prods.map((x) => `<option value="${esc(x.id)}" ${x.id === p.id ? "selected" : ""}>${esc(x.name)} — ₹${x.price}</option>`).join("")}
          </select>
        </div>
        <div class="vs-card">
          <div style="margin-bottom:8px;"><label class="vs-label">Product Name</label><input class="vs-input" data-pf="name" value="${esc(p.name)}" /></div>
          <div class="vs-row" style="margin-bottom:8px;">
            <div><label class="vs-label">Price (₹)</label><input class="vs-input" type="number" data-pf="price" value="${esc(p.price)}" /></div>
            <div><label class="vs-label">Badge</label><input class="vs-input" data-pf="badge" value="${esc(p.badge || "")}" /></div>
          </div>
          <div class="vs-row" style="margin-bottom:8px;">
            <div><label class="vs-label">GSM</label><input class="vs-input" data-pf="gsm" value="${esc(p.gsm || "")}" /></div>
            <div><label class="vs-label">Fit</label><input class="vs-input" data-pf="fit" value="${esc(p.fit || "")}" /></div>
          </div>
          <div style="margin-bottom:8px;"><label class="vs-label">Composition / Fabric</label><input class="vs-input" data-pf="composition" value="${esc(p.composition || "")}" /></div>
          <div style="margin-bottom:8px;"><label class="vs-label">Image URL (optional)</label><input class="vs-input" data-pf="imageUrl" value="${esc(p.imageUrl || "")}" placeholder="https://..." /></div>
          <div><label class="vs-label">Description</label><textarea class="vs-textarea" rows="3" data-pf="description">${esc(p.description || "")}</textarea></div>
          <p style="font-size:11px;color:#625D55;margin:10px 0 0;">Edits preview live right away. Click <strong>Publish Live</strong> in the top bar to save for all visitors, or edit stock/photos in <a href="./admin/index.html" style="color:#111110;font-weight:700;">Admin Console</a>.</p>
        </div>
      `;
      body.querySelector("#vsProdSel").onchange = (e) => { studio.selectedProductEditId = e.target.value; renderDrawerBody(); };
      body.querySelectorAll("[data-pf]").forEach((inp) => {
        inp.oninput = (e) => {
          const f = inp.dataset.pf;
          const val = f === "price" ? Number(e.target.value || 0) : e.target.value;
          if (!studio.state.catalogOverrides[p.id]) studio.state.catalogOverrides[p.id] = {};
          studio.state.catalogOverrides[p.id][f] = val;
          saveLocalState();
          applyCatalogOverridesToStorefront();
          updateBadgeOnly();
        };
      });
      return;
    }

    // Tab 4: Diff / Export / Publish
    const edits = Object.values(studio.state.textEdits || {}).filter(
      (e) => e.newText !== e.origText || e.color || e.fontScale || e.hidden || (e.note && e.note.trim())
    );
    body.innerHTML = `
      <div class="vs-card" style="background:#F0FDF4;border-color:#86EFAC;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <strong style="color:#065F46;">${countChanges()} Recorded Edits</strong>
          <button type="button" class="vs-swatch" id="vsResetAll" style="color:#7F1D1D;">Reset All</button>
        </div>
        <div style="display:grid;gap:6px;">
          <button type="button" class="vs-btn is-green" id="vsPub2" style="width:100%;justify-content:center;">🚀 Publish Live to Supabase</button>
          <button type="button" class="vs-btn is-active" id="vsCopyBp" style="width:100%;justify-content:center;">📋 Copy Blueprint for Chat</button>
          <button type="button" class="vs-btn" id="vsDlEdit" style="width:100%;justify-content:center;">💾 Download Editable Canvas (.html)</button>
          <button type="button" class="vs-btn" id="vsDlProd" style="width:100%;justify-content:center;">⬇️ Download Clean Final Website (.html)</button>
        </div>
      </div>
      <div class="vs-card">
        <label class="vs-label">Global Notes</label>
        <textarea class="vs-textarea" id="vsGlobalNote" rows="2" placeholder="Overall layout notes…">${esc(studio.state.globalInstructions || "")}</textarea>
      </div>
      <div>
        ${edits.map((e) => `
          <div class="vs-card" style="padding:9px 11px;">
            <div style="display:flex;justify-content:space-between;font-size:10px;color:#2563EB;font-weight:700;margin-bottom:4px;">
              <span>${esc(e.device)} · ${esc(e.page)} · #${esc(e.section)}</span>
              <button type="button" class="vs-swatch" data-undo="${esc(e.key)}" style="padding:2px 6px;font-size:9px;color:#7F1D1D;">Undo</button>
            </div>
            <div style="font-size:11px;color:#777;text-decoration:line-through;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(e.origText)}</div>
            <div style="font-size:12px;color:#065F46;font-weight:700;word-break:break-word;">${esc(e.newText)}</div>
          </div>
        `).join("")}
      </div>
    `;
    body.querySelector("#vsPub2").onclick = publishToSupabase;
    body.querySelector("#vsCopyBp").onclick = () => {
      navigator.clipboard?.writeText(generateBlueprint()).then(() => studioToast("Blueprint copied!", "success"));
    };
    body.querySelector("#vsDlEdit").onclick = () => exportHtmlSnapshot(false);
    body.querySelector("#vsDlProd").onclick = () => exportHtmlSnapshot(true);
    body.querySelector("#vsGlobalNote").oninput = (e) => { studio.state.globalInstructions = e.target.value; saveLocalState(); updateBadgeOnly(); };
    body.querySelector("#vsResetAll").onclick = () => {
      studio.state = emptyState();
      studio.selectedNode = null;
      saveLocalState();
      location.reload();
    };
    body.querySelectorAll("[data-undo]").forEach((b) => {
      b.onclick = () => {
        delete studio.state.textEdits[b.dataset.undo];
        saveLocalState();
        location.reload();
      };
    });
  }

  function bindGlobalListeners() {
    document.addEventListener("mouseover", (e) => {
      if (!studio.isAdmin || !studio.isOpen || studio.mode !== "edit") return;
      const t = e.target?.closest?.("[data-vs-key]");
      if (t && !t.closest(".vs-studio-ui")) t.classList.add("vs-editable-hover");
    }, true);
    document.addEventListener("mouseout", (e) => {
      const t = e.target?.closest?.("[data-vs-key]");
      if (t) t.classList.remove("vs-editable-hover");
    }, true);
    document.addEventListener("click", (e) => {
      if (!studio.isAdmin || !studio.isOpen || studio.mode !== "edit") return;
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.target?.closest?.(".vs-studio-ui")) return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target?.tagName)) return;
      const t = e.target?.closest?.("[data-vs-key]");
      if (t) {
        e.preventDefault();
        e.stopPropagation();
        selectElement(t);
      }
    }, true);
    document.addEventListener("dblclick", (e) => {
      if (!studio.isAdmin || !studio.isOpen || studio.mode !== "edit") return;
      const t = e.target?.closest?.("[data-vs-key]");
      if (!t || t.closest(".vs-studio-ui") || t.children.length > 0) return;
      e.preventDefault(); e.stopPropagation();
      const key = t.getAttribute("data-vs-key");
      const node = findFirstNodeByKey(t, key);
      const orig = node?.__vsOrigGroup ?? t.textContent ?? "";
      t.contentEditable = "true";
      t.focus();
      const onIn = () => setTextEditField(key, "newText", t.textContent || "", orig);
      const onBlur = () => { t.contentEditable = "false"; t.removeEventListener("input", onIn); t.removeEventListener("blur", onBlur); };
      t.addEventListener("input", onIn);
      t.addEventListener("blur", onBlur);
    }, true);
  }

  async function init() {
    injectStyles();
    bindGlobalListeners();

    const sb = getSbClient();
    if (sb) {
      // 1. Load published studio state so ALL customers see Admin's live edits
      try {
        const { data: row } = await sb
          .from("store_settings")
          .select("value")
          .eq("key", STUDIO_SETTINGS_KEY)
          .maybeSingle();
        if (row && row.value && typeof row.value === "object") {
          studio.state = {
            textEdits: { ...(row.value.textEdits || {}), ...(studio.state.textEdits || {}) },
            sectionCustomizations: { ...(row.value.sectionCustomizations || {}), ...(studio.state.sectionCustomizations || {}) },
            catalogOverrides: { ...(row.value.catalogOverrides || {}), ...(studio.state.catalogOverrides || {}) },
            globalInstructions: studio.state.globalInstructions || row.value.globalInstructions || "",
          };
        }
      } catch {}

      // 2. Unlock Studio UI ONLY for signed-in Admin 01 or Super Admin
      try {
        const { data: sess } = await sb.auth.getSession();
        const uid = sess?.session?.user?.id;
        if (uid) {
          const { data: adminRow } = await sb
            .from("admin_users")
            .select("role, is_active")
            .eq("id", uid)
            .maybeSingle();
          if (adminRow && adminRow.is_active && ["super_admin", "admin_catalogue"].includes(adminRow.role)) {
            studio.isAdmin = true;
            studio.adminRole = adminRow.role;
            if (location.search.includes("studio=1")) {
              studio.isOpen = true;
              studio.mode = "edit";
              studio.drawerOpen = true;
            }
          }
        }
      } catch {}
    }

    // Apply published edits immediately & keep synced on route changes
    applyCatalogOverridesToStorefront();
    reconcileDom();
    if (studio.isAdmin) renderStudioUI();

    window.addEventListener("hashchange", () => setTimeout(() => { reconcileDom(); if (studio.isOpen) renderStudioUI(); }, 180));
    studio.observer = new MutationObserver(() => {
      clearTimeout(studio.reconcileTimer);
      studio.reconcileTimer = setTimeout(() => {
        if (!studio.drawerOpen) reconcileDom();
      }, 260);
    });
    studio.observer.observe(document.body, { childList: true, subtree: true });
  }

  window.VeloraStudio = {
    open: () => {
      if (!studio.isAdmin) return studioToast("Sign in as Super Admin or Admin 01 to edit the website.", "error");
      studio.isOpen = true; studio.mode = "edit"; studio.drawerOpen = true;
      reconcileDom(); renderStudioUI();
    },
    reconcile: reconcileDom,
    publish: publishToSupabase,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
