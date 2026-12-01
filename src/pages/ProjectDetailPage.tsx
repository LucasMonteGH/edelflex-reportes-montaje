import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, CalendarDays, ClipboardList, FileEdit, Lock, Pencil, Plus, Trash2, Unlock } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { AnswerView } from "@/components/DynamicField";
import { Badge, Button, Card, CardTitle, Modal, Spinner } from "@/components/ui";
import { loadFields } from "@/lib/config";
import { listDrafts, newDraftKey, type ReportDraft } from "@/lib/draft";
import { deleteProject } from "@/lib/reports";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import type { DailyReport, FormField, Project } from "@/lib/types";
import { formatDate } from "@/lib/utils";
import { MONTAJES } from "@/lib/types";

export function EmailBadge({ status }: { status: DailyReport["email_status"] }) {
  if (status === "enviado") return <Badge className="bg-success/15 text-success">Mail enviado</Badge>;
  if (status === "error") return <Badge className="bg-destructive/15 text-destructive">Mail con error</Badge>;
  return <Badge className="bg-muted text-muted-foreground">Mail pendiente</Badge>;
}

export default function ProjectDetailPage() {
  const { pid } = useParams();
  const navigate = useNavigate();
  const { admin } = useAuth();
  const [project, setProject] = useState<Project | null>(null);
  const [fields, setFields] = useState<FormField[]>([]);
  const [reports, setReports] = useState<DailyReport[] | null>(null);
  const [montajesByDay, setMontajesByDay] = useState<Record<string, Set<string>>>({});
  const [draft, setDraft] = useState<ReportDraft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async () => {
    if (!pid) return;
    const [{ data: p, error }, { data: reps }, f, drafts] = await Promise.all([
      supabase.from("projects").select("*").eq("id", pid).single(),
      supabase.from("daily_reports").select("*").eq("project_id", pid).order("report_date", { ascending: false }).order("created_at", { ascending: false }),
      loadFields("proyecto", false),
      listDrafts(),
    ]);
    if (error) return toast.error(error.message);
    const proj = p as Project;
    setProject(proj);
    setFields(f.filter((x) => x.active || proj.data[x.field_key] != null));
    const days = (reps ?? []) as DailyReport[];
    setReports(days);
    const by: Record<string, Set<string>> = {};
    if (days.length) {
      const { data: secs } = await supabase.from("report_sections").select("day_id, montaje").in("day_id", days.map((d) => d.id));
      (secs ?? []).forEach((s: { day_id: string; montaje: string }) => (by[s.day_id] ??= new Set()).add(s.montaje));
    }
    setMontajesByDay(by);
    setDraft(drafts.find((d) => d.key === newDraftKey(pid)) ?? null);
  }, [pid]);

  useEffect(() => {
    void load();
  }, [load]);

  const setStatus = async (status: Project["status"]) => {
    const { error } = await supabase.from("projects").update({ status }).eq("id", pid!);
    if (error) return toast.error(error.message);
    toast.success(status === "cerrado" ? "Proyecto cerrado" : "Proyecto reabierto");
    void load();
  };

  const doDelete = async () => {
    try {
      await deleteProject(pid!);
      toast.success("Proyecto eliminado");
      navigate("/proyectos", { replace: true });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (!project)
    return (
      <>
        <AppHeader title="Proyecto" />
        <Spinner className="mx-auto mt-10" />
      </>
    );

  const closed = project.status === "cerrado";

  return (
    <>
      <AppHeader title={String(project.data.proyecto ?? "Proyecto")} subtitle={String(project.data.cliente ?? "")} />
      <main className="mx-auto max-w-2xl space-y-4 px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-4">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => navigate(`/proyectos?tab=${project.status}`)}>
          <ArrowLeft className="h-4 w-4" /> Volver a proyectos
        </Button>

        <Card>
          <div className="mb-3 flex items-center gap-2">
            <ClipboardList className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-semibold text-primary">Información general</h2>
            <Badge className={`ml-auto ${closed ? "bg-muted text-muted-foreground" : "bg-success/15 text-success"}`}>
              {closed ? "Cerrado" : "Activo"}
            </Badge>
          </div>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
            {fields.map((f) => (
              <div key={f.id} className={f.input_type === "textarea" ? "sm:col-span-2" : ""}>
                <dt className="text-xs font-bold text-foreground">{f.label}</dt>
                <dd className="font-normal">
                  <AnswerView field={f} value={project.data[f.field_key]} />
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to={`/proyectos/${project.id}/editar`} className="flex-1">
              <Button variant="outline" className="w-full">
                <Pencil className="h-4 w-4" /> Editar datos
              </Button>
            </Link>
            {admin &&
              (closed ? (
                <Button variant="outline" onClick={() => setStatus("activo")}>
                  <Unlock className="h-4 w-4" /> Reabrir
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setStatus("cerrado")}>
                  <Lock className="h-4 w-4" /> Cerrar proyecto
                </Button>
              ))}
            {admin && (
              <Button variant="outline" className="text-destructive" onClick={() => setConfirmDelete(true)} aria-label="Eliminar proyecto">
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </Card>

        {!closed && (
          <Link to={`/proyectos/${project.id}/reportes/nuevo`} className="block">
            <Button size="lg" className="w-full">
              {draft ? <FileEdit className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
              {draft ? "Continuar borrador del reporte" : "Nuevo reporte diario"}
            </Button>
          </Link>
        )}
        {draft && (
          <p className="-mt-2 text-center text-xs text-muted-foreground">
            Borrador guardado en este dispositivo el {new Date(draft.savedAt).toLocaleString("es-AR")}
          </p>
        )}

        <Card>
          <CardTitle icon={<CalendarDays className="h-5 w-5 text-primary" />}>
            Reportes diarios {reports ? `(${reports.filter((r) => r.status !== "anulado").length})` : ""}
          </CardTitle>
          {!reports ? (
            <Spinner className="mx-auto" />
          ) : reports.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Todavía no hay reportes en este proyecto.</p>
          ) : (
            <div className="space-y-2">
              {reports.map((r) => {
                const done = montajesByDay[r.id] ?? new Set();
                return (
                  <Link key={r.id} to={`/reportes/${r.id}`} className={`block rounded-lg border p-3 transition-colors ${r.status === "anulado" ? "bg-muted opacity-70" : "bg-background"}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-primary">{r.report_number}</div>
                        <div className="text-sm font-medium">{formatDate(r.report_date)}</div>
                      </div>
                      {r.status === "anulado" ? (
                        <Badge className="bg-destructive/15 text-destructive">Anulado</Badge>
                      ) : (
                        <EmailBadge status={r.email_status} />
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {MONTAJES.map((m) => (
                        <span
                          key={m.value}
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            done.has(m.value) ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {m.value === "pem" ? "PEM" : m.label.replace("Montaje ", "")}
                        </span>
                      ))}
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </Card>
      </main>

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="¿Eliminar proyecto?"
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={doDelete}>
              Eliminar
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          Se eliminan el proyecto <strong>{String(project.data.proyecto ?? "")}</strong>, sus {reports?.length ?? 0}{" "}
          reportes, fotos, firmas y PDFs. Esta acción es irreversible.
        </p>
      </Modal>
    </>
  );
}
