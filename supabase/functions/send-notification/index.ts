// Supabase Edge Function: send-notification
// Dispatches branded VÉLORA transactional emails (Resend) & DLT-compliant SMS (MSG91).
// Logs every delivery attempt and prevents duplicates using idempotency keys.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { jsonResponse, getAdminClient, corsHeaders } from "../_shared/utils.ts";

function formatINR(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

function buildEmailHtml(title: string, bodyHtml: string, orderNumber?: string, trackUrl?: string): string {
  return `<!DOCTYPE html>
  <html><body style="margin:0;padding:24px;background:#FAF8F4;font-family:Inter,Arial,sans-serif;color:#111110;">
    <div style="max-width:580px;margin:0 auto;background:#FFFFFF;border:1px solid #DDD3C4;padding:32px;">
      <div style="font-family:Georgia,serif;font-size:26px;letter-spacing:0.2em;text-align:center;border-bottom:1px solid #DDD3C4;padding-bottom:18px;margin-bottom:24px;">VÉLORA</div>
      <h1 style="font-family:Georgia,serif;font-size:22px;font-weight:400;margin:0 0 12px;">${title}</h1>
      ${orderNumber ? `<p style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#5C554C;margin:0 0 16px;">Order ID: <strong>${orderNumber}</strong></p>` : ""}
      <div style="font-size:14px;line-height:1.65;color:#433E38;">${bodyHtml}</div>
      ${trackUrl ? `<div style="margin-top:24px;"><a href="${trackUrl}" style="display:inline-block;background:#111110;color:#FAF8F4;text-decoration:none;padding:12px 24px;font-size:12px;letter-spacing:0.1em;text-transform:uppercase;">Track Order</a></div>` : ""}
      <p style="margin-top:28px;padding-top:16px;border-top:1px solid #ECE5DA;font-size:11px;color:#5C554C;">VÉLORA Direct Garment House · Erode, Tamil Nadu, India</p>
    </div>
  </body></html>`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const supabase = getAdminClient();
  const payload = await req.json();
  const { type, order_id, user_id, email, name, idempotency_key } = payload;

  const storeUrl = Deno.env.get("STOREFRONT_URL") || "https://velora-erode.example";
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "VÉLORA <orders@velora-erode.example>";
  const msg91Key = Deno.env.get("MSG91_AUTH_KEY");
  const msg91Sender = Deno.env.get("MSG91_SENDER_ID") || "VELORA";
  const msg91OrderTpl = Deno.env.get("MSG91_ORDER_TEMPLATE_ID");

  const results: Record<string, unknown> = {};

  const dispatchEmail = async (to: string, subject: string, html: string, key: string, refOrderId?: string, refUserId?: string) => {
    const { data: notif, error: dupErr } = await supabase
      .from("notifications")
      .insert({
        user_id: refUserId || null,
        order_id: refOrderId || null,
        notification_type: type,
        channel: "email",
        recipient: to,
        subject,
        body: html,
        idempotency_key: `${key}:email`,
        status: resendKey ? "queued" : "skipped",
      })
      .select()
      .single();

    if (dupErr && dupErr.code === "23505") return { status: "duplicate_skipped" };
    if (!notif) return { status: "db_error" };
    if (!resendKey) {
      await supabase.from("notification_delivery_logs").insert({
        notification_id: notif.id, provider: "resend", delivery_status: "skipped_unconfigured",
        provider_response: { note: "Set RESEND_API_KEY in Supabase Secrets" },
      });
      return { status: "skipped_unconfigured" };
    }

    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromEmail, to: [to], subject, html }),
    });
    const data = await resp.json().catch(() => ({}));
    const ok = resp.ok && !!data.id;
    await supabase.from("notifications").update({ status: ok ? "sent" : "failed" }).eq("id", notif.id);
    await supabase.from("notification_delivery_logs").insert({
      notification_id: notif.id, provider: "resend", provider_message_id: data.id || null,
      delivery_status: ok ? "sent" : "failed", provider_response: data,
    });
    return { status: ok ? "sent" : "failed", id: data.id };
  };

  const dispatchSms = async (phoneE164: string, text: string, templateId: string | undefined, vars: Record<string, string>, key: string, refOrderId?: string, refUserId?: string) => {
    const { data: notif, error: dupErr } = await supabase
      .from("notifications")
      .insert({
        user_id: refUserId || null,
        order_id: refOrderId || null,
        notification_type: type,
        channel: "sms",
        recipient: phoneE164,
        body: text,
        idempotency_key: `${key}:sms`,
        status: msg91Key && templateId ? "queued" : "skipped",
      })
      .select()
      .single();

    if (dupErr && dupErr.code === "23505") return { status: "duplicate_skipped" };
    if (!notif) return { status: "db_error" };
    if (!msg91Key || !templateId) {
      await supabase.from("notification_delivery_logs").insert({
        notification_id: notif.id, provider: "msg91", delivery_status: "skipped_unconfigured",
        provider_response: { note: "Set MSG91_AUTH_KEY and approved DLT template ID in Supabase Secrets" },
      });
      return { status: "skipped_unconfigured" };
    }

    const resp = await fetch("https://control.msg91.com/api/v5/flow/", {
      method: "POST",
      headers: { authkey: msg91Key, "Content-Type": "application/json" },
      body: JSON.stringify({
        template_id: templateId,
        sender: msg91Sender,
        recipients: [{ mobiles: phoneE164.replace(/^\+/, ""), ...vars }],
      }),
    });
    const data = await resp.json().catch(() => ({}));
    const ok = resp.ok && data.type !== "error";
    await supabase.from("notifications").update({ status: ok ? "sent" : "failed" }).eq("id", notif.id);
    await supabase.from("notification_delivery_logs").insert({
      notification_id: notif.id, provider: "msg91", provider_message_id: data.request_id || null,
      delivery_status: ok ? "sent" : "failed", provider_response: data,
    });
    return { status: ok ? "sent" : "failed" };
  };

  if (type === "welcome" && email) {
    const html = buildEmailHtml(
      `Welcome to VÉLORA, ${name || "Guest"}`,
      `<p>Your email and mobile number are verified. Your VÉLORA account is ready for thoughtful direct-from-Erode garment shopping.</p>`,
      undefined,
      storeUrl
    );
    results.email = await dispatchEmail(email, "Welcome to VÉLORA — Account Verified", html, idempotency_key || `welcome:${user_id}`, undefined, user_id);
  } else if (order_id) {
    const { data: order } = await supabase
      .from("orders")
      .select("*, order_items(*), shipments(*)")
      .eq("id", order_id)
      .single();
    if (!order) return jsonResponse({ error: "Order not found" }, 404);

    const trackUrl = `${storeUrl}/#account`;
    const itemsHtml = (order.order_items || []).map((i: { product_name: string; selected_color: string; selected_size: string; quantity: number; line_total_paise: number }) =>
      `<tr><td style="padding:6px 0;border-bottom:1px solid #ECE5DA;">${i.product_name} (${i.selected_color} / ${i.selected_size}) × ${i.quantity}</td><td style="text-align:right;border-bottom:1px solid #ECE5DA;">${formatINR(i.line_total_paise)}</td></tr>`
    ).join("");

    const subjectMap: Record<string, string> = {
      order_confirmed: `Order Confirmed — ${order.order_number}`,
      packed: `Your VÉLORA Order is Packed — ${order.order_number}`,
      shipped: `Your VÉLORA Order has Shipped — ${order.order_number}`,
      out_for_delivery: `Out for Delivery — ${order.order_number}`,
      delivered: `Delivered — ${order.order_number}`,
      cancelled: `Order Cancelled — ${order.order_number}`,
      refund_processed: `Refund Processed — ${order.order_number}`,
    };

    const shipInfo = Array.isArray(order.shipments) ? order.shipments[0] : order.shipments;
    const trackingBlock = shipInfo?.awb_number
      ? `<p><strong>Courier:</strong> ${shipInfo.courier_name || "Assigned"}<br><strong>AWB Tracking:</strong> ${shipInfo.awb_number}${shipInfo.tracking_url ? `<br><a href="${shipInfo.tracking_url}">Track with courier</a>` : ""}</p>`
      : "";

    const bodyHtml = `
      <p>Hello ${order.customer_name},</p>
      <p>Your order status is now <strong>${type.replace(/_/g, " ").toUpperCase()}</strong>.</p>
      ${trackingBlock}
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">${itemsHtml}</table>
      <p><strong>Total:</strong> ${formatINR(order.total_paise)} (${order.payment_status.toUpperCase()})</p>
    `;

    const subject = subjectMap[type] || `Order Update — ${order.order_number}`;
    const html = buildEmailHtml(subject, bodyHtml, order.order_number, trackUrl);
    results.email = await dispatchEmail(order.customer_email, subject, html, idempotency_key || `${type}:${order.id}`, order.id, order.user_id);

    const smsText = `VÉLORA: Order ${order.order_number} (${formatINR(order.total_paise)}) status: ${type.replace(/_/g, " ")}. Track: ${trackUrl}`;
    results.sms = await dispatchSms(order.customer_phone_e164, smsText, msg91OrderTpl, {
      order_id: order.order_number,
      amount: formatINR(order.total_paise),
      status: type.replace(/_/g, " "),
      link: trackUrl,
    }, idempotency_key || `${type}:${order.id}`, order.id, order.user_id);
  }

  return jsonResponse({ ok: true, type, results });
});
