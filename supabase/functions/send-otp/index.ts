// Supabase Edge Function: send-otp
// Generates a 6-digit OTP, stores SHA-256 hash with rate limiting & 5-min expiry,
// and dispatches via MSG91 DLT-compliant SMS API.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  corsHeaders,
  jsonResponse,
  getAdminClient,
  getAuthenticatedUser,
  sha256Hex,
  normalizeIndianPhone,
} from "../_shared/utils.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const supabase = getAdminClient();
  const user = await getAuthenticatedUser(req, supabase);
  if (!user) return jsonResponse({ error: "Authentication required" }, 401);

  try {
    const body = await req.json();
    const countryCode = body.country_code || "+91";
    const phoneE164 = normalizeIndianPhone(countryCode, body.phone_number);
    if (!phoneE164) {
      return jsonResponse({ error: "Enter a valid mobile number (10 digits starting 6-9 for +91)." }, 400);
    }

    // Prevent duplicate verified mobile numbers across accounts
    const { data: existingPhone } = await supabase
      .from("profiles")
      .select("id")
      .eq("phone_e164", phoneE164)
      .eq("phone_verified", true)
      .neq("id", user.id)
      .maybeSingle();

    if (existingPhone) {
      return jsonResponse({ error: "This mobile number is already verified with another VÉLORA account." }, 409);
    }

    // Rate limit: max 1 OTP every 45 seconds, max 5 OTPs per hour per user/phone
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { data: recentOtps } = await supabase
      .from("otp_verifications")
      .select("created_at")
      .eq("phone_e164", phoneE164)
      .gte("created_at", oneHourAgo)
      .order("created_at", { ascending: false });

    if (recentOtps && recentOtps.length > 0) {
      const lastMs = new Date(recentOtps[0].created_at).getTime();
      if (Date.now() - lastMs < 45_000) {
        const waitSec = Math.ceil((45_000 - (Date.now() - lastMs)) / 1000);
        return jsonResponse({ error: `Please wait ${waitSec}s before requesting another OTP.` }, 429);
      }
      if (recentOtps.length >= 5) {
        return jsonResponse({ error: "Hourly OTP limit reached. Please try again later." }, 429);
      }
    }

    const msg91Key = Deno.env.get("MSG91_AUTH_KEY");
    const templateId = Deno.env.get("MSG91_OTP_TEMPLATE_ID");
    const senderId = Deno.env.get("MSG91_SENDER_ID") || "VELORA";

    if (!msg91Key || !templateId) {
      return jsonResponse({
        error: "SMS OTP provider is not configured. Set MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID in Supabase Secrets.",
        configuration_required: true,
      }, 503);
    }

    // Cryptographically strong 6-digit OTP
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const otp = String(100000 + (arr[0] % 900000));
    const otpSalt = Deno.env.get("OTP_HASH_SECRET") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const otpHash = await sha256Hex(`${otpSalt}:${user.id}:${phoneE164}:${otp}`);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    const mobileDigits = phoneE164.replace(/^\+/, "");
    const msg91Resp = await fetch("https://control.msg91.com/api/v5/flow/", {
      method: "POST",
      headers: {
        authkey: msg91Key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        template_id: templateId,
        sender: senderId,
        short_url: "0",
        recipients: [{ mobiles: mobileDigits, otp }],
      }),
    });

    const msg91Data = await msg91Resp.json().catch(() => ({}));
    if (!msg91Resp.ok || msg91Data.type === "error") {
      return jsonResponse({ error: "Failed to dispatch OTP via SMS gateway.", provider_status: msg91Resp.status }, 502);
    }

    await supabase.from("otp_verifications").insert({
      user_id: user.id,
      phone_e164: phoneE164,
      otp_hash: otpHash,
      purpose: "phone_verification",
      expires_at: expiresAt,
      request_ip: req.headers.get("x-forwarded-for") || null,
      provider_ref: msg91Data.request_id || null,
    });

    await supabase
      .from("profiles")
      .update({ country_code: countryCode, phone_number: body.phone_number, phone_e164: phoneE164 })
      .eq("id", user.id);

    return jsonResponse({
      sent: true,
      phone_e164: phoneE164,
      expires_in_seconds: 300,
    });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected server error" }, 500);
  }
});
