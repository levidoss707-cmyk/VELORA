-- ============================================================================
-- VÉLORA — Direct Garment House (Erode)
-- Migration 001: Complete Production Relational Database Schema
-- Target: Supabase PostgreSQL 15+
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- ----------------------------------------------------------------------------
-- ENUMS
-- ----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE admin_role_enum AS ENUM (
    'admin_catalogue',   -- Admin 01: Catalogue & Website Content Manager
    'admin_orders',      -- Admin 02: Order & Shipping Manager
    'admin_analytics',   -- Admin 03: Business Analytics, Customer & Review Manager
    'super_admin'        -- Super Admin: Full Owner Control Panel
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE product_status_enum AS ENUM ('draft', 'scheduled', 'published', 'archived');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE order_status_enum AS ENUM (
    'pending_payment',
    'payment_confirmed',
    'order_confirmed',
    'processing',
    'packed',
    'shipped',
    'out_for_delivery',
    'delivered',
    'cancelled',
    'return_requested',
    'return_approved',
    'returned',
    'refund_initiated',
    'refund_completed',
    'delivery_failed'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_status_enum AS ENUM (
    'pending',
    'authorized',
    'captured',
    'failed',
    'partially_refunded',
    'refunded'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_method_enum AS ENUM ('upi', 'card', 'netbanking', 'wallet', 'cod', 'other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE tracking_source_enum AS ENUM ('courier_api', 'manual_admin', 'system');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE notification_channel_enum AS ENUM ('email', 'sms', 'in_app');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE review_status_enum AS ENUM ('pending', 'approved', 'hidden', 'flagged');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- UPDATED_AT TRIGGER HELPER
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. AUTHENTICATION, PROFILES, ADMIN RBAC & SECURITY
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id                UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  customer_code     TEXT UNIQUE NOT NULL DEFAULT ('CUS-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 8))),
  full_name         TEXT NOT NULL DEFAULT '',
  email             CITEXT UNIQUE,
  country_code      TEXT NOT NULL DEFAULT '+91' CHECK (country_code ~ '^\+[1-9][0-9]{0,3}$'),
  phone_number      TEXT,
  phone_e164        TEXT,
  phone_verified    BOOLEAN NOT NULL DEFAULT FALSE,
  phone_verified_at TIMESTAMPTZ,
  avatar_url        TEXT,
  auth_provider     TEXT NOT NULL DEFAULT 'email',
  preferences       JSONB NOT NULL DEFAULT '{"marketing_email": true, "marketing_sms": true}'::JSONB,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enforce unique VERIFIED phone numbers (allows unverified drafts while blocking duplicate verified mobiles)
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_unique_verified_phone
  ON public.profiles (phone_e164)
  WHERE phone_verified = TRUE AND phone_e164 IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(email);
CREATE INDEX IF NOT EXISTS idx_profiles_customer_code ON public.profiles(customer_code);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.otp_verifications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_e164    TEXT NOT NULL,
  otp_hash      TEXT NOT NULL,
  purpose       TEXT NOT NULL DEFAULT 'phone_verification',
  attempts      INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 5,
  expires_at    TIMESTAMPTZ NOT NULL,
  verified_at   TIMESTAMPTZ,
  request_ip    TEXT,
  provider_ref  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_otp_phone_created ON public.otp_verifications(phone_e164, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_otp_user_created ON public.otp_verifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.admin_users (
  id                UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  admin_code        TEXT UNIQUE NOT NULL,
  full_name         TEXT NOT NULL,
  email             CITEXT UNIQUE NOT NULL,
  role              admin_role_enum NOT NULL,
  permissions       JSONB NOT NULL DEFAULT '{}'::JSONB,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  suspended_at      TIMESTAMPTZ,
  suspended_reason  TEXT,
  last_login_at     TIMESTAMPTZ,
  created_by        UUID REFERENCES auth.users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_users_role ON public.admin_users(role) WHERE is_active = TRUE;

CREATE TRIGGER trg_admin_users_updated_at
  BEFORE UPDATE ON public.admin_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.admin_activity_logs (
  id            BIGSERIAL PRIMARY KEY,
  admin_id      UUID REFERENCES public.admin_users(id) ON DELETE SET NULL,
  admin_email   TEXT,
  admin_role    admin_role_enum,
  action        TEXT NOT NULL,
  entity_type   TEXT NOT NULL,
  entity_id     TEXT,
  changes       JSONB NOT NULL DEFAULT '{}'::JSONB,
  ip_address    TEXT,
  user_agent    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_logs_admin ON public.admin_activity_logs(admin_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_logs_entity ON public.admin_activity_logs(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS public.security_events (
  id            BIGSERIAL PRIMARY KEY,
  event_type    TEXT NOT NULL,
  severity      TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  user_id       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  details       JSONB NOT NULL DEFAULT '{}'::JSONB,
  ip_address    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_events_created ON public.security_events(created_at DESC);

CREATE TABLE IF NOT EXISTS public.addresses (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label                 TEXT NOT NULL DEFAULT 'Home',
  recipient_name        TEXT NOT NULL,
  phone_e164            TEXT NOT NULL,
  house_flat            TEXT NOT NULL,
  street_locality       TEXT NOT NULL,
  landmark              TEXT,
  city                  TEXT NOT NULL,
  state                 TEXT NOT NULL,
  pincode               TEXT NOT NULL CHECK (pincode ~ '^[0-9]{6}$'),
  country               TEXT NOT NULL DEFAULT 'India',
  delivery_instructions TEXT,
  is_default            BOOLEAN NOT NULL DEFAULT FALSE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_addresses_user ON public.addresses(user_id);

CREATE TRIGGER trg_addresses_updated_at
  BEFORE UPDATE ON public.addresses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Auto-profile trigger when a new auth.users row is created (email or Google OAuth)
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name TEXT;
  v_avatar TEXT;
  v_provider TEXT;
BEGIN
  v_name := COALESCE(
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'name',
    SPLIT_PART(COALESCE(NEW.email, ''), '@', 1),
    ''
  );
  v_avatar := COALESCE(NEW.raw_user_meta_data->>'avatar_url', NEW.raw_user_meta_data->>'picture');
  v_provider := COALESCE(NEW.raw_app_meta_data->>'provider', 'email');

  INSERT INTO public.profiles (id, full_name, email, avatar_url, auth_provider)
  VALUES (NEW.id, v_name, NEW.email, v_avatar, v_provider)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- ----------------------------------------------------------------------------
-- 2. PRODUCT CATALOGUE, IMAGES, VARIANTS & INVENTORY MOVEMENTS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.categories (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id       UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  name            TEXT NOT NULL,
  slug            TEXT UNIQUE NOT NULL,
  description     TEXT,
  image_url       TEXT,
  display_order   INTEGER NOT NULL DEFAULT 0,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_categories_updated_at
  BEFORE UPDATE ON public.categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.products (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku                     TEXT UNIQUE NOT NULL,
  slug                    TEXT UNIQUE NOT NULL,
  name                    TEXT NOT NULL,
  description             TEXT NOT NULL DEFAULT '',
  category_id             UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  subcategory             TEXT,
  brand                   TEXT NOT NULL DEFAULT 'VÉLORA',
  gender                  TEXT NOT NULL DEFAULT 'Men' CHECK (gender IN ('Men', 'Women', 'Unisex')),
  tags                    TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  status                  product_status_enum NOT NULL DEFAULT 'draft',
  is_featured             BOOLEAN NOT NULL DEFAULT FALSE,
  is_new_arrival          BOOLEAN NOT NULL DEFAULT FALSE,
  is_best_seller          BOOLEAN NOT NULL DEFAULT FALSE,
  badge_text              TEXT,
  regular_price_paise     BIGINT NOT NULL CHECK (regular_price_paise >= 0),
  sale_price_paise        BIGINT CHECK (sale_price_paise IS NULL OR sale_price_paise >= 0),
  discount_pct            NUMERIC(5,2) GENERATED ALWAYS AS (
    CASE
      WHEN sale_price_paise IS NOT NULL AND regular_price_paise > 0 AND sale_price_paise < regular_price_paise
      THEN ROUND(((regular_price_paise - sale_price_paise)::NUMERIC / regular_price_paise::NUMERIC) * 100, 2)
      ELSE 0
    END
  ) STORED,
  tax_rate_pct            NUMERIC(5,2) NOT NULL DEFAULT 5.00,
  pricing_status          TEXT NOT NULL DEFAULT 'active' CHECK (pricing_status IN ('active', 'scheduled', 'hidden')),
  fabric                  TEXT,
  material                TEXT,
  weave                   TEXT,
  gsm                     TEXT,
  fit_type                TEXT,
  sleeve_type             TEXT,
  neck_type               TEXT,
  pattern                 TEXT,
  care_instructions       TEXT,
  country_of_origin       TEXT NOT NULL DEFAULT 'India',
  return_eligible         BOOLEAN NOT NULL DEFAULT TRUE,
  return_window_days      INTEGER NOT NULL DEFAULT 5,
  specifications          JSONB NOT NULL DEFAULT '{}'::JSONB,
  custom_fields           JSONB NOT NULL DEFAULT '{}'::JSONB,
  bundle_eligible         BOOLEAN NOT NULL DEFAULT TRUE,
  published_at            TIMESTAMPTZ,
  scheduled_publish_at    TIMESTAMPTZ,
  total_stock             INTEGER NOT NULL DEFAULT 0,
  popularity_score        INTEGER NOT NULL DEFAULT 0,
  created_by              UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_status ON public.products(status);
CREATE INDEX IF NOT EXISTS idx_products_category ON public.products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_featured ON public.products(is_featured) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS idx_products_tags ON public.products USING GIN(tags);

CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Admin-only cost table so internal cost price is NEVER exposed to public/customer queries
CREATE TABLE IF NOT EXISTS public.product_costs (
  product_id          UUID PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  cost_price_paise    BIGINT NOT NULL CHECK (cost_price_paise >= 0),
  packing_pay_paise   BIGINT NOT NULL DEFAULT 3500 CHECK (packing_pay_paise >= 0),
  internal_notes      TEXT,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.product_images (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  color_name      TEXT,
  storage_path    TEXT NOT NULL,
  image_url       TEXT NOT NULL,
  image_name      TEXT NOT NULL DEFAULT 'Product View',
  description     TEXT,
  position        INTEGER NOT NULL DEFAULT 0,
  is_primary      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_images_product ON public.product_images(product_id, position);

CREATE TABLE IF NOT EXISTS public.product_variants (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id            UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  sku                   TEXT UNIQUE NOT NULL,
  color_name            TEXT NOT NULL,
  color_hex             TEXT NOT NULL DEFAULT '#1A1817',
  color_accent_hex      TEXT,
  size                  TEXT NOT NULL,
  stock_quantity        INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  reserved_quantity     INTEGER NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
  low_stock_threshold   INTEGER NOT NULL DEFAULT 3,
  price_override_paise  BIGINT CHECK (price_override_paise IS NULL OR price_override_paise >= 0),
  is_available          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, color_name, size)
);

CREATE INDEX IF NOT EXISTS idx_variants_product ON public.product_variants(product_id);
CREATE INDEX IF NOT EXISTS idx_variants_low_stock ON public.product_variants(stock_quantity) WHERE is_available = TRUE;

CREATE TRIGGER trg_variants_updated_at
  BEFORE UPDATE ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Auto-recompute products.total_stock whenever variants change
CREATE OR REPLACE FUNCTION public.recompute_product_total_stock()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_pid UUID;
BEGIN
  v_pid := COALESCE(NEW.product_id, OLD.product_id);
  UPDATE public.products p
  SET total_stock = COALESCE((
    SELECT SUM(v.stock_quantity)
    FROM public.product_variants v
    WHERE v.product_id = v_pid AND v.is_available = TRUE
  ), 0)
  WHERE p.id = v_pid;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_recompute_stock ON public.product_variants;
CREATE TRIGGER trg_recompute_stock
  AFTER INSERT OR UPDATE OR DELETE ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION public.recompute_product_total_stock();

CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id              BIGSERIAL PRIMARY KEY,
  variant_id      UUID NOT NULL REFERENCES public.product_variants(id) ON DELETE CASCADE,
  product_id      UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  delta           INTEGER NOT NULL,
  previous_qty    INTEGER NOT NULL,
  new_qty         INTEGER NOT NULL,
  reason          TEXT NOT NULL, -- 'order_deduction', 'restock', 'admin_adjustment', 'cancellation_restore', 'return_restore'
  reference_type  TEXT,
  reference_id    TEXT,
  performed_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inv_movements_variant ON public.inventory_movements(variant_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. WEBSITE CONTENT MANAGER (NO-CODE CMS)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.homepage_sections (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  section_key     TEXT UNIQUE NOT NULL,
  title           TEXT NOT NULL,
  subtitle        TEXT,
  section_type    TEXT NOT NULL, -- 'hero', 'categories', 'new_arrivals', 'collection', 'best_sellers', 'combo', 'story', 'trust', 'newsletter', 'promo'
  content         JSONB NOT NULL DEFAULT '{}'::JSONB,
  display_order   INTEGER NOT NULL DEFAULT 0,
  is_visible      BOOLEAN NOT NULL DEFAULT TRUE,
  status          TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  updated_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.banners (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  placement       TEXT NOT NULL DEFAULT 'hero_desktop', -- 'hero_desktop', 'hero_mobile', 'announcement', 'promo_strip'
  heading         TEXT NOT NULL,
  subheading      TEXT,
  image_url       TEXT,
  mobile_image_url TEXT,
  cta_label       TEXT,
  cta_url         TEXT,
  display_order   INTEGER NOT NULL DEFAULT 0,
  starts_at       TIMESTAMPTZ,
  ends_at         TIMESTAMPTZ,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  status          TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.website_content (
  key             TEXT PRIMARY KEY,
  value           JSONB NOT NULL DEFAULT '{}'::JSONB,
  description     TEXT,
  status          TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  updated_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.navigation_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  location        TEXT NOT NULL DEFAULT 'header_desktop', -- 'header_desktop', 'footer_shop', 'footer_transparency', 'mobile_drawer'
  label           TEXT NOT NULL,
  url             TEXT NOT NULL,
  parent_id       UUID REFERENCES public.navigation_items(id) ON DELETE CASCADE,
  display_order   INTEGER NOT NULL DEFAULT 0,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.promotional_campaigns (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  slug            TEXT UNIQUE NOT NULL,
  description     TEXT,
  discount_type   TEXT NOT NULL CHECK (discount_type IN ('bundle_pct', 'flat', 'percent', 'free_shipping')),
  rules           JSONB NOT NULL DEFAULT '{}'::JSONB,
  starts_at       TIMESTAMPTZ,
  ends_at         TIMESTAMPTZ,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 4. SHOPPING: CARTS, WISHLISTS, COUPONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.carts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID UNIQUE NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  applied_coupons TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cart_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id         UUID NOT NULL REFERENCES public.carts(id) ON DELETE CASCADE,
  product_id      UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  variant_id      UUID NOT NULL REFERENCES public.product_variants(id) ON DELETE CASCADE,
  quantity        INTEGER NOT NULL CHECK (quantity > 0),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (cart_id, variant_id)
);

CREATE TABLE IF NOT EXISTS public.wishlists (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID UNIQUE NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.wishlist_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wishlist_id     UUID NOT NULL REFERENCES public.wishlists(id) ON DELETE CASCADE,
  product_id      UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  variant_id      UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (wishlist_id, product_id)
);

CREATE TABLE IF NOT EXISTS public.coupons (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code                CITEXT UNIQUE NOT NULL,
  label               TEXT NOT NULL,
  description         TEXT,
  discount_type       TEXT NOT NULL CHECK (discount_type IN ('flat', 'percent', 'free_express')),
  value               NUMERIC(10,2) NOT NULL CHECK (value >= 0),
  max_discount_paise  BIGINT,
  min_subtotal_paise  BIGINT NOT NULL DEFAULT 0,
  applies_to          TEXT NOT NULL DEFAULT 'all' CHECK (applies_to IN ('all', 'eligible', 'shipping')),
  stackable           BOOLEAN NOT NULL DEFAULT FALSE,
  first_order_only    BOOLEAN NOT NULL DEFAULT FALSE,
  usage_limit         INTEGER,
  usage_count         INTEGER NOT NULL DEFAULT 0,
  starts_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at          TIMESTAMPTZ,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.store_settings (
  key             TEXT PRIMARY KEY,
  value           JSONB NOT NULL,
  description     TEXT,
  updated_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 5. ORDERS, IMMUTABLE ORDER ITEMS, PAYMENTS, REFUNDS & AUDIT HISTORY
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_id_counters (
  order_date DATE PRIMARY KEY,
  last_seq   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.orders (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number            TEXT UNIQUE NOT NULL, -- e.g. VEL-20261222-00125
  user_id                 UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  customer_name           TEXT NOT NULL,
  customer_email          CITEXT NOT NULL,
  customer_phone_e164     TEXT NOT NULL,
  shipping_address        JSONB NOT NULL, -- Immutable snapshot of delivery address
  subtotal_paise          BIGINT NOT NULL CHECK (subtotal_paise >= 0),
  bundle_discount_paise   BIGINT NOT NULL DEFAULT 0,
  coupon_discount_paise   BIGINT NOT NULL DEFAULT 0,
  applied_coupons         TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  shipping_fee_paise      BIGINT NOT NULL DEFAULT 0,
  tax_paise               BIGINT NOT NULL DEFAULT 0,
  total_paise             BIGINT NOT NULL CHECK (total_paise >= 0),
  currency                TEXT NOT NULL DEFAULT 'INR',
  delivery_method         TEXT NOT NULL DEFAULT 'standard' CHECK (delivery_method IN ('standard', 'express')),
  payment_method          payment_method_enum NOT NULL DEFAULT 'upi',
  payment_status          payment_status_enum NOT NULL DEFAULT 'pending',
  order_status            order_status_enum NOT NULL DEFAULT 'pending_payment',
  inventory_deducted      BOOLEAN NOT NULL DEFAULT FALSE,
  razorpay_order_id       TEXT UNIQUE,
  razorpay_payment_id     TEXT,
  cancellation_reason     TEXT,
  return_reason           TEXT,
  expected_delivery_date  DATE,
  notes                   TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON public.orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_number ON public.orders(order_number);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(order_status, payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_phone ON public.orders(customer_phone_e164);
CREATE INDEX IF NOT EXISTS idx_orders_created ON public.orders(created_at DESC);

CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Immutable snapshot of purchased items — unaffected by later catalogue edits
CREATE TABLE IF NOT EXISTS public.order_items (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id          UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id          UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  product_name        TEXT NOT NULL,
  product_sku         TEXT NOT NULL,
  variant_sku         TEXT NOT NULL,
  product_image_url   TEXT,
  selected_color      TEXT NOT NULL,
  selected_size       TEXT NOT NULL,
  quantity            INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paise    BIGINT NOT NULL CHECK (unit_price_paise >= 0),
  line_total_paise    BIGINT NOT NULL CHECK (line_total_paise >= 0),
  tax_rate_pct        NUMERIC(5,2) NOT NULL DEFAULT 5.00,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON public.order_items(product_id);

CREATE TABLE IF NOT EXISTS public.payments (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  provider              TEXT NOT NULL DEFAULT 'razorpay',
  provider_order_id     TEXT,
  provider_payment_id   TEXT UNIQUE,
  provider_signature    TEXT,
  amount_paise          BIGINT NOT NULL CHECK (amount_paise >= 0),
  currency              TEXT NOT NULL DEFAULT 'INR',
  method                TEXT,
  status                payment_status_enum NOT NULL DEFAULT 'pending',
  signature_verified    BOOLEAN NOT NULL DEFAULT FALSE,
  raw_response          JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_order ON public.payments(order_id);

CREATE TABLE IF NOT EXISTS public.refunds (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  payment_id          UUID REFERENCES public.payments(id) ON DELETE SET NULL,
  provider_refund_id  TEXT UNIQUE,
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0),
  reason              TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated', 'processed', 'failed')),
  initiated_by        UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  raw_response        JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Immutable order status history (NEVER delete rows)
CREATE TABLE IF NOT EXISTS public.order_status_history (
  id                BIGSERIAL PRIMARY KEY,
  order_id          UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  previous_status   order_status_enum,
  new_status        order_status_enum NOT NULL,
  changed_by        UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_by_role   TEXT,
  notes             TEXT,
  courier_update    JSONB,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_history_order ON public.order_status_history(order_id, created_at ASC);

-- Webhook idempotency table
CREATE TABLE IF NOT EXISTS public.webhook_events (
  id                BIGSERIAL PRIMARY KEY,
  provider          TEXT NOT NULL,
  event_id          TEXT NOT NULL,
  event_type        TEXT NOT NULL,
  payload           JSONB NOT NULL DEFAULT '{}'::JSONB,
  signature_valid   BOOLEAN NOT NULL DEFAULT FALSE,
  processed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, event_id)
);

-- ----------------------------------------------------------------------------
-- 6. SHIPPING & TRACKING
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shipments (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              UUID UNIQUE NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  provider              TEXT NOT NULL DEFAULT 'manual', -- 'shiprocket', 'manual', etc.
  shiprocket_order_id   TEXT,
  shiprocket_shipment_id TEXT,
  courier_name          TEXT,
  awb_number            TEXT,
  tracking_url          TEXT,
  label_url             TEXT,
  tracking_source       tracking_source_enum NOT NULL DEFAULT 'manual_admin',
  current_status        TEXT,
  estimated_delivery    DATE,
  shipped_at            TIMESTAMPTZ,
  delivered_at          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipments_awb ON public.shipments(awb_number);

CREATE TABLE IF NOT EXISTS public.shipment_events (
  id                BIGSERIAL PRIMARY KEY,
  shipment_id       UUID NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
  order_id          UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  status            TEXT NOT NULL,
  location          TEXT,
  description       TEXT,
  source            tracking_source_enum NOT NULL DEFAULT 'manual_admin',
  event_time        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  raw_payload       JSONB,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipment_events_shipment ON public.shipment_events(shipment_id, event_time DESC);

-- ----------------------------------------------------------------------------
-- 7. NOTIFICATIONS & DELIVERY LOGS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  order_id            UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  notification_type   TEXT NOT NULL, -- 'welcome', 'order_confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'refund_processed'
  channel             notification_channel_enum NOT NULL,
  recipient           TEXT NOT NULL,
  subject             TEXT,
  body                TEXT NOT NULL,
  idempotency_key     TEXT UNIQUE,
  status              TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notification_delivery_logs (
  id                  BIGSERIAL PRIMARY KEY,
  notification_id     UUID NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  provider            TEXT NOT NULL, -- 'resend', 'msg91'
  provider_message_id TEXT,
  delivery_status     TEXT NOT NULL,
  retry_count         INTEGER NOT NULL DEFAULT 0,
  provider_response   JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_logs_notification ON public.notification_delivery_logs(notification_id);

-- ----------------------------------------------------------------------------
-- 8. VERIFIED-PURCHASE PRODUCT REVIEWS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_reviews (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id          UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  user_id             UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id            UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id       UUID REFERENCES public.order_items(id) ON DELETE SET NULL,
  rating              INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title               TEXT NOT NULL,
  body                TEXT NOT NULL,
  is_verified_purchase BOOLEAN NOT NULL DEFAULT TRUE,
  status              review_status_enum NOT NULL DEFAULT 'approved',
  admin_reply         TEXT,
  admin_reply_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  admin_reply_at      TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, user_id, order_id)
);

CREATE INDEX IF NOT EXISTS idx_reviews_product ON public.product_reviews(product_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.review_images (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id       UUID NOT NULL REFERENCES public.product_reviews(id) ON DELETE CASCADE,
  storage_path    TEXT NOT NULL,
  image_url       TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.review_reports (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id       UUID NOT NULL REFERENCES public.product_reviews(id) ON DELETE CASCADE,
  reported_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reason          TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
