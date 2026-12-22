# VÉLORA — End-to-End Testing Checklist

Run these checks on staging (Razorpay Test Mode) before switching to live keys.

## Customer Auth & Mandatory OTP
- [ ] Email/password sign-up sends confirmation email and creates `profiles` row.
- [ ] Google OAuth login retrieves user name/email and immediately prompts mandatory `+91` OTP verification.
- [ ] `send-otp` rejects invalid numbers, enforces 45s cooldown, enforces 5/hr rate limit, and blocks duplicate verified numbers.
- [ ] `verify-otp` rejects wrong/expired OTPs and marks `phone_verified = true` on valid 6-digit OTP.
- [ ] Checkout is blocked server-side (`create-razorpay-order`) when `phone_verified` is `false`.
- [ ] Forgot Password sends a working reset email; Sign Out clears session cleanly.

## Storefront & Shopping Flow
- [ ] Desktop and mobile layouts match original VÉLORA design; mobile PDP shows only `Add to Cart` and `Buy Now`.
- [ ] Customer UI displays garment price + **Packing + Delivery Fee** (never a `₹50` platform fee label).
- [ ] Cart & wishlist sync to Supabase across sessions for signed-in users.
- [ ] Out-of-stock variants cannot be purchased.

## Payments, Idempotency & Inventory
- [ ] Razorpay Test Mode payment succeeds -> `verify-razorpay-payment` validates HMAC signature -> order marked `paid` -> `VEL-YYYYMMDD-NNNNN` assigned -> inventory deducted **once**.
- [ ] Tampering with `razorpay_signature` is rejected with HTTP 400.
- [ ] Replaying the same `payment.captured` webhook event does **not** double-deduct inventory.
- [ ] Failed/dismissed payment keeps order in `pending_payment` without deducting inventory.
- [ ] Concurrent checkout for the last unit (`stock = 1`) succeeds for only one order (`FOR UPDATE` locking).

## Order Management, Tracking & Reviews
- [ ] Customer sees 15-status tracking timeline, downloads printable invoice, and submits cancellation/return requests.
- [ ] Manual courier updates show **Manual Admin Update** badge; Shiprocket sync shows **Courier Confirmed**.
- [ ] Customer **cannot** review a product without a `delivered` order containing it.
- [ ] Customer with a `delivered` order can submit a verified-purchase review.

## Role-Based Admin Security (RLS)
- [ ] Admin 01 (`admin_catalogue`) can manage products/variants/images/CMS/coupons, but **cannot** access refunds or create admins.
- [ ] Admin 02 (`admin_orders`) can manage orders/shipments/returns, but **cannot** edit product costs or admin roles.
- [ ] Admin 03 (`admin_analytics`) can view analytics & moderate reviews, but **cannot** mutate orders or products.
- [ ] Super Admin (`super_admin`) can create/suspend admins, issue Razorpay refunds, edit store settings, and inspect audit logs.
- [ ] Anonymous/customer users cannot read `product_costs`, `admin_users`, `webhook_events`, or `notification_delivery_logs`.
