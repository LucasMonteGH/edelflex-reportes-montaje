// Dictado por voz (beta): grabación, envío asíncrono y aplicación segura del
// resultado. La app solo conoce el contrato de la función rdm-voice; no habla
// con la IA ni tiene su clave. Ver docs/DICTADO_POR_VOZ.md.
import { supabase } from "./supabase";
import type { Answers, FormField, Montaje } from "./types";

export const MAX_SECONDS = 120;

export type VoiceField = {
  key: string; // field_key o "_montaje"
  status: "completado" | "no_mencionado" | "revisar";
  kind: "nuevo" | "correccion";
  value: unknown;
  note?: string;
};
export type VoiceResult = {
  transcript: string;
  fields: VoiceField[];
  missing: { key: string; label: string; question: string }[];
  spoken_reply: string;
};
export type VoiceStatus = "pendiente" | "transcribiendo" | "interpretando" | "respondiendo" | "listo" | "error";
export type Turn = { transcript: string; reply: string };

/** Formato de grabación que soporta el navegador (Android: webm; iPhone: mp4). */
export function pickMime(): { mime: string; ext: string } {
  const opts: [string, string][] = [
    ["audio/webm;codecs=opus", "webm"],
    ["audio/webm", "webm"],
    ["audio/mp4", "mp4"],
    ["audio/aac", "aac"],
  ];
  if (typeof MediaRecorder !== "undefined")
    for (const [m, e] of opts) if (MediaRecorder.isTypeSupported(m)) return { mime: m, ext: e };
  return { mime: "", ext: "webm" };
}

export function voiceSupported(): boolean {
  return typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("rdm-voice", { body });
  if (error) {
    let msg = error.message || "Error del servidor";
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
  if (!data?.ok) throw new Error(data?.error || "Respuesta inválida del servidor");
  return data as T;
}

export type VoiceContext = {
  projectLabel: string;
  montaje: Montaje | "";
  montajesDisponibles: Montaje[];
  fields: FormField[];
  values: Answers;
  staff: string[];
  history: Turn[];
};

/** Sube el audio y crea el trabajo. Devuelve el id del trabajo. */
export async function startVoiceJob(opts: {
  userId: string;
  blob: Blob;
  ext: string;
  durationSec: number;
  context: VoiceContext;
}): Promise<string> {
  const t = Date.now();
  const path = `audio/${opts.userId}/${crypto.randomUUID()}.${opts.ext}`;
  const type = (opts.blob.type || "audio/webm").split(";")[0]!;
  const { error } = await supabase.storage.from("rdm-voice").upload(path, opts.blob, { contentType: type });
  if (error) throw new Error(`No se pudo subir el audio: ${error.message}`);
  const c = opts.context;
  const r = await call<{ jobId: string }>({
    action: "create",
    userId: opts.userId,
    audioPath: path,
    mime: type,
    durationSec: Math.round(opts.durationSec),
    uploadMs: Date.now() - t,
    context: {
      projectLabel: c.projectLabel,
      montaje: c.montaje,
      montajesDisponibles: c.montajesDisponibles,
      // Solo lo necesario: sin fotos ni datos de otros montajes.
      fields: c.fields
        .filter((f) => f.input_type !== "images")
        .map((f) => ({ key: f.field_key, label: f.label, type: f.input_type, required: f.required, options: f.options ?? undefined })),
      values: Object.fromEntries(
        c.fields.filter((f) => f.input_type !== "images").map((f) => [f.field_key, c.values[f.field_key] ?? null]),
      ),
      staff: c.staff,
      history: c.history.slice(-4),
    },
  });
  return r.jobId;
}

export async function voiceJobStatus(userId: string, jobId: string) {
  return call<{ status: VoiceStatus; transcript: string | null; result: VoiceResult | null; ttsUrl: string | null; error: string | null }>({
    action: "status",
    userId,
    jobId,
  });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export type ApplyOutcome = {
  patch: Answers; // valores a aplicar en el formulario
  montaje?: Montaje; // tipo de montaje a aplicar
  applied: { key: string; label: string }[];
  review: { key: string; label: string; value: unknown; note?: string; reason: "revisar" | "correccion" | "editado" }[];
};

/**
 * Decide qué se aplica solo y qué queda para revisar.
 * - Se aplican los "completado" nuevos.
 * - Correcciones y dudosos quedan para que el técnico los acepte.
 * - Si el técnico cambió ese campo mientras la IA procesaba, NO se pisa.
 */
export function planApply(
  result: VoiceResult,
  fields: FormField[],
  snapshot: { values: Answers; montaje: Montaje | "" },
  current: { values: Answers; montaje: Montaje | "" },
  allowedMontajes: Montaje[],
): ApplyOutcome {
  const label = (k: string) => (k === "_montaje" ? "Tipo de montaje" : fields.find((f) => f.field_key === k)?.label ?? k);
  const out: ApplyOutcome = { patch: {}, applied: [], review: [] };
  for (const f of result.fields) {
    if (f.status === "no_mencionado" || f.value === null || f.value === undefined) continue;
    const isMontaje = f.key === "_montaje";
    if (isMontaje && !allowedMontajes.includes(f.value as Montaje)) continue;
    const before = isMontaje ? snapshot.montaje : snapshot.values[f.key];
    const now = isMontaje ? current.montaje : current.values[f.key];
    if (same(f.value, now)) continue; // ya está así
    if (!same(before, now)) {
      out.review.push({ key: f.key, label: label(f.key), value: f.value, note: "Lo editaste mientras se procesaba el audio.", reason: "editado" });
      continue;
    }
    if (f.status === "revisar" || f.kind === "correccion") {
      out.review.push({ key: f.key, label: label(f.key), value: f.value, note: f.note, reason: f.status === "revisar" ? "revisar" : "correccion" });
      continue;
    }
    if (isMontaje) out.montaje = f.value as Montaje;
    else out.patch[f.key] = f.value;
    out.applied.push({ key: f.key, label: label(f.key) });
  }
  return out;
}

export function formatValue(v: unknown): string {
  if (Array.isArray(v)) return v.join(", ");
  if (v === true) return "Sí";
  if (v === false) return "No";
  return String(v ?? "");
}
