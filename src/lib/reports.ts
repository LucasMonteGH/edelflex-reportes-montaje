import { supabase } from "./supabase";
import { loadFields, loadSettings } from "./config";
import { countLocalPhotos, dataUrlToBlob, listFolder, removeFolder, uploadBlob, uploadPhotos } from "./images";
import { BUCKET } from "./supabase";
import { generateRdmPdf } from "./pdf";
import type { Answers, Block, Conformity, DailyReport, FormField, Photo, Project } from "./types";

export type Closure = {
  conformity: Conformity | null;
  client_comment: string;
  client_absent: boolean;
  client_signature: string | null; // dataURL o URL pública
  client_signature_name: string;
  edelflex_signature: string | null;
  edelflex_signature_name: string;
};

export type SaveProgress = { label: string; current?: number; total?: number };

const folderOf = (projectId: string, reportId: string) => `rdm/${projectId}/${reportId}`;

async function uploadSignature(dataUrl: string | null, path: string): Promise<string | null> {
  if (!dataUrl) return null;
  if (!dataUrl.startsWith("data:")) return dataUrl;
  const url = await uploadBlob(path, await dataUrlToBlob(dataUrl), "image/png");
  return `${url}?v=${Date.now()}`;
}

/** Sube fotos nuevas de todas las preguntas de tipo imágenes / grupos. */
async function uploadAnswerPhotos(
  fields: FormField[],
  answers: Answers,
  folder: string,
  onProgress?: (p: SaveProgress) => void,
): Promise<Answers> {
  const out: Answers = { ...answers };
  const total = fields
    .filter((f) => f.input_type === "images" || f.input_type === "blocks")
    .reduce((n, f) => n + countLocalPhotos(answers[f.field_key]), 0);
  let done = 0;
  const tick = () => onProgress?.({ label: "Subiendo fotos", current: ++done, total });
  if (total) onProgress?.({ label: "Subiendo fotos", current: 0, total });
  for (const f of fields) {
    const v = answers[f.field_key];
    if (f.input_type === "images" && Array.isArray(v)) {
      out[f.field_key] = await uploadPhotos(v as Photo[], `${folder}/fotos`, tick);
    } else if (f.input_type === "blocks" && Array.isArray(v)) {
      const blocks: Block[] = [];
      for (const b of v as Block[]) {
        blocks.push({ ...b, photos: await uploadPhotos(b.photos ?? [], `${folder}/fotos`, tick) });
      }
      out[f.field_key] = blocks;
    }
  }
  return out;
}

export async function saveReport(opts: {
  project: Project;
  existing?: DailyReport | null;
  answers: Answers;
  closure: Closure;
  fields: FormField[];
  userName: string;
  onProgress?: (p: SaveProgress) => void;
}): Promise<DailyReport> {
  const { project, existing, closure, fields, onProgress } = opts;
  const reportId = existing?.id ?? crypto.randomUUID();
  const folder = folderOf(project.id, reportId);

  const answers = await uploadAnswerPhotos(fields, opts.answers, folder, onProgress);
  onProgress?.({ label: "Guardando firmas" });
  const [clientSig, edelSig] = await Promise.all([
    closure.client_absent ? null : uploadSignature(closure.client_signature, `${folder}/firmas/cliente.png`),
    uploadSignature(closure.edelflex_signature, `${folder}/firmas/edelflex.png`),
  ]);

  onProgress?.({ label: "Guardando reporte" });
  const { fecha, ...rest } = answers;
  const row = {
    project_id: project.id,
    report_date: String(fecha ?? existing?.report_date ?? ""),
    data: rest,
    conformity: closure.client_absent ? null : closure.conformity,
    client_comment: closure.client_absent ? null : closure.client_comment.trim() || null,
    client_absent: closure.client_absent,
    client_signature_url: clientSig,
    client_signature_name: closure.client_absent ? null : closure.client_signature_name.trim() || null,
    edelflex_signature_url: edelSig,
    edelflex_signature_name: closure.edelflex_signature_name.trim() || null,
  };
  const res = existing
    ? await supabase.from("daily_reports").update(row).eq("id", reportId).select("*").single()
    : await supabase
        .from("daily_reports")
        .insert({ ...row, id: reportId, created_by: opts.userName })
        .select("*")
        .single();
  if (res.error) throw res.error;
  if (existing) await removeUnusedPhotos(fields, answers, folder);
  return res.data as DailyReport;
}

/** Al editar: borra del almacenamiento las fotos que se sacaron del reporte. */
async function removeUnusedPhotos(fields: FormField[], answers: Answers, folder: string) {
  try {
    const used = new Set<string>();
    const add = (p: Photo) => p.path && used.add(p.path);
    for (const f of fields) {
      const v = answers[f.field_key];
      if (!Array.isArray(v)) continue;
      if (f.input_type === "images") (v as Photo[]).forEach(add);
      if (f.input_type === "blocks") (v as Block[]).forEach((b) => (b.photos ?? []).forEach(add));
    }
    const stale = (await listFolder(`${folder}/fotos`)).filter((p) => !used.has(p));
    if (stale.length) await supabase.storage.from(BUCKET).remove(stale);
  } catch (e) {
    console.warn("[removeUnusedPhotos]", e); // no bloquea el guardado
  }
}

export async function loadReportBundle(reportId: string) {
  const { data: report, error } = await supabase.from("daily_reports").select("*").eq("id", reportId).single();
  if (error) throw error;
  const { data: project, error: pErr } = await supabase
    .from("projects")
    .select("*")
    .eq("id", (report as DailyReport).project_id)
    .single();
  if (pErr) throw pErr;
  return { report: report as DailyReport, project: project as Project };
}

/**
 * Para el PDF se usan TODAS las preguntas (también las desactivadas) que
 * tengan respuesta, así un reporte viejo no pierde datos si se desactiva
 * una pregunta después.
 */
async function pdfFields() {
  const [pf, rf] = await Promise.all([loadFields("proyecto", false), loadFields("reporte", false)]);
  return { pf, rf };
}

export async function buildPdf(report: DailyReport, project: Project): Promise<Blob> {
  const [{ pf, rf }, settings] = await Promise.all([pdfFields(), loadSettings()]);
  const has = (src: Answers, f: FormField) => f.active || (src[f.field_key] !== undefined && src[f.field_key] !== null && src[f.field_key] !== "");
  return generateRdmPdf({
    report,
    project,
    projectFields: pf.filter((f) => has(project.data, f)),
    reportFields: rf.filter((f) => f.field_key === "fecha" || has(report.data, f)),
    settings,
  });
}

/** Genera el PDF, lo sube y manda el mail interno. Guarda el estado del mail. */
export async function publishReport(
  report: DailyReport,
  project: Project,
  onProgress?: (p: SaveProgress) => void,
): Promise<{ ok: boolean; error?: string; ccDropped?: string[] }> {
  try {
    onProgress?.({ label: "Generando PDF" });
    const blob = await buildPdf(report, project);
    const url = await uploadBlob(`${folderOf(project.id, report.id)}/${report.report_number}.pdf`, blob, "application/pdf");
    const pdfUrl = `${url}?v=${Date.now()}`;
    await supabase.from("daily_reports").update({ pdf_url: pdfUrl }).eq("id", report.id);

    onProgress?.({ label: "Enviando mail" });
    const { data, error } = await supabase.functions.invoke("send-rdm-email", {
      body: { reportId: report.id, pdfUrl, appUrl: window.location.origin },
    });
    if (error) {
      let msg = error.message || "Error enviando el mail";
      try {
        const ctx = (error as unknown as { context?: Response }).context;
        if (ctx && typeof ctx.json === "function") {
          const j = await ctx.json();
          if (j?.error) msg = String(j.error);
        }
      } catch {
        /* ignore */
      }
      throw new Error(msg);
    }
    if (!data || data.ok !== true) throw new Error(data?.error || "Respuesta inválida del servidor de mail");
    const dropped: string[] = Array.isArray(data.ccDropped) ? data.ccDropped : [];
    await supabase
      .from("daily_reports")
      .update({
        email_status: "enviado",
        email_sent_at: new Date().toISOString(),
        email_error: dropped.length ? `Enviado sin copia: ${dropped.join(", ")}` : null,
      })
      .eq("id", report.id);
    return { ok: true, ccDropped: dropped };
  } catch (e) {
    const msg = (e as Error)?.message || "Error desconocido";
    console.error("[publishReport]", e);
    await supabase.from("daily_reports").update({ email_status: "error", email_error: msg }).eq("id", report.id);
    return { ok: false, error: msg };
  }
}

export async function deleteReport(report: DailyReport) {
  await removeFolder(folderOf(report.project_id, report.id)).catch((e) => console.warn(e));
  const { error } = await supabase.from("daily_reports").delete().eq("id", report.id);
  if (error) throw error;
}

export async function deleteProject(projectId: string) {
  await removeFolder(`rdm/${projectId}`).catch((e) => console.warn(e));
  const { error } = await supabase.from("projects").delete().eq("id", projectId);
  if (error) throw error;
}

export function pdfFileName(report: DailyReport, project: Project) {
  const safe = (s: unknown) => String(s ?? "").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, "");
  return [report.report_number, safe(project.data.cliente), report.report_date].filter(Boolean).join("-") + ".pdf";
}
