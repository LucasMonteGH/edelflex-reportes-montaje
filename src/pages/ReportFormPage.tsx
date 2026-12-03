import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, CalendarDays, ChevronDown, PenLine, Plus, Save, Send, Trash2 } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { DynamicField } from "@/components/DynamicField";
import { Field } from "@/components/Controls";
import { ProgressOverlay } from "@/components/ProgressOverlay";
import { SignaturePad } from "@/components/SignaturePad";
import { Button, Card, Input, Spinner, Textarea } from "@/components/ui";
import { loadFields, loadSettings, validate } from "@/lib/config";
import { VoiceAssistant } from "@/components/VoiceAssistant";
import { clearDraft, editDraftKey, loadDraft, newDraftKey, saveDraft, type ReportDraft } from "@/lib/draft";
import { publishAfterSave, savePart, takenMontajes, type Closure, type SaveProgress, type SectionDraft } from "@/lib/reports";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import {
  CONFORMITY_OPTIONS,
  MONTAJES,
  montajeLabel,
  type FormField,
  type Montaje,
  type Project,
  type ReportPart,
  type ReportSection,
} from "@/lib/types";
import { cn, formatDate, todayISO } from "@/lib/utils";

const emptyClosure = (): Closure => ({
  conformity: null,
  client_comment: "",
  client_signature: null,
  client_signature_name: "",
  edelflex_signature: null,
  edelflex_signature_name: "",
});
const newSection = (montaje: Montaje | "" = ""): SectionDraft => ({ key: crypto.randomUUID(), montaje, answers: {} });
const closureHasData = (c: Closure) =>
  !!(c.conformity || c.client_comment.trim() || c.client_signature || c.client_signature_name.trim() || c.edelflex_signature || c.edelflex_signature_name.trim());

export default function ReportFormPage() {
  const { pid, partId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, admin } = useAuth();
  const [project, setProject] = useState<Project | null>(null);
  const [existing, setExisting] = useState<ReportPart | null>(null);
  const [existingSections, setExistingSections] = useState<ReportSection[]>([]);
  const [original, setOriginal] = useState<{ date: string; number: string } | null>(null);
  const [fields, setFields] = useState<FormField[] | null>(null);
  const [date, setDate] = useState(params.get("fecha") || todayISO());
  const [sections, setSections] = useState<SectionDraft[]>([newSection()]);
  const [closure, setClosure] = useState<Closure>(emptyClosure());
  const [sigOpen, setSigOpen] = useState(false);
  const [taken, setTaken] = useState<Map<Montaje, string>>(new Map());
  const [dayNumber, setDayNumber] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  const [ready, setReady] = useState(false);
  const draftKey = useRef("");
  const [voiceOn, setVoiceOn] = useState(false);
  const sectionsRef = useRef<SectionDraft[]>([]);
  sectionsRef.current = sections;
  useEffect(() => {
    loadSettings()
      .then((s) => setVoiceOn(s.voice_enabled === "true"))
      .catch(() => {});
  }, []);

  // ---- carga inicial (+ borrador)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let part: ReportPart | null = null;
        let partSections: ReportSection[] = [];
        let projectId = pid;
        let partDate = params.get("fecha") || todayISO();
        if (partId) {
          const { data, error } = await supabase.from("report_parts").select("*").eq("id", partId).single();
          if (error) throw error;
          part = data as ReportPart;
          if (!admin && part.created_by !== user?.full_name) {
            toast.error("Solo un administrador o quien hizo la carga puede editarla");
            navigate(`/reportes/${part.day_id}`, { replace: true });
            return;
          }
          const [{ data: day }, { data: secs }] = await Promise.all([
            supabase.from("daily_reports").select("project_id, report_date, report_number").eq("id", part.day_id).single(),
            supabase.from("report_sections").select("*").eq("part_id", part.id),
          ]);
          projectId = day!.project_id;
          partDate = day!.report_date;
          partSections = (secs ?? []) as ReportSection[];
          setOriginal({ date: day!.report_date, number: day!.report_number });
        }
        const [{ data: p, error: pErr }, all] = await Promise.all([
          supabase.from("projects").select("*").eq("id", projectId!).single(),
          loadFields("reporte", false),
        ]);
        if (pErr) throw pErr;
        if (cancelled) return;
        const proj = p as Project;
        if (!part && proj.status === "cerrado") {
          toast.error("El proyecto está cerrado: no se pueden cargar reportes nuevos");
          navigate(`/proyectos/${proj.id}`, { replace: true });
          return;
        }
        setProject(proj);
        setExisting(part);
        setExistingSections(partSections);
        setFields(all.filter((f) => f.active || partSections.some((s) => s.data[f.field_key] != null)));

        let secs: SectionDraft[] = [newSection()];
        let c = emptyClosure();
        let d = partDate;
        if (part) {
          secs = partSections
            .sort((a, b) => MONTAJES.findIndex((m) => m.value === a.montaje) - MONTAJES.findIndex((m) => m.value === b.montaje))
            .map((s) => ({ key: s.id, montaje: s.montaje, answers: s.data }));
          c = {
            conformity: part.conformity,
            client_comment: part.client_comment ?? "",
            client_signature: part.client_signature_url,
            client_signature_name: part.client_signature_name ?? "",
            edelflex_signature: part.edelflex_signature_url,
            edelflex_signature_name: part.edelflex_signature_name ?? "",
          };
        }
        draftKey.current = part ? editDraftKey(part.id) : newDraftKey(proj.id);
        const dr = await loadDraft<ReportDraft>(draftKey.current);
        if (cancelled) return;
        if (dr && Array.isArray(dr.sections)) {
          secs = dr.sections.map((s) => ({ ...s, montaje: s.montaje as Montaje | "" }));
          c = { ...c, ...(dr.closure as Partial<Closure>) };
          if (!part && dr.date) d = dr.date;
          toast.info("Se restauró un borrador guardado");
        }
        setSections(secs.length ? secs : [newSection()]);
        setClosure(c);
        setSigOpen(closureHasData(c));
        setDate(d);
        setReady(true);
      } catch (e) {
        if (!cancelled) toast.error((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, partId]);

  // ---- montajes ya cargados ese día (se recalcula al cambiar la fecha)
  const refreshTaken = useCallback(async () => {
    if (!project || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return new Map<Montaje, string>();
    const r = await takenMontajes(project.id, date, existing?.id);
    setTaken(r.taken);
    setDayNumber(r.reportNumber);
    return r.taken;
  }, [project, date, existing]);
  useEffect(() => {
    if (!ready) return;
    void refreshTaken();
  }, [ready, refreshTaken]);

  // ---- autoguardado del borrador (IndexedDB, por dispositivo)
  const buildDraft = useCallback(
    (): ReportDraft => ({
      key: draftKey.current,
      projectId: project?.id ?? "",
      partId: existing?.id,
      projectLabel: `${project?.data.proyecto ?? ""} · ${project?.data.cliente ?? ""}`,
      date,
      sections,
      closure: closure as unknown as Record<string, unknown>,
      savedAt: new Date().toISOString(),
    }),
    [project, existing, date, sections, closure],
  );
  useEffect(() => {
    if (!ready || !project || progress) return;
    const t = setTimeout(() => void saveDraft(draftKey.current, buildDraft()), 600);
    return () => clearTimeout(t);
  }, [ready, project, progress, buildDraft]);

  const updateSection = (key: string, patch: Partial<SectionDraft>) =>
    setSections((ss) => ss.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const setAnswer = (key: string, field: string, v: unknown) =>
    setSections((ss) => ss.map((s) => (s.key === key ? { ...s, answers: { ...s.answers, [field]: v } } : s)));
  const setC = <K extends keyof Closure>(k: K, v: Closure[K]) => setClosure((c) => ({ ...c, [k]: v }));

  const used = new Set(sections.map((s) => s.montaje).filter(Boolean) as Montaje[]);
  const freeMontajes = MONTAJES.filter((m) => !taken.has(m.value) && !used.has(m.value));

  const validateAll = (takenNow: Map<Montaje, string>): boolean => {
    if (!fields) return false;
    const errs: Record<string, string> = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errs._date = "Elegí la fecha";
    else if (date > todayISO()) errs._date = "No se pueden cargar reportes de días futuros";
    const seen = new Set<string>();
    for (const s of sections) {
      if (!s.montaje) errs[`${s.key}:_montaje`] = "Elegí el montaje";
      else if (takenNow.has(s.montaje))
        errs[`${s.key}:_montaje`] = `Ya fue cargado ese día${takenNow.get(s.montaje) ? ` por ${takenNow.get(s.montaje)}` : ""}`;
      else if (seen.has(s.montaje)) errs[`${s.key}:_montaje`] = "Está repetido en esta carga";
      if (s.montaje) seen.add(s.montaje);
      const fe = validate(fields.filter((f) => f.active), s.answers);
      for (const [k, v] of Object.entries(fe)) errs[`${s.key}:${k}`] = v;
    }
    // Firmas: opcionales, pero si hay firma tiene que haber aclaración y viceversa.
    if (closure.client_signature && !closure.client_signature_name.trim()) errs._client_name = "Falta la aclaración del cliente";
    if (!closure.client_signature && closure.client_signature_name.trim()) errs._client_sig = "Falta la firma del cliente (o borrá la aclaración)";
    if (closure.edelflex_signature && !closure.edelflex_signature_name.trim()) errs._edel_name = "Falta la aclaración de Edelflex";
    if (!closure.edelflex_signature && closure.edelflex_signature_name.trim()) errs._edel_sig = "Falta la firma de Edelflex (o borrá la aclaración)";
    setErrors(errs);
    const keys = Object.keys(errs);
    if (keys.length) {
      if (keys.some((k) => k.startsWith("_client") || k.startsWith("_edel"))) setSigOpen(true);
      toast.error("Revisá los datos marcados en rojo");
      setTimeout(() => document.getElementById(`f-${keys[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
      return false;
    }
    return true;
  };

  const submit = async () => {
    if (!project || !fields) return;
    setProgress({ label: "Verificando" });
    let takenNow: Map<Montaje, string>;
    try {
      takenNow = await refreshTaken(); // otro celular pudo haber cargado algo recién
    } catch {
      takenNow = taken;
    }
    setProgress(null);
    if (!validateAll(takenNow)) return;
    setProgress({ label: "Preparando" });
    try {
      const saved = await savePart({
        project,
        date,
        existing,
        existingSections,
        sections,
        closure,
        fields,
        userName: user?.full_name ?? "",
        onProgress: setProgress,
      });
      await clearDraft(draftKey.current);
      const montajes = sections.map((s) => s.montaje as Montaje);
      const { main, old } = await publishAfterSave(saved, montajes, !!existing, date, setProgress);
      setProgress(null);
      const mailsOk = main.ok && (!old || old.ok);
      const what = saved.moved
        ? `Carga movida de ${saved.oldReportNumber} a ${saved.reportNumber}${saved.oldDayVoided ? ` (${saved.oldReportNumber} quedó anulado)` : ""}`
        : `${saved.reportNumber} guardado`;
      if (mailsOk) {
        toast.success(`${what} y enviado por mail`);
        if (main.ccDropped?.length) toast.warning(`No se pudo copiar a: ${main.ccDropped.join(", ")}`);
      } else {
        toast.warning(`${what}, pero el mail falló: ${main.error ?? old?.error}. Podés reenviarlo desde el reporte.`, { duration: 10000 });
      }
      navigate(`/reportes/${saved.dayId}`, { replace: true });
    } catch (e) {
      setProgress(null);
      void refreshTaken();
      toast.error(`No se pudo guardar: ${(e as Error).message} El borrador sigue guardado en este dispositivo.`, { duration: 12000 });
    }
  };

  const saveDraftNow = async () => {
    await saveDraft(draftKey.current, buildDraft());
    toast.success("Borrador guardado en este dispositivo");
  };

  const discardDraft = async () => {
    if (!window.confirm("¿Descartar los cambios no guardados?")) return;
    await clearDraft(draftKey.current);
    navigate(existing ? `/reportes/${existing.day_id}` : `/proyectos/${project?.id}`, { replace: true });
  };

  if (!ready || !project || !fields)
    return (
      <>
        <AppHeader title="Reporte diario" />
        <Spinner className="mx-auto mt-10" />
      </>
    );

  const allTaken = !existing && MONTAJES.every((m) => taken.has(m.value));

  return (
    <>
      <AppHeader
        title={existing ? "Editar carga" : "Nuevo reporte diario"}
        subtitle={`${project.data.proyecto ?? ""} · ${project.data.cliente ?? ""}`}
      />
      <main className="mx-auto max-w-2xl space-y-4 px-4 pb-[calc(8rem+env(safe-area-inset-bottom))] pt-4">
        <div className="flex items-center justify-between">
          <Button variant="ghost" size="sm" className="-ml-2" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-4 w-4" /> Volver
          </Button>
          <Button variant="ghost" size="sm" className="text-destructive" onClick={discardDraft}>
            Descartar borrador
          </Button>
        </div>

        {/* Fecha y estado del día */}
        <Card className="space-y-3">
          <div id="f-_date">
            <Field
              label="Fecha"
              required
              error={errors._date}
              help={existing ? "Para pasar un montaje a otro día, usá «Mover de fecha» en ese montaje, dentro del reporte del día." : null}
            >
              {existing ? (
                <div className="flex h-12 items-center gap-2 rounded-md border bg-muted px-3 text-base">
                  <CalendarDays className="h-4 w-4 text-muted-foreground" /> {formatDate(date)}
                  {original ? <span className="text-sm text-muted-foreground">· {original.number}</span> : null}
                </div>
              ) : (
                <Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
              )}
            </Field>
          </div>
          {allTaken && (
            <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
              Ese día ya tiene los tres montajes cargados. Elegí otra fecha o editá las cargas desde el reporte.
            </p>
          )}
        </Card>

        {/* Montajes de esta carga */}
        {sections.map((s) => (
          <Card key={s.key} className="space-y-5">
            {voiceOn && user && (
              <VoiceAssistant
                userId={user.id}
                projectLabel={`${project.data.proyecto ?? ""} · ${project.data.cliente ?? ""}`}
                fields={fields.filter((f) => f.active)}
                allowedMontajes={MONTAJES.map((m) => m.value).filter((m) => m === s.montaje || (!taken.has(m) && !used.has(m)))}
                getState={() => {
                  const cur = sectionsRef.current.find((x) => x.key === s.key);
                  return { values: cur?.answers ?? {}, montaje: cur?.montaje ?? "" };
                }}
                onApply={(patch, montaje) =>
                  setSections((ss) =>
                    ss.map((x) => (x.key === s.key ? { ...x, montaje: montaje ?? x.montaje, answers: { ...x.answers, ...patch } } : x)),
                  )
                }
              />
            )}
            <div id={`f-${s.key}:_montaje`}>
              <Field label="Tipo de montaje" required error={errors[`${s.key}:_montaje`]}>
                <div className="flex gap-2">
                <select
                  value={s.montaje}
                  onChange={(e) => updateSection(s.key, { montaje: e.target.value as Montaje })}
                  className="h-12 w-full min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-base outline-none focus:border-primary"
                >
                  <option value="">Elegí el montaje…</option>
                  {MONTAJES.map((m) => {
                    const byOther = taken.has(m.value);
                    const inThis = used.has(m.value) && s.montaje !== m.value;
                    return (
                      <option key={m.value} value={m.value} disabled={byOther || inThis}>
                        {m.label}
                        {byOther ? " — ya cargado ese día" : inThis ? " — ya está en esta carga" : ""}
                      </option>
                    );
                  })}
                </select>
                {sections.length > 1 && (
                  <Button
                    variant="outline"
                    className="h-12 w-12 shrink-0 text-destructive"
                    aria-label="Quitar este montaje"
                    onClick={() => {
                      const hasData = Object.values(s.answers).some((v) => (Array.isArray(v) ? v.length : v != null && String(v).trim()));
                      if (hasData && !window.confirm("¿Quitar este montaje con todo lo cargado?")) return;
                      setSections((ss) => ss.filter((x) => x.key !== s.key));
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
                </div>
              </Field>
            </div>
            {fields.map((f) => (
              <div key={f.id} id={`f-${s.key}:${f.field_key}`}>
                <DynamicField
                  field={f}
                  value={s.answers[f.field_key]}
                  error={errors[`${s.key}:${f.field_key}`]}
                  onChange={(v) => setAnswer(s.key, f.field_key, v)}
                />
              </div>
            ))}
          </Card>
        ))}

        {freeMontajes.length > 0 && sections.every((s) => s.montaje) && (
          <Button variant="outline" className="h-12 w-full border-dashed" onClick={() => setSections((ss) => [...ss, newSection()])}>
            <Plus className="h-4 w-4" /> Agregar otro montaje en esta carga
          </Button>
        )}

        {/* Conformidad y firmas: opcional y plegado */}
        <Card className="p-0">
          <button
            type="button"
            onClick={() => setSigOpen((o) => !o)}
            aria-expanded={sigOpen}
            className="flex w-full items-center gap-2 p-4 text-left"
          >
            <PenLine className="h-5 w-5 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <div className="text-lg font-semibold text-primary">Conformidad y firmas</div>
              <div className="text-xs text-muted-foreground">
                {closureHasData(closure) ? "Con datos cargados" : "Opcional · tocá para cargar"}
              </div>
            </div>
            <ChevronDown className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform ${sigOpen ? "rotate-180" : ""}`} />
          </button>
          {sigOpen && (
            <div className="space-y-5 border-t p-4">
              <Field label="Conformidad del cliente" help="Opcional. Tocá de nuevo para quitar la selección.">
                <div className="grid grid-cols-2 gap-2">
                  {CONFORMITY_OPTIONS.map((o) => {
                    const active = closure.conformity === o.value;
                    return (
                      <button
                        key={o.value}
                        type="button"
                        onClick={() => setC("conformity", active ? null : o.value)}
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
                <Textarea value={closure.client_comment} onChange={(e) => setC("client_comment", e.target.value)} className="min-h-[80px]" />
              </Field>
              <div className="space-y-2">
                <div id="f-_client_sig">
                  <Field label="Firma del cliente" error={errors._client_sig}>
                    <SignaturePad label="Firma del cliente" value={closure.client_signature} onChange={(v) => setC("client_signature", v)} />
                  </Field>
                </div>
                <div id="f-_client_name">
                  <Field label="Aclaración del cliente" error={errors._client_name}>
                    <Input value={closure.client_signature_name} onChange={(e) => setC("client_signature_name", e.target.value)} placeholder="Nombre y apellido" />
                  </Field>
                </div>
              </div>
              <div className="space-y-2">
                <div id="f-_edel_sig">
                  <Field label="Firma de Edelflex" error={errors._edel_sig}>
                    <SignaturePad label="Firma de Edelflex" value={closure.edelflex_signature} onChange={(v) => setC("edelflex_signature", v)} />
                  </Field>
                </div>
                <div id="f-_edel_name">
                  <Field label="Aclaración Edelflex" error={errors._edel_name}>
                    <Input value={closure.edelflex_signature_name} onChange={(e) => setC("edelflex_signature_name", e.target.value)} placeholder="Nombre y apellido" />
                  </Field>
                </div>
              </div>
            </div>
          )}
        </Card>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Button variant="outline" size="lg" onClick={saveDraftNow}>
            <Save className="h-5 w-5" /> Guardar borrador
          </Button>
          <Button size="lg" className="sm:col-span-2" onClick={submit} disabled={allTaken}>
            <Send className="h-5 w-5" /> {existing ? "Guardar cambios y reenviar" : "Guardar y enviar"}
          </Button>
        </div>
      </main>
      <ProgressOverlay progress={progress} />
    </>
  );
}
