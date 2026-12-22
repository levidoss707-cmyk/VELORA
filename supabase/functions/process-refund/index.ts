// Supabase Edge Function: process-refund
// Super Admin only: executes real Razorpay Refund API call, records refund ledger,
// restores inventory if requested, and dispatches refund email/SMS.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  corsHeaders,
  jsonResponse,
  getAdminClient,
  requireAdminRole,
} from "../_shared/utils.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const supabase = getAdminClient();
  const auth = await requireAdminRole(req, supabase, ["super_admin"]);
  if ("error" in auth) return jsonResponse({ error: auth.error }, auth.status);

  try {
    const { order_id, amount_paise, reason, restore_inventory = false } = await req.json();
    if (!order_id || !amount_paise || !reason) {
      return jsonResponse({ error: "order_id, amount_paise, and reason are required." }, 400);
    }

    const rzpKeyId = Deno.env.get("RAZORPAY_KEY_ID");
    const rzpKeySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!rzpKeyId || !rzpKeySecret) {
      return jsonResponse({ error: "Razorpay credentials not configured.", configuration_required: true }, 503);
    }

    const { data: order } = await supabase.from("orders").select("*").eq("id", order_id).single();
    if (!order || !order.razorpay_payment_id) {
      return jsonResponse({ error: "Paid Razorpay order not found." }, 404);
    }

    if (amount_paise > order.total_paise) {
      return jsonResponse({ error: "Refund amount cannot exceed order total." }, 400);
    }

    const resp = await fetch(`https://api.razorpay.com/v1/payments/${order.razorpay_payment_id}/refund`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${rzpKeyId}:${rzpKeySecret}`)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: amount_paise,
        notes: { reason, order_number: order.order_number, initiated_by: auth.admin.email },
      }),
    });

    const refundData = await resp.json();
    if (!resp.ok || !refundData.id) {
      return jsonResponse({ error: refundData?.error?.description || "Razorpay refund failed." }, 502);
    }

    const isFull = amount_paise >= order.total_paise;
    await supabase.from("refunds").insert({
      order_id: order.id,
      provider_refund_id: refundData.id,
      amount_paise,
      reason,
      status: refundData.status === "processed" ? "processed" : "initiated",
      initiated_by: auth.user.id,
      raw_response: refundData,
    });

    await supabase.from("orders").update({
      payment_status: isFull ? "refunded" : "partially_refunded",
      order_status: isFull ? "refund_initiated" : order.order_status,
    }).eq("id", order.id);

    await supabase.from("order_status_history").insert({
      order_id: order.id,
      previous_status: order.order_status,
      new_status: isFull ? "refund_initiated" : order.order_status,
      changed_by: auth.user.id,
      changed_by_role: auth.admin.role,
      notes: `Refund ${refundData.id} initiated: ${reason}`,
    });

    if (restore_inventory) {
      await supabase.rpc("restore_order_inventory", {
        p_order_id: order.id,
        p_reason: "return_restore",
        p_performed_by: auth.user.id,
      });
    }

    await supabase.from("admin_activity_logs").insert({
      admin_id: auth.admin.id,
      admin_email: auth.admin.email,
      admin_role: auth.admin.role,
      action: "initiate_refund",
      entity_type: "order",
      entity_id: order.order_number,
      changes: { amount_paise, reason, provider_refund_id: refundData.id },
    });

    return jsonResponse({ ok: true, refund_id: refundData.id, status: refundData.status });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected server error" }, 500);
  }
});
