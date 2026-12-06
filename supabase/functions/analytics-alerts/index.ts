import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const KIND_COLOR: Record<string, string> = { breach: "#dc2626", escalated: "#dc2626", approaching: "#d97706", cleared: "#059669" };

interface Alert { id: string; user_id: string; kind: string; title: string; body: string }

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: { user }, error: authError } = await admin.auth.getUser(token);
    if (authError || !user) return json({ error: "Unauthorized" }, 401);

    const { tenant_id } = await req.json().catch(() => ({}));
    if (typeof tenant_id !== "string" || !/^[0-9a-f-]{36}$/i.test(tenant_id)) return json({ error: "Invalid request" }, 400);

    const [tu, st] = await Promise.all([
      admin.from("tenant_users").select("user_id").eq("tenant_id", tenant_id).eq("user_id", user.id).maybeSingle(),
      admin.from("staff_accounts").select("auth_user_id").eq("tenant_id", tenant_id).eq("auth_user_id", user.id).eq("status", "active").maybeSingle(),
    ]);
    if (!tu.data && !st.data) return json({ error: "Unauthorized" }, 403);

    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (!apiKey) return json({ sent: 0, note: "Email is not configured" });

    const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const { data: claimed, error: claimError } = await admin.from("analytics_notifications")
      .update({ email_status: "sending" })
      .eq("tenant_id", tenant_id).eq("email_status", "pending").gte("created_at", since)
      .select("id, user_id, kind, title, body");
    if (claimError) throw claimError;
    const alerts = (claimed ?? []) as Alert[];
    if (!alerts.length) return json({ sent: 0 });

    const byUser = new Map<string, Alert[]>();
    for (const a of alerts) byUser.set(a.user_id, [...(byUser.get(a.user_id) ?? []), a]);

    let sent = 0;
    for (const [userId, list] of byUser) {
      const ids = list.map((a) => a.id);
      const { data: u } = await admin.auth.admin.getUserById(userId);
      const to = u?.user?.email;
      if (!to) {
        await admin.from("analytics_notifications").update({ email_status: "failed" }).in("id", ids);
        continue;
      }
      const subject = list.length === 1 ? list[0].title : `${list.length} mandate alerts`;
      const rows = list.map((a) => `
        <tr><td style="padding:12px 16px;border-bottom:1px solid #e2e8f0">
          <div style="font-weight:600;color:${KIND_COLOR[a.kind] ?? "#0f172a"}">${esc(a.title)}</div>
          <div style="color:#475569;font-size:14px;margin-top:4px">${esc(a.body)}</div>
        </td></tr>`).join("");
      const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a">
        <h2 style="font-size:18px;margin:0 0 8px">Fund mandate alert</h2>
        <p style="color:#475569;font-size:14px;margin:0 0 16px">A guideline on one of your funds has changed. Open Portfolio Analytics, Rules &amp; breaches, to review.</p>
        <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px">${rows}</table>
        <p style="color:#94a3b8;font-size:12px;margin-top:16px">You can change which alerts you receive from the bell in Portfolio Analytics.</p></div>`;
      const text = list.map((a) => `${a.title}\n${a.body}`).join("\n\n");

      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: "ClearNAV Alerts <info@clearnav.cv>", to: [to], subject: subject.replace(/[\r\n]+/g, " ").slice(0, 160), html, text }),
      });
      if (res.ok) {
        sent += list.length;
        await admin.from("analytics_notifications").update({ email_status: "sent", emailed_at: new Date().toISOString() }).in("id", ids);
      } else {
        console.error("alert email failed", res.status, await res.text());
        await admin.from("analytics_notifications").update({ email_status: "failed" }).in("id", ids);
      }
    }
    return json({ sent });
  } catch (e) {
    console.error("analytics-alerts error", e);
    return json({ error: "Could not send alerts" }, 500);
  }
});
