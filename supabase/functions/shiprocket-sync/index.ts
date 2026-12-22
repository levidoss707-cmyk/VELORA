// Supabase Edge Function: shiprocket-sync
// Supports Shiprocket API shipment creation & AWB live tracking retrieval,
// plus manual courier updates clearly marked with tracking_source = 'manual_admin'.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  corsHeaders,
  jsonResponse,
  getAdminClient,
  requireAdminRole,
} from "../_shared/utils.ts";

async function getShiprocketToken(): Promise<string | null> {
  const email = Deno.env.get("SHIPROCKET_EMAIL");
  const password = Deno.env.get("SHIPROCKET_PASSWORD");
  if (!email || !password) return null;
  const resp = await fetch("https://apiv2.shiprocket.in/v1/external/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await resp.json().catch(() => ({}));
  return resp.ok ? data.token || null : null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const supabase = getAdminClient();
  const auth = await requireAdminRole(req, supabase, ["admin_orders", "super_admin"]);
  if ("error" in auth) return jsonResponse({ error: auth.error }, auth.status);

  try {
    const { action, order_id, courier_name, awb_number, tracking_url, status, notes, estimated_delivery } = await req.json();
    if (!order_id) return jsonResponse({ error: "order_id is required" }, 400);

    const { data: order } = await supabase
      .from("orders")
      .select("*, order_items(*), shipments(*)")
      .eq("id", order_id)
      .single();
    if (!order) return jsonResponse({ error: "Order not found" }, 404);

    if (action === "manual_update") {
      const { data: shipment } = await supabase
        .from("shipments")
        .upsert({
          order_id: order.id,
          provider: "manual",
          courier_name: courier_name || null,
          awb_number: awb_number || null,
          tracking_url: tracking_url || null,
          tracking_source: "manual_admin",
          current_status: status || order.order_status,
          estimated_delivery: estimated_delivery || null,
          shipped_at: status === "shipped" ? new Date().toISOString() : undefined,
          delivered_at: status === "delivered" ? new Date().toISOString() : undefined,
        }, { onConflict: "order_id" })
        .select()
        .single();

      if (shipment) {
        await supabase.from("shipment_events").insert({
          shipment_id: shipment.id,
          order_id: order.id,
          status: status || "updated",
          description: notes || `Manual update by ${auth.admin.full_name}`,
          source: "manual_admin",
        });
      }

      if (status && status !== order.order_status) {
        await supabase.from("orders").update({ order_status: status }).eq("id", order.id);
        await supabase.from("order_status_history").insert({
          order_id: order.id,
          previous_status: order.order_status,
          new_status: status,
          changed_by: auth.user.id,
          changed_by_role: auth.admin.role,
          notes: notes || `Manual courier update: ${courier_name || ""} ${awb_number || ""}`.trim(),
        });
      }

      await supabase.from("admin_activity_logs").insert({
        admin_id: auth.admin.id,
        admin_email: auth.admin.email,
        admin_role: auth.admin.role,
        action: "manual_shipment_update",
        entity_type: "order",
        entity_id: order.order_number,
        changes: { courier_name, awb_number, status, tracking_source: "manual_admin" },
      });

      return jsonResponse({ ok: true, tracking_source: "manual_admin", shipment });
    }

    // Live Shiprocket API actions
    const token = await getShiprocketToken();
    if (!token) {
      return jsonResponse({
        error: "Shiprocket credentials are not configured. Set SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD in Supabase Secrets, or use Manual Update.",
        configuration_required: true,
      }, 503);
    }

    if (action === "track_awb") {
      const awb = awb_number || (Array.isArray(order.shipments) ? order.shipments[0]?.awb_number : order.shipments?.awb_number);
      if (!awb) return jsonResponse({ error: "No AWB number available to track." }, 400);

      const resp = await fetch(`https://apiv2.shiprocket.in/v1/external/courier/track/awb/${encodeURIComponent(awb)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await resp.json();
      if (!resp.ok) return jsonResponse({ error: "Shiprocket tracking request failed.", data }, 502);

      const shipmentRow = Array.isArray(order.shipments) ? order.shipments[0] : order.shipments;
      if (shipmentRow) {
        const activities = data?.tracking_data?.shipment_track_activities || [];
        for (const act of activities.slice(0, 5)) {
          await supabase.from("shipment_events").insert({
            shipment_id: shipmentRow.id,
            order_id: order.id,
            status: act.activity || "update",
            location: act.location || null,
            description: act["sr-status-label"] || act.activity || null,
            source: "courier_api",
            event_time: act.date ? new Date(act.date).toISOString() : new Date().toISOString(),
            raw_payload: act,
          });
        }
      }
      return jsonResponse({ ok: true, tracking_source: "courier_api", data });
    }

    return jsonResponse({ error: "Unsupported action. Use 'manual_update' or 'track_awb'." }, 400);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected server error" }, 500);
  }
});
