// Supabase Edge Function: verify-otp
// Verifies a 6-digit OTP against SHA-256 hash, enforces max attempts & expiry,
// sets profiles.phone_verified = true, and triggers Welcome Email via Resend.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  corsHeaders,
  jsonResponse,
  getAdminClient,
  getAuthenticatedUser,
  sha256Hex,
  timingSafeEqualHex,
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
    const otp = String(body.otp || "").trim();

    if (!phoneE164 || !/^\d{6}$/.test(otp)) {
      return jsonResponse({ error: "Valid mobile number and 6-digit OTP are required." }, 400);
    }

    const { data: record } = await supabase
      .from("otp_verifications")
      .select("*")
      .eq("user_id", user.id)
      .eq("phone_e164", phoneE164)
      .is("verified_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!record) {
      return jsonResponse({ error: "No active OTP request found. Please request a new OTP." }, 404);
    }

    if (new Date(record.expires_at).getTime() < Date.now()) {
      return jsonResponse({ error: "OTP has expired. Please request a new OTP." }, 410);
    }

    if (record.attempts >= record.max_attempts) {
      return jsonResponse({ error: "Too many invalid attempts. Please request a new OTP." }, 429);
    }

    const otpSalt = Deno.env.get("OTP_HASH_SECRET") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const expectedHash = await sha256Hex(`${otpSalt}:${user.id}:${phoneE164}:${otp}`);

    if (!timingSafeEqualHex(expectedHash, record.otp_hash)) {
      await supabase
        .from("otp_verifications")
        .update({ attempts: record.attempts + 1 })
        .eq("id", record.id);
      return jsonResponse({ error: "Invalid OTP. Please check and try again." }, 400);
    }

    // Double-check duplicate verified phone before marking verified
    const { data: dup } = await supabase
      .from("profiles")
      .select("id")
      .eq("phone_e164", phoneE164)
      .eq("phone_verified", true)
      .neq("id", user.id)
      .maybeSingle();
    if (dup) {
      return jsonResponse({ error: "Mobile number is already linked to another verified account." }, 409);
    }

    const nowIso = new Date().toISOString();
    await supabase
      .from("otp_verifications")
      .update({ verified_at: nowIso })
      .eq("id", record.id);

    const { error: profErr } = await supabase
      .from("profiles")
      .update({
        country_code: countryCode,
        phone_number: body.phone_number,
        phone_e164: phoneE164,
        phone_verified: true,
        phone_verified_at: nowIso,
      })
      .eq("id", user.id);

    if (profErr) return jsonResponse({ error: profErr.message }, 409);

    // Fire welcome notification internally (non-blocking)
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name, email")
      .eq("id", user.id)
      .single();

    if (profile?.email) {
      const notifUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/send-notification`;
      fetch(notifUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: "welcome",
          user_id: user.id,
          email: profile.email,
          name: profile.full_name,
          idempotency_key: `welcome:${user.id}`,
        }),
      }).catch(() => {});
    }

    return jsonResponse({ verified: true, phone_e164: phoneE164 });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected server error" }, 500);
  }
});
