import { BUCKET, supabase } from "./supabase";
import { loadFields, loadSettings } from "./config";
import { countLocalPhotos, dataUrlToBlob, removeFolder, uploadBlob, uploadPhotos } from "./images";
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

// Archivos por carga, sin depender de la fecha (una carga o un montaje se puede mover de día):
//   rdm/{proyecto}/cargas/{carga}/fotos|firmas/…   y el PDF del día en rdm/{proyecto}/pdf/RDM-00001.pdf
const partFolder = (projectId: string, partId: string) => `rdm/${projectId}/cargas/${partId}`;
const pdfPath = (projectId: string, reportNumber: string) => `rdm/${projectId}/pdf/${reportNumber}.pdf`;

/** Rutas de storage a partir de una URL pública del bucket. */
function pathFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /\/storage\/v1\/object\/public\/rdm-files\/([^?]+)/.exec(url);
  return m ? decodeURIComponent(m[1]!) : null;
}
function photoPaths(sections: { data: Answers }[], imgs: FormField[]): Set<string> {
  const out = new Set<string>();
  for (const s of sections)
    for (const f of imgs) {
      const v = s.data[f.field_key];
      if (Array.isArray(v)) (v as Photo[]).forEach((p) => p.path && out.add(p.path));
    }
  return out;
}

/** Error de la base traducido a un mensaje para el usuario. */
export function friendlyError(e: unknown): string {
  const msg = (e as { message?: string })?.message ?? String(e);
  const dup = /MONTAJE_DUPLICADO:(\w+)/.exec(msg);
  if (dup) return `${montajeLabel(dup[1]!)} ya fue cargado para ese día (desde otro dispositivo o en otra carga). Elegí otro montaje u otra fecha, o editá el existente.`;
  if (msg.includes("MISMA_FECHA")) return "Elegí una fecha distinta a la actual.";
  if (msg.includes("FECHA_FUTURA")) return "No se pueden cargar reportes de días futuros.";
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
export type SaveResult = {
  dayId: string;
  reportNumber: string;
  partId: string;
  moved: boolean;
  oldDayId: string | null;
  oldReportNumber: string | null;
  oldDate: string | null;
  oldDayVoided: boolean;
};

export async function savePart(opts: {
  project: Project;
  date: string;
  existing?: ReportPart | null;
  /** Montajes de la carga tal como estaban antes de editar (para borrar fotos quitadas). */
  existingSections?: ReportSection[];
  sections: SectionDraft[];
  closure: Closure;
  fields: FormField[];
  userName: string;
  onProgress?: (p: SaveProgress) => void;
}): Promise<SaveResult> {
  const { project, date, existing, closure, fields, onProgress } = opts;
  const partId = existing?.id ?? crypto.randomUUID();
  const folder = partFolder(project.id, partId);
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
  // Al editar: borrar solo las fotos que ESTA carga tenía y ya no tiene. (No se borra por
  // carpeta: un montaje movido a otra fecha puede seguir usando fotos guardadas acá.)
  if (existing && opts.existingSections) {
    const stale = [...photoPaths(opts.existingSections, imgs)].filter((p) => !photoPaths(sections, imgs).has(p));
    if (stale.length) await supabase.storage.from(BUCKET).remove(stale).catch(() => {});
  }
  const r = data as {
    day_id: string; report_number: string; moved: boolean;
    old_day_id: string | null; old_report_number: string | null; old_date: string | null; old_day_voided: boolean;
  };
  return {
    dayId: r.day_id, reportNumber: r.report_number, partId, moved: !!r.moved,
    oldDayId: r.old_day_id, oldReportNumber: r.old_report_number, oldDate: r.old_date, oldDayVoided: !!r.old_day_voided,
  };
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
 * el mail. `newMontajes` = lo que agregó esta acción; `note` = aviso que
 * encabeza el mail (actualización, montaje movido, carga eliminada…).
 * Si el día quedó anulado, se manda el aviso de anulación sin PDF.
 */
export async function publishDay(
  dayId: string,
  newMontajes: Montaje[],
  onProgress?: (p: SaveProgress) => void,
  note?: string,
): Promise<{ ok: boolean; error?: string; ccDropped?: string[] }> {
  try {
    const bundle = await loadDayBundle(dayId);
    let pdfUrl: string | null = null;
    if (bundle.day.status !== "anulado") {
      onProgress?.({ label: `Generando PDF de ${bundle.day.report_number}` });
      const blob = await buildDayPdf(bundle);
      const url = await uploadBlob(pdfPath(bundle.project.id, bundle.day.report_number), blob, "application/pdf");
      pdfUrl = `${url}?v=${Date.now()}`;
      await supabase.from("daily_reports").update({ pdf_url: pdfUrl }).eq("id", dayId);
    }

    onProgress?.({ label: `Enviando mail de ${bundle.day.report_number}` });
    const { data, error } = await supabase.functions.invoke("send-rdm-email", {
      body: { dayId, pdfUrl, newMontajes, note: note ?? null, appUrl: window.location.origin },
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
    const extraFailed: { email: string; error: string }[] = Array.isArray(data.extraFailed) ? data.extraFailed : [];
    const notes = [
      dropped.length ? `Enviado sin copia: ${dropped.join(", ")}` : "",
      extraFailed.length ? `Enviado, pero no a: ${extraFailed.map((x) => `${x.email} (${x.error})`).join("; ")}` : "",
    ].filter(Boolean);
    await supabase
      .from("daily_reports")
      .update({
        email_status: "enviado",
        email_sent_at: new Date().toISOString(),
        email_error: notes.length ? notes.join(" · ") : null,
      })
      .eq("id", dayId);
    return { ok: true, ccDropped: [...dropped, ...extraFailed.map((x) => x.email)] };
  } catch (e) {
    const msg = (e as Error)?.message || "Error desconocido";
    console.error("[publishDay]", e);
    await supabase.from("daily_reports").update({ email_status: "error", email_error: msg }).eq("id", dayId);
    return { ok: false, error: msg };
  }
}

const fmt = (d: string | null) => (d ? d.split("-").reverse().join("/") : "");

/** Mails después de guardar una carga: el día actual y, si se movió, también el día viejo. */
export async function publishAfterSave(
  r: SaveResult,
  montajes: Montaje[],
  wasEdit: boolean,
  date: string,
  onProgress?: (p: SaveProgress) => void,
) {
  const labels = montajes.map(montajeLabel).join(" y ");
  const noteNew = r.moved
    ? `Se sumó ${labels}, movido desde ${r.oldReportNumber} (${fmt(r.oldDate)}).`
    : wasEdit
      ? `Se actualizó la carga de ${labels}.`
      : undefined;
  const main = await publishDay(r.dayId, wasEdit && !r.moved ? [] : montajes, onProgress, noteNew);
  let old: Awaited<ReturnType<typeof publishDay>> | null = null;
  if (r.moved && r.oldDayId) {
    const noteOld = r.oldDayVoided
      ? `${r.oldReportNumber} quedó sin montajes y se anuló: su contenido se movió a ${r.reportNumber} (${fmt(date)}).`
      : `Se quitó ${labels}: se movió a ${r.reportNumber} (${fmt(date)}).`;
    old = await publishDay(r.oldDayId, [], onProgress, noteOld);
  }
  return { main, old };
}

/** Mueve UN montaje a otra fecha (si era el único de su carga, se mueve la carga entera). */
export async function moveSection(section: ReportSection, date: string, userName: string, onProgress?: (p: SaveProgress) => void) {
  const { data, error } = await supabase.rpc("rdm_move_section", { p_section_id: section.id, p_date: date, p_user: userName });
  if (error) throw new Error(friendlyError(error));
  const r = data as { day_id: string; report_number: string; old_day_id: string; old_report_number: string; old_date: string; old_day_voided: boolean };
  const label = montajeLabel(section.montaje);
  const main = await publishDay(r.day_id, [section.montaje], onProgress, `Se sumó ${label}, movido desde ${r.old_report_number} (${fmt(r.old_date)}).`);
  const old = await publishDay(
    r.old_day_id,
    [],
    onProgress,
    r.old_day_voided
      ? `${r.old_report_number} quedó sin montajes y se anuló: su contenido se movió a ${r.report_number} (${fmt(date)}).`
      : `Se quitó ${label}: se movió a ${r.report_number} (${fmt(date)}).`,
  );
  return { dayId: r.day_id, reportNumber: r.report_number, mailsOk: main.ok && old.ok };
}

/**
 * Borra una carga: sus fotos y firmas, y la carga. Si el día queda vacío se
 * anula; si no, se regenera el PDF. En ambos casos se avisa por mail.
 */
/** Borra una carga (fotos, firmas y registro) sin mandar mail. */
async function deletePartRaw(part: ReportPart, partSections: ReportSection[], fields: FormField[]) {
  const files = [...photoPaths(partSections, imageFields(fields))];
  for (const u of [part.client_signature_url, part.edelflex_signature_url]) {
    const p = pathFromUrl(u);
    if (p) files.push(p);
  }
  const { data, error } = await supabase.rpc("rdm_delete_part", { p_part_id: part.id });
  if (error) throw error;
  if (files.length) await supabase.storage.from(BUCKET).remove(files).catch(() => {});
  return data as { day_id: string; day_voided: boolean };
}

export async function deletePart(
  part: ReportPart,
  partSections: ReportSection[],
  fields: FormField[],
  onProgress?: (p: SaveProgress) => void,
): Promise<{ dayVoided: boolean; mailOk: boolean }> {
  const r = await deletePartRaw(part, partSections, fields);
  const labels = partSections.map((s) => montajeLabel(s.montaje)).join(" y ");
  const { data: day } = await supabase.from("daily_reports").select("report_number").eq("id", r.day_id).single();
  const res = await publishDay(
    r.day_id,
    [],
    onProgress,
    r.day_voided ? `${day?.report_number ?? "El reporte"} quedó sin montajes y se anuló (se eliminó ${labels}).` : `Se eliminó ${labels}.`,
  );
  return { dayVoided: r.day_voided, mailOk: res.ok };
}

/** Un montaje en la edición del reporte del día. */
export type EditSection = {
  id: string;
  partId: string;
  montaje: Montaje;
  answers: Answers;
  /** Fecha elegida para este montaje (si cambia, se mueve a ese día). */
  date: string;
  removed: boolean;
};

/**
 * Guarda la edición completa de un reporte del día: contenido, firmas,
 * montajes quitados y montajes que cambian de fecha. Manda UN mail por cada
 * reporte afectado con el resumen de cambios.
 */
export async function saveDayEdit(opts: {
  bundle: DayBundle;
  sections: EditSection[];
  closures: Record<string, Closure>;
  editablePartIds: string[];
  fields: FormField[];
  userName: string;
  onProgress?: (p: SaveProgress) => void;
}): Promise<{ goToDayId: string; mailsOk: boolean; changed: boolean }> {
  const { bundle, fields, onProgress } = opts;
  const { day, project } = bundle;
  const notes = new Map<string, string[]>();
  const added = new Map<string, Montaje[]>();
  const note = (dayId: string, t: string) => notes.set(dayId, [...(notes.get(dayId) ?? []), t]);
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  let firstTarget: string | null = null;

  for (const partId of opts.editablePartIds) {
    const part = bundle.parts.find((p) => p.id === partId);
    if (!part) continue;
    const before = bundle.sections.filter((s) => s.part_id === partId);
    const mine = opts.sections.filter((s) => s.partId === partId);
    const keep = mine.filter((s) => !s.removed);
    const removed = mine.filter((s) => s.removed);
    const c = opts.closures[partId]!;
    const closureBefore = {
      conformity: part.conformity, client_comment: part.client_comment ?? "", client_signature: part.client_signature_url,
      client_signature_name: part.client_signature_name ?? "", edelflex_signature: part.edelflex_signature_url,
      edelflex_signature_name: part.edelflex_signature_name ?? "",
    };
    const contentChanged =
      removed.length > 0 ||
      !same(closureBefore, c) ||
      keep.some((s) => {
        const b = before.find((x) => x.id === s.id);
        return !b || b.montaje !== s.montaje || !same(b.data, s.answers);
      });

    if (!keep.length) {
      onProgress?.({ label: "Quitando montajes" });
      await deletePartRaw(part, before, fields);
      note(day.id, `Se quitó ${removed.map((s) => montajeLabel(s.montaje)).join(" y ")}.`);
      continue;
    }
    if (contentChanged) {
      await savePart({
        project, date: day.report_date, existing: part, existingSections: before,
        sections: keep.map((s) => ({ key: s.id, montaje: s.montaje, answers: s.answers })),
        closure: c, fields, userName: opts.userName, onProgress,
      });
      const upd = keep.filter((s) => s.date === day.report_date).map((s) => montajeLabel(s.montaje));
      if (upd.length) note(day.id, `Se actualizó ${upd.join(" y ")}.`);
      if (removed.length) note(day.id, `Se quitó ${removed.map((s) => montajeLabel(s.montaje)).join(" y ")}.`);
    }
    // Cambios de fecha: cada montaje se mueve al reporte de su nueva fecha.
    for (const s of keep.filter((x) => x.date !== day.report_date)) {
      onProgress?.({ label: `Moviendo ${montajeLabel(s.montaje)}` });
      const { data: cur } = await supabase.from("report_sections").select("id").eq("part_id", partId).eq("montaje", s.montaje).maybeSingle();
      let secId = cur?.id as string | undefined;
      if (!secId) {
        // Si en el paso anterior la carga entera ya se movió con otro montaje, buscarlo por carga.
        const { data: alt } = await supabase.from("report_sections").select("id").eq("montaje", s.montaje).eq("day_id", day.id).maybeSingle();
        secId = alt?.id as string | undefined;
      }
      if (!secId) throw new Error(`No se encontró ${montajeLabel(s.montaje)} para moverlo`);
      const { data, error } = await supabase.rpc("rdm_move_section", { p_section_id: secId, p_date: s.date, p_user: opts.userName });
      if (error) throw new Error(friendlyError(error));
      const r = data as { day_id: string; report_number: string };
      note(r.day_id, `Se sumó ${montajeLabel(s.montaje)}, movido desde ${day.report_number} (${fmt(day.report_date)}).`);
      added.set(r.day_id, [...(added.get(r.day_id) ?? []), s.montaje]);
      note(day.id, `Se movió ${montajeLabel(s.montaje)} a ${r.report_number} (${fmt(s.date)}).`);
      firstTarget ??= r.day_id;
    }
  }

  if (!notes.size) return { goToDayId: day.id, mailsOk: true, changed: false };
  let mailsOk = true;
  for (const [dayId, list] of notes) {
    const res = await publishDay(dayId, added.get(dayId) ?? [], onProgress, list.join(" "));
    mailsOk &&= res.ok;
  }
  const { data: after } = await supabase.from("daily_reports").select("status").eq("id", day.id).single();
  return { goToDayId: after?.status === "anulado" && firstTarget ? firstTarget : day.id, mailsOk, changed: true };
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
