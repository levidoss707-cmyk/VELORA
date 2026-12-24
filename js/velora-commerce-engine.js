/* ============================================================================
 * VÉLORA — Central Commerce Engine (v1.0)
 * One central engine powering two completely independent storefronts:
 *   - Desktop Storefront (wide editorial sections, carousels, search overlay)
 *   - Mobile Storefront  (touch-first sections, swipe carousels, combo cards)
 * Zero fake products, zero fake ratings/reviews/sales/views.
 * All data originates from the live Supabase catalogue & admin configs.
 * ============================================================================ */
(function () {
  'use strict';

  const RECENT_VIEWS_KEY = 'velora_recent_views_v1';
  const RECENT_SEARCH_KEY = 'velora_recent_searches_v1';
  const SESSION_ID_KEY = 'velora_session_id_v1';

  const engineState = {
    initialized: false,
    sections: { desktop: [], mobile: [] },
    combos: [],
    fetchedProducts: [],
    synonyms: {},
    comboNavIdx: { desktop: 0, mobile: 0 },
    lastSearchResult: null,
    realtimeChannel: null,
    searchReqSeq: 0,
    lifecycleState: 'COLD_START',
    lifecycleHistory: ['COLD_START'],
    lifecycleListeners: [],
    loadPromise: null,
    queryCache: new Map(),
  };

  function setLifecycleState(next) {
    if (engineState.lifecycleState === next) return;
    engineState.lifecycleState = next;
    engineState.lifecycleHistory.push(next);
    engineState.lifecycleListeners.forEach((cb) => {
      try { cb(next, engineState.lifecycleHistory.slice()); } catch {}
    });
    try {
      window.dispatchEvent(new CustomEvent('velora:lifecycle', { detail: { state: next, history: engineState.lifecycleHistory.slice() } }));
    } catch {}
  }

  function invalidateCache(scope) {
    if (!scope || scope === 'all') {
      engineState.queryCache.clear();
      return;
    }
    for (const k of Array.from(engineState.queryCache.keys())) {
      if (k.startsWith(scope + ':')) engineState.queryCache.delete(k);
    }
  }

  const BUILTIN_SYNONYMS = {
    shirt: ['shirts', 'overshirt', 'button-down', 'buttondown'],
    't-shirt': ['tee', 'tees', 'tshirt', 'tshirts', 't shirt', 'polo'],
    pant: ['pants', 'trouser', 'trousers', 'chino', 'chinos', 'slack', 'slacks', 'bottomwear'],
    jeans: ['denim', 'jean'],
    hoodie: ['hoodies', 'sweatshirt'],
    boys: ['boy', 'kids', 'kid', 'junior', 'child', 'children'],
    girls: ['girl'],
    men: ['man', 'mens', "men's", 'male', 'gents'],
    women: ['woman', 'womens', "women's", 'female', 'ladies'],
    casual: ['everyday', 'relaxed', 'weekend'],
    formal: ['office', 'business', 'workwear', 'dress'],
    combo: ['combos', 'bundle', 'bundles', 'set', 'pair', 'pack', 'outfit', 'kootu', 'காம்போ'],
    sattai_alias: [],
  };
  BUILTIN_SYNONYMS.shirt.push('sattai', 'satta', 'சட்டை');
  BUILTIN_SYNONYMS['t-shirt'].push('டீஷர்ட்');
  BUILTIN_SYNONYMS.pant.push('kaal sattai', 'பேண்ட்', 'காற்சட்டை');
  BUILTIN_SYNONYMS.boys.push('siruvar', 'paiyan', 'பையன்', 'சிறுவர்');
  BUILTIN_SYNONYMS.men.push('aangal', 'ஆண்கள்');
  BUILTIN_SYNONYMS.women.push('pengal', 'பெண்கள்');
  delete BUILTIN_SYNONYMS.sattai_alias;

  const COLOR_WORDS = [
    'black', 'white', 'navy', 'blue', 'sky', 'green', 'olive', 'sage', 'beige',
    'cream', 'ivory', 'off-white', 'brown', 'tan', 'khaki', 'grey', 'gray',
    'charcoal', 'maroon', 'red', 'crimson', 'burgundy', 'pink', 'yellow', 'mustard', 'rust',
  ];
  const SIZE_WORDS = ['xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl', '28', '30', '32', '34', '36', '38', '40', '42', '44'];
  const FABRIC_WORDS = ['linen', 'cotton', 'oxford', 'poplin', 'twill', 'denim', 'satin', 'silk', 'rayon', 'viscose', 'polyester', 'wool', 'flannel', 'jersey', 'seersucker'];
  const OCCASION_WORDS = ['formal', 'casual', 'office', 'party', 'wedding', 'festive', 'weekend', 'summer', 'winter', 'everyday', 'travel'];
  const TYPE_CANON = ['shirt', 't-shirt', 'pant', 'jeans', 'hoodie', 'kurta', 'jacket', 'shorts', 'overshirt'];

  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inr = (rupees) => '₹' + Math.round(Number(rupees) || 0).toLocaleString('en-IN');

  function getSessionId() {
    try {
      let id = localStorage.getItem(SESSION_ID_KEY);
      if (!id) {
        id = 'vs_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
        localStorage.setItem(SESSION_ID_KEY, id);
      }
      return id;
    } catch { return null; }
  }

  function getSupabaseClient() {
    try {
      const direct = window.VeloraBackend?.getClient?.();
      if (direct) return direct;
      const st = window.VeloraBackend?.getState?.();
      if (st?.client) return st.client;
      if (window.__veloraSupabaseClient) return window.__veloraSupabaseClient;
      const cfg = window.VELORA_CONFIG;
      if (cfg?.SUPABASE_URL && cfg?.SUPABASE_ANON_KEY && window.supabase?.createClient) {
        window.__veloraSupabaseClient = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
        return window.__veloraSupabaseClient;
      }
    } catch {}
    return null;
  }

  function getLiveProducts() {
    const syncProds = window.VeloraStorefrontSync?.getProducts?.();
    if (Array.isArray(syncProds) && syncProds.length) return syncProds;
    const beProds = window.VeloraBackend?.getState?.()?.products;
    if (Array.isArray(beProds) && beProds.length) return beProds;
    if (Array.isArray(engineState.fetchedProducts) && engineState.fetchedProducts.length) return engineState.fetchedProducts;
    return [];
  }

  function getLiveCategories() {
    return window.VeloraBackend?.getCategories?.() || window.VeloraStorefrontSync?.getCategories?.() || [];
  }

  function normPrice(p) {
    const sale = Number(p.sale_price ?? (p.sale_price_paise ? p.sale_price_paise / 100 : 0)) || 0;
    const reg = Number(p.regular_price ?? p.mrp ?? (p.regular_price_paise ? p.regular_price_paise / 100 : 0)) || Number(p.price) || 0;
    const price = (sale > 0 && sale < reg) ? sale : (Number(p.price) || reg || 0);
    const mrp = reg > price ? reg : price;
    const offPct = mrp > price && mrp > 0 ? Math.round(((mrp - price) / mrp) * 100) : 0;
    return { price, mrp, offPct, hasDiscount: offPct > 0 };
  }

  function prodImg(p) {
    if (!p) return '';
    if (Array.isArray(p.product_images) && p.product_images.length) {
      const sorted = p.product_images.slice().sort((a, b) => {
        if (Boolean(b.is_primary) !== Boolean(a.is_primary)) return b.is_primary ? 1 : -1;
        return (Number(a.position) || 0) - (Number(b.position) || 0);
      });
      const hit = sorted.find((im) => im && (im.image_url || im.url));
      if (hit) return hit.image_url || hit.url;
    }
    if (Array.isArray(p.images) && p.images.length) {
      const first = p.images[0];
      if (typeof first === 'string' && first) return first;
      if (first && (first.image_url || first.url || first.src)) return first.image_url || first.url || first.src;
    }
    if (typeof p.image_url === 'string' && p.image_url) return p.image_url;
    if (typeof p.thumbnail_url === 'string' && p.thumbnail_url) return p.thumbnail_url;
    if (typeof p.cover_image === 'string' && p.cover_image) return p.cover_image;
    if (typeof p.img === 'string' && p.img) return p.img;
    if (typeof p.image === 'string' && p.image) return p.image;
    // Try lookup in fetchedProducts if p came from a lightweight object without images
    const fp = (engineState.fetchedProducts || []).find((x) => String(x.id) === String(p.id));
    if (fp && fp !== p) return prodImg(fp);
    return '';
  }

  function getProdSizes(p) {
    if (!p) return [];
    const vars = Array.isArray(p.product_variants) ? p.product_variants : (Array.isArray(p.variants) ? p.variants : []);
    if (vars.length) {
      const bySize = new Map();
      vars.forEach((v) => {
        const sz = String(v.size || '').trim();
        if (!sz) return;
        const qty = Number(v.stock_qty ?? v.stock ?? 0);
        if (!bySize.has(sz) || qty > bySize.get(sz).stock) {
          bySize.set(sz, { size: sz, stock: Math.max(0, qty), color: v.color_name || v.color || '' });
        }
      });
      if (bySize.size) return Array.from(bySize.values());
    }
    if (Array.isArray(p.sizes) && p.sizes.length) {
      return p.sizes.map((s) => ({ size: String(s), stock: Number(p.stockBySize?.[s] ?? p.total_stock ?? 10) || 0, color: '' }));
    }
    return [{ size: 'Free Size', stock: Number(p.total_stock ?? 1) || 1, color: '' }];
  }

  function prodTextBlob(p) {
    const cats = getLiveCategories();
    const cat = cats.find((c) => String(c.id) === String(p.category_id));
    const parts = [
      p.name, p.sku, p.slug, p.description, p.brand,
      p.category, p.subcategory, cat?.name, cat?.slug,
      p.product_type, p.type, p.target_audience, p.gender, p.age_group,
      p.fabric, p.material, p.pattern, p.fit, p.style, p.occasion, p.season,
      Array.isArray(p.tags) ? p.tags.join(' ') : '',
      Array.isArray(p.search_keywords) ? p.search_keywords.join(' ') : '',
      Array.isArray(p.colors) ? p.colors.map((c) => (typeof c === 'string' ? c : c.name || c.color_name || '')).join(' ') : '',
    ];
    return parts.filter(Boolean).join(' ').toLowerCase();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        dp[i][j] = a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
      }
    }
    return dp[m][n];
  }

  function canonicalToken(tok) {
    const t = String(tok || '').toLowerCase().trim();
    if (!t) return '';
    const allSyn = { ...BUILTIN_SYNONYMS, ...engineState.synonyms };
    for (const [canon, list] of Object.entries(allSyn)) {
      if (t === canon || (Array.isArray(list) && list.includes(t))) return canon;
    }
    // Simple singularization
    if (t.length > 4 && t.endsWith('s') && !t.endsWith('ss')) {
      const sing = t.slice(0, -1);
      for (const [canon, list] of Object.entries(allSyn)) {
        if (sing === canon || (Array.isArray(list) && list.includes(sing))) return canon;
      }
    }
    return t;
  }

  // --------------------------------------------------------------------------
  // 1. INTELLIGENT STRUCTURED SEARCH ENGINE
  // --------------------------------------------------------------------------
  function parseQuery(rawQuery) {
    const raw = String(rawQuery || '').trim();
    const q = raw.toLowerCase();
    const parsed = {
      raw,
      normalized: q,
      productTypes: [],
      audience: [],
      minPrice: null,
      maxPrice: null,
      priceScope: 'per_item',
      colors: [],
      sizes: [],
      fabrics: [],
      occasions: [],
      minDiscount: null,
      wantsCombo: false,
      inStockOnly: false,
      keywords: [],
    };
    if (!q) return parsed;

    // Price limits: "under ₹500", "below 1000", "less than 800", "max 999"
    const underMatch = q.match(/(?:under|below|less\s+than|upto|up\s+to|max|<=?)\s*(?:rs\.?|inr|₹)?\s*(\d{2,6})/i);
    if (underMatch) parsed.maxPrice = Number(underMatch[1]);
    const overMatch = q.match(/(?:above|over|more\s+than|min|>=?)\s*(?:rs\.?|inr|₹)?\s*(\d{2,6})/i);
    if (overMatch) parsed.minPrice = Number(overMatch[1]);
    const betweenMatch = q.match(/(?:between|from)\s*(?:rs\.?|inr|₹)?\s*(\d{2,6})\s*(?:to|and|-)\s*(?:rs\.?|inr|₹)?\s*(\d{2,6})/i);
    if (betweenMatch) {
      parsed.minPrice = Number(betweenMatch[1]);
      parsed.maxPrice = Number(betweenMatch[2]);
    }

    // Discount intent: "30% discount", "20% off", "min 40% off"
    const discMatch = q.match(/(\d{1,2})\s*%\s*(?:off|discount|less)?/i);
    if (discMatch) parsed.minDiscount = Number(discMatch[1]);
    else if (/\b(deal|deals|offer|offers|sale|discount|discounted|salugai)\b|தள்ளுபடி/i.test(q)) parsed.minDiscount = 1;

    // Size intent: "size L", "size 32", standalone "xl"/"xxl"
    const sizeMatch = q.match(/\bsize\s+([a-z0-9]{1,4})\b/i);
    if (sizeMatch && SIZE_WORDS.includes(sizeMatch[1].toLowerCase())) {
      parsed.sizes.push(sizeMatch[1].toLowerCase());
    }

    // Combo intent
    if (/\b(combo|combos|bundle|bundles|pair|set|pack|outfit)\b/i.test(q)) parsed.wantsCombo = true;

    // Stock intent
    if (/\b(in\s*stock|available)\b/i.test(q)) parsed.inStockOnly = true;

    // Token scan
    const stopWords = new Set(['for', 'and', 'with', 'the', 'a', 'an', 'in', 'of', 'on', 'to', 'under', 'below', 'above', 'over', 'size', 'rs', 'inr', 'off', 'discount', 'between', 'from', 'clothing', 'clothes', 'wear', 'show', 'me', 'find', 'buy', 'shop']);
    const tokens = q.replace(/[₹,?!]/g, ' ').split(/\s+/).filter(Boolean);

    tokens.forEach((tok) => {
      if (/^\d+$/.test(tok)) return;
      const canon = canonicalToken(tok);
      if (TYPE_CANON.includes(canon) && !parsed.productTypes.includes(canon)) {
        parsed.productTypes.push(canon);
      } else if (['men', 'women', 'boys', 'girls'].includes(canon) && !parsed.audience.includes(canon)) {
        parsed.audience.push(canon);
      } else if (COLOR_WORDS.includes(tok) && !parsed.colors.includes(tok)) {
        parsed.colors.push(tok);
      } else if (FABRIC_WORDS.includes(tok) && !parsed.fabrics.includes(tok)) {
        parsed.fabrics.push(tok);
      } else if (OCCASION_WORDS.includes(canon) && !parsed.occasions.includes(canon)) {
        parsed.occasions.push(canon);
      } else if (SIZE_WORDS.includes(tok) && tok.length >= 2 && !parsed.sizes.includes(tok)) {
        parsed.sizes.push(tok);
      } else if (!stopWords.has(tok) && tok.length > 1) {
        // Fuzzy match against known product types if typo
        const nearType = TYPE_CANON.find((ct) => Math.abs(ct.length - tok.length) <= 2 && levenshtein(tok, ct) <= 1);
        if (nearType && !parsed.productTypes.includes(nearType)) parsed.productTypes.push(nearType);
        else if (!parsed.keywords.includes(tok)) parsed.keywords.push(tok);
      }
    });

    if (parsed.productTypes.length >= 2 && parsed.maxPrice) {
      parsed.priceScope = 'ambiguous_multi_item';
    }
    return parsed;
  }

  function productMatchesColor(p, color) {
    const blob = prodTextBlob(p);
    return blob.includes(color);
  }

  function productMatchesSize(p, size) {
    const sUp = size.toUpperCase();
    const vars = Array.isArray(p.product_variants) ? p.product_variants : (Array.isArray(p.variants) ? p.variants : []);
    if (vars.length) {
      return vars.some((v) => String(v.size || '').toUpperCase() === sUp && Number(v.stock_qty ?? v.stock ?? 1) > 0);
    }
    const sizes = Array.isArray(p.sizes) ? p.sizes : [];
    if (sizes.length) return sizes.some((s) => String(s).toUpperCase() === sUp);
    return true;
  }

  function productMatchesType(p, typeCanon) {
    const blob = prodTextBlob(p);
    const syns = [typeCanon, ...(BUILTIN_SYNONYMS[typeCanon] || []), ...(engineState.synonyms[typeCanon] || [])];
    return syns.some((s) => blob.includes(s));
  }

  function productMatchesAudience(p, aud) {
    const blob = [p.target_audience, p.gender, p.age_group, p.category, p.name, p.description].filter(Boolean).join(' ').toLowerCase();
    const syns = [aud, ...(BUILTIN_SYNONYMS[aud] || []), ...(engineState.synonyms[aud] || [])];
    return syns.some((s) => blob.includes(s));
  }

  function search(rawQuery, products, combos, opts = {}) {
    const allProds = Array.isArray(products) ? products : getLiveProducts();
    const allCombos = Array.isArray(combos) ? combos : engineState.combos;
    const parsed = parseQuery(rawQuery);
    const filters = opts.filters || {};
    const sortBy = opts.sort || 'relevance';

    const effMinPrice = filters.minPrice != null ? Number(filters.minPrice) : parsed.minPrice;
    const effMaxPrice = filters.maxPrice != null ? Number(filters.maxPrice) : parsed.maxPrice;
    const effMinDisc = filters.minDiscount != null ? Number(filters.minDiscount) : parsed.minDiscount;
    const effInStock = Boolean(filters.inStockOnly || parsed.inStockOnly);

    const scored = [];
    for (const p of allProds) {
      if (p.status && p.status !== 'published') continue;
      const { price, offPct } = normPrice(p);
      const blob = prodTextBlob(p);
      const stock = Number(p.total_stock ?? p.stock ?? 1);

      if (effInStock && stock <= 0) continue;
      if (effMinPrice != null && price < effMinPrice) continue;
      if (effMaxPrice != null && price > effMaxPrice) continue;
      if (effMinDisc != null && offPct < effMinDisc) continue;
      if (filters.category && !blob.includes(String(filters.category).toLowerCase())) continue;
      if (filters.fabric && !blob.includes(String(filters.fabric).toLowerCase())) continue;
      if (filters.color && !productMatchesColor(p, String(filters.color).toLowerCase())) continue;
      if (filters.size && !productMatchesSize(p, String(filters.size).toLowerCase())) continue;
      if (filters.audience && !productMatchesAudience(p, String(filters.audience).toLowerCase())) continue;

      let score = 0;
      let matched = true;

      if (parsed.audience.length) {
        if (parsed.audience.some((a) => productMatchesAudience(p, a))) score += 18;
        else matched = false;
      }
      if (parsed.colors.length) {
        if (parsed.colors.some((c) => productMatchesColor(p, c))) score += 14;
        else matched = false;
      }
      if (parsed.fabrics.length) {
        if (parsed.fabrics.some((f) => blob.includes(f))) score += 14;
        else matched = false;
      }
      if (parsed.occasions.length) {
        if (parsed.occasions.some((o) => blob.includes(o))) score += 10;
        else matched = false;
      }
      if (parsed.sizes.length) {
        if (parsed.sizes.some((s) => productMatchesSize(p, s))) score += 12;
        else matched = false;
      }
      if (parsed.productTypes.length) {
        const hitTypes = parsed.productTypes.filter((t) => productMatchesType(p, t));
        if (hitTypes.length) score += hitTypes.length * 25;
        else matched = false;
      }
      if (parsed.keywords.length) {
        let kwHits = 0;
        for (const kw of parsed.keywords) {
          if (blob.includes(kw)) {
            kwHits++;
            if (String(p.name || '').toLowerCase().includes(kw)) score += 16;
            else score += 8;
          } else {
            // light spelling tolerance against product name words
            const nameWords = String(p.name || '').toLowerCase().split(/\s+/);
            if (nameWords.some((nw) => nw.length > 3 && Math.abs(nw.length - kw.length) <= 1 && levenshtein(nw, kw) <= 1)) {
              kwHits++;
              score += 5;
            }
          }
        }
        if (kwHits === 0 && !parsed.productTypes.length && !parsed.colors.length && !parsed.fabrics.length && !parsed.audience.length && effMaxPrice == null && effMinDisc == null) {
          matched = false;
        }
      }
      if (!parsed.raw) score = Number(p.is_featured ? 10 : 0) + Number(p.view_count || 0) * 0.1;
      if (matched) scored.push({ product: p, score, price, offPct });
    }

    // Sort
    scored.sort((a, b) => {
      if (sortBy === 'price_asc') return a.price - b.price;
      if (sortBy === 'price_desc') return b.price - a.price;
      if (sortBy === 'discount') return b.offPct - a.offPct;
      if (sortBy === 'newest') return new Date(b.product.created_at || 0) - new Date(a.product.created_at || 0);
      if (sortBy === 'popularity') return (Number(b.product.view_count || 0)) - (Number(a.product.view_count || 0));
      if (sortBy === 'bestselling') return (Number(b.product.sales_count || 0)) - (Number(a.product.sales_count || 0));
      return b.score - a.score;
    });

    const results = scored.map((s) => s.product);

    // Multi-product grouping (e.g. "shirt and pant for boys")
    const multiGroups = {};
    if (parsed.productTypes.length >= 2) {
      parsed.productTypes.forEach((t) => {
        multiGroups[t] = results.filter((p) => productMatchesType(p, t));
      });
    }

    // Matching valid combos
    const matchingCombos = getMatchingCombos(rawQuery, parsed, allCombos, allProds, opts.device);

    // Build dynamic facets
    const facets = {
      fabrics: [...new Set(results.map((p) => p.fabric).filter(Boolean))],
      audiences: [...new Set(results.map((p) => p.target_audience).filter(Boolean))],
      totalDiscounted: results.filter((p) => normPrice(p).hasDiscount).length,
    };

    // Fire-and-forget analytics log for non-empty deliberate queries
    if (rawQuery && rawQuery.trim().length >= 2 && opts.logAnalytics !== false) {
      const sb = getSupabaseClient();
      if (sb) {
        sb.from('search_analytics').insert({
          query: rawQuery.trim(),
          parsed_intent: parsed,
          result_count: results.length,
          device: opts.device === 'mobile' ? 'mobile' : 'desktop',
        }).then(() => {}, () => {});
      }
    }

    const out = { parsed, products: results, matchingCombos, multiGroups, facets, totalCount: results.length };
    engineState.lastSearchResult = out;
    return out;
  }

  // --------------------------------------------------------------------------
  // 2. COMBO DISCOVERY, PRICING & AVAILABILITY VALIDATION
  // --------------------------------------------------------------------------
  function hydrateCombo(combo, allProducts) {
    const prodMap = new Map(allProducts.map((p) => [String(p.id), p]));
    const items = (combo.combo_items || [])
      .slice()
      .sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
      .map((ci) => {
        const prod = prodMap.get(String(ci.product_id));
        if (!prod) return null;
        const { price } = normPrice(prod);
        const stock = Number(prod.total_stock ?? prod.stock ?? 0);
        return {
          ...ci,
          product: prod,
          unitPrice: price,
          linePrice: price * (Number(ci.required_qty) || 1),
          inStock: prod.status === 'published' && stock >= (Number(ci.required_qty) || 1),
        };
      })
      .filter(Boolean);

    const maxPurchasable = items.length
      ? Math.min(...items.map((it) => {
          const stk = Number(it.product.total_stock ?? it.product.stock ?? 0);
          const req = Math.max(1, Number(it.required_qty) || 1);
          return it.product.status === 'published' ? Math.floor(stk / req) : 0;
        }))
      : 0;
    const allAvailable = items.length > 0 && maxPurchasable >= 1;
    const computedRegular = items.reduce((s, it) => s + (Number(it.linePrice) || 0), 0);
    const dbRegular = Number(combo.regular_total_paise) > 0 ? Math.round(Number(combo.regular_total_paise) / 100) : 0;
    const dbComboPrice = Number(combo.combo_price_paise) > 0 ? Math.round(Number(combo.combo_price_paise) / 100) : 0;
    const regularTotal = computedRegular > 0 ? computedRegular : dbRegular;

    let finalPrice = regularTotal;
    if (combo.discount_type === 'percent' && regularTotal > 0) {
      finalPrice = Math.max(0, Math.round(regularTotal * (1 - Math.min(95, Math.max(0, Number(combo.discount_value) || 0)) / 100)));
    } else if (combo.discount_type === 'fixed' && regularTotal > 0 && Number(combo.discount_value) > 0) {
      finalPrice = Math.max(0, regularTotal - Number(combo.discount_value));
    } else if (dbComboPrice > 0) {
      finalPrice = dbComboPrice;
    }
    if (finalPrice <= 0 && dbComboPrice > 0) finalPrice = dbComboPrice;

    const savings = Math.max(0, regularTotal - finalPrice);
    const offPct = regularTotal > 0 ? Math.round((savings / regularTotal) * 100) : 0;
    const firstItemImg = items.length ? prodImg(items[0].product) : '';
    const comboImage = String(combo.banner_url || combo.cover_image_url || combo.combo_image || combo.image_url || firstItemImg || '').trim();
    return {
      ...combo,
      items,
      allAvailable,
      maxPurchasable,
      regularTotal,
      finalPrice,
      savings,
      offPct,
      comboImage,
      combo_price: finalPrice,
      original_price: regularTotal,
      discount_amount: savings,
      discount_percentage: offPct,
      combo_image: comboImage,
    };
  }

  function getMatchingCombos(rawQuery, parsed, combos, products, device) {
    const nowMs = Date.now();
    const list = (combos || engineState.combos || [])
      .filter((c) => {
        if (!c || c.status !== 'published' || c.is_active === false) return false;
        if (device === 'desktop' && c.show_desktop === false) return false;
        if (device === 'mobile' && c.show_mobile === false) return false;
        if (c.starts_at && new Date(c.starts_at).getTime() > nowMs) return false;
        if (c.ends_at && new Date(c.ends_at).getTime() < nowMs) return false;
        return true;
      })
      .map((c) => hydrateCombo(c, products || getLiveProducts()))
      .filter((c) => c.allAvailable);

    const pObj = parsed || parseQuery(rawQuery);
    if (!pObj.raw) return list;

    const scored = [];
    for (const c of list) {
      const text = [
        c.name, c.description, c.category, c.audience,
        (c.search_tags || []).join(' '),
        c.items.map((it) => prodTextBlob(it.product)).join(' '),
      ].join(' ').toLowerCase();

      // Strict audience guard: e.g. "boys shirt" must not show adult-only combos
      if (pObj.audience.length) {
        const comboAud = String(c.audience || '').toLowerCase();
        const audOk = pObj.audience.some((a) => comboAud === a || text.includes(a) || comboAud === 'all');
        if (!audOk) continue;
      }

      let score = 0;
      if (pObj.wantsCombo) score += 20;
      if (pObj.productTypes.length) {
        const matchedTypes = pObj.productTypes.filter((t) => c.items.some((it) => productMatchesType(it.product, t)));
        if (matchedTypes.length === 0) continue;
        score += matchedTypes.length * 30;
        if (matchedTypes.length === pObj.productTypes.length) score += 25;
      }
      if (pObj.keywords.length) {
        const hits = pObj.keywords.filter((k) => text.includes(k)).length;
        if (hits === 0 && !pObj.productTypes.length && !pObj.wantsCombo) continue;
        score += hits * 10;
      }
      if (score > 0 || pObj.wantsCombo) {
        scored.push({ combo: c, score: score + (Number(c.display_priority) || 0) });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.map((s) => s.combo);
  }

  async function addComboToBag(comboId, selectedVariants = {}) {
    const allProds = getLiveProducts();
    const rawCombo = engineState.combos.find((c) => String(c.id) === String(comboId));
    if (!rawCombo) throw new Error('Combo not found.');
    const combo = hydrateCombo(rawCombo, allProds);
    if (!combo.allAvailable) throw new Error('One or more items in this combo are currently out of stock.');
    if (!Number.isFinite(combo.finalPrice) || combo.finalPrice <= 0) {
      throw new Error(`Combo "${combo.name}" has an invalid selling price. Please update it in Admin → Combo Manager.`);
    }

    // Revalidate against server RPC if available
    const sb = getSupabaseClient();
    if (sb) {
      try {
        const { data: srv, error } = await sb.rpc('validate_combo_for_cart', { p_combo_id: comboId });
        if (!error && srv && srv.valid === false) {
          throw new Error(srv.reason || 'Combo is no longer available.');
        }
      } catch (e) {
        if (e.message && /no longer|unavailable|expired|not active/i.test(e.message)) throw e;
      }
    }

    // Normalize selectedVariants (accept either string "M" or object { size: "M", color: "..." })
    // and build one atomic bundle for Desktop/Mobile cart systems.
    const bundleRef = `combo_${combo.id}_${Date.now().toString(36)}`;
    const bundleItems = combo.items.map((it) => {
      const pid = String(it.product_id);
      const rawChoice = selectedVariants[pid] ?? selectedVariants[it.product_id];
      const chosen = typeof rawChoice === 'string' ? { size: rawChoice } : (rawChoice || {});
      const availSizes = getProdSizes(it.product);
      const firstInStock = (availSizes.find((s) => s.stock > 0) || availSizes[0] || { size: 'Free Size' }).size;
      const pickedSize = String(chosen.size || it.locked_size || firstInStock || 'Free Size').trim();
      const matchedVar = availSizes.find((s) => s.size.toLowerCase() === pickedSize.toLowerCase());
      const reqQty = Math.max(1, Number(it.required_qty) || 1);
      if (matchedVar && matchedVar.stock < reqQty) {
        throw new Error(`${it.product?.name || 'Item'} (size ${pickedSize}) is out of stock.`);
      }
      const defaultColor = (Array.isArray(it.product?.colors) && it.product.colors[0]?.name)
        ? it.product.colors[0].name
        : 'Standard';
      return {
        product_id: pid,
        product: it.product,
        qty: reqQty,
        color: chosen.color || it.locked_color || defaultColor,
        size: pickedSize,
        combo_id: String(combo.id),
        combo_name: combo.name,
        bundle_ref: bundleRef,
        bundle_regular_total: combo.regularTotal,
        bundle_price: combo.finalPrice,
        bundle_savings: combo.savings,
        bundle_off_pct: combo.offPct,
        combo_image: combo.comboImage || prodImg(it.product) || '',
        item_image: prodImg(it.product) || '',
        item_name: it.product?.name || '',
        unit_price: it.unitPrice,
      };
    });

    if (typeof window.VeloraStorefrontSync?.addComboBundle === 'function') {
      const ok = window.VeloraStorefrontSync.addComboBundle({ combo, bundleRef, items: bundleItems });
      if (ok === false) {
        throw new Error('Could not add combo items to your bag. Please check stock availability.');
      }
    } else {
      window.dispatchEvent(new CustomEvent('velora:add-combo', { detail: { combo, bundleRef, items: bundleItems } }));
    }
    return { combo, bundleRef, items: bundleItems };
  }

  // --------------------------------------------------------------------------
  // 3. PRODUCT VIEWS & RECOMMENDATION ENGINE
  // --------------------------------------------------------------------------
  function getRecentViews() {
    try { return JSON.parse(localStorage.getItem(RECENT_VIEWS_KEY) || '[]'); }
    catch { return []; }
  }

  function recordProductView(productId, device) {
    if (!productId) return;
    try {
      const cur = getRecentViews().filter((id) => String(id) !== String(productId));
      cur.unshift(String(productId));
      localStorage.setItem(RECENT_VIEWS_KEY, JSON.stringify(cur.slice(0, 20)));
    } catch {}
    const sb = getSupabaseClient();
    if (sb) {
      sb.rpc('record_product_view', {
        p_product_id: productId,
        p_session_id: getSessionId(),
        p_device: device || (window.innerWidth <= 767 ? 'mobile' : 'desktop'),
      }).then(() => {}, () => {});
    }
  }

  function getRecommendations(product, products, combos, opts = {}) {
    const allProds = (products || getLiveProducts()).filter((p) => !p.status || p.status === 'published');
    if (!product) return { similar: [], completeTheLook: [], relatedCombos: [], recentlyViewed: [] };

    const pid = String(product.id);
    const baseType = String(product.product_type || product.type || '').toLowerCase();
    const baseCat = String(product.category_id || product.category || '').toLowerCase();
    const baseAud = String(product.target_audience || product.gender || '').toLowerCase();

    const similar = allProds
      .filter((p) => String(p.id) !== pid && (String(p.category_id || p.category || '').toLowerCase() === baseCat || String(p.product_type || p.type || '').toLowerCase() === baseType))
      .slice(0, opts.limit || 8);

    const complementType = /shirt|tee|top|kurta|hoodie/i.test(baseType) ? /pant|trouser|jean|chino|short/i : /shirt|tee|top|overshirt/i;
    const completeTheLook = allProds
      .filter((p) => String(p.id) !== pid && complementType.test(String(p.product_type || p.type || p.name || '')) && (!baseAud || !p.target_audience || String(p.target_audience).toLowerCase() === baseAud))
      .slice(0, opts.limit || 6);

    const relatedCombos = (combos || engineState.combos || [])
      .filter((c) => c.status === 'published' && c.is_active !== false && (c.combo_items || []).some((ci) => String(ci.product_id) === pid))
      .map((c) => hydrateCombo(c, allProds))
      .filter((c) => c.allAvailable);

    const rvIds = getRecentViews().filter((id) => id !== pid);
    const recentlyViewed = rvIds
      .map((id) => allProds.find((p) => String(p.id) === String(id)))
      .filter(Boolean)
      .slice(0, 8);

    return { similar, completeTheLook, relatedCombos, recentlyViewed };
  }

  // --------------------------------------------------------------------------
  // 4. DYNAMIC SECTION PRODUCT RESOLVER
  // --------------------------------------------------------------------------
  function resolveSectionProducts(section, allProducts) {
    const published = (allProducts || getLiveProducts()).filter((p) => !p.status || p.status === 'published');
    const limit = Math.max(1, Math.min(48, Number(section.product_limit) || 8));
    const mode = section.selection_mode || 'auto';
    const rule = section.rule_config || {};
    const prodMap = new Map(published.map((p) => [String(p.id), p]));

    const manualIds = Array.isArray(section.manual_product_ids) ? section.manual_product_ids : [];
    const pinnedIds = Array.isArray(section.pinned_product_ids) ? section.pinned_product_ids : [];

    if (mode === 'manual') {
      return manualIds.map((id) => prodMap.get(String(id))).filter(Boolean).slice(0, limit);
    }

    let autoPool = published.slice();
    const stype = section.section_type || rule.rule || 'featured';

    if (stype === 'under_499') autoPool = autoPool.filter((p) => normPrice(p).price <= 499);
    else if (stype === 'under_999') autoPool = autoPool.filter((p) => normPrice(p).price <= 999);
    else if (stype === 'under_price' && Number(rule.max_price) > 0) autoPool = autoPool.filter((p) => normPrice(p).price <= Number(rule.max_price));
    else if (stype === 'best_deals' || stype === 'discount_collections') {
      autoPool = autoPool.filter((p) => normPrice(p).hasDiscount).sort((a, b) => normPrice(b).offPct - normPrice(a).offPct);
    } else if (stype === 'new_arrivals') {
      autoPool.sort((a, b) => (Number(b.is_new_arrival ? 1 : 0) - Number(a.is_new_arrival ? 1 : 0)) || (new Date(b.created_at || 0) - new Date(a.created_at || 0)));
    } else if (stype === 'trending_picks') {
      autoPool.sort((a, b) => (Number(b.view_count || 0)) - (Number(a.view_count || 0)));
    } else if (stype === 'best_sellers') {
      autoPool.sort((a, b) => (Number(b.sales_count || 0)) - (Number(a.sales_count || 0)));
    } else if (stype === 'featured_products') {
      autoPool = autoPool.filter((p) => p.is_featured).concat(autoPool.filter((p) => !p.is_featured));
    } else if (stype === 'recently_viewed') {
      const rv = getRecentViews();
      autoPool = rv.map((id) => prodMap.get(String(id))).filter(Boolean);
    } else if (stype === 'recommended_for_you') {
      const rv = getRecentViews().map((id) => prodMap.get(String(id))).filter(Boolean);
      const favCats = new Set(rv.map((p) => String(p.category_id || '')).filter(Boolean));
      autoPool = favCats.size
        ? autoPool.filter((p) => favCats.has(String(p.category_id || ''))).concat(autoPool.filter((p) => !favCats.has(String(p.category_id || ''))))
        : autoPool;
    } else if (rule.category) {
      const cLow = String(rule.category).toLowerCase();
      autoPool = autoPool.filter((p) => prodTextBlob(p).includes(cLow));
    }
    if (rule.audience) {
      const aLow = String(rule.audience).toLowerCase();
      autoPool = autoPool.filter((p) => productMatchesAudience(p, aLow));
    }
    if (Number(rule.max_price) > 0 && stype !== 'under_price') {
      autoPool = autoPool.filter((p) => normPrice(p).price <= Number(rule.max_price));
    }

    if (mode === 'hybrid' && pinnedIds.length) {
      const pinned = pinnedIds.map((id) => prodMap.get(String(id))).filter(Boolean);
      const pinnedSet = new Set(pinned.map((p) => String(p.id)));
      return pinned.concat(autoPool.filter((p) => !pinnedSet.has(String(p.id)))).slice(0, limit);
    }
    return autoPool.slice(0, limit);
  }

  // --------------------------------------------------------------------------
  // 5. INDEPENDENT STOREFRONT RENDERERS (DESKTOP & MOBILE)
  // --------------------------------------------------------------------------
  function renderComboCardHtml(combo, idx, total, device) {
    const isMob = device === 'mobile';
    const counter = `COMBO ${String(idx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    const thumbs = combo.items.map((it) => {
      const img = prodImg(it.product);
      const sizes = getProdSizes(it.product);
      return `
      <div class="vc-item-thumb">
        <div data-open-pdp="${esc(it.product.id)}" style="cursor:pointer;">
          ${img ? `<img src="${esc(img)}" alt="${esc(it.product.name)}" loading="lazy" />` : `<div style="width:100%;height:${isMob ? '106px' : '140px'};background:#ECE5DA;border:1px solid #EAE4D9;display:flex;align-items:center;justify-content:center;font-size:11px;color:#7C766C;">No photo</div>`}
        </div>
        <span style="font-weight:500;">${esc(it.product.name)}</span>
        <select class="vc-size-sel" data-vc-size-for="${esc(it.product.id)}" style="width:100%;padding:4px 6px;border:1px solid #CFC6B8;border-radius:4px;font-size:11px;background:#FAF8F4;">
          ${sizes.map((s) => `<option value="${esc(s.size)}" ${s.stock <= 0 ? 'disabled' : ''}>${esc(s.size)}${s.stock <= 0 ? ' (Out)' : ''}</option>`).join('')}
        </select>
      </div>`;
    }).join('<div class="vc-plus">+</div>');

    const hasNext = idx + 1 < total;
    return `
      <div class="vc-card ${isMob ? 'vc-card-mob' : 'vc-card-desk'}" data-combo-card="${esc(combo.id)}">
        <div class="vc-top-meta">
          <span class="vc-counter">${counter}</span>
          ${combo.offPct > 0 ? `<span class="vc-save-pill">SAVE ${combo.offPct}% (${inr(combo.savings)})</span>` : ''}
        </div>
        <div class="vc-thumbs">${thumbs}</div>
        <div class="vc-info">
          <h3 class="vc-title">${esc(combo.name)}</h3>
          ${combo.description ? `<p class="vc-desc">${esc(combo.description)}</p>` : ''}
          <div class="vc-price-row">
            <strong class="vc-price">${inr(combo.finalPrice)}</strong>
            ${combo.regularTotal > combo.finalPrice ? `<span class="vc-mrp">${inr(combo.regularTotal)}</span>` : ''}
          </div>
          <div class="vc-actions">
            <button type="button" class="vc-btn-add" data-vc-add="${esc(combo.id)}">Add Combo to Bag</button>
            <button type="button" class="vc-btn-buy" data-vc-buy="${esc(combo.id)}" style="padding:10px 18px;background:#B91C1C;color:#FFFFFF;border:none;font-size:0.8rem;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;cursor:pointer;">Buy Now</button>
            ${hasNext ? `<button type="button" class="vc-btn-next" data-vc-next="${device}">Next Combo →</button>` : `<span class="vc-end-note">Final Combo</span>`}
          </div>
        </div>
      </div>
    `;
  }

  function renderDeviceSections(device) {
    const isMob = device === 'mobile';
    const hostId = isMob ? 'veloraDynamicSectionsMobile' : 'veloraDynamicSectionsDesktop';
    const host = document.getElementById(hostId);
    if (!host) return;

    const sections = (engineState.sections[device] || [])
      .filter((s) => s.status === 'published' && s.is_enabled !== false)
      .sort((a, b) => (a.display_order || 0) - (b.display_order || 0));

    if (!sections.length) {
      host.innerHTML = '';
      return;
    }

    const allProds = getLiveProducts();
    const allCats = getLiveCategories().filter((c) => c && c.is_active !== false);
    const activeCombos = getMatchingCombos('', null, engineState.combos, allProds, device);

    const blocks = sections.map((sec) => {
      const padCls = sec.spacing === 'compact' ? 'vds-pad-sm' : sec.spacing === 'spacious' ? 'vds-pad-lg' : 'vds-pad-md';
      const bgStyle = sec.bg_color ? `background:${esc(sec.bg_color)};` : '';
      const headerHtml = (sec.title || sec.subtitle) ? `
        <div class="vds-head">
          <div>
            ${sec.title ? `<h2 class="vds-title">${esc(sec.title)}</h2>` : ''}
            ${sec.subtitle ? `<p class="vds-sub">${esc(sec.subtitle)}</p>` : ''}
          </div>
          ${sec.cta_text && sec.cta_url ? `<a class="vds-cta" href="${esc(sec.cta_url)}">${esc(sec.cta_text)}</a>` : ''}
        </div>` : '';

      // Promo Banner Section
      if (sec.section_type === 'promotional_banner' || sec.section_type === 'hero_banner') {
        if (!sec.banner_image_url && !sec.title) return '';
        return `
          <section class="vds-section ${padCls}" style="${bgStyle}">
            <div class="vds-banner">
              ${sec.banner_image_url ? `<img src="${esc(sec.banner_image_url)}" alt="${esc(sec.title || 'VÉLORA')}" loading="lazy" />` : ''}
              <div class="vds-banner-copy">
                ${sec.title ? `<h2>${esc(sec.title)}</h2>` : ''}
                ${sec.subtitle ? `<p>${esc(sec.subtitle)}</p>` : ''}
                ${sec.cta_text && sec.cta_url ? `<a class="vds-banner-cta" href="${esc(sec.cta_url)}">${esc(sec.cta_text)}</a>` : ''}
              </div>
            </div>
          </section>`;
      }

      // Shop by Category / Popular Categories
      if (sec.section_type === 'shop_by_category' || sec.section_type === 'popular_categories') {
        if (!allCats.length) return '';
        const catLimit = Math.min(allCats.length, Number(sec.product_limit) || 6);
        return `
          <section class="vds-section ${padCls}" style="${bgStyle}">
            ${headerHtml}
            <div class="${isMob ? 'vds-cat-row-mob' : 'vds-cat-grid-desk'}">
              ${allCats.slice(0, catLimit).map((c) => `
                <button type="button" class="vds-cat-chip" data-vds-cat="${esc(c.slug || c.id)}">
                  ${esc(c.name)}
                </button>`).join('')}
            </div>
          </section>`;
      }

      // Combo Offers / Featured Combo
      if (sec.section_type === 'combo_offers' || sec.section_type === 'featured_combo') {
        if (!activeCombos.length) return '';
        const idx = Math.min(engineState.comboNavIdx[device] || 0, activeCombos.length - 1);
        return `
          <section class="vds-section ${padCls}" style="${bgStyle}" data-vds-combo-wrap="${device}">
            ${headerHtml}
            ${renderComboCardHtml(activeCombos[idx], idx, activeCombos.length, device)}
          </section>`;
      }

      // Product Sections
      const prods = resolveSectionProducts(sec, allProds);
      if (!prods.length) return ''; // Never render empty sections
      const isCarousel = sec.presentation_style === 'carousel';
      const gridCls = isCarousel
        ? 'vds-carousel'
        : (isMob ? 'vds-grid-mob' : 'vds-grid-desk');

      return `
        <section class="vds-section ${padCls}" style="${bgStyle}">
          ${headerHtml}
          <div class="${gridCls}">
            ${prods.map((p) => {
              const { price, mrp, offPct, hasDiscount } = normPrice(p);
              const img = prodImg(p);
              const customLink = (sec.rule_config?.item_links && sec.rule_config.item_links[String(p.id)]) ? String(sec.rule_config.item_links[String(p.id)]).trim() : '';
              return `
                <article class="vds-card" data-open-pdp="${esc(p.id)}" data-vds-open-prod="${esc(p.id)}" ${customLink ? `data-item-link="${esc(customLink)}"` : ''} style="cursor:pointer;">
                  <div class="vds-card-media">
                    ${hasDiscount ? `<span class="vds-disc-badge">-${offPct}%</span>` : ''}
                    <button type="button" data-vds-wish="${esc(p.id)}" aria-label="Save ${esc(p.name)} to wishlist" style="position:absolute;top:8px;right:8px;z-index:2;width:30px;height:30px;border-radius:50%;border:1px solid #EAE6DE;background:rgba(255,255,255,0.92);color:#111110;font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;">♡</button>
                    ${img ? `<img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy" />` : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:#7C766C;font-size:12px;">No photo</div>`}
                  </div>
                  <div class="vds-card-body">
                    <h3 class="vds-card-title">${esc(p.name)}</h3>
                    <div class="vds-price-row">
                      <strong>${inr(price)}</strong>
                      ${hasDiscount ? `<span class="vds-mrp">${inr(mrp)}</span><span class="vds-off">${offPct}% OFF</span>` : ''}
                    </div>
                    <button type="button" data-open-pdp="${esc(p.id)}" style="margin-top:8px;width:100%;padding:7px 10px;border:1px solid #111110;background:#111110;color:#FAF8F4;border-radius:6px;font-size:11.5px;font-weight:600;cursor:pointer;">View &amp; Buy</button>
                  </div>
                </article>`;
            }).join('')}
          </div>
        </section>`;
    }).filter(Boolean);

    host.innerHTML = blocks.join('');

    host.querySelectorAll('[data-vds-wish]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const pid = btn.dataset.vdsWish;
        if (typeof window.VeloraStorefrontSync?.toggleWishlist === 'function') {
          const saved = window.VeloraStorefrontSync.toggleWishlist(pid);
          btn.textContent = saved ? '♥' : '♡';
          btn.style.color = saved ? '#B91C1C' : '#111110';
        }
      });
    });

    // Wire interactions (handles both Storefront Designer cards & Combo item thumbs)
    host.querySelectorAll('[data-vds-open-prod], [data-open-pdp]').forEach((card) => {
      card.addEventListener('click', (e) => {
        // Ignore clicks on interactive controls inside cards (size dropdowns, buttons)
        if (e.target.closest('select, option, button[data-vc-add], button[data-vc-buy], button[data-vc-next]')) return;
        const pid = card.dataset.vdsOpenProd || card.dataset.openPdp;
        const customLink = card.dataset.itemLink || card.closest('[data-item-link]')?.dataset?.itemLink || '';
        if (!pid && !customLink) return;
        e.preventDefault();
        e.stopPropagation();
        if (pid) recordProductView(pid, device);
        if (customLink && /^https?:\/\//i.test(customLink)) {
          window.open(customLink, '_blank', 'noopener,noreferrer');
          return;
        }
        if (customLink && /^#product\/([^/?#]+)/i.test(customLink)) {
          const slugOrId = decodeURIComponent(customLink.match(/^#product\/([^/?#]+)/i)[1]);
          window.dispatchEvent(new CustomEvent('velora:open-product', { detail: { productId: slugOrId, device } }));
          return;
        }
        if (customLink && /^(\/|\?|#)/.test(customLink)) {
          window.location.href = customLink;
          return;
        }
        window.dispatchEvent(new CustomEvent('velora:open-product', { detail: { productId: String(pid), device } }));
      });
    });

    host.querySelectorAll('[data-vc-next]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = btn.dataset.vcNext;
        const maxIdx = Math.max(0, activeCombos.length - 1);
        if ((engineState.comboNavIdx[dev] || 0) < maxIdx) {
          engineState.comboNavIdx[dev] = (engineState.comboNavIdx[dev] || 0) + 1;
          renderDeviceSections(dev);
        }
      });
    });

    const readSelectedSizes = (cardEl) => {
      const sel = {};
      if (!cardEl) return sel;
      cardEl.querySelectorAll('[data-vc-size-for]').forEach((s) => {
        sel[s.dataset.vcSizeFor] = { size: s.value || '' };
      });
      return sel;
    };

    host.querySelectorAll('[data-vc-add]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const orig = btn.textContent;
        btn.textContent = 'Adding…';
        try {
          const cardEl = btn.closest('[data-combo-card]');
          await addComboToBag(btn.dataset.vcAdd, readSelectedSizes(cardEl));
          btn.textContent = 'Added to Bag ✓';
          setTimeout(() => { btn.disabled = false; btn.textContent = orig; }, 1600);
        } catch (err) {
          btn.disabled = false;
          btn.textContent = orig;
          showEngineToast(err.message || 'Could not add combo.');
        }
      });
    });

    host.querySelectorAll('[data-vc-buy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const orig = btn.textContent;
        btn.textContent = 'Preparing Order…';
        try {
          const cardEl = btn.closest('[data-combo-card]');
          const chosenSizes = readSelectedSizes(cardEl);
          const result = await addComboToBag(btn.dataset.vcBuy, chosenSizes);
          window.dispatchEvent(new CustomEvent('velora:buy-now-combo', {
            detail: { comboId: btn.dataset.vcBuy, bundleRef: result.bundleRef, selectedSizes: chosenSizes, combo: result.combo }
          }));
          if (typeof window.VeloraStorefrontSync?.openCheckoutForCombo === 'function') {
            window.VeloraStorefrontSync.openCheckoutForCombo(result);
          }
        } catch (err) {
          showEngineToast(err.message || 'Could not start combo checkout.');
        } finally {
          btn.disabled = false;
          btn.textContent = orig;
        }
      });
    });
  }

  // --------------------------------------------------------------------------
  // 6. DATA LOADER & SUPABASE REALTIME SYNC
  // --------------------------------------------------------------------------
  async function loadCommerceData() {
    const sb = getSupabaseClient();
    if (!sb) return;
    try {
      const [secRes, comboRes, synRes, prodRes] = await Promise.all([
        sb.from('storefront_sections').select('*').eq('status', 'published').eq('is_enabled', true).order('display_order', { ascending: true }),
        sb.from('combos').select('*, combo_items(*)').eq('status', 'published').eq('is_active', true).order('display_priority', { ascending: false }),
        sb.from('search_synonyms').select('term, synonyms').eq('is_active', true),
        sb.from('products').select('*, product_images(*), product_variants(*)').eq('status', 'published'),
      ]);
      if (!prodRes.error && Array.isArray(prodRes.data)) {
        engineState.fetchedProducts = prodRes.data.map((p) => ({
          ...p,
          images: (p.product_images || []).slice().sort((a, b) => (a.position || 0) - (b.position || 0)).map((im) => im.image_url),
        }));
      }

      if (!secRes.error && Array.isArray(secRes.data)) {
        engineState.sections.desktop = secRes.data.filter((s) => s.device === 'desktop');
        engineState.sections.mobile = secRes.data.filter((s) => s.device === 'mobile');
      }
      if (!comboRes.error && Array.isArray(comboRes.data)) {
        engineState.combos = comboRes.data;
        engineState.comboNavIdx.desktop = 0;
        engineState.comboNavIdx.mobile = 0;
      }
      if (!synRes.error && Array.isArray(synRes.data)) {
        const map = {};
        synRes.data.forEach((r) => { if (r.term && Array.isArray(r.synonyms)) map[r.term.toLowerCase()] = r.synonyms; });
        engineState.synonyms = map;
      }

      renderDeviceSections('desktop');
      renderDeviceSections('mobile');
      try { window.VeloraMobileApp?.onCatalogUpdated?.(); } catch {}
      console.info(`[VÉLORA Engine] Synced: ${engineState.combos.length} combos, ${engineState.sections.desktop.length} desktop sections, ${engineState.sections.mobile.length} mobile sections, ${getLiveProducts().length} products`);
      window.dispatchEvent(new CustomEvent('velora:commerce-updated', { detail: { state: engineState } }));
    } catch (e) {
      console.warn('[VÉLORA Commerce Engine] loadCommerceData notice:', e.message);
    }
  }

  function setupRealtimeSync() {
    const sb = getSupabaseClient();
    if (!sb || engineState.realtimeChannel || typeof sb.channel !== 'function') return;
    try {
      const onChange = () => {
        loadCommerceData();
        try { window.VeloraBackend?.hydrateStorefrontFromSupabase?.(); } catch {}
      };
      engineState.realtimeChannel = sb
        .channel('velora-live-commerce')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'website_banners' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'category_banners' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'storefront_sections' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'combos' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'combo_items' }, onChange)
        .subscribe();
    } catch (e) {
      console.warn('[VÉLORA Realtime] Fallback polling mode:', e.message);
    }
  }

  function formatIntentSummary(parsed) {
    if (!parsed) return [];
    const chips = [];
    (parsed.productTypes || []).forEach((t) => chips.push(t.charAt(0).toUpperCase() + t.slice(1)));
    (parsed.audience || []).forEach((a) => chips.push(a.charAt(0).toUpperCase() + a.slice(1)));
    (parsed.colors || []).forEach((c) => chips.push(c.charAt(0).toUpperCase() + c.slice(1)));
    (parsed.fabrics || []).forEach((f) => chips.push(f.charAt(0).toUpperCase() + f.slice(1)));
    (parsed.sizes || []).forEach((s) => chips.push(`Size ${s.toUpperCase()}`));
    if (parsed.minPrice != null && parsed.maxPrice != null) chips.push(`₹${parsed.minPrice}–₹${parsed.maxPrice}`);
    else if (parsed.maxPrice != null) chips.push(`Under ₹${parsed.maxPrice}${parsed.priceScope === 'ambiguous_multi_item' ? ' (per item)' : ''}`);
    else if (parsed.minPrice != null) chips.push(`Over ₹${parsed.minPrice}`);
    if (parsed.minDiscount != null) chips.push(parsed.minDiscount > 1 ? `${parsed.minDiscount}%+ Off` : 'Discounted');
    if (parsed.wantsCombo) chips.push('Combo Offers');
    return chips;
  }

  function showEngineToast(msg) {
    try {
      const el = document.createElement('div');
      el.textContent = msg;
      el.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#111110;color:#FAF8F4;padding:10px 18px;border-radius:6px;font-size:0.84rem;z-index:999999;box-shadow:0 10px 28px rgba(0,0,0,0.22);';
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 3200);
    } catch {}
  }

  function handleComboCartIntegration(ev) {
    const detail = ev?.detail;
    if (!detail?.items?.length) return;
    try {
      const keys = ['velora_cart_v1', 'velora_cart'];
      let targetKey = keys.find((k) => localStorage.getItem(k) !== null) || 'velora_cart_v1';
      let cart = [];
      try { cart = JSON.parse(localStorage.getItem(targetKey) || '[]'); } catch { cart = []; }
      if (!Array.isArray(cart)) cart = [];
      const itemShare = detail.items.length ? (detail.combo.finalPrice / detail.items.length) : 0;
      detail.items.forEach((it) => {
        const { price } = normPrice(it.product);
        cart.push({
          id: it.product_id,
          product_id: it.product_id,
          name: it.product.name,
          qty: it.qty || 1,
          color: it.color || '',
          size: it.size || '',
          price: Math.round(itemShare / Math.max(1, it.qty || 1)) || price,
          image: prodImg(it.product),
          combo_id: it.combo_id,
          combo_name: it.combo_name,
          bundle_ref: it.bundle_ref,
          no_stack_discount: true, // Prevents accidental double discounting
        });
      });
      localStorage.setItem(targetKey, JSON.stringify(cart));
      if (window.VeloraBackend?.syncCartToSupabase) {
        try { window.VeloraBackend.syncCartToSupabase(cart); } catch {}
      }
      window.dispatchEvent(new CustomEvent('velora:cart-updated', { detail: { cart, combo: detail.combo } }));
      showEngineToast(`Added combo "${detail.combo.name}" (${detail.items.length} items) to bag.`);
    } catch (e) {
      console.warn('[VÉLORA] Combo cart sync error:', e.message);
    }
  }

  function init() {
    if (engineState.initialized) return;
    engineState.initialized = true;
    loadCommerceData();
    setupRealtimeSync();
    window.addEventListener('velora:catalog-ready', () => {
      renderDeviceSections('desktop');
      renderDeviceSections('mobile');
    });
    window.addEventListener('velora:add-combo', handleComboCartIntegration);
  }

  const PricingService = {
    resolve(product) {
      const { price, mrp, offPct, hasDiscount } = normPrice(product || {});
      return {
        regularPrice: mrp,
        salePrice: hasDiscount ? price : null,
        finalPrice: price,
        discountAmount: Math.max(0, mrp - price),
        discountPct: offPct,
        hasDiscount,
        currency: 'INR',
      };
    },
  };

  const InventoryService = {
    getComboMaxQuantity(combo, products) {
      const hydrated = hydrateCombo(combo, products || getLiveProducts());
      return hydrated.maxPurchasable || 0;
    },
  };

  function executeSearch(rawQuery, products, combos, opts = {}) {
    const seq = ++engineState.searchReqSeq;
    const res = search(rawQuery, products, combos, opts);
    const isStale = seq !== engineState.searchReqSeq;
    return { ...res, seq, isStale };
  }

  // Upgrade lifecycle state inside loadCommerceData safely
  const _origLoad = loadCommerceData;
  async function bootstrapLoadCommerceData() {
    if (engineState.loadPromise) return engineState.loadPromise;
    setLifecycleState('CONFIGURATION_READY');
    setLifecycleState('BACKEND_INITIALIZED');
    engineState.loadPromise = (async () => {
      try {
        await _origLoad();
        setLifecycleState('STOREFRONT_CONFIG_READY');
        setLifecycleState('CRITICAL_COMMERCE_DATA_READY');
        setLifecycleState('APPLICATION_RENDER_READY');
        setLifecycleState('STOREFRONT_VISIBLE');
      } finally {
        engineState.loadPromise = null;
      }
    })();
    return engineState.loadPromise;
  }

  // --------------------------------------------------------------------------
  // 8. PAYMENT PROVIDER INTERFACE (RAZORPAY-READY — NO FAKE PAYMENTS)
  // --------------------------------------------------------------------------
  const PaymentProvider = {
    name: 'razorpay',
    isConfigured: false,
    _notReadyError() {
      return new Error('Razorpay payment verification is not active yet. Orders remain unpaid until server-side order creation and HMAC verification are connected.');
    },
    async createPaymentOrder() {
      throw this._notReadyError();
    },
    async verifyPayment() {
      throw this._notReadyError();
    },
    async verifyWebhook() {
      throw this._notReadyError();
    },
    async processRefund() {
      throw this._notReadyError();
    },
    async getPaymentStatus(orderId) {
      const sb = getSupabaseClient();
      if (!sb || !orderId) return { status: 'pending_payment', verified: false };
      const { data } = await sb
        .from('payment_transactions')
        .select('status, signature_verified, amount_paise, currency, provider_order_id')
        .eq('order_id', orderId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return data
        ? { status: data.status, verified: Boolean(data.signature_verified), amountPaise: data.amount_paise, currency: data.currency, providerOrderId: data.provider_order_id }
        : { status: 'pending_payment', verified: false };
    },
  };

  function getBundleGroups(cart) {
    const groups = new Map();
    const singles = [];
    (Array.isArray(cart) ? cart : []).forEach((it, idx) => {
      if (it && it.bundleRef && it.comboId) {
        if (!groups.has(it.bundleRef)) {
          groups.set(it.bundleRef, {
            bundleRef: it.bundleRef,
            comboId: it.comboId,
            comboName: it.comboName || 'Combo Bundle',
            comboQty: Math.max(1, Number(it.comboQty) || 1),
            bundleCount: Number(it.bundleCount) || 0,
            bundleSavings: Number(it.bundleSavings) || 0,
            bundleFinalPrice: Number(it.bundleFinalPrice) || 0,
            items: [],
          });
        }
        groups.get(it.bundleRef).items.push({ item: it, idx });
      } else {
        singles.push({ item: it, idx });
      }
    });
    return { bundles: Array.from(groups.values()), singles };
  }

  function resolveProductUrl(productOrId, customOverride = '') {
    const custom = String(customOverride || '').trim();
    if (custom && !/^\s*javascript:/i.test(custom) && /^(#|\/|\?|https?:\/\/)/i.test(custom)) {
      return custom;
    }
    if (!productOrId) return '#collectionSection';
    if (typeof productOrId === 'object') {
      const key = productOrId.slug || productOrId.id || '';
      return key ? `#product/${encodeURIComponent(String(key))}` : '#collectionSection';
    }
    const needle = String(productOrId).trim();
    const hit = getLiveProducts().find((p) =>
      String(p.id) === needle ||
      (p.slug && String(p.slug).toLowerCase() === needle.toLowerCase())
    );
    const key = hit?.slug || hit?.id || needle;
    return key ? `#product/${encodeURIComponent(String(key))}` : '#collectionSection';
  }

  window.VeloraCommerce = {
    PaymentProvider,
    getBundleGroups,
    resolveProductUrl,
    init,
    loadCommerceData: bootstrapLoadCommerceData,
    parseQuery,
    search,
    executeSearch,
    getMatchingCombos,
    hydrateCombo,
    addComboToBag,
    getRecommendations,
    recordProductView,
    getRecentViews,
    resolveSectionProducts,
    renderDeviceSections,
    PricingService,
    InventoryService,
    invalidateCache,
    getLifecycleState: () => engineState.lifecycleState,
    getLifecycleHistory: () => engineState.lifecycleHistory.slice(),
    onLifecycleChange: (cb) => { if (typeof cb === 'function') engineState.lifecycleListeners.push(cb); },
    getSections: (device) => engineState.sections[device] || [],
    getCombos: () => engineState.combos || [],
    getLastSearchResult: () => engineState.lastSearchResult,
    getProdImg: prodImg,
    getProdSizes,
    formatIntentSummary,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
