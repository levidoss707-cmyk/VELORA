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
      { id: 'combos', label: 'Combo Manager' },
      { id: 'storefront_designer', label: 'Storefront Designer' },
      { id: 'coupons', label: 'Coupons & Offers' },
      { id: 'website', label: 'Website' },
    ],
    admin_orders: [
      { id: 'orders', label: 'All Orders' },
      { id: 'shipments', label: 'Shipping & AWB' },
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
      { id: 'products', label: 'Product Catalogue' },
      { id: 'categories', label: 'Categories' },
      { id: 'coupons', label: 'Coupons & Offers' },
      { id: 'customers', label: 'Customers' },
      { id: 'reviews', label: 'Review Moderation' },
      { id: 'admins', label: 'Admin Accounts & Roles' },
      { id: 'combos', label: 'Combo Manager' },
      { id: 'storefront_designer', label: 'Storefront Designer' },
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
      else if (tab === 'storefront_designer') await renderStorefrontDesignerTab();
      else if (tab === 'combos') await renderCombosTab();
      else if (tab === 'orders' || tab === 'shipments' || tab === 'returns') await renderOrdersTab(tab);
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
    const [{ data: cats }, { data: prods }] = await Promise.all([
      sb.from('categories').select('*').order('display_order'),
      sb.from('products').select('*, categories(name), product_images(*), product_variants(*), product_costs(*)').order('created_at', { ascending: false }),
    ]);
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

    const drawColorControls = () => {
      const colors = getColorList();
      const chipsEl = $('pfColorChips');
      if (chipsEl) {
        chipsEl.innerHTML = colors.length ? colors.map((c) => `
          <span style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;border:1px solid var(--border-subtle);background:#fff;font-size:0.75rem;font-weight:600;">
            <span style="width:12px;height:12px;border-radius:50%;background:${esc(c.hex)};border:1px solid rgba(0,0,0,0.2);"></span>
            ${esc(c.name)} (${imagesState.filter((im) => (im.color_name || '').toLowerCase() === c.name.toLowerCase()).length} pic)
          </span>
        `).join('') : '<span style="font-size:0.74rem;color:var(--text-muted);">No colours yet. Add one above.</span>';
      }
      const sel = $('pfUploadColor');
      if (sel) {
        const prev = sel.value;
        sel.innerHTML = `<option value="">All / General</option>` + colors.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
        if (prev && colors.some((c) => c.name === prev)) sel.value = prev;
        else if (colors.length && !prev) sel.value = colors[0].name;
      }
    };

    // Images renderer with colour assignment
    const drawImages = () => {
      const colors = getColorList();
      $('pfImageList').innerHTML = imagesState.length ? imagesState.map((img, i) => `
        <div class="img-item">
          <img src="${esc(img.image_url)}" alt="${esc(img.image_name)}" />
          <input class="input" data-img-name="${i}" value="${esc(img.image_name || 'Front View')}" placeholder="Image name" style="min-height:30px;font-size:0.74rem;" />
          <select class="select" data-img-col="${i}" style="min-height:28px;font-size:0.72rem;margin-top:4px;">
            <option value="">All Colours</option>
            ${colors.map((c) => `<option value="${esc(c.name)}" ${(img.color_name || '').toLowerCase() === c.name.toLowerCase() ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.7rem;margin-top:4px;">
            <label><input type="radio" name="primaryImg" ${img.is_primary ? 'checked' : ''} data-img-prim="${i}" /> Main</label>
            <div style="display:flex;gap:4px;">
              <button type="button" data-img-up="${i}" title="Move left">←</button>
              <button type="button" data-img-dn="${i}" title="Move right">→</button>
              <button type="button" data-img-del="${i}" style="color:var(--err);">×</button>
            </div>
          </div>
        </div>
      `).join('') : '<div class="empty-box" style="padding:18px;">No photographs uploaded yet. Pick a colour above and upload photos.</div>';

      $('pfImageList').querySelectorAll('[data-img-name]').forEach((el) => el.oninput = () => imagesState[el.dataset.imgName].image_name = el.value);
      $('pfImageList').querySelectorAll('[data-img-col]').forEach((el) => el.onchange = () => {
        imagesState[el.dataset.imgCol].color_name = el.value || null;
        drawColorControls();
      });
      $('pfImageList').querySelectorAll('[data-img-prim]').forEach((el) => el.onchange = () => {
        imagesState.forEach((im, idx) => im.is_primary = idx === Number(el.dataset.imgPrim));
      });
      $('pfImageList').querySelectorAll('[data-img-up]').forEach((el) => el.onclick = () => {
        const i = Number(el.dataset.imgUp);
        if (i > 0) { [imagesState[i - 1], imagesState[i]] = [imagesState[i], imagesState[i - 1]]; drawImages(); }
      });
      $('pfImageList').querySelectorAll('[data-img-dn]').forEach((el) => el.onclick = () => {
        const i = Number(el.dataset.imgDn);
        if (i < imagesState.length - 1) { [imagesState[i + 1], imagesState[i]] = [imagesState[i], imagesState[i + 1]]; drawImages(); }
      });
      $('pfImageList').querySelectorAll('[data-img-del]').forEach((el) => el.onclick = () => {
        imagesState.splice(Number(el.dataset.imgDel), 1); drawColorControls(); drawImages();
      });
      drawColorControls();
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
      drawVariants();
      drawImages();
      if ($('pfUploadColor')) $('pfUploadColor').value = cName;
      toast(`Added ${cName} with S/M/L/XL sizes. Now upload photos for ${cName}!`, 'success');
    };

    $('pfImgUpload').onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      const targetColor = ($('pfUploadColor')?.value || '').trim() || null;
      for (const file of files) {
        if (file.size > 5 * 1024 * 1024) { toast(`${file.name} exceeds 5 MB limit.`); continue; }
        const path = `products/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        const { error: upErr } = await sb.storage.from('product-images').upload(path, file, { upsert: false });
        if (upErr) { toast(`Upload failed: ${upErr.message}`); continue; }
        const { data: pub } = sb.storage.from('product-images').getPublicUrl(path);
        imagesState.push({
          storage_path: path,
          image_url: pub.publicUrl,
          color_name: targetColor,
          image_name: targetColor ? `${targetColor} — View ${imagesState.length + 1}` : (['Front View', 'Back View', 'Side View', 'Fabric Detail', 'Model Wearing', 'Close-up'][imagesState.length] || 'Product View'),
          position: imagesState.length,
          is_primary: imagesState.length === 0,
        });
      }
      e.target.value = '';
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
      $('pfVarRows').querySelectorAll('[data-v-del]').forEach((el) => el.onclick = () => { variantsState.splice(Number(el.dataset.vDel), 1); drawVariants(); });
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

      // Upsert variants
      for (const v of variantsState) {
        const vsku = v.sku || `${sku}-${v.color_name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3)}-${v.size.toUpperCase()}`;
        const { error: varErr } = await sb.from('product_variants').upsert({
          product_id: savedId,
          sku: vsku,
          color_name: v.color_name,
          color_hex: v.color_hex || '#111110',
          size: v.size,
          stock_quantity: v.stock_quantity,
          low_stock_threshold: v.low_stock_threshold ?? 3,
          is_available: v.is_available !== false,
        }, { onConflict: 'product_id,color_name,size' });
        if (varErr) { toast('Variant save failed: ' + varErr.message, 'error'); return; }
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
  async function renderOrdersTab(mode = 'orders') {
    let query = sb.from('orders').select('*, order_items(*), shipments(*), order_status_history(*)').order('created_at', { ascending: false });
    if (mode === 'returns') query = query.in('order_status', ['cancelled', 'return_requested', 'return_approved', 'returned', 'refund_initiated', 'refund_completed']);
    const { data: orders } = await query;
    const allOrders = orders || [];

    $('content').innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">${mode === 'returns' ? 'Cancellations & Returns' : mode === 'shipments' ? 'Shipping & AWB Management' : 'All Customer Orders'}</div>
          <div class="toolbar">
            <input id="ordSearch" class="input" style="width:260px;" placeholder="Order ID (VEL-…), name, phone, email" />
            <select id="ordStatusFilter" class="select" style="width:180px;">
              <option value="all">All Statuses</option>
              ${ORDER_STATUSES.map((s) => `<option value="${s}">${s.replace(/_/g, ' ').toUpperCase()}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="table-wrap"><table>
          <thead><tr><th>Order ID</th><th>Customer</th><th>Items</th><th>Total</th><th>Payment</th><th>Order Status</th><th>Tracking</th><th>Action</th></tr></thead>
          <tbody id="ordRows"></tbody>
        </table></div>
      </div>
    `;

    const draw = () => {
      const q = $('ordSearch').value.trim().toLowerCase();
      const sf = $('ordStatusFilter').value;
      const list = allOrders.filter((o) => {
        const okQ = !q || o.order_number.toLowerCase().includes(q) || o.customer_name.toLowerCase().includes(q) || o.customer_email.toLowerCase().includes(q) || o.customer_phone_e164.includes(q);
        const okS = sf === 'all' || o.order_status === sf;
        return okQ && okS;
      });
      $('ordRows').innerHTML = list.length ? list.map((o) => {
        const sh = Array.isArray(o.shipments) ? o.shipments[0] : o.shipments;
        return `
          <tr>
            <td><strong><code>${esc(o.order_number)}</code></strong><br><span style="font-size:0.72rem;color:var(--text-muted);">${new Date(o.created_at).toLocaleDateString('en-IN')}</span></td>
            <td>${esc(o.customer_name)}<br><span style="font-size:0.74rem;color:var(--text-muted);">${esc(o.customer_phone_e164)}</span></td>
            <td>${(o.order_items || []).reduce((s, i) => s + i.quantity, 0)} pc</td>
            <td><strong>${inr(o.total_paise)}</strong></td>
            <td>${statusBadge(o.payment_status)}</td>
            <td>${statusBadge(o.order_status)}</td>
            <td>${sh?.awb_number ? `<code>${esc(sh.awb_number)}</code><br><span class="badge">${sh.tracking_source === 'courier_api' ? 'Courier API' : 'Manual Admin'}</span>` : '—'}</td>
            <td><button class="btn btn-outline btn-sm" data-open-ord="${o.id}">Manage</button></td>
          </tr>`;
      }).join('') : '<tr><td colspan="8" class="empty-box">No orders recorded yet. Real customer orders appear here automatically after verified checkout.</td></tr>';

      $('ordRows').querySelectorAll('[data-open-ord]').forEach((b) => b.onclick = () => openOrderDrawer(allOrders.find((x) => x.id === b.dataset.openOrd)));
    };
    $('ordSearch').oninput = draw;
    $('ordStatusFilter').onchange = draw;
    draw();
  }

  function openOrderDrawer(o) {
    if (!o) return;
    const sh = Array.isArray(o.shipments) ? o.shipments[0] : o.shipments;
    const addr = o.shipping_address || {};
    const hist = (o.order_status_history || []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const canRefund = currentAdmin.role === 'super_admin' && o.payment_status === 'captured';

    openModal(`Order ${o.order_number}`, `
      <div class="grid-2" style="margin-bottom:16px;">
        <div class="panel" style="margin:0;padding:14px;">
          <div class="kpi-label">Customer</div>
          <strong>${esc(o.customer_name)}</strong><br>${esc(o.customer_email)}<br>${esc(o.customer_phone_e164)}
        </div>
        <div class="panel" style="margin:0;padding:14px;">
          <div class="kpi-label">Delivery Address</div>
          ${esc(addr.house_flat || '')}, ${esc(addr.street_locality || '')}<br>
          ${esc(addr.city || '')}, ${esc(addr.state || '')} — ${esc(addr.pincode || '')}
        </div>
      </div>

      <div class="table-wrap" style="margin-bottom:16px;">
        <table>
          <thead><tr><th>Item (Snapshot)</th><th>Variant</th><th>SKU</th><th>Qty</th><th>Total</th></tr></thead>
          <tbody>${(o.order_items || []).map((i) => `<tr><td>${esc(i.product_name)}</td><td>${esc(i.selected_color)} / ${esc(i.selected_size)}</td><td><code>${esc(i.variant_sku)}</code></td><td>${i.quantity}</td><td>${inr(i.line_total_paise)}</td></tr>`).join('')}</tbody>
        </table>
      </div>

      <div class="panel" style="padding:16px;">
        <div class="kpi-label" style="margin-bottom:10px;">Update Status &amp; Courier Tracking (Manual Fallback Clearly Badged)</div>
        <div class="grid-2">
          <div class="field"><label>Order Status</label>
            <select id="odStatus" class="select">${ORDER_STATUSES.map((s) => `<option value="${s}" ${o.order_status === s ? 'selected' : ''}>${s.replace(/_/g, ' ').toUpperCase()}</option>`).join('')}</select>
          </div>
          <div class="field"><label>Courier Company</label><input id="odCourier" class="input" value="${esc(sh?.courier_name || '')}" placeholder="Delhivery / BlueDart / DTDC" /></div>
          <div class="field"><label>AWB Tracking Number</label><input id="odAwb" class="input" value="${esc(sh?.awb_number || '')}" /></div>
          <div class="field"><label>Tracking URL</label><input id="odTrackUrl" class="input" value="${esc(sh?.tracking_url || '')}" /></div>
        </div>
        <div class="field"><label>Internal / Status Note</label><input id="odNotes" class="input" placeholder="e.g. Packed & handed to courier hub" /></div>
        <div class="toolbar">
          <button type="button" class="btn btn-primary btn-sm" id="odSaveBtn">Save Manual Update</button>
          <button type="button" class="btn btn-outline btn-sm" id="odNotifyBtn">Send Status Email &amp; SMS</button>
          ${canRefund ? `<button type="button" class="btn btn-danger btn-sm" id="odRefundBtn">Initiate Full Refund</button>` : ''}
        </div>
      </div>

      <div style="margin-top:14px;">
        <div class="kpi-label" style="margin-bottom:8px;">Immutable Order History</div>
        ${hist.map((h) => `<div style="font-size:0.78rem;padding:6px 0;border-bottom:1px solid var(--border-subtle);"><strong>${esc(h.new_status)}</strong> · ${new Date(h.created_at).toLocaleString('en-IN')} · ${esc(h.changed_by_role || '')} — ${esc(h.notes || '')}</div>`).join('')}
      </div>
    `);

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
    const ship = (rows || []).find((r) => r.key === 'shipping_rules')?.value || { standard_fee_paise: 7500, express_fee_paise: 24900, free_threshold_paise: 300000 };
    $('content').innerHTML = `
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Payment &amp; Shipping Configuration</div></div>
        <div class="panel-body">
          <div class="grid-3">
            <div class="field"><label>Standard Shipping (₹)</label><input id="stStd" type="number" class="input" value="${Math.round(ship.standard_fee_paise / 100)}" /></div>
            <div class="field"><label>Express Shipping (₹)</label><input id="stExp" type="number" class="input" value="${Math.round(ship.express_fee_paise / 100)}" /></div>
            <div class="field"><label>Free Shipping Threshold (₹)</label><input id="stFree" type="number" class="input" value="${Math.round(ship.free_threshold_paise / 100)}" /></div>
          </div>
          <label style="display:inline-flex;gap:8px;align-items:center;font-size:0.86rem;margin:10px 0 18px;">
            <input type="checkbox" id="stCod" ${cod.enabled ? 'checked' : ''} /> Enable Cash on Delivery (COD)
          </label><br>
          <button id="saveSettingsBtn" class="btn btn-primary">Save Settings</button>
        </div>
      </div>
    `;
    $('saveSettingsBtn').onclick = async () => {
      await sb.from('store_settings').upsert({
        key: 'shipping_rules',
        value: {
          ...ship,
          standard_fee_paise: Math.round((Number($('stStd').value) || 75) * 100),
          express_fee_paise: Math.round((Number($('stExp').value) || 249) * 100),
          free_threshold_paise: Math.round((Number($('stFree').value) || 3000) * 100),
        },
      });
      await sb.from('store_settings').upsert({ key: 'cod_enabled', value: { enabled: $('stCod').checked } });
      toast('Store settings saved.');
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
        ['Total Taxable Amount', inr(totTaxable)],
        ['Total CGST', inr(totCgst)],
        ['Total SGST', inr(totSgst)],
        ['Total IGST', inr(totIgst)],
        ['Total GST Amount', inr(totGst)],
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
          <td>${inr(r.taxable_value_paise)}</td>
          <td>${Number(r.gst_rate_pct || 0)}%</td>
          <td>${inr(r.cgst_paise)}</td>
          <td>${inr(r.sgst_paise)}</td>
          <td>${inr(r.igst_paise)}</td>
          <td><strong>${inr(r.total_gst_paise)}</strong></td>
        </tr>
      `).join('') + `
        <tr style="background:var(--bg-surface);font-weight:700;">
          <td colspan="5">TOTALS (${list.length} Invoices)</td>
          <td>${inr(totTaxable)}</td>
          <td>—</td>
          <td>${inr(totCgst)}</td>
          <td>${inr(totSgst)}</td>
          <td>${inr(totIgst)}</td>
          <td>${inr(totGst)}</td>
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
          <div><strong>Total GST Payable</strong><br><strong>${inr(totGst)}</strong></div>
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

  // --------------------------------------------------------------------------
  // STOREFRONT DESIGNER (INDEPENDENT DESKTOP & MOBILE WORKSPACES)
  // --------------------------------------------------------------------------
  const SF_SECTION_TYPES = [
    { type: 'hero_banner', label: 'Hero Banner', defaultMode: 'auto' },
    { type: 'trending_picks', label: 'Trending Picks', defaultMode: 'auto' },
    { type: 'new_arrivals', label: 'New Arrivals', defaultMode: 'auto' },
    { type: 'best_sellers', label: 'Best Sellers', defaultMode: 'auto' },
    { type: 'featured_products', label: 'Featured Products', defaultMode: 'auto' },
    { type: 'recommended_for_you', label: 'Recommended For You', defaultMode: 'auto' },
    { type: 'recently_viewed', label: 'Recently Viewed', defaultMode: 'auto' },
    { type: 'popular_categories', label: 'Popular Categories', defaultMode: 'auto' },
    { type: 'shop_by_category', label: 'Shop By Category', defaultMode: 'auto' },
    { type: 'best_deals', label: 'Best Deals', defaultMode: 'auto' },
    { type: 'under_499', label: 'Under ₹499', defaultMode: 'auto' },
    { type: 'under_999', label: 'Under ₹999', defaultMode: 'auto' },
    { type: 'discount_collections', label: 'Discount Collections', defaultMode: 'auto' },
    { type: 'product_carousel', label: 'Product Carousel', defaultMode: 'auto' },
    { type: 'product_grid', label: 'Product Grid', defaultMode: 'auto' },
    { type: 'editorial_collection', label: 'Editorial Collection', defaultMode: 'manual' },
    { type: 'complete_the_look', label: 'Complete The Look', defaultMode: 'manual' },
    { type: 'frequently_bought_together', label: 'Frequently Bought Together', defaultMode: 'auto' },
    { type: 'combo_offers', label: 'Combo Offers', defaultMode: 'auto' },
    { type: 'featured_combo', label: 'Featured Combo', defaultMode: 'auto' },
    { type: 'custom_collection', label: 'Custom Product Collection', defaultMode: 'manual' },
    { type: 'promotional_banner', label: 'Promotional Banner', defaultMode: 'auto' },
  ];

  let sfDevice = 'desktop';

  async function renderStorefrontDesignerTab() {
    $('content').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:14px;">
        <div class="website-tabs" style="margin:0;">
          <button type="button" class="website-tab-btn ${sfDevice === 'desktop' ? 'is-active' : ''}" data-sf-dev="desktop">Desktop Storefront</button>
          <button type="button" class="website-tab-btn ${sfDevice === 'mobile' ? 'is-active' : ''}" data-sf-dev="mobile">Mobile Storefront</button>
        </div>
        <div class="toolbar">
          <button type="button" class="btn btn-outline btn-sm" id="sfAddSectionBtn">+ Add Section</button>
          <button type="button" class="btn btn-outline btn-sm" id="sfRevertBtn">Revert to Published</button>
          <button type="button" class="btn btn-primary btn-sm" id="sfPublishAllBtn">Publish ${sfDevice === 'desktop' ? 'Desktop' : 'Mobile'} Live</button>
        </div>
      </div>
      <div id="sfWorkspace"><div class="empty-box">Loading ${sfDevice} sections…</div></div>
    `;

    $('content').querySelectorAll('[data-sf-dev]').forEach((btn) => {
      btn.onclick = () => { sfDevice = btn.dataset.sfDev; renderStorefrontDesignerTab(); };
    });

    const [{ data: sections, error: secErr }, { data: prods }] = await Promise.all([
      sb.from('storefront_sections').select('*').eq('device', sfDevice).order('display_order', { ascending: true }),
      sb.from('products').select('id, name, sku, status, regular_price_paise, sale_price_paise, total_stock, product_images(image_url, is_primary)').order('created_at', { ascending: false }),
    ]);

    if (secErr) {
      $('sfWorkspace').innerHTML = `<div class="config-banner"><strong>Database Setup Required:</strong> Run <code>20261224000006_velora_commerce_engine.sql</code> in Supabase SQL Editor.<br><span style="font-size:0.8rem;">${esc(secErr.message)}</span></div>`;
      return;
    }

    const list = sections || [];
    const allProds = prods || [];
    const pubCount = list.filter((s) => s.status === 'published' && s.is_enabled).length;
    const draftCount = list.filter((s) => s.status === 'draft').length;

    $('sfWorkspace').innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Active Workspace</div><div class="kpi-val" style="font-size:1.3rem;text-transform:capitalize;">${esc(sfDevice)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Total Sections</div><div class="kpi-val">${list.length}</div></div>
        <div class="kpi-card"><div class="kpi-label">Published & Visible</div><div class="kpi-val">${pubCount}</div></div>
        <div class="kpi-card"><div class="kpi-label">Drafts</div><div class="kpi-val">${draftCount}</div></div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">${sfDevice === 'desktop' ? 'Desktop' : 'Mobile'} Homepage Sections</div>
            <div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px;">
              Changes here apply <strong>only to ${sfDevice === 'desktop' ? 'Desktop' : 'Mobile'}</strong>. Drag cards (or use ↑/↓) to reorder sections.
            </div>
          </div>
        </div>
        <div style="padding:16px;" class="sf-section-list" id="sfSectionList">
          ${list.length ? list.map((s, idx) => {
            const meta = SF_SECTION_TYPES.find((t) => t.type === s.section_type);
            return `
              <div class="sf-section-card ${s.is_enabled ? '' : 'is-disabled'}" draggable="true" data-sf-id="${esc(s.id)}" data-sf-idx="${idx}">
                <div class="sf-drag-handle" title="Drag to reorder">⋮⋮</div>
                <div class="sf-section-meta">
                  <strong>${esc(s.title || meta?.label || s.section_type)} ${s.is_enabled ? '' : '<span class="badge" style="margin-left:6px;">Hidden</span>'}</strong>
                  <span>${esc(meta?.label || s.section_type)} · ${esc(s.selection_mode)} mode · ${esc(s.presentation_style)} · limit ${s.product_limit}</span>
                </div>
                <div class="sf-section-actions">
                  ${statusBadge(s.status)}
                  <button type="button" class="btn btn-outline btn-sm" data-sf-up="${idx}" ${idx === 0 ? 'disabled' : ''} title="Move Up">↑</button>
                  <button type="button" class="btn btn-outline btn-sm" data-sf-dn="${idx}" ${idx === list.length - 1 ? 'disabled' : ''} title="Move Down">↓</button>
                  <button type="button" class="btn btn-outline btn-sm" data-sf-toggle="${esc(s.id)}">${s.is_enabled ? 'Hide' : 'Show'}</button>
                  <button type="button" class="btn btn-outline btn-sm" data-sf-edit="${esc(s.id)}">Edit</button>
                  <button type="button" class="btn btn-outline btn-sm" data-sf-dup="${esc(s.id)}">Duplicate</button>
                  <button type="button" class="btn btn-danger btn-sm" data-sf-del="${esc(s.id)}">Delete</button>
                </div>
              </div>`;
          }).join('') : '<div class="empty-box">No sections configured yet for ' + sfDevice + '. Click <strong>“+ Add Section”</strong> to build your dynamic homepage.</div>'}
        </div>
      </div>
    `;

    const persistOrder = async (newList) => {
      try {
        await Promise.all(newList.map((item, i) =>
          sb.from('storefront_sections').update({ display_order: i }).eq('id', item.id)
        ));
        toast(`${sfDevice === 'desktop' ? 'Desktop' : 'Mobile'} section order saved.`, 'success');
        renderStorefrontDesignerTab();
      } catch (err) {
        toast(`Reorder failed: ${err.message}`, 'error');
      }
    };

    let dragIdx = null;
    $('sfSectionList').querySelectorAll('.sf-section-card').forEach((card) => {
      card.addEventListener('dragstart', () => {
        dragIdx = Number(card.dataset.sfIdx);
        card.classList.add('is-dragging');
      });
      card.addEventListener('dragend', () => card.classList.remove('is-dragging'));
      card.addEventListener('dragover', (e) => e.preventDefault());
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        const dropIdx = Number(card.dataset.sfIdx);
        if (dragIdx === null || dragIdx === dropIdx) return;
        const reordered = list.slice();
        const [moved] = reordered.splice(dragIdx, 1);
        reordered.splice(dropIdx, 0, moved);
        persistOrder(reordered);
      });
    });

    $('sfSectionList').querySelectorAll('[data-sf-up]').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.sfUp);
        if (i <= 0) return;
        const copy = list.slice();
        [copy[i - 1], copy[i]] = [copy[i], copy[i - 1]];
        persistOrder(copy);
      };
    });
    $('sfSectionList').querySelectorAll('[data-sf-dn]').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.sfDn);
        if (i >= list.length - 1) return;
        const copy = list.slice();
        [copy[i], copy[i + 1]] = [copy[i + 1], copy[i]];
        persistOrder(copy);
      };
    });

    $('sfSectionList').querySelectorAll('[data-sf-toggle]').forEach((b) => {
      b.onclick = async () => {
        const sec = list.find((x) => x.id === b.dataset.sfToggle);
        if (!sec) return;
        const { error } = await sb.from('storefront_sections').update({ is_enabled: !sec.is_enabled }).eq('id', sec.id);
        if (error) { toast(error.message, 'error'); return; }
        toast(sec.is_enabled ? 'Section hidden.' : 'Section enabled.');
        renderStorefrontDesignerTab();
      };
    });

    $('sfSectionList').querySelectorAll('[data-sf-edit]').forEach((b) => {
      b.onclick = () => openSectionEditorModal(list.find((x) => x.id === b.dataset.sfEdit), allProds, list.length);
    });

    $('sfSectionList').querySelectorAll('[data-sf-dup]').forEach((b) => {
      b.onclick = async () => {
        const src = list.find((x) => x.id === b.dataset.sfDup);
        if (!src) return;
        const { id, created_at, updated_at, ...clone } = src;
        clone.title = `${src.title || src.section_type} (Copy)`;
        clone.status = 'draft';
        clone.display_order = list.length;
        const { error } = await sb.from('storefront_sections').insert(clone);
        if (error) { toast(`Duplicate failed: ${error.message}`, 'error'); return; }
        toast('Section duplicated as draft.', 'success');
        renderStorefrontDesignerTab();
      };
    });

    $('sfSectionList').querySelectorAll('[data-sf-del]').forEach((b) => {
      b.onclick = async () => {
        const sec = list.find((x) => x.id === b.dataset.sfDel);
        if (!sec || !confirm(`Delete section "${sec.title || sec.section_type}" from ${sfDevice} storefront?`)) return;
        const { error } = await sb.from('storefront_sections').delete().eq('id', sec.id);
        if (error) { toast(error.message, 'error'); return; }
        toast('Section deleted.', 'success');
        renderStorefrontDesignerTab();
      };
    });

    $('sfAddSectionBtn').onclick = () => {
      openModal(`Add Section to ${sfDevice === 'desktop' ? 'Desktop' : 'Mobile'} Storefront`, `
        <p style="font-size:0.84rem;color:var(--text-secondary);margin:0 0 12px;">Choose a reusable section type to add independently to the <strong>${sfDevice}</strong> homepage:</p>
        <div class="sf-palette-grid">
          ${SF_SECTION_TYPES.map((t) => `<button type="button" class="sf-palette-btn" data-pick-type="${esc(t.type)}">${esc(t.label)}</button>`).join('')}
        </div>
      `, `<button type="button" class="btn btn-outline" id="mCancelBtn">Cancel</button>`);
      $('modalBody').querySelectorAll('[data-pick-type]').forEach((btn) => {
        btn.onclick = () => {
          const meta = SF_SECTION_TYPES.find((x) => x.type === btn.dataset.pickType);
          closeModal();
          openSectionEditorModal({
            device: sfDevice,
            section_type: meta.type,
            title: meta.label,
            subtitle: '',
            selection_mode: meta.defaultMode,
            presentation_style: sfDevice === 'mobile' ? 'carousel' : 'grid',
            product_limit: sfDevice === 'mobile' ? 6 : 8,
            spacing: 'normal',
            is_enabled: true,
            status: 'draft',
            rule_config: {},
            manual_product_ids: [],
            pinned_product_ids: [],
          }, allProds, list.length);
        };
      });
    };

    $('sfPublishAllBtn').onclick = async () => {
      if (!list.length) { toast('Add at least one section before publishing.'); return; }
      const { error } = await sb.from('storefront_sections').update({ status: 'published' }).eq('device', sfDevice);
      if (error) { toast(`Publish failed: ${error.message}`, 'error'); return; }
      await sb.from('storefront_configs').upsert({
        device: sfDevice,
        published_config: { sections: list.map((s) => ({ ...s, status: 'published' })) },
        published_at: new Date().toISOString(),
      });
      toast(`${sfDevice === 'desktop' ? 'Desktop' : 'Mobile'} storefront published live!`, 'success');
      renderStorefrontDesignerTab();
    };

    $('sfRevertBtn').onclick = async () => {
      const { data: cfgRow } = await sb.from('storefront_configs').select('published_config').eq('device', sfDevice).maybeSingle();
      const saved = cfgRow?.published_config?.sections;
      if (!Array.isArray(saved) || !saved.length) {
        toast('No previous published snapshot found to revert to.');
        return;
      }
      if (!confirm(`Revert ${sfDevice} sections to the last published snapshot (${saved.length} sections)?`)) return;
      await sb.from('storefront_sections').delete().eq('device', sfDevice);
      const restore = saved.map(({ id, created_at, updated_at, ...rest }, idx) => ({ ...rest, device: sfDevice, display_order: idx }));
      const { error } = await sb.from('storefront_sections').insert(restore);
      if (error) { toast(error.message, 'error'); return; }
      toast(`Reverted ${sfDevice} storefront to last published state.`, 'success');
      renderStorefrontDesignerTab();
    };
  }

  function openSectionEditorModal(sec, allProds, totalCount) {
    const isEdit = Boolean(sec?.id);
    const rule = sec.rule_config || {};
    const selectedManual = new Set((sec.manual_product_ids || []).map(String));
    const selectedPinned = new Set((sec.pinned_product_ids || []).map(String));
    const savedItemLinks = (rule.item_links && typeof rule.item_links === 'object') ? rule.item_links : {};

    openModal(isEdit ? `Edit Section · ${sec.title}` : `New ${sec.device === 'desktop' ? 'Desktop' : 'Mobile'} Section`, `
      <div class="grid-2">
        <div class="field"><label>Section Title</label><input id="sfTitle" class="input" value="${esc(sec.title || '')}" /></div>
        <div class="field"><label>Section Type</label><input class="input" value="${esc(sec.section_type)}" disabled /></div>
      </div>
      <div class="field"><label>Subtitle / Description</label><input id="sfSub" class="input" value="${esc(sec.subtitle || '')}" /></div>
      <div class="grid-3">
        <div class="field">
          <label>Selection Mode</label>
          <select id="sfMode" class="select">
            <option value="auto" ${sec.selection_mode === 'auto' ? 'selected' : ''}>Automatic (Rules)</option>
            <option value="manual" ${sec.selection_mode === 'manual' ? 'selected' : ''}>Manual Selection</option>
            <option value="hybrid" ${sec.selection_mode === 'hybrid' ? 'selected' : ''}>Hybrid (Pinned + Auto)</option>
          </select>
        </div>
        <div class="field">
          <label>Presentation Style</label>
          <select id="sfStyle" class="select">
            <option value="grid" ${sec.presentation_style === 'grid' ? 'selected' : ''}>Grid</option>
            <option value="carousel" ${sec.presentation_style === 'carousel' ? 'selected' : ''}>Horizontal Carousel</option>
            <option value="editorial" ${sec.presentation_style === 'editorial' ? 'selected' : ''}>Editorial Feature</option>
            <option value="compact" ${sec.presentation_style === 'compact' ? 'selected' : ''}>Compact Cards</option>
          </select>
        </div>
        <div class="field"><label>Product Limit</label><input id="sfLimit" type="number" min="1" max="48" class="input" value="${sec.product_limit || 8}" /></div>
      </div>
      <div class="grid-3">
        <div class="field"><label>Max Price Limit (₹, Optional)</label><input id="sfMaxPrice" type="number" class="input" value="${rule.max_price || ''}" placeholder="e.g. 999" /></div>
        <div class="field"><label>Audience Filter (Optional)</label><input id="sfAudience" class="input" value="${esc(rule.audience || '')}" placeholder="men, women, boys" /></div>
        <div class="field"><label>Category Keyword (Optional)</label><input id="sfCatRule" class="input" value="${esc(rule.category || '')}" placeholder="shirts, pants" /></div>
      </div>
      <div class="grid-3">
        <div class="field"><label>Background Color</label><input id="sfBg" class="input" value="${esc(sec.bg_color || '')}" placeholder="#FAF8F4" /></div>
        <div class="field">
          <label>Spacing</label>
          <select id="sfSpacing" class="select">
            <option value="compact" ${sec.spacing === 'compact' ? 'selected' : ''}>Compact</option>
            <option value="normal" ${(sec.spacing || 'normal') === 'normal' ? 'selected' : ''}>Normal</option>
            <option value="spacious" ${sec.spacing === 'spacious' ? 'selected' : ''}>Spacious</option>
          </select>
        </div>
        <div class="field"><label>Banner Image URL (Optional)</label><input id="sfBannerUrl" class="input" value="${esc(sec.banner_image_url || '')}" placeholder="https://..." /></div>
      </div>
      <div class="grid-2">
        <div class="field"><label>CTA Button Text (Optional)</label><input id="sfCtaText" class="input" value="${esc(sec.cta_text || '')}" placeholder="View All →" /></div>
        <div class="field"><label>CTA Link (Optional)</label><input id="sfCtaUrl" class="input" value="${esc(sec.cta_url || '')}" placeholder="#collectionSection" /></div>
      </div>
      <div class="field">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
          <label style="margin:0;">Manual / Pinned Products (<span id="sfProdSelectedCount">${selectedManual.size + selectedPinned.size}</span> selected · ${allProds.length} available)</label>
          <input id="sfProdSearch" type="search" class="input" placeholder="Search by name or SKU…" style="max-width:260px;padding:6px 10px;font-size:0.82rem;" />
        </div>
        <div class="combo-pick-list" id="sfProdList">
          ${allProds.map((p) => {
            const thumb = (p.product_images || []).find((i) => i.is_primary)?.image_url || (p.product_images || [])[0]?.image_url || '';
            const searchTxt = `${p.name || ''} ${p.sku || ''} ${p.id || ''}`.toLowerCase();
            const defaultDest = `#product/${p.slug || p.id}`;
            const curLink = savedItemLinks[String(p.id)] || '';
            return `
            <div class="combo-pick-row" data-sf-search="${esc(searchTxt)}" style="display:flex;flex-direction:column;gap:6px;align-items:stretch;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                <label style="display:flex;align-items:center;gap:10px;min-width:0;cursor:pointer;margin:0;flex:1;">
                  <input type="checkbox" data-sf-prod="${esc(p.id)}" ${(selectedManual.has(String(p.id)) || selectedPinned.has(String(p.id))) ? 'checked' : ''} />
                  ${thumb
                    ? `<img src="${esc(thumb)}" alt="${esc(p.name)}" style="width:36px;height:46px;object-fit:cover;border-radius:6px;border:1px solid var(--border);flex:0 0 auto;" loading="lazy" />`
                    : `<span style="width:36px;height:46px;border-radius:6px;background:var(--bg-pedestal);display:flex;align-items:center;justify-content:center;font-size:0.6rem;color:var(--text-muted);flex:0 0 auto;">No img</span>`}
                  <span style="min-width:0;"><strong>${esc(p.name)}</strong><br /><code style="font-size:0.7rem;">${esc(p.sku || p.id)}</code> · ${inr((p.sale_price_paise > 0 && p.sale_price_paise < p.regular_price_paise) ? p.sale_price_paise : p.regular_price_paise)}</span>
                </label>
                <span>${statusBadge(p.status)}</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;padding-left:26px;">
                <span style="font-size:0.7rem;font-weight:700;color:var(--text-muted);white-space:nowrap;">ITEM LINK</span>
                <input type="text" class="input" data-sf-link="${esc(p.id)}" data-sf-default-dest="${esc(defaultDest)}" value="${esc(curLink)}" placeholder="Auto: ${esc(defaultDest)}" style="padding:4px 8px;font-size:0.76rem;flex:1;" />
                <span data-sf-link-prev="${esc(p.id)}" style="font-size:0.68rem;color:var(--text-muted);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="Active destination">${esc(curLink || defaultDest)}</span>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:0.84rem;">
        <input id="sfEnabled" type="checkbox" ${sec.is_enabled !== false ? 'checked' : ''} /> Section Enabled (Visible when published)
      </label>
    `, `
      <button type="button" class="btn btn-outline" id="mCancelBtn">Cancel</button>
      <button type="button" class="btn btn-outline" id="sfSaveDraftBtn">Save Draft</button>
      <button type="button" class="btn btn-primary" id="sfSavePubBtn">Save & Publish</button>
    `);

    const sfSearchEl = $('sfProdSearch');
    const sfListEl = $('sfProdList');
    const updateSfSelCount = () => {
      const c = sfListEl?.querySelectorAll('[data-sf-prod]:checked').length || 0;
      const lbl = $('sfProdSelectedCount');
      if (lbl) lbl.textContent = String(c);
    };
    if (sfSearchEl && sfListEl) {
      sfSearchEl.addEventListener('input', () => {
        const q = sfSearchEl.value.trim().toLowerCase();
        sfListEl.querySelectorAll('[data-sf-search]').forEach((row) => {
          row.style.display = (!q || row.dataset.sfSearch.includes(q)) ? 'flex' : 'none';
        });
      });
    }
    if (sfListEl) {
      sfListEl.addEventListener('change', updateSfSelCount);
      sfListEl.addEventListener('input', (e) => {
        const inp = e.target.closest('[data-sf-link]');
        if (!inp) return;
        const prev = sfListEl.querySelector(`[data-sf-link-prev="${inp.dataset.sfLink}"]`);
        if (prev) prev.textContent = inp.value.trim() || inp.dataset.sfDefaultDest || '';
      });
    }

    const save = async (status) => {
      const pickedIds = Array.from($('modalBody').querySelectorAll('[data-sf-prod]:checked')).map((el) => el.dataset.sfProd);
      const collectedItemLinks = {};
      for (const inp of $('modalBody').querySelectorAll('[data-sf-link]')) {
        const val = inp.value.trim();
        if (!val) continue;
        if (/^\s*javascript:/i.test(val)) {
          toast('Invalid Item Link detected (javascript: URLs are not allowed).', 'error');
          return;
        }
        if (!/^(#|\/|\?|https?:\/\/)/i.test(val)) {
          toast(`Item Link "${val}" must start with #, /, ?, http://, or https://`, 'error');
          return;
        }
        collectedItemLinks[String(inp.dataset.sfLink)] = val;
      }
      const mode = $('sfMode').value;
      const payload = {
        device: sec.device,
        section_type: sec.section_type,
        title: $('sfTitle').value.trim(),
        subtitle: $('sfSub').value.trim(),
        display_order: isEdit ? (sec.display_order || 0) : totalCount,
        is_enabled: Boolean($('sfEnabled').checked),
        status,
        selection_mode: mode,
        rule_config: {
          max_price: Number($('sfMaxPrice').value) || null,
          audience: $('sfAudience').value.trim() || null,
          category: $('sfCatRule').value.trim() || null,
          item_links: collectedItemLinks,
        },
        manual_product_ids: mode === 'manual' ? pickedIds : [],
        pinned_product_ids: mode === 'hybrid' ? pickedIds : [],
        presentation_style: $('sfStyle').value,
        product_limit: Math.max(1, Math.min(48, Number($('sfLimit').value) || 8)),
        bg_color: $('sfBg').value.trim(),
        spacing: $('sfSpacing').value,
        banner_image_url: $('sfBannerUrl').value.trim() || null,
        cta_text: $('sfCtaText').value.trim(),
        cta_url: $('sfCtaUrl').value.trim(),
      };
      const res = isEdit
        ? await sb.from('storefront_sections').update(payload).eq('id', sec.id)
        : await sb.from('storefront_sections').insert(payload);
      if (res.error) { toast(`Save failed: ${res.error.message}`, 'error'); return; }
      closeModal();
      toast(status === 'published' ? 'Section published live!' : 'Section saved as draft.', 'success');
      renderStorefrontDesignerTab();
    };
    $('sfSaveDraftBtn').onclick = () => save('draft');
    $('sfSavePubBtn').onclick = () => save('published');
  }

  // --------------------------------------------------------------------------
  // COMBO SALE ENGINE MANAGER
  // --------------------------------------------------------------------------
  async function renderCombosTab() {
    const [{ data: combos, error: cErr }, { data: prods }] = await Promise.all([
      sb.from('combos').select('*, combo_items(*)').order('display_priority', { ascending: false }).order('created_at', { ascending: false }),
      sb.from('products').select('id, name, sku, status, regular_price_paise, sale_price_paise, total_stock, product_images(image_url, is_primary)').order('name'),
    ]);

    if (cErr) {
      $('content').innerHTML = `<div class="config-banner"><strong>Database Setup Required:</strong> Run <code>20261224000006_velora_commerce_engine.sql</code> in Supabase SQL Editor.<br><span style="font-size:0.8rem;">${esc(cErr.message)}</span></div>`;
      return;
    }

    const list = combos || [];
    const allProds = prods || [];
    const prodMap = new Map(allProds.map((p) => [String(p.id), p]));

    $('content').innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Total Combos</div><div class="kpi-val">${list.length}</div></div>
        <div class="kpi-card"><div class="kpi-label">Published</div><div class="kpi-val">${list.filter((c) => c.status === 'published' && c.is_active).length}</div></div>
        <div class="kpi-card"><div class="kpi-label">Desktop Enabled</div><div class="kpi-val">${list.filter((c) => c.show_desktop).length}</div></div>
        <div class="kpi-card"><div class="kpi-label">Mobile Enabled</div><div class="kpi-val">${list.filter((c) => c.show_mobile).length}</div></div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">Combo Sale Offers</div>
          <button type="button" id="addComboBtn" class="btn btn-primary btn-sm">+ Create Combo</button>
        </div>
        <div style="padding:18px;" class="combo-grid" id="comboGrid">
          ${list.length ? list.map((c) => {
            const items = (c.combo_items || []).map((ci) => ({ ...ci, prod: prodMap.get(String(ci.product_id)) })).filter((x) => x.prod);
            const allInStock = items.length > 0 && items.every((it) => it.prod.status === 'published' && (it.prod.total_stock || 0) >= (it.required_qty || 1));
            return `
              <div class="combo-card">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                  <div>
                    <strong style="font-size:1rem;">${esc(c.name)}</strong><br />
                    <span style="font-size:0.74rem;color:var(--text-muted);">${esc(c.audience)} · ${esc(c.category)} · Priority ${c.display_priority || 0}</span>
                  </div>
                  ${statusBadge(c.status)}
                </div>
                <div class="combo-thumb-row">
                  ${items.map((it) => {
                    const im = (it.prod.product_images || []).find((i) => i.is_primary)?.image_url || (it.prod.product_images || [])[0]?.image_url || '';
                    return im ? `<img src="${esc(im)}" alt="${esc(it.prod.name)}" title="${esc(it.prod.name)}" />` : `<div style="width:48px;height:60px;background:var(--bg-pedestal);display:flex;align-items:center;justify-content:center;font-size:0.65rem;">${esc(it.prod.name.slice(0, 4))}</div>`;
                  }).join('')}
                  <span style="font-size:0.78rem;color:var(--text-secondary);">${items.length} product(s)</span>
                </div>
                <div style="font-size:0.86rem;">
                  <strong>${inr(c.combo_price_paise)}</strong>
                  <span style="text-decoration:line-through;color:var(--text-muted);margin-left:6px;">${inr(c.regular_total_paise)}</span>
                  <span class="badge badge-ok" style="margin-left:6px;">${c.discount_type === 'percent' ? `${c.discount_value}% OFF` : `₹${c.discount_value} OFF`}</span>
                </div>
                <div style="font-size:0.75rem;color:var(--text-muted);">
                  ${allInStock ? '<span style="color:var(--ok);">● All items in stock</span>' : '<span style="color:var(--err);">● Item unavailable / low stock</span>'}
                  · Desktop: ${c.show_desktop ? 'Yes' : 'No'} · Mobile: ${c.show_mobile ? 'Yes' : 'No'}
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:auto;">
                  <button type="button" class="btn btn-outline btn-sm" data-edit-combo="${esc(c.id)}">Edit</button>
                  <button type="button" class="btn btn-danger btn-sm" data-del-combo="${esc(c.id)}">Delete</button>
                </div>
              </div>`;
          }).join('') : '<div class="empty-box" style="grid-column:1/-1;">No combo offers created yet. Click <strong>“+ Create Combo”</strong> to bundle existing products.</div>'}
        </div>
      </div>
    `;

    $('addComboBtn').onclick = () => openComboEditorModal(null, allProds);
    $('comboGrid').querySelectorAll('[data-edit-combo]').forEach((b) => {
      b.onclick = () => openComboEditorModal(list.find((x) => x.id === b.dataset.editCombo), allProds);
    });
    $('comboGrid').querySelectorAll('[data-del-combo]').forEach((b) => {
      b.onclick = async () => {
        const c = list.find((x) => x.id === b.dataset.delCombo);
        if (!c || !confirm(`Permanently delete combo "${c.name}"? Individual products will remain untouched.`)) return;
        const { error } = await sb.from('combos').delete().eq('id', c.id);
        if (error) { toast(error.message, 'error'); return; }
        toast(`Combo "${c.name}" deleted.`, 'success');
        renderCombosTab();
      };
    });
  }

  function openComboEditorModal(combo, allProds) {
    const isEdit = Boolean(combo?.id);
    const chosenMap = {};
    const orderMap = {};
    (combo?.combo_items || []).forEach((ci, idx) => {
      chosenMap[String(ci.product_id)] = Number(ci.required_qty) || 1;
      orderMap[String(ci.product_id)] = Number.isFinite(Number(ci.display_order)) ? Number(ci.display_order) + 1 : (idx + 1);
    });

    openModal(isEdit ? `Edit Combo · ${combo.name}` : 'Create Combo Offer', `
      <div class="grid-2">
        <div class="field"><label>Combo Name</label><input id="cbName" class="input" value="${esc(combo?.name || '')}" placeholder="e.g. Shirt + Pant Classic Combo" /></div>
        <div class="field"><label>Slug</label><input id="cbSlug" class="input" value="${esc(combo?.slug || '')}" placeholder="shirt-pant-classic-combo" /></div>
      </div>
      <div class="grid-2">
        <div class="field"><label>Description</label><textarea id="cbDesc" class="textarea" rows="2">${esc(combo?.description || '')}</textarea></div>
        <div class="field"><label>Combo Cover Image URL (Optional)</label><input id="cbCoverUrl" class="input" value="${esc(combo?.banner_url || combo?.cover_image_url || '')}" placeholder="https://... (uses 1st product image if blank)" /></div>
      </div>
      <div class="grid-3">
        <div class="field">
          <label>Audience</label>
          <select id="cbAudience" class="select">
            <option value="unisex" ${(combo?.audience || 'unisex') === 'unisex' ? 'selected' : ''}>All / Unisex</option>
            <option value="men" ${combo?.audience === 'men' ? 'selected' : ''}>Men</option>
            <option value="women" ${combo?.audience === 'women' ? 'selected' : ''}>Women</option>
            <option value="boys" ${combo?.audience === 'boys' ? 'selected' : ''}>Boys</option>
            <option value="girls" ${combo?.audience === 'girls' ? 'selected' : ''}>Girls</option>
          </select>
        </div>
        <div class="field"><label>Category</label><input id="cbCat" class="input" value="${esc(combo?.category || 'general')}" placeholder="shirts-pants" /></div>
        <div class="field"><label>Display Priority</label><input id="cbPrio" type="number" class="input" value="${combo?.display_priority ?? 0}" /></div>
      </div>
      <div class="field"><label>Search Tags (comma separated)</label><input id="cbTags" class="input" value="${esc((combo?.search_tags || []).join(', '))}" placeholder="shirt, pant, formal, combo" /></div>
      <div class="field">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
          <label style="margin:0;">Select Products for this Combo (<span id="cbProdSelectedCount">${Object.keys(chosenMap).length}</span> selected)</label>
          <input id="cbProdSearch" type="search" class="input" placeholder="Search by name or SKU…" style="max-width:260px;padding:6px 10px;font-size:0.82rem;" />
        </div>
        <div class="combo-pick-list" id="cbProdList">
          ${allProds.map((p) => {
            const unitPaise = (p.sale_price_paise > 0 && p.sale_price_paise < p.regular_price_paise) ? p.sale_price_paise : p.regular_price_paise;
            const checked = Boolean(chosenMap[String(p.id)]);
            const thumb = (p.product_images || []).find((i) => i.is_primary)?.image_url || (p.product_images || [])[0]?.image_url || '';
            const searchTxt = `${p.name || ''} ${p.sku || ''} ${p.id || ''}`.toLowerCase();
            return `
              <div class="combo-pick-row" data-cb-search="${esc(searchTxt)}" style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                <label style="display:flex;align-items:center;gap:10px;cursor:pointer;margin:0;min-width:0;flex:1;">
                  <input type="checkbox" data-cb-prod="${esc(p.id)}" data-unit-paise="${unitPaise}" ${checked ? 'checked' : ''} />
                  ${thumb
                    ? `<img src="${esc(thumb)}" alt="${esc(p.name)}" style="width:36px;height:46px;object-fit:cover;border-radius:6px;border:1px solid var(--border);flex:0 0 auto;" loading="lazy" />`
                    : `<span style="width:36px;height:46px;border-radius:6px;background:var(--bg-pedestal);display:flex;align-items:center;justify-content:center;font-size:0.6rem;color:var(--text-muted);flex:0 0 auto;">No img</span>`}
                  <span style="min-width:0;"><strong>${esc(p.name)}</strong><br /><code style="font-size:0.72rem;">${esc(p.sku || '')}</code> · ${inr(unitPaise)} · Stock: ${p.total_stock || 0}</span>
                </label>
                <div style="display:flex;align-items:center;gap:6px;flex:0 0 auto;">
                  <input type="number" min="1" max="99" value="${orderMap[String(p.id)] || 1}" data-cb-order="${esc(p.id)}" title="Display Order" placeholder="#" class="input" style="width:52px;padding:4px 6px;" />
                  <input type="number" min="1" max="10" value="${chosenMap[String(p.id)] || 1}" data-cb-qty="${esc(p.id)}" title="Qty" class="input" style="width:56px;padding:4px 6px;" />
                </div>
              </div>`;
          }).join('')}
        </div>
      </div>
      <div class="grid-3">
        <div class="field">
          <label>Discount Type</label>
          <select id="cbDiscType" class="select">
            <option value="percent" ${(combo?.discount_type || 'percent') === 'percent' ? 'selected' : ''}>Percentage (%)</option>
            <option value="fixed" ${combo?.discount_type === 'fixed' ? 'selected' : ''}>Fixed Amount (₹)</option>
          </select>
        </div>
        <div class="field"><label>Discount Value</label><input id="cbDiscVal" type="number" min="0" step="0.01" class="input" value="${combo?.discount_value ?? 15}" /></div>
        <div class="field"><label>End Date (Optional)</label><input id="cbEnd" type="datetime-local" class="input" value="${toDatetimeLocal(combo?.ends_at)}" /></div>
      </div>
      <div class="combo-price-summary" id="cbPriceSummary">Select products above to calculate combo pricing.</div>
      <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:12px;font-size:0.84rem;">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input id="cbDesk" type="checkbox" ${combo ? (combo.show_desktop ? 'checked' : '') : 'checked'} /> Show on Desktop</label>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input id="cbMob" type="checkbox" ${combo ? (combo.show_mobile ? 'checked' : '') : 'checked'} /> Show on Mobile</label>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input id="cbActive" type="checkbox" ${combo ? (combo.is_active ? 'checked' : '') : 'checked'} /> Active</label>
      </div>
    `, `
      <button type="button" class="btn btn-outline" id="mCancelBtn">Cancel</button>
      <button type="button" class="btn btn-outline" id="cbSaveDraft">Save Draft</button>
      <button type="button" class="btn btn-primary" id="cbSavePub">Publish Combo</button>
    `);

    const calcPricing = () => {
      let regPaise = 0;
      const items = [];
      $('cbProdList').querySelectorAll('[data-cb-prod]:checked').forEach((chk, idx) => {
        const pid = chk.dataset.cbProd;
        const unit = Number(chk.dataset.unitPaise) || 0;
        const qty = Math.max(1, Number($('cbProdList').querySelector(`[data-cb-qty="${pid}"]`)?.value) || 1);
        const ord = Math.max(1, Number($('cbProdList').querySelector(`[data-cb-order="${pid}"]`)?.value) || (idx + 1));
        regPaise += unit * qty;
        items.push({ product_id: pid, required_qty: qty, display_order: ord - 1 });
      });
      items.sort((a, b) => a.display_order - b.display_order);
      items.forEach((it, i) => { it.display_order = i; });
      const dt = $('cbDiscType').value;
      const dv = Math.max(0, Number($('cbDiscVal').value) || 0);
      const finalPaise = dt === 'percent'
        ? Math.max(0, Math.round(regPaise * (1 - Math.min(95, dv) / 100)))
        : Math.max(0, regPaise - Math.round(dv * 100));
      const savePaise = Math.max(0, regPaise - finalPaise);
      $('cbPriceSummary').innerHTML = `
        <span>Regular Combined: <strong>${inr(regPaise)}</strong></span>
        <span>Savings: <strong style="color:var(--ok);">${inr(savePaise)}</strong></span>
        <span>Final Combo Price: <strong style="font-size:1.05rem;">${inr(finalPaise)}</strong></span>
      `;
      return { items, regPaise, finalPaise };
    };

    const cbSearchEl = $('cbProdSearch');
    if (cbSearchEl) {
      cbSearchEl.addEventListener('input', () => {
        const q = cbSearchEl.value.trim().toLowerCase();
        $('cbProdList').querySelectorAll('[data-cb-search]').forEach((row) => {
          row.style.display = (!q || row.dataset.cbSearch.includes(q)) ? 'flex' : 'none';
        });
      });
    }
    const updateCbSelCount = () => {
      const c = $('cbProdList').querySelectorAll('[data-cb-prod]:checked').length;
      const lbl = $('cbProdSelectedCount');
      if (lbl) lbl.textContent = String(c);
    };
    $('cbProdList').addEventListener('change', () => { updateCbSelCount(); calcPricing(); });
    $('cbProdList').addEventListener('input', calcPricing);
    $('cbDiscType').addEventListener('change', calcPricing);
    $('cbDiscVal').addEventListener('input', calcPricing);
    if (!isEdit) {
      $('cbName').addEventListener('input', () => {
        if (!$('cbSlug').dataset.touched) {
          $('cbSlug').value = $('cbName').value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        }
      });
      $('cbSlug').addEventListener('input', () => { $('cbSlug').dataset.touched = '1'; });
    }
    calcPricing();

    const saveCombo = async (status) => {
      const name = $('cbName').value.trim();
      const slug = $('cbSlug').value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      const { items, regPaise, finalPaise } = calcPricing();
      if (!name || !slug) { toast('Combo name and slug are required.', 'error'); return; }
      if (items.length < 2) { toast('Select at least 2 products to create a combo.', 'error'); return; }
      if (finalPaise > regPaise) { toast('Combo price cannot be higher than the combined individual MRP.', 'error'); return; }

      const payload = {
        name, slug,
        description: $('cbDesc').value.trim(),
        audience: $('cbAudience').value,
        category: $('cbCat').value.trim() || 'general',
        display_priority: Number($('cbPrio').value) || 0,
        search_tags: $('cbTags').value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
        discount_type: $('cbDiscType').value,
        discount_value: Math.max(0, Number($('cbDiscVal').value) || 0),
        regular_total_paise: regPaise,
        combo_price_paise: finalPaise,
        show_desktop: Boolean($('cbDesk').checked),
        show_mobile: Boolean($('cbMob').checked),
        is_active: Boolean($('cbActive').checked),
        ends_at: $('cbEnd').value ? new Date($('cbEnd').value).toISOString() : null,
        status,
      };

      const res = isEdit
        ? await sb.from('combos').update(payload).eq('id', combo.id).select().single()
        : await sb.from('combos').insert(payload).select().single();
      if (res.error) { toast(`Save failed: ${res.error.message}`, 'error'); return; }

      const comboId = res.data.id;
      await sb.from('combo_items').delete().eq('combo_id', comboId);
      const { error: itemErr } = await sb.from('combo_items').insert(items.map((it) => ({ ...it, combo_id: comboId })));
      if (itemErr) { toast(`Combo saved but items failed: ${itemErr.message}`, 'error'); return; }

      closeModal();
      toast(status === 'published' ? `Combo "${name}" published live!` : `Combo "${name}" saved as draft.`, 'success');
      renderCombosTab();
    };

    $('cbSaveDraft').onclick = () => saveCombo('draft');
    $('cbSavePub').onclick = () => saveCombo('published');
  }

})();