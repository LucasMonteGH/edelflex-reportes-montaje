// Edge function: send-rdm-email
// Un mail interno por reporte diario (RDM) con el PDF adjunto por URL.
// Mismo esquema que send-report-email de RDS: destinatario principal +
// copias (CC) configurables en Ajustes, remitente configurable, Resend.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function esc(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function jsonRes(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
function fmtList(list: unknown): string {
  const arr = (Array.isArray(list) ? list : []).map(String).filter(Boolean);
  if (arr.length === 0) return "—";
  if (arr.length === 1) return arr[0];
  return `${arr.slice(0, -1).join(", ")} y ${arr[arr.length - 1]}`;
}
function fmtDate(d: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
}
const CONFORMITY: Record<string, string> = {
  muy_conforme: "Muy conforme",
  conforme: "Conforme",
  poco_conforme: "Poco conforme",
  no_conforme: "No conforme",
};

async function sendResend(payload: unknown) {
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { resp, body: await resp.text() };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    if (!RESEND_API_KEY) return jsonRes({ ok: false, error: "Falta configurar RESEND_API_KEY en Supabase" }, 500);

    const { reportId, pdfUrl, appUrl } = await req.json();
    if (!reportId) return jsonRes({ ok: false, error: "reportId requerido" }, 400);
    if (typeof pdfUrl !== "string" || !pdfUrl.startsWith(`${SUPABASE_URL}/storage/`))
      return jsonRes({ ok: false, error: "pdfUrl inválido" }, 400);

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: rep, error: rErr } = await supabase
      .from("daily_reports")
      .select("*, projects(*)")
      .eq("id", reportId)
      .maybeSingle();
    if (rErr) throw rErr;
    if (!rep) return jsonRes({ ok: false, error: "Reporte no encontrado" }, 404);
    const p: Record<string, unknown> = (rep.projects?.data as Record<string, unknown>) ?? {};
    const d: Record<string, unknown> = (rep.data as Record<string, unknown>) ?? {};

    const { data: settings } = await supabase
      .from("app_settings")
      .select("key, value")
      .in("key", ["internal_notification_email", "email_from"]);
    const map: Record<string, string> = {};
    (settings ?? []).forEach((s: { key: string; value: string }) => (map[s.key] = s.value));
    const internalTo = map.internal_notification_email?.trim() || "lucas.monte@edelflex.com";
    const fromAddr = map.email_from?.trim() || Deno.env.get("RESEND_FROM") || "Edelflex <onboarding@resend.dev>";

    const { data: ccRows } = await supabase.from("email_settings").select("email");
    const ccRaw = (ccRows ?? []).map((x: { email: string }) => String(x.email ?? "").trim().toLowerCase()).filter(Boolean);
    const cc = Array.from(new Set(ccRaw)).filter((e) => EMAIL_RE.test(e) && e !== internalTo.toLowerCase());
    const dropped: string[] = [];

    const v = (x: unknown) => esc(x ?? "—") || "—";
    const blocks = Array.isArray(d.tareas) ? (d.tareas as { title?: string }[]) : [];
    const blockTitles = blocks.map((b) => b.title).filter(Boolean).join(" · ");
    const date = fmtDate(rep.report_date);

    const subject = `[${rep.report_number}] Reporte de montaje — ${p.cliente ?? "—"} — ${p.proyecto ?? "—"} — ${date}`;

    const textoSugerido = `Estimado/a ${p.contacto ?? "cliente"},

Le compartimos el Reporte Diario de Montaje N° ${rep.report_number} del proyecto ${p.proyecto ?? ""}${p.ubicacion ? ` en ${p.ubicacion}` : ""}, correspondiente al ${date}.

Adjunto encontrará el reporte completo en formato PDF.

Saludos cordiales,
Equipo Edelflex`;

    const html = `
<div style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto;">
  <div style="background-color: #1e3a5f; padding: 20px; text-align: center;">
    <h1 style="color: white; margin: 0; font-size: 20px;">Edelflex — Reporte de montaje</h1>
  </div>
  <div style="padding: 24px; background: #f8fafc;">
    <p>Se cargó un nuevo reporte diario de montaje. Se adjunta el PDF.</p>
    <div style="background: white; border-radius: 8px; padding: 16px; margin: 16px 0; border-left: 4px solid #1e3a5f;">
      <h3 style="margin: 0 0 12px 0; color: #1e3a5f;">Resumen</h3>
      <p style="margin: 4px 0;"><strong>N° RDM:</strong> ${v(rep.report_number)}</p>
      <p style="margin: 4px 0;"><strong>Fecha:</strong> ${esc(date)}</p>
      <p style="margin: 4px 0;"><strong>Cliente:</strong> ${v(p.cliente)}</p>
      <p style="margin: 4px 0;"><strong>Proyecto:</strong> ${v(p.proyecto)}</p>
      <p style="margin: 4px 0;"><strong>Orden de Venta (OV):</strong> ${v(p.ov)}</p>
      <p style="margin: 4px 0;"><strong>Ubicación:</strong> ${v(p.ubicacion)}</p>
      <p style="margin: 4px 0;"><strong>Tareas realizadas por:</strong> ${esc(fmtList(d.realizado_por))}</p>
      ${blockTitles ? `<p style="margin: 4px 0;"><strong>Frentes de trabajo:</strong> ${esc(blockTitles)}</p>` : ""}
      <p style="margin: 4px 0;"><strong>Conformidad del cliente:</strong> ${esc(rep.client_absent ? "Cliente no presente" : CONFORMITY[rep.conformity ?? ""] ?? "—")}</p>
      ${rep.client_comment ? `<p style="margin: 4px 0;"><strong>Comentario del cliente:</strong> ${esc(rep.client_comment)}</p>` : ""}
      <p style="margin: 4px 0;"><strong>Firmado por Edelflex:</strong> ${v(rep.edelflex_signature_name)}</p>
    </div>
    <div style="background: #fffbeb; border: 1px solid #f59e0b; border-radius: 8px; padding: 16px; margin: 16px 0;">
      <h3 style="margin: 0 0 12px 0; color: #92400e;">📋 Datos del cliente para reenvío</h3>
      <p style="margin: 4px 0;"><strong>Cliente:</strong> ${v(p.cliente)}</p>
      <p style="margin: 4px 0;"><strong>Contacto:</strong> ${v(p.contacto)} · <strong>Teléfono:</strong> ${v(p.telefono)}</p>
      <p style="margin: 8px 0 4px 0;"><strong>Email del cliente:</strong></p>
      <p style="font-size: 18px; font-weight: bold; color: #1e3a5f; margin: 4px 0;">${v(p.email)}</p>
    </div>
    <div style="background: #f1f5f9; border-radius: 8px; padding: 16px; margin: 16px 0;">
      <p style="margin: 0 0 8px 0; font-weight: bold; color: #1e3a5f;">✉️ Texto sugerido para el cliente:</p>
      <p style="margin: 0; font-size: 13px; line-height: 1.6; white-space: pre-wrap; color: #334155;">${esc(textoSugerido)}</p>
    </div>
    ${typeof appUrl === "string" && /^https?:\/\//.test(appUrl) ? `<div style="text-align: center; margin: 20px 0;">
      <a href="${esc(`${appUrl}/reportes/${reportId}`)}" style="background-color: #1e3a5f; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold;">Ver reporte</a>
    </div>` : ""}
    <p style="color: #64748b; font-size: 12px; margin-top: 24px; border-top: 1px solid #e2e8f0; padding-top: 16px;">
      Este es un mensaje automático del sistema de reportes de montaje de Edelflex.
    </p>
  </div>
</div>`;

    const payload: Record<string, unknown> = {
      from: fromAddr,
      to: [internalTo],
      subject,
      html,
      attachments: [{ filename: `${rep.report_number}.pdf`, path: pdfUrl }],
    };
    if (cc.length) payload.cc = cc;

    let { resp, body } = await sendResend(payload);
    let usedCc = cc;
    const recipientError =
      (resp.status === 403 || resp.status === 422) &&
      /validation_error|recipient|verify a domain|testing emails/i.test(body);
    if (!resp.ok && recipientError && cc.length) {
      console.warn("[send-rdm-email] reintento sin CC:", resp.status, body);
      delete payload.cc;
      ({ resp, body } = await sendResend(payload));
      dropped.push(...cc);
      usedCc = [];
    }
    if (!resp.ok) {
      console.error("[send-rdm-email] resend error", resp.status, body);
      return jsonRes({ ok: false, error: `Resend ${resp.status}: ${body}` }, 502);
    }
    return jsonRes({ ok: true, to: internalTo, cc: usedCc, ccDropped: dropped }, 200);
  } catch (e) {
    console.error("[send-rdm-email] error", e);
    return jsonRes({ ok: false, error: (e as Error).message || "Error desconocido" }, 500);
  }
});
