// Supabase Edge Function: admin-manage-users
// Super Admin only: create, update role, suspend, or reactivate Admin 01/02/03 accounts.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  corsHeaders,
  jsonResponse,
  getAdminClient,
  requireAdminRole,
} from "../_shared/utils.ts";

const VALID_ROLES = ["admin_catalogue", "admin_orders", "admin_analytics", "super_admin"];

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const supabase = getAdminClient();
  const auth = await requireAdminRole(req, supabase, ["super_admin"]);
  if ("error" in auth) return jsonResponse({ error: auth.error }, auth.status);

  try {
    const { action, email, password, full_name, role, admin_id, is_active, reason } = await req.json();

    if (action === "create") {
      if (!email || !password || !full_name || !VALID_ROLES.includes(role)) {
        return jsonResponse({ error: "Valid email, password (min 10 chars), full_name, and role are required." }, 400);
      }
      if (String(password).length < 10) {
        return jsonResponse({ error: "Admin passwords must be at least 10 characters long." }, 400);
      }

      const { data: created, error: cErr } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name },
      });
      if (cErr || !created.user) return jsonResponse({ error: cErr?.message || "Failed to create auth user." }, 400);

      const codeMap: Record<string, string> = {
        admin_catalogue: "ADM01",
        admin_orders: "ADM02",
        admin_analytics: "ADM03",
        super_admin: "SUPADM",
      };
      const adminCode = `${codeMap[role]}-${Math.floor(100 + Math.random() * 899)}`;

      const { data: adminRow, error: aErr } = await supabase
        .from("admin_users")
        .insert({
          id: created.user.id,
          admin_code: adminCode,
          full_name,
          email,
          role,
          is_active: true,
          created_by: auth.user.id,
        })
        .select()
        .single();

      if (aErr) return jsonResponse({ error: aErr.message }, 500);

      await supabase.from("admin_activity_logs").insert({
        admin_id: auth.admin.id,
        admin_email: auth.admin.email,
        admin_role: auth.admin.role,
        action: "create_admin_account",
        entity_type: "admin_user",
        entity_id: adminCode,
        changes: { email, role },
      });

      return jsonResponse({ ok: true, admin: adminRow });
    }

    if (action === "update_status" || action === "update_role") {
      if (!admin_id) return jsonResponse({ error: "admin_id is required." }, 400);
      const patch: Record<string, unknown> = {};
      if (action === "update_role") {
        if (!VALID_ROLES.includes(role)) return jsonResponse({ error: "Invalid role." }, 400);
        patch.role = role;
      } else {
        patch.is_active = Boolean(is_active);
        patch.suspended_at = is_active ? null : new Date().toISOString();
        patch.suspended_reason = is_active ? null : (reason || "Suspended by Super Admin");
      }

      const { data: updated, error: uErr } = await supabase
        .from("admin_users")
        .update(patch)
        .eq("id", admin_id)
        .select()
        .single();
      if (uErr) return jsonResponse({ error: uErr.message }, 400);

      await supabase.from("admin_activity_logs").insert({
        admin_id: auth.admin.id,
        admin_email: auth.admin.email,
        admin_role: auth.admin.role,
        action,
        entity_type: "admin_user",
        entity_id: updated.admin_code,
        changes: patch,
      });

      return jsonResponse({ ok: true, admin: updated });
    }

    return jsonResponse({ error: "Unsupported action." }, 400);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected server error" }, 500);
  }
});
