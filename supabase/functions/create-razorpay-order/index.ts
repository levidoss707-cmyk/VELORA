// Supabase Edge Function: create-razorpay-order
// Strictly recalculates totals, discounts, shipping & tax on the server from DB prices.
// Never trusts frontend-supplied amounts.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  corsHeaders,
  jsonResponse,
  getAdminClient,
  getAuthenticatedUser,
} from "../_shared/utils.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const supabase = getAdminClient();
  const user = await getAuthenticatedUser(req, supabase);
  if (!user) return jsonResponse({ error: "Please sign in to place an order." }, 401);

  try {
    const {
      items,
      shipping_address,
      delivery_method = "standard",
      coupon_codes = [],
      payment_method = "upi",
    } = await req.json();

    if (!Array.isArray(items) || items.length === 0) {
      return jsonResponse({ error: "Your cart is empty." }, 400);
    }

    // Mandatory verified mobile check
    const { data: profile, error: profErr } = await supabase
      .from("profiles")
      .select("id, full_name, email, phone_e164, phone_verified")
      .eq("id", user.id)
      .single();

    if (profErr || !profile) return jsonResponse({ error: "Customer profile not found." }, 404);
    if (!profile.phone_verified || !profile.phone_e164) {
      return jsonResponse({
        error: "Mandatory mobile number verification is required before checkout.",
        code: "PHONE_NOT_VERIFIED",
      }, 403);
    }

    // Validate delivery address
    if (!shipping_address?.house_flat || !shipping_address?.street_locality || !shipping_address?.city || !shipping_address?.state || !/^\d{6}$/.test(String(shipping_address?.pincode || ""))) {
      return jsonResponse({ error: "Please provide a complete delivery address with a valid 6-digit PIN code." }, 400);
    }

    // Fetch store shipping/bundle settings
    const { data: settingsRow } = await supabase
      .from("store_settings")
      .select("value")
      .eq("key", "shipping_rules")
      .maybeSingle();

    const rules = settingsRow?.value || {
      standard_fee_paise: 7500,
      express_fee_paise: 24900,
      free_threshold_paise: 300000,
      two_item_bundle_pct: 10,
      three_item_bundle_pct: 15,
    };

    // Fetch authoritative variants & products from DB
    const variantIds = items.map((i: { variant_id: string }) => i.variant_id);
    const { data: variants, error: varErr } = await supabase
      .from("product_variants")
      .select(`
        id, sku, color_name, size, stock_quantity, is_available, price_override_paise,
        products (id, sku, name, status, regular_price_paise, sale_price_paise, tax_rate_pct, bundle_eligible)
      `)
      .in("id", variantIds);

    if (varErr || !variants) return jsonResponse({ error: "Failed to verify product variants." }, 500);

    let subtotalPaise = 0;
    let eligibleBundleQty = 0;
    let eligibleBundleSubtotal = 0;
    const orderItemsSnapshot: Array<Record<string, unknown>> = [];

    for (const reqItem of items) {
      const qty = Math.floor(Number(reqItem.quantity));
      if (!Number.isFinite(qty) || qty <= 0 || qty > 20) {
        return jsonResponse({ error: "Invalid item quantity requested." }, 400);
      }

      const v = variants.find((x: { id: string }) => x.id === reqItem.variant_id);
      if (!v || !v.is_available || !v.products || v.products.status !== "published") {
        return jsonResponse({ error: "One or more selected variants are currently unavailable." }, 409);
      }
      if (v.stock_quantity < qty) {
        return jsonResponse({
          error: `Insufficient stock for ${v.products.name} (${v.color_name} / ${v.size}). Available: ${v.stock_quantity}.`,
        }, 409);
      }

      const prod = v.products;
      const unitPricePaise = v.price_override_paise ?? prod.sale_price_paise ?? prod.regular_price_paise;
      const lineTotalPaise = unitPricePaise * qty;
      subtotalPaise += lineTotalPaise;
      if (prod.bundle_eligible) {
        eligibleBundleQty += qty;
        eligibleBundleSubtotal += lineTotalPaise;
      }

      // Grab primary image snapshot
      const { data: img } = await supabase
        .from("product_images")
        .select("image_url")
        .eq("product_id", prod.id)
        .order("is_primary", { ascending: false })
        .order("position", { ascending: true })
        .limit(1)
        .maybeSingle();

      orderItemsSnapshot.push({
        product_id: prod.id,
        variant_id: v.id,
        product_name: prod.name,
        product_sku: prod.sku,
        variant_sku: v.sku,
        product_image_url: img?.image_url || null,
        selected_color: v.color_name,
        selected_size: v.size,
        quantity: qty,
        unit_price_paise: unitPricePaise,
        line_total_paise: lineTotalPaise,
        tax_rate_pct: prod.tax_rate_pct ?? 5.0,
      });
    }

    // Automatic bundle discount
    const bundlePct = eligibleBundleQty >= 3 ? rules.three_item_bundle_pct : eligibleBundleQty === 2 ? rules.two_item_bundle_pct : 0;
    const bundleDiscountPaise = Math.round((eligibleBundleSubtotal * bundlePct) / 100);
    const postBundlePaise = Math.max(0, subtotalPaise - bundleDiscountPaise);

    // Server-side coupon validation
    let couponDiscountPaise = 0;
    let freeExpress = false;
    let usedNonStackable = false;
    const validCoupons: string[] = [];

    if (Array.isArray(coupon_codes) && coupon_codes.length > 0) {
      const { count: prevOrderCount } = await supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .in("payment_status", ["captured", "partially_refunded"]);

      const { data: dbCoupons } = await supabase
        .from("coupons")
        .select("*")
        .in("code", coupon_codes.map((c: string) => String(c).toUpperCase()))
        .eq("is_active", true);

      for (const c of dbCoupons || []) {
        if (c.expires_at && new Date(c.expires_at).getTime() < Date.now()) continue;
        if (c.first_order_only && (prevOrderCount || 0) > 0) continue;
        if (c.usage_limit && c.usage_count >= c.usage_limit) continue;
        if (!c.stackable && usedNonStackable) continue;
        if (postBundlePaise < c.min_subtotal_paise) continue;

        if (c.discount_type === "flat") {
          couponDiscountPaise += Math.min(Math.round(Number(c.value) * 100), Math.max(0, postBundlePaise - couponDiscountPaise));
          usedNonStackable = !c.stackable;
          validCoupons.push(c.code);
        } else if (c.discount_type === "percent") {
          const raw = Math.round((postBundlePaise * Number(c.value)) / 100);
          const capped = c.max_discount_paise ? Math.min(raw, c.max_discount_paise) : raw;
          couponDiscountPaise += Math.min(capped, Math.max(0, postBundlePaise - couponDiscountPaise));
          usedNonStackable = !c.stackable;
          validCoupons.push(c.code);
        } else if (c.discount_type === "free_express") {
          freeExpress = true;
          validCoupons.push(c.code);
        }
      }
    }

    const netMerchandisePaise = Math.max(0, postBundlePaise - couponDiscountPaise);
    const shippingFeePaise = delivery_method === "express"
      ? (freeExpress ? 0 : rules.express_fee_paise)
      : (netMerchandisePaise >= rules.free_threshold_paise ? 0 : rules.standard_fee_paise);

    // Inclusive GST component (5% default apparel <= Rs 1000)
    const taxPaise = Math.round(netMerchandisePaise - netMerchandisePaise / 1.05);
    const totalPaise = netMerchandisePaise + shippingFeePaise;

    // Generate permanent unique order ID: VEL-YYYYMMDD-NNNNN
    const { data: orderNumber, error: seqErr } = await supabase.rpc("generate_order_number");
    if (seqErr || !orderNumber) {
      return jsonResponse({ error: "Failed to allocate unique order ID." }, 500);
    }

    // COD path (only if explicitly enabled by Super Admin in store_settings)
    if (payment_method === "cod") {
      const { data: codSetting } = await supabase.from("store_settings").select("value").eq("key", "cod_enabled").maybeSingle();
      if (!codSetting?.value?.enabled) {
        return jsonResponse({ error: "Cash on Delivery is currently disabled for this store." }, 403);
      }
    }

    const rzpKeyId = Deno.env.get("RAZORPAY_KEY_ID");
    const rzpKeySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (payment_method !== "cod" && (!rzpKeyId || !rzpKeySecret)) {
      return jsonResponse({
        error: "Razorpay gateway credentials are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Supabase Secrets.",
        configuration_required: true,
      }, 503);
    }

    let razorpayOrderId: string | null = null;
    if (payment_method !== "cod") {
      const basicAuth = btoa(`${rzpKeyId}:${rzpKeySecret}`);
      const rzpResp = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          Authorization: `Basic ${basicAuth}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: totalPaise,
          currency: "INR",
          receipt: orderNumber,
          notes: { order_number: orderNumber, user_id: user.id },
        }),
      });
      const rzpData = await rzpResp.json();
      if (!rzpResp.ok || !rzpData.id) {
        return jsonResponse({ error: rzpData?.error?.description || "Failed to create Razorpay order." }, 502);
      }
      razorpayOrderId = rzpData.id;
    }

    // Insert pending order
    const { data: newOrder, error: orderErr } = await supabase
      .from("orders")
      .insert({
        order_number: orderNumber,
        user_id: user.id,
        customer_name: profile.full_name || shipping_address.recipient_name || "Customer",
        customer_email: profile.email || user.email,
        customer_phone_e164: profile.phone_e164,
        shipping_address,
        subtotal_paise: subtotalPaise,
        bundle_discount_paise: bundleDiscountPaise,
        coupon_discount_paise: couponDiscountPaise,
        applied_coupons: validCoupons,
        shipping_fee_paise: shippingFeePaise,
        tax_paise: taxPaise,
        total_paise: totalPaise,
        delivery_method,
        payment_method,
        payment_status: "pending",
        order_status: payment_method === "cod" ? "order_confirmed" : "pending_payment",
        razorpay_order_id: razorpayOrderId,
      })
      .select()
      .single();

    if (orderErr || !newOrder) {
      return jsonResponse({ error: orderErr?.message || "Failed to save order." }, 500);
    }

    await supabase.from("order_items").insert(
      orderItemsSnapshot.map((item) => ({ ...item, order_id: newOrder.id }))
    );

    await supabase.from("order_status_history").insert({
      order_id: newOrder.id,
      previous_status: null,
      new_status: newOrder.order_status,
      changed_by: user.id,
      changed_by_role: "customer",
      notes: payment_method === "cod" ? "COD order placed" : "Order created; awaiting Razorpay payment verification",
    });

    if (payment_method === "cod") {
      await supabase.rpc("deduct_order_inventory", { p_order_id: newOrder.id });
    }

    return jsonResponse({
      order_id: newOrder.id,
      order_number: orderNumber,
      razorpay_order_id: razorpayOrderId,
      razorpay_key_id: rzpKeyId || null,
      amount_paise: totalPaise,
      currency: "INR",
      breakdown: {
        subtotal_paise: subtotalPaise,
        bundle_discount_paise: bundleDiscountPaise,
        coupon_discount_paise: couponDiscountPaise,
        shipping_fee_paise: shippingFeePaise,
        tax_paise: taxPaise,
        total_paise: totalPaise,
      },
    });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected server error" }, 500);
  }
});
