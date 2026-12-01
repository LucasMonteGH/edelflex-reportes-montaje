// Edge function: send-rdm-email
// Un mail interno cada vez que se carga uno o más montajes de un día (RDM),
// con el PDF del día completo hasta ese momento adjunto por URL.
// Mismo esquema que send-report-email de RDS: destinatario principal +
// copias (CC) configurables en Ajustes, remitente configurable, Resend.
//
// Destinatarios con cuenta propia de Resend: sin dominio verificado, Resend
// solo entrega al dueño de cada cuenta. Por eso cada persona extra tiene su
// propia cuenta y su clave en un secreto (RESEND_API_KEY_2, _3, …); el mismo
// mail se envía una vez por cada una (Ajustes → app_settings.extra_recipients).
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

async function sendResend(payload: unknown, apiKey = RESEND_API_KEY) {
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { resp, body: await resp.text() };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    if (!RESEND_API_KEY) return jsonRes({ ok: false, error: "Falta configurar RESEND_API_KEY en Supabase" }, 500);

    const { dayId, pdfUrl, appUrl, newMontajes, note } = await req.json();
    if (!dayId) return jsonRes({ ok: false, error: "dayId requerido" }, 400);
    const noteText = typeof note === "string" ? note.slice(0, 500) : "";

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: day, error: dErr } = await supabase
      .from("daily_reports")
      .select("*, projects(*)")
      .eq("id", dayId)
      .maybeSingle();
    if (dErr) throw dErr;
    if (!day) return jsonRes({ ok: false, error: "Reporte no encontrado" }, 404);
    const voided = day.status === "anulado";
    if (!voided && (typeof pdfUrl !== "string" || !pdfUrl.startsWith(`${SUPABASE_URL}/storage/`)))
      return jsonRes({ ok: false, error: "pdfUrl inválido" }, 400);
    const p: Record<string, unknown> = (day.projects?.data as Record<string, unknown>) ?? {};
    const [{ data: parts }, { data: secs }] = await Promise.all([
      supabase.from("report_parts").select("*").eq("day_id", dayId).order("created_at"),
      supabase.from("report_sections").select("*").eq("day_id", dayId),
    ]);
    const partById = new Map((parts ?? []).map((x: any) => [x.id, x]));
    const secByMontaje = new Map((secs ?? []).map((x: any) => [x.montaje, x]));

    const { data: settings } = await supabase
      .from("app_settings")
      .select("key, value")
      .in("key", ["internal_notification_email", "email_from", "extra_recipients"]);
    const map: Record<string, string> = {};
    (settings ?? []).forEach((s: { key: string; value: string }) => (map[s.key] = s.value));
    const internalTo = map.internal_notification_email?.trim() || "lucas.monte@edelflex.com";
    const fromAddr = map.email_from?.trim() || Deno.env.get("RESEND_FROM") || "Edelflex <onboarding@resend.dev>";
    let extras: { email: string; secret: string }[] = [];
    try {
      const parsed = JSON.parse(map.extra_recipients || "[]");
      if (Array.isArray(parsed))
        extras = parsed.filter(
          (x: any) => x && EMAIL_RE.test(String(x.email ?? "")) && /^RESEND_API_KEY_\d+$/.test(String(x.secret ?? "")),
        );
    } catch {
      extras = [];
    }

    const { data: ccRows } = await supabase.from("email_settings").select("email");
    const ccRaw = (ccRows ?? []).map((x: { email: string }) => String(x.email ?? "").trim().toLowerCase()).filter(Boolean);
    const cc = Array.from(new Set(ccRaw)).filter((e) => EMAIL_RE.test(e) && e !== internalTo.toLowerCase());
    const dropped: string[] = [];

    const v = (x: unknown) => esc(x ?? "—") || "—";
    const date = fmtDate(day.report_date);
    const MONTAJES: [string, string, string][] = [
      ["mecanico", "Montaje mecánico", "Mecánico"],
      ["electrico", "Montaje eléctrico", "Eléctrico"],
      ["pem", "Puesta en marcha (PEM)", "PEM"],
    ];
    const added = new Set<string>(Array.isArray(newMontajes) ? newMontajes.map(String) : []);
    const loadedShort = MONTAJES.filter(([k]) => secByMontaje.has(k)).map(([, , s]) => s);
    const subject = voided
      ? `[${day.report_number}] ANULADO — Reporte de montaje — ${p.cliente ?? "—"} — ${p.proyecto ?? "—"} — ${date}`
      : `[${day.report_number}] Reporte de montaje — ${p.cliente ?? "—"} — ${p.proyecto ?? "—"} — ${date} — ${loadedShort.join(" + ") || "sin montajes"}${noteText && !added.size ? " (actualizado)" : ""}`;

    const time = (iso: string) =>
      new Date(iso).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
    const statusRows = MONTAJES.map(([k, label]) => {
      const s: any = secByMontaje.get(k);
      if (!s) return `<tr><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;color:#94a3b8;">○ ${esc(label)}</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;color:#94a3b8;">Sin reporte para este día</td></tr>`;
      const part: any = partById.get(s.part_id);
      const ops = fmtList(s.data?.operarios);
      const isNew = added.has(k) ? ` <span style="background:#dcfce7;color:#166534;border-radius:9px;padding:1px 6px;font-size:11px;">nuevo</span>` : "";
      return `<tr><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;"><strong>✓ ${esc(label)}</strong>${isNew}</td><td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">${esc(ops)}<br><span style="color:#64748b;font-size:12px;">Cargado ${part ? `por ${esc(part.created_by ?? "")} a las ${esc(time(part.created_at))}` : ""}</span></td></tr>`;
    }).join("");
    const difs = MONTAJES.map(([k, label]) => {
      const t = String((secByMontaje.get(k) as any)?.data?.dificultades ?? "").trim();
      return t ? `<p style="margin: 4px 0;"><strong>${esc(label)}:</strong> ${esc(t)}</p>` : "";
    }).join("");
    const signers = (parts ?? [])
      .filter((x: any) => x.edelflex_signature_url || x.client_signature_url)
      .map((x: any) => [x.client_signature_url ? `Cliente: ${x.client_signature_name ?? ""}` : "", x.edelflex_signature_url ? `Edelflex: ${x.edelflex_signature_name ?? ""}` : ""].filter(Boolean).join(" · "))
      .filter(Boolean);
    const confs = (parts ?? []).map((x: any) => CONFORMITY[x.conformity ?? ""]).filter(Boolean);

    const textoSugerido = `Estimado/a ${p.contacto ?? "cliente"},

Le compartimos el Reporte Diario de Montaje N° ${day.report_number} del proyecto ${p.proyecto ?? ""}${p.ubicacion ? ` en ${p.ubicacion}` : ""}, correspondiente al ${date}.

Adjunto encontrará el reporte completo en formato PDF.

Saludos cordiales,
Equipo Edelflex`;

    const html = `
<div style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto;">
  <div style="background-color: #1e3a5f; padding: 20px; text-align: center;">
    <h1 style="color: white; margin: 0; font-size: 20px;">Edelflex — Reporte de montaje</h1>
  </div>
  <div style="padding: 24px; background: #f8fafc;">
    ${noteText ? `<div style="background: ${voided ? "#fef2f2" : "#eff6ff"}; border: 1px solid ${voided ? "#fca5a5" : "#93c5fd"}; border-radius: 8px; padding: 12px 16px; margin: 0 0 12px 0; font-weight: bold; color: ${voided ? "#991b1b" : "#1e3a5f"};">${esc(noteText)}</div>` : ""}
    <p>${voided
      ? `Este reporte quedó <strong>anulado</strong>${day.void_reason ? `: ${esc(day.void_reason)}` : ""}. Su número no se vuelve a usar. No se adjunta PDF.`
      : `${!noteText ? (added.size ? `Se cargó ${esc(MONTAJES.filter(([k]) => added.has(k)).map(([, l]) => l).join(" y "))}. ` : "Reenvío del reporte. ") : ""}Se adjunta el PDF con todo lo cargado en el día hasta ahora.`}</p>
    <div style="background: white; border-radius: 8px; padding: 16px; margin: 16px 0; border-left: 4px solid #1e3a5f;">
      <h3 style="margin: 0 0 12px 0; color: #1e3a5f;">Resumen</h3>
      <p style="margin: 4px 0;"><strong>N° RDM:</strong> ${v(day.report_number)} · <strong>Fecha:</strong> ${esc(date)}</p>
      <p style="margin: 4px 0;"><strong>Cliente:</strong> ${v(p.cliente)}</p>
      <p style="margin: 4px 0;"><strong>Proyecto:</strong> ${v(p.proyecto)}</p>
      <p style="margin: 4px 0;"><strong>Orden de Venta (OV):</strong> ${v(p.ov)} · <strong>Ubicación:</strong> ${v(p.ubicacion)}</p>
      ${confs.length ? `<p style="margin: 4px 0;"><strong>Conformidad del cliente:</strong> ${esc(confs.join(" · "))}</p>` : ""}
      ${signers.length ? `<p style="margin: 4px 0;"><strong>Firmas:</strong> ${esc(signers.join(" | "))}</p>` : ""}
    </div>
    <div style="background: white; border-radius: 8px; padding: 16px; margin: 16px 0;">
      <h3 style="margin: 0 0 8px 0; color: #1e3a5f;">Montajes del día</h3>
      <table style="border-collapse: collapse; width: 100%; font-size: 13px;">${statusRows}</table>
    </div>
    ${difs ? `<div style="background: #fef2f2; border: 1px solid #fca5a5; border-radius: 8px; padding: 16px; margin: 16px 0;">
      <h3 style="margin: 0 0 8px 0; color: #991b1b;">⚠️ Dificultades / Inconvenientes</h3>${difs}</div>` : ""}
    ${voided ? "" : `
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
    `}
    ${typeof appUrl === "string" && /^https?:\/\//.test(appUrl) ? `<div style="text-align: center; margin: 20px 0;">
      <a href="${esc(`${appUrl}/reportes/${dayId}`)}" style="background-color: #1e3a5f; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold;">Ver reporte</a>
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
    };
    if (!voided) payload.attachments = [{ filename: `${day.report_number}.pdf`, path: pdfUrl }];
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

    // Mismo mail a cada destinatario con cuenta propia de Resend (con SU clave).
    const extraFailed: { email: string; error: string }[] = [];
    for (const x of extras) {
      if (x.email.toLowerCase() === internalTo.toLowerCase()) continue;
      const key = Deno.env.get(x.secret);
      if (!key) {
        extraFailed.push({ email: x.email, error: `falta cargar el secreto ${x.secret} en Supabase` });
        continue;
      }
      const extraPayload: Record<string, unknown> = { ...payload, to: [x.email] };
      delete extraPayload.cc;
      const r = await sendResend(extraPayload, key);
      if (!r.resp.ok) {
        console.warn("[send-rdm-email] extra error", x.email, r.resp.status, r.body);
        let msg = `Resend ${r.resp.status}`;
        try {
          msg = JSON.parse(r.body)?.message || msg;
        } catch {
          /* ignore */
        }
        extraFailed.push({ email: x.email, error: msg });
      }
    }
    return jsonRes({ ok: true, to: internalTo, cc: usedCc, ccDropped: dropped, extraFailed }, 200);
  } catch (e) {
    console.error("[send-rdm-email] error", e);
    return jsonRes({ ok: false, error: (e as Error).message || "Error desconocido" }, 500);
  }
});
