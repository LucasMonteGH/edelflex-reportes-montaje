import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, ChevronDown, Info, PenLine, Save, Trash2, Undo2, Wrench } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { DynamicField } from "@/components/DynamicField";
import { Field } from "@/components/Controls";
import { ProgressOverlay } from "@/components/ProgressOverlay";
import { SignaturePad } from "@/components/SignaturePad";
import { Button, Card, Input, Spinner, Textarea } from "@/components/ui";
import { loadFields, loadSettings, validate } from "@/lib/config";
import { VoiceAssistant } from "@/components/VoiceAssistant";
import { clearDraft, loadDraft, saveDraft } from "@/lib/draft";
import { loadDayBundle, saveDayEdit, takenMontajes, type Closure, type DayBundle, type EditSection, type SaveProgress } from "@/lib/reports";
import { useAuth } from "@/lib/auth";
import { CONFORMITY_OPTIONS, MONTAJES, montajeLabel, montajeOrder, type FormField, type Montaje, type ReportPart } from "@/lib/types";
import { cn, formatDate, todayISO } from "@/lib/utils";

const closureOf = (p: ReportPart): Closure => ({
  conformity: p.conformity,
  client_comment: p.client_comment ?? "",
  client_signature: p.client_signature_url,
  client_signature_name: p.client_signature_name ?? "",
  edelflex_signature: p.edelflex_signature_url,
  edelflex_signature_name: p.edelflex_signature_name ?? "",
});
const closureHasData = (c: Closure) =>
  !!(c.conformity || c.client_comment.trim() || c.client_signature || c.client_signature_name.trim() || c.edelflex_signature || c.edelflex_signature_name.trim());

type Draft = {
  key: string;
  projectId: string;
  dayId: string;
  projectLabel: string;
  date: string;
  sections: EditSection[];
  closures: Record<string, Closure>;
  savedAt: string;
};

/** Edición del reporte del día: todos los montajes juntos, cada uno con su fecha. */
export default function DayEditPage() {
  const { rid } = useParams();
  const navigate = useNavigate();
  const { user, admin } = useAuth();
  const [b, setB] = useState<DayBundle | null>(null);
  const [fields, setFields] = useState<FormField[] | null>(null);
  const [sections, setSections] = useState<EditSection[]>([]);
  const [closures, setClosures] = useState<Record<string, Closure>>({});
  const [sigOpen, setSigOpen] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  const draftKey = `editday:${rid}`;
  const ready = useRef(false);
  const [voiceOn, setVoiceOn] = useState(false);
  const sectionsRef = useRef<EditSection[]>([]);
  sectionsRef.current = sections;
  useEffect(() => {
    loadSettings()
      .then((s) => setVoiceOn(s.voice_enabled === "true"))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [bundle, all] = await Promise.all([loadDayBundle(rid!), loadFields("reporte", false)]);
        if (cancelled) return;
        const editable = bundle.parts.filter((p) => admin || p.created_by === user?.full_name).map((p) => p.id);
        if (!editable.length) {
          toast.error("Solo un administrador o quien hizo la carga puede editar");
          navigate(`/reportes/${rid}`, { replace: true });
          return;
        }
        setB(bundle);
        setFields(all.filter((f) => f.active || bundle.sections.some((s) => s.data[f.field_key] != null)));
        let secs: EditSection[] = bundle.sections
          .filter((s) => editable.includes(s.part_id))
          .map((s) => ({ id: s.id, partId: s.part_id, montaje: s.montaje, answers: s.data, date: bundle.day.report_date, removed: false }));
        let cls: Record<string, Closure> = Object.fromEntries(bundle.parts.filter((p) => editable.includes(p.id)).map((p) => [p.id, closureOf(p)]));
        const dr = await loadDraft<Draft>(draftKey);
        if (dr && Array.isArray(dr.sections) && dr.sections.every((s) => secs.some((x) => x.id === s.id))) {
          secs = dr.sections;
          cls = { ...cls, ...dr.closures };
          toast.info("Se restauró un borrador guardado");
        }
        setSections(secs);
        setClosures(cls);
        setSigOpen(Object.fromEntries(Object.entries(cls).map(([k, c]) => [k, closureHasData(c)])));
        ready.current = true;
      } catch (e) {
        if (!cancelled) toast.error((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rid]);

  // Autoguardado del borrador en el dispositivo.
  useEffect(() => {
    if (!ready.current || progress || !b) return;
    const t = setTimeout(
      () =>
        void saveDraft<Draft>(draftKey, {
          key: draftKey,
          projectId: b.project.id,
          dayId: b.day.id,
          projectLabel: `${b.day.report_number} · ${b.project.data.proyecto ?? ""}`,
          date: b.day.report_date,
          sections,
          closures,
          savedAt: new Date().toISOString(),
        }),
      600,
    );
    return () => clearTimeout(t);
  }, [sections, closures, progress, draftKey, b]);

  if (!b || !fields)
    return (
      <>
        <AppHeader title="Editar reporte" />
        <Spinner className="mx-auto mt-10" />
      </>
    );

  const { day, project, parts } = b;
  const editableParts = parts.filter((p) => closures[p.id]);
  const othersCount = b.sections.filter((s) => !closures[s.part_id]).length;
  const clearErr = (...keys: string[]) =>
    setErrors((e) => (keys.some((k) => k in e) ? Object.fromEntries(Object.entries(e).filter(([k]) => !keys.includes(k))) : e));
  const upd = (id: string, patch: Partial<EditSection>) => {
    setSections((ss) => ss.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    clearErr(`${id}:_date`, `${id}:_montaje`);
  };
  const setAnswer = (id: string, k: string, v: unknown) => {
    setSections((ss) => ss.map((s) => (s.id === id ? { ...s, answers: { ...s.answers, [k]: v } } : s)));
    clearErr(`${id}:${k}`);
  };
  const setC = (partId: string, k: keyof Closure, v: unknown) => setClosures((c) => ({ ...c, [partId]: { ...c[partId]!, [k]: v } }));

  // Montajes que quedan en ESTE día (para no repetir tipos).
  const stayingTypes = (exceptId: string) => [
    ...b.sections.filter((s) => !closures[s.part_id]).map((s) => s.montaje),
    ...sections.filter((s) => s.id !== exceptId && !s.removed && s.date === day.report_date).map((s) => s.montaje),
  ];

  const submit = async () => {
    const errs: Record<string, string> = {};
    // Por fecha destino: que no exista ya ese montaje allá.
    setProgress({ label: "Verificando" });
    const targets = [...new Set(sections.filter((s) => !s.removed && s.date !== day.report_date).map((s) => s.date))];
    const takenBy: Record<string, Map<Montaje, string>> = {};
    for (const d of targets) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      takenBy[d] = (await takenMontajes(project.id, d)).taken;
    }
    setProgress(null);
    for (const s of sections) {
      if (s.removed) continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date)) errs[`${s.id}:_date`] = "Elegí la fecha";
      else if (s.date > todayISO()) errs[`${s.id}:_date`] = "No se pueden cargar reportes de días futuros";
      else if (s.date !== day.report_date) {
        if (takenBy[s.date]?.has(s.montaje)) errs[`${s.id}:_date`] = `Ese día ya tiene ${montajeLabel(s.montaje)}${takenBy[s.date]!.get(s.montaje) ? ` (por ${takenBy[s.date]!.get(s.montaje)})` : ""}`;
        else if (sections.some((o) => o.id !== s.id && !o.removed && o.date === s.date && o.montaje === s.montaje))
          errs[`${s.id}:_date`] = "Otro montaje del mismo tipo va a esa misma fecha";
        else if (stayingTypes(s.id).includes(s.montaje))
          errs[`${s.id}:_montaje`] = "Para mover y cambiar el tipo a la vez: guardá primero el cambio de fecha y después editá el tipo en el otro reporte";
      } else if (stayingTypes(s.id).includes(s.montaje)) errs[`${s.id}:_montaje`] = "Ese montaje ya está en este reporte";
      for (const [k, v] of Object.entries(validate(fields.filter((f) => f.active), s.answers))) errs[`${s.id}:${k}`] = v;
    }
    for (const p of editableParts) {
      const c = closures[p.id]!;
      if (c.client_signature && !c.client_signature_name.trim()) errs[`${p.id}:_client_name`] = "Falta la aclaración del cliente";
      if (!c.client_signature && c.client_signature_name.trim()) errs[`${p.id}:_client_sig`] = "Falta la firma del cliente (o borrá la aclaración)";
      if (c.edelflex_signature && !c.edelflex_signature_name.trim()) errs[`${p.id}:_edel_name`] = "Falta la aclaración de Edelflex";
      if (!c.edelflex_signature && c.edelflex_signature_name.trim()) errs[`${p.id}:_edel_sig`] = "Falta la firma de Edelflex (o borrá la aclaración)";
    }
    setErrors(errs);
    const keys = Object.keys(errs);
    if (keys.length) {
      const open: Record<string, boolean> = {};
      keys.forEach((k) => /_(client|edel)/.test(k) && (open[k.split(":")[0]!] = true));
      setSigOpen((o) => ({ ...o, ...open }));
      toast.error("Revisá los datos marcados en rojo");
      setTimeout(() => document.getElementById(`f-${keys[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
      return;
    }
    const removedAll = sections.length > 0 && sections.every((s) => s.removed) && othersCount === 0;
    if (removedAll && !window.confirm(`Quitaste todos los montajes: ${day.report_number} va a quedar anulado. ¿Continuar?`)) return;

    setProgress({ label: "Guardando" });
    try {
      const r = await saveDayEdit({
        bundle: b,
        sections,
        closures,
        editablePartIds: editableParts.map((p) => p.id),
        fields,
        userName: user?.full_name ?? "",
        onProgress: setProgress,
      });
      await clearDraft(draftKey);
      setProgress(null);
      if (!r.changed) toast.info("No hubo cambios");
      else if (r.mailsOk) toast.success("Cambios guardados y avisados por mail");
      else toast.warning("Cambios guardados, pero algún mail falló. Podés reenviarlo desde el reporte.", { duration: 10000 });
      navigate(`/reportes/${r.goToDayId}`, { replace: true });
    } catch (e) {
      setProgress(null);
      toast.error(`No se pudo guardar: ${(e as Error).message} Tus cambios siguen guardados como borrador.`, { duration: 12000 });
    }
  };

  const discard = async () => {
    if (!window.confirm("¿Descartar los cambios?")) return;
    await clearDraft(draftKey);
    navigate(`/reportes/${rid}`, { replace: true });
  };

  return (
    <>
      <AppHeader title={`Editar ${day.report_number}`} subtitle={`${project.data.proyecto ?? ""} · ${formatDate(day.report_date)}`} />
      <main className="mx-auto max-w-2xl space-y-4 px-4 pb-[calc(8rem+env(safe-area-inset-bottom))] pt-4">
        <div className="flex items-center justify-between">
          <Button variant="ghost" size="sm" className="-ml-2" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-4 w-4" /> Volver
          </Button>
          <Button variant="ghost" size="sm" className="text-destructive" onClick={discard}>
            Descartar cambios
          </Button>
        </div>

        {othersCount > 0 && (
          <div className="flex gap-2 rounded-lg bg-secondary p-3 text-sm">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            Hay {othersCount} montaje(s) cargados por otra persona: solo los puede editar un administrador o quien los cargó.
          </div>
        )}

        {editableParts.map((p) => {
          const mine = sections.filter((s) => s.partId === p.id).sort((a, c) => montajeOrder(a.montaje) - montajeOrder(c.montaje));
          const c = closures[p.id]!;
          return (
            <div key={p.id} className="space-y-4">
              {editableParts.length > 1 && (
                <div className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Carga de {p.created_by ?? "—"} · {new Date(p.created_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}
                </div>
              )}
              {mine.map((s) => (
                <Card key={s.id} className={cn("space-y-5", s.removed && "opacity-60")}>
                  <div className="flex items-center gap-2">
                    <Wrench className="h-5 w-5 text-primary" />
                    <h2 className={cn("text-lg font-semibold text-primary", s.removed && "line-through")}>{montajeLabel(s.montaje)}</h2>
                    <Button
                      size="sm"
                      variant="outline"
                      className={cn("ml-auto", !s.removed && "text-destructive")}
                      onClick={() => upd(s.id, { removed: !s.removed })}
                    >
                      {s.removed ? <Undo2 className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
                      {s.removed ? "Deshacer" : "Quitar"}
                    </Button>
                  </div>
                  {s.removed ? (
                    <p className="text-sm text-muted-foreground">Se va a quitar al guardar (con sus fotos).</p>
                  ) : (
                    <>
                      {voiceOn && user && (
                        <VoiceAssistant
                          userId={user.id}
                          projectLabel={`${project.data.proyecto ?? ""} · ${project.data.cliente ?? ""}`}
                          fields={fields.filter((f) => f.active)}
                          allowedMontajes={MONTAJES.map((m) => m.value).filter((m) => m === s.montaje || !stayingTypes(s.id).includes(m))}
                          getState={() => {
                            const cur = sectionsRef.current.find((x) => x.id === s.id);
                            return { values: cur?.answers ?? {}, montaje: cur?.montaje ?? s.montaje };
                          }}
                          onApply={(patch, montaje) =>
                            setSections((ss) =>
                              ss.map((x) => (x.id === s.id ? { ...x, montaje: montaje ?? x.montaje, answers: { ...x.answers, ...patch } } : x)),
                            )
                          }
                        />
                      )}
                      <div id={`f-${s.id}:_date`}>
                        <Field label="Fecha" required error={errors[`${s.id}:_date`]}>
                          <Input type="date" value={s.date} max={todayISO()} onChange={(e) => upd(s.id, { date: e.target.value })} />
                        </Field>
                        {s.date !== day.report_date && /^\d{4}-\d{2}-\d{2}$/.test(s.date) && (
                          <div className="mt-2 flex gap-2 rounded-lg border border-warning bg-warning/15 p-2 text-sm">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                            <span>
                              Al guardar, este montaje pasa al reporte del <strong>{formatDate(s.date)}</strong>
                              {mine.filter((x) => !x.removed).length > 1 ? "; la conformidad y las firmas quedan en este." : ", con su conformidad y firmas."}
                            </span>
                          </div>
                        )}
                      </div>
                      <div id={`f-${s.id}:_montaje`}>
                        <Field label="Tipo de montaje" required error={errors[`${s.id}:_montaje`]}>
                          <select
                            value={s.montaje}
                            onChange={(e) => upd(s.id, { montaje: e.target.value as Montaje })}
                            className="h-12 w-full rounded-md border border-input bg-card px-3 text-base outline-none focus:border-primary"
                          >
                            {MONTAJES.map((m) => {
                              const busy = s.date === day.report_date && stayingTypes(s.id).includes(m.value);
                              return (
                                <option key={m.value} value={m.value} disabled={busy}>
                                  {m.label}
                                  {busy ? " — ya está en este reporte" : ""}
                                </option>
                              );
                            })}
                          </select>
                        </Field>
                      </div>
                      {fields.map((f) => (
                        <div key={f.id} id={`f-${s.id}:${f.field_key}`}>
                          <DynamicField
                            field={f}
                            value={s.answers[f.field_key]}
                            error={errors[`${s.id}:${f.field_key}`]}
                            onChange={(v) => setAnswer(s.id, f.field_key, v)}
                          />
                        </div>
                      ))}
                    </>
                  )}
                </Card>
              ))}

              {/* Conformidad y firmas de esta carga */}
              <Card className="p-0">
                <button
                  type="button"
                  onClick={() => setSigOpen((o) => ({ ...o, [p.id]: !o[p.id] }))}
                  aria-expanded={!!sigOpen[p.id]}
                  className="flex w-full items-center gap-2 p-4 text-left"
                >
                  <PenLine className="h-5 w-5 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <div className="text-lg font-semibold text-primary">Conformidad y firmas</div>
                    <div className="text-xs text-muted-foreground">
                      {mine.map((s) => montajeLabel(s.montaje)).join(" · ")} · {closureHasData(c) ? "con datos cargados" : "opcional"}
                    </div>
                  </div>
                  <ChevronDown className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform ${sigOpen[p.id] ? "rotate-180" : ""}`} />
                </button>
                {sigOpen[p.id] && (
                  <div className="space-y-5 border-t p-4">
                    <Field label="Conformidad del cliente" help="Opcional. Tocá de nuevo para quitar la selección.">
                      <div className="grid grid-cols-2 gap-2">
                        {CONFORMITY_OPTIONS.map((o) => {
                          const active = c.conformity === o.value;
                          return (
                            <button
                              key={o.value}
                              type="button"
                              onClick={() => setC(p.id, "conformity", active ? null : o.value)}
                              className={cn("min-h-[52px] rounded-lg border-2 px-3 text-sm font-bold transition-all", active && "shadow")}
                              style={{ borderColor: o.color, background: active ? o.color : "white", color: active ? "white" : o.color }}
                            >
                              {o.label}
                            </button>
                          );
                        })}
                      </div>
                    </Field>
                    <Field label="¿Desea realizar algún comentario?">
                      <Textarea value={c.client_comment} onChange={(e) => setC(p.id, "client_comment", e.target.value)} className="min-h-[80px]" />
                    </Field>
                    <div id={`f-${p.id}:_client_sig`}>
                      <Field label="Firma del cliente" error={errors[`${p.id}:_client_sig`]}>
                        <SignaturePad label="Firma del cliente" value={c.client_signature} onChange={(v) => setC(p.id, "client_signature", v)} />
                      </Field>
                    </div>
                    <div id={`f-${p.id}:_client_name`}>
                      <Field label="Aclaración del cliente" error={errors[`${p.id}:_client_name`]}>
                        <Input value={c.client_signature_name} onChange={(e) => setC(p.id, "client_signature_name", e.target.value)} placeholder="Nombre y apellido" />
                      </Field>
                    </div>
                    <div id={`f-${p.id}:_edel_sig`}>
                      <Field label="Firma de Edelflex" error={errors[`${p.id}:_edel_sig`]}>
                        <SignaturePad label="Firma de Edelflex" value={c.edelflex_signature} onChange={(v) => setC(p.id, "edelflex_signature", v)} />
                      </Field>
                    </div>
                    <div id={`f-${p.id}:_edel_name`}>
                      <Field label="Aclaración Edelflex" error={errors[`${p.id}:_edel_name`]}>
                        <Input value={c.edelflex_signature_name} onChange={(e) => setC(p.id, "edelflex_signature_name", e.target.value)} placeholder="Nombre y apellido" />
                      </Field>
                    </div>
                  </div>
                )}
              </Card>
            </div>
          );
        })}

        <Button size="lg" className="w-full" onClick={submit}>
          <Save className="h-5 w-5" /> Guardar cambios
        </Button>
      </main>
      <ProgressOverlay progress={progress} />
    </>
  );
}
