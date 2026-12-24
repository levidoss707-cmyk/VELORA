/**
 * VÉLORA — Public Frontend Configuration
 * SECURITY: Only PUBLIC values belong here. NEVER put service_role keys,
 * Razorpay secret keys, Resend keys, MSG91 auth keys, or Shiprocket passwords here.
 */
window.VELORA_CONFIG = {
  SUPABASE_URL: "https://zhfawrguyvyvzrthcyic.supabase.co",         // e.g. "https://YOUR_PROJECT_REF.supabase.co"
  SUPABASE_ANON_KEY: "sb_publishable_G0JiCuDiedAye-eMNQfDFA_nj_EBGNq",    // Public anon key from Supabase Project Settings -> API
  RAZORPAY_KEY_ID: "rzp_live_UG0LqVDV2jgmst",      // Optional public key_id (also returned dynamically by Edge Function)
  STORE_NAME: "VÉLORA",
  DEFAULT_COUNTRY_CODE: "+91",
  ENABLE_GOOGLE_OAUTH: true
};
