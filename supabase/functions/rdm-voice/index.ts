// Edge function: rdm-voice — dictado por voz (beta).
//
// Contrato (ver docs/DICTADO_POR_VOZ.md):
//   POST { action: "create", userId, audioPath, mime, durationSec, uploadMs, context }
//        → { ok, jobId }                      (responde enseguida; procesa en segundo plano)
//   POST { action: "status", userId, jobId }
//        → { ok, status, transcript?, result?, ttsUrl?, error? }
//
// Proveedor: OpenAI (transcripción, interpretación y voz). Para pasarlo a otro
// backend (ej. FastAPI en TST) alcanza con portar process() y validate();
// la app solo depende del contrato de entrada/salida.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { MONTAJE_LABEL, validate, type Context, type FieldDef } from "./logic.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
const MODEL_TRANSCRIBE = Deno.env.get("OPENAI_TRANSCRIBE_MODEL") || "whisper-1";
const MODEL_TEXT = Deno.env.get("OPENAI_TEXT_MODEL") || "gpt-4o-mini";
const MODEL_TTS = Deno.env.get("OPENAI_TTS_MODEL") || "tts-1";
const TTS_VOICE = Deno.env.get("OPENAI_TTS_VOICE") || "nova";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BUCKET = "rdm-voice";
const MAX_JOBS_PER_HOUR = 40;
const MAX_JOBS_PER_DAY_TOTAL = 400;
const UUID_RE = /^[0-9a-f-]{36}$/i;

const db = createClient(SUPABASE_URL, SERVICE_KEY);
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

// ------------------------------------------------------------------ OpenAI
async function openai(path: string, init: RequestInit): Promise<Response> {
  const r = await fetch(`https://api.openai.com/v1/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, ...(init.headers ?? {}) },
  });
  if (!r.ok) {
    let msg = `OpenAI ${r.status}`;
    try {
      msg = (await r.json())?.error?.message || msg;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return r;
}

async function transcribe(audio: Blob, filename: string, ctx: Context): Promise<string> {
  const vocab = [
    "Edelflex", "DN50", "DN80", "brida", "skid", "colector", "estanqueidad", "tablero", "bandeja portacables",
    "PEM", "puesta en marcha", "válvula", "soporte", ...ctx.staff,
  ].join(", ");
  const form = new FormData();
  form.append("file", new File([audio], filename));
  form.append("model", MODEL_TRANSCRIBE);
  form.append("language", "es");
  form.append("prompt", `Reporte de montaje industrial. Vocabulario: ${vocab}.`.slice(0, 900));
  const r = await openai("audio/transcriptions", { method: "POST", body: form });
  const j = await r.json();
  return String(j.text ?? "").trim();
}

const SYSTEM_PROMPT = `Sos el asistente de carga de reportes diarios de montaje de Edelflex (equipos e instalaciones industriales para la industria alimenticia).
Recibís lo que dictó un técnico (transcripción automática, puede venir desordenada o con errores) y el estado actual de UN montaje del reporte. Tu tarea es proponer el valor de cada campo.

Reglas:
- Solo usá información dicha por el técnico. NO inventes ni supongas. Si un campo no se mencionó, status "no_mencionado" y value null. "No mencionado" NO significa "no".
- Si el campo ya tiene valor y el dictado AGREGA información, devolvé el valor completo combinado (lo existente + lo nuevo), kind "nuevo".
- Si el dictado CORRIGE un valor existente ("no, eran tres", "me equivoqué…"), devolvé el valor corregido completo, kind "correccion" y explicá el cambio en note.
- Si algo es ambiguo, no se entiende o puede ser un error de transcripción (sobre todo números, medidas, series y nombres), status "revisar" con tu mejor propuesta y una note breve.
- Respetá cantidades y unidades tal como se dijeron. Corregí términos técnicos mal transcriptos solo si es evidente (ej. "de ene cincuenta" → "DN50").
- Textos: español profesional, tercera persona impersonal ("Se montaron…"), frases cortas; si hay varias tareas, una por renglón empezando con "- ". Apto para que lo lea el cliente.
- Personas (tipo people): devolvé los nombres tal como figuran en la lista de personal cuando se pueda identificar a quién se refiere; si no está en la lista, devolvé el nombre dicho y status "revisar".
- Opciones (select/multiselect): solo valores de la lista de opciones.
- Tipo de montaje (campo _montaje): solo si el técnico lo dice; valores posibles: los de la lista de montajes disponibles.
- missing: para cada campo OBLIGATORIO que siga vacío después de tu propuesta, una pregunta corta y concreta para el técnico.
- spoken_reply: mensaje breve (máx. 2 o 3 oraciones) para leerle en voz alta al técnico: qué se completó en general y qué falta (preguntas). Sin saludos largos. Si no falta nada, pedile que revise y guarde.
- Si el dictado responde preguntas anteriores (historial), usalo para completar esos campos.`;

const RESULT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["fields", "missing", "spoken_reply"],
  properties: {
    fields: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "status", "kind", "value_text", "value_list", "value_bool", "value_number", "note"],
        properties: {
          key: { type: "string" },
          status: { type: "string", enum: ["completado", "no_mencionado", "revisar"] },
          kind: { type: "string", enum: ["nuevo", "correccion"] },
          value_text: { type: ["string", "null"] },
          value_list: { type: ["array", "null"], items: { type: "string" } },
          value_bool: { type: ["boolean", "null"] },
          value_number: { type: ["number", "null"] },
          note: { type: ["string", "null"] },
        },
      },
    },
    missing: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "question"],
        properties: { key: { type: "string" }, question: { type: "string" } },
      },
    },
    spoken_reply: { type: "string" },
  },
};

async function interpret(transcript: string, ctx: Context) {
  const fieldsDesc = [
    { key: "_montaje", label: "Tipo de montaje", type: "select", required: true, options: ctx.montajesDisponibles ?? [] },
    ...ctx.fields,
  ];
  const user = {
    proyecto: ctx.projectLabel ?? "",
    montaje_actual: ctx.montaje ? MONTAJE_LABEL[ctx.montaje] ?? ctx.montaje : "(sin elegir)",
    campos: fieldsDesc.map((f) => ({ key: f.key, etiqueta: f.label, tipo: f.type, obligatorio: f.required, opciones: f.options ?? null })),
    valores_actuales: { _montaje: ctx.montaje || null, ...ctx.values },
    lista_de_personal: ctx.staff,
    historial: (ctx.history ?? []).slice(-4),
    dictado: transcript,
  };
  const r = await openai("chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL_TEXT,
      temperature: 0.1,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify(user) },
      ],
      response_format: { type: "json_schema", json_schema: { name: "reporte_montaje", strict: true, schema: RESULT_SCHEMA } },
    }),
  });
  const j = await r.json();
  const content = j.choices?.[0]?.message?.content;
  if (!content) throw new Error("La IA no devolvió respuesta");
  return { raw: JSON.parse(content), usage: j.usage ?? null };
}

async function speak(text: string): Promise<Uint8Array> {
  const r = await openai("audio/speech", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL_TTS, voice: TTS_VOICE, input: text.slice(0, 600), response_format: "mp3" }),
  });
  return new Uint8Array(await r.arrayBuffer());
}

// ------------------------------------------------------------------ proceso
async function process(jobId: string) {
  const t0 = Date.now();
  const metrics: Record<string, unknown> = { models: { transcribe: MODEL_TRANSCRIBE, text: MODEL_TEXT, tts: MODEL_TTS } };
  const { data: job } = await db.from("voice_jobs").select("*").eq("id", jobId).single();
  if (!job) return;
  const ctx = job.input as Context;
  try {
    await db.from("voice_jobs").update({ status: "transcribiendo" }).eq("id", jobId);
    const { data: audio, error: dErr } = await db.storage.from(BUCKET).download(job.audio_path);
    if (dErr || !audio) throw new Error("No se pudo leer el audio");
    const ext = String(job.audio_path).split(".").pop() || "webm";
    let t = Date.now();
    const transcript = await transcribe(audio, `dictado.${ext}`, ctx);
    metrics.transcribe_ms = Date.now() - t;
    if (!transcript) throw new Error("No se entendió el audio. Probá de nuevo en un lugar con menos ruido.");
    await db.from("voice_jobs").update({ status: "interpretando", transcript }).eq("id", jobId);

    t = Date.now();
    const { raw, usage } = await interpret(transcript, ctx);
    metrics.interpret_ms = Date.now() - t;
    metrics.usage = usage;
    const result = validate(raw, ctx, transcript);
    await db.from("voice_jobs").update({ status: "respondiendo", result }).eq("id", jobId);

    // La respuesta hablada es opcional: si falla, el resultado sigue sirviendo.
    let ttsPath: string | null = null;
    try {
      t = Date.now();
      const mp3 = await speak(result.spoken_reply);
      ttsPath = `tts/${jobId}.mp3`;
      await db.storage.from(BUCKET).upload(ttsPath, mp3, { contentType: "audio/mpeg", upsert: true });
      metrics.tts_ms = Date.now() - t;
    } catch (e) {
      metrics.tts_error = (e as Error).message;
      ttsPath = null;
    }
    metrics.total_ms = Date.now() - t0;
    await db.from("voice_jobs").update({ status: "listo", tts_path: ttsPath, metrics: { ...job.metrics, ...metrics } }).eq("id", jobId);
  } catch (e) {
    metrics.total_ms = Date.now() - t0;
    await db
      .from("voice_jobs")
      .update({ status: "error", error: (e as Error).message || "Error desconocido", metrics: { ...job.metrics, ...metrics } })
      .eq("id", jobId);
  } finally {
    // El audio no se conserva.
    await db.storage.from(BUCKET).remove([job.audio_path]).catch(() => {});
    await db.from("voice_jobs").update({ audio_path: null }).eq("id", jobId);
  }
}

/**
 * Limpieza: trabajos y respuestas habladas de más de 7 días, y audios
 * huérfanos (subidos pero sin trabajo, ej. si falló el envío) de más de 1 hora.
 */
async function cleanup() {
  const limit = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { data: old } = await db.from("voice_jobs").select("id, tts_path, audio_path").lt("created_at", limit).limit(200);
  if (old?.length) {
    const files = old.flatMap((j: any) => [j.tts_path, j.audio_path]).filter(Boolean);
    if (files.length) await db.storage.from(BUCKET).remove(files).catch(() => {});
    await db.from("voice_jobs").delete().in("id", old.map((j: any) => j.id));
  }
  const hourAgo = Date.now() - 3600_000;
  const { data: users } = await db.storage.from(BUCKET).list("audio", { limit: 1000 });
  for (const u of users ?? []) {
    const { data: files } = await db.storage.from(BUCKET).list(`audio/${u.name}`, { limit: 1000 });
    const stale = (files ?? []).filter((f: any) => f.id && Date.parse(f.created_at) < hourAgo).map((f: any) => `audio/${u.name}/${f.name}`);
    if (!stale.length) continue;
    const { data: used } = await db.from("voice_jobs").select("audio_path").in("audio_path", stale);
    const keep = new Set((used ?? []).map((j: any) => j.audio_path));
    const rm = stale.filter((x: string) => !keep.has(x));
    if (rm.length) await db.storage.from(BUCKET).remove(rm).catch(() => {});
  }
}

// ------------------------------------------------------------------ HTTP
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const body = await req.json();
    const userId = String(body.userId ?? "");
    if (!UUID_RE.test(userId)) return json({ ok: false, error: "Sesión inválida" }, 401);
    const { data: user } = await db.from("app_users").select("id, enabled, role").eq("id", userId).maybeSingle();
    if (!user?.enabled) return json({ ok: false, error: "Usuario deshabilitado o inexistente" }, 401);

    if (body.action === "check") {
      if (user.role !== "admin") return json({ ok: false, error: "Solo administradores" }, 403);
      let keyOk = false;
      let keyError: string | null = null;
      if (OPENAI_API_KEY) {
        try {
          await openai("models", { method: "GET" });
          keyOk = true;
        } catch (e) {
          keyError = (e as Error).message;
        }
      }
      return json({ ok: true, keyLoaded: !!OPENAI_API_KEY, keyOk, keyError, models: { transcribe: MODEL_TRANSCRIBE, text: MODEL_TEXT, tts: MODEL_TTS } });
    }

    if (body.action === "status") {
      const jobId = String(body.jobId ?? "");
      if (!UUID_RE.test(jobId)) return json({ ok: false, error: "Trabajo inválido" }, 400);
      const { data: job } = await db
        .from("voice_jobs")
        .select("id, status, transcript, result, tts_path, error, created_by")
        .eq("id", jobId)
        .maybeSingle();
      if (!job || job.created_by !== userId) return json({ ok: false, error: "Trabajo no encontrado" }, 404);
      let ttsUrl: string | null = null;
      if (job.status === "listo" && job.tts_path) {
        const { data } = await db.storage.from(BUCKET).createSignedUrl(job.tts_path, 600);
        ttsUrl = data?.signedUrl ?? null;
      }
      return json({ ok: true, status: job.status, transcript: job.transcript, result: job.status === "listo" ? job.result : null, ttsUrl, error: job.error });
    }

    if (body.action === "create") {
      const { data: setting } = await db.from("app_settings").select("value").eq("key", "voice_enabled").maybeSingle();
      if (setting?.value !== "true") return json({ ok: false, error: "El dictado por voz está desactivado" }, 403);
      if (!OPENAI_API_KEY) return json({ ok: false, error: "Falta configurar OPENAI_API_KEY en Supabase" }, 500);
      const audioPath = String(body.audioPath ?? "");
      if (!/^audio\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(webm|mp4|m4a|aac|ogg|wav|mp3)$/i.test(audioPath) || !audioPath.includes(userId))
        return json({ ok: false, error: "Audio inválido" }, 400);
      const ctx = body.context as Context;
      if (!ctx || !Array.isArray(ctx.fields) || typeof ctx.values !== "object") return json({ ok: false, error: "Contexto inválido" }, 400);

      // Límites de uso (además del tope de gasto en OpenAI).
      const hourAgo = new Date(Date.now() - 3600_000).toISOString();
      const dayAgo = new Date(Date.now() - 86400_000).toISOString();
      const [{ count: perUser }, { count: total }] = await Promise.all([
        db.from("voice_jobs").select("id", { count: "exact", head: true }).eq("created_by", userId).gte("created_at", hourAgo),
        db.from("voice_jobs").select("id", { count: "exact", head: true }).gte("created_at", dayAgo),
      ]);
      if ((perUser ?? 0) >= MAX_JOBS_PER_HOUR) return json({ ok: false, error: "Llegaste al límite de dictados por hora" }, 429);
      if ((total ?? 0) >= MAX_JOBS_PER_DAY_TOTAL) return json({ ok: false, error: "Se alcanzó el límite diario de dictados" }, 429);

      const { data: job, error } = await db
        .from("voice_jobs")
        .insert({
          created_by: userId,
          audio_path: audioPath,
          input: ctx,
          metrics: { audio_seconds: Number(body.durationSec) || null, upload_ms: Number(body.uploadMs) || null, mime: String(body.mime ?? "") },
        })
        .select("id")
        .single();
      if (error) throw error;
      const work = Promise.all([process(job.id), cleanup().catch(() => {})]);
      if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(work);
      else await work;
      return json({ ok: true, jobId: job.id });
    }
    return json({ ok: false, error: "Acción desconocida" }, 400);
  } catch (e) {
    console.error("[rdm-voice]", e);
    return json({ ok: false, error: (e as Error).message || "Error desconocido" }, 500);
  }
});
