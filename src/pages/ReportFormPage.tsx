import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, ClipboardList, PenLine, Save, Send, ThumbsUp } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { DynamicField } from "@/components/DynamicField";
import { Field, YesNoToggle } from "@/components/Controls";
import { ProgressOverlay } from "@/components/ProgressOverlay";
import { SignaturePad } from "@/components/SignaturePad";
import { Button, Card, CardTitle, Input, Spinner, Textarea } from "@/components/ui";
import { loadFields, validate } from "@/lib/config";
import { clearDraft, editDraftKey, loadDraft, newDraftKey, saveDraft, type ReportDraft } from "@/lib/draft";
import { publishReport, saveReport, type Closure, type SaveProgress } from "@/lib/reports";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { CONFORMITY_OPTIONS, type Answers, type DailyReport, type FormField, type Project } from "@/lib/types";
import { cn, todayISO } from "@/lib/utils";

const emptyClosure = (): Closure => ({
  conformity: null,
  client_comment: "",
  client_absent: false,
  client_signature: null,
  client_signature_name: "",
  edelflex_signature: null,
  edelflex_signature_name: "",
});

export default function ReportFormPage() {
  const { pid, rid } = useParams();
  const navigate = useNavigate();
  const { user, admin } = useAuth();
  const [project, setProject] = useState<Project | null>(null);
  const [existing, setExisting] = useState<DailyReport | null>(null);
  const [fields, setFields] = useState<FormField[] | null>(null);
  const [answers, setAnswers] = useState<Answers>({ fecha: todayISO() });
  const [closure, setClosure] = useState<Closure>(emptyClosure());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  const [ready, setReady] = useState(false);
  const draftKey = useRef<string>("");

  // ---- carga inicial (+ borrador)
  useEffect(() => {
    // Si el efecto se vuelve a ejecutar (o la pantalla se cierra), se ignora la carga vieja
    // para que nunca pise lo que el usuario ya escribió.
    let cancelled = false;
    (async () => {
      try {
        let rep: DailyReport | null = null;
        let projectId = pid;
        if (rid) {
          const { data, error } = await supabase.from("daily_reports").select("*").eq("id", rid).single();
          if (error) throw error;
          rep = data as DailyReport;
          projectId = rep.project_id;
          if (!admin && rep.created_by !== user?.full_name) {
            toast.error("Solo un administrador o quien cargó el reporte puede editarlo");
            navigate(`/reportes/${rid}`, { replace: true });
            return;
          }
        }
        const [{ data: p, error: pErr }, all] = await Promise.all([
          supabase.from("projects").select("*").eq("id", projectId!).single(),
          loadFields("reporte", false),
        ]);
        if (pErr) throw pErr;
        if (cancelled) return;
        const proj = p as Project;
        if (!rep && proj.status === "cerrado") {
          toast.error("El proyecto está cerrado: no se pueden cargar reportes nuevos");
          navigate(`/proyectos/${proj.id}`, { replace: true });
          return;
        }
        setProject(proj);
        setExisting(rep);
        setFields(all.filter((f) => f.active || (rep && rep.data[f.field_key] != null)));

        let a: Answers = { fecha: todayISO() };
        let c = emptyClosure();
        if (rep) {
          a = { ...rep.data, fecha: rep.report_date };
          c = {
            conformity: rep.conformity,
            client_comment: rep.client_comment ?? "",
            client_absent: rep.client_absent,
            client_signature: rep.client_signature_url,
            client_signature_name: rep.client_signature_name ?? "",
            edelflex_signature: rep.edelflex_signature_url,
            edelflex_signature_name: rep.edelflex_signature_name ?? "",
          };
        }
        draftKey.current = rep ? editDraftKey(rep.id) : newDraftKey(proj.id);
        const d = await loadDraft<ReportDraft>(draftKey.current);
        if (cancelled) return;
        if (d) {
          a = d.answers;
          c = { ...c, ...(d.closure as Partial<Closure>) };
          toast.info("Se restauró un borrador guardado");
        }
        setAnswers(a);
        setClosure(c);
        setReady(true);
      } catch (e) {
        if (!cancelled) toast.error((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, rid]);

  // ---- autoguardado del borrador (IndexedDB, por dispositivo)
  useEffect(() => {
    if (!ready || !project || progress) return;
    const t = setTimeout(() => {
      const draft: ReportDraft = {
        key: draftKey.current,
        projectId: project.id,
        reportId: existing?.id,
        projectLabel: `${project.data.proyecto ?? ""} · ${project.data.cliente ?? ""}`,
        answers,
        closure: closure as unknown as Record<string, unknown>,
        savedAt: new Date().toISOString(),
      };
      void saveDraft(draftKey.current, draft);
    }, 600);
    return () => clearTimeout(t);
  }, [answers, closure, ready, project, existing, progress]);

  const setAnswer = (k: string, v: unknown) => setAnswers((a) => ({ ...a, [k]: v }));
  const setC = <K extends keyof Closure>(k: K, v: Closure[K]) => setClosure((c) => ({ ...c, [k]: v }));

  const validateAll = (): boolean => {
    if (!fields) return false;
    const errs = validate(fields.filter((f) => f.active), answers);
    if (!closure.client_absent) {
      if (!closure.conformity) errs._conformity = "Elegí el nivel de conformidad";
      if (!closure.client_signature) errs._client_sig = "Falta la firma del cliente";
      if (!closure.client_signature_name.trim()) errs._client_name = "Falta la aclaración del cliente";
    }
    if (!closure.edelflex_signature) errs._edel_sig = "Falta la firma de Edelflex";
    if (!closure.edelflex_signature_name.trim()) errs._edel_name = "Falta la aclaración de Edelflex";
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error("Faltan datos obligatorios");
      const first = Object.keys(errs)[0];
      document.getElementById(`f-${first}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return false;
    }
    return true;
  };

  const submit = async () => {
    if (!project || !fields || !validateAll()) return;
    setProgress({ label: "Preparando" });
    try {
      const saved = await saveReport({
        project,
        existing,
        answers,
        closure,
        fields,
        userName: user?.full_name ?? "",
        onProgress: setProgress,
      });
      await clearDraft(draftKey.current);
      const res = await publishReport(saved, project, setProgress);
      setProgress(null);
      if (res.ok) {
        toast.success(`${saved.report_number} guardado y enviado por mail`);
        if (res.ccDropped?.length) toast.warning(`No se pudo copiar a: ${res.ccDropped.join(", ")}`);
      } else {
        toast.warning(`${saved.report_number} guardado, pero el mail falló: ${res.error}. Podés reenviarlo desde el reporte.`, { duration: 10000 });
      }
      navigate(`/reportes/${saved.id}`, { replace: true });
    } catch (e) {
      setProgress(null);
      toast.error(`No se pudo guardar: ${(e as Error).message}. El borrador sigue guardado en este dispositivo.`, { duration: 10000 });
    }
  };

  const saveDraftNow = async () => {
    if (!project) return;
    await saveDraft(draftKey.current, {
      key: draftKey.current,
      projectId: project.id,
      reportId: existing?.id,
      projectLabel: `${project.data.proyecto ?? ""} · ${project.data.cliente ?? ""}`,
      answers,
      closure: closure as unknown as Record<string, unknown>,
      savedAt: new Date().toISOString(),
    } satisfies ReportDraft);
    toast.success("Borrador guardado en este dispositivo");
  };

  const discardDraft = async () => {
    if (!window.confirm("¿Descartar los cambios no guardados de este reporte?")) return;
    await clearDraft(draftKey.current);
    navigate(existing ? `/reportes/${existing.id}` : `/proyectos/${project?.id}`, { replace: true });
  };

  if (!ready || !project || !fields)
    return (
      <>
        <AppHeader title="Reporte diario" />
        <Spinner className="mx-auto mt-10" />
      </>
    );

  return (
    <>
      <AppHeader
        title={existing ? `Editar ${existing.report_number}` : "Nuevo reporte diario"}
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

        <Card className="space-y-5">
          <CardTitle icon={<ClipboardList className="h-5 w-5 text-primary" />}>Reporte del día</CardTitle>
          {fields.map((f) => (
            <div key={f.id} id={`f-${f.field_key}`}>
              <DynamicField field={f} value={answers[f.field_key]} error={errors[f.field_key]} onChange={(v) => setAnswer(f.field_key, v)} />
            </div>
          ))}
        </Card>

        <Card className="space-y-4">
          <CardTitle icon={<ThumbsUp className="h-5 w-5 text-primary" />}>Conformidad del cliente</CardTitle>
          <Field label="¿El cliente está presente para dar conformidad y firmar?">
            <YesNoToggle value={!closure.client_absent} onChange={(v) => setC("client_absent", !v)} />
          </Field>
          {!closure.client_absent && (
            <>
              <div id="f-_conformity">
                <Field label="Nivel de conformidad" required error={errors._conformity}>
                  <div className="grid grid-cols-2 gap-2">
                    {CONFORMITY_OPTIONS.map((o) => {
                      const active = closure.conformity === o.value;
                      return (
                        <button
                          key={o.value}
                          type="button"
                          onClick={() => setC("conformity", o.value)}
                          className={cn("min-h-[52px] rounded-lg border-2 px-3 text-sm font-bold transition-all", active && "shadow")}
                          style={{ borderColor: o.color, background: active ? o.color : "white", color: active ? "white" : o.color }}
                        >
                          {o.label}
                        </button>
                      );
                    })}
                  </div>
                </Field>
              </div>
              <Field label="¿Desea realizar algún comentario?" help="Opcional. Información extra que quiera dejar el cliente.">
                <Textarea value={closure.client_comment} onChange={(e) => setC("client_comment", e.target.value)} />
              </Field>
            </>
          )}
        </Card>

        <Card className="space-y-5">
          <CardTitle icon={<PenLine className="h-5 w-5 text-primary" />}>Firmas</CardTitle>
          {!closure.client_absent && (
            <div className="space-y-2" id="f-_client_sig">
              <Field label="Firma del cliente" required error={errors._client_sig}>
                <SignaturePad label="Firma del cliente" value={closure.client_signature} onChange={(v) => setC("client_signature", v)} />
              </Field>
              <div id="f-_client_name">
                <Field label="Aclaración del cliente" required error={errors._client_name}>
                  <Input value={closure.client_signature_name} onChange={(e) => setC("client_signature_name", e.target.value)} placeholder="Nombre y apellido" />
                </Field>
              </div>
            </div>
          )}
          <div className="space-y-2" id="f-_edel_sig">
            <Field label="Firma de Edelflex" required error={errors._edel_sig}>
              <SignaturePad label="Firma de Edelflex" value={closure.edelflex_signature} onChange={(v) => setC("edelflex_signature", v)} />
            </Field>
            <div id="f-_edel_name">
              <Field label="Aclaración Edelflex" required error={errors._edel_name}>
                <Input value={closure.edelflex_signature_name} onChange={(e) => setC("edelflex_signature_name", e.target.value)} placeholder="Nombre y apellido" />
              </Field>
            </div>
          </div>
        </Card>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Button variant="outline" size="lg" onClick={saveDraftNow}>
            <Save className="h-5 w-5" /> Guardar borrador
          </Button>
          <Button size="lg" className="sm:col-span-2" onClick={submit}>
            <Send className="h-5 w-5" /> {existing ? "Guardar cambios y reenviar" : "Guardar y enviar reporte"}
          </Button>
        </div>
      </main>
      <ProgressOverlay progress={progress} />
    </>
  );
}
