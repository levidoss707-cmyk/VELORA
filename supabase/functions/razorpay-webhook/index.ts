// Supabase Edge Function: razorpay-webhook
// Authoritative server-to-server Razorpay webhook handler.
// Enforces HMAC-SHA256 signature validation + strict event idempotency.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  jsonResponse,
  getAdminClient,
  hmacSha256Hex,
  timingSafeEqualHex,
} from "../_shared/utils.ts";

serve(async (req) => {
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const supabase = getAdminClient();
  const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
  if (!webhookSecret) return jsonResponse({ error: "Webhook secret not configured" }, 503);

  const rawBody = await req.text();
  const signature = req.headers.get("x-razorpay-signature") || "";
  const eventId = req.headers.get("x-razorpay-event-id") || crypto.randomUUID();

  const expected = await hmacSha256Hex(webhookSecret, rawBody);
  const sigValid = signature.length > 0 && timingSafeEqualHex(expected, signature);

  if (!sigValid) {
    await supabase.from("security_events").insert({
      event_type: "invalid_razorpay_webhook_signature",
      severity: "critical",
      details: { eventId },
    });
    return jsonResponse({ error: "Invalid webhook signature" }, 401);
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const eventType = String(payload.event || "unknown");

  // Idempotency guard: ignore duplicate webhook deliveries
  const { error: idempErr } = await supabase.from("webhook_events").insert({
    provider: "razorpay",
    event_id: eventId,
    event_type: eventType,
    payload,
    signature_valid: true,
  });

  if (idempErr && idempErr.code === "23505") {
    return jsonResponse({ status: "duplicate_ignored", event_id: eventId });
  }

  const paymentEntity = ((payload.payload as Record<string, unknown>)?.payment as Record<string, unknown>)?.entity as Record<string, unknown> | undefined;
  const rzpOrderId = paymentEntity?.order_id as string | undefined;
  const rzpPaymentId = paymentEntity?.id as string | undefined;

  if (!rzpOrderId) {
    return jsonResponse({ status: "ignored_no_order_id", eventType });
  }

  const { data: order } = await supabase
    .from("orders")
    .select("*")
    .eq("razorpay_order_id", rzpOrderId)
    .maybeSingle();

  if (!order) {
    return jsonResponse({ status: "order_not_found", rzpOrderId });
  }

  if (eventType === "payment.captured" || eventType === "order.paid") {
    await supabase.from("payments").upsert({
      order_id: order.id,
      provider: "razorpay",
      provider_order_id: rzpOrderId,
      provider_payment_id: rzpPaymentId || `webhook_${eventId}`,
      amount_paise: Number(paymentEntity?.amount ?? order.total_paise),
      currency: String(paymentEntity?.currency ?? order.currency),
      method: paymentEntity?.method ? String(paymentEntity.method) : null,
      status: "captured",
      signature_verified: true,
      raw_response: paymentEntity || {},
    }, { onConflict: "provider_payment_id" });

    if (order.payment_status !== "captured") {
      await supabase
        .from("orders")
        .update({
          payment_status: "captured",
          order_status: "payment_confirmed",
          razorpay_payment_id: rzpPaymentId || order.razorpay_payment_id,
        })
        .eq("id", order.id);

      await supabase.from("order_status_history").insert({
        order_id: order.id,
        previous_status: order.order_status,
        new_status: "payment_confirmed",
        changed_by_role: "webhook",
        notes: `Razorpay webhook ${eventType} (${rzpPaymentId})`,
      });

      await supabase.rpc("deduct_order_inventory", { p_order_id: order.id });

      if (order.user_id) {
        const { data: cart } = await supabase.from("carts").select("id").eq("user_id", order.user_id).maybeSingle();
        if (cart) {
          await supabase.from("cart_items").delete().eq("cart_id", cart.id);
          await supabase.from("carts").update({ applied_coupons: [] }).eq("id", cart.id);
        }
      }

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
  } else if (eventType === "payment.failed") {
    await supabase.from("payments").upsert({
      order_id: order.id,
      provider: "razorpay",
      provider_order_id: rzpOrderId,
      provider_payment_id: rzpPaymentId || `failed_${eventId}`,
      amount_paise: Number(paymentEntity?.amount ?? order.total_paise),
      currency: order.currency,
      status: "failed",
      signature_verified: true,
      raw_response: paymentEntity || {},
    }, { onConflict: "provider_payment_id" });

    if (order.payment_status === "pending") {
      await supabase.from("orders").update({ payment_status: "failed" }).eq("id", order.id);
    }
  } else if (eventType === "refund.processed") {
    const refundEntity = ((payload.payload as Record<string, unknown>)?.refund as Record<string, unknown>)?.entity as Record<string, unknown> | undefined;
    if (refundEntity?.id) {
      await supabase
        .from("refunds")
        .update({ status: "processed", raw_response: refundEntity })
        .eq("provider_refund_id", String(refundEntity.id));
    }
  }

  return jsonResponse({ status: "processed", event_id: eventId, eventType });
});
