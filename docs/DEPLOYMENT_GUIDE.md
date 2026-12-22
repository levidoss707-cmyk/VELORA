# VÉLORA — Deployment Guide

## 1. Create & Configure Supabase Project
1. Create a project at https://supabase.com (region: **South Asia (Mumbai `ap-south-1`)** recommended for India latency).
2. In **SQL Editor**, run the migrations **in exact order**:
   1. `supabase/migrations/20261222000001_velora_core_schema.sql`
   2. `supabase/migrations/20261222000002_velora_rls_and_functions.sql`
   3. `supabase/migrations/20261222000003_velora_storage.sql`
3. Optionally load the 10 authentic VÉLORA starter products:
   - Run `supabase/seed.sql` (contains zero fake orders, customers, or reviews).

## 2. Configure Authentication
1. **Authentication → Providers → Email**: Enable Email/Password.
2. **Authentication → Providers → Google**: Enable Google OAuth, paste Client ID & Secret from Google Cloud Console, and add the Supabase callback URL to your OAuth authorized redirect URIs.
3. **Authentication → URL Configuration**: Set your production domain as **Site URL** and add `https://yourdomain.com/**` and `https://yourdomain.com/admin/**` to Redirect URLs.

## 3. Set Supabase Secrets (Never Put These in Frontend Code)
Copy `.env.example` as a reference and set secrets via Supabase CLI:
```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase secrets set \
  RAZORPAY_KEY_ID="rzp_live_..." \
  RAZORPAY_KEY_SECRET="..." \
  RAZORPAY_WEBHOOK_SECRET="..." \
  OTP_HASH_SECRET="generate-a-long-random-string" \
  MSG91_AUTH_KEY="..." \
  MSG91_OTP_TEMPLATE_ID="..." \
  MSG91_SMS_TEMPLATE_ORDER_CONFIRMED="..." \
  MSG91_SENDER_ID="VELORA" \
  RESEND_API_KEY="re_..." \
  RESEND_FROM_EMAIL="orders@yourdomain.com" \
  SHIPROCKET_EMAIL="..." \
  SHIPROCKET_PASSWORD="..."
```

## 4. Deploy All Edge Functions
```bash
supabase functions deploy send-otp
supabase functions deploy verify-otp
supabase functions deploy create-razorpay-order
supabase functions deploy verify-razorpay-payment
supabase functions deploy razorpay-webhook --no-verify-jwt
supabase functions deploy send-notification
supabase functions deploy shiprocket-sync
supabase functions deploy process-refund
supabase functions deploy admin-manage-users
```
> `--no-verify-jwt` is required on `razorpay-webhook` because Razorpay authenticates via HMAC-SHA256 `x-razorpay-signature` instead of a user JWT.

## 5. Configure Razorpay Webhook
In **Razorpay Dashboard → Settings → Webhooks**:
- **URL**: `https://YOUR_PROJECT_REF.supabase.co/functions/v1/razorpay-webhook`
- **Secret**: Same value as `RAZORPAY_WEBHOOK_SECRET`
- **Events**: `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`

## 6. Configure Resend (Transactional Email)
1. Verify your sending domain DNS records (SPF, DKIM, DMARC) in Resend.
2. Confirm `RESEND_FROM_EMAIL` matches the verified domain.

## 7. Configure MSG91 (DLT-Compliant India SMS)
1. Complete DLT entity + header (`VELORA`) registration on TRAI DLT portal.
2. Map approved OTP and order-status templates to `MSG91_OTP_TEMPLATE_ID` and notification template IDs.

## 8. Bootstrap Your First Super Admin
1. Sign up once on the storefront or in **Authentication → Users → Add User**.
2. In **SQL Editor**, grant `super_admin` to that user's UUID:
```sql
INSERT INTO public.admin_users (user_id, role, is_active)
VALUES ('YOUR_USER_UUID', 'super_admin', true);
```
3. Log into `https://yourdomain.com/admin/` and create separate accounts for Admin 01, Admin 02, and Admin 03.

## 9. Configure Frontend Public Keys
Edit `js/config.js` with **only public** values:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `RAZORPAY_KEY_ID` (optional; Edge Function also returns it)

Deploy the root directory (`index.html`, `js/`, `admin/`) to Cloudflare Pages, Vercel, Netlify, or GitHub Pages.
