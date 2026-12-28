/* ============================================================================
 * VÉLORA — Enterprise Role-Based Admin Portal Logic
 * Independent Dashboards: Admin 01 (Catalogue), Admin 02 (Orders/Shipping),
 * Admin 03 (Analytics/Reviews), Super Admin (Full Owner Control)
 * Zero fake data. All reads/writes execute against Supabase PostgreSQL + RLS.
 * ============================================================================ */
(function () {
  'use strict';

  const cfg = window.VELORA_CONFIG || {};
  const isConfigured = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);
  const sb = isConfigured ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

  const ROLE_LABELS = {
    admin_catalogue: 'Admin 01 · Catalogue Manager',
    admin_orders: 'Admin 02 · Orders & Shipping',
    admin_analytics: 'Admin 03 · Analytics & Reviews',
    super_admin: 'Super Admin · Owner Control',
  };

  const ROLE_MENUS = {
    admin_catalogue: [
      { id: 'products', label: 'Product Catalogue' },
      { id: 'categories', label: 'Categories' },
      { id: 'coupons', label: 'Coupons & Offers' },
      { id: 'website', label: 'Website' },
    ],
    admin_orders: [
      { id: 'orders', label: 'All Orders' },
      { id: 'shipments', label: 'Shipment Manager' },
      { id: 'returns', label: 'Cancellations & Returns' },
    ],
    admin_analytics: [
      { id: 'analytics', label: 'Business Analytics' },
      { id: 'customers', label: 'Customers' },
      { id: 'inventory_alerts', label: 'Stock Performance' },
      { id: 'reviews', label: 'Review Moderation' },
    ],
    super_admin: [
      { id: 'analytics', label: 'Executive Analytics' },
      { id: 'orders', label: 'All Orders' },
      { id: 'shipments', label: 'Shipment Manager' },
      { id: 'returns', label: 'Cancellations & Returns' },
      { id: 'products', label: 'Product Catalogue' },
      { id: 'categories', label: 'Categories' },
      { id: 'coupons', label: 'Coupons & Offers' },
      { id: 'customers', label: 'Customers' },
      { id: 'reviews', label: 'Review Moderation' },
      { id: 'admins', label: 'Admin Accounts & Roles' },
      { id: 'website', label: 'Website' },
      { id: 'gst_reports', label: 'GST Reports' },
      { id: 'settings', label: 'Payments & Settings' },
      { id: 'logs', label: 'Audit & Security Logs' },
    ],
  };

  const ORDER_STATUSES = [
    'pending_payment', 'payment_confirmed', 'order_confirmed', 'processing',
    'packed', 'shipped', 'out_for_delivery', 'delivered',
    'cancelled', 'return_requested', 'return_approved', 'returned',
    'refund_initiated', 'refund_completed', 'delivery_failed'
  ];

  let currentAdmin = null;
  let activeTab = '';
  let cachedCategories = [];
  let cachedProducts = [];

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inr = (paise) => '₹' + Math.round((Number(paise) || 0) / 100).toLocaleString('en-IN');
  const inr2 = (paise) => '₹' + ((Number(paise) || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function toast(msg, kind) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    if (kind === 'error') {
      el.style.background = '#7A1F2B';
      el.style.color = '#FAF8F4';
    } else if (kind === 'success') {
      el.style.background = '#1E4A1E';
      el.style.color = '#FAF8F4';
    }
    $('toastHost').appendChild(el);
    setTimeout(() => el.remove(), kind === 'error' ? 5500 : 3400);
  }

  function openModal(title, bodyHtml, footHtml) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = bodyHtml;
    $('modalFoot').innerHTML = footHtml || '<button class="btn btn-outline" type="button" id="mCancelBtn">Close</button>';
    $('modalBg').classList.add('is-open');
    const c = $('mCancelBtn');
    if (c) c.onclick = closeModal;
  }

  function closeModal() {
    $('modalBg').classList.remove('is-open');
  }

  function statusBadge(s) {
    const val = String(s || '');
    const cls = /(delivered|captured|published|approved|processed|verified|active)/i.test(val)
      ? 'badge-ok'
      : /(pending|processing|packed|shipped|draft|scheduled|return|initiated)/i.test(val)
        ? 'badge-warn'
        : /(failed|cancelled|refund|hidden|flagged|suspended)/i.test(val)
          ? 'badge-err'
          : '';
    return `<span class="badge ${cls}">${esc(val.replace(/_/g, ' '))}</span>`;
  }

  // --------------------------------------------------------------------------
  // AUTH BOOTSTRAP
  // --------------------------------------------------------------------------
  async function init() {
    $('modalCloseBtn').onclick = closeModal;
    $('mobMenuBtn').onclick = () => {
      if (window.innerWidth > 900) document.querySelector('.admin-shell')?.classList.toggle('sidebar-collapsed');
      else $('sidebar').classList.toggle('is-open');
    };
    $('refreshBtn').onclick = () => renderTab(activeTab);
    $('logoutBtn').onclick = async () => {
      if (sb) await sb.auth.signOut();
      location.reload();
    };

    if (!isConfigured) {
      $('authConfigWarn').style.display = 'block';
      $('authConfigWarn').innerHTML =
        '<strong>Configuration Required:</strong> Add your <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> to <code>js/config.js</code> before signing in. No fake data is simulated in production mode.';
      return;
    }

    $('adminLoginForm').addEventListener('submit', handleLogin);
    const { data: { session } } = await sb.auth.getSession();
    if (session?.user) await loadAdminProfile(session.user);
  }

  async function handleLogin(e) {
    e.preventDefault();
    const err = $('loginErr');
    err.style.display = 'none';
    const email = $('loginEmail').value.trim();
    const password = $('loginPassword').value;
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      err.textContent = error.message;
      err.style.display = 'block';
      return;
    }
    await loadAdminProfile(data.user);
  }

  async function loadAdminProfile(user) {
    const { data: admin, error } = await sb
      .from('admin_users')
      .select('*')
      .eq('id', user.id)
      .eq('is_active', true)
      .single();

    if (error || !admin) {
      await sb.auth.signOut();
      const err = $('loginErr');
      err.textContent = 'Access denied: this account does not have an active VÉLORA administrator role.';
      err.style.display = 'block';
      return;
    }

    currentAdmin = admin;
    await sb.from('admin_users').update({ last_login_at: new Date().toISOString() }).eq('id', admin.id);

    $('authGate').style.display = 'none';
    $('adminShell').style.display = 'flex';
    $('roleBadge').textContent = ROLE_LABELS[admin.role] || admin.role;
    $('adminNameLabel').textContent = admin.full_name;
    $('adminEmailLabel').textContent = admin.email;

    const menu = ROLE_MENUS[admin.role] || [];
    $('sidebarNav').innerHTML = menu.map((m) =>
      `<button class="nav-item" type="button" data-tab="${m.id}">${esc(m.label)}</button>`
    ).join('');
    $('sidebarNav').querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('sidebar').classList.remove('is-open');
        renderTab(btn.dataset.tab);
      });
    });

    activeTab = menu[0]?.id || 'products';
    renderTab(activeTab);
  }

  async function renderTab(tab) {
    activeTab = tab;
    $('sidebarNav').querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
    const item = (ROLE_MENUS[currentAdmin.role] || []).find((x) => x.id === tab);
    $('pageTitle').textContent = item ? item.label : tab;
    $('content').innerHTML = '<div class="empty-box">Loading live data from PostgreSQL…</div>';

    try {
      if (tab === 'products') await renderProductsTab();
      else if (tab === 'categories') await renderCategoriesTab();
      else if (tab === 'coupons') await renderCouponsTab();
      else if (tab === 'website') await renderWebsiteTab();
      else if (tab === 'shipments') await renderShipmentManagerTab();
      else if (tab === 'orders' || tab === 'returns') await renderOrdersTab(tab);
      else if (tab === 'analytics') await renderAnalyticsTab();
      else if (tab === 'customers') await renderCustomersTab();
      else if (tab === 'inventory_alerts') await renderStockPerfTab();
      else if (tab === 'reviews') await renderReviewsTab();
      else if (tab === 'admins') await renderAdminsTab();
      else if (tab === 'gst_reports') await renderGstReportsTab();
      else if (tab === 'settings') await renderSettingsTab();
      else if (tab === 'logs') await renderLogsTab();
    } catch (err) {
      $('content').innerHTML = `<div class="config-banner"><strong>Error:</strong> ${esc(err.message)}</div>`;
    }
  }

  // --------------------------------------------------------------------------
  // ADMIN 01: NO-CODE PRODUCT CATALOGUE MANAGER
  // --------------------------------------------------------------------------
  async function renderProductsTab() {
    const [{ data: cats }, { data: prods }, { data: hsRow }] = await Promise.all([
      sb.from('categories').select('*').order('display_order'),
      sb.from('products').select('*, categories(name), product_images(*), product_variants(*), product_costs(*)').order('created_at', { ascending: false }),
      sb.from('store_settings').select('value').eq('key', 'highlighted_sections').maybeSingle(),
    ]);
    let highlightedSections = Array.isArray(hsRow?.value?.sections)
      ? hsRow.value.sections.filter((s) => s && s.title).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      : [];
    let relevantGroups = Array.isArray(hsRow?.value?.relevant_groups)
      ? hsRow.value.relevant_groups.filter((g) => g && g.title).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      : [];
    cachedCategories = cats || [];
    cachedProducts = prods || [];

    const totalPublished = cachedProducts.filter((p) => p.status === 'published').length;
    const totalDrafts = cachedProducts.filter((p) => p.status === 'draft').length;
    const lowStock = cachedProducts.filter((p) => p.total_stock > 0 && p.total_stock <= 10).length;
    const outOfStock = cachedProducts.filter((p) => p.total_stock === 0).length;

    $('content').innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Total Products</div><div class="kpi-val">${cachedProducts.length}</div></div>
        <div class="kpi-card"><div class="kpi-label">Published</div><div class="kpi-val">${totalPublished}</div></div>
        <div class="kpi-card"><div class="kpi-label">Drafts</div><div class="kpi-val">${totalDrafts}</div></div>
        <div class="kpi-card"><div class="kpi-label">Low / Out of Stock</div><div class="kpi-val">${lowStock} / ${outOfStock}</div></div>
      </div>
      <div class="panel" id="hlSectionsPanel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Highlighted Storefront Sections</div>
            <div style="font-size:0.76rem;color:var(--text-muted);margin-top:2px;">Create named sections using existing products. Shows in a 4-column editorial grid on PC and a swipe carousel on Mobile.</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="editTrendingPicksBtn" class="btn btn-outline btn-sm" type="button">Edit Trending Picks</button>
            <button id="addHighlightSectionBtn" class="btn btn-primary btn-sm" type="button">+ New Highlighted Section</button>
          </div>
        </div>
        <div id="hlSectionsList" style="padding:12px 16px;"></div>
      </div>
      <div class="panel" id="relGroupsPanel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Relevant Product Groups (Product Page)</div>
            <div style="font-size:0.76rem;color:var(--text-muted);margin-top:2px;">Create a named group (e.g. <em>Relevant</em>) and pick products. When a customer opens any product in that group, all other products in the group appear on its product page on PC &amp; Mobile.</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="addRelevantGroupBtn" class="btn btn-primary btn-sm" type="button">+ New Relevant Group</button>
          </div>
        </div>
        <div id="relGroupsList" style="padding:12px 16px;"></div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">Products Catalogue</div>
          <div class="toolbar">
            <input id="prodSearch" class="input" style="width:240px;" placeholder="Search name or SKU…" />
            <button id="addProductBtn" class="btn btn-primary" type="button">+ Add New Product</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Product</th><th>SKU</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody id="prodRows"></tbody>
          </table>
        </div>
        <div id="prodPagination" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding:12px 16px;border-top:1px solid var(--border-subtle);font-size:0.8rem;"></div>
      </div>
    `;

    const PROD_PAGE_SIZE = 20;
    let prodPage = 1;
    let lastProdQuery = '';

    const drawRows = (q = lastProdQuery) => {
      if (q !== lastProdQuery) { prodPage = 1; lastProdQuery = q; }
      const filtered = cachedProducts.filter((p) =>
        !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)
      );
      const totalPages = Math.max(1, Math.ceil(filtered.length / PROD_PAGE_SIZE));
      if (prodPage > totalPages) prodPage = totalPages;
      const slice = filtered.slice((prodPage - 1) * PROD_PAGE_SIZE, prodPage * PROD_PAGE_SIZE);
      $('prodRows').innerHTML = slice.length ? slice.map((p) => {
        const imgs = (p.product_images || []).sort((a, b) => a.position - b.position);
        const thumb = imgs.find((i) => i.is_primary)?.image_url || imgs[0]?.image_url || '';
        const hasDisc = p.sale_price_paise && p.sale_price_paise > 0 && p.sale_price_paise < p.regular_price_paise;
        const offPct = hasDisc ? Math.round(((p.regular_price_paise - p.sale_price_paise) / p.regular_price_paise) * 100) : 0;
        const priceHtml = hasDisc
          ? `<strong>${inr(p.sale_price_paise)}</strong> <span style="text-decoration:line-through;color:var(--text-muted);font-size:0.75rem;">${inr(p.regular_price_paise)}</span> <span style="color:#15803D;font-size:0.72rem;font-weight:700;">${offPct}% off</span>`
          : `<strong>${inr(p.regular_price_paise)}</strong>`;
        return `
          <tr>
            <td>
              <div style="display:flex;align-items:center;gap:10px;">
                ${thumb ? `<img src="${esc(thumb)}" alt="" style="width:40px;height:52px;object-fit:cover;border:1px solid var(--border-subtle);" />` : '<div style="width:40px;height:52px;background:var(--bg-pedestal);border:1px solid var(--border-subtle);"></div>'}
                <div><strong>${esc(p.name)}</strong><br><span style="font-size:0.74rem;color:var(--text-muted);">${(p.product_variants || []).length} variants</span></div>
              </div>
            </td>
            <td><code>${esc(p.sku)}</code></td>
            <td>${esc(p.categories?.name || '—')}</td>
            <td>${priceHtml}</td>
            <td>${p.total_stock === 0 ? '<span class="badge badge-err">Out</span>' : p.total_stock <= 10 ? `<span class="badge badge-warn">${p.total_stock}</span>` : p.total_stock}</td>
            <td>${statusBadge(p.status)}</td>
            <td>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="btn btn-outline btn-sm" data-edit-prod="${p.id}">Edit</button>
                <button class="btn btn-outline btn-sm" data-view-prod="${p.id}">View</button>
                <button class="btn btn-outline btn-sm" data-dup-prod="${p.id}">Duplicate</button>
                <button class="btn btn-danger btn-sm" data-del-prod="${p.id}">Delete</button>
              </div>
            </td>
          </tr>`;
      }).join('') : '<tr><td colspan="7" class="empty-box">No products found. Click “+ Add New Product”.</td></tr>';

      $('prodRows').querySelectorAll('[data-edit-prod]').forEach((b) => b.onclick = () => openProductEditor(b.dataset.editProd));
      $('prodRows').querySelectorAll('[data-view-prod]').forEach((b) => b.onclick = () => openProductViewModal(b.dataset.viewProd));
      $('prodRows').querySelectorAll('[data-dup-prod]').forEach((b) => b.onclick = () => duplicateProduct(b.dataset.dupProd));
      $('prodRows').querySelectorAll('[data-del-prod]').forEach((b) => b.onclick = () => openDeleteProductModal(b.dataset.delProd));

      const pgEl = $('prodPagination');
      if (pgEl) {
        const start = filtered.length ? (prodPage - 1) * PROD_PAGE_SIZE + 1 : 0;
        const end = Math.min(filtered.length, prodPage * PROD_PAGE_SIZE);
        pgEl.innerHTML = `
          <span style="color:var(--text-muted);">Showing <strong>${start}–${end}</strong> of <strong>${filtered.length}</strong> products · Page ${prodPage} of ${totalPages}</span>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn btn-outline btn-sm" id="admPgPrev" ${prodPage <= 1 ? 'disabled' : ''}>‹ Prev</button>
            <button type="button" class="btn btn-outline btn-sm" id="admPgNext" ${prodPage >= totalPages ? 'disabled' : ''}>Next ›</button>
          </div>
        `;
        const prevB = $('admPgPrev'); if (prevB) prevB.onclick = () => { if (prodPage > 1) { prodPage--; drawRows(lastProdQuery); } };
        const nextB = $('admPgNext'); if (nextB) nextB.onclick = () => { if (prodPage < totalPages) { prodPage++; drawRows(lastProdQuery); } };
      }
    };

    $('prodSearch').addEventListener('input', (e) => drawRows(e.target.value.trim().toLowerCase()));
    $('addProductBtn').onclick = () => openProductEditor(null);
    drawRows();

    const saveHighlightedSections = async () => {
      highlightedSections.forEach((s, i) => { s.sort_order = i; });
      relevantGroups.forEach((g, i) => { g.sort_order = i; });
      const { data: latestRow } = await sb.from('store_settings').select('value').eq('key', 'highlighted_sections').maybeSingle();
      const prevVal = (latestRow?.value && typeof latestRow.value === 'object') ? latestRow.value : {};
      const { error } = await sb.from('store_settings').upsert({
        key: 'highlighted_sections',
        value: { ...prevVal, sections: highlightedSections, relevant_groups: relevantGroups },
      });
      if (error) { toast(`Could not save settings: ${error.message}`); return false; }
      return true;
    };

    const drawHighlightedSections = () => {
      const box = $('hlSectionsList');
      if (!box) return;
      if (!highlightedSections.length) {
        box.innerHTML = '<div style="font-size:0.82rem;color:var(--text-muted);padding:6px 0;">No highlighted sections yet. Click <strong>+ New Highlighted Section</strong> to create one (for example: <em>Trending Now</em>, <em>Best Sellers</em>, or <em>Festive Picks</em>).</div>';
        return;
      }
      box.innerHTML = highlightedSections.map((s, idx) => {
        const count = (s.product_ids || []).length;
        const pcBadge = s.show_desktop !== false ? '<span class="badge badge-ok">PC</span>' : '<span class="badge">PC Off</span>';
        const mobBadge = s.show_mobile !== false ? '<span class="badge badge-ok">Mobile</span>' : '<span class="badge">Mobile Off</span>';
        const visBadge = s.is_active !== false ? '<span class="badge badge-ok">Live</span>' : '<span class="badge badge-warn">Hidden</span>';
        return `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--border-subtle);border-radius:8px;margin-bottom:8px;">
            <div>
              <strong style="font-size:0.9rem;">${esc(s.title)}</strong>
              ${s.subtitle ? `<span style="font-size:0.78rem;color:var(--text-muted);margin-left:8px;">${esc(s.subtitle)}</span>` : ''}
              <div style="margin-top:4px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:0.74rem;color:var(--text-muted);">
                <span><strong>${count}</strong> product${count === 1 ? '' : 's'}</span>
                ${visBadge} ${pcBadge} ${mobBadge}
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-outline btn-sm" data-hl-up="${idx}" ${idx === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="btn btn-outline btn-sm" data-hl-down="${idx}" ${idx === highlightedSections.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" class="btn btn-outline btn-sm" data-hl-toggle="${idx}">${s.is_active !== false ? 'Hide' : 'Show'}</button>
              <button type="button" class="btn btn-outline btn-sm" data-hl-edit="${idx}">Edit</button>
              <button type="button" class="btn btn-danger btn-sm" data-hl-del="${idx}">Delete</button>
            </div>
          </div>`;
      }).join('');

      box.querySelectorAll('[data-hl-up]').forEach((b) => b.onclick = async () => {
        const i = Number(b.dataset.hlUp);
        if (i <= 0) return;
        [highlightedSections[i - 1], highlightedSections[i]] = [highlightedSections[i], highlightedSections[i - 1]];
        if (await saveHighlightedSections()) { toast('Section order updated.'); drawHighlightedSections(); }
      });
      box.querySelectorAll('[data-hl-down]').forEach((b) => b.onclick = async () => {
        const i = Number(b.dataset.hlDown);
        if (i >= highlightedSections.length - 1) return;
        [highlightedSections[i], highlightedSections[i + 1]] = [highlightedSections[i + 1], highlightedSections[i]];
        if (await saveHighlightedSections()) { toast('Section order updated.'); drawHighlightedSections(); }
      });
      box.querySelectorAll('[data-hl-toggle]').forEach((b) => b.onclick = async () => {
        const i = Number(b.dataset.hlToggle);
        highlightedSections[i].is_active = highlightedSections[i].is_active === false;
        if (await saveHighlightedSections()) { toast('Section visibility updated.'); drawHighlightedSections(); }
      });
      box.querySelectorAll('[data-hl-edit]').forEach((b) => b.onclick = () => openHighlightedSectionModal(Number(b.dataset.hlEdit)));
      box.querySelectorAll('[data-hl-del]').forEach((b) => b.onclick = async () => {
        const i = Number(b.dataset.hlDel);
        if (!confirm(`Delete section "${highlightedSections[i].title}"? Your products will NOT be deleted.`)) return;
        highlightedSections.splice(i, 1);
        if (await saveHighlightedSections()) { toast('Highlighted section deleted.'); drawHighlightedSections(); }
      });
    };

    const openHighlightedSectionModal = (editIdx = null) => {
      const existing = editIdx !== null ? highlightedSections[editIdx] : null;
      const selectedIds = new Set((existing?.product_ids || []).map(String));
      const publishable = cachedProducts.filter((p) => p.status !== 'archived');

      openModal(existing ? `Edit Section: ${existing.title}` : 'New Highlighted Section', `
        <div class="field">
          <label>Section Heading *</label>
          <input id="hlTitle" class="input" placeholder="e.g. Trending Now, Best Sellers, Festive Picks" value="${esc(existing?.title || '')}" />
        </div>
        <div class="field">
          <label>Short Subtitle (optional)</label>
          <input id="hlSubtitle" class="input" placeholder="e.g. Handpicked favourites from Erode" value="${esc(existing?.subtitle || '')}" />
        </div>
        <div style="display:flex;gap:18px;flex-wrap:wrap;margin:10px 0 14px;font-size:0.84rem;">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" id="hlShowDesktop" ${existing?.show_desktop !== false ? 'checked' : ''} /> Show on PC (4-column grid)</label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" id="hlShowMobile" ${existing?.show_mobile !== false ? 'checked' : ''} /> Show on Mobile (swipe carousel)</label>
        </div>
        <div class="field">
          <label style="display:flex;justify-content:space-between;align-items:center;">
            <span>Select Existing Products</span>
            <span id="hlSelectedCount" style="color:var(--text-muted);font-weight:600;">${selectedIds.size} selected</span>
          </label>
          <input id="hlProdSearch" class="input" placeholder="Search products by name or SKU…" style="margin-bottom:8px;" />
          <div id="hlProdPicker" style="max-height:280px;overflow-y:auto;border:1px solid var(--border-subtle);border-radius:8px;padding:6px;"></div>
        </div>
        <div class="toolbar" style="justify-content:flex-end;margin-top:14px;">
          <button type="button" class="btn btn-outline" id="hlCancelBtn">Cancel</button>
          <button type="button" class="btn btn-primary" id="hlSaveBtn">${existing ? 'Save Changes' : 'Create Section'}</button>
        </div>
      `);

      const renderPicker = (q = '') => {
        const list = publishable.filter((p) => !q || String(p.name || '').toLowerCase().includes(q) || String(p.sku || '').toLowerCase().includes(q));
        $('hlProdPicker').innerHTML = list.length ? list.map((p) => {
          const imgs = (p.product_images || []).slice().sort((a, b) => (a.position || 0) - (b.position || 0));
          const thumb = imgs.find((i) => i.is_primary)?.image_url || imgs[0]?.image_url || '';
          const price = p.sale_price_paise && p.sale_price_paise > 0 && p.sale_price_paise < p.regular_price_paise ? p.sale_price_paise : p.regular_price_paise;
          const checked = selectedIds.has(String(p.id)) ? 'checked' : '';
          return `
            <label style="display:flex;align-items:center;gap:10px;padding:7px 8px;border-bottom:1px solid var(--border-subtle);cursor:pointer;">
              <input type="checkbox" data-hl-pid="${esc(p.id)}" ${checked} />
              ${thumb ? `<img src="${esc(thumb)}" alt="" style="width:34px;height:44px;object-fit:cover;border-radius:4px;border:1px solid var(--border-subtle);" />` : '<div style="width:34px;height:44px;background:var(--bg-pedestal);border-radius:4px;"></div>'}
              <div style="flex:1;min-width:0;">
                <div style="font-size:0.84rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.name)}</div>
                <div style="font-size:0.74rem;color:var(--text-muted);">${inr(price || 0)} · ${p.status === 'published' ? 'Published' : esc(p.status)}</div>
              </div>
            </label>`;
        }).join('') : '<div style="padding:12px;text-align:center;color:var(--text-muted);font-size:0.8rem;">No matching products.</div>';

        $('hlProdPicker').querySelectorAll('[data-hl-pid]').forEach((chk) => {
          chk.onchange = () => {
            const id = String(chk.dataset.hlPid);
            if (chk.checked) selectedIds.add(id); else selectedIds.delete(id);
            $('hlSelectedCount').textContent = `${selectedIds.size} selected`;
          };
        });
      };

      $('hlProdSearch').oninput = (e) => renderPicker(e.target.value.trim().toLowerCase());
      $('hlCancelBtn').onclick = () => closeModal();
      $('hlSaveBtn').onclick = async () => {
        const title = $('hlTitle').value.trim();
        if (!title) { toast('Please enter a section heading.'); return; }
        if (selectedIds.size === 0) { toast('Please select at least 1 product.'); return; }
        const record = {
          id: existing?.id || `hl_${Date.now().toString(36)}`,
          ...(existing?.is_trending_picks ? { is_trending_picks: true } : {}),
          title,
          subtitle: $('hlSubtitle').value.trim(),
          product_ids: Array.from(selectedIds),
          show_desktop: $('hlShowDesktop').checked,
          show_mobile: $('hlShowMobile').checked,
          is_active: existing ? existing.is_active !== false : true,
          sort_order: existing ? (existing.sort_order ?? 0) : highlightedSections.length,
        };
        if (existing) highlightedSections[editIdx] = record;
        else highlightedSections.push(record);
        if (await saveHighlightedSections()) {
          toast(`Section "${title}" saved and live on storefront.`);
          closeModal();
          drawHighlightedSections();
        }
      };
      renderPicker('');
    };

    const editTpBtn = $('editTrendingPicksBtn');
    if (editTpBtn) editTpBtn.onclick = () => {
      let tpIdx = highlightedSections.findIndex((s) =>
        s && (s.is_trending_picks === true || s.id === 'hl_trending_picks' || String(s.title || '').trim().toLowerCase() === 'trending picks')
      );
      if (tpIdx === -1) {
        highlightedSections.push({
          id: 'hl_trending_picks',
          is_trending_picks: true,
          title: 'Trending Picks',
          subtitle: '',
          product_ids: cachedProducts.filter((p) => p.status === 'published').slice(0, 6).map((p) => String(p.id)),
          show_desktop: false,
          show_mobile: true,
          is_active: true,
          sort_order: highlightedSections.length,
        });
        tpIdx = highlightedSections.length - 1;
      }
      openHighlightedSectionModal(tpIdx);
    };
    const addHlBtn = $('addHighlightSectionBtn');
    if (addHlBtn) addHlBtn.onclick = () => openHighlightedSectionModal(null);

    const drawRelevantGroups = () => {
      const box = $('relGroupsList');
      if (!box) return;
      if (!relevantGroups.length) {
        box.innerHTML = '<div style="font-size:0.82rem;color:var(--text-muted);padding:6px 0;">No relevant groups yet. Click <strong>+ New Relevant Group</strong> to link products together (opening any product in the group shows the rest of them).</div>';
        return;
      }
      box.innerHTML = relevantGroups.map((g, idx) => {
        const pids = Array.isArray(g.product_ids) ? g.product_ids.map(String) : [];
        const matched = pids
          .map((pid) => cachedProducts.find((cp) => String(cp.id) === pid || String(cp.slug || '') === pid))
          .filter(Boolean);
        const count = pids.length;
        const pcBadge = g.show_desktop !== false ? '<span class="badge badge-ok">PC</span>' : '<span class="badge">PC Off</span>';
        const mobBadge = g.show_mobile !== false ? '<span class="badge badge-ok">Mobile</span>' : '<span class="badge">Mobile Off</span>';
        const visBadge = g.is_active !== false ? '<span class="badge badge-ok">Live</span>' : '<span class="badge badge-warn">Hidden</span>';
        const thumbStrip = matched.slice(0, 6).map((mp) => {
          const imgs = (mp.product_images || []).slice().sort((a, b) => (a.position || 0) - (b.position || 0));
          const thumb = imgs.find((i) => i.is_primary)?.image_url || imgs[0]?.image_url || '';
          return thumb
            ? `<img src="${esc(thumb)}" title="${esc(mp.name)}" alt="${esc(mp.name)}" style="width:28px;height:36px;object-fit:cover;border-radius:4px;border:1px solid var(--border-subtle);background:#fff;" />`
            : `<div title="${esc(mp.name)}" style="width:28px;height:36px;border-radius:4px;border:1px solid var(--border-subtle);background:var(--bg-pedestal);display:inline-flex;align-items:center;justify-content:center;font-size:9px;color:var(--text-muted);">${esc((mp.name || '?')[0])}</div>`;
        }).join('') + (matched.length > 6 ? `<span style="font-size:0.72rem;color:var(--text-muted);padding-left:2px;">+${matched.length - 6}</span>` : '');
        return `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 14px;border:1px solid var(--border-subtle);border-radius:10px;margin-bottom:8px;background:#fff;">
            <div style="min-width:220px;flex:1;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong style="font-size:0.92rem;">${esc(g.title)}</strong>
                ${visBadge} ${pcBadge} ${mobBadge}
              </div>
              ${g.subtitle ? `<div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px;">${esc(g.subtitle)}</div>` : ''}
              <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                ${thumbStrip}
                <span style="font-size:0.74rem;color:var(--text-muted);margin-left:4px;"><strong>${count}</strong> linked product${count === 1 ? '' : 's'} (mutual cross-link)</span>
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-outline btn-sm" data-rg-up="${idx}" ${idx === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="btn btn-outline btn-sm" data-rg-down="${idx}" ${idx === relevantGroups.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" class="btn btn-outline btn-sm" data-rg-toggle="${idx}">${g.is_active !== false ? 'Hide' : 'Show'}</button>
              <button type="button" class="btn btn-outline btn-sm" data-rg-edit="${idx}">Edit</button>
              <button type="button" class="btn btn-danger btn-sm" data-rg-del="${idx}">Delete</button>
            </div>
          </div>`;
      }).join('');

      box.querySelectorAll('[data-rg-up]').forEach((b) => b.onclick = async () => {
        const i = Number(b.dataset.rgUp);
        if (i <= 0) return;
        [relevantGroups[i - 1], relevantGroups[i]] = [relevantGroups[i], relevantGroups[i - 1]];
        if (await saveHighlightedSections()) { toast('Group order updated.'); drawRelevantGroups(); }
      });
      box.querySelectorAll('[data-rg-down]').forEach((b) => b.onclick = async () => {
        const i = Number(b.dataset.rgDown);
        if (i >= relevantGroups.length - 1) return;
        [relevantGroups[i], relevantGroups[i + 1]] = [relevantGroups[i + 1], relevantGroups[i]];
        if (await saveHighlightedSections()) { toast('Group order updated.'); drawRelevantGroups(); }
      });
      box.querySelectorAll('[data-rg-toggle]').forEach((b) => b.onclick = async () => {
        const i = Number(b.dataset.rgToggle);
        relevantGroups[i].is_active = relevantGroups[i].is_active === false;
        if (await saveHighlightedSections()) { toast('Group visibility updated.'); drawRelevantGroups(); }
      });
      box.querySelectorAll('[data-rg-edit]').forEach((b) => b.onclick = () => openRelevantGroupModal(Number(b.dataset.rgEdit)));
      box.querySelectorAll('[data-rg-del]').forEach((b) => b.onclick = async () => {
        const i = Number(b.dataset.rgDel);
        if (!confirm(`Delete relevant group "${relevantGroups[i].title}"? Your products will NOT be deleted.`)) return;
        relevantGroups.splice(i, 1);
        if (await saveHighlightedSections()) { toast('Relevant group deleted.'); drawRelevantGroups(); }
      });
    };

    const openRelevantGroupModal = (editIdx = null) => {
      const existing = editIdx !== null ? relevantGroups[editIdx] : null;
      const selectedIds = new Set((existing?.product_ids || []).map(String));
      const publishable = cachedProducts.filter((p) => p.status !== 'archived');

      openModal(existing ? `Edit Relevant Group: ${existing.title}` : 'New Relevant Group', `
        <div class="field">
          <label>Section Name *</label>
          <input id="rgTitle" class="input" placeholder="e.g. Relevant, You May Also Like, Similar Shirts" value="${esc(existing?.title || 'Relevant')}" />
        </div>
        <div class="field">
          <label>Short Subtitle (optional)</label>
          <input id="rgSubtitle" class="input" placeholder="e.g. Matching pieces from this collection" value="${esc(existing?.subtitle || '')}" />
        </div>
        <div style="display:flex;gap:18px;flex-wrap:wrap;margin:10px 0 14px;font-size:0.84rem;">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" id="rgShowDesktop" ${existing?.show_desktop !== false ? 'checked' : ''} /> Show on PC product page</label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" id="rgShowMobile" ${existing?.show_mobile !== false ? 'checked' : ''} /> Show on Mobile product page</label>
        </div>
        <div class="field">
          <label style="display:flex;justify-content:space-between;align-items:center;">
            <span>Select Products in This Group (pick 2+)</span>
            <span id="rgSelectedCount" style="color:var(--text-muted);font-weight:600;">${selectedIds.size} selected</span>
          </label>
          <div style="font-size:0.74rem;color:var(--text-muted);margin-bottom:6px;">Mutual linking: when a shopper opens any selected product, all other products in this group show up automatically.</div>
          <input id="rgProdSearch" class="input" placeholder="Search products by name or SKU…" style="margin-bottom:8px;" />
          <div id="rgProdPicker" style="max-height:280px;overflow-y:auto;border:1px solid var(--border-subtle);border-radius:8px;padding:6px;"></div>
        </div>
        <div class="toolbar" style="justify-content:flex-end;margin-top:14px;">
          <button type="button" class="btn btn-outline" id="rgCancelBtn">Cancel</button>
          <button type="button" class="btn btn-primary" id="rgSaveBtn">${existing ? 'Save Changes' : 'Create Relevant Group'}</button>
        </div>
      `);

      const renderPicker = (q = '') => {
        const list = publishable.filter((p) => !q || String(p.name || '').toLowerCase().includes(q) || String(p.sku || '').toLowerCase().includes(q));
        $('rgProdPicker').innerHTML = list.length ? list.map((p) => {
          const imgs = (p.product_images || []).slice().sort((a, b) => (a.position || 0) - (b.position || 0));
          const thumb = imgs.find((i) => i.is_primary)?.image_url || imgs[0]?.image_url || '';
          const price = p.sale_price_paise && p.sale_price_paise > 0 && p.sale_price_paise < p.regular_price_paise ? p.sale_price_paise : p.regular_price_paise;
          const checked = selectedIds.has(String(p.id)) ? 'checked' : '';
          return `
            <label style="display:flex;align-items:center;gap:10px;padding:7px 8px;border-bottom:1px solid var(--border-subtle);cursor:pointer;">
              <input type="checkbox" data-rg-pid="${esc(p.id)}" ${checked} />
              ${thumb ? `<img src="${esc(thumb)}" alt="" style="width:34px;height:44px;object-fit:cover;border-radius:4px;border:1px solid var(--border-subtle);" />` : '<div style="width:34px;height:44px;background:var(--bg-pedestal);border-radius:4px;"></div>'}
              <div style="flex:1;min-width:0;">
                <div style="font-size:0.84rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.name)}</div>
                <div style="font-size:0.74rem;color:var(--text-muted);">${inr(price || 0)} · ${p.status === 'published' ? 'Published' : esc(p.status)}</div>
              </div>
            </label>`;
        }).join('') : '<div style="padding:12px;text-align:center;color:var(--text-muted);font-size:0.8rem;">No matching products.</div>';

        $('rgProdPicker').querySelectorAll('[data-rg-pid]').forEach((chk) => {
          chk.onchange = () => {
            const id = String(chk.dataset.rgPid);
            if (chk.checked) selectedIds.add(id); else selectedIds.delete(id);
            $('rgSelectedCount').textContent = `${selectedIds.size} selected`;
          };
        });
      };

      $('rgProdSearch').oninput = (e) => renderPicker(e.target.value.trim().toLowerCase());
      $('rgCancelBtn').onclick = () => closeModal();
      $('rgSaveBtn').onclick = async () => {
        const title = $('rgTitle').value.trim();
        if (!title) { toast('Please enter a section name.'); return; }
        if (selectedIds.size < 2) { toast('Please select at least 2 products so they can link to each other.'); return; }
        const record = {
          id: existing?.id || `rg_${Date.now().toString(36)}`,
          title,
          subtitle: $('rgSubtitle').value.trim(),
          product_ids: Array.from(selectedIds),
          show_desktop: $('rgShowDesktop').checked,
          show_mobile: $('rgShowMobile').checked,
          is_active: existing ? existing.is_active !== false : true,
          sort_order: existing ? (existing.sort_order ?? 0) : relevantGroups.length,
        };
        if (existing) relevantGroups[editIdx] = record;
        else relevantGroups.push(record);
        if (await saveHighlightedSections()) {
          toast(`Relevant group "${title}" saved and live on product pages.`);
          closeModal();
          drawRelevantGroups();
        }
      };
      renderPicker('');
    };

    const addRgBtn = $('addRelevantGroupBtn');
    if (addRgBtn) addRgBtn.onclick = () => openRelevantGroupModal(null);
    drawRelevantGroups();
    drawHighlightedSections();
  }

  async function duplicateProduct(productId) {
    const src = cachedProducts.find((p) => p.id === productId);
    if (!src) return;
    const suffix = Math.floor(100 + Math.random() * 899);
    const { data: created, error } = await sb.from('products').insert({
      sku: `${src.sku}-COPY${suffix}`,
      slug: `${src.slug}-copy-${suffix}`,
      name: `${src.name} (Copy)`,
      description: src.description,
      category_id: src.category_id,
      brand: src.brand,
      gender: src.gender,
      tags: src.tags,
      status: 'draft',
      regular_price_paise: src.regular_price_paise,
      sale_price_paise: src.sale_price_paise,
      fabric: src.fabric,
      material: src.material,
      weave: src.weave,
      gsm: src.gsm,
      fit_type: src.fit_type,
      care_instructions: src.care_instructions,
      country_of_origin: src.country_of_origin,
    }).select().single();
    if (error) { toast(error.message); return; }
    toast('Duplicated as Draft.');
    renderProductsTab();
  }

  function openProductEditor(productId) {
    const p = productId ? cachedProducts.find((x) => x.id === productId) : null;
    const costRow = Array.isArray(p?.product_costs) ? p.product_costs[0] : p?.product_costs;
    const removedVariantIds = new Set();
    const variantsState = p?.product_variants
      ? p.product_variants.map((v) => ({
          id: v.id, sku: v.sku, color_name: v.color_name, color_hex: v.color_hex,
          size: v.size, stock_quantity: v.stock_quantity, low_stock_threshold: v.low_stock_threshold,
          is_available: v.is_available,
        }))
      : [
          { color_name: 'Ivory', color_hex: '#F3EFE6', size: 'S', stock_quantity: 5, low_stock_threshold: 3, is_available: true, sku: '' },
          { color_name: 'Ivory', color_hex: '#F3EFE6', size: 'M', stock_quantity: 10, low_stock_threshold: 3, is_available: true, sku: '' },
          { color_name: 'Ivory', color_hex: '#F3EFE6', size: 'L', stock_quantity: 10, low_stock_threshold: 3, is_available: true, sku: '' },
        ];
    const imagesState = p?.product_images
      ? [...p.product_images].sort((a, b) => a.position - b.position)
      : [];

    const html = `
      <form id="prodForm">
        <h3 style="font-family:var(--font-display);margin:0 0 12px;">A. Basic Information</h3>
        <div class="grid-2">
          <div class="field"><label>Product Name *</label><input id="pfName" class="input" required value="${esc(p?.name || '')}" /></div>
          <div class="field"><label>Product SKU *</label><input id="pfSku" class="input" required value="${esc(p?.sku || '')}" placeholder="VEL-SHIRT-011" /></div>
        </div>
        <div class="field"><label>Description</label><textarea id="pfDesc" class="textarea">${esc(p?.description || '')}</textarea></div>
        <div class="grid-3">
          <div class="field"><label>Category</label>
            <select id="pfCat" class="select">
              ${cachedCategories.map((c) => `<option value="${c.id}" ${p?.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Subcategory</label><input id="pfSubcat" class="input" value="${esc(p?.subcategory || '')}" placeholder="Oxford, Linen, Chinos" /></div>
          <div class="field"><label>Gender</label>
            <select id="pfGender" class="select">
              ${['Men', 'Women', 'Unisex'].map((g) => `<option value="${g}" ${p?.gender === g ? 'selected' : ''}>${g}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="grid-3">
          <div class="field"><label>Brand</label><input id="pfBrand" class="input" value="${esc(p?.brand || 'VÉLORA')}" /></div>
          <div class="field"><label>Tags (comma separated)</label><input id="pfTags" class="input" value="${esc((p?.tags || []).join(', '))}" placeholder="shirts, linen, formal" /></div>
          <div class="field"><label>Status</label>
            <select id="pfStatus" class="select">
              ${['draft', 'published', 'scheduled', 'archived'].map((s) => `<option value="${s}" ${p?.status === s ? 'selected' : ''}>${s.toUpperCase()}</option>`).join('')}
            </select>
          </div>
        </div>
        <label style="display:inline-flex;gap:8px;align-items:center;font-size:0.84rem;margin-bottom:18px;">
          <input type="checkbox" id="pfFeatured" ${p?.is_featured ? 'checked' : ''} /> Featured Product on Homepage
        </label>

        <h3 style="font-family:var(--font-display);margin:14px 0 10px;border-top:1px solid var(--border-subtle);padding-top:14px;">B. Product Colours &amp; Photos per Colour</h3>
        <div style="background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:8px;padding:12px;margin-bottom:12px;">
          <div style="font-size:0.78rem;font-weight:600;margin-bottom:8px;">1. Add Colours for this Product</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
            <input id="pfNewColName" class="input" style="width:160px;min-height:34px;" placeholder="e.g. Navy Blue" />
            <input id="pfNewColHex" type="color" value="#1D2B44" style="width:42px;height:34px;border:1px solid var(--border-subtle);border-radius:4px;cursor:pointer;" />
            <button type="button" id="pfAddColorQuickBtn" class="btn btn-outline btn-sm">+ Add Colour (+ S/M/L/XL)</button>
          </div>
          <div id="pfColorChips" style="display:flex;gap:8px;flex-wrap:wrap;"></div>
        </div>
        <div style="font-size:0.78rem;font-weight:600;margin-bottom:6px;">2. Upload Photos for Selected Colour</div>
        <div class="toolbar" style="margin-bottom:8px;gap:8px;flex-wrap:wrap;">
          <select id="pfUploadColor" class="select" style="width:170px;min-height:34px;"></select>
          <input type="file" id="pfImgUpload" accept="image/jpeg,image/png,image/webp,image/avif" multiple class="input" style="width:auto;" />
          <span style="font-size:0.75rem;color:var(--text-muted);">Max 5 MB/photo · Linked to the colour you pick</span>
        </div>
        <div id="pfImageList" class="image-list"></div>

        <h3 style="font-family:var(--font-display);margin:18px 0 10px;border-top:1px solid var(--border-subtle);padding-top:14px;">C. Pricing (₹ INR)</h3>
        <div class="grid-3">
          <div class="field"><label>Regular Price (₹) *</label><input id="pfRegPrice" type="number" min="0" step="1" class="input" required value="${p ? Math.round(p.regular_price_paise / 100) : ''}" /></div>
          <div class="field"><label>Sale Price (₹, optional)</label><input id="pfSalePrice" type="number" min="0" step="1" class="input" value="${p?.sale_price_paise ? Math.round(p.sale_price_paise / 100) : ''}" /></div>
          <div class="field"><label>Discount % (Auto)</label><input id="pfDiscPct" class="input" readonly value="${p?.discount_pct || 0}%" style="background:var(--bg-surface);" /></div>
        </div>
        <div class="grid-3">
          <div class="field"><label>Cost Price (₹ Admin-Only)</label><input id="pfCost" type="number" min="0" step="1" class="input" value="${costRow ? Math.round(costRow.cost_price_paise / 100) : ''}" /></div>
          <div class="field"><label>Packing Pay (₹ Admin-Only)</label><input id="pfPack" type="number" min="0" step="1" class="input" value="${costRow ? Math.round(costRow.packing_pay_paise / 100) : 35}" /></div>
          <div class="field"><label>Tax Rate (%)</label><input id="pfTax" type="number" step="0.5" class="input" value="${p?.tax_rate_pct ?? 5}" /></div>
          <div class="field"><label>HSN Code (auto-filled if blank)</label><input id="pfHsn" class="input" placeholder="6205 / 6203 / 6109" value="${esc(p?.hsn_code || '')}" /></div>
        </div>

        <h3 style="font-family:var(--font-display);margin:18px 0 10px;border-top:1px solid var(--border-subtle);padding-top:14px;">D. Dynamic Size &amp; Colour Variant Matrix</h3>
        <div class="table-wrap" style="margin-bottom:10px;">
          <table>
            <thead><tr><th>Colour</th><th>Hex</th><th>Size</th><th>Stock Qty</th><th>Low Alert</th><th>Avail</th><th></th></tr></thead>
            <tbody id="pfVarRows"></tbody>
          </table>
        </div>
        <button type="button" id="pfAddVarBtn" class="btn btn-outline btn-sm">+ Add Size / Colour Row</button>

        <h3 style="font-family:var(--font-display);margin:18px 0 10px;border-top:1px solid var(--border-subtle);padding-top:14px;">E. Garment Specifications</h3>
        <div class="grid-3">
          <div class="field"><label>Fabric</label><input id="pfFabric" class="input" value="${esc(p?.fabric || '')}" /></div>
          <div class="field"><label>Material Composition</label><input id="pfMaterial" class="input" value="${esc(p?.material || '')}" /></div>
          <div class="field"><label>Fit Type</label><input id="pfFit" class="input" value="${esc(p?.fit_type || '')}" /></div>
          <div class="field"><label>Sleeve Type</label><input id="pfSleeve" class="input" value="${esc(p?.sleeve_type || '')}" /></div>
          <div class="field"><label>Neck / Collar Type</label><input id="pfNeck" class="input" value="${esc(p?.neck_type || '')}" /></div>
          <div class="field"><label>Pattern / Weave</label><input id="pfPattern" class="input" value="${esc(p?.pattern || p?.weave || '')}" /></div>
          <div class="field"><label>GSM Weight</label><input id="pfGsm" class="input" value="${esc(p?.gsm || '')}" /></div>
          <div class="field"><label>Country of Origin</label><input id="pfOrigin" class="input" value="${esc(p?.country_of_origin || 'India')}" /></div>
          <div class="field"><label>Return Eligible</label>
            <select id="pfReturn" class="select">
              <option value="true" ${p?.return_eligible !== false ? 'selected' : ''}>Yes (Size Exchange)</option>
              <option value="false" ${p?.return_eligible === false ? 'selected' : ''}>Non-returnable</option>
            </select>
          </div>
        </div>
        <div class="field"><label>Care Instructions</label><textarea id="pfCare" class="textarea">${esc(p?.care_instructions || '')}</textarea></div>
      </form>
    `;

    openModal(
      p ? `Edit Product — ${p.name}` : 'Add New Product (No-Code Form)',
      html,
      `<button class="btn btn-outline" type="button" id="mCancelBtn">Cancel</button>
       <button class="btn btn-outline" type="button" id="mSaveDraftBtn">Save Draft</button>
       <button class="btn btn-primary" type="button" id="mPublishBtn">Save &amp; Publish</button>`
    );

    // Live auto discount %
    const recalcDisc = () => {
      const reg = Number($('pfRegPrice').value) || 0;
      const sale = Number($('pfSalePrice').value) || 0;
      $('pfDiscPct').value = sale > 0 && sale < reg ? `${(((reg - sale) / reg) * 100).toFixed(1)}%` : '0%';
    };
    $('pfRegPrice').oninput = recalcDisc;
    $('pfSalePrice').oninput = recalcDisc;

    // Derive unique colours from variantsState + imagesState
    const getColorList = () => {
      const map = new Map();
      variantsState.forEach((v) => {
        const cn = (v.color_name || '').trim();
        if (cn && !map.has(cn.toLowerCase())) map.set(cn.toLowerCase(), { name: cn, hex: v.color_hex || '#111110' });
      });
      imagesState.forEach((im) => {
        const cn = (im.color_name || '').trim();
        if (cn && !map.has(cn.toLowerCase())) map.set(cn.toLowerCase(), { name: cn, hex: '#868076' });
      });
      return Array.from(map.values());
    };

    // Active colour tab filter: '__ALL__' | '' (General) | exact color name
    let activeColorTab = getColorList()[0]?.name || '__ALL__';

    const drawColorControls = () => {
      const colors = getColorList();
      if (activeColorTab !== '__ALL__' && activeColorTab !== '' && !colors.some((c) => c.name.toLowerCase() === activeColorTab.toLowerCase())) {
        activeColorTab = colors[0]?.name || '__ALL__';
      }
      const chipsEl = $('pfColorChips');
      if (chipsEl) {
        const tabStyle = (active) => active
          ? 'display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:99px;border:1.5px solid #111110;background:#111110;color:#FAF8F4;font-size:0.75rem;font-weight:600;cursor:pointer;'
          : 'display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:99px;border:1px solid var(--border-subtle);background:#fff;color:var(--text-primary);font-size:0.75rem;font-weight:600;cursor:pointer;';
        const generalCount = imagesState.filter((im) => !(im.color_name || '').trim()).length;
        chipsEl.innerHTML =
          colors.map((c) => {
            const cnt = imagesState.filter((im) => (im.color_name || '').toLowerCase() === c.name.toLowerCase()).length;
            const isAct = activeColorTab.toLowerCase() === c.name.toLowerCase();
            return `<button type="button" data-color-tab="${esc(c.name)}" style="${tabStyle(isAct)}">
              <span style="width:11px;height:11px;border-radius:50%;background:${esc(c.hex)};border:1px solid rgba(255,255,255,0.5);"></span>
              ${esc(c.name)} (${cnt})
            </button>`;
          }).join('') +
          `<button type="button" data-color-tab="" style="${tabStyle(activeColorTab === '')}">All Colours (${generalCount})</button>` +
          `<button type="button" data-color-tab="__ALL__" style="${tabStyle(activeColorTab === '__ALL__')}">All Photos (${imagesState.length})</button>`;

        chipsEl.querySelectorAll('[data-color-tab]').forEach((btn) => {
          btn.onclick = () => {
            activeColorTab = btn.dataset.colorTab;
            if ($('pfUploadColor') && activeColorTab !== '__ALL__') $('pfUploadColor').value = activeColorTab;
            drawImages();
          };
        });
      }
      const sel = $('pfUploadColor');
      if (sel) {
        sel.innerHTML = `<option value="">All / General</option>` + colors.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
        if (activeColorTab !== '__ALL__') {
          const match = colors.find((c) => c.name.toLowerCase() === activeColorTab.toLowerCase());
          sel.value = match ? match.name : '';
        } else if (colors.length) {
          sel.value = colors[0].name;
        }
      }
    };

    // Images renderer filtered by active colour tab (unlimited images per colour)
    const drawImages = () => {
      const colors = getColorList();
      drawColorControls();
      const visible = imagesState
        .map((img, idx) => ({ img, idx }))
        .filter(({ img }) => {
          if (activeColorTab === '__ALL__') return true;
          if (activeColorTab === '') return !(img.color_name || '').trim();
          return (img.color_name || '').trim().toLowerCase() === activeColorTab.toLowerCase();
        });

      const emptyLabel = activeColorTab === '__ALL__'
        ? 'No photographs uploaded yet. Pick a colour above and upload as many photos as you need.'
        : (activeColorTab === ''
          ? 'No general (All Colours) photos yet. Use the upload button above to add shared photos.'
          : `No photos for ${activeColorTab} yet. Upload as many photos as you want for ${activeColorTab} above.`);

      $('pfImageList').innerHTML = visible.length ? visible.map(({ img, idx: i }, pos) => `
        <div class="img-item">
          <img src="${esc(img.image_url)}" alt="${esc(img.image_name)}" />
          <input class="input" data-img-name="${i}" value="${esc(img.image_name || `View ${pos + 1}`)}" placeholder="Image label" style="min-height:30px;font-size:0.74rem;" />
          <select class="select" data-img-col="${i}" style="min-height:28px;font-size:0.72rem;margin-top:4px;">
            <option value="">All Colours</option>
            ${colors.map((c) => `<option value="${esc(c.name)}" ${(img.color_name || '').toLowerCase() === c.name.toLowerCase() ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.7rem;margin-top:4px;">
            <label><input type="radio" name="primaryImg" ${img.is_primary ? 'checked' : ''} data-img-prim="${i}" /> Main</label>
            <div style="display:flex;gap:4px;">
              <button type="button" data-img-up="${i}" title="Move left" ${pos === 0 ? 'disabled' : ''}>←</button>
              <button type="button" data-img-dn="${i}" title="Move right" ${pos === visible.length - 1 ? 'disabled' : ''}>→</button>
              <button type="button" data-img-del="${i}" style="color:var(--err);" title="Remove photo">×</button>
            </div>
          </div>
        </div>
      `).join('') : `<div class="empty-box" style="padding:18px;">${esc(emptyLabel)}</div>`;

      $('pfImageList').querySelectorAll('[data-img-name]').forEach((el) => el.oninput = () => imagesState[el.dataset.imgName].image_name = el.value);
      $('pfImageList').querySelectorAll('[data-img-col]').forEach((el) => el.onchange = () => {
        imagesState[el.dataset.imgCol].color_name = el.value || null;
        drawImages();
      });
      $('pfImageList').querySelectorAll('[data-img-prim]').forEach((el) => el.onchange = () => {
        imagesState.forEach((im, idx) => im.is_primary = idx === Number(el.dataset.imgPrim));
      });
      $('pfImageList').querySelectorAll('[data-img-up]').forEach((el) => el.onclick = () => {
        const i = Number(el.dataset.imgUp);
        const visPos = visible.findIndex((v) => v.idx === i);
        if (visPos > 0) {
          const prevIdx = visible[visPos - 1].idx;
          [imagesState[prevIdx], imagesState[i]] = [imagesState[i], imagesState[prevIdx]];
          drawImages();
        }
      });
      $('pfImageList').querySelectorAll('[data-img-dn]').forEach((el) => el.onclick = () => {
        const i = Number(el.dataset.imgDn);
        const visPos = visible.findIndex((v) => v.idx === i);
        if (visPos >= 0 && visPos < visible.length - 1) {
          const nextIdx = visible[visPos + 1].idx;
          [imagesState[nextIdx], imagesState[i]] = [imagesState[i], imagesState[nextIdx]];
          drawImages();
        }
      });
      $('pfImageList').querySelectorAll('[data-img-del]').forEach((el) => el.onclick = () => {
        imagesState.splice(Number(el.dataset.imgDel), 1);
        if (imagesState.length && !imagesState.some((im) => im.is_primary)) imagesState[0].is_primary = true;
        drawImages();
      });
    };
    drawImages();

    const addColBtn = $('pfAddColorQuickBtn');
    if (addColBtn) addColBtn.onclick = () => {
      const cName = ($('pfNewColName').value || '').trim();
      const cHex = $('pfNewColHex').value || '#111110';
      if (!cName) { toast('Enter a colour name first (e.g. Navy Blue).'); return; }
      ['S', 'M', 'L', 'XL'].forEach((sz) => {
        const exists = variantsState.some((v) => (v.color_name || '').toLowerCase() === cName.toLowerCase() && v.size === sz);
        if (!exists) variantsState.push({ color_name: cName, color_hex: cHex, size: sz, stock_quantity: 10, low_stock_threshold: 3, is_available: true, sku: '' });
      });
      $('pfNewColName').value = '';
      activeColorTab = cName;
      drawVariants();
      drawImages();
      if ($('pfUploadColor')) $('pfUploadColor').value = cName;
      toast(`Added ${cName} with S/M/L/XL sizes. Now upload as many photos as you want for ${cName}!`, 'success');
    };

    $('pfImgUpload').onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      const targetColor = ($('pfUploadColor')?.value || '').trim() || null;
      let added = 0;
      for (const file of files) {
        if (file.size > 5 * 1024 * 1024) { toast(`${file.name} exceeds 5 MB limit.`); continue; }
        const path = `products/${Date.now()}-${added}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        const { error: upErr } = await sb.storage.from('product-images').upload(path, file, { upsert: false });
        if (upErr) { toast(`Upload failed: ${upErr.message}`); continue; }
        const { data: pub } = sb.storage.from('product-images').getPublicUrl(path);
        const colCount = imagesState.filter((im) => (im.color_name || '').toLowerCase() === (targetColor || '').toLowerCase()).length;
        imagesState.push({
          storage_path: path,
          image_url: pub.publicUrl,
          color_name: targetColor,
          image_name: targetColor ? `${targetColor} — View ${colCount + 1}` : `Photo ${imagesState.length + 1}`,
          position: imagesState.length,
          is_primary: imagesState.length === 0,
        });
        added++;
      }
      e.target.value = '';
      if (added > 0) {
        activeColorTab = targetColor || '';
        toast(`Uploaded ${added} photo${added === 1 ? '' : 's'}${targetColor ? ` for ${targetColor}` : ''}. Click Save & Publish to apply!`, 'success');
      }
      drawImages();
    };

    // Variants matrix
    const drawVariants = () => {
      $('pfVarRows').innerHTML = variantsState.map((v, i) => `
        <tr>
          <td><input class="input" data-v-col="${i}" value="${esc(v.color_name)}" style="min-height:32px;width:110px;" /></td>
          <td><input type="color" data-v-hex="${i}" value="${esc(v.color_hex || '#111110')}" style="width:40px;height:32px;border:1px solid var(--border-subtle);" /></td>
          <td><input class="input" data-v-sz="${i}" value="${esc(v.size)}" style="min-height:32px;width:68px;" /></td>
          <td><input type="number" min="0" class="input" data-v-qty="${i}" value="${v.stock_quantity}" style="min-height:32px;width:76px;" /></td>
          <td><input type="number" min="0" class="input" data-v-low="${i}" value="${v.low_stock_threshold ?? 3}" style="min-height:32px;width:64px;" /></td>
          <td><input type="checkbox" data-v-av="${i}" ${v.is_available !== false ? 'checked' : ''} /></td>
          <td><button type="button" data-v-del="${i}" style="color:var(--err);font-weight:700;">×</button></td>
        </tr>
      `).join('');
      $('pfVarRows').querySelectorAll('[data-v-col]').forEach((el) => el.oninput = () => variantsState[el.dataset.vCol].color_name = el.value);
      $('pfVarRows').querySelectorAll('[data-v-hex]').forEach((el) => el.oninput = () => variantsState[el.dataset.vHex].color_hex = el.value);
      $('pfVarRows').querySelectorAll('[data-v-sz]').forEach((el) => el.oninput = () => variantsState[el.dataset.vSz].size = el.value);
      $('pfVarRows').querySelectorAll('[data-v-qty]').forEach((el) => el.oninput = () => variantsState[el.dataset.vQty].stock_quantity = Math.max(0, Number(el.value) || 0));
      $('pfVarRows').querySelectorAll('[data-v-low]').forEach((el) => el.oninput = () => variantsState[el.dataset.vLow].low_stock_threshold = Math.max(0, Number(el.value) || 0));
      $('pfVarRows').querySelectorAll('[data-v-av]').forEach((el) => el.onchange = () => variantsState[el.dataset.vAv].is_available = el.checked);
      $('pfVarRows').querySelectorAll('[data-v-del]').forEach((el) => el.onclick = () => {
        const idx = Number(el.dataset.vDel);
        const removed = variantsState[idx];
        if (removed?.id) removedVariantIds.add(removed.id);
        variantsState.splice(idx, 1);
        drawVariants();
      });
    };
    drawVariants();
    $('pfAddVarBtn').onclick = () => {
      variantsState.push({ color_name: 'Black', color_hex: '#161615', size: 'M', stock_quantity: 5, low_stock_threshold: 3, is_available: true });
      drawVariants();
    };

    const saveProduct = async (forceStatus) => {
      const name = $('pfName').value.trim();
      const sku = $('pfSku').value.trim().toUpperCase();
      if (!name || !sku) { toast('Product name and SKU are required.'); return; }
      const slug = p?.slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + sku.toLowerCase();
      const regPaise = Math.round((Number($('pfRegPrice').value) || 0) * 100);
      const saleVal = $('pfSalePrice').value;
      const salePaise = saleVal ? Math.round(Number(saleVal) * 100) : null;
      const status = forceStatus || $('pfStatus').value;

      const payload = {
        name, sku, slug,
        description: $('pfDesc').value.trim(),
        category_id: $('pfCat').value || null,
        subcategory: $('pfSubcat').value.trim() || null,
        gender: $('pfGender').value,
        brand: $('pfBrand').value.trim() || 'VÉLORA',
        tags: $('pfTags').value.split(',').map((t) => t.trim()).filter(Boolean),
        status,
        published_at: status === 'published' ? (p?.published_at || new Date().toISOString()) : null,
        is_featured: $('pfFeatured').checked,
        regular_price_paise: regPaise,
        sale_price_paise: salePaise,
        tax_rate_pct: Number($('pfTax').value) || 5,
        hsn_code: ($('pfHsn')?.value || '').trim() || null,
        fabric: $('pfFabric').value.trim() || null,
        material: $('pfMaterial').value.trim() || null,
        fit_type: $('pfFit').value.trim() || null,
        sleeve_type: $('pfSleeve').value.trim() || null,
        neck_type: $('pfNeck').value.trim() || null,
        pattern: $('pfPattern').value.trim() || null,
        gsm: $('pfGsm').value.trim() || null,
        country_of_origin: $('pfOrigin').value.trim() || 'India',
        return_eligible: $('pfReturn').value === 'true',
        care_instructions: $('pfCare').value.trim() || null,
      };

      let savedId = p?.id;
      if (savedId) {
        const { error } = await sb.from('products').update(payload).eq('id', savedId);
        if (error) { toast(error.message); return; }
      } else {
        const { data: created, error } = await sb.from('products').insert(payload).select().single();
        if (error) { toast(error.message); return; }
        savedId = created.id;
      }

      // Admin-only cost table
      const costVal = Number($('pfCost').value) || 0;
      const packVal = Number($('pfPack').value) || 35;
      const { error: costErr } = await sb.from('product_costs').upsert({
        product_id: savedId,
        cost_price_paise: Math.round(costVal * 100),
        packing_pay_paise: Math.round(packVal * 100),
      });
      if (costErr) toast('Cost save failed: ' + costErr.message, 'error');

      // Upsert images order
      const { error: delImgErr } = await sb.from('product_images').delete().eq('product_id', savedId);
      if (delImgErr) { toast('Image reset failed: ' + delImgErr.message, 'error'); return; }
      if (imagesState.length > 0) {
        const { error: insImgErr } = await sb.from('product_images').insert(
          imagesState.map((im, i) => ({
            product_id: savedId,
            storage_path: im.storage_path || im.image_url,
            image_url: im.image_url,
            color_name: im.color_name || null,
            image_name: im.image_name || `Photo ${i + 1}`,
            position: i,
            is_primary: Boolean(im.is_primary),
          }))
        );
        if (insImgErr) { toast('Image save failed: ' + insImgErr.message, 'error'); return; }
      }

      // Delete removed variants from Supabase first (soft-disable if referenced by historical orders)
      if (removedVariantIds.size > 0) {
        let softDisabled = 0;
        for (const delId of removedVariantIds) {
          const { error: delErr } = await sb.from('product_variants').delete().eq('id', delId);
          if (delErr) {
            await sb.from('product_variants').update({ is_available: false, stock_quantity: 0 }).eq('id', delId);
            softDisabled++;
          }
        }
        if (softDisabled > 0) {
          toast(`${softDisabled} variant(s) had past orders so they were marked unavailable & stock set to 0.`);
        }
      }

      // Update existing variants by ID (prevents ghost rows when renaming colour/size), upsert new ones
      for (const v of variantsState) {
        const vColor = String(v.color_name || '').trim() || 'Default';
        const vSize = String(v.size || '').trim() || 'M';
        const vsku = v.sku || `${sku}-${vColor.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3)}-${vSize.toUpperCase()}`;
        const payload = {
          product_id: savedId,
          sku: vsku,
          color_name: vColor,
          color_hex: v.color_hex || '#111110',
          size: vSize,
          stock_quantity: v.stock_quantity,
          low_stock_threshold: v.low_stock_threshold ?? 3,
          is_available: v.is_available !== false,
        };
        if (v.id) {
          const { error: updErr } = await sb.from('product_variants').update(payload).eq('id', v.id);
          if (updErr) { toast('Variant update failed: ' + updErr.message, 'error'); return; }
        } else {
          const { error: varErr } = await sb.from('product_variants').upsert(payload, { onConflict: 'product_id,color_name,size' });
          if (varErr) { toast('Variant save failed: ' + varErr.message, 'error'); return; }
        }
      }

      await sb.rpc('log_admin_action', {
        p_action: p ? 'update_product' : 'create_product',
        p_entity_type: 'product',
        p_entity_id: sku,
        p_changes: { status, variants: variantsState.length, images: imagesState.length },
      });

      closeModal();
      toast(`Product ${status === 'published' ? 'published' : 'saved as draft'}.`);
      renderProductsTab();
    };

    $('mSaveDraftBtn').onclick = () => saveProduct('draft');
    $('mPublishBtn').onclick = () => saveProduct('published');
  }

  // --------------------------------------------------------------------------
  // ADMIN 01: CATEGORIES & COUPONS
  // --------------------------------------------------------------------------
  function openProductViewModal(productId) {
    const p = cachedProducts.find((x) => String(x.id) === String(productId));
    if (!p) return;
    const imgs = (p.product_images || []).slice().sort((a, b) => (a.position || 0) - (b.position || 0));
    const vars = p.product_variants || [];
    const hasDisc = p.sale_price_paise && p.sale_price_paise > 0 && p.sale_price_paise < p.regular_price_paise;
    const offPct = hasDisc ? Math.round(((p.regular_price_paise - p.sale_price_paise) / p.regular_price_paise) * 100) : 0;
    openModal(`View Product · ${p.name}`, `
      <div style="display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;max-width:260px;">
          ${imgs.length ? imgs.map((im) => `<img src="${esc(im.image_url)}" alt="${esc(p.name)}" style="width:80px;height:104px;object-fit:cover;border:1px solid var(--border-subtle);" />`).join('') : '<div style="width:120px;height:150px;background:var(--bg-pedestal);display:flex;align-items:center;justify-content:center;color:var(--text-muted);font-size:0.78rem;">No image</div>'}
        </div>
        <div style="flex:1;min-width:220px;">
          <div style="margin-bottom:6px;">${statusBadge(p.status)} <code style="margin-left:6px;">${esc(p.sku)}</code></div>
          <h3 style="font-family:var(--font-display);font-size:1.5rem;margin:4px 0 8px;">${esc(p.name)}</h3>
          <p style="margin:0 0 10px;font-size:0.9rem;">
            ${hasDisc
              ? `<strong>${inr(p.sale_price_paise)}</strong> <span style="text-decoration:line-through;color:var(--text-muted);">${inr(p.regular_price_paise)}</span> <span class="badge badge-err">${offPct}% OFF</span>`
              : `<strong>${inr(p.regular_price_paise)}</strong>`}
          </p>
          <p style="font-size:0.84rem;color:var(--text-secondary);margin:0 0 10px;">
            <strong>Category:</strong> ${esc(p.categories?.name || 'Unassigned')} · <strong>Total Stock:</strong> ${p.total_stock || 0} · <strong>Variants:</strong> ${vars.length}
          </p>
          ${p.description ? `<p style="font-size:0.84rem;color:var(--text-secondary);white-space:pre-wrap;margin:0 0 12px;">${esc(p.description)}</p>` : ''}
          ${vars.length ? `<div style="font-size:0.78rem;color:var(--text-muted);"><strong>Variants:</strong> ${vars.map((v) => esc(`${v.color_name || v.color || 'Default'} / ${v.size || 'OS'} (${v.stock_qty ?? v.stock ?? 0})`)).join(', ')}</div>` : ''}
        </div>
      </div>
    `, `
      <button class="btn btn-outline" type="button" id="mCancelBtn">Close</button>
      <a class="btn btn-outline" href="../index.html#collectionSection" target="_blank" rel="noopener">Open Storefront ↗</a>
      <button class="btn btn-primary" type="button" id="mViewEditProd">Edit Product</button>
    `);
    const eb = $('mViewEditProd');
    if (eb) eb.onclick = () => { closeModal(); openProductEditor(p.id); };
  }

  function extractStoragePathFromUrl(url, bucket) {
    if (!url || typeof url !== 'string') return null;
    if (!/^https?:\/\//i.test(url)) return url;
    const marker = `/storage/v1/object/public/${bucket}/`;
    const idx = url.indexOf(marker);
    if (idx === -1) return null;
    return decodeURIComponent(url.slice(idx + marker.length).split('?')[0]);
  }

  function openDeleteProductModal(productId) {
    const p = cachedProducts.find((x) => String(x.id) === String(productId));
    if (!p) return;
    const imgs = (p.product_images || []).slice().sort((a, b) => (a.position || 0) - (b.position || 0));
    const thumb = imgs.find((i) => i.is_primary)?.image_url || imgs[0]?.image_url || '';
    const variantCount = (p.product_variants || []).length;
    const imgCount = imgs.length;

    openModal('Permanently Delete Product', `
      <div class="delete-preview-card">
        ${thumb ? `<img class="delete-preview-thumb" src="${esc(thumb)}" alt="${esc(p.name)}" />` : `<div class="delete-preview-thumb" style="display:flex;align-items:center;justify-content:center;font-size:0.7rem;color:var(--text-muted);">No Img</div>`}
        <div>
          <strong style="font-size:1rem;">${esc(p.name)}</strong><br />
          <span style="font-size:0.8rem;color:var(--text-muted);">SKU: <code>${esc(p.sku)}</code> · ${esc(p.categories?.name || 'No category')}</span><br />
          <span style="font-size:0.78rem;color:var(--text-secondary);">${variantCount} variant(s) · ${imgCount} image(s)</span>
        </div>
      </div>
      <div class="warn-callout">
        <strong>This action is permanent and cannot be undone.</strong> Deleting this product will also remove its associated variants, cost records, and image records from Supabase, and attempt to delete its uploaded images from storage.
      </div>
      <p id="delProdErr" style="display:none;color:var(--err);font-size:0.82rem;margin:0;"></p>
    `, `
      <button class="btn btn-outline" type="button" id="mCancelBtn">Cancel</button>
      <button class="btn btn-danger-solid" type="button" id="mConfirmDelProd">Permanently Delete</button>
    `);

    let isDeleting = false;
    $('mConfirmDelProd').onclick = async () => {
      if (isDeleting) return;
      isDeleting = true;
      const btn = $('mConfirmDelProd');
      const cancelBtn = $('mCancelBtn');
      const errEl = $('delProdErr');
      btn.disabled = true;
      if (cancelBtn) cancelBtn.disabled = true;
      btn.textContent = 'Deleting…';
      if (errEl) errEl.style.display = 'none';

      try {
        // Collect storage paths before removing DB records
        const storagePaths = imgs
          .map((im) => extractStoragePathFromUrl(im.storage_path || im.image_url, 'product-images'))
          .filter(Boolean);

        // 1. Delete related child records safely
        const { error: imgErr } = await sb.from('product_images').delete().eq('product_id', p.id);
        if (imgErr) throw new Error(`Could not remove product images: ${imgErr.message}`);

        const { error: varErr } = await sb.from('product_variants').delete().eq('product_id', p.id);
        if (varErr) throw new Error(`Could not remove product variants: ${varErr.message}`);

        // Optional product_costs cleanup (ignore if table/rows missing)
        try {
          await sb.from('product_costs').delete().eq('product_id', p.id);
        } catch (_) {}

        // 2. Delete the product record itself
        const { error: prodErr } = await sb.from('products').delete().eq('id', p.id);
        if (prodErr) {
          if (/foreign key|violates|order_items/i.test(prodErr.message)) {
            throw new Error('This product is linked to existing orders and cannot be hard-deleted to preserve order history. Change its status to "archived" instead.');
          }
          throw new Error(prodErr.message);
        }

        // 3. Best-effort cleanup of orphaned storage files
        if (storagePaths.length) {
          try {
            await sb.storage.from('product-images').remove(storagePaths);
          } catch (_) {}
        }

        try {
          await sb.rpc('log_admin_action', {
            p_action: 'delete_product',
            p_entity_type: 'product',
            p_entity_id: p.id,
            p_details: { name: p.name, sku: p.sku },
          });
        } catch (_) {}

        closeModal();
        toast(`"${p.name}" permanently deleted.`, 'success');
        await renderProductsTab();
      } catch (err) {
        isDeleting = false;
        btn.disabled = false;
        if (cancelBtn) cancelBtn.disabled = false;
        btn.textContent = 'Permanently Delete';
        if (errEl) {
          errEl.textContent = err.message || 'Deletion failed.';
          errEl.style.display = 'block';
        }
        toast(err.message || 'Product deletion failed.', 'error');
      }
    };
  }

  async function renderCategoriesTab() {
    const [{ data: cats, error: catErr }, { data: prodRows }] = await Promise.all([
      sb.from('categories').select('*').order('display_order'),
      sb.from('products').select('id, name, category_id'),
    ]);
    if (catErr) throw new Error(catErr.message);
    const list = cats || [];
    cachedCategories = list;
    const countMap = {};
    const sampleMap = {};
    (prodRows || []).forEach((pr) => {
      if (!pr.category_id) return;
      countMap[pr.category_id] = (countMap[pr.category_id] || 0) + 1;
      if (!sampleMap[pr.category_id]) sampleMap[pr.category_id] = [];
      if (sampleMap[pr.category_id].length < 5) sampleMap[pr.category_id].push(pr.name);
    });

    $('content').innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Total Categories</div><div class="kpi-val">${list.length}</div></div>
        <div class="kpi-card"><div class="kpi-label">Active</div><div class="kpi-val">${list.filter((c) => c.is_active !== false).length}</div></div>
        <div class="kpi-card"><div class="kpi-label">Assigned Products</div><div class="kpi-val">${(prodRows || []).filter((p) => p.category_id).length}</div></div>
        <div class="kpi-card"><div class="kpi-label">Empty Categories</div><div class="kpi-val">${list.filter((c) => !countMap[c.id]).length}</div></div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">Product Categories</div>
          <button id="addCatBtn" class="btn btn-primary btn-sm" type="button">+ Add Category</button>
        </div>
        <div class="table-wrap"><table>
          <thead><tr><th>Name</th><th>Slug</th><th>Products</th><th>Order</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody id="catRows">
            ${list.length ? list.map((c) => {
              const cnt = countMap[c.id] || 0;
              return `<tr>
                <td><strong>${esc(c.name)}</strong>${c.description ? `<br><span style="font-size:0.74rem;color:var(--text-muted);">${esc(c.description.slice(0, 70))}</span>` : ''}</td>
                <td><code>${esc(c.slug)}</code></td>
                <td><span class="badge ${cnt ? 'badge-ok' : ''}">${cnt} product${cnt === 1 ? '' : 's'}</span></td>
                <td>${c.display_order ?? 0}</td>
                <td>${statusBadge(c.is_active !== false ? 'active' : 'hidden')}</td>
                <td>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button class="btn btn-outline btn-sm" type="button" data-edit-cat="${c.id}">Edit</button>
                    <button class="btn btn-outline btn-sm" type="button" data-view-cat="${c.id}">View</button>
                    <button class="btn btn-danger btn-sm" type="button" data-del-cat="${c.id}">Delete</button>
                  </div>
                </td>
              </tr>`;
            }).join('') : '<tr><td colspan="6" class="empty-box">No categories found. Click “+ Add Category”.</td></tr>'}
          </tbody>
        </table></div>
      </div>
    `;

    $('addCatBtn').onclick = () => openCategoryEditorModal(null);
    $('catRows').querySelectorAll('[data-edit-cat]').forEach((b) => {
      b.onclick = () => openCategoryEditorModal(list.find((x) => x.id === b.dataset.editCat));
    });
    $('catRows').querySelectorAll('[data-view-cat]').forEach((b) => {
      b.onclick = () => {
        const c = list.find((x) => x.id === b.dataset.viewCat);
        if (!c) return;
        const cnt = countMap[c.id] || 0;
        const samples = sampleMap[c.id] || [];
        openModal(`Category · ${c.name}`, `
          <p style="margin:0 0 8px;"><strong>Slug:</strong> <code>${esc(c.slug)}</code> · <strong>Order:</strong> ${c.display_order ?? 0} · ${statusBadge(c.is_active !== false ? 'active' : 'hidden')}</p>
          ${c.description ? `<p style="font-size:0.86rem;color:var(--text-secondary);margin:0 0 12px;">${esc(c.description)}</p>` : ''}
          <p style="font-size:0.86rem;margin:0 0 6px;"><strong>Assigned Products:</strong> ${cnt}</p>
          ${samples.length ? `<ul style="margin:0;padding-left:18px;font-size:0.83rem;color:var(--text-secondary);">${samples.map((s) => `<li>${esc(s)}</li>`).join('')}${cnt > samples.length ? `<li>…and ${cnt - samples.length} more</li>` : ''}</ul>` : '<p style="font-size:0.82rem;color:var(--text-muted);margin:0;">No products are currently assigned to this category.</p>'}
        `, `
          <button class="btn btn-outline" type="button" id="mCancelBtn">Close</button>
          <button class="btn btn-primary" type="button" id="mCatEditFromView">Edit Category</button>
        `);
        const eb = $('mCatEditFromView');
        if (eb) eb.onclick = () => { closeModal(); openCategoryEditorModal(c); };
      };
    });
    $('catRows').querySelectorAll('[data-del-cat]').forEach((b) => {
      b.onclick = () => openDeleteCategoryModal(list.find((x) => x.id === b.dataset.delCat), list);
    });
  }

  function openCategoryEditorModal(cat) {
    const isEdit = Boolean(cat);
    openModal(isEdit ? `Edit Category · ${cat.name}` : 'New Category', `
      <div class="field"><label>Category Name</label><input id="catName" class="input" value="${esc(cat?.name || '')}" placeholder="e.g. Overshirts" /></div>
      <div class="field"><label>Slug</label><input id="catSlug" class="input" value="${esc(cat?.slug || '')}" placeholder="overshirts" /></div>
      <div class="field"><label>Description</label><textarea id="catDesc" class="textarea">${esc(cat?.description || '')}</textarea></div>
      <div class="grid-2">
        <div class="field"><label>Display Order</label><input id="catOrder" type="number" class="input" value="${cat?.display_order ?? 0}" /></div>
        <div class="field" style="display:flex;align-items:flex-end;padding-bottom:8px;">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin:0;">
            <input id="catActive" type="checkbox" ${cat?.is_active !== false ? 'checked' : ''} /> Active on Storefront
          </label>
        </div>
      </div>
      <p id="catFormErr" style="display:none;color:var(--err);font-size:0.82rem;margin:0;"></p>
    `, `
      <button class="btn btn-outline" type="button" id="mCancelBtn">Cancel</button>
      <button class="btn btn-primary" type="button" id="mSaveCat">${isEdit ? 'Save Changes' : 'Create Category'}</button>
    `);

    const nameEl = $('catName');
    const slugEl = $('catSlug');
    if (!isEdit && nameEl && slugEl) {
      nameEl.addEventListener('input', () => {
        if (!slugEl.dataset.touched) {
          slugEl.value = nameEl.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        }
      });
      slugEl.addEventListener('input', () => { slugEl.dataset.touched = '1'; });
    }

    $('mSaveCat').onclick = async () => {
      const btn = $('mSaveCat');
      const errEl = $('catFormErr');
      const name = $('catName').value.trim();
      const slug = $('catSlug').value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      if (!name || !slug) {
        errEl.textContent = 'Name and slug are required.';
        errEl.style.display = 'block';
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Saving…';
      errEl.style.display = 'none';
      const payload = {
        name,
        slug,
        description: $('catDesc').value.trim(),
        display_order: Number($('catOrder').value) || 0,
        is_active: Boolean($('catActive').checked),
      };
      const res = isEdit
        ? await sb.from('categories').update(payload).eq('id', cat.id)
        : await sb.from('categories').insert(payload);
      if (res.error) {
        btn.disabled = false;
        btn.textContent = isEdit ? 'Save Changes' : 'Create Category';
        errEl.textContent = res.error.message;
        errEl.style.display = 'block';
        return;
      }
      try {
        await sb.rpc('log_admin_action', { p_action: isEdit ? 'update_category' : 'create_category', p_entity_type: 'category', p_entity_id: cat?.id || slug });
      } catch (_) {}
      closeModal();
      toast(isEdit ? 'Category updated.' : 'Category created.', 'success');
      renderCategoriesTab();
    };
  }

  async function openDeleteCategoryModal(cat, allCats) {
    if (!cat) return;
    // Live check for assigned products
    const { count, error: cntErr } = await sb
      .from('products')
      .select('id', { count: 'exact', head: true })
      .eq('category_id', cat.id);
    if (cntErr) {
      toast(`Could not check category usage: ${cntErr.message}`, 'error');
      return;
    }
    const assignedCount = Number(count) || 0;
    const otherCats = (allCats || []).filter((c) => c.id !== cat.id);

    const reassignHtml = assignedCount > 0 ? `
      <div class="info-callout">
        <strong>${assignedCount} product${assignedCount === 1 ? '' : 's'} currently use "${esc(cat.name)}".</strong><br />
        Deleting this category affects those products. Reassign them to another category below before deleting, so no product or storefront link is broken.
      </div>
      ${otherCats.length ? `
        <div class="field">
          <label for="catReassignSelect">Reassign ${assignedCount} product${assignedCount === 1 ? '' : 's'} to</label>
          <select id="catReassignSelect" class="select">
            <option value="">— Select target category —</option>
            ${otherCats.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.slug)})</option>`).join('')}
          </select>
        </div>
      ` : `
        <div class="warn-callout">No other category exists to reassign products to. Create another category first before deleting "${esc(cat.name)}".</div>
      `}
    ` : `
      <div class="warn-callout">
        No products are assigned to <strong>"${esc(cat.name)}"</strong>. Confirming will permanently delete this category and any attached mobile category banner.
      </div>
    `;

    openModal(`Delete Category · ${cat.name}`, `
      <p style="margin:0 0 12px;font-size:0.88rem;"><strong>Category:</strong> ${esc(cat.name)} (<code>${esc(cat.slug)}</code>)</p>
      ${reassignHtml}
      <p id="delCatErr" style="display:none;color:var(--err);font-size:0.82rem;margin:8px 0 0;"></p>
    `, `
      <button class="btn btn-outline" type="button" id="mCancelBtn">Cancel</button>
      <button class="btn btn-danger-solid" type="button" id="mConfirmDelCat" ${(assignedCount > 0 && !otherCats.length) ? 'disabled' : ''}>
        ${assignedCount > 0 ? 'Reassign & Delete Category' : 'Permanently Delete'}
      </button>
    `);

    let isBusy = false;
    $('mConfirmDelCat').onclick = async () => {
      if (isBusy) return;
      const errEl = $('delCatErr');
      const btn = $('mConfirmDelCat');
      errEl.style.display = 'none';

      let targetCatId = null;
      if (assignedCount > 0) {
        targetCatId = $('catReassignSelect')?.value || '';
        if (!targetCatId) {
          errEl.textContent = 'Please select a target category to reassign the existing products first.';
          errEl.style.display = 'block';
          return;
        }
      }

      isBusy = true;
      btn.disabled = true;
      btn.textContent = assignedCount > 0 ? 'Reassigning & Deleting…' : 'Deleting…';

      try {
        // Check if a category banner asset needs storage cleanup
        let bannerPath = null;
        try {
          const { data: cbRow } = await sb.from('category_banners').select('storage_path, image_url').eq('category_id', cat.id).maybeSingle();
          bannerPath = extractStoragePathFromUrl(cbRow?.storage_path || cbRow?.image_url, 'website-assets');
        } catch (_) {}

        if (assignedCount > 0 && targetCatId) {
          const { error: moveErr } = await sb
            .from('products')
            .update({ category_id: targetCatId })
            .eq('category_id', cat.id);
          if (moveErr) throw new Error(`Product reassignment failed: ${moveErr.message}`);
        }

        const { error: delErr } = await sb.from('categories').delete().eq('id', cat.id);
        if (delErr) throw new Error(delErr.message);

        if (bannerPath) {
          try { await sb.storage.from('website-assets').remove([bannerPath]); } catch (_) {}
        }

        try {
          await sb.rpc('log_admin_action', {
            p_action: 'delete_category',
            p_entity_type: 'category',
            p_entity_id: cat.id,
            p_details: { name: cat.name, reassigned_to: targetCatId, products_moved: assignedCount },
          });
        } catch (_) {}

        closeModal();
        toast(assignedCount > 0
          ? `Moved ${assignedCount} product(s) and deleted "${cat.name}".`
          : `Category "${cat.name}" deleted.`, 'success');
        await renderCategoriesTab();
      } catch (err) {
        isBusy = false;
        btn.disabled = false;
        btn.textContent = assignedCount > 0 ? 'Reassign & Delete Category' : 'Permanently Delete';
        errEl.textContent = err.message || 'Could not delete category.';
        errEl.style.display = 'block';
        toast(err.message || 'Category deletion failed.', 'error');
      }
    };
  }

  // --------------------------------------------------------------------------
  // WEBSITE MANAGER (INDEPENDENT DESKTOP & MOBILE BANNERS)
  // --------------------------------------------------------------------------
  let websiteSubTab = 'desktop';

  function validateBannerFile(file) {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
    if (!allowed.includes(file.type)) {
      throw new Error('Invalid image format. Upload JPEG, PNG, WebP, or AVIF.');
    }
    if (file.size > 8 * 1024 * 1024) {
      throw new Error('Image is too large. Maximum size is 8 MB.');
    }
  }

  async function uploadWebsiteAsset(file, folder, progressBarEl) {
    validateBannerFile(file);
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const wrap = progressBarEl?.parentElement;
    if (wrap) wrap.classList.add('is-active');
    if (progressBarEl) progressBarEl.style.width = '30%';

    const { error: upErr } = await sb.storage.from('website-assets').upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type,
    });
    if (upErr) {
      if (wrap) wrap.classList.remove('is-active');
      throw new Error(`Upload failed: ${upErr.message}`);
    }
    if (progressBarEl) progressBarEl.style.width = '100%';
    const { data: pub } = sb.storage.from('website-assets').getPublicUrl(path);
    setTimeout(() => {
      if (wrap) wrap.classList.remove('is-active');
      if (progressBarEl) progressBarEl.style.width = '0%';
    }, 500);
    return { publicUrl: pub.publicUrl, storagePath: path };
  }

  async function removeWebsiteAsset(storagePathOrUrl) {
    const p = extractStoragePathFromUrl(storagePathOrUrl, 'website-assets');
    if (!p) return;
    try { await sb.storage.from('website-assets').remove([p]); } catch (_) {}
  }

  function toDatetimeLocal(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  async function renderWebsiteTab() {
    $('content').innerHTML = `
      <div class="website-tabs" role="tablist" aria-label="Website Platform">
        <button type="button" class="website-tab-btn ${websiteSubTab === 'desktop' ? 'is-active' : ''}" data-ws-tab="desktop">Desktop Website</button>
        <button type="button" class="website-tab-btn ${websiteSubTab === 'mobile' ? 'is-active' : ''}" data-ws-tab="mobile">Mobile Website</button>
      </div>
      <div id="websiteSubContent"><div class="empty-box">Loading banner configuration…</div></div>
      <div id="websiteAppearanceSlot" style="margin-top:18px;"></div>
    `;
    $('content').querySelectorAll('[data-ws-tab]').forEach((btn) => {
      btn.onclick = () => {
        websiteSubTab = btn.dataset.wsTab;
        renderWebsiteTab();
      };
    });

    const host = $('websiteSubContent');
    if (websiteSubTab === 'desktop') await renderHeroBannerManager(host, 'desktop_hero');
    else await renderMobileWebsiteManager(host);
    await renderWebsiteAppearanceManager($('websiteAppearanceSlot'), websiteSubTab === 'mobile' ? 'mobile' : 'desktop');
  }

  async function renderWebsiteAppearanceManager(container, deviceKey) {
    if (!container) return;
    const isMobile = deviceKey === 'mobile';
    const label = isMobile ? 'Mobile' : 'Desktop';
    const activeField = isMobile ? 'active_theme_mobile' : 'active_theme_desktop';
    const recSize = isMobile ? '1080 × 300 px (PNG / JPG / WEBP / GIF)' : '1200 × 260 px (PNG / JPG / WEBP / GIF)';

    const { data: hsRow } = await sb.from('store_settings').select('value').eq('key', 'highlighted_sections').maybeSingle();
    const baseVal = (hsRow?.value && typeof hsRow.value === 'object') ? hsRow.value : {};
    const app = (baseVal.site_appearance && typeof baseVal.site_appearance === 'object') ? baseVal.site_appearance : {};
    if (!app.announcements) app.announcements = { desktop: null, mobile: null };
    if (!Array.isArray(app.themes)) app.themes = [];
    if (!('active_theme_desktop' in app)) app.active_theme_desktop = null;
    if (!('active_theme_mobile' in app)) app.active_theme_mobile = null;

    const ann = (app.announcements[deviceKey] && typeof app.announcements[deviceKey] === 'object')
      ? app.announcements[deviceKey]
      : { enabled: false, image_url: '', storage_path: '', alt: `${label} Announcement`, action_type: 'offers', action_url: '', dismissible: true };

    const saveAppearance = async () => {
      const { data: latestRow } = await sb.from('store_settings').select('value').eq('key', 'highlighted_sections').maybeSingle();
      const prev = (latestRow?.value && typeof latestRow.value === 'object') ? latestRow.value : {};
      const { error } = await sb.from('store_settings').upsert({
        key: 'highlighted_sections',
        value: { ...prev, site_appearance: app },
      });
      if (error) { toast(`Save failed: ${error.message}`, 'error'); return false; }
      return true;
    };

    const draw = () => {
      const curAnn = app.announcements[deviceKey] || ann;
      const activeId = app[activeField] || null;
      container.innerHTML = `
        <div class="panel" style="margin-bottom:18px;">
          <div class="panel-head">
            <div>
              <div class="panel-title">${label} Announcement Banner (Upload Graphic)</div>
              <div style="font-size:0.76rem;color:var(--text-muted);margin-top:2px;">
                ${isMobile ? 'Displays inside the Mobile home feed directly under the Hero banner.' : 'Displays in the Desktop Hero left column right under Explore Collection / See How We Price.'} Recommended: ${recSize}.
              </div>
            </div>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:0.82rem;font-weight:600;cursor:pointer;">
              <input type="checkbox" id="annEnabled" ${curAnn.enabled ? 'checked' : ''} /> Active on ${label}
            </label>
          </div>
          <div style="padding:16px;display:flex;flex-direction:column;gap:12px;">
            <div style="border:1px dashed var(--border-subtle);border-radius:10px;padding:12px;background:var(--bg-surface);min-height:92px;display:flex;align-items:center;justify-content:center;overflow:hidden;">
              ${curAnn.image_url
                ? `<img id="annPreviewImg" src="${esc(curAnn.image_url)}" alt="${esc(curAnn.alt || 'Announcement')}" style="max-width:100%;max-height:${isMobile ? '130px' : '150px'};object-fit:cover;border-radius:8px;display:block;" />`
                : `<span style="font-size:0.8rem;color:var(--text-muted);">No ${label.toLowerCase()} announcement banner uploaded yet.</span>`}
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
              <input type="file" id="annImgUpload" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" class="input" style="width:auto;" />
              ${curAnn.image_url ? `<button type="button" class="btn btn-danger btn-sm" id="annDeleteImgBtn">Delete Banner</button>` : ''}
            </div>
            <div class="grid-3">
              <div class="field" style="margin:0;">
                <label>Alt / Label</label>
                <input id="annAlt" class="input" value="${esc(curAnn.alt || '')}" placeholder="e.g. Jersey Tuesday Free Shipping" />
              </div>
              <div class="field" style="margin:0;">
                <label>When Clicked</label>
                <select id="annActionType" class="select">
                  <option value="none" ${curAnn.action_type === 'none' ? 'selected' : ''}>No Link</option>
                  <option value="offers" ${(curAnn.action_type || 'offers') === 'offers' ? 'selected' : ''}>Open Offers Popup</option>
                  <option value="collection" ${curAnn.action_type === 'collection' ? 'selected' : ''}>Go to Collection</option>
                  <option value="shirts" ${curAnn.action_type === 'shirts' ? 'selected' : ''}>Go to Shirts</option>
                  <option value="pants" ${curAnn.action_type === 'pants' ? 'selected' : ''}>Go to Pants</option>
                  <option value="url" ${curAnn.action_type === 'url' ? 'selected' : ''}>Custom URL</option>
                </select>
              </div>
              <div class="field" style="margin:0;">
                <label>Custom URL (if selected)</label>
                <input id="annActionUrl" class="input" value="${esc(curAnn.action_url || '')}" placeholder="https://..." />
              </div>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:0.82rem;cursor:pointer;">
                <input type="checkbox" id="annDismissible" ${curAnn.dismissible !== false ? 'checked' : ''} /> Show close (×) button for shoppers
              </label>
              <button type="button" class="btn btn-primary btn-sm" id="annSaveBtn">Save ${label} Announcement</button>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <div>
              <div class="panel-title">${label} Theme Manager (.json Theme Packs)</div>
              <div style="font-size:0.76rem;color:var(--text-muted);margin-top:2px;">Upload custom Theme Pack <code>.json</code> files with palette, styling &amp; clean ambient animations (<code>snow</code>, <code>sparkles</code>, <code>petals</code>, <code>shimmer</code>). Active separately for Desktop &amp; Mobile.</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
              <label class="btn btn-primary btn-sm" style="cursor:pointer;margin:0;">
                + Upload Theme (.json)
                <input type="file" id="themeJsonUpload" accept=".json,application/json" style="display:none;" />
              </label>
              <button type="button" class="btn btn-outline btn-sm" id="themeResetDefaultBtn" ${!activeId ? 'disabled' : ''}>Set to Default</button>
            </div>
          </div>
          <div style="padding:14px 16px;">
            <div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:10px;">
              Currently active on <strong>${label}</strong>:
              <strong style="color:var(--text-primary);">${esc((app.themes.find((t) => t.id === activeId)?.name) || 'Default VÉLORA')}</strong>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${app.themes.length ? app.themes.map((t, idx) => {
                const isActDesk = app.active_theme_desktop === t.id;
                const isActMob = app.active_theme_mobile === t.id;
                const isActThis = isMobile ? isActMob : isActDesk;
                const c = t.colors || {};
                const swatches = [c.bg_canvas, c.bg_surface, c.text_primary, c.accent, c.bg_ink].filter(Boolean);
                return `
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 14px;border:1.5px solid ${isActThis ? '#111110' : 'var(--border-subtle)'};border-radius:10px;background:#fff;">
                    <div style="min-width:200px;flex:1;">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <strong style="font-size:0.9rem;">${esc(t.name || t.id)}</strong>
                        ${t.effect && t.effect !== 'none' ? `<span class="badge">${esc(t.effect)}</span>` : ''}
                        ${isActDesk ? '<span class="badge badge-ok">Desktop Active</span>' : ''}
                        ${isActMob ? '<span class="badge badge-ok">Mobile Active</span>' : ''}
                      </div>
                      ${t.description ? `<div style="font-size:0.75rem;color:var(--text-muted);margin-top:2px;">${esc(t.description)}</div>` : ''}
                      <div style="display:flex;gap:5px;align-items:center;margin-top:7px;">
                        ${swatches.map((hex) => `<span title="${esc(hex)}" style="width:16px;height:16px;border-radius:50%;background:${esc(hex)};border:1px solid rgba(0,0,0,0.18);"></span>`).join('')}
                        ${t.badge_text ? `<span style="margin-left:6px;font-size:0.7rem;padding:2px 7px;border-radius:99px;background:var(--bg-surface);border:1px solid var(--border-subtle);">${esc(t.badge_text)}</span>` : ''}
                      </div>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button type="button" class="btn ${isActThis ? 'btn-outline' : 'btn-primary'} btn-sm" data-theme-act="${idx}" ${isActThis ? 'disabled' : ''}>${isActThis ? `Active (${label})` : `Activate for ${label}`}</button>
                      <button type="button" class="btn btn-danger btn-sm" data-theme-del="${idx}">Delete</button>
                    </div>
                  </div>`;
              }).join('') : `<div class="empty-box" style="padding:18px;">No custom themes uploaded yet. Click <strong>+ Upload Theme (.json)</strong> to add a seasonal theme (e.g. Christmas, Pongal, New Year).</div>`}
            </div>
          </div>
        </div>
      `;

      // Announcement image upload
      $('annImgUpload').onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { toast('Banner exceeds 5 MB limit.'); e.target.value = ''; return; }
        const path = `announcements/${deviceKey}-${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        const { error: upErr } = await sb.storage.from('product-images').upload(path, file, { upsert: false });
        if (upErr) { toast(`Upload failed: ${upErr.message}`, 'error'); e.target.value = ''; return; }
        const { data: pub } = sb.storage.from('product-images').getPublicUrl(path);
        app.announcements[deviceKey] = {
          ...(app.announcements[deviceKey] || {}),
          image_url: pub.publicUrl,
          storage_path: path,
          enabled: true,
          alt: $('annAlt')?.value.trim() || `${label} Announcement`,
          action_type: $('annActionType')?.value || 'offers',
          action_url: $('annActionUrl')?.value.trim() || '',
          dismissible: $('annDismissible')?.checked !== false,
        };
        if (await saveAppearance()) toast(`${label} announcement banner uploaded & live!`, 'success');
        draw();
      };

      const delAnn = $('annDeleteImgBtn');
      if (delAnn) delAnn.onclick = async () => {
        if (!confirm(`Delete the ${label} announcement banner?`)) return;
        app.announcements[deviceKey] = { enabled: false, image_url: '', storage_path: '', alt: `${label} Announcement`, action_type: 'offers', action_url: '', dismissible: true };
        if (await saveAppearance()) toast(`${label} announcement banner deleted.`, 'success');
        draw();
      };

      $('annSaveBtn').onclick = async () => {
        app.announcements[deviceKey] = {
          ...(app.announcements[deviceKey] || {}),
          enabled: $('annEnabled').checked,
          alt: $('annAlt').value.trim() || `${label} Announcement`,
          action_type: $('annActionType').value || 'offers',
          action_url: $('annActionUrl').value.trim(),
          dismissible: $('annDismissible').checked,
        };
        if (await saveAppearance()) toast(`${label} announcement settings saved!`, 'success');
        draw();
      };

      // Theme JSON upload
      $('themeJsonUpload').onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          if (!parsed || typeof parsed !== 'object' || !parsed.name || !parsed.colors || typeof parsed.colors !== 'object') {
            throw new Error('Invalid theme file. Needs "name" and "colors" fields.');
          }
          const id = String(parsed.id || `theme_${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_-]/g, '_');
          const safeTheme = {
            id,
            name: String(parsed.name).slice(0, 60),
            description: String(parsed.description || '').slice(0, 160),
            badge_text: String(parsed.badge_text || '').slice(0, 32),
            effect: ['none', 'snow', 'sparkles', 'petals', 'shimmer'].includes(String(parsed.effect || 'none')) ? String(parsed.effect) : 'none',
            effect_color: String(parsed.effect_color || '').slice(0, 32),
            colors: parsed.colors,
          };
          const existIdx = app.themes.findIndex((t) => t.id === id);
          if (existIdx >= 0) app.themes[existIdx] = safeTheme;
          else app.themes.push(safeTheme);
          app[activeField] = id;
          if (await saveAppearance()) toast(`Theme "${safeTheme.name}" uploaded & activated for ${label}!`, 'success');
          draw();
        } catch (err) {
          toast(`Theme upload error: ${err.message}`, 'error');
        } finally {
          e.target.value = '';
        }
      };

      $('themeResetDefaultBtn').onclick = async () => {
        app[activeField] = null;
        if (await saveAppearance()) toast(`${label} reset to Default VÉLORA theme.`, 'success');
        draw();
      };

      container.querySelectorAll('[data-theme-act]').forEach((btn) => {
        btn.onclick = async () => {
          const t = app.themes[Number(btn.dataset.themeAct)];
          if (!t) return;
          app[activeField] = t.id;
          if (await saveAppearance()) toast(`Theme "${t.name}" activated for ${label}!`, 'success');
          draw();
        };
      });

      container.querySelectorAll('[data-theme-del]').forEach((btn) => {
        btn.onclick = async () => {
          const idx = Number(btn.dataset.themeDel);
          const t = app.themes[idx];
          if (!t || !confirm(`Delete theme "${t.name}"?`)) return;
          app.themes.splice(idx, 1);
          if (app.active_theme_desktop === t.id) app.active_theme_desktop = null;
          if (app.active_theme_mobile === t.id) app.active_theme_mobile = null;
          if (await saveAppearance()) toast(`Theme "${t.name}" deleted.`, 'success');
          draw();
        };
      });
    };
    draw();
  }

  async function renderHeroBannerManager(container, placement) {
    const isDesktop = placement === 'desktop_hero';
    const label = isDesktop ? 'Desktop Hero Banner' : 'Mobile Hero Banner';
    const folder = isDesktop ? 'desktop-hero' : 'mobile-hero';

    const { data, error } = await sb
      .from('website_banners')
      .select('*')
      .eq('placement', placement)
      .order('display_order', { ascending: true })
      .order('updated_at', { ascending: false })
      .limit(1);

    if (error) {
      container.innerHTML = `<div class="config-banner"><strong>Database Setup Required:</strong> Run the additive migration SQL (<code>20261224000005_velora_admin_website_upgrade.sql</code>) in Supabase SQL Editor.<br><span style="font-size:0.8rem;">${esc(error.message)}</span></div>`;
      return;
    }

    const row = (data && data[0]) || null;
    let currentImgUrl = row?.image_url || '';
    let currentStoragePath = row?.storage_path || '';

    const defaultTitle = isDesktop ? 'Thoughtfully Cut Shirts & Tailored Pants.' : 'New Season\nNew You';
    const defaultSub = isDesktop
      ? 'Sourced within 2 km from Erode partner shops. Inspected, measured & transparently priced before dispatch.'
      : 'Premium Direct Garment House · Erode';
    const defaultCta = isDesktop ? 'Explore Collection' : 'Shop Now →';
    const defaultUrl = isDesktop ? '#collectionSection' : '#collection';

    const statusText = !row ? 'Draft (Not Saved)' : (row.status === 'published' && row.is_active ? 'published' : (row.status === 'published' ? 'inactive' : 'draft'));

    const formId = isDesktop ? 'deskHero' : 'mobHero';

    container.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">${esc(label)}</div>
            <div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px;">
              ${isDesktop
                ? 'Controls the live Desktop hero independently. Never changes the Mobile hero banner.'
                : 'Controls the live Mobile hero independently. Never reuses or shrinks the Desktop hero banner.'}
            </div>
          </div>
          <div>${statusBadge(statusText)}</div>
        </div>
        <div style="padding:18px;" class="website-split">
          <div>
            <div class="field">
              <label>Banner Image (JPEG / PNG / WebP / AVIF, max 8 MB)</label>
              <div class="upload-drop">
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                  <label class="btn btn-outline btn-sm" style="margin:0;cursor:pointer;">
                    ${currentImgUrl ? 'Replace Image' : 'Upload Image'}
                    <input id="${formId}File" type="file" accept="image/jpeg,image/png,image/webp,image/avif" style="display:none;" />
                  </label>
                  ${currentImgUrl ? `<button id="${formId}RemoveImg" type="button" class="btn btn-danger btn-sm">Remove Image</button>` : ''}
                </div>
                <span style="font-size:0.74rem;color:var(--text-muted);">${isDesktop ? 'Recommended: 1600×1000 landscape' : 'Recommended: 1080×1350 portrait'}</span>
              </div>
              <div class="upload-progress"><div id="${formId}Prog" class="upload-progress-bar"></div></div>
            </div>

            <div class="field">
              <label for="${formId}Title">Hero Title</label>
              <input id="${formId}Title" class="input" value="${esc(row?.title ?? defaultTitle)}" placeholder="${esc(defaultTitle)}" />
            </div>
            <div class="field">
              <label for="${formId}Sub">Subtitle / Description</label>
              <textarea id="${formId}Sub" class="textarea" rows="2" placeholder="${esc(defaultSub)}">${esc(row?.subtitle ?? defaultSub)}</textarea>
            </div>
            <div class="grid-2">
              <div class="field">
                <label for="${formId}Cta">CTA Button Text</label>
                <input id="${formId}Cta" class="input" value="${esc(row?.cta_text ?? defaultCta)}" placeholder="${esc(defaultCta)}" />
              </div>
              <div class="field">
                <label for="${formId}Url">CTA Destination URL</label>
                <input id="${formId}Url" class="input" value="${esc(row?.cta_url ?? defaultUrl)}" placeholder="#collectionSection or https://..." />
              </div>
            </div>
            <div class="grid-3">
              <div class="field">
                <label for="${formId}Order">Display Order</label>
                <input id="${formId}Order" type="number" class="input" value="${row?.display_order ?? 0}" />
              </div>
              <div class="field">
                <label for="${formId}Start">Start Date (Optional)</label>
                <input id="${formId}Start" type="datetime-local" class="input" value="${toDatetimeLocal(row?.starts_at)}" />
              </div>
              <div class="field">
                <label for="${formId}End">End Date (Optional)</label>
                <input id="${formId}End" type="datetime-local" class="input" value="${toDatetimeLocal(row?.ends_at)}" />
              </div>
            </div>
            <div class="field">
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                <input id="${formId}Active" type="checkbox" ${row ? (row.is_active ? 'checked' : '') : 'checked'} /> Active (eligible to show publicly when published)
              </label>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;padding-top:6px;">
              <button id="${formId}SaveDraft" type="button" class="btn btn-outline">Save Draft</button>
              <button id="${formId}Publish" type="button" class="btn btn-primary">Publish Live</button>
              ${row?.status === 'published' ? `<button id="${formId}Unpublish" type="button" class="btn btn-danger">Unpublish</button>` : ''}
            </div>
          </div>

          <div>
            <div style="font-size:0.74rem;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);margin-bottom:8px;">
              Live ${isDesktop ? 'Desktop' : 'Mobile'} Preview
            </div>
            ${isDesktop ? `
              <div class="preview-desktop-shell">
                <div class="preview-browser-bar">
                  <span class="preview-dot"></span><span class="preview-dot"></span><span class="preview-dot"></span>
                  <span style="margin-left:8px;">velora.in — Desktop Storefront</span>
                </div>
                <div class="preview-desktop-hero">
                  <div class="preview-desktop-copy">
                    <span class="preview-desktop-eyebrow">Erode · Direct Garment House</span>
                    <h4 id="${formId}PrevTitle" class="preview-desktop-title">${esc(row?.title ?? defaultTitle)}</h4>
                    <p id="${formId}PrevSub" class="preview-desktop-sub">${esc(row?.subtitle ?? defaultSub)}</p>
                    <span id="${formId}PrevCta" class="preview-desktop-cta">${esc(row?.cta_text ?? defaultCta)}</span>
                  </div>
                  <div id="${formId}PrevMedia" class="preview-desktop-media">
                    ${currentImgUrl ? `<img src="${esc(currentImgUrl)}" alt="Desktop hero preview" />` : '<span>No image uploaded yet</span>'}
                  </div>
                </div>
              </div>
            ` : `
              <div class="preview-mobile-stage">
                <div class="preview-phone-frame">
                  <div class="preview-phone-notch"><div class="preview-phone-pill"></div></div>
                  <div class="preview-phone-hdr"><span>VÉLORA</span><span style="font-size:0.75rem;letter-spacing:0;">🛍</span></div>
                  <div class="preview-phone-hero">
                    <div id="${formId}PrevMedia">${currentImgUrl ? `<img src="${esc(currentImgUrl)}" alt="Mobile hero preview" />` : ''}</div>
                    <div class="preview-phone-hero-scrim"></div>
                    <div class="preview-phone-hero-copy">
                      <h4 id="${formId}PrevTitle">${esc(row?.title ?? defaultTitle).replace(/\n/g, '<br>')}</h4>
                      <p id="${formId}PrevSub">${esc(row?.subtitle ?? defaultSub)}</p>
                      <span id="${formId}PrevCta" class="preview-phone-hero-cta">${esc(row?.cta_text ?? defaultCta)}</span>
                    </div>
                  </div>
                  <div style="padding:4px 12px 14px;display:flex;justify-content:space-between;opacity:0.45;font-size:0.65rem;">
                    <span>Home</span><span>Categories</span><span>Wishlist</span><span>Account</span>
                  </div>
                </div>
              </div>
            `}
          </div>
        </div>
      </div>
    `;

    const syncPreview = () => {
      const t = $(`${formId}Title`)?.value || '';
      const s = $(`${formId}Sub`)?.value || '';
      const c = $(`${formId}Cta`)?.value || '';
      const pt = $(`${formId}PrevTitle`);
      const ps = $(`${formId}PrevSub`);
      const pc = $(`${formId}PrevCta`);
      const pm = $(`${formId}PrevMedia`);
      if (pt) pt.innerHTML = esc(t).replace(/\n/g, '<br>');
      if (ps) ps.textContent = s;
      if (pc) pc.textContent = c || 'Explore';
      if (pm) {
        pm.innerHTML = currentImgUrl
          ? `<img src="${esc(currentImgUrl)}" alt="${esc(label)}" />`
          : (isDesktop ? '<span>No image uploaded yet</span>' : '');
      }
    };

    [`${formId}Title`, `${formId}Sub`, `${formId}Cta`].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('input', syncPreview);
    });

    const fileInput = $(`${formId}File`);
    if (fileInput) {
      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const oldPath = currentStoragePath;
          const up = await uploadWebsiteAsset(file, folder, $(`${formId}Prog`));
          currentImgUrl = up.publicUrl;
          currentStoragePath = up.storagePath;
          if (oldPath && oldPath !== currentStoragePath && row?.storage_path !== oldPath) {
            await removeWebsiteAsset(oldPath);
          }
          syncPreview();
          toast('Image uploaded. Click "Save Draft" or "Publish Live" to apply.', 'success');
        } catch (err) {
          toast(err.message || 'Image upload failed.', 'error');
        } finally {
          e.target.value = '';
        }
      });
    }

    const remBtn = $(`${formId}RemoveImg`);
    if (remBtn) {
      remBtn.onclick = () => {
        currentImgUrl = '';
        currentStoragePath = '';
        syncPreview();
        toast('Image removed from preview. Save or Publish to confirm.');
      };
    }

    const saveBanner = async (nextStatus) => {
      const payload = {
        placement,
        title: $(`${formId}Title`).value.trim(),
        subtitle: $(`${formId}Sub`).value.trim(),
        image_url: currentImgUrl || null,
        storage_path: currentStoragePath || null,
        cta_text: $(`${formId}Cta`).value.trim() || defaultCta,
        cta_url: $(`${formId}Url`).value.trim() || defaultUrl,
        is_active: nextStatus === 'published' ? Boolean($(`${formId}Active`).checked) : Boolean($(`${formId}Active`).checked),
        status: nextStatus,
        display_order: Number($(`${formId}Order`).value) || 0,
        starts_at: $(`${formId}Start`).value ? new Date($(`${formId}Start`).value).toISOString() : null,
        ends_at: $(`${formId}End`).value ? new Date($(`${formId}End`).value).toISOString() : null,
      };
      const oldDbPath = row?.storage_path || '';
      const res = row?.id
        ? await sb.from('website_banners').update(payload).eq('id', row.id).select().single()
        : await sb.from('website_banners').insert(payload).select().single();
      if (res.error) {
        toast(`Save failed: ${res.error.message}`, 'error');
        return;
      }
      if (oldDbPath && oldDbPath !== (currentStoragePath || '')) {
        await removeWebsiteAsset(oldDbPath);
      }
      try {
        await sb.rpc('log_admin_action', {
          p_action: nextStatus === 'published' ? 'publish_banner' : 'save_banner_draft',
          p_entity_type: 'website_banner',
          p_entity_id: res.data?.id || placement,
        });
      } catch (_) {}
      toast(nextStatus === 'published' ? `${label} published live.` : `${label} saved as draft.`, 'success');
      renderWebsiteTab();
    };

    $(`${formId}SaveDraft`).onclick = () => saveBanner('draft');
    $(`${formId}Publish`).onclick = () => saveBanner('published');
    const unpub = $(`${formId}Unpublish`);
    if (unpub) unpub.onclick = () => saveBanner('draft');

    if (isDesktop) {
      const edHost = document.createElement('div');
      edHost.style.marginTop = '20px';
      container.appendChild(edHost);
      await renderDesktopHeroTemplateEditor(edHost, currentImgUrl);
    }
  }

  async function renderDesktopHeroTemplateEditor(host, bgUrl) {
    const DEFAULTS = {
      scrimPct: 68,
      bgPosY: 25,
      eyebrow: { x: 3, y: 18, size: 11, color: '#f8f6f2', text: 'Erode · Direct Garment House', visible: true },
      title:   { x: 3, y: 24, size: 78, lh: 0.90, color: '#ffffff', text: 'NEW / SEASON', visible: true },
      lead:    { x: 3, y: 53, size: 13, width: 390, color: '#f0ece4', text: 'Sourced within 2 km from Erode partner shops. Inspected, measured & transparently priced before dispatch.', visible: true },
      buttons: { x: 3, y: 65, scale: 0.92, visible: true },
      ann:     { x: 3, y: 77, width: 360, scale: 0.92, visible: true }
    };

    let saved = null;
    try {
      const { data } = await sb.from('store_settings').select('value').eq('key', 'desktop_hero_template').maybeSingle();
      if (data && data.value && typeof data.value === 'object') saved = data.value;
    } catch (_) {}

    let cfg = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), saved || {});
    ['eyebrow', 'title', 'lead', 'buttons', 'ann'].forEach((k) => {
      cfg[k] = Object.assign({}, DEFAULTS[k], (saved && saved[k]) || {});
    });
    let selected = 'title';

    host.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Desktop Hero Visual Template Editor</div>
            <div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px;">
              Click and drag any layer independently on the canvas, or drag its gold corner handle to resize. Desktop only — Mobile never changes.
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="dhteReset" type="button" class="btn btn-outline btn-sm">Reset Default</button>
            <button id="dhteSave" type="button" class="btn btn-primary btn-sm">Save Template Live</button>
          </div>
        </div>
        <div style="padding:16px;display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:16px;align-items:start;">
          <div>
            <div id="dhteStage" style="position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;border-radius:10px;background:#0e0d0c;border:1px solid #2b2926;user-select:none;">
              <div id="dhteBg" style="position:absolute;inset:0;background-size:cover;background-position:center ${cfg.bgPosY}%;background-repeat:no-repeat;${bgUrl ? `background-image:url('${esc(bgUrl)}');` : 'background-image:radial-gradient(circle at 72% 35%, rgba(168,146,114,.32), transparent 46%),linear-gradient(122deg,#0c0b0a 0%,#191612 42%,#2b241c 68%,#12110f 100%);'}"></div>
              <div id="dhteScrim" style="position:absolute;inset:0;pointer-events:none;background:linear-gradient(90deg, rgba(9,8,7,${(cfg.scrimPct/100).toFixed(2)}) 0%, rgba(9,8,7,${(cfg.scrimPct*0.0065).toFixed(2)}) 42%, rgba(9,8,7,.14) 75%, rgba(9,8,7,.10) 100%);"></div>

              <div class="dhte-el" data-k="eyebrow" style="position:absolute;cursor:grab;transform-origin:top left;border:1px dashed transparent;padding:3px 5px;border-radius:4px;">
                <span class="dhte-lbl" style="display:none;position:absolute;top:-16px;left:0;background:#e5c687;color:#0d0c0b;font-size:9px;font-weight:700;padding:1px 5px;border-radius:3px;">Eyebrow</span>
                <span id="dhte-t-eyebrow" style="display:inline-flex;align-items:center;gap:8px;letter-spacing:0.2em;text-transform:uppercase;white-space:nowrap;font-family:Inter,sans-serif;"></span>
                <span class="dhte-rs" data-rs="eyebrow" style="display:none;position:absolute;right:-6px;bottom:-6px;width:11px;height:11px;background:#e5c687;border:2px solid #0d0c0b;border-radius:2px;cursor:nwse-resize;"></span>
              </div>

              <div class="dhte-el" data-k="title" style="position:absolute;cursor:grab;transform-origin:top left;border:1px dashed transparent;padding:3px 5px;border-radius:4px;">
                <span class="dhte-lbl" style="display:none;position:absolute;top:-16px;left:0;background:#e5c687;color:#0d0c0b;font-size:9px;font-weight:700;padding:1px 5px;border-radius:3px;">Title</span>
                <div id="dhte-t-title" style="font-family:'Cormorant Garamond',Georgia,serif;font-weight:400;text-transform:uppercase;white-space:pre-line;"></div>
                <span class="dhte-rs" data-rs="title" style="display:none;position:absolute;right:-6px;bottom:-6px;width:11px;height:11px;background:#e5c687;border:2px solid #0d0c0b;border-radius:2px;cursor:nwse-resize;"></span>
              </div>

              <div class="dhte-el" data-k="lead" style="position:absolute;cursor:grab;transform-origin:top left;border:1px dashed transparent;padding:3px 5px;border-radius:4px;">
                <span class="dhte-lbl" style="display:none;position:absolute;top:-16px;left:0;background:#e5c687;color:#0d0c0b;font-size:9px;font-weight:700;padding:1px 5px;border-radius:3px;">Subtitle</span>
                <div id="dhte-t-lead" style="font-family:Inter,sans-serif;line-height:1.55;"></div>
                <span class="dhte-rs" data-rs="lead" style="display:none;position:absolute;right:-6px;bottom:-6px;width:11px;height:11px;background:#e5c687;border:2px solid #0d0c0b;border-radius:2px;cursor:nwse-resize;"></span>
              </div>

              <div class="dhte-el" data-k="buttons" style="position:absolute;cursor:grab;transform-origin:top left;border:1px dashed transparent;padding:3px 5px;border-radius:4px;">
                <span class="dhte-lbl" style="display:none;position:absolute;top:-16px;left:0;background:#e5c687;color:#0d0c0b;font-size:9px;font-weight:700;padding:1px 5px;border-radius:3px;">Buttons</span>
                <div style="display:flex;align-items:center;gap:14px;white-space:nowrap;">
                  <span style="border:1px solid rgba(255,255,255,0.88);background:rgba(14,13,12,.3);color:#fff;font-size:10px;letter-spacing:0.14em;text-transform:uppercase;padding:9px 18px;">Explore Collection →</span>
                  <span style="color:#fff;font-size:11px;border-bottom:1px solid rgba(255,255,255,0.68);padding-bottom:2px;">See How We Price</span>
                </div>
                <span class="dhte-rs" data-rs="buttons" style="display:none;position:absolute;right:-6px;bottom:-6px;width:11px;height:11px;background:#e5c687;border:2px solid #0d0c0b;border-radius:2px;cursor:nwse-resize;"></span>
              </div>

              <div class="dhte-el" data-k="ann" style="position:absolute;cursor:grab;transform-origin:top left;border:1px dashed transparent;padding:3px 5px;border-radius:4px;">
                <span class="dhte-lbl" style="display:none;position:absolute;top:-16px;left:0;background:#e5c687;color:#0d0c0b;font-size:9px;font-weight:700;padding:1px 5px;border-radius:3px;">Announcement</span>
                <div id="dhte-t-ann" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-radius:8px;background:rgba(16,22,36,.88);border:1px solid rgba(255,255,255,.22);color:#fff;">
                  <div>
                    <div style="font-size:8px;letter-spacing:.14em;text-transform:uppercase;color:#e5c687;font-weight:700;">Weekly Drop</div>
                    <div style="font-size:12px;font-weight:700;white-space:nowrap;">ANNOUNCEMENT CARD</div>
                  </div>
                  <span style="background:#fff;color:#0d0c0b;font-size:9px;font-weight:700;padding:4px 9px;border-radius:99px;">SHOP</span>
                </div>
                <span class="dhte-rs" data-rs="ann" style="display:none;position:absolute;right:-6px;bottom:-6px;width:11px;height:11px;background:#e5c687;border:2px solid #0d0c0b;border-radius:2px;cursor:nwse-resize;"></span>
              </div>
            </div>
          </div>

          <div style="border:1px solid var(--border);border-radius:10px;padding:12px;background:var(--surface,#faf8f4);display:flex;flex-direction:column;gap:10px;font-size:0.78rem;">
            <div style="font-weight:700;font-size:0.72rem;letter-spacing:0.1em;text-transform:uppercase;">Select Layer</div>
            <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:5px;" id="dhtePills">
              ${[['eyebrow','Eyebrow'],['title','Title'],['lead','Subtitle'],['buttons','Buttons'],['ann','Announcement']].map(([k,lbl]) =>
                `<button type="button" data-dhte-pill="${k}" class="btn btn-sm ${k === selected ? 'btn-primary' : 'btn-outline'}" style="${k === 'ann' ? 'grid-column:span 2;' : ''}">${lbl}</button>`
              ).join('')}
            </div>

            <div id="dhteInsp" style="border-top:1px solid var(--border);padding-top:10px;display:flex;flex-direction:column;gap:8px;"></div>

            <div style="border-top:1px solid var(--border);padding-top:10px;display:flex;flex-direction:column;gap:6px;">
              <label style="display:flex;justify-content:space-between;"><span>Dark Overlay (Scrim)</span><strong id="dhteScrimLbl">${cfg.scrimPct}%</strong></label>
              <input id="dhteScrimIn" type="range" min="0" max="90" value="${cfg.scrimPct}" />
              <label style="display:flex;justify-content:space-between;"><span>Photo Focal Y</span><strong id="dhteBgYLbl">${cfg.bgPosY}%</strong></label>
              <input id="dhteBgYIn" type="range" min="0" max="100" value="${cfg.bgPosY}" />
            </div>
          </div>
        </div>
      </div>
    `;

    const stage = $('dhteStage');
    const applyAll = () => {
      $('dhteBg').style.backgroundPosition = `center ${cfg.bgPosY}%`;
      const a = cfg.scrimPct / 100;
      $('dhteScrim').style.background = `linear-gradient(90deg, rgba(9,8,7,${a.toFixed(2)}) 0%, rgba(9,8,7,${(a*0.65).toFixed(2)}) 42%, rgba(9,8,7,.14) 75%, rgba(9,8,7,.10) 100%)`;

      stage.querySelectorAll('.dhte-el').forEach((el) => {
        const k = el.dataset.k;
        const c = cfg[k];
        el.style.left = c.x + '%';
        el.style.top = c.y + '%';
        el.style.opacity = c.visible === false ? '0.28' : '1';
        el.style.borderColor = k === selected ? '#e5c687' : 'transparent';
        el.querySelector('.dhte-lbl').style.display = k === selected ? 'inline-block' : 'none';
        el.querySelector('.dhte-rs').style.display = k === selected ? 'block' : 'none';
        if (k === 'eyebrow') {
          const t = $('dhte-t-eyebrow');
          t.style.fontSize = Math.max(7, c.size * 0.78) + 'px';
          t.style.color = c.color;
          t.textContent = c.text;
        } else if (k === 'title') {
          const t = $('dhte-t-title');
          t.style.fontSize = Math.max(14, c.size * 0.65) + 'px';
          t.style.lineHeight = String(c.lh);
          t.style.color = c.color;
          const parts = String(c.text || '').split('/').map((s) => s.trim()).filter(Boolean);
          t.innerHTML = parts.map((p, i) => (i === parts.length - 1 && parts.length > 1 ? `<em style="font-style:italic;">${esc(p)}</em>` : esc(p))).join('\n');
        } else if (k === 'lead') {
          const t = $('dhte-t-lead');
          t.style.fontSize = Math.max(8, c.size * 0.78) + 'px';
          t.style.width = Math.max(140, Math.round(c.width * 0.68)) + 'px';
          t.style.color = c.color;
          t.textContent = c.text;
        } else if (k === 'buttons') {
          el.style.transform = `scale(${c.scale})`;
        } else if (k === 'ann') {
          $('dhte-t-ann').style.width = Math.max(150, Math.round(c.width * 0.68)) + 'px';
          el.style.transform = `scale(${c.scale})`;
        }
      });

      host.querySelectorAll('[data-dhte-pill]').forEach((b) => {
        b.className = `btn btn-sm ${b.dataset.dhtePill === selected ? 'btn-primary' : 'btn-outline'}`;
      });
    };

    const renderInsp = () => {
      const c = cfg[selected];
      let h = `<div style="display:flex;justify-content:space-between;font-size:0.74rem;"><strong>${selected.toUpperCase()}</strong><span>X ${c.x.toFixed(0)}% · Y ${c.y.toFixed(0)}%</span></div>`;
      if (selected === 'eyebrow') {
        h += `<input id="di-txt" class="input" value="${esc(c.text)}" />`;
        h += `<label style="display:flex;justify-content:space-between;"><span>Font Size</span><strong>${c.size}px</strong></label><input id="di-size" type="range" min="8" max="28" value="${c.size}" />`;
        h += `<label style="display:flex;justify-content:space-between;align-items:center;"><span>Color</span><input id="di-col" type="color" value="${c.color}" /></label>`;
      } else if (selected === 'title') {
        h += `<div style="font-size:0.7rem;color:var(--text-muted);">Use <code>/</code> for line break (last line italic)</div>`;
        h += `<input id="di-txt" class="input" value="${esc(c.text)}" />`;
        h += `<label style="display:flex;justify-content:space-between;"><span>Font Size</span><strong>${c.size}px</strong></label><input id="di-size" type="range" min="24" max="150" value="${c.size}" />`;
        h += `<label style="display:flex;justify-content:space-between;"><span>Line Height</span><strong>${c.lh.toFixed(2)}</strong></label><input id="di-lh" type="range" min="75" max="140" value="${Math.round(c.lh*100)}" />`;
        h += `<label style="display:flex;justify-content:space-between;align-items:center;"><span>Color</span><input id="di-col" type="color" value="${c.color}" /></label>`;
      } else if (selected === 'lead') {
        h += `<textarea id="di-txt" class="input" rows="2">${esc(c.text)}</textarea>`;
        h += `<label style="display:flex;justify-content:space-between;"><span>Font Size</span><strong>${c.size}px</strong></label><input id="di-size" type="range" min="10" max="28" value="${c.size}" />`;
        h += `<label style="display:flex;justify-content:space-between;"><span>Width</span><strong>${c.width}px</strong></label><input id="di-w" type="range" min="200" max="760" value="${c.width}" />`;
        h += `<label style="display:flex;justify-content:space-between;align-items:center;"><span>Color</span><input id="di-col" type="color" value="${c.color}" /></label>`;
      } else if (selected === 'buttons') {
        h += `<label style="display:flex;justify-content:space-between;"><span>Scale</span><strong>${Math.round(c.scale*100)}%</strong></label><input id="di-scale" type="range" min="60" max="160" value="${Math.round(c.scale*100)}" />`;
      } else if (selected === 'ann') {
        h += `<label style="display:flex;justify-content:space-between;"><span>Card Width</span><strong>${c.width}px</strong></label><input id="di-w" type="range" min="220" max="700" value="${c.width}" />`;
        h += `<label style="display:flex;justify-content:space-between;"><span>Scale</span><strong>${Math.round(c.scale*100)}%</strong></label><input id="di-scale" type="range" min="50" max="180" value="${Math.round(c.scale*100)}" />`;
      }
      h += `<button id="di-vis" type="button" class="btn btn-outline btn-sm">${c.visible === false ? 'Show Layer' : 'Hide Layer'}</button>`;
      $('dhteInsp').innerHTML = h;

      const b = (id, fn) => { const n = $(id); if (n) n.oninput = fn; };
      b('di-txt', (e) => { c.text = e.target.value; applyAll(); });
      b('di-size', (e) => { c.size = Number(e.target.value); applyAll(); renderInsp(); });
      b('di-lh', (e) => { c.lh = Number(e.target.value) / 100; applyAll(); renderInsp(); });
      b('di-w', (e) => { c.width = Number(e.target.value); applyAll(); renderInsp(); });
      b('di-scale', (e) => { c.scale = Number(e.target.value) / 100; applyAll(); renderInsp(); });
      b('di-col', (e) => { c.color = e.target.value; applyAll(); });
      if ($('di-vis')) $('di-vis').onclick = () => { c.visible = c.visible === false; applyAll(); renderInsp(); };
    };

    stage.querySelectorAll('.dhte-el').forEach((el) => {
      const k = el.dataset.k;
      el.addEventListener('pointerdown', (e) => {
        selected = k;
        const isRs = e.target.classList.contains('dhte-rs');
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        const rect = stage.getBoundingClientRect();
        const sx = e.clientX, sy = e.clientY;
        const orig = { ...cfg[k] };
        applyAll();
        renderInsp();

        const move = (ev) => {
          const dx = ev.clientX - sx, dy = ev.clientY - sy;
          if (isRs) {
            if (k === 'title' || k === 'eyebrow' || k === 'lead') {
              const mn = k === 'title' ? 24 : (k === 'lead' ? 10 : 8);
              const mx = k === 'title' ? 150 : (k === 'lead' ? 28 : 28);
              cfg[k].size = Math.round(Math.max(mn, Math.min(mx, orig.size + dx * 0.35)));
            } else if (k === 'buttons') {
              cfg[k].scale = Math.max(0.6, Math.min(1.6, +(orig.scale + dx * 0.004).toFixed(2)));
            } else if (k === 'ann') {
              cfg[k].width = Math.round(Math.max(220, Math.min(700, orig.width + dx * 1.4)));
            }
          } else {
            cfg[k].x = +Math.max(0, Math.min(90, orig.x + (dx / rect.width) * 100)).toFixed(1);
            cfg[k].y = +Math.max(0, Math.min(90, orig.y + (dy / rect.height) * 100)).toFixed(1);
          }
          applyAll();
          renderInsp();
        };
        const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      });
    });

    host.querySelectorAll('[data-dhte-pill]').forEach((b) => {
      b.onclick = () => { selected = b.dataset.dhtePill; applyAll(); renderInsp(); };
    });

    $('dhteScrimIn').oninput = (e) => { cfg.scrimPct = Number(e.target.value); $('dhteScrimLbl').textContent = cfg.scrimPct + '%'; applyAll(); };
    $('dhteBgYIn').oninput = (e) => { cfg.bgPosY = Number(e.target.value); $('dhteBgYLbl').textContent = cfg.bgPosY + '%'; applyAll(); };

    $('dhteReset').onclick = () => {
      cfg = JSON.parse(JSON.stringify(DEFAULTS));
      $('dhteScrimIn').value = cfg.scrimPct; $('dhteScrimLbl').textContent = cfg.scrimPct + '%';
      $('dhteBgYIn').value = cfg.bgPosY; $('dhteBgYLbl').textContent = cfg.bgPosY + '%';
      applyAll(); renderInsp();
    };

    $('dhteSave').onclick = async () => {
      const btn = $('dhteSave');
      btn.disabled = true; btn.textContent = 'Saving...';
      try {
        const { error } = await sb.from('store_settings').upsert({
          key: 'desktop_hero_template',
          value: cfg,
          updated_at: new Date().toISOString()
        }, { onConflict: 'key' });
        if (error) throw new Error(error.message);
        toast('Desktop Hero template saved live.', 'success');
      } catch (err) {
        toast(`Save failed: ${err.message}`, 'error');
      } finally {
        btn.disabled = false; btn.textContent = 'Save Template Live';
      }
    };

    applyAll();
    renderInsp();
  }

  async function renderMobileWebsiteManager(container) {
    container.innerHTML = `<div id="mobHeroSection"></div><div id="mobCatBannersSection" style="margin-top:20px;"></div>`;
    await renderHeroBannerManager($('mobHeroSection'), 'mobile_hero');

    const catHost = $('mobCatBannersSection');
    const [{ data: cats, error: catErr }, { data: cbRows, error: cbErr }] = await Promise.all([
      sb.from('categories').select('*').order('display_order'),
      sb.from('category_banners').select('*'),
    ]);

    if (catErr) {
      catHost.innerHTML = `<div class="config-banner"><strong>Error loading categories:</strong> ${esc(catErr.message)}</div>`;
      return;
    }
    if (cbErr) {
      catHost.innerHTML = `<div class="config-banner"><strong>Category Banners Setup Required:</strong> Run <code>20261224000005_velora_admin_website_upgrade.sql</code> in Supabase SQL Editor.<br><span style="font-size:0.8rem;">${esc(cbErr.message)}</span></div>`;
      return;
    }

    const bannerByCat = {};
    (cbRows || []).forEach((b) => { bannerByCat[b.category_id] = b; });
    const list = cats || [];

    catHost.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Mobile Category Banners (${list.length})</div>
            <div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px;">
              Displayed inside the Mobile storefront when a customer opens a category. Syncs automatically when categories are added or deleted.
            </div>
          </div>
        </div>
        <div style="padding:18px;" class="cat-banner-grid" id="mobCatBannerGrid">
          ${list.length ? list.map((c) => {
            const b = bannerByCat[c.id] || null;
            const img = b?.image_url || c.mobile_banner_url || c.banner_image_url || c.image_url || '';
            const st = !b ? 'draft' : (b.status === 'published' && b.is_active ? 'published' : (b.status === 'published' ? 'inactive' : 'draft'));
            return `
              <div class="cat-banner-card" data-cb-card="${esc(c.id)}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <div>
                    <strong style="font-size:0.95rem;">${esc(c.name)}</strong>
                    <code style="margin-left:6px;font-size:0.72rem;">${esc(c.slug)}</code>
                  </div>
                  ${statusBadge(st)}
                </div>
                <div class="cat-banner-preview" data-cb-preview="${esc(c.id)}">
                  ${img ? `<img src="${esc(img)}" alt="${esc(c.name)}" />` : ''}
                  <div class="cat-banner-preview-scrim"></div>
                  <div class="cat-banner-preview-copy">
                    <strong data-cb-pt="${esc(c.id)}">${esc(b?.title || c.name)}</strong>
                    <span data-cb-ps="${esc(c.id)}">${esc(b?.subtitle || '')}</span>
                  </div>
                </div>
                <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                  <label class="btn btn-outline btn-sm" style="margin:0;cursor:pointer;">
                    ${img ? 'Replace Banner' : 'Upload Banner'}
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" data-cb-file="${esc(c.id)}" style="display:none;" />
                  </label>
                  ${b?.image_url ? `<button type="button" class="btn btn-danger btn-sm" data-cb-remove="${esc(c.id)}">Remove</button>` : ''}
                </div>
                <div class="upload-progress"><div class="upload-progress-bar" data-cb-prog="${esc(c.id)}"></div></div>
                <div class="field" style="margin:0;">
                  <label style="font-size:0.72rem;">Banner Title</label>
                  <input class="input" data-cb-title="${esc(c.id)}" value="${esc(b?.title || c.name)}" placeholder="${esc(c.name)}" />
                </div>
                <div class="field" style="margin:0;">
                  <label style="font-size:0.72rem;">Subtitle (Optional)</label>
                  <input class="input" data-cb-sub="${esc(c.id)}" value="${esc(b?.subtitle || '')}" placeholder="e.g. Tailored cotton & linen edits" />
                </div>
                <label style="display:flex;align-items:center;gap:6px;font-size:0.78rem;cursor:pointer;">
                  <input type="checkbox" data-cb-active="${esc(c.id)}" ${b ? (b.is_active ? 'checked' : '') : 'checked'} /> Visible on mobile category page
                </label>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-outline btn-sm" data-cb-save="${esc(c.id)}" data-cb-status="draft">Save Draft</button>
                  <button type="button" class="btn btn-primary btn-sm" data-cb-save="${esc(c.id)}" data-cb-status="published">Publish Live</button>
                </div>
              </div>
            `;
          }).join('') : '<div class="empty-box" style="grid-column:1/-1;">No categories yet. Add a category in the Categories tab first.</div>'}
        </div>
      </div>
    `;

    // Track staged uploads per category
    const staged = {};
    list.forEach((c) => {
      const b = bannerByCat[c.id];
      staged[c.id] = { image_url: b?.image_url || '', storage_path: b?.storage_path || '' };
    });

    const syncCardPreview = (catId, catName) => {
      const card = catHost.querySelector(`[data-cb-card="${catId}"]`);
      if (!card) return;
      const pv = card.querySelector(`[data-cb-preview="${catId}"]`);
      const tVal = card.querySelector(`[data-cb-title="${catId}"]`)?.value || catName;
      const sVal = card.querySelector(`[data-cb-sub="${catId}"]`)?.value || '';
      const img = staged[catId]?.image_url || '';
      pv.innerHTML = `
        ${img ? `<img src="${esc(img)}" alt="${esc(catName)}" />` : ''}
        <div class="cat-banner-preview-scrim"></div>
        <div class="cat-banner-preview-copy">
          <strong data-cb-pt="${esc(catId)}">${esc(tVal)}</strong>
          <span data-cb-ps="${esc(catId)}">${esc(sVal)}</span>
        </div>
      `;
    };

    list.forEach((c) => {
      const tIn = catHost.querySelector(`[data-cb-title="${c.id}"]`);
      const sIn = catHost.querySelector(`[data-cb-sub="${c.id}"]`);
      if (tIn) tIn.addEventListener('input', () => syncCardPreview(c.id, c.name));
      if (sIn) sIn.addEventListener('input', () => syncCardPreview(c.id, c.name));

      const fIn = catHost.querySelector(`[data-cb-file="${c.id}"]`);
      if (fIn) {
        fIn.addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          try {
            const prog = catHost.querySelector(`[data-cb-prog="${c.id}"]`);
            const up = await uploadWebsiteAsset(file, `category-banners/${c.id}`, prog);
            staged[c.id] = { image_url: up.publicUrl, storage_path: up.storagePath };
            syncCardPreview(c.id, c.name);
            toast(`Banner uploaded for "${c.name}". Click Save Draft or Publish Live.`, 'success');
          } catch (err) {
            toast(err.message || 'Upload failed.', 'error');
          } finally {
            e.target.value = '';
          }
        });
      }

      const rBtn = catHost.querySelector(`[data-cb-remove="${c.id}"]`);
      if (rBtn) {
        rBtn.onclick = () => {
          staged[c.id] = { image_url: '', storage_path: '' };
          syncCardPreview(c.id, c.name);
          toast(`Banner cleared for "${c.name}". Save or Publish to confirm.`);
        };
      }
    });

    catHost.querySelectorAll('[data-cb-save]').forEach((btn) => {
      btn.onclick = async () => {
        const catId = btn.dataset.cbSave;
        const status = btn.dataset.cbStatus;
        const cat = list.find((x) => x.id === catId);
        if (!cat) return;
        const existing = bannerByCat[catId];
        const card = catHost.querySelector(`[data-cb-card="${catId}"]`);
        const payload = {
          category_id: catId,
          title: card.querySelector(`[data-cb-title="${catId}"]`).value.trim() || cat.name,
          subtitle: card.querySelector(`[data-cb-sub="${catId}"]`).value.trim(),
          image_url: staged[catId]?.image_url || null,
          storage_path: staged[catId]?.storage_path || null,
          is_active: Boolean(card.querySelector(`[data-cb-active="${catId}"]`).checked),
          status,
        };
        const oldDbPath = existing?.storage_path || '';
        const res = existing?.id
          ? await sb.from('category_banners').update(payload).eq('id', existing.id)
          : await sb.from('category_banners').insert(payload);
        if (res.error) {
          toast(`Failed saving banner: ${res.error.message}`, 'error');
          return;
        }
        if (oldDbPath && oldDbPath !== (payload.storage_path || '')) {
          await removeWebsiteAsset(oldDbPath);
        }
        toast(`${cat.name} mobile banner ${status === 'published' ? 'published live' : 'saved as draft'}.`, 'success');
        await renderMobileWebsiteManager(container);
      };
    });
  }

  async function renderCouponsTab() {
    const { data: coupons } = await sb.from('coupons').select('*').order('created_at', { ascending: false });
    $('content').innerHTML = `
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Coupons &amp; Discounts</div></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Code</th><th>Label</th><th>Type</th><th>Value</th><th>Min Subtotal</th><th>Used</th><th>Status</th></tr></thead>
          <tbody>${(coupons || []).map((c) => `<tr><td><strong><code>${esc(c.code)}</code></strong></td><td>${esc(c.label)}</td><td>${esc(c.discount_type)}</td><td>${esc(c.value)}</td><td>${inr(c.min_subtotal_paise)}</td><td>${c.usage_count}</td><td>${statusBadge(c.is_active ? 'active' : 'hidden')}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>
    `;
  }

  // --------------------------------------------------------------------------
  // ADMIN 02: ORDER & SHIPPING MANAGER
  // --------------------------------------------------------------------------
  function normalizeOrderAddr(o) {
    let raw = o?.shipping_address ?? o?.shipping_address_snapshot ?? o?.billing_address_snapshot ?? {};
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed.startsWith('{')) {
        try { raw = JSON.parse(trimmed); } catch { return { rawText: trimmed }; }
      } else {
        return { rawText: trimmed };
      }
    }
    if (!raw || typeof raw !== 'object') return {};
    const name = raw.full_name || raw.name || raw.recipient_name || '';
    const phone = raw.phone || raw.mobile || raw.phone_number || '';
    const email = raw.email || '';
    const line1 = raw.house_flat || raw.address_line1 || raw.line1 || raw.flat || raw.house || raw.door_no || '';
    const line2 = raw.street_locality || raw.address_line2 || raw.line2 || raw.street || raw.locality || raw.area || '';
    const landmark = raw.landmark || '';
    const fullFallback = raw.address || raw.full_address || raw.formatted_address || '';
    const city = raw.city || raw.town || raw.district || '';
    const state = raw.state || raw.region || '';
    const pincode = raw.pincode || raw.postal_code || raw.zip || raw.pin || '';
    return { name, phone, email, line1, line2, landmark, fullFallback, city, state, pincode };
  }

  function getOrderCustomer(o) {
    const a = normalizeOrderAddr(o);
    const name = String(o?.customer_name || a.name || 'Customer').trim();
    const email = String(o?.customer_email || a.email || '').trim();
    const phone = String(o?.customer_phone_e164 || o?.customer_phone || a.phone || '').trim();
    return { name, email, phone };
  }

  function getOrderAddrLines(o) {
    const a = normalizeOrderAddr(o);
    if (a.rawText) return [a.rawText];
    const streetParts = [a.line1, a.line2].filter(Boolean);
    const streetLine = streetParts.length ? streetParts.join(', ') : (a.fullFallback || '');
    const landmarkLine = a.landmark ? `Landmark: ${a.landmark}` : '';
    const cityState = [a.city, a.state].filter(Boolean).join(', ');
    const cityLine = [cityState, a.pincode ? `— ${a.pincode}` : ''].filter(Boolean).join(' ');
    return [streetLine, landmarkLine, cityLine].filter(Boolean);
  }

  function getOrderItemDisplay(i) {
    const name = String(i?.product_name || i?.title || i?.name || 'Item').trim();
    const qty = Math.max(1, Number(i?.quantity ?? i?.qty ?? 1) || 1);
    const color = String(i?.selected_color || i?.color_name || i?.color || '').trim();
    const size = String(i?.selected_size || i?.size || '').trim();
    const sku = String(i?.variant_sku || i?.sku || '').trim();
    const variant = [color, size].filter(Boolean).join(' / ') || 'Standard';
    const unitPaise = Number(i?.unit_price_paise ?? i?.price_paise ?? 0) || 0;
    const linePaise = Number(i?.line_total_paise ?? (unitPaise * qty)) || 0;
    return { name, qty, color, size, sku, variant, unitPaise, linePaise };
  }

  function toIstDateKey(ts) {
    if (!ts) return '';
    const d = ts instanceof Date ? ts : new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  }

  function shiftIstDateKey(daysDelta) {
    const base = new Date();
    base.setUTCDate(base.getUTCDate() + daysDelta);
    return toIstDateKey(base);
  }

  function openPackingSlipsPrint(ordersList, docTitle = 'Packing Slips') {
    if (!ordersList || !ordersList.length) {
      toast('No packable orders found for the selected period.');
      return;
    }
    const w = window.open('', '_blank', 'width=920,height=780');
    if (!w) {
      toast('Please allow popups to open packing slips.');
      return;
    }
    const generatedAt = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
    const slipsHtml = ordersList.map((o, idx) => {
      const sh = Array.isArray(o.shipments) ? o.shipments[0] : o.shipments;
      const cust = getOrderCustomer(o);
      const addrLines = getOrderAddrLines(o);
      const items = (o.order_items || []).map(getOrderItemDisplay);
      const ordStatus = String(o.order_status || o.status || 'pending_payment').replace(/_/g, ' ').toUpperCase();
      const payStatus = String(o.payment_status || 'pending').toUpperCase();
      const payMethod = String(o.payment_method || (payStatus === 'COD' ? 'COD' : 'Prepaid')).toUpperCase();
      const totalUnits = items.reduce((s, it) => s + (it.qty || 1), 0);
      const itemsSub = items.reduce((s, it) => s + (it.linePaise || 0), 0);
      const shipPaise = Number(o.shipping_paise ?? o.shipping_fee_paise ?? 0) || 0;
      const discPaise = Number(o.discount_paise ?? 0) || 0;
      const grandPaise = Number(o.total_paise ?? (itemsSub + shipPaise - discPaise)) || 0;
      const placed = o.created_at ? new Date(o.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—';
      const rowsHtml = items.length
        ? items.map((it, iIdx) => `
            <tr>
              <td class="c">${iIdx + 1}</td>
              <td><strong>${esc(it.name)}</strong>${it.sku ? `<div class="muted">SKU: ${esc(it.sku)}</div>` : ''}</td>
              <td>${esc(it.variant)}</td>
              <td class="c"><strong>${it.qty}</strong></td>
              <td class="r">${inr(it.unitPaise || (it.qty ? Math.round(it.linePaise / it.qty) : 0))}</td>
              <td class="r"><strong>${inr(it.linePaise)}</strong></td>
            </tr>
          `).join('')
        : `<tr><td colspan="6" class="c muted">No line items recorded</td></tr>`;

      return `
        <section class="slip">
          <div class="slip-head">
            <div>
              <div class="brand">VÉLORA</div>
              <div class="brand-sub">Direct Garment House · Erode, Tamil Nadu</div>
            </div>
            <div class="slip-tag">
              <div class="tag-label">PACKING SLIP</div>
              <div class="tag-ord">${esc(o.order_number || o.id)}</div>
              <div class="muted">Slip ${idx + 1} of ${ordersList.length}</div>
            </div>
          </div>

          <div class="meta-grid">
            <div class="box">
              <div class="box-title">SHIP TO</div>
              <div class="ship-name">${esc(cust.name)}</div>
              ${addrLines.map((ln) => `<div>${esc(ln)}</div>`).join('') || '<div class="muted">No delivery address recorded</div>'}
              <div class="contact-line">
                ${cust.phone ? `<strong>Phone:</strong> ${esc(cust.phone)}` : '<strong>Phone:</strong> —'}
                ${cust.email ? `<br><strong>Email:</strong> ${esc(cust.email)}` : ''}
              </div>
            </div>
            <div class="box">
              <div class="box-title">ORDER DETAILS</div>
              <div class="kv"><span>Order Date (IST):</span><strong>${esc(placed)}</strong></div>
              <div class="kv"><span>Order Status:</span><strong>${esc(ordStatus)}</strong></div>
              <div class="kv"><span>Payment:</span><strong>${esc(payStatus)} (${esc(payMethod)})</strong></div>
              ${o.razorpay_payment_id ? `<div class="kv"><span>Payment ID:</span><code>${esc(o.razorpay_payment_id)}</code></div>` : ''}
              ${sh?.awb_number ? `<div class="kv"><span>AWB / Courier:</span><strong>${esc(sh.awb_number)}${sh.courier_name ? ` (${esc(sh.courier_name)})` : ''}</strong></div>` : ''}
              <div class="kv"><span>Total Units:</span><strong>${totalUnits} pc${totalUnits === 1 ? '' : 's'}</strong></div>
            </div>
          </div>

          <table class="items-tbl">
            <thead>
              <tr>
                <th class="c" style="width:38px;">#</th>
                <th>Product</th>
                <th style="width:150px;">Colour / Size</th>
                <th class="c" style="width:54px;">Qty</th>
                <th class="r" style="width:96px;">Unit Price</th>
                <th class="r" style="width:104px;">Amount</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>

          <div class="totals-wrap">
            <div class="pack-check">
              <div class="box-title">DISPATCH CHECK</div>
              <div>☐ Items &amp; sizes verified</div>
              <div>☐ Quality &amp; press checked</div>
              <div>☐ Sealed &amp; label attached</div>
            </div>
            <table class="totals-tbl">
              <tr><td>Items Subtotal</td><td class="r">${inr(itemsSub)}</td></tr>
              ${shipPaise > 0 ? `<tr><td>Shipping</td><td class="r">${inr(shipPaise)}</td></tr>` : ''}
              ${discPaise > 0 ? `<tr><td>Discount</td><td class="r">− ${inr(discPaise)}</td></tr>` : ''}
              <tr class="grand"><td>Order Total (Incl. GST)</td><td class="r">${inr(grandPaise)}</td></tr>
            </table>
          </div>

          <div class="slip-foot">
            <span>Thank you for choosing VÉLORA — Direct Garment House.</span>
            <span>Printed: ${esc(generatedAt)} IST</span>
          </div>
        </section>
      `;
    }).join('');

    w.document.write(`<!doctype html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>${esc(docTitle)}</title>
        <style>
          @page { size: A4; margin: 12mm; }
          * { box-sizing: border-box; }
          body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #111; background: #f3f4f6; font-size: 12.5px; line-height: 1.45; }
          .print-bar { position: sticky; top: 0; z-index: 10; display: flex; justify-content: space-between; align-items: center; padding: 12px 20px; background: #111; color: #fff; }
          .print-bar button { padding: 8px 16px; border: 0; border-radius: 6px; background: #d4af37; color: #111; font-weight: 700; cursor: pointer; font-size: 13px; }
          .print-bar button.sec { background: #333; color: #fff; margin-left: 8px; }
          .slip { background: #fff; width: 210mm; max-width: calc(100% - 24px); margin: 18px auto; padding: 20px 24px; border: 1px solid #e5e7eb; border-radius: 6px; page-break-after: always; break-after: page; }
          .slip:last-child { page-break-after: auto; break-after: auto; }
          .slip-head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 14px; }
          .brand { font-size: 22px; font-weight: 800; letter-spacing: 0.14em; }
          .brand-sub { font-size: 11px; color: #555; margin-top: 2px; }
          .slip-tag { text-align: right; }
          .tag-label { font-size: 11px; font-weight: 700; letter-spacing: 0.12em; color: #555; }
          .tag-ord { font-size: 15px; font-weight: 800; margin-top: 2px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
          .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px; }
          .box { border: 1px solid #d1d5db; border-radius: 6px; padding: 10px 12px; }
          .box-title { font-size: 10px; font-weight: 800; letter-spacing: 0.1em; color: #666; margin-bottom: 6px; }
          .ship-name { font-size: 14px; font-weight: 700; margin-bottom: 3px; }
          .contact-line { margin-top: 8px; padding-top: 6px; border-top: 1px dashed #d1d5db; font-size: 11.5px; }
          .kv { display: flex; justify-content: space-between; gap: 8px; font-size: 11.5px; margin-bottom: 3px; }
          .kv span { color: #555; }
          .items-tbl { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
          .items-tbl th, .items-tbl td { border: 1px solid #d1d5db; padding: 7px 9px; vertical-align: top; }
          .items-tbl th { background: #f8f9fa; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; text-align: left; }
          .c { text-align: center !important; }
          .r { text-align: right !important; }
          .muted { font-size: 10.5px; color: #666; }
          .totals-wrap { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 16px; }
          .pack-check { font-size: 11.5px; line-height: 1.75; border: 1px dashed #9ca3af; border-radius: 6px; padding: 9px 12px; min-width: 210px; }
          .totals-tbl { width: 280px; border-collapse: collapse; }
          .totals-tbl td { padding: 5px 8px; font-size: 12px; border-bottom: 1px solid #eee; }
          .totals-tbl tr.grand td { font-size: 13.5px; font-weight: 800; border-top: 2px solid #111; border-bottom: 2px solid #111; padding-top: 7px; padding-bottom: 7px; }
          .slip-foot { display: flex; justify-content: space-between; font-size: 10.5px; color: #666; border-top: 1px solid #e5e7eb; padding-top: 8px; }
          code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; }
          @media print {
            body { background: #fff; }
            .print-bar { display: none !important; }
            .slip { width: 100%; max-width: 100%; margin: 0; padding: 0; border: 0; border-radius: 0; }
          }
        </style>
      </head>
      <body>
        <div class="print-bar">
          <div><strong>${esc(docTitle)}</strong> · ${ordersList.length} order${ordersList.length === 1 ? '' : 's'}</div>
          <div>
            <button onclick="window.print()">Print / Save PDF</button>
            <button class="sec" onclick="window.close()">Close</button>
          </div>
        </div>
        ${slipsHtml}
      </body>
      </html>`);
    w.document.close();
  }

  const SHIP_PIPELINE = [
    'order_confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered'
  ];
  const MANAGER_STATUSES = [
    { id: 'incomplete', label: 'Incomplete', bg: '#FEF3C7', color: '#92400E', border: '#FCD34D' },
    { id: 'confirmed', label: 'Confirmed', bg: '#DBEAFE', color: '#1E40AF', border: '#93C5FD' },
    { id: 'complete', label: 'Complete', bg: '#DCFCE7', color: '#166534', border: '#86EFAC' },
  ];

  function isCapturedShippableOrder(o) {
    const ps = String(o?.payment_status || '').toLowerCase();
    const os = String(o?.order_status || o?.status || '').toLowerCase();
    if (!['captured', 'paid'].includes(ps)) return false;
    if (['pending_payment', 'cancelled', 'return_approved', 'returned', 'refund_initiated', 'refund_completed'].includes(os)) return false;
    return true;
  }

  async function loadManagerStatusMap() {
    try {
      const { data } = await sb.from('store_settings').select('value').eq('key', 'shipment_manager_status').maybeSingle();
      return (data && data.value && typeof data.value === 'object') ? { ...data.value } : {};
    } catch {
      return {};
    }
  }

  async function saveManagerStatus(orderId, newStatus, currentMap) {
    const next = { ...(currentMap || {}) };
    next[orderId] = newStatus;
    const { error } = await sb.from('store_settings').upsert({
      key: 'shipment_manager_status',
      value: next,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'key' });
    if (error) throw new Error(error.message);
    return next;
  }

  async function renderShipmentManagerTab() {
    const [{ data: orders, error }, mgrMapInitial] = await Promise.all([
      sb.from('orders')
        .select('*, order_items(*), shipments(*), order_status_history(*)')
        .order('created_at', { ascending: false }),
      loadManagerStatusMap(),
    ]);
    if (error) toast(`Could not load shipments: ${error.message}`);
    let mgrMap = mgrMapInitial || {};
    const allShipOrders = (orders || []).filter(isCapturedShippableOrder);
    const todayIst = toIstDateKey(new Date());

    const getMgr = (o) => {
      const v = String(mgrMap[o.id] || 'incomplete').toLowerCase();
      return ['incomplete', 'confirmed', 'complete'].includes(v) ? v : 'incomplete';
    };

    let activeMgrFilter = 'all';
    let activeOrdFilter = 'all';
    let activeDateFrom = '';
    let activeDateTo = '';

    $('content').innerHTML = `
      <div id="smKpiStrip" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px;margin-bottom:14px;"></div>
      <div class="panel">
        <div class="panel-head" style="flex-direction:column;align-items:stretch;gap:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
            <div>
              <div class="panel-title">Shipment Manager</div>
              <div style="font-size:0.75rem;color:var(--text-muted);margin-top:2px;">Captured &amp; confirmed paid orders only · Manager status is strictly internal (never shown to customers).</div>
            </div>
            <div class="toolbar" style="margin:0;">
              <button type="button" class="btn btn-primary btn-sm" id="smTodaySlipsBtn">Today's Packing Slips</button>
              <button type="button" class="btn btn-outline btn-sm" id="smFilteredSlipsBtn">Print Filtered Slips</button>
              <button type="button" class="btn btn-outline btn-sm" id="smRefreshBtn">Refresh</button>
            </div>
          </div>
          <div class="toolbar" style="margin:0;flex-wrap:wrap;gap:8px;align-items:center;">
            <input id="smSearch" class="input" style="width:220px;" placeholder="Order ID, name, phone, pincode, AWB" />
            <select id="smMgrFilter" class="select" style="width:160px;">
              <option value="all">Manager: All</option>
              <option value="incomplete">Manager: Incomplete</option>
              <option value="confirmed">Manager: Confirmed</option>
              <option value="complete">Manager: Complete</option>
            </select>
            <select id="smOrdFilter" class="select" style="width:170px;">
              <option value="all">Order: All Stages</option>
              ${SHIP_PIPELINE.map((s) => `<option value="${s}">${s.replace(/_/g, ' ').toUpperCase()}</option>`).join('')}
            </select>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
              <label style="font-size:0.74rem;color:var(--text-muted);">From</label>
              <input id="smDateFrom" type="date" class="input" style="width:138px;padding:5px 7px;" />
              <label style="font-size:0.74rem;color:var(--text-muted);">To</label>
              <input id="smDateTo" type="date" class="input" style="width:138px;padding:5px 7px;" />
              <button type="button" class="btn btn-outline btn-sm" id="smPresetToday">Today</button>
              <button type="button" class="btn btn-outline btn-sm" id="smPreset7d">7D</button>
              <button type="button" class="btn btn-outline btn-sm" id="smPreset30d">30D</button>
              <button type="button" class="btn btn-outline btn-sm" id="smDateClear">All</button>
            </div>
            <span id="smCountBadge" style="font-size:0.74rem;color:var(--text-muted);margin-left:auto;"></span>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order &amp; Date</th>
                <th>Customer &amp; Address</th>
                <th>Items</th>
                <th>Order Status<br><span style="font-weight:400;font-size:0.65rem;color:var(--text-muted);">(Customer-facing)</span></th>
                <th>Manager Status<br><span style="font-weight:400;font-size:0.65rem;color:var(--text-muted);">(Internal only)</span></th>
                <th>Parcel (cm / kg) &amp; Shiprocket</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="smRows"></tbody>
          </table>
        </div>
      </div>
    `;

    const drawKpis = () => {
      const todayCount = allShipOrders.filter((o) => toIstDateKey(o.created_at) === todayIst).length;
      const incompCount = allShipOrders.filter((o) => getMgr(o) === 'incomplete').length;
      const confCount = allShipOrders.filter((o) => getMgr(o) === 'confirmed').length;
      const compCount = allShipOrders.filter((o) => getMgr(o) === 'complete').length;
      const ofdCount = allShipOrders.filter((o) => String(o.order_status || '').toLowerCase() === 'out_for_delivery').length;
      const delivCount = allShipOrders.filter((o) => String(o.order_status || '').toLowerCase() === 'delivered').length;

      const cards = [
        { k: 'today', label: "Today's Orders", val: todayCount, accent: '#111827' },
        { k: 'incomplete', label: 'Incomplete', val: incompCount, accent: '#B45309' },
        { k: 'confirmed', label: 'Confirmed', val: confCount, accent: '#1D4ED8' },
        { k: 'complete', label: 'Complete', val: compCount, accent: '#15803D' },
        { k: 'ofd', label: 'Out for Delivery', val: ofdCount, accent: '#6D28D9' },
        { k: 'delivered', label: 'Delivered', val: delivCount, accent: '#047857' },
      ];
      $('smKpiStrip').innerHTML = cards.map((c) => `
        <button type="button" data-sm-kpi="${c.k}" class="panel" style="margin:0;padding:12px 14px;text-align:left;cursor:pointer;border-left:3px solid ${c.accent};transition:transform .12s ease;">
          <div class="kpi-label" style="margin-bottom:4px;">${c.label}</div>
          <div style="font-size:1.35rem;font-weight:700;color:${c.accent};">${c.val}</div>
        </button>
      `).join('');

      $('smKpiStrip').querySelectorAll('[data-sm-kpi]').forEach((btn) => {
        btn.onclick = () => {
          const k = btn.dataset.smKpi;
          if (k === 'today') {
            $('smDateFrom').value = todayIst;
            $('smDateTo').value = todayIst;
            activeDateFrom = todayIst;
            activeDateTo = todayIst;
            activeMgrFilter = 'all';
            activeOrdFilter = 'all';
          } else if (['incomplete', 'confirmed', 'complete'].includes(k)) {
            activeMgrFilter = k;
            activeOrdFilter = 'all';
          } else if (k === 'ofd') {
            activeOrdFilter = 'out_for_delivery';
            activeMgrFilter = 'all';
          } else if (k === 'delivered') {
            activeOrdFilter = 'delivered';
            activeMgrFilter = 'all';
          }
          $('smMgrFilter').value = activeMgrFilter;
          $('smOrdFilter').value = activeOrdFilter;
          draw();
        };
      });
    };

    let lastFiltered = [];

    const draw = () => {
      const q = $('smSearch').value.trim().toLowerCase();
      activeMgrFilter = $('smMgrFilter').value || 'all';
      activeOrdFilter = $('smOrdFilter').value || 'all';
      activeDateFrom = $('smDateFrom').value || '';
      activeDateTo = $('smDateTo').value || '';

      const list = allShipOrders.filter((o) => {
        const sh = Array.isArray(o.shipments) ? o.shipments[0] : o.shipments;
        const cust = getOrderCustomer(o);
        const addrText = getOrderAddrLines(o).join(' ').toLowerCase();
        const ordNo = String(o.order_number || o.id || '').toLowerCase();
        const awb = String(sh?.awb_number || '').toLowerCase();
        const ordSt = String(o.order_status || o.status || 'order_confirmed').toLowerCase();
        const mgrSt = getMgr(o);
        const dk = toIstDateKey(o.created_at);

        const okQ = !q || ordNo.includes(q) || cust.name.toLowerCase().includes(q) || cust.phone.toLowerCase().includes(q) || addrText.includes(q) || awb.includes(q);
        const okM = activeMgrFilter === 'all' || mgrSt === activeMgrFilter;
        const okO = activeOrdFilter === 'all' || ordSt === activeOrdFilter;
        const okFrom = !activeDateFrom || (dk && dk >= activeDateFrom);
        const okTo = !activeDateTo || (dk && dk <= activeDateTo);
        return okQ && okM && okO && okFrom && okTo;
      });
      lastFiltered = list;
      $('smCountBadge').textContent = `Showing ${list.length} of ${allShipOrders.length} paid order(s)`;

      $('smRows').innerHTML = list.length ? list.map((o) => {
        const sh = Array.isArray(o.shipments) ? o.shipments[0] : o.shipments;
        const cust = getOrderCustomer(o);
        const addrLines = getOrderAddrLines(o);
        const items = (o.order_items || []).map(getOrderItemDisplay);
        const ordSt = String(o.order_status || o.status || 'order_confirmed').toLowerCase();
        const mgrSt = getMgr(o);
        const mgrMeta = MANAGER_STATUSES.find((x) => x.id === mgrSt) || MANAGER_STATUSES[0];

        return `
          <tr data-sm-row="${o.id}">
            <td style="min-width:140px;">
              <strong><code>${esc(o.order_number || o.id)}</code></strong><br>
              <span style="font-size:0.71rem;color:var(--text-muted);">${o.created_at ? new Date(o.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : ''}</span><br>
              <span style="font-size:0.72rem;font-weight:700;">${inr(o.total_paise || 0)}</span>
              <span style="font-size:0.65rem;padding:1px 6px;border-radius:99px;background:#DCFCE7;color:#166534;font-weight:700;margin-left:4px;">PAID</span>
            </td>
            <td style="min-width:170px;max-width:220px;">
              <strong>${esc(cust.name)}</strong><br>
              <span style="font-size:0.73rem;">${cust.phone ? esc(cust.phone) : '—'}</span>
              <div style="font-size:0.71rem;color:var(--text-muted);margin-top:2px;line-height:1.3;">${esc(addrLines.join(', ') || 'No address')}</div>
            </td>
            <td style="min-width:145px;">
              ${items.length ? items.map((it) => `<div style="font-size:0.75rem;line-height:1.35;margin-bottom:2px;"><strong>${esc(it.name)}</strong> <span style="color:var(--text-muted);">× ${it.qty}${it.size ? ` · ${esc(it.size)}` : ''}</span></div>`).join('') : '<span style="font-size:0.74rem;color:var(--text-muted);">No items</span>'}
            </td>
            <td style="min-width:155px;">
              <select class="select" data-sm-ord-status="${o.id}" style="font-size:0.74rem;padding:5px 7px;width:100%;">
                ${SHIP_PIPELINE.map((s) => `<option value="${s}" ${ordSt === s ? 'selected' : ''}>${s.replace(/_/g, ' ').toUpperCase()}</option>`).join('')}
              </select>
            </td>
            <td style="min-width:130px;">
              <select class="select" data-sm-mgr-status="${o.id}" style="font-size:0.74rem;padding:5px 7px;width:100%;font-weight:700;background:${mgrMeta.bg};color:${mgrMeta.color};border-color:${mgrMeta.border};">
                ${MANAGER_STATUSES.map((m) => `<option value="${m.id}" ${mgrSt === m.id ? 'selected' : ''}>${m.label.toUpperCase()}</option>`).join('')}
              </select>
            </td>
            <td style="min-width:230px;">
              ${sh?.awb_number
                ? (() => {
                    const dIdx = ordSt === 'delivered' ? 2 : (ordSt === 'out_for_delivery' ? 1 : (ordSt === 'shipped' ? 0 : -1));
                    const trackUrl = sh.tracking_url || `https://shiprocket.co/tracking/${encodeURIComponent(sh.awb_number)}`;
                    return `
                      <div style="margin-bottom:6px;">
                        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:3px;margin-bottom:4px;">
                          ${['Shipped', 'OFD', 'Delivered'].map((lbl, i) => `<div><div style="height:4px;border-radius:99px;background:${i <= dIdx ? '#166534' : '#E5E0D5'};"></div><div style="font-size:0.6rem;font-weight:${i <= dIdx ? '700' : '500'};color:${i <= dIdx ? '#166534' : 'var(--text-muted)'};margin-top:2px;">${lbl}</div></div>`).join('')}
                        </div>
                        <div style="font-size:0.72rem;line-height:1.3;">
                          <strong>AWB:</strong> <code>${esc(sh.awb_number)}</code>
                          ${sh.courier_name ? ` · <span style="color:var(--text-muted);">${esc(sh.courier_name)}</span>` : ''}
                          · <a href="${esc(trackUrl)}" target="_blank" rel="noopener" style="text-decoration:underline;color:inherit;">Track ↗</a>
                        </div>
                      </div>`;
                  })()
                : `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:5px;">
                     <input type="number" min="1" step="0.5" value="30" class="input" data-sm-l="${o.id}" title="Length (cm)" placeholder="L" style="padding:4px;font-size:0.72rem;text-align:center;" />
                     <input type="number" min="1" step="0.5" value="22" class="input" data-sm-b="${o.id}" title="Breadth (cm)" placeholder="B" style="padding:4px;font-size:0.72rem;text-align:center;" />
                     <input type="number" min="1" step="0.5" value="5" class="input" data-sm-h="${o.id}" title="Height (cm)" placeholder="H" style="padding:4px;font-size:0.72rem;text-align:center;" />
                     <input type="number" min="0.1" step="0.05" value="0.5" class="input" data-sm-w="${o.id}" title="Weight (kg)" placeholder="kg" style="padding:4px;font-size:0.72rem;text-align:center;" />
                   </div>
                   <div data-sm-vol="${o.id}" style="font-size:0.66rem;color:var(--text-muted);margin-bottom:5px;">L×B×H cm · kg | Vol: 0.66 kg</div>`
              }
              <button type="button" class="btn btn-primary btn-sm" data-sm-push="${o.id}" style="width:100%;font-size:0.72rem;padding:5px 8px;">
                ${sh?.shiprocket_order_id ? 'Re-Push Shiprocket' : 'Push to Shiprocket'}
              </button>
            </td>
            <td style="min-width:108px;">
              <div style="display:flex;flex-direction:column;gap:5px;">
                <button type="button" class="btn btn-outline btn-sm" data-sm-slip="${o.id}" style="font-size:0.72rem;">Print Slip</button>
                <button type="button" class="btn btn-outline btn-sm" data-sm-view="${o.id}" style="font-size:0.72rem;">View Details</button>
              </div>
            </td>
          </tr>
        `;
      }).join('') : '<tr><td colspan="7" class="empty-box">No paid confirmed orders match this filter.</td></tr>';

      // Bind inline live volumetric weight previews
      $('smRows').querySelectorAll('[data-sm-row]').forEach((tr) => {
        const oid = tr.dataset.smRow;
        const lEl = tr.querySelector(`[data-sm-l="${oid}"]`);
        const bEl = tr.querySelector(`[data-sm-b="${oid}"]`);
        const hEl = tr.querySelector(`[data-sm-h="${oid}"]`);
        const wEl = tr.querySelector(`[data-sm-w="${oid}"]`);
        const vEl = tr.querySelector(`[data-sm-vol="${oid}"]`);
        if (!lEl || !vEl) return;
        const upd = () => {
          const l = Number(lEl.value) || 0, b = Number(bEl.value) || 0, h = Number(hEl.value) || 0, w = Number(wEl.value) || 0;
          const vol = (l * b * h) / 5000;
          const chg = Math.max(w, vol);
          vEl.textContent = `Vol: ${vol.toFixed(2)} kg · Chargeable: ${chg.toFixed(2)} kg`;
        };
        [lEl, bEl, hEl, wEl].forEach((el) => el.addEventListener('input', upd));
        upd();
      });

      // Bind Customer Order Status updates
      $('smRows').querySelectorAll('[data-sm-ord-status]').forEach((sel) => {
        sel.onchange = async () => {
          const oid = sel.dataset.smOrdStatus;
          const newStatus = sel.value;
          const ord = allShipOrders.find((x) => x.id === oid);
          if (!ord) return;
          const prev = ord.order_status || 'order_confirmed';
          sel.disabled = true;
          try {
            const { error: uErr } = await sb.from('orders').update({ order_status: newStatus }).eq('id', oid);
            if (uErr) throw new Error(uErr.message);
            try {
              await sb.from('order_status_history').insert({
                order_id: oid, previous_status: prev, new_status: newStatus, notes: 'Updated via Shipment Manager'
              });
            } catch {}
            ord.order_status = newStatus;
            toast(`Order status updated to ${newStatus.replace(/_/g, ' ').toUpperCase()}.`, 'success');
            drawKpis();
          } catch (err) {
            toast(`Status update failed: ${err.message}`, 'error');
            sel.value = prev;
          } finally {
            sel.disabled = false;
          }
        };
      });

      // Bind Manager-Only Internal Status updates
      $('smRows').querySelectorAll('[data-sm-mgr-status]').forEach((sel) => {
        sel.onchange = async () => {
          const oid = sel.dataset.smMgrStatus;
          const newMgr = sel.value;
          const prevMgr = getMgr({ id: oid });
          sel.disabled = true;
          try {
            mgrMap = await saveManagerStatus(oid, newMgr, mgrMap);
            const meta = MANAGER_STATUSES.find((x) => x.id === newMgr) || MANAGER_STATUSES[0];
            sel.style.background = meta.bg;
            sel.style.color = meta.color;
            sel.style.borderColor = meta.border;
            toast(`Manager status set to ${meta.label.toUpperCase()}.`, 'success');
            drawKpis();
            if (activeMgrFilter !== 'all') draw();
          } catch (err) {
            toast(`Could not save manager status: ${err.message}`, 'error');
            sel.value = prevMgr;
          } finally {
            sel.disabled = false;
          }
        };
      });

      // Bind inline Push to Shiprocket
      $('smRows').querySelectorAll('[data-sm-push]').forEach((btn) => {
        btn.onclick = async () => {
          const oid = btn.dataset.smPush;
          const row = btn.closest('tr');
          const length_cm = Number(row?.querySelector(`[data-sm-l="${oid}"]`)?.value || 30);
          const breadth_cm = Number(row?.querySelector(`[data-sm-b="${oid}"]`)?.value || 22);
          const height_cm = Number(row?.querySelector(`[data-sm-h="${oid}"]`)?.value || 5);
          const weight_kg = Number(row?.querySelector(`[data-sm-w="${oid}"]`)?.value || 0.5);
          if (!(length_cm > 0) || !(breadth_cm > 0) || !(height_cm > 0) || !(weight_kg >= 0.1)) {
            toast('Enter valid L, B, H (>0 cm) and Weight (≥0.1 kg).');
            return;
          }
          const origText = btn.textContent;
          btn.disabled = true;
          btn.textContent = 'Pushing…';
          try {
            const { data: { session } } = await sb.auth.getSession();
            const resp = await fetch(`${cfg.SUPABASE_URL}/functions/v1/shiprocket-sync`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'create_order', order_id: oid, length_cm, breadth_cm, height_cm, weight_kg }),
            });
            const res = await resp.json();
            if (!resp.ok) {
              toast(res.error || 'Shiprocket push failed.', 'error');
              btn.disabled = false;
              btn.textContent = origText;
              return;
            }
            toast(`Sent to Shiprocket! SR Order #${res.shiprocket_order_id} · Shipment #${res.shipment_id}`, 'success');
            await renderShipmentManagerTab();
          } catch (err) {
            toast(`Shiprocket error: ${err?.message || err}`, 'error');
            btn.disabled = false;
            btn.textContent = origText;
          }
        };
      });

      // Bind Print Slip & View Details
      $('smRows').querySelectorAll('[data-sm-slip]').forEach((b) => {
        b.onclick = () => {
          const ord = allShipOrders.find((x) => x.id === b.dataset.smSlip);
          if (ord) openPackingSlipsPrint([ord], `VÉLORA Packing Slip — ${ord.order_number || ord.id}`);
        };
      });
      $('smRows').querySelectorAll('[data-sm-view]').forEach((b) => {
        b.onclick = () => {
          const ord = allShipOrders.find((x) => x.id === b.dataset.smView);
          if (ord) openOrderDrawer(ord);
        };
      });
    };

    $('smRefreshBtn').onclick = () => renderShipmentManagerTab();
    $('smSearch').oninput = draw;
    $('smMgrFilter').onchange = draw;
    $('smOrdFilter').onchange = draw;
    $('smDateFrom').onchange = draw;
    $('smDateTo').onchange = draw;
    $('smPresetToday').onclick = () => { $('smDateFrom').value = todayIst; $('smDateTo').value = todayIst; draw(); };
    $('smPreset7d').onclick = () => { $('smDateFrom').value = shiftIstDateKey(-6); $('smDateTo').value = todayIst; draw(); };
    $('smPreset30d').onclick = () => { $('smDateFrom').value = shiftIstDateKey(-29); $('smDateTo').value = todayIst; draw(); };
    $('smDateClear').onclick = () => { $('smDateFrom').value = ''; $('smDateTo').value = ''; draw(); };
    $('smTodaySlipsBtn').onclick = () => {
      const todays = allShipOrders.filter((o) => toIstDateKey(o.created_at) === todayIst);
      openPackingSlipsPrint(todays, `VÉLORA Today's Packing Slips (${todayIst})`);
    };
    $('smFilteredSlipsBtn').onclick = () => {
      const fk = $('smDateFrom').value || 'All';
      const tk = $('smDateTo').value || 'All';
      openPackingSlipsPrint(lastFiltered, `VÉLORA Packing Slips (${fk} to ${tk})`);
    };

    drawKpis();
    draw();
  }

  async function renderOrdersTab(mode = 'orders') {
    let query = sb
      .from('orders')
      .select('*, order_items(*), shipments(*), order_status_history(*)')
      .order('created_at', { ascending: false });
    if (mode === 'returns') {
      query = query.in('order_status', ['cancelled', 'return_requested', 'return_approved', 'returned', 'refund_initiated', 'refund_completed']);
    }
    const { data: orders, error } = await query;
    if (error) {
      toast(`Could not load orders: ${error.message}`);
    }
    const allOrders = orders || [];
    const todayIst = toIstDateKey(new Date());

    $('content').innerHTML = `
      <div class="panel">
        <div class="panel-head" style="flex-direction:column;align-items:stretch;gap:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
            <div class="panel-title">${mode === 'returns' ? 'Cancellations & Returns' : mode === 'shipments' ? 'Shipping & AWB Management' : 'All Customer Orders'}</div>
            <div class="toolbar" style="margin:0;">
              ${mode === 'orders' ? `<button type="button" class="btn btn-primary btn-sm" id="ordTodaySlipsBtn">Get Today's Packing Slips</button>` : ''}
              ${mode === 'orders' ? `<button type="button" class="btn btn-outline btn-sm" id="ordFilteredSlipsBtn">Print Filtered Slips</button>` : ''}
              <button type="button" class="btn btn-outline btn-sm" id="ordRefreshBtn">Refresh</button>
            </div>
          </div>
          <div class="toolbar" style="margin:0;flex-wrap:wrap;gap:8px;align-items:center;">
            <input id="ordSearch" class="input" style="width:240px;" placeholder="Order ID, name, phone, email, product, pincode" />
            <select id="ordStatusFilter" class="select" style="width:165px;">
              <option value="all">All Statuses</option>
              ${ORDER_STATUSES.map((s) => `<option value="${s}">${s.replace(/_/g, ' ').toUpperCase()}</option>`).join('')}
            </select>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <label style="font-size:0.75rem;color:var(--text-muted);">From</label>
              <input id="ordDateFrom" type="date" class="input" style="width:142px;padding:6px 8px;" />
              <label style="font-size:0.75rem;color:var(--text-muted);">To</label>
              <input id="ordDateTo" type="date" class="input" style="width:142px;padding:6px 8px;" />
              <button type="button" class="btn btn-outline btn-sm" id="ordPresetToday">Today</button>
              <button type="button" class="btn btn-outline btn-sm" id="ordPreset7d">7D</button>
              <button type="button" class="btn btn-outline btn-sm" id="ordPreset30d">30D</button>
              <button type="button" class="btn btn-outline btn-sm" id="ordDateClear">All</button>
            </div>
            <span id="ordCountBadge" style="font-size:0.75rem;color:var(--text-muted);margin-left:auto;"></span>
          </div>
        </div>
        <div class="table-wrap"><table>
          <thead><tr><th>Order ID</th><th>Customer (Phone &amp; Email)</th><th>Delivery Address</th><th>Products &amp; Qty</th><th>Total</th><th>Status</th><th>Action</th></tr></thead>
          <tbody id="ordRows"></tbody>
        </table></div>
      </div>
    `;

    $('ordRefreshBtn').onclick = () => renderOrdersTab(mode);

    let lastFiltered = [];

    const draw = () => {
      const q = $('ordSearch').value.trim().toLowerCase();
      const sf = $('ordStatusFilter').value;
      const fromKey = $('ordDateFrom').value || '';
      const toKey = $('ordDateTo').value || '';
      const list = allOrders.filter((o) => {
        const cust = getOrderCustomer(o);
        const addrText = getOrderAddrLines(o).join(' ').toLowerCase();
        const itemsText = (o.order_items || []).map((i) => getOrderItemDisplay(i).name.toLowerCase()).join(' ');
        const ordNo = String(o.order_number || o.id || '').toLowerCase();
        const ordStatus = String(o.order_status || o.status || '').toLowerCase();
        const ordDateKey = toIstDateKey(o.created_at);
        const okQ = !q
          || ordNo.includes(q)
          || cust.name.toLowerCase().includes(q)
          || cust.email.toLowerCase().includes(q)
          || cust.phone.toLowerCase().includes(q)
          || addrText.includes(q)
          || itemsText.includes(q);
        const okS = sf === 'all' || ordStatus === sf;
        const okFrom = !fromKey || (ordDateKey && ordDateKey >= fromKey);
        const okTo = !toKey || (ordDateKey && ordDateKey <= toKey);
        return okQ && okS && okFrom && okTo;
      });
      lastFiltered = list;
      const badge = $('ordCountBadge');
      if (badge) {
        badge.textContent = `Showing ${list.length} of ${allOrders.length} orders`;
      }

      $('ordRows').innerHTML = list.length ? list.map((o) => {
        const sh = Array.isArray(o.shipments) ? o.shipments[0] : o.shipments;
        const cust = getOrderCustomer(o);
        const addrLines = getOrderAddrLines(o);
        const items = (o.order_items || []).map(getOrderItemDisplay);
        const ordStatus = o.order_status || o.status || 'pending_payment';
        const itemsHtml = items.length
          ? items.map((it) => `<div style="margin-bottom:4px;line-height:1.3;"><strong>${esc(it.name)}</strong> <span style="color:var(--text-muted);font-size:0.75rem;">× ${it.qty}${it.size ? ` · ${esc(it.size)}` : ''}</span></div>`).join('')
          : '<span style="color:var(--text-muted);font-size:0.75rem;">No items saved</span>';
        const addrHtml = addrLines.length
          ? addrLines.map((ln) => `<div style="font-size:0.74rem;line-height:1.35;">${esc(ln)}</div>`).join('')
          : '<span style="color:var(--text-muted);font-size:0.74rem;">No address recorded</span>';
        const phoneHtml = cust.phone
          ? `<a href="tel:${esc(cust.phone)}" style="color:inherit;text-decoration:none;">${esc(cust.phone)}</a>`
          : '<span style="color:var(--text-muted);">No phone</span>';
        const emailHtml = cust.email
          ? `<a href="mailto:${esc(cust.email)}" style="color:var(--text-muted);text-decoration:none;">${esc(cust.email)}</a>`
          : '<span style="color:var(--text-muted);">No email</span>';

        return `
          <tr>
            <td>
              <strong><code>${esc(o.order_number || o.id)}</code></strong><br>
              <span style="font-size:0.72rem;color:var(--text-muted);">${o.created_at ? new Date(o.created_at).toLocaleString('en-IN') : ''}</span>
              ${sh?.awb_number ? `<br><span style="font-size:0.72rem;">AWB: <code>${esc(sh.awb_number)}</code></span>` : ''}
            </td>
            <td style="min-width:190px;">
              <strong>${esc(cust.name)}</strong><br>
              <span style="font-size:0.76rem;">📞 ${phoneHtml}</span><br>
              <span style="font-size:0.74rem;">✉️ ${emailHtml}</span>
            </td>
            <td style="min-width:190px;max-width:240px;">${addrHtml}</td>
            <td style="min-width:180px;">${itemsHtml}</td>
            <td><strong>${inr(o.total_paise || 0)}</strong><br>${statusBadge(o.payment_status || 'pending')}</td>
            <td>${statusBadge(ordStatus)}</td>
            <td><button class="btn btn-outline btn-sm" data-open-ord="${o.id}">View / Manage</button></td>
          </tr>`;
      }).join('') : '<tr><td colspan="7" class="empty-box">No orders recorded yet. Real customer orders appear here automatically after verified checkout.</td></tr>';

      $('ordRows').querySelectorAll('[data-open-ord]').forEach((b) => b.onclick = () => openOrderDrawer(allOrders.find((x) => x.id === b.dataset.openOrd)));
    };
    $('ordSearch').oninput = draw;
    $('ordStatusFilter').onchange = draw;
    $('ordDateFrom').onchange = draw;
    $('ordDateTo').onchange = draw;
    $('ordPresetToday').onclick = () => {
      $('ordDateFrom').value = todayIst;
      $('ordDateTo').value = todayIst;
      draw();
    };
    $('ordPreset7d').onclick = () => {
      $('ordDateFrom').value = shiftIstDateKey(-6);
      $('ordDateTo').value = todayIst;
      draw();
    };
    $('ordPreset30d').onclick = () => {
      $('ordDateFrom').value = shiftIstDateKey(-29);
      $('ordDateTo').value = todayIst;
      draw();
    };
    $('ordDateClear').onclick = () => {
      $('ordDateFrom').value = '';
      $('ordDateTo').value = '';
      draw();
    };
    if ($('ordTodaySlipsBtn')) {
      $('ordTodaySlipsBtn').onclick = () => {
        const todaysPackable = allOrders.filter((o) => {
          const st = String(o.order_status || o.status || '').toLowerCase();
          return toIstDateKey(o.created_at) === todayIst && st !== 'pending_payment' && st !== 'cancelled';
        });
        openPackingSlipsPrint(todaysPackable, `VÉLORA Today's Packing Slips (${todayIst})`);
      };
    }
    if ($('ordFilteredSlipsBtn')) {
      $('ordFilteredSlipsBtn').onclick = () => {
        const packable = lastFiltered.filter((o) => {
          const st = String(o.order_status || o.status || '').toLowerCase();
          return st !== 'pending_payment' && st !== 'cancelled';
        });
        const fromKey = $('ordDateFrom').value || 'All';
        const toKey = $('ordDateTo').value || 'All';
        openPackingSlipsPrint(packable, `VÉLORA Packing Slips (${fromKey} to ${toKey})`);
      };
    }
    draw();
  }

  function openOrderDrawer(o) {
    if (!o) return;
    const sh = Array.isArray(o.shipments) ? o.shipments[0] : o.shipments;
    const cust = getOrderCustomer(o);
    const addrLines = getOrderAddrLines(o);
    const items = (o.order_items || []).map(getOrderItemDisplay);
    const ordStatus = o.order_status || o.status || 'pending_payment';
    const hist = (o.order_status_history || []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const canRefund = currentAdmin.role === 'super_admin' && (o.payment_status === 'captured' || o.payment_status === 'paid');
    const summaryText = [
      `ORDER ID: ${o.order_number || o.id}`,
      `DATE: ${o.created_at ? new Date(o.created_at).toLocaleString('en-IN') : ''}`,
      `CUSTOMER: ${cust.name}`,
      `PHONE: ${cust.phone || '—'}`,
      `EMAIL: ${cust.email || '—'}`,
      `DELIVERY ADDRESS: ${addrLines.join(', ') || '—'}`,
      `ITEMS:`,
      ...items.map((it) => `  - ${it.name} (${it.variant}) × ${it.qty} = ${inr(it.linePaise)}`),
      `TOTAL: ${inr(o.total_paise || 0)} (${o.payment_status || 'pending'})`,
    ].join('\n');

    openModal(`Order ${o.order_number || o.id}`, `
      <div class="toolbar" style="margin-bottom:14px;justify-content:space-between;">
        <div style="font-size:0.82rem;color:var(--text-muted);">
          Placed: ${o.created_at ? new Date(o.created_at).toLocaleString('en-IN') : '—'}
          ${o.razorpay_payment_id ? ` · Payment ID: <code>${esc(o.razorpay_payment_id)}</code>` : ''}
        </div>
        <div class="toolbar">
          <button type="button" class="btn btn-outline btn-sm" id="odCopyBtn">Copy Details</button>
          <button type="button" class="btn btn-outline btn-sm" id="odGstInvoiceBtn">Generate GST Invoice</button>
          <button type="button" class="btn btn-outline btn-sm" id="odPrintBtn">Print Slip</button>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:16px;">
        <div class="panel" style="margin:0;padding:14px;">
          <div class="kpi-label">Customer Details</div>
          <strong style="font-size:0.96rem;">${esc(cust.name)}</strong><br>
          <div style="margin-top:6px;font-size:0.85rem;">📞 ${cust.phone ? `<a href="tel:${esc(cust.phone)}" style="color:inherit;">${esc(cust.phone)}</a>` : 'Not provided'}</div>
          <div style="margin-top:4px;font-size:0.85rem;">✉️ ${cust.email ? `<a href="mailto:${esc(cust.email)}" style="color:inherit;">${esc(cust.email)}</a>` : 'Not provided'}</div>
        </div>
        <div class="panel" style="margin:0;padding:14px;">
          <div class="kpi-label">Delivery Address</div>
          ${addrLines.length
            ? addrLines.map((ln) => `<div style="font-size:0.86rem;line-height:1.45;">${esc(ln)}</div>`).join('')
            : '<div style="font-size:0.84rem;color:var(--text-muted);">No delivery address saved on this order.</div>'}
        </div>
      </div>

      <div class="table-wrap" style="margin-bottom:16px;">
        <table>
          <thead><tr><th>Product Name</th><th>Variant / Size</th><th>SKU</th><th>Qty</th><th>Unit Price</th><th>Line Total</th></tr></thead>
          <tbody>${items.length
            ? items.map((it) => `<tr>
                <td><strong>${esc(it.name)}</strong></td>
                <td>${esc(it.variant)}</td>
                <td><code>${esc(it.sku || '—')}</code></td>
                <td><strong>${it.qty}</strong></td>
                <td>${inr(it.unitPaise)}</td>
                <td><strong>${inr(it.linePaise)}</strong></td>
              </tr>`).join('')
            : '<tr><td colspan="6" class="empty-box">No order line items found.</td></tr>'}
          </tbody>
        </table>
      </div>

      <div class="panel" style="padding:12px 16px;margin-bottom:16px;display:flex;flex-wrap:wrap;gap:18px;font-size:0.84rem;">
        <div>Subtotal: <strong>${inr(o.subtotal_paise || 0)}</strong></div>
        ${Number(o.discount_paise || 0) > 0 ? `<div>Discount${o.coupon_code ? ` (${esc(o.coupon_code)})` : ''}: <strong>-${inr(o.discount_paise)}</strong></div>` : ''}
        <div>Shipping: <strong>${Number(o.shipping_paise || 0) === 0 ? 'FREE' : inr(o.shipping_paise)}</strong></div>
        <div>Grand Total: <strong>${inr(o.total_paise || 0)}</strong></div>
        <div>Payment: ${statusBadge(o.payment_status || 'pending')}</div>
      </div>

      <div class="panel" style="padding:16px;">
        <div class="kpi-label" style="margin-bottom:10px;">Update Status &amp; Courier Tracking (Manual Fallback Clearly Badged)</div>
        <div class="grid-2">
          <div class="field"><label>Order Status</label>
            <select id="odStatus" class="select">${ORDER_STATUSES.map((s) => `<option value="${s}" ${ordStatus === s ? 'selected' : ''}>${s.replace(/_/g, ' ').toUpperCase()}</option>`).join('')}</select>
          </div>
          <div class="field"><label>Courier Company</label><input id="odCourier" class="input" value="${esc(sh?.courier_name || '')}" placeholder="Delhivery / BlueDart / DTDC" /></div>
          <div class="field"><label>AWB Tracking Number</label><input id="odAwb" class="input" value="${esc(sh?.awb_number || '')}" /></div>
          <div class="field"><label>Tracking URL</label><input id="odTrackUrl" class="input" value="${esc(sh?.tracking_url || '')}" /></div>
        </div>
        <div class="field"><label>Internal / Status Note</label><input id="odNotes" class="input" placeholder="e.g. Packed & handed to courier hub" /></div>
        <div style="background:var(--bg-surface);border:1px solid var(--border-subtle);border-radius:8px;padding:10px 12px;margin:10px 0 12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
            <span style="font-size:0.78rem;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">Shiprocket Parcel Weight &amp; Dimensions</span>
            <span id="odSrVolPreview" style="font-size:0.74rem;color:var(--text-muted);">Volumetric: <strong>0.66 kg</strong> · Chargeable: <strong>0.66 kg</strong></span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;">
            <div class="field" style="margin:0;"><label style="font-size:0.7rem;">Length (cm)</label><input id="odSrLength" type="number" min="1" step="0.5" class="input" style="min-height:34px;" value="${esc(sh?.length_cm || 30)}" /></div>
            <div class="field" style="margin:0;"><label style="font-size:0.7rem;">Breadth (cm)</label><input id="odSrBreadth" type="number" min="1" step="0.5" class="input" style="min-height:34px;" value="${esc(sh?.breadth_cm || 22)}" /></div>
            <div class="field" style="margin:0;"><label style="font-size:0.7rem;">Height (cm)</label><input id="odSrHeight" type="number" min="1" step="0.5" class="input" style="min-height:34px;" value="${esc(sh?.height_cm || 5)}" /></div>
            <div class="field" style="margin:0;"><label style="font-size:0.7rem;">Weight (kg)</label><input id="odSrWeight" type="number" min="0.1" step="0.05" class="input" style="min-height:34px;" value="${esc(sh?.weight_kg || 0.5)}" /></div>
          </div>
        </div>
        <div class="toolbar">
          <button type="button" class="btn btn-primary btn-sm" id="odShiprocketPushBtn">Push to Shiprocket</button>
          <button type="button" class="btn btn-outline btn-sm" id="odShiprocketTrackBtn">Sync Live Tracking</button>
          <button type="button" class="btn btn-outline btn-sm" id="odSaveBtn">Save Manual Update</button>
          <button type="button" class="btn btn-outline btn-sm" id="odNotifyBtn">Send Status Email &amp; SMS</button>
          ${canRefund ? `<button type="button" class="btn btn-danger btn-sm" id="odRefundBtn">Initiate Full Refund</button>` : ''}
        </div>
      </div>

      <div style="margin-top:14px;">
        <div class="kpi-label" style="margin-bottom:8px;">Immutable Order History</div>
        ${hist.length ? hist.map((h) => `<div style="font-size:0.78rem;padding:6px 0;border-bottom:1px solid var(--border-subtle);"><strong>${esc(h.new_status)}</strong> · ${new Date(h.created_at).toLocaleString('en-IN')} · ${esc(h.changed_by_role || '')} — ${esc(h.notes || '')}</div>`).join('') : '<div style="font-size:0.78rem;color:var(--text-muted);">No status changes logged yet.</div>'}
      </div>
    `);

    $('odCopyBtn').onclick = async () => {
      try {
        await navigator.clipboard.writeText(summaryText);
        toast('Order details copied to clipboard.');
      } catch {
        toast('Could not copy automatically — select text manually.');
      }
    };

    if ($('odGstInvoiceBtn')) {
      $('odGstInvoiceBtn').onclick = async () => {
        const btn = $('odGstInvoiceBtn');
        btn.disabled = true;
        btn.textContent = 'Generating…';
        try {
          const { data: inv, error: invErr } = await sb.rpc('issue_gst_invoice', { p_order_id: o.id });
          if (invErr) throw new Error(invErr.message);
          const invNo = inv?.invoice_number || (Array.isArray(inv) && inv[0]?.invoice_number) || 'Issued';
          toast(`GST Invoice ready: ${invNo}`, 'success');
          btn.textContent = `Invoice: ${invNo}`;
        } catch (err) {
          toast(`GST Invoice error: ${err?.message || err}`, 'error');
          btn.disabled = false;
          btn.textContent = 'Generate GST Invoice';
        }
      };
    }
    $('odPrintBtn').onclick = () => {
      openPackingSlipsPrint([o], `VÉLORA Packing Slip — ${o.order_number || o.id}`);
    };

    const updateSrVolPreview = () => {
      const l = Number($('odSrLength')?.value) || 0;
      const b = Number($('odSrBreadth')?.value) || 0;
      const h = Number($('odSrHeight')?.value) || 0;
      const w = Number($('odSrWeight')?.value) || 0;
      const vol = (l > 0 && b > 0 && h > 0) ? (l * b * h) / 5000 : 0;
      const chg = Math.max(w, vol);
      const pv = $('odSrVolPreview');
      if (pv) pv.innerHTML = `Volumetric: <strong>${vol.toFixed(2)} kg</strong> · Chargeable: <strong>${chg.toFixed(2)} kg</strong>`;
    };
    ['odSrLength', 'odSrBreadth', 'odSrHeight', 'odSrWeight'].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('input', updateSrVolPreview);
    });
    updateSrVolPreview();

    $('odShiprocketPushBtn').onclick = async () => {
      const length_cm = Number($('odSrLength')?.value);
      const breadth_cm = Number($('odSrBreadth')?.value);
      const height_cm = Number($('odSrHeight')?.value);
      const weight_kg = Number($('odSrWeight')?.value);
      if (!(length_cm > 0) || !(breadth_cm > 0) || !(height_cm > 0)) {
        toast('Please enter valid Length, Breadth, and Height in cm (greater than 0).');
        return;
      }
      if (!(weight_kg >= 0.1)) {
        toast('Please enter a valid parcel Weight in kg (minimum 0.1 kg).');
        return;
      }
      const btn = $('odShiprocketPushBtn');
      btn.disabled = true;
      btn.textContent = 'Pushing…';
      try {
        const { data: { session } } = await sb.auth.getSession();
        const resp = await fetch(`${cfg.SUPABASE_URL}/functions/v1/shiprocket-sync`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'create_order',
            order_id: o.id,
            length_cm,
            breadth_cm,
            height_cm,
            weight_kg,
          }),
        });
        const res = await resp.json();
        if (!resp.ok) { toast(res.error || 'Shiprocket push failed.'); return; }
        toast(`Sent to Shiprocket! SR Order #${res.shiprocket_order_id} · Shipment #${res.shipment_id}`);
        closeModal(); renderOrdersTab(activeTab);
      } catch (err) {
        toast(err.message || 'Shiprocket push failed.');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Push to Shiprocket';
      }
    };

    $('odShiprocketTrackBtn').onclick = async () => {
      const btn = $('odShiprocketTrackBtn');
      btn.disabled = true;
      btn.textContent = 'Syncing…';
      try {
        const { data: { session } } = await sb.auth.getSession();
        const awbVal = $('odAwb').value.trim();
        const resp = await fetch(`${cfg.SUPABASE_URL}/functions/v1/shiprocket-sync`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'track_awb', order_id: o.id, awb_number: awbVal || undefined }),
        });
        const res = await resp.json();
        if (!resp.ok) { toast(res.error || 'Tracking sync failed.'); return; }
        toast('Live Shiprocket tracking synced.');
        closeModal(); renderOrdersTab(activeTab);
      } catch (err) {
        toast(err.message || 'Tracking sync failed.');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sync Live Tracking';
      }
    };

    $('odSaveBtn').onclick = async () => {
      const { data: { session } } = await sb.auth.getSession();
      const resp = await fetch(`${cfg.SUPABASE_URL}/functions/v1/shiprocket-sync`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'manual_update',
          order_id: o.id,
          courier_name: $('odCourier').value.trim(),
          awb_number: $('odAwb').value.trim(),
          tracking_url: $('odTrackUrl').value.trim(),
          status: $('odStatus').value,
          notes: $('odNotes').value.trim(),
        }),
      });
      const res = await resp.json();
      if (!resp.ok) { toast(res.error || 'Update failed.'); return; }
      toast('Order & manual tracking updated.');
      closeModal(); renderOrdersTab(activeTab);
    };

    $('odNotifyBtn').onclick = async () => {
      const resp = await fetch(`${cfg.SUPABASE_URL}/functions/v1/send-notification`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: $('odStatus').value, order_id: o.id, idempotency_key: `${$('odStatus').value}:${o.id}:${Date.now()}` }),
      });
      toast(resp.ok ? 'Notification triggered (check delivery logs).' : 'Notification call failed.');
    };

    if (canRefund) {
      $('odRefundBtn').onclick = async () => {
        const reason = prompt('Enter refund reason (will execute via Razorpay Refunds API):');
        if (!reason) return;
        const { data: { session } } = await sb.auth.getSession();
        const resp = await fetch(`${cfg.SUPABASE_URL}/functions/v1/process-refund`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ order_id: o.id, amount_paise: o.total_paise, reason, restore_inventory: true }),
        });
        const res = await resp.json();
        toast(resp.ok ? `Refund initiated: ${res.refund_id}` : (res.error || 'Refund failed'));
        closeModal(); renderOrdersTab(activeTab);
      };
    }
  }

  // --------------------------------------------------------------------------
  // ADMIN 03: ANALYTICS, CUSTOMERS, STOCK PERFORMANCE & REVIEWS
  // --------------------------------------------------------------------------
  async function renderAnalyticsTab() {
    const [{ data: fin }, { count: custCount }, { count: verifCount }, { data: orders }] = await Promise.all([
      sb.from('v_financial_summary').select('*').limit(30),
      sb.from('profiles').select('id', { count: 'exact', head: true }),
      sb.from('profiles').select('id', { count: 'exact', head: true }).eq('phone_verified', true),
      sb.from('orders').select('order_status'),
    ]);
    const rows = fin || [];
    const gross = rows.reduce((s, r) => s + Number(r.gross_sales_paise || 0), 0);
    const refunds = rows.reduce((s, r) => s + Number(r.refunds_paise || 0), 0);
    const net = rows.reduce((s, r) => s + Number(r.net_revenue_paise || 0), 0);
    const pending = rows.reduce((s, r) => s + Number(r.pending_payments_paise || 0), 0);
    const discounts = rows.reduce((s, r) => s + Number(r.total_discounts_paise || 0), 0);
    const shipping = rows.reduce((s, r) => s + Number(r.delivery_charges_paise || 0), 0);

    $('content').innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Gross Sales (Paid)</div><div class="kpi-val">${inr(gross)}</div><div class="kpi-sub">Excludes pending &amp; failed</div></div>
        <div class="kpi-card"><div class="kpi-label">Refunds Processed</div><div class="kpi-val">${inr(refunds)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Net Revenue</div><div class="kpi-val">${inr(net)}</div><div class="kpi-sub">Gross minus Refunds</div></div>
        <div class="kpi-card"><div class="kpi-label">Pending Payments</div><div class="kpi-val">${inr(pending)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Registered Customers</div><div class="kpi-val">${custCount || 0}</div><div class="kpi-sub">${verifCount || 0} mobile-verified</div></div>
        <div class="kpi-card"><div class="kpi-label">Discounts / Delivery</div><div class="kpi-val">${inr(discounts)}</div><div class="kpi-sub">Delivery: ${inr(shipping)}</div></div>
      </div>
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Daily Financial Ledger (Last 30 Days)</div></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Date</th><th>Paid Orders</th><th>Pending</th><th>Failed</th><th>Gross Sales</th><th>Refunds</th><th>Net Revenue</th></tr></thead>
          <tbody>${rows.length ? rows.map((r) => `<tr><td>${esc(r.report_date)}</td><td>${r.paid_orders_count}</td><td>${r.pending_orders_count}</td><td>${r.failed_orders_count}</td><td>${inr(r.gross_sales_paise)}</td><td>${inr(r.refunds_paise)}</td><td><strong>${inr(r.net_revenue_paise)}</strong></td></tr>`).join('') : '<tr><td colspan="7" class="empty-box">No verified financial transactions yet. Real sales appear here after Razorpay verification.</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Orders by Status (${(orders || []).length} total)</div></div>
        <div class="panel-body">${(() => {
          const map = {}; (orders || []).forEach((o) => { map[o.order_status] = (map[o.order_status] || 0) + 1; });
          const entries = Object.entries(map);
          return entries.length ? entries.map(([k, v]) => `<span style="margin-right:12px;">${statusBadge(k)} <strong>${v}</strong></span>`).join('') : '<span style="color:var(--text-muted);">No orders recorded.</span>';
        })()}</div>
      </div>
    `;
  }

  function calcAgeFromDob(dob) {
    if (!dob) return null;
    const d = new Date(dob + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return null;
    const now = new Date();
    let age = now.getFullYear() - d.getFullYear();
    const m = now.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
    return age >= 0 && age <= 130 ? age : null;
  }

  function formatGender(val) {
    const map = {
      male: 'Male',
      female: 'Female',
      non_binary: 'Non-binary',
      prefer_not_to_say: 'Prefer not to say',
    };
    return map[String(val || '').toLowerCase()] || 'Not provided';
  }

  function formatDob(dob) {
    if (!dob) return 'Not provided';
    const d = new Date(dob + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return 'Not provided';
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function getAccountStatus(profile) {
    if (profile.deletion_requested_at) return 'Deletion Requested';
    if (profile.is_blocked || profile.account_status === 'suspended' || profile.account_status === 'blocked') return 'Suspended';
    if (profile.is_active === false) return 'Inactive';
    return 'Active';
  }

  async function renderCustomersTab() {
    const [{ data: profiles, error: pErr }, { data: orders }] = await Promise.all([
      sb.from('profiles').select('*').order('created_at', { ascending: false }).limit(500),
      sb.from('orders').select('id, order_number, user_id, total_paise, payment_status, order_status, created_at').order('created_at', { ascending: false }).limit(1000),
    ]);
    if (pErr) toast('Failed to load customers: ' + pErr.message, 'error');

    const allProfiles = profiles || [];
    const ordersByUser = new Map();
    (orders || []).forEach((o) => {
      if (!o.user_id) return;
      if (!ordersByUser.has(o.user_id)) ordersByUser.set(o.user_id, []);
      ordersByUser.get(o.user_id).push(o);
    });

    $('content').innerHTML = `
      <div class="panel">
        <div class="panel-head" style="flex-wrap:wrap;gap:10px;">
          <div>
            <div class="panel-title">Customers (<span id="custCount">${allProfiles.length}</span>)</div>
            <span style="font-size:0.75rem;color:var(--text-muted);">Live profiles from Supabase. Age is computed automatically from stored Date of Birth.</span>
          </div>
          <div class="toolbar" style="flex-wrap:wrap;gap:8px;">
            <input id="custSearch" class="input" style="width:220px;min-height:34px;" placeholder="Search name, email, mobile, ID…" />
            <select id="custGenderFilter" class="input" style="width:155px;min-height:34px;">
              <option value="all">All Genders</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="non_binary">Non-binary</option>
              <option value="prefer_not_to_say">Prefer not to say</option>
              <option value="missing">Not provided</option>
            </select>
            <select id="custStatusFilter" class="input" style="width:155px;min-height:34px;">
              <option value="all">All Statuses</option>
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
              <option value="Suspended">Suspended</option>
              <option value="Deletion Requested">Deletion Requested</option>
            </select>
            <button type="button" class="btn btn-outline btn-sm" id="custExportCsvBtn">Export CSV</button>
          </div>
        </div>
        <div class="table-wrap"><table>
          <thead><tr>
            <th>Customer Name</th>
            <th>Email</th>
            <th>Mobile Number</th>
            <th>Date of Birth</th>
            <th>Age</th>
            <th>Gender</th>
            <th>Registration Date</th>
            <th>Account Status</th>
            <th>Action</th>
          </tr></thead>
          <tbody id="custTableBody"></tbody>
        </table></div>
      </div>
    `;

    let lastFiltered = allProfiles.slice();

    const openCustomerDetail = (prof) => {
      const custOrders = ordersByUser.get(prof.id) || [];
      const paidOrders = custOrders.filter((o) => String(o.payment_status || '').toLowerCase() === 'captured' || String(o.payment_status || '').toLowerCase() === 'paid');
      const totalSpendPaise = (paidOrders.length ? paidOrders : custOrders).reduce((s, o) => s + (Number(o.total_paise) || 0), 0);
      const lastOrder = custOrders[0];
      const age = calcAgeFromDob(prof.date_of_birth);
      const statusLabel = getAccountStatus(prof);
      const lastLogin = prof.last_login_at || prof.last_sign_in_at;

      openModal(`Customer Profile — ${esc(prof.full_name || prof.customer_code || 'Customer')}`, `
        <div style="display:flex;flex-direction:column;gap:18px;font-size:0.86rem;">
          <section style="border:1px solid var(--border-subtle);border-radius:8px;padding:14px;">
            <div style="font-size:0.72rem;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);font-weight:700;margin-bottom:10px;">Personal Information</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;">
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Full Name</div><strong>${esc(prof.full_name || 'Not provided')}</strong></div>
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Email Address</div><strong>${esc(prof.email || 'Not provided')}</strong></div>
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Mobile Number</div><strong>${esc(prof.phone_e164 || 'Not provided')}</strong></div>
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Date of Birth</div><strong>${esc(formatDob(prof.date_of_birth))}</strong></div>
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Calculated Age</div><strong>${age !== null ? `${age} years` : 'Not provided'}</strong></div>
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Gender</div><strong>${esc(formatGender(prof.gender))}</strong></div>
            </div>
          </section>

          <section style="border:1px solid var(--border-subtle);border-radius:8px;padding:14px;">
            <div style="font-size:0.72rem;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);font-weight:700;margin-bottom:10px;">Account Information</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;">
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Customer ID</div><code>${esc(prof.customer_code || prof.id)}</code></div>
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Registration Date</div><strong>${prof.created_at ? new Date(prof.created_at).toLocaleString('en-IN') : 'Not provided'}</strong></div>
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Last Login</div><strong>${lastLogin ? new Date(lastLogin).toLocaleString('en-IN') : 'Not provided'}</strong></div>
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Account Status</div>${statusBadge(statusLabel === 'Active' ? 'active' : statusLabel.toLowerCase().includes('deletion') ? 'pending' : 'inactive')} <span style="font-size:0.78rem;font-weight:600;">${esc(statusLabel)}</span></div>
              <div><div style="font-size:0.72rem;color:var(--text-muted);">Phone Verification</div>${statusBadge(prof.phone_verified ? 'verified' : 'pending')}</div>
            </div>
          </section>

          <section style="border:1px solid var(--border-subtle);border-radius:8px;padding:14px;">
            <div style="font-size:0.72rem;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);font-weight:700;margin-bottom:10px;">Shopping Information</div>
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;">
              <div style="background:var(--bg-surface);border-radius:6px;padding:10px;"><div style="font-size:0.7rem;color:var(--text-muted);">Total Orders</div><strong style="font-size:1.1rem;">${custOrders.length}</strong></div>
              <div style="background:var(--bg-surface);border-radius:6px;padding:10px;"><div style="font-size:0.7rem;color:var(--text-muted);">Total Spending</div><strong style="font-size:1.1rem;">${inr(totalSpendPaise)}</strong></div>
              <div style="background:var(--bg-surface);border-radius:6px;padding:10px;"><div style="font-size:0.7rem;color:var(--text-muted);">Last Order Date</div><strong style="font-size:0.9rem;">${lastOrder?.created_at ? new Date(lastOrder.created_at).toLocaleDateString('en-IN') : 'Not provided'}</strong></div>
            </div>
            ${custOrders.length ? `
              <div class="table-wrap"><table>
                <thead><tr><th>Order ID</th><th>Date</th><th>Amount</th><th>Payment</th><th>Status</th></tr></thead>
                <tbody>${custOrders.map((o) => `<tr><td><code>${esc(o.order_number || o.id)}</code></td><td>${new Date(o.created_at).toLocaleDateString('en-IN')}</td><td>${inr(o.total_paise)}</td><td>${statusBadge(o.payment_status)}</td><td>${statusBadge(o.order_status)}</td></tr>`).join('')}</tbody>
              </table></div>
            ` : '<div class="empty-box" style="padding:14px;">No orders placed by this customer yet.</div>'}
          </section>
        </div>
      `);
    };

    const draw = () => {
      const q = ($('custSearch')?.value || '').trim().toLowerCase();
      const gFilter = $('custGenderFilter')?.value || 'all';
      const sFilter = $('custStatusFilter')?.value || 'all';

      lastFiltered = allProfiles.filter((prof) => {
        const gVal = String(prof.gender || '').toLowerCase();
        if (gFilter === 'missing' && gVal) return false;
        if (gFilter !== 'all' && gFilter !== 'missing' && gVal !== gFilter) return false;
        const st = getAccountStatus(prof);
        if (sFilter !== 'all' && st !== sFilter) return false;
        if (!q) return true;
        return (prof.full_name || '').toLowerCase().includes(q)
          || (prof.email || '').toLowerCase().includes(q)
          || (prof.phone_e164 || '').toLowerCase().includes(q)
          || (prof.customer_code || '').toLowerCase().includes(q);
      });

      const countEl = $('custCount');
      if (countEl) countEl.textContent = String(lastFiltered.length);

      const tbody = $('custTableBody');
      if (!tbody) return;
      if (!lastFiltered.length) {
        tbody.innerHTML = '<tr><td colspan="9" class="empty-box">No customer records match this filter.</td></tr>';
        return;
      }

      tbody.innerHTML = lastFiltered.map((prof) => {
        const age = calcAgeFromDob(prof.date_of_birth);
        const st = getAccountStatus(prof);
        return `
          <tr data-cust-row="${esc(prof.id)}" style="cursor:pointer;">
            <td><strong>${esc(prof.full_name || 'Not provided')}</strong><br><code style="font-size:0.7rem;color:var(--text-muted);">${esc(prof.customer_code || '')}</code></td>
            <td>${esc(prof.email || 'Not provided')}</td>
            <td>${esc(prof.phone_e164 || 'Not provided')}</td>
            <td>${esc(formatDob(prof.date_of_birth))}</td>
            <td>${age !== null ? `${age}` : 'Not provided'}</td>
            <td>${esc(formatGender(prof.gender))}</td>
            <td>${prof.created_at ? new Date(prof.created_at).toLocaleDateString('en-IN') : 'Not provided'}</td>
            <td>${statusBadge(st === 'Active' ? 'active' : st.toLowerCase().includes('deletion') ? 'pending' : 'inactive')}</td>
            <td><button type="button" class="btn btn-outline btn-sm" data-cust-view="${esc(prof.id)}">View</button></td>
          </tr>`;
      }).join('');

      tbody.querySelectorAll('[data-cust-view]').forEach((b) => {
        b.onclick = (e) => {
          e.stopPropagation();
          const prof = allProfiles.find((x) => String(x.id) === String(b.dataset.custView));
          if (prof) openCustomerDetail(prof);
        };
      });
      tbody.querySelectorAll('[data-cust-row]').forEach((tr) => {
        tr.onclick = () => {
          const prof = allProfiles.find((x) => String(x.id) === String(tr.dataset.custRow));
          if (prof) openCustomerDetail(prof);
        };
      });
    };

    $('custSearch').oninput = draw;
    $('custGenderFilter').onchange = draw;
    $('custStatusFilter').onchange = draw;
    $('custExportCsvBtn').onclick = () => {
      const headers = ['Customer ID', 'Customer Name', 'Email', 'Mobile Number', 'Date of Birth', 'Age', 'Gender', 'Registration Date', 'Account Status', 'Phone Verified'];
      const escCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = lastFiltered.map((prof) => {
        const age = calcAgeFromDob(prof.date_of_birth);
        return [
          prof.customer_code || prof.id,
          prof.full_name || 'Not provided',
          prof.email || 'Not provided',
          prof.phone_e164 || 'Not provided',
          formatDob(prof.date_of_birth),
          age !== null ? age : 'Not provided',
          formatGender(prof.gender),
          prof.created_at ? new Date(prof.created_at).toLocaleDateString('en-IN') : 'Not provided',
          getAccountStatus(prof),
          prof.phone_verified ? 'Yes' : 'No',
        ].map(escCsv).join(',');
      });
      const blob = new Blob([[headers.map(escCsv).join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `velora-customers-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    };

    draw();
  }

  async function renderStockPerfTab() {
    const { data: perf } = await sb.from('v_product_performance').select('*').order('units_sold', { ascending: false });
    $('content').innerHTML = `
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Product Performance &amp; Stock Alerts</div></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Product</th><th>SKU</th><th>Category</th><th>Stock</th><th>Units Sold</th><th>Revenue</th><th>Reviews</th></tr></thead>
          <tbody>${(perf || []).map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td><code>${esc(r.sku)}</code></td><td>${esc(r.category_name || '—')}</td><td>${r.total_stock === 0 ? '<span class="badge badge-err">Out</span>' : r.total_stock <= 10 ? `<span class="badge badge-warn">${r.total_stock}</span>` : r.total_stock}</td><td>${r.units_sold}</td><td>${inr(r.revenue_paise)}</td><td>${r.review_count || 0}${r.avg_rating ? ` (${r.avg_rating}★)` : ''}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>
    `;
  }

  async function renderReviewsTab() {
    const { data: revs } = await sb.from('product_reviews').select('*, products(name), profiles(full_name)').order('created_at', { ascending: false });
    $('content').innerHTML = `
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Verified-Purchase Review Moderation</div></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Product</th><th>Customer</th><th>Rating</th><th>Review</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${(revs || []).length ? revs.map((r) => `
            <tr>
              <td>${esc(r.products?.name || '—')}</td>
              <td>${esc(r.profiles?.full_name || 'Customer')}<br><span class="badge badge-ok">Verified Purchase</span></td>
              <td>${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</td>
              <td><strong>${esc(r.title)}</strong><br><span style="font-size:0.78rem;color:var(--text-secondary);">${esc(r.body)}</span></td>
              <td>${statusBadge(r.status)}</td>
              <td>
                <div style="display:flex;gap:6px;">
                  <button class="btn btn-outline btn-sm" data-rev-act="approved" data-rev-id="${r.id}">Approve</button>
                  <button class="btn btn-danger btn-sm" data-rev-act="hidden" data-rev-id="${r.id}">Hide</button>
                </div>
              </td>
            </tr>`).join('') : '<tr><td colspan="6" class="empty-box">0 reviews submitted yet. Reviews unlock strictly after delivered verified purchases.</td></tr>'}</tbody>
        </table></div>
      </div>
    `;
    $('content').querySelectorAll('[data-rev-act]').forEach((b) => b.onclick = async () => {
      await sb.from('product_reviews').update({ status: b.dataset.revAct }).eq('id', b.dataset.revId);
      toast(`Review marked ${b.dataset.revAct}.`);
      renderReviewsTab();
    });
  }

  // --------------------------------------------------------------------------
  // SUPER ADMIN: ADMIN ACCOUNTS, STORE SETTINGS & AUDIT LOGS
  // --------------------------------------------------------------------------
  async function renderAdminsTab() {
    const { data: admins } = await sb.from('admin_users').select('*').order('created_at');
    $('content').innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">Administrator Accounts &amp; Role Assignments</div>
          <button id="createAdminBtn" class="btn btn-primary btn-sm">+ Create Admin Account</button>
        </div>
        <div class="table-wrap"><table>
          <thead><tr><th>Code</th><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last Login</th><th>Action</th></tr></thead>
          <tbody>${(admins || []).map((a) => `
            <tr>
              <td><code>${esc(a.admin_code)}</code></td>
              <td><strong>${esc(a.full_name)}</strong></td>
              <td>${esc(a.email)}</td>
              <td>${esc(ROLE_LABELS[a.role] || a.role)}</td>
              <td>${statusBadge(a.is_active ? 'active' : 'suspended')}</td>
              <td>${a.last_login_at ? new Date(a.last_login_at).toLocaleString('en-IN') : 'Never'}</td>
              <td>${a.id !== currentAdmin.id ? `<button class="btn btn-outline btn-sm" data-toggle-adm="${a.id}" data-cur="${a.is_active}">${a.is_active ? 'Suspend' : 'Activate'}</button>` : '—'}</td>
            </tr>`).join('')}</tbody>
        </table></div>
      </div>
    `;

    $('createAdminBtn').onclick = () => {
      openModal('Create Independent Admin Account', `
        <div class="field"><label>Full Name</label><input id="naName" class="input" required /></div>
        <div class="field"><label>Email</label><input id="naEmail" type="email" class="input" required /></div>
        <div class="field"><label>Temporary Password (min 10 chars)</label><input id="naPass" type="password" class="input" required minlength="10" /></div>
        <div class="field"><label>Role</label>
          <select id="naRole" class="select">
            <option value="admin_catalogue">Admin 01 — Catalogue &amp; Website Manager</option>
            <option value="admin_orders">Admin 02 — Order &amp; Shipping Manager</option>
            <option value="admin_analytics">Admin 03 — Analytics &amp; Reviews Manager</option>
            <option value="super_admin">Super Admin — Owner Control</option>
          </select>
        </div>
      `, `<button class="btn btn-outline" id="mCancelBtn">Cancel</button><button class="btn btn-primary" id="mSaveAdmin">Create Account</button>`);
      $('mSaveAdmin').onclick = async () => {
        const { data: { session } } = await sb.auth.getSession();
        const resp = await fetch(`${cfg.SUPABASE_URL}/functions/v1/admin-manage-users`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'create',
            full_name: $('naName').value.trim(),
            email: $('naEmail').value.trim(),
            password: $('naPass').value,
            role: $('naRole').value,
          }),
        });
        const res = await resp.json();
        if (!resp.ok) { toast(res.error || 'Failed to create admin.'); return; }
        closeModal(); toast('Administrator account created.'); renderAdminsTab();
      };
    };

    $('content').querySelectorAll('[data-toggle-adm]').forEach((b) => b.onclick = async () => {
      const next = b.dataset.cur !== 'true';
      const { data: { session } } = await sb.auth.getSession();
      const resp = await fetch(`${cfg.SUPABASE_URL}/functions/v1/admin-manage-users`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_status', admin_id: b.dataset.toggleAdm, is_active: next }),
      });
      toast(resp.ok ? `Admin ${next ? 'activated' : 'suspended'}.` : 'Update failed.');
      renderAdminsTab();
    });
  }

  async function renderSettingsTab() {
    const { data: rows } = await sb.from('store_settings').select('*');
    const cod = (rows || []).find((r) => r.key === 'cod_enabled')?.value || { enabled: false };
    const ship = (rows || []).find((r) => r.key === 'shipping_rules')?.value || { standard_fee_paise: 9900, express_fee_paise: 24900, free_threshold_paise: 199900 };
    $('content').innerHTML = `
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Payment &amp; Shipping Configuration</div></div>
        <div class="panel-body">
          <div class="grid-3">
            <div class="field"><label>Standard Shipping (₹)</label><input id="stStd" type="number" min="0" step="1" class="input" value="${Math.round(Number(ship.standard_fee_paise ?? 9900) / 100)}" /></div>
            <div class="field"><label>Express Shipping (₹)</label><input id="stExp" type="number" min="0" step="1" class="input" value="${Math.round(Number(ship.express_fee_paise ?? 24900) / 100)}" /></div>
            <div class="field"><label>Free Shipping Threshold (₹)</label><input id="stFree" type="number" min="0" step="1" class="input" value="${Math.round(Number(ship.free_threshold_paise ?? 199900) / 100)}" /></div>
          </div>
          <label style="display:inline-flex;gap:8px;align-items:center;font-size:0.86rem;margin:10px 0 18px;">
            <input type="checkbox" id="stCod" ${cod.enabled ? 'checked' : ''} /> Enable Cash on Delivery (COD)
          </label><br>
          <button id="saveSettingsBtn" class="btn btn-primary">Save Settings</button>
        </div>
      </div>
    `;
    $('saveSettingsBtn').onclick = async () => {
      const btn = $('saveSettingsBtn');
      const parseNonNeg = (id, label) => {
        const raw = String($(id)?.value ?? '').trim();
        if (raw === '') throw new Error(`${label} cannot be empty.`);
        const num = Number(raw);
        if (!Number.isFinite(num) || num < 0) throw new Error(`${label} must be 0 or greater.`);
        return Math.round(num * 100);
      };
      try {
        const standard_fee_paise = parseNonNeg('stStd', 'Standard Shipping');
        const express_fee_paise = parseNonNeg('stExp', 'Express Shipping');
        const free_threshold_paise = parseNonNeg('stFree', 'Free Shipping Threshold');
        btn.disabled = true;
        btn.textContent = 'Saving…';
        const { error: shipErr } = await sb.from('store_settings').upsert({
          key: 'shipping_rules',
          value: {
            ...ship,
            standard_fee_paise,
            express_fee_paise,
            free_threshold_paise,
          },
        });
        if (shipErr) throw new Error(`Shipping save failed: ${shipErr.message}`);
        const { error: codErr } = await sb.from('store_settings').upsert({
          key: 'cod_enabled',
          value: { enabled: Boolean($('stCod').checked) },
        });
        if (codErr) throw new Error(`COD save failed: ${codErr.message}`);
        toast('Payment & shipping settings saved live!');
      } catch (err) {
        toast(err?.message || 'Failed to save settings.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Save Settings';
      }
    };

    // Append GST Business Profile & GSTIN Configuration Card (Super Admin)
    const { data: gstProfRow } = await sb.from('store_settings').select('value').eq('key', 'gst_business_profile').maybeSingle();
    const gstProf = gstProfRow?.value || { legal_name: 'VÉLORA Direct Garment House', address: 'Erode, Tamil Nadu, India', state: 'Tamil Nadu', gstin: '' };
    const gstWrap = document.createElement('div');
    gstWrap.className = 'panel';
    gstWrap.style.marginTop = '16px';
    gstWrap.innerHTML = `
      <div class="panel-head">
        <div>
          <div class="panel-title">GST Business Profile &amp; Registration (GSTIN)</div>
          <span style="font-size:0.75rem;color:var(--text-muted);">Required before generating official GST summary reports. Never enter a placeholder GSTIN.</span>
        </div>
      </div>
      <div class="panel-body">
        <div class="grid-2">
          <div class="field"><label>Legal Business Name *</label><input id="gstLegalName" class="input" value="${esc(gstProf.legal_name || '')}" /></div>
          <div class="field"><label>GSTIN (15 characters)</label><input id="gstGstin" class="input" maxlength="15" placeholder="e.g. 33AAAAA0000A1Z5 (leave blank until registered)" value="${esc(gstProf.gstin || '')}" style="text-transform:uppercase;" /></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>Registered State *</label><input id="gstState" class="input" value="${esc(gstProf.state || 'Tamil Nadu')}" /></div>
          <div class="field"><label>Registered Business Address *</label><input id="gstAddr" class="input" value="${esc(gstProf.address || '')}" /></div>
        </div>
        <button type="button" id="saveGstProfBtn" class="btn btn-primary btn-sm">Save GST Profile</button>
      </div>
    `;
    $('content').appendChild(gstWrap);
    $('saveGstProfBtn').onclick = async () => {
      const gstinVal = ($('gstGstin').value || '').trim().toUpperCase();
      if (gstinVal && !/^[0-9A-Z]{15}$/.test(gstinVal)) {
        toast('GSTIN must be exactly 15 alphanumeric characters (or leave blank until registered).', 'error');
        return;
      }
      const { error } = await sb.from('store_settings').upsert({
        key: 'gst_business_profile',
        value: {
          legal_name: $('gstLegalName').value.trim() || 'VÉLORA Direct Garment House',
          address: $('gstAddr').value.trim(),
          state: $('gstState').value.trim() || 'Tamil Nadu',
          gstin: gstinVal,
        },
        description: 'Official GST business profile and GSTIN for invoicing & reports',
      });
      if (error) { toast('Save failed: ' + error.message, 'error'); return; }
      toast('GST Business Profile saved.', 'success');
    };
  }

  async function renderLogsTab() {
    const [{ data: logs }, { data: sec }] = await Promise.all([
      sb.from('admin_activity_logs').select('*').order('created_at', { ascending: false }).limit(100),
      sb.from('security_events').select('*').order('created_at', { ascending: false }).limit(50),
    ]);
    $('content').innerHTML = `
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Admin Activity Logs</div></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Time</th><th>Admin</th><th>Role</th><th>Action</th><th>Entity</th></tr></thead>
          <tbody>${(logs || []).length ? logs.map((l) => `<tr><td>${new Date(l.created_at).toLocaleString('en-IN')}</td><td>${esc(l.admin_email || '—')}</td><td>${esc(l.admin_role || '—')}</td><td><code>${esc(l.action)}</code></td><td>${esc(l.entity_type)} / ${esc(l.entity_id || '—')}</td></tr>`).join('') : '<tr><td colspan="5" class="empty-box">No activity logs recorded yet.</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Security Events</div></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Time</th><th>Severity</th><th>Event Type</th><th>Details</th></tr></thead>
          <tbody>${(sec || []).length ? sec.map((e) => `<tr><td>${new Date(e.created_at).toLocaleString('en-IN')}</td><td>${statusBadge(e.severity === 'critical' ? 'failed' : e.severity === 'warning' ? 'pending' : 'active')}</td><td><code>${esc(e.event_type)}</code></td><td><code>${esc(JSON.stringify(e.details))}</code></td></tr>`).join('') : '<tr><td colspan="4" class="empty-box">No security alerts recorded.</td></tr>'}</tbody>
        </table></div>
      </div>
    `;
  }

  init();


  // ============================================================================
  // GST REPORTS MODULE (Super Admin — Official Accounting Summary & A4 PDF)
  // ============================================================================
  async function renderGstReportsTab() {
    $('content').innerHTML = `<div class="panel"><div class="panel-body">Loading GST records…</div></div>`;

    const [{ data: bizRow }, { data: invRows, error: invErr }] = await Promise.all([
      sb.from('store_settings').select('value').eq('key', 'gst_business_profile').maybeSingle(),
      sb.from('gst_invoices').select('*').order('invoice_date', { ascending: true }).order('invoice_number', { ascending: true }),
    ]);

    if (invErr) {
      $('content').innerHTML = `<div class="panel"><div class="panel-body"><div class="empty-box">Could not load GST invoices: ${esc(invErr.message)}.<br><span style="font-size:0.78rem;">Run migration <code>20261224000004_velora_master_upgrade.sql</code> in Supabase SQL Editor first.</span></div></div></div>`;
      return;
    }

    const biz = bizRow?.value || {};
    const hasGstin = Boolean(biz.gstin && /^[0-9A-Z]{15}$/.test(String(biz.gstin).trim().toUpperCase()));
    const allInvoices = invRows || [];

    const todayStr = new Date().toISOString().slice(0, 10);
    const d30 = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const d365 = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);

    let mode = '30d';
    let startDate = d30;
    let endDate = todayStr;
    let searchQ = '';

    $('content').innerHTML = `
      ${!hasGstin ? `<div class="panel" style="border-color:#B45309;background:#FFFBEB;">
        <div class="panel-body" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;font-size:0.84rem;color:#78350F;">
          <div><strong>Incomplete GST Configuration:</strong> No valid 15-character GSTIN is saved yet. This report is marked as <strong>PROVISIONAL / INCOMPLETE</strong> and must not be represented as an official GST report until configured in <em>Payments &amp; Settings</em>.</div>
          <button type="button" class="btn btn-outline btn-sm" id="gstGoSettingsBtn">Configure GSTIN</button>
        </div>
      </div>` : ''}

      <div class="panel">
        <div class="panel-head" style="flex-wrap:wrap;gap:10px;">
          <div>
            <div class="panel-title">GST Reports &amp; Tax Register</div>
            <span style="font-size:0.75rem;color:var(--text-muted);">Sequential immutable invoices (<code>VLR/FY/0001</code>) from verified paid orders only</span>
          </div>
          <div class="toolbar" style="flex-wrap:wrap;gap:6px;">
            <button type="button" class="btn btn-primary btn-sm" data-gst-mode="30d">Last 30 Days</button>
            <button type="button" class="btn btn-outline btn-sm" data-gst-mode="1y">Last 1 Year</button>
            <button type="button" class="btn btn-outline btn-sm" data-gst-mode="custom">Custom Range</button>
            <button type="button" class="btn btn-outline btn-sm" id="gstExportCsvBtn">Export CSV</button>
            <button type="button" class="btn btn-primary btn-sm" id="gstDownloadPdfBtn">Download PDF</button>
          </div>
        </div>
        <div class="panel-body" style="padding-top:10px;">
          <div id="gstCustomRangeRow" style="display:none;gap:10px;align-items:end;flex-wrap:wrap;margin-bottom:14px;">
            <div class="field" style="margin:0;"><label>Start Date</label><input type="date" id="gstStartDate" class="input" value="${startDate}" /></div>
            <div class="field" style="margin:0;"><label>End Date</label><input type="date" id="gstEndDate" class="input" value="${endDate}" /></div>
            <button type="button" class="btn btn-primary btn-sm" id="gstApplyCustomBtn">Apply Range</button>
          </div>

          <div id="gstSummaryGrid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:16px;"></div>

          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
            <input id="gstSearchInput" class="input" style="max-width:300px;min-height:34px;" placeholder="Search invoice #, Order ID, state…" />
            <span id="gstRangeLabel" style="font-size:0.78rem;color:var(--text-muted);"></span>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>GST Invoice #</th>
                  <th>Order ID</th>
                  <th>Invoice Date</th>
                  <th>Customer State</th>
                  <th>Place of Supply</th>
                  <th>Taxable Value</th>
                  <th>GST Rate</th>
                  <th>CGST</th>
                  <th>SGST</th>
                  <th>IGST</th>
                  <th>Total GST</th>
                </tr>
              </thead>
              <tbody id="gstRows"></tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    const goSet = $('gstGoSettingsBtn');
    if (goSet) goSet.onclick = () => renderTab('settings');

    const getFiltered = () => {
      const q = searchQ.trim().toLowerCase();
      return allInvoices.filter((r) => {
        const dt = String(r.invoice_date || '').slice(0, 10);
        if (dt < startDate || dt > endDate) return false;
        if (!q) return true;
        return String(r.invoice_number || '').toLowerCase().includes(q)
          || String(r.order_number || '').toLowerCase().includes(q)
          || String(r.customer_state || '').toLowerCase().includes(q)
          || String(r.customer_name || '').toLowerCase().includes(q);
      });
    };

    const drawGst = () => {
      const list = getFiltered();
      const totTaxable = list.reduce((s, r) => s + Number(r.taxable_value_paise || 0), 0);
      const totCgst = list.reduce((s, r) => s + Number(r.cgst_paise || 0), 0);
      const totSgst = list.reduce((s, r) => s + Number(r.sgst_paise || 0), 0);
      const totIgst = list.reduce((s, r) => s + Number(r.igst_paise || 0), 0);
      const totGst = list.reduce((s, r) => s + Number(r.total_gst_paise || 0), 0);
      const serialRange = list.length ? `${list[0].invoice_number} → ${list[list.length - 1].invoice_number}` : 'None';

      $('gstRangeLabel').textContent = `Period: ${startDate} to ${endDate} · ${list.length} invoice(s)`;
      $('gstSummaryGrid').innerHTML = [
        ['Total Invoices', String(list.length)],
        ['Invoice Serial Range', serialRange],
        ['Total Taxable Amount', inr2(totTaxable)],
        ['Total CGST', inr2(totCgst)],
        ['Total SGST', inr2(totSgst)],
        ['Total IGST', inr2(totIgst)],
        ['Total GST Amount', inr2(totGst)],
      ].map(([lbl, val]) => `
        <div style="border:1px solid var(--border-subtle);border-radius:6px;padding:12px;background:var(--bg-surface);">
          <div style="font-size:0.7rem;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);margin-bottom:4px;">${lbl}</div>
          <div style="font-size:0.98rem;font-weight:700;color:var(--text-primary);word-break:break-word;">${esc(val)}</div>
        </div>
      `).join('');

      $('gstRows').innerHTML = list.length ? list.map((r) => `
        <tr>
          <td><strong><code>${esc(r.invoice_number)}</code></strong></td>
          <td><code>${esc(r.order_number)}</code></td>
          <td>${esc(r.invoice_date)}</td>
          <td>${esc(r.customer_state)}</td>
          <td>${esc(r.place_of_supply)}</td>
          <td>${inr2(r.taxable_value_paise)}</td>
          <td>${Number(r.gst_rate_pct || 0)}%</td>
          <td>${inr2(r.cgst_paise)}</td>
          <td>${inr2(r.sgst_paise)}</td>
          <td>${inr2(r.igst_paise)}</td>
          <td><strong>${inr2(r.total_gst_paise)}</strong></td>
        </tr>
      `).join('') + `
        <tr style="background:var(--bg-surface);font-weight:700;">
          <td colspan="5">TOTALS (${list.length} Invoices)</td>
          <td>${inr2(totTaxable)}</td>
          <td>—</td>
          <td>${inr2(totCgst)}</td>
          <td>${inr2(totSgst)}</td>
          <td>${inr2(totIgst)}</td>
          <td>${inr2(totGst)}</td>
        </tr>`
      : '<tr><td colspan="11" class="empty-box">No verified GST invoices in this date range. Invoices generate sequentially once verified paid orders are captured.</td></tr>';
    };

    document.querySelectorAll('[data-gst-mode]').forEach((b) => b.onclick = () => {
      mode = b.dataset.gstMode;
      document.querySelectorAll('[data-gst-mode]').forEach((x) => {
        x.classList.toggle('btn-primary', x === b);
        x.classList.toggle('btn-outline', x !== b);
      });
      $('gstCustomRangeRow').style.display = mode === 'custom' ? 'flex' : 'none';
      if (mode === '30d') { startDate = d30; endDate = todayStr; drawGst(); }
      else if (mode === '1y') { startDate = d365; endDate = todayStr; drawGst(); }
    });
    $('gstApplyCustomBtn').onclick = () => {
      startDate = $('gstStartDate').value || d30;
      endDate = $('gstEndDate').value || todayStr;
      drawGst();
    };
    $('gstSearchInput').oninput = (e) => { searchQ = e.target.value; drawGst(); };

    $('gstExportCsvBtn').onclick = () => {
      const list = getFiltered();
      const hdr = ['GST Invoice #','Order ID','Invoice Date','Customer State','Place of Supply','Taxable Value (INR)','GST Rate (%)','CGST (INR)','SGST (INR)','IGST (INR)','Total GST (INR)'];
      const rows = list.map((r) => [
        r.invoice_number, r.order_number, r.invoice_date, r.customer_state, r.place_of_supply,
        (r.taxable_value_paise/100).toFixed(2), r.gst_rate_pct, (r.cgst_paise/100).toFixed(2),
        (r.sgst_paise/100).toFixed(2), (r.igst_paise/100).toFixed(2), (r.total_gst_paise/100).toFixed(2),
      ]);
      const csv = [hdr, ...rows].map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g,'""')}"`).join(',')).join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      a.download = `VELORA-GST-Report-${startDate}-to-${endDate}.csv`;
      a.click();
    };

    $('gstDownloadPdfBtn').onclick = () => {
      const list = getFiltered();
      const totTaxable = list.reduce((s, r) => s + Number(r.taxable_value_paise || 0), 0);
      const totCgst = list.reduce((s, r) => s + Number(r.cgst_paise || 0), 0);
      const totSgst = list.reduce((s, r) => s + Number(r.sgst_paise || 0), 0);
      const totIgst = list.reduce((s, r) => s + Number(r.igst_paise || 0), 0);
      const totGst = list.reduce((s, r) => s + Number(r.total_gst_paise || 0), 0);
      const serialRange = list.length ? `${list[0].invoice_number} to ${list[list.length - 1].invoice_number}` : 'None';
      const nowFy = (() => { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${String(y).slice(-2)}-${String(y+1).slice(-2)}`; })();
      const statusNote = hasGstin ? '' : '<div style="background:#FFFBEB;border:1px solid #B45309;color:#78350F;padding:8px 12px;margin:10px 0;font-size:11px;"><strong>PROVISIONAL / INCOMPLETE REPORT:</strong> GSTIN not configured in VÉLORA Admin Settings. Do not submit as an official GST filing.</div>';

      const w = window.open('', '_blank', 'width=960,height=720');
      if (!w) { toast('Please allow pop-ups to generate the A4 PDF report.', 'error'); return; }
      w.document.write(`<!doctype html><html><head><title>VÉLORA GST Summary Report (${startDate} to ${endDate})</title>
        <style>
          @page { size: A4 landscape; margin: 14mm; @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 9pt; color: #555; } }
          body { font-family: Arial, sans-serif; color: #111; font-size: 10px; margin: 0; }
          .head { display:flex; justify-content:space-between; border-bottom:2px solid #111; padding-bottom:8px; margin-bottom:10px; }
          .brand { font-size:18px; font-weight:700; letter-spacing:2px; }
          .meta { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; background:#F6F4EF; padding:8px; border:1px solid #DDD; margin-bottom:10px; }
          table { width:100%; border-collapse:collapse; margin-top:8px; }
          thead { display: table-header-group; }
          th, td { border:1px solid #CCC; padding:5px 6px; text-align:left; font-size:9.5px; }
          th { background:#111; color:#fff; font-weight:700; }
          .num { text-align:right; }
          .tot td { font-weight:700; background:#F0EDE6; }
          .foot { margin-top:12px; font-size:9px; color:#555; }
        </style></head><body>
        <div class="head">
          <div><div class="brand">VÉLORA</div><div>${esc(biz.legal_name || 'VÉLORA Direct Garment House')}</div><div>${esc(biz.address || 'Erode, Tamil Nadu, India')}</div></div>
          <div style="text-align:right;"><strong>GST SUMMARY REPORT</strong><br>GSTIN: <strong>${hasGstin ? esc(biz.gstin) : 'NOT CONFIGURED'}</strong><br>Financial Year: ${nowFy}<br>Generated: ${new Date().toLocaleString('en-IN')}</div>
        </div>
        ${statusNote}
        <div class="meta">
          <div><strong>Date Range</strong><br>${startDate} to ${endDate}</div>
          <div><strong>Total Invoices</strong><br>${list.length}</div>
          <div><strong>Invoice Serial Range</strong><br>${esc(serialRange)}</div>
          <div><strong>Total GST Payable</strong><br><strong>${inr2(totGst)}</strong></div>
        </div>
        <table>
          <thead><tr><th>Invoice #</th><th>Order ID</th><th>Date</th><th>Cust. State</th><th>Place of Supply</th><th class="num">Taxable (₹)</th><th class="num">Rate</th><th class="num">CGST (₹)</th><th class="num">SGST (₹)</th><th class="num">IGST (₹)</th><th class="num">Total GST (₹)</th></tr></thead>
          <tbody>
            ${list.length ? list.map((r) => `<tr><td>${esc(r.invoice_number)}</td><td>${esc(r.order_number)}</td><td>${esc(r.invoice_date)}</td><td>${esc(r.customer_state)}</td><td>${esc(r.place_of_supply)}</td><td class="num">${(r.taxable_value_paise/100).toFixed(2)}</td><td class="num">${Number(r.gst_rate_pct)}%</td><td class="num">${(r.cgst_paise/100).toFixed(2)}</td><td class="num">${(r.sgst_paise/100).toFixed(2)}</td><td class="num">${(r.igst_paise/100).toFixed(2)}</td><td class="num">${(r.total_gst_paise/100).toFixed(2)}</td></tr>`).join('') : '<tr><td colspan="11" style="text-align:center;padding:16px;">No invoices in selected date range.</td></tr>'}
            <tr class="tot"><td colspan="5">TOTALS</td><td class="num">${(totTaxable/100).toFixed(2)}</td><td>—</td><td class="num">${(totCgst/100).toFixed(2)}</td><td class="num">${(totSgst/100).toFixed(2)}</td><td class="num">${(totIgst/100).toFixed(2)}</td><td class="num">${(totGst/100).toFixed(2)}</td></tr>
          </tbody>
        </table>
        <div class="foot">VÉLORA — Direct Garment House, Erode, Tamil Nadu, India · Use browser Print dialog → Save as PDF (A4 Landscape).</div>
        <script>window.print();</script></body></html>`);
      w.document.close();
    };

    drawGst();
  }


})();