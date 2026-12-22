// Shared helpers for VÉLORA Supabase Edge Functions (Deno runtime)
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

export const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") || "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-razorpay-signature, x-razorpay-event-id",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function getAdminClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function getAuthenticatedUser(req: Request, supabase: SupabaseClient) {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return null;
  const token = authHeader.replace(/^Bearer\s+/i, "");
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

export async function requireAdminRole(
  req: Request,
  supabase: SupabaseClient,
  allowedRoles: string[]
) {
  const user = await getAuthenticatedUser(req, supabase);
  if (!user) return { error: "Authentication required", status: 401 };
  const { data: admin } = await supabase
    .from("admin_users")
    .select("id, email, full_name, role, is_active")
    .eq("id", user.id)
    .eq("is_active", true)
    .single();
  if (!admin || !allowedRoles.includes(admin.role)) {
    await supabase.from("security_events").insert({
      event_type: "unauthorized_admin_access",
      severity: "warning",
      user_id: user.id,
      details: { allowedRoles, actualRole: admin?.role ?? null, path: new URL(req.url).pathname },
    });
    return { error: "Forbidden: insufficient administrator role", status: 403 };
  }
  return { user, admin };
}

export async function sha256Hex(message: string): Promise<string> {
  const data = new TextEncoder().encode(message);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function normalizeIndianPhone(countryCode: string, phone: string): string | null {
  const cc = (countryCode || "+91").trim();
  const digits = String(phone || "").replace(/\D/g, "");
  if (cc === "+91") {
    if (!/^[6-9]\d{9}$/.test(digits)) return null;
    return `+91${digits}`;
  }
  if (!/^\+[1-9]\d{0,3}$/.test(cc) || digits.length < 7 || digits.length > 14) return null;
  return `${cc}${digits}`;
}
