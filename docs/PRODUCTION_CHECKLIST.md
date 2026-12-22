# VÉLORA — Production Go-Live Checklist

## Secrets & Security
- [ ] Confirm `js/config.js` contains **only** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and optional `RAZORPAY_KEY_ID`.
- [ ] Confirm no `service_role`, `RAZORPAY_KEY_SECRET`, `RESEND_API_KEY`, `MSG91_AUTH_KEY`, or `SHIPROCKET_PASSWORD` exists in any committed frontend file.
- [ ] Confirm RLS is enabled on all `public` tables in Supabase.
- [ ] Rotate `OTP_HASH_SECRET` and Razorpay webhook secret to unique production-only random strings.

## External Providers Live Mode
- [ ] Switch Razorpay from Test Mode to Live Mode and update `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and live webhook secret.
- [ ] Verify Resend domain DNS (SPF/DKIM/DMARC) is green.
- [ ] Confirm MSG91 DLT sender ID and all OTP/order SMS templates are approved and live.
- [ ] Confirm Shiprocket API credentials and pickup warehouse address (Erode, Tamil Nadu) are configured.
- [ ] Verify Google OAuth consent screen is published (not in Testing mode) with production redirect URIs.

## Storefront & Operations
- [ ] Verify COD toggle in Super Admin store settings matches business policy.
- [ ] Confirm all published product photos are uploaded to `product-images` bucket with proper ordering and main image selected.
- [ ] Place one low-value real-money end-to-end test order, verify SMS/email/webhook/invoice, then refund via Super Admin console.
- [ ] Enable Supabase Point-in-Time Recovery (PITR) or scheduled daily PostgreSQL backups.
- [ ] Monitor `webhook_events`, `notification_delivery_logs`, and Edge Function logs during launch week.
