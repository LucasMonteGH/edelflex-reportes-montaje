import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Check, ChevronDown, Loader2, Mic, Square, Volume2, X } from "lucide-react";
import { loadStaff } from "@/lib/config";
import {
  MAX_SECONDS,
  formatValue,
  pickMime,
  planApply,
  startVoiceJob,
  voiceJobStatus,
  voiceSupported,
  type ApplyOutcome,
  type Turn,
  type VoiceResult,
  type VoiceStatus,
} from "@/lib/voice";
import { montajeLabel, type Answers, type FormField, type Montaje } from "@/lib/types";
import { Button } from "./ui";

type Phase = "idle" | "recording" | "sending" | "processing" | "result" | "error";
const STAGE: Record<VoiceStatus, string> = {
  pendiente: "En cola…",
  transcribiendo: "Pasando el audio a texto…",
  interpretando: "Ordenando el reporte…",
  respondiendo: "Preparando la respuesta…",
  listo: "Listo",
  error: "Error",
};

/**
 * Botón "Dictar" de un montaje. Graba, envía, espera el resultado y lo aplica
 * sin pisar lo que el técnico editó mientras tanto. Siempre se puede seguir
 * editando a mano: el dictado nunca bloquea el formulario ni guarda solo.
 */
export function VoiceAssistant(props: {
  userId: string;
  projectLabel: string;
  fields: FormField[];
  allowedMontajes: Montaje[];
  getState: () => { values: Answers; montaje: Montaje | "" };
  onApply: (patch: Answers, montaje?: Montaje) => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [stage, setStage] = useState<VoiceStatus>("pendiente");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VoiceResult | null>(null);
  const [outcome, setOutcome] = useState<ApplyOutcome | null>(null);
  const [ttsUrl, setTtsUrl] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);
  const [history, setHistory] = useState<Turn[]>([]);
  const staff = useRef<string[]>([]);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const started = useRef(0);
  const timer = useRef<number | null>(null);
  const cancelled = useRef(false);
  const audioEl = useRef<HTMLAudioElement | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    loadStaff()
      .then((s) => (staff.current = s.filter((x) => x.active).map((x) => x.name)))
      .catch(() => {});
    return () => {
      mounted.current = false;
      stopTracks();
      if (timer.current) window.clearInterval(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopTracks = () => rec.current?.stream.getTracks().forEach((t) => t.stop());

  const start = async () => {
    if (!voiceSupported()) return toast.error("Este navegador no permite grabar audio.");
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const { mime, ext } = pickMime();
      const r = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
      chunks.current = [];
      cancelled.current = false;
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        stopTracks();
        if (timer.current) window.clearInterval(timer.current);
        if (cancelled.current) return setPhase(result ? "result" : "idle");
        const blob = new Blob(chunks.current, { type: r.mimeType || mime || "audio/webm" });
        void send(blob, ext, (Date.now() - started.current) / 1000);
      };
      rec.current = r;
      started.current = Date.now();
      setSeconds(0);
      r.start(1000);
      setPhase("recording");
      timer.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - started.current) / 1000);
        setSeconds(s);
        if (s >= MAX_SECONDS) r.state === "recording" && r.stop();
      }, 250);
    } catch (e) {
      const name = (e as DOMException)?.name;
      toast.error(name === "NotAllowedError" ? "Permití el acceso al micrófono para dictar." : "No se pudo usar el micrófono.");
    }
  };

  const stop = (cancel = false) => {
    cancelled.current = cancel;
    if (rec.current?.state === "recording") rec.current.stop();
  };

  const send = async (blob: Blob, ext: string, duration: number) => {
    if (duration < 1.5 || blob.size < 2000) {
      setPhase(result ? "result" : "idle");
      return toast.error("La grabación fue muy corta.");
    }
    const snapshot = props.getState();
    setPhase("sending");
    try {
      const jobId = await startVoiceJob({
        userId: props.userId,
        blob,
        ext,
        durationSec: duration,
        context: {
          projectLabel: props.projectLabel,
          montaje: snapshot.montaje,
          montajesDisponibles: props.allowedMontajes,
          fields: props.fields,
          values: snapshot.values,
          staff: staff.current,
          history,
        },
      });
      setPhase("processing");
      setStage("pendiente");
      const deadline = Date.now() + 150_000;
      while (mounted.current && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1500));
        const st = await voiceJobStatus(props.userId, jobId);
        setStage(st.status);
        if (st.status === "error") throw new Error(st.error || "No se pudo procesar el audio");
        if (st.status === "listo" && st.result) {
          if (!mounted.current) return;
          const plan = planApply(st.result, props.fields, snapshot, props.getState(), props.allowedMontajes);
          if (Object.keys(plan.patch).length || plan.montaje) props.onApply(plan.patch, plan.montaje);
          setResult(st.result);
          setOutcome(plan);
          setTtsUrl(st.ttsUrl);
          setHistory((h) => [...h, { transcript: st.result!.transcript, reply: st.result!.spoken_reply }].slice(-4));
          setPhase("result");
          setTimeout(() => audioEl.current?.play().catch(() => {}), 50);
          return;
        }
      }
      throw new Error("Tardó demasiado. Probá de nuevo o completalo a mano.");
    } catch (e) {
      if (!mounted.current) return;
      setError((e as Error).message);
      setPhase("error");
    }
  };

  const acceptReview = (key: string, value: unknown) => {
    if (key === "_montaje") props.onApply({}, value as Montaje);
    else props.onApply({ [key]: value });
    setOutcome((o) => (o ? { ...o, review: o.review.filter((r) => r.key !== key), applied: [...o.applied, { key, label: o.review.find((r) => r.key === key)?.label ?? key }] } : o));
  };

  const close = () => {
    audioEl.current?.pause();
    setPhase("idle");
    setResult(null);
    setOutcome(null);
    setHistory([]);
    setError(null);
  };

  // ------------------------------------------------------------------ UI
  if (phase === "idle")
    return (
      <Button variant="outline" className="h-11 w-full border-primary/40 text-primary" onClick={start}>
        <Mic className="h-5 w-5" /> Dictar por voz
      </Button>
    );

  return (
    <div className="space-y-3 rounded-lg border-2 border-primary/25 bg-secondary/50 p-3">
      {phase === "recording" && (
        <div className="space-y-3 text-center">
          <div className="flex items-center justify-center gap-2 font-semibold text-destructive">
            <span className="h-3 w-3 animate-pulse rounded-full bg-destructive" /> Grabando · {seconds}s / {MAX_SECONDS}s
          </div>
          <p className="text-xs text-muted-foreground">Contá qué hicieron, quiénes, si hubo problemas y qué queda para mañana.</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => stop(true)}>
              <X className="h-4 w-4" /> Cancelar
            </Button>
            <Button onClick={() => stop(false)}>
              <Square className="h-4 w-4" /> Listo, enviar
            </Button>
          </div>
        </div>
      )}

      {(phase === "sending" || phase === "processing") && (
        <div className="flex items-center gap-2 text-sm font-medium text-primary">
          <Loader2 className="h-4 w-4 animate-spin" />
          {phase === "sending" ? "Enviando audio…" : STAGE[stage]}
          <span className="ml-auto text-xs font-normal text-muted-foreground">Podés seguir editando</span>
        </div>
      )}

      {phase === "error" && (
        <div className="space-y-2">
          <div className="flex gap-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={close}>
              Cerrar
            </Button>
            <Button onClick={start}>
              <Mic className="h-4 w-4" /> Volver a dictar
            </Button>
          </div>
        </div>
      )}

      {phase === "result" && result && outcome && (
        <div className="space-y-3 text-sm">
          <div className="flex items-start gap-2">
            <p className="flex-1 font-medium">{result.spoken_reply}</p>
            {ttsUrl && (
              <Button size="icon" variant="outline" aria-label="Escuchar" onClick={() => audioEl.current?.play().catch(() => {})}>
                <Volume2 className="h-4 w-4" />
              </Button>
            )}
          </div>
          {ttsUrl && <audio ref={audioEl} src={ttsUrl} preload="auto" />}

          {outcome.applied.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-bold uppercase tracking-wide text-success">Completado</div>
              <ul className="space-y-0.5">
                {outcome.applied.map((a) => (
                  <li key={a.key} className="flex items-center gap-1.5">
                    <Check className="h-4 w-4 text-success" /> {a.label}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {outcome.review.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-bold uppercase tracking-wide text-warning-foreground">Revisar</div>
              <ul className="space-y-2">
                {outcome.review.map((r) => (
                  <li key={r.key} className="rounded-md border border-warning bg-warning/10 p-2">
                    <div className="font-semibold">{r.label}</div>
                    <div className="whitespace-pre-wrap">{r.key === "_montaje" ? montajeLabel(String(r.value)) : formatValue(r.value)}</div>
                    {r.note && <div className="mt-0.5 text-xs text-muted-foreground">{r.note}</div>}
                    <div className="mt-1.5 flex gap-2">
                      <Button size="sm" onClick={() => acceptReview(r.key, r.value)}>
                        Usar esto
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setOutcome((o) => (o ? { ...o, review: o.review.filter((x) => x.key !== r.key) } : o))}>
                        Descartar
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result.missing.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-bold uppercase tracking-wide text-destructive">Falta</div>
              <ul className="list-disc space-y-0.5 pl-5">
                {result.missing.map((m) => (
                  <li key={m.key}>{m.question}</li>
                ))}
              </ul>
            </div>
          )}

          <button type="button" className="flex items-center gap-1 text-xs text-muted-foreground" onClick={() => setShowText((s) => !s)}>
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showText ? "rotate-180" : ""}`} /> Lo que entendí
          </button>
          {showText && <p className="whitespace-pre-wrap rounded bg-card p-2 text-xs text-muted-foreground">{result.transcript}</p>}

          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={close}>
              Cerrar
            </Button>
            <Button onClick={start}>
              <Mic className="h-4 w-4" /> {result.missing.length ? "Responder" : "Agregar más"}
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Revisá los campos antes de guardar. El dictado no guarda nada solo.</p>
        </div>
      )}
    </div>
  );
}
