import { BUCKET, supabase } from "./supabase";
import { loadFields, loadSettings } from "./config";
import { countLocalPhotos, dataUrlToBlob, listFolder, removeFolder, uploadBlob, uploadPhotos } from "./images";
import { generateRdmPdf } from "./pdf";
import type {
  Answers,
  Conformity,
  DailyReport,
  FormField,
  Montaje,
  Photo,
  Project,
  ReportPart,
  ReportSection,
} from "./types";
import { montajeLabel, montajeOrder } from "./types";

/** Conformidad y firmas de una carga (todo opcional). */
export type Closure = {
  conformity: Conformity | null;
  client_comment: string;
  client_signature: string | null; // dataURL o URL pública
  client_signature_name: string;
  edelflex_signature: string | null;
  edelflex_signature_name: string;
};

/** Un montaje dentro del formulario. */
export type SectionDraft = { key: string; montaje: Montaje | ""; answers: Answers };

export type SaveProgress = { label: string; current?: number; total?: number };

// rdm/{proyecto}/{fecha}/{carga}/fotos|firmas … y el PDF del día en rdm/{proyecto}/{fecha}/
const dayFolder = (projectId: string, date: string) => `rdm/${projectId}/${date}`;
const partFolder = (projectId: string, date: string, partId: string) => `${dayFolder(projectId, date)}/${partId}`;

/** Error de la base traducido a un mensaje para el usuario. */
export function friendlyError(e: unknown): string {
  const msg = (e as { message?: string })?.message ?? String(e);
  const dup = /MONTAJE_DUPLICADO:(\w+)/.exec(msg);
  if (dup) return `${montajeLabel(dup[1]!)} ya fue cargado para ese día (desde otro dispositivo o en otra carga). Elegí otro montaje o editá el existente.`;
  if (msg.includes("SIN_MONTAJES")) return "Cargá al menos un montaje.";
  return msg;
}

async function uploadSignature(dataUrl: string | null, path: string): Promise<string | null> {
  if (!dataUrl) return null;
  if (!dataUrl.startsWith("data:")) return dataUrl;
  const url = await uploadBlob(path, await dataUrlToBlob(dataUrl), "image/png");
  return `${url}?v=${Date.now()}`;
}

const imageFields = (fields: FormField[]) => fields.filter((f) => f.input_type === "images");

/** Saca vacíos y espacios sobrantes de las respuestas. */
function cleanAnswers(a: Answers): Answers {
  const out: Answers = {};
  for (const [k, v] of Object.entries(a)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string") {
      if (v.trim()) out[k] = v.trim();
    } else if (Array.isArray(v)) {
      if (v.length) out[k] = v;
    } else out[k] = v;
  }
  return out;
}

/**
 * Guarda una carga (nueva o editada): sube fotos y firmas y después guarda
 * todo junto en la base con rdm_save_part (una sola transacción que impide
 * montajes repetidos en el mismo día).
 */
export async function savePart(opts: {
  project: Project;
  date: string;
  existing?: ReportPart | null;
  sections: SectionDraft[];
  closure: Closure;
  fields: FormField[];
  userName: string;
  onProgress?: (p: SaveProgress) => void;
}): Promise<{ dayId: string; reportNumber: string; partId: string }> {
  const { project, date, existing, closure, fields, onProgress } = opts;
  const partId = existing?.id ?? crypto.randomUUID();
  const folder = partFolder(project.id, date, partId);
  const imgs = imageFields(fields);

  const total = opts.sections.reduce((n, s) => n + imgs.reduce((m, f) => m + countLocalPhotos(s.answers[f.field_key]), 0), 0);
  let done = 0;
  const tick = () => onProgress?.({ label: "Subiendo fotos", current: ++done, total });
  if (total) onProgress?.({ label: "Subiendo fotos", current: 0, total });

  const sections: { montaje: Montaje; data: Answers }[] = [];
  for (const s of opts.sections) {
    if (!s.montaje) throw new Error("Elegí el tipo de montaje en todos los grupos.");
    const data: Answers = { ...s.answers };
    for (const f of imgs) {
      const v = data[f.field_key];
      if (Array.isArray(v)) data[f.field_key] = await uploadPhotos(v as Photo[], `${folder}/fotos`, tick);
    }
    sections.push({ montaje: s.montaje, data: cleanAnswers(data) });
  }

  onProgress?.({ label: "Guardando firmas" });
  const [clientSig, edelSig] = await Promise.all([
    uploadSignature(closure.client_signature, `${folder}/firmas/cliente.png`),
    uploadSignature(closure.edelflex_signature, `${folder}/firmas/edelflex.png`),
  ]);

  onProgress?.({ label: "Guardando reporte" });
  const { data, error } = await supabase.rpc("rdm_save_part", {
    p_project_id: project.id,
    p_date: date,
    p_part_id: partId,
    p_part: {
      conformity: closure.conformity ?? "",
      client_comment: closure.client_comment.trim(),
      client_signature_url: clientSig ?? "",
      client_signature_name: clientSig ? closure.client_signature_name.trim() : "",
      edelflex_signature_url: edelSig ?? "",
      edelflex_signature_name: edelSig ? closure.edelflex_signature_name.trim() : "",
    },
    p_sections: sections,
    p_user: opts.userName,
  });
  if (error) {
    // Carga nueva rechazada: no dejar fotos huérfanas en el almacenamiento.
    if (!existing) await removeFolder(folder).catch(() => {});
    throw new Error(friendlyError(error));
  }
  if (existing) await removeUnusedFiles(sections, imgs, folder);
  const r = data as { day_id: string; report_number: string };
  return { dayId: r.day_id, reportNumber: r.report_number, partId };
}

/** Al editar: borra del almacenamiento las fotos que se sacaron de la carga. */
async function removeUnusedFiles(sections: { data: Answers }[], imgs: FormField[], folder: string) {
  try {
    const used = new Set<string>();
    for (const s of sections)
      for (const f of imgs) {
        const v = s.data[f.field_key];
        if (Array.isArray(v)) (v as Photo[]).forEach((p) => p.path && used.add(p.path));
      }
    const stale = (await listFolder(`${folder}/fotos`)).filter((p) => !used.has(p));
    if (stale.length) await supabase.storage.from(BUCKET).remove(stale);
  } catch (e) {
    console.warn("[removeUnusedFiles]", e); // no bloquea el guardado
  }
}

export type DayBundle = {
  day: DailyReport;
  project: Project;
  parts: ReportPart[];
  sections: ReportSection[]; // ordenados: mecánico, eléctrico, PEM
};

export async function loadDayBundle(dayId: string): Promise<DayBundle> {
  const { data: day, error } = await supabase.from("daily_reports").select("*").eq("id", dayId).single();
  if (error) throw error;
  const d = day as DailyReport;
  const [{ data: project, error: pErr }, { data: parts }, { data: sections }] = await Promise.all([
    supabase.from("projects").select("*").eq("id", d.project_id).single(),
    supabase.from("report_parts").select("*").eq("day_id", dayId).order("created_at"),
    supabase.from("report_sections").select("*").eq("day_id", dayId),
  ]);
  if (pErr) throw pErr;
  return {
    day: d,
    project: project as Project,
    parts: (parts ?? []) as ReportPart[],
    sections: ((sections ?? []) as ReportSection[]).sort((a, b) => montajeOrder(a.montaje) - montajeOrder(b.montaje)),
  };
}

/** Montajes ya cargados en un día de un proyecto (para no repetirlos). */
export async function takenMontajes(projectId: string, date: string, exceptPartId?: string) {
  const { data: day } = await supabase
    .from("daily_reports")
    .select("id, report_number")
    .eq("project_id", projectId)
    .eq("report_date", date)
    .maybeSingle();
  if (!day) return { reportNumber: null as string | null, taken: new Map<Montaje, string>() };
  const [{ data: secs }, { data: parts }] = await Promise.all([
    supabase.from("report_sections").select("montaje, part_id").eq("day_id", day.id),
    supabase.from("report_parts").select("id, created_by").eq("day_id", day.id),
  ]);
  const who = new Map((parts ?? []).map((p: { id: string; created_by: string | null }) => [p.id, p.created_by ?? ""]));
  const taken = new Map<Montaje, string>();
  for (const s of (secs ?? []) as { montaje: Montaje; part_id: string }[])
    if (s.part_id !== exceptPartId) taken.set(s.montaje, who.get(s.part_id) ?? "");
  return { reportNumber: day.report_number as string, taken };
}

/** Para el PDF se usan TODAS las preguntas (también desactivadas) que tengan respuesta. */
export async function buildDayPdf(b: DayBundle): Promise<Blob> {
  const [pf, rf, settings] = await Promise.all([loadFields("proyecto", false), loadFields("reporte", false), loadSettings()]);
  const usedInSections = (f: FormField) => b.sections.some((s) => s.data[f.field_key] != null);
  return generateRdmPdf({
    day: b.day,
    project: b.project,
    parts: b.parts,
    sections: b.sections,
    projectFields: pf.filter((f) => f.active || b.project.data[f.field_key] != null),
    sectionFields: rf.filter((f) => f.active || usedInSections(f)),
    settings,
  });
}

/**
 * Genera el PDF del día con TODAS las cargas hasta ahora, lo sube y manda
 * el mail. `newMontajes` = lo que agregó esta carga (para el asunto).
 */
export async function publishDay(
  dayId: string,
  newMontajes: Montaje[],
  onProgress?: (p: SaveProgress) => void,
): Promise<{ ok: boolean; error?: string; ccDropped?: string[] }> {
  try {
    onProgress?.({ label: "Generando PDF del día" });
    const bundle = await loadDayBundle(dayId);
    const blob = await buildDayPdf(bundle);
    const url = await uploadBlob(
      `${dayFolder(bundle.project.id, bundle.day.report_date)}/${bundle.day.report_number}.pdf`,
      blob,
      "application/pdf",
    );
    const pdfUrl = `${url}?v=${Date.now()}`;
    await supabase.from("daily_reports").update({ pdf_url: pdfUrl }).eq("id", dayId);

    onProgress?.({ label: "Enviando mail" });
    const { data, error } = await supabase.functions.invoke("send-rdm-email", {
      body: { dayId, pdfUrl, newMontajes, appUrl: window.location.origin },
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
      .eq("id", dayId);
    return { ok: true, ccDropped: dropped };
  } catch (e) {
    const msg = (e as Error)?.message || "Error desconocido";
    console.error("[publishDay]", e);
    await supabase.from("daily_reports").update({ email_status: "error", email_error: msg }).eq("id", dayId);
    return { ok: false, error: msg };
  }
}

/** Borra una carga (y el día, si era la última). Regenera el PDF del día si quedan cargas. */
export async function deletePart(part: ReportPart, project: Project, date: string): Promise<{ dayDeleted: boolean }> {
  const { data, error } = await supabase.rpc("rdm_delete_part", { p_part_id: part.id });
  if (error) throw error;
  const r = data as { day_deleted: boolean };
  if (r.day_deleted) await removeFolder(dayFolder(project.id, date)).catch(() => {});
  else {
    await removeFolder(partFolder(project.id, date, part.id)).catch(() => {});
    try {
      const bundle = await loadDayBundle(part.day_id);
      const blob = await buildDayPdf(bundle);
      const url = await uploadBlob(`${dayFolder(project.id, date)}/${bundle.day.report_number}.pdf`, blob, "application/pdf");
      await supabase.from("daily_reports").update({ pdf_url: `${url}?v=${Date.now()}`, email_status: "pendiente" }).eq("id", part.day_id);
    } catch (e) {
      console.warn("[deletePart] no se pudo regenerar el PDF", e);
    }
  }
  return { dayDeleted: r.day_deleted };
}

export async function deleteProject(projectId: string) {
  await removeFolder(`rdm/${projectId}`).catch((e) => console.warn(e));
  const { error } = await supabase.from("projects").delete().eq("id", projectId);
  if (error) throw error;
}

export function pdfFileName(day: DailyReport, project: Project) {
  const safe = (s: unknown) => String(s ?? "").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, "");
  return [day.report_number, safe(project.data.cliente), day.report_date].filter(Boolean).join("-") + ".pdf";
}
