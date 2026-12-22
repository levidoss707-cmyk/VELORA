// Supabase Edge Function: verify-razorpay-payment
// Verifies checkout callback HMAC-SHA256 signature server-side.
// Never trusts frontend payment success without cryptographic verification.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  corsHeaders,
  jsonResponse,
  getAdminClient,
  getAuthenticatedUser,
  hmacSha256Hex,
  timingSafeEqualHex,
} from "../_shared/utils.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const supabase = getAdminClient();
  const user = await getAuthenticatedUser(req, supabase);
  if (!user) return jsonResponse({ error: "Authentication required" }, 401);

  try {
    const { order_id, razorpay_order_id, razorpay_payment_id, razorpay_signature } = await req.json();
    if (!order_id || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return jsonResponse({ error: "Missing Razorpay payment verification parameters." }, 400);
    }

    const rzpSecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!rzpSecret) return jsonResponse({ error: "Razorpay secret not configured." }, 503);

    const { data: order } = await supabase
      .from("orders")
      .select("*")
      .eq("id", order_id)
      .eq("user_id", user.id)
      .single();

    if (!order) return jsonResponse({ error: "Order not found." }, 404);
    if (order.razorpay_order_id !== razorpay_order_id) {
      return jsonResponse({ error: "Order ID mismatch." }, 400);
    }

    // Verify HMAC-SHA256(razorpay_order_id + "|" + razorpay_payment_id, RAZORPAY_KEY_SECRET)
    const expected = await hmacSha256Hex(rzpSecret, `${razorpay_order_id}|${razorpay_payment_id}`);
    if (!timingSafeEqualHex(expected, razorpay_signature)) {
      await supabase.from("security_events").insert({
        event_type: "invalid_payment_signature",
        severity: "critical",
        user_id: user.id,
        details: { order_number: order.order_number, razorpay_order_id, razorpay_payment_id },
      });
      return jsonResponse({ error: "Invalid payment signature. Verification rejected." }, 400);
    }

    // Confirm order idempotently (webhook may also arrive concurrently)
    if (order.payment_status !== "captured") {
      await supabase.from("payments").upsert({
        order_id: order.id,
        provider: "razorpay",
        provider_order_id: razorpay_order_id,
        provider_payment_id: razorpay_payment_id,
        provider_signature: razorpay_signature,
        amount_paise: order.total_paise,
        currency: order.currency,
        status: "captured",
        signature_verified: true,
      }, { onConflict: "provider_payment_id" });

      await supabase
        .from("orders")
        .update({
          payment_status: "captured",
          order_status: "payment_confirmed",
          razorpay_payment_id,
        })
        .eq("id", order.id);

      await supabase.from("order_status_history").insert({
        order_id: order.id,
        previous_status: order.order_status,
        new_status: "payment_confirmed",
        changed_by: user.id,
        changed_by_role: "system",
        notes: `Verified Razorpay payment ${razorpay_payment_id}`,
      });

      // Atomic inventory deduction (idempotent)
      await supabase.rpc("deduct_order_inventory", { p_order_id: order.id });

      // Clear customer cart on confirmed payment
      const { data: cart } = await supabase.from("carts").select("id").eq("user_id", user.id).maybeSingle();
      if (cart) {
        await supabase.from("cart_items").delete().eq("cart_id", cart.id);
        await supabase.from("carts").update({ applied_coupons: [] }).eq("id", cart.id);
      }

      // Dispatch Order Confirmation Email & SMS (idempotency-key guarded)
      const notifUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/send-notification`;
      fetch(notifUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: "order_confirmed",
          order_id: order.id,
          idempotency_key: `order_confirmed:${order.id}`,
        }),
      }).catch(() => {});
    }

    return jsonResponse({
      verified: true,
      order_id: order.id,
      order_number: order.order_number,
      payment_status: "captured",
    });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected server error" }, 500);
  }
});
