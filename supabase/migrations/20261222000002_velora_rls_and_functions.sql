-- ============================================================================
-- VÉLORA — Direct Garment House (Erode)
-- Migration 002: RLS Policies, RBAC Helpers, Atomic RPCs & Analytics Views
-- ============================================================================

-- ----------------------------------------------------------------------------
-- ROLE HELPER FUNCTIONS (SECURITY DEFINER to avoid recursive RLS lookups)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_role(p_user_id UUID DEFAULT auth.uid())
RETURNS admin_role_enum LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM public.admin_users
  WHERE id = p_user_id AND is_active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin(p_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users WHERE id = p_user_id AND is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.has_admin_role(p_roles admin_role_enum[])
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE id = auth.uid() AND is_active = TRUE AND role = ANY(p_roles)
  );
$$;

-- ----------------------------------------------------------------------------
-- ATOMIC ORDER ID GENERATOR: VEL-YYYYMMDD-00001
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_order_number(p_date DATE DEFAULT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_seq INTEGER;
BEGIN
  INSERT INTO public.order_id_counters (order_date, last_seq)
  VALUES (p_date, 1)
  ON CONFLICT (order_date) DO UPDATE
    SET last_seq = public.order_id_counters.last_seq + 1
  RETURNING last_seq INTO v_seq;

  RETURN 'VEL-' || TO_CHAR(p_date, 'YYYYMMDD') || '-' || LPAD(v_seq::TEXT, 5, '0');
END;
$$;

-- ----------------------------------------------------------------------------
-- ATOMIC INVENTORY DEDUCTION (Prevents Overselling & Duplicate Deductions)
-- Called strictly from verified server-side Edge Functions (service_role)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.deduct_order_inventory(p_order_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_variant RECORD;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  -- Idempotency guard: never deduct twice
  IF v_order.inventory_deducted THEN
    RETURN jsonb_build_object('status', 'already_deducted', 'order_id', p_order_id);
  END IF;

  FOR v_item IN
    SELECT * FROM public.order_items WHERE order_id = p_order_id ORDER BY variant_id
  LOOP
    IF v_item.variant_id IS NULL THEN
      CONTINUE;
    END IF;

    SELECT * INTO v_variant
    FROM public.product_variants
    WHERE id = v_item.variant_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Variant % missing for order item %', v_item.variant_id, v_item.id;
    END IF;

    IF v_variant.stock_quantity < v_item.quantity THEN
      RAISE EXCEPTION 'Insufficient stock for SKU % (available %, required %)',
        v_variant.sku, v_variant.stock_quantity, v_item.quantity;
    END IF;

    UPDATE public.product_variants
    SET stock_quantity = stock_quantity - v_item.quantity
    WHERE id = v_variant.id;

    INSERT INTO public.inventory_movements (
      variant_id, product_id, delta, previous_qty, new_qty,
      reason, reference_type, reference_id, notes
    ) VALUES (
      v_variant.id, v_variant.product_id, -v_item.quantity,
      v_variant.stock_quantity, v_variant.stock_quantity - v_item.quantity,
      'order_deduction', 'order', v_order.order_number,
      'Verified payment inventory deduction'
    );
  END LOOP;

  UPDATE public.orders
  SET inventory_deducted = TRUE, updated_at = NOW()
  WHERE id = p_order_id;

  RETURN jsonb_build_object('status', 'deducted', 'order_id', p_order_id, 'order_number', v_order.order_number);
END;
$$;

-- ----------------------------------------------------------------------------
-- ATOMIC INVENTORY RESTORATION (Cancellations / Returns)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.restore_order_inventory(
  p_order_id UUID,
  p_reason TEXT DEFAULT 'cancellation_restore',
  p_performed_by UUID DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_variant RECORD;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  IF NOT v_order.inventory_deducted THEN
    RETURN jsonb_build_object('status', 'nothing_to_restore');
  END IF;

  FOR v_item IN SELECT * FROM public.order_items WHERE order_id = p_order_id LOOP
    IF v_item.variant_id IS NULL THEN CONTINUE; END IF;
    SELECT * INTO v_variant FROM public.product_variants WHERE id = v_item.variant_id FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;

    UPDATE public.product_variants
    SET stock_quantity = stock_quantity + v_item.quantity
    WHERE id = v_variant.id;

    INSERT INTO public.inventory_movements (
      variant_id, product_id, delta, previous_qty, new_qty,
      reason, reference_type, reference_id, performed_by, notes
    ) VALUES (
      v_variant.id, v_variant.product_id, v_item.quantity,
      v_variant.stock_quantity, v_variant.stock_quantity + v_item.quantity,
      p_reason, 'order', v_order.order_number, p_performed_by,
      'Automatic stock restore'
    );
  END LOOP;

  UPDATE public.orders
  SET inventory_deducted = FALSE, updated_at = NOW()
  WHERE id = p_order_id;

  RETURN jsonb_build_object('status', 'restored', 'order_number', v_order.order_number);
END;
$$;

-- ----------------------------------------------------------------------------
-- VERIFIED PURCHASE REVIEW ELIGIBILITY CHECK
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_review_product(p_product_id UUID, p_user_id UUID DEFAULT auth.uid())
RETURNS TABLE (eligible BOOLEAN, order_id UUID, order_item_id UUID, order_number TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    TRUE AS eligible,
    o.id AS order_id,
    oi.id AS order_item_id,
    o.order_number
  FROM public.orders o
  JOIN public.order_items oi ON oi.order_id = o.id
  WHERE o.user_id = p_user_id
    AND oi.product_id = p_product_id
    AND o.order_status = 'delivered'
    AND NOT EXISTS (
      SELECT 1 FROM public.product_reviews pr
      WHERE pr.product_id = p_product_id AND pr.user_id = p_user_id AND pr.order_id = o.id
    )
  ORDER BY o.created_at DESC
  LIMIT 1;
$$;

-- ----------------------------------------------------------------------------
-- ADMIN ACTIVITY LOGGER RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_admin_action(
  p_action TEXT,
  p_entity_type TEXT,
  p_entity_id TEXT,
  p_changes JSONB DEFAULT '{}'::JSONB
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_admin RECORD;
BEGIN
  SELECT * INTO v_admin FROM public.admin_users WHERE id = auth.uid() AND is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unauthorized: admin account required';
  END IF;

  INSERT INTO public.admin_activity_logs (admin_id, admin_email, admin_role, action, entity_type, entity_id, changes)
  VALUES (v_admin.id, v_admin.email, v_admin.role, p_action, p_entity_type, p_entity_id, p_changes);
END;
$$;

-- ----------------------------------------------------------------------------
-- ENABLE ROW LEVEL SECURITY ON ALL TABLES
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homepage_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.website_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.navigation_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotional_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wishlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wishlist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_id_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_delivery_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_reports ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- PROFILES & ADDRESSES (Strict Customer Isolation)
-- ----------------------------------------------------------------------------
CREATE POLICY "profiles_select_own" ON public.profiles
  FOR SELECT USING (auth.uid() = id OR public.has_admin_role(ARRAY['admin_orders', 'admin_analytics', 'super_admin']::admin_role_enum[]));

CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id
    AND phone_verified = (SELECT phone_verified FROM public.profiles WHERE id = auth.uid())
  );

CREATE POLICY "addresses_own_all" ON public.addresses
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "addresses_admin_read" ON public.addresses
  FOR SELECT USING (public.has_admin_role(ARRAY['admin_orders', 'admin_analytics', 'super_admin']::admin_role_enum[]));

-- ----------------------------------------------------------------------------
-- OTP, ADMIN USERS, LOGS & SECURITY EVENTS
-- ----------------------------------------------------------------------------
-- OTP verifications are accessed strictly by service_role Edge Functions
CREATE POLICY "otp_no_client_access" ON public.otp_verifications
  FOR ALL USING (FALSE);

CREATE POLICY "admin_users_self_read" ON public.admin_users
  FOR SELECT USING (id = auth.uid() OR public.has_admin_role(ARRAY['super_admin']::admin_role_enum[]));

CREATE POLICY "admin_users_super_write" ON public.admin_users
  FOR ALL USING (public.has_admin_role(ARRAY['super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['super_admin']::admin_role_enum[]));

CREATE POLICY "admin_logs_super_read" ON public.admin_activity_logs
  FOR SELECT USING (public.has_admin_role(ARRAY['super_admin']::admin_role_enum[]));

CREATE POLICY "security_events_super_read" ON public.security_events
  FOR SELECT USING (public.has_admin_role(ARRAY['super_admin']::admin_role_enum[]));

-- ----------------------------------------------------------------------------
-- CATALOGUE & PRODUCT COSTS (Admin 01 + Super Admin write; public reads published)
-- ----------------------------------------------------------------------------
CREATE POLICY "categories_public_read" ON public.categories
  FOR SELECT USING (is_active = TRUE OR public.is_admin());

CREATE POLICY "categories_admin_write" ON public.categories
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

CREATE POLICY "products_public_read" ON public.products
  FOR SELECT USING (
    (status = 'published' AND (published_at IS NULL OR published_at <= NOW()))
    OR public.is_admin()
  );

CREATE POLICY "products_admin_write" ON public.products
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

-- Cost price strictly hidden from customers & Admin 02
CREATE POLICY "product_costs_restricted" ON public.product_costs
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'admin_analytics', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

CREATE POLICY "product_images_public_read" ON public.product_images
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND p.status = 'published')
    OR public.is_admin()
  );

CREATE POLICY "product_images_admin_write" ON public.product_images
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

CREATE POLICY "variants_public_read" ON public.product_variants
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND p.status = 'published')
    OR public.is_admin()
  );

CREATE POLICY "variants_admin_write" ON public.product_variants
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

CREATE POLICY "inv_movements_admin_read" ON public.inventory_movements
  FOR SELECT USING (public.has_admin_role(ARRAY['admin_catalogue', 'admin_orders', 'admin_analytics', 'super_admin']::admin_role_enum[]));

CREATE POLICY "inv_movements_admin_insert" ON public.inventory_movements
  FOR INSERT WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

-- ----------------------------------------------------------------------------
-- WEBSITE CMS (Public reads published; Admin 01 + Super Admin write)
-- ----------------------------------------------------------------------------
CREATE POLICY "homepage_sections_public_read" ON public.homepage_sections
  FOR SELECT USING ((is_visible = TRUE AND status = 'published') OR public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));
CREATE POLICY "homepage_sections_admin_write" ON public.homepage_sections
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

CREATE POLICY "banners_public_read" ON public.banners
  FOR SELECT USING ((is_active = TRUE AND status = 'published') OR public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));
CREATE POLICY "banners_admin_write" ON public.banners
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

CREATE POLICY "website_content_public_read" ON public.website_content
  FOR SELECT USING (status = 'published' OR public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));
CREATE POLICY "website_content_admin_write" ON public.website_content
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

CREATE POLICY "nav_items_public_read" ON public.navigation_items
  FOR SELECT USING (is_active = TRUE OR public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));
CREATE POLICY "nav_items_admin_write" ON public.navigation_items
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

CREATE POLICY "campaigns_public_read" ON public.promotional_campaigns
  FOR SELECT USING (is_active = TRUE OR public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));
CREATE POLICY "campaigns_admin_write" ON public.promotional_campaigns
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

-- ----------------------------------------------------------------------------
-- CARTS, WISHLISTS, COUPONS, SETTINGS
-- ----------------------------------------------------------------------------
CREATE POLICY "carts_own" ON public.carts
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "cart_items_own" ON public.cart_items
  FOR ALL USING (EXISTS (SELECT 1 FROM public.carts c WHERE c.id = cart_id AND c.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.carts c WHERE c.id = cart_id AND c.user_id = auth.uid()));

CREATE POLICY "wishlists_own" ON public.wishlists
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "wishlist_items_own" ON public.wishlist_items
  FOR ALL USING (EXISTS (SELECT 1 FROM public.wishlists w WHERE w.id = wishlist_id AND w.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.wishlists w WHERE w.id = wishlist_id AND w.user_id = auth.uid()));

CREATE POLICY "coupons_public_read" ON public.coupons
  FOR SELECT USING (is_active = TRUE OR public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));
CREATE POLICY "coupons_admin_write" ON public.coupons
  FOR ALL USING (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_catalogue', 'super_admin']::admin_role_enum[]));

CREATE POLICY "store_settings_public_read" ON public.store_settings
  FOR SELECT USING (key IN ('shipping_rules', 'cod_enabled', 'store_info', 'announcement_bar') OR public.has_admin_role(ARRAY['super_admin']::admin_role_enum[]));
CREATE POLICY "store_settings_super_write" ON public.store_settings
  FOR ALL USING (public.has_admin_role(ARRAY['super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['super_admin']::admin_role_enum[]));

-- ----------------------------------------------------------------------------
-- ORDERS, ITEMS, PAYMENTS, REFUNDS, HISTORY & SHIPMENTS
-- ----------------------------------------------------------------------------
CREATE POLICY "orders_select_own_or_admin" ON public.orders
  FOR SELECT USING (
    auth.uid() = user_id
    OR public.has_admin_role(ARRAY['admin_orders', 'admin_analytics', 'super_admin']::admin_role_enum[])
  );

-- Orders are created strictly by Edge Functions (service_role); only Admin 02 / Super Admin can update statuses
CREATE POLICY "orders_admin_update" ON public.orders
  FOR UPDATE USING (public.has_admin_role(ARRAY['admin_orders', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_orders', 'super_admin']::admin_role_enum[]));

CREATE POLICY "order_items_select_own_or_admin" ON public.order_items
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND (o.user_id = auth.uid() OR public.has_admin_role(ARRAY['admin_orders', 'admin_analytics', 'super_admin']::admin_role_enum[])))
  );

CREATE POLICY "payments_select_own_or_admin" ON public.payments
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND (o.user_id = auth.uid() OR public.has_admin_role(ARRAY['admin_orders', 'admin_analytics', 'super_admin']::admin_role_enum[])))
  );

CREATE POLICY "refunds_select_own_or_admin" ON public.refunds
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND (o.user_id = auth.uid() OR public.has_admin_role(ARRAY['admin_orders', 'admin_analytics', 'super_admin']::admin_role_enum[])))
  );

CREATE POLICY "order_history_select" ON public.order_status_history
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND (o.user_id = auth.uid() OR public.has_admin_role(ARRAY['admin_orders', 'admin_analytics', 'super_admin']::admin_role_enum[])))
  );

CREATE POLICY "order_history_admin_insert" ON public.order_status_history
  FOR INSERT WITH CHECK (public.has_admin_role(ARRAY['admin_orders', 'super_admin']::admin_role_enum[]));

CREATE POLICY "webhook_events_no_client" ON public.webhook_events
  FOR ALL USING (FALSE);

CREATE POLICY "order_id_counters_no_client" ON public.order_id_counters
  FOR ALL USING (FALSE);

CREATE POLICY "shipments_select" ON public.shipments
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND (o.user_id = auth.uid() OR public.has_admin_role(ARRAY['admin_orders', 'admin_analytics', 'super_admin']::admin_role_enum[])))
  );
CREATE POLICY "shipments_admin_write" ON public.shipments
  FOR ALL USING (public.has_admin_role(ARRAY['admin_orders', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_orders', 'super_admin']::admin_role_enum[]));

CREATE POLICY "shipment_events_select" ON public.shipment_events
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND (o.user_id = auth.uid() OR public.has_admin_role(ARRAY['admin_orders', 'admin_analytics', 'super_admin']::admin_role_enum[])))
  );
CREATE POLICY "shipment_events_admin_insert" ON public.shipment_events
  FOR INSERT WITH CHECK (public.has_admin_role(ARRAY['admin_orders', 'super_admin']::admin_role_enum[]));

-- ----------------------------------------------------------------------------
-- NOTIFICATIONS & LOGS
-- ----------------------------------------------------------------------------
CREATE POLICY "notifications_select_own_or_admin" ON public.notifications
  FOR SELECT USING (auth.uid() = user_id OR public.has_admin_role(ARRAY['admin_orders', 'super_admin']::admin_role_enum[]));

CREATE POLICY "notif_logs_super_admin_read" ON public.notification_delivery_logs
  FOR SELECT USING (public.has_admin_role(ARRAY['super_admin', 'admin_orders']::admin_role_enum[]));

-- ----------------------------------------------------------------------------
-- VERIFIED-PURCHASE REVIEWS
-- ----------------------------------------------------------------------------
CREATE POLICY "reviews_public_read" ON public.product_reviews
  FOR SELECT USING (status = 'approved' OR auth.uid() = user_id OR public.has_admin_role(ARRAY['admin_analytics', 'super_admin']::admin_role_enum[]));

CREATE POLICY "reviews_verified_insert" ON public.product_reviews
  FOR INSERT WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.orders o
      JOIN public.order_items oi ON oi.order_id = o.id
      WHERE o.id = order_id
        AND o.user_id = auth.uid()
        AND o.order_status = 'delivered'
        AND oi.product_id = product_id
    )
  );

CREATE POLICY "reviews_admin_moderate" ON public.product_reviews
  FOR UPDATE USING (public.has_admin_role(ARRAY['admin_analytics', 'super_admin']::admin_role_enum[]))
  WITH CHECK (public.has_admin_role(ARRAY['admin_analytics', 'super_admin']::admin_role_enum[]));

CREATE POLICY "review_images_public_read" ON public.review_images
  FOR SELECT USING (TRUE);
CREATE POLICY "review_images_owner_insert" ON public.review_images
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM public.product_reviews pr WHERE pr.id = review_id AND pr.user_id = auth.uid())
  );

CREATE POLICY "review_reports_insert_auth" ON public.review_reports
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "review_reports_admin_manage" ON public.review_reports
  FOR ALL USING (public.has_admin_role(ARRAY['admin_analytics', 'super_admin']::admin_role_enum[]));

-- ----------------------------------------------------------------------------
-- ANALYTICS VIEWS (Admin 03 + Super Admin — Strictly Separates Gross/Refunds/Net)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_financial_summary WITH (security_invoker = TRUE) AS
SELECT
  DATE_TRUNC('day', o.created_at AT TIME ZONE 'Asia/Kolkata')::DATE AS report_date,
  COUNT(*) FILTER (WHERE o.payment_status IN ('captured', 'partially_refunded', 'refunded')) AS paid_orders_count,
  COUNT(*) FILTER (WHERE o.payment_status = 'pending') AS pending_orders_count,
  COUNT(*) FILTER (WHERE o.payment_status = 'failed') AS failed_orders_count,
  COALESCE(SUM(o.total_paise) FILTER (WHERE o.payment_status IN ('captured', 'partially_refunded', 'refunded')), 0) AS gross_sales_paise,
  COALESCE(SUM(o.bundle_discount_paise + o.coupon_discount_paise) FILTER (WHERE o.payment_status IN ('captured', 'partially_refunded', 'refunded')), 0) AS total_discounts_paise,
  COALESCE(SUM(o.shipping_fee_paise) FILTER (WHERE o.payment_status IN ('captured', 'partially_refunded', 'refunded')), 0) AS delivery_charges_paise,
  COALESCE(SUM(o.total_paise) FILTER (WHERE o.payment_status = 'pending'), 0) AS pending_payments_paise,
  COALESCE((
    SELECT SUM(r.amount_paise) FROM public.refunds r
    WHERE r.order_id = ANY(ARRAY_AGG(o.id)) AND r.status = 'processed'
  ), 0) AS refunds_paise,
  COALESCE(SUM(o.total_paise) FILTER (WHERE o.payment_status IN ('captured', 'partially_refunded', 'refunded')), 0)
    - COALESCE((
        SELECT SUM(r.amount_paise) FROM public.refunds r
        WHERE r.order_id = ANY(ARRAY_AGG(o.id)) AND r.status = 'processed'
      ), 0) AS net_revenue_paise
FROM public.orders o
GROUP BY 1
ORDER BY 1 DESC;

CREATE OR REPLACE VIEW public.v_product_performance WITH (security_invoker = TRUE) AS
SELECT
  p.id AS product_id,
  p.sku,
  p.name,
  c.name AS category_name,
  p.total_stock,
  COALESCE(SUM(oi.quantity) FILTER (WHERE o.payment_status IN ('captured', 'partially_refunded')), 0) AS units_sold,
  COALESCE(SUM(oi.line_total_paise) FILTER (WHERE o.payment_status IN ('captured', 'partially_refunded')), 0) AS revenue_paise,
  COUNT(DISTINCT pr.id) FILTER (WHERE pr.status = 'approved') AS review_count,
  ROUND(AVG(pr.rating) FILTER (WHERE pr.status = 'approved'), 2) AS avg_rating
FROM public.products p
LEFT JOIN public.categories c ON c.id = p.category_id
LEFT JOIN public.order_items oi ON oi.product_id = p.id
LEFT JOIN public.orders o ON o.id = oi.order_id
LEFT JOIN public.product_reviews pr ON pr.product_id = p.id
GROUP BY p.id, p.sku, p.name, c.name, p.total_stock;
