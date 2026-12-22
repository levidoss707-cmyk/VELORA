# VÉLORA — Full-Stack Production E-Commerce Platform

Complete Supabase-backed e-commerce platform for **VÉLORA (Direct Garment House, Erode)**, preserving the original storefront's visual identity, typography, 8-block stylesheet architecture, desktop/mobile layout separation, clean 2-button PDP, and Packing + Delivery Fee presentation.

## Architecture

- **Frontend (`index.html`, `js/config.js`, `js/velora-supabase.js`)**: Preserved HTML/CSS/JS storefront connected to Supabase Auth, PostgreSQL, Storage, Edge Functions, and Razorpay Checkout. Zero secret keys in frontend code.
- **Admin Console (`admin/index.html`, `admin/admin.css`, `admin/admin.js`)**: Independent role-based login with strict Row-Level Security across four roles:
  - **Admin 01 (`admin_catalogue`)** — No-code product catalogue manager, multi-image uploader/reordering, Size × Colour variant stock matrix, categories, CMS banners/sections/announcement bar, coupons.
  - **Admin 02 (`admin_orders`)** — Order search & fulfillment, manual courier/AWB/tracking updates (distinct from Shiprocket courier-confirmed tracking), status history, notifications, returns.
  - **Admin 03 (`admin_analytics`)** — Financial analytics (gross, refunds, net, pending, discounts, delivery fees), customer insights, stock performance, review moderation.
  - **Super Admin (`super_admin`)** — Admin account creation/suspension/role control, Razorpay refunds, COD/shipping store settings, activity & security audit logs.
- **Database (`supabase/migrations/`, `supabase/seed.sql`)**: PostgreSQL schema with 8 enums, 30+ tables, RLS on every table, `generate_order_number()` (`VEL-YYYYMMDD-NNNNN`), `deduct_order_inventory()` with `FOR UPDATE` row locking and idempotency, `restore_order_inventory()`, `can_review_product()`, storage buckets, and 10 authentic VÉLORA seed products (zero fake orders or reviews).
- **Backend Operations (`supabase/functions/`)**:
  - `send-otp` — MSG91 DLT `+91` OTP with 45s cooldown, 5/hr rate limit, SHA-256 hashing, and duplicate verified phone blocking.
  - `verify-otp` — Constant-time hash verification, attempt limiting, sets `phone_verified = true`, triggers welcome email.
  - `create-razorpay-order` — Requires verified mobile number, recalculates price/stock/coupon/shipping/tax authoritatively from DB, creates immutable `order_items` snapshot, creates Razorpay order (or COD if enabled).
  - `verify-razorpay-payment` — Server-side HMAC-SHA256 signature verification, idempotent confirmation, atomic inventory deduction, cart clearing, email/SMS notification dispatch.
  - `razorpay-webhook` — Signature-verified webhook handling `payment.captured`, `order.paid`, `payment.failed`, `refund.processed` with `webhook_events` idempotency.
  - `send-notification` — Transactional emails via Resend + DLT SMS via MSG91 with delivery logs.
  - `shiprocket-sync` — Shiprocket AWB tracking sync + manual admin update support (`tracking_source` explicitly distinguished).
  - `process-refund` — Super Admin Razorpay Refunds API + optional inventory restoration.
  - `admin-manage-users` — Super Admin account lifecycle management.

## Quick Start

1. Follow `docs/DEPLOYMENT_GUIDE.md` to create your Supabase project, apply migrations & seed data, configure secrets, and deploy Edge Functions.
2. Fill **only** the public values in `js/config.js` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, optional `RAZORPAY_KEY_ID`).
3. Host the static files (`index.html`, `js/`, `admin/`) on Cloudflare Pages, Vercel, Netlify, or GitHub Pages with HTTPS.
4. Run through `docs/TESTING_CHECKLIST.md` and `docs/PRODUCTION_CHECKLIST.md` before accepting live orders.

## Honesty & Security Guarantee

This build contains **zero hardcoded secret keys**, **zero fabricated orders or reviews**, and **zero simulated payments, OTPs, shipments, or notifications**. Until real credentials are configured, external actions fail closed with explicit setup messages.
