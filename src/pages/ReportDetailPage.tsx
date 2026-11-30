import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, ClipboardList, Download, Mail, PenLine, Pencil, ThumbsUp, Trash2 } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { AnswerView } from "@/components/DynamicField";
import { ProgressOverlay } from "@/components/ProgressOverlay";
import { Button, Card, CardTitle, Modal, Spinner } from "@/components/ui";
import { loadFields } from "@/lib/config";
import { buildPdf, deleteReport, loadReportBundle, pdfFileName, publishReport, type SaveProgress } from "@/lib/reports";
import { useAuth } from "@/lib/auth";
import { CONFORMITY_OPTIONS, type DailyReport, type FormField, type Project } from "@/lib/types";
import { formatDate } from "@/lib/utils";
import { EmailBadge } from "./ProjectDetailPage";

export default function ReportDetailPage() {
  const { rid } = useParams();
  const navigate = useNavigate();
  const { admin, user } = useAuth();
  const [report, setReport] = useState<DailyReport | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [fields, setFields] = useState<FormField[]>([]);
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async () => {
    try {
      const [{ report, project }, f] = await Promise.all([loadReportBundle(rid!), loadFields("reporte", false)]);
      setReport(report);
      setProject(project);
      setFields(f.filter((x) => x.field_key === "fecha" || x.active || report.data[x.field_key] != null));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [rid]);
  useEffect(() => {
    void load();
  }, [load]);

  const download = async () => {
    if (!report || !project) return;
    setProgress({ label: "Generando PDF" });
    try {
      const blob = await buildPdf(report, project);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = pdfFileName(report, project);
      document.body.appendChild(a); // en Android el nombre del archivo solo se respeta si el link está en la página
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  const resend = async () => {
    if (!report || !project) return;
    const res = await publishReport(report, project, setProgress);
    setProgress(null);
    if (res.ok) toast.success("Mail enviado");
    else toast.error(`El mail falló: ${res.error}`);
    void load();
  };

  const doDelete = async () => {
    if (!report) return;
    try {
      await deleteReport(report);
      toast.success("Reporte eliminado");
      navigate(`/proyectos/${report.project_id}`, { replace: true });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (!report || !project)
    return (
      <>
        <AppHeader title="Reporte" />
        <Spinner className="mx-auto mt-10" />
      </>
    );

  const canEdit = admin || report.created_by === user?.full_name;
  const conf = CONFORMITY_OPTIONS.find((o) => o.value === report.conformity);

  return (
    <>
      <AppHeader title={report.report_number} subtitle={`${project.data.proyecto ?? ""} · ${formatDate(report.report_date)}`} />
      <main className="mx-auto max-w-2xl space-y-4 px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-4">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => navigate(`/proyectos/${project.id}`)}>
          <ArrowLeft className="h-4 w-4" /> Volver al proyecto
        </Button>

        <Card>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xl font-bold text-primary">{report.report_number}</div>
              <div className="text-sm font-medium">{String(project.data.cliente ?? "")} · {String(project.data.proyecto ?? "")}</div>
              <div className="text-xs text-muted-foreground">
                Firmado por {report.edelflex_signature_name || "—"} · {new Date(report.created_at).toLocaleString("es-AR")}
              </div>
            </div>
            <EmailBadge status={report.email_status} />
          </div>
          {report.email_error && <p className="mt-2 rounded-md bg-destructive/10 p-2 text-xs text-destructive">{report.email_error}</p>}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button onClick={download}>
              <Download className="h-4 w-4" /> Descargar PDF
            </Button>
            <Button variant="outline" onClick={resend}>
              <Mail className="h-4 w-4" /> {report.email_status === "enviado" ? "Reenviar mail" : "Enviar mail"}
            </Button>
            {canEdit && (
              <Link to={`/reportes/${report.id}/editar`}>
                <Button variant="outline" className="w-full">
                  <Pencil className="h-4 w-4" /> Editar
                </Button>
              </Link>
            )}
            {admin && (
              <Button variant="outline" className="text-destructive" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-4 w-4" /> Eliminar
              </Button>
            )}
          </div>
        </Card>

        <Card className="space-y-4">
          <CardTitle icon={<ClipboardList className="h-5 w-5 text-primary" />}>Reporte del día</CardTitle>
          {fields.map((f) => (
            <div key={f.id}>
              <div className="mb-1 text-sm font-bold text-foreground">{f.label}</div>
              <div className="text-sm">
                <AnswerView field={f} value={f.field_key === "fecha" ? report.report_date : report.data[f.field_key]} />
              </div>
            </div>
          ))}
        </Card>

        <Card>
          <CardTitle icon={<ThumbsUp className="h-5 w-5 text-primary" />}>Conformidad del cliente</CardTitle>
          {report.client_absent ? (
            <p className="text-sm text-muted-foreground">Cliente no presente.</p>
          ) : (
            <>
              <span className="inline-block rounded-lg px-3 py-1.5 text-sm font-bold text-white" style={{ background: conf?.color ?? "#64748b" }}>
                {conf?.label ?? "Sin respuesta"}
              </span>
              {report.client_comment && <p className="mt-3 whitespace-pre-wrap text-sm">{report.client_comment}</p>}
            </>
          )}
        </Card>

        <Card>
          <CardTitle icon={<PenLine className="h-5 w-5 text-primary" />}>Firmas</CardTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {[
              { t: "Cliente", url: report.client_absent ? null : report.client_signature_url, name: report.client_absent ? "Cliente no presente" : report.client_signature_name },
              { t: "Edelflex", url: report.edelflex_signature_url, name: report.edelflex_signature_name },
            ].map((s) => (
              <div key={s.t} className="rounded-lg border p-3 text-center">
                <div className="flex h-28 items-center justify-center">
                  {s.url ? <img src={s.url} alt={`Firma ${s.t}`} className="max-h-28 object-contain" /> : <span className="text-xs text-muted-foreground">Sin firma</span>}
                </div>
                <div className="mt-2 border-t pt-2 text-xs text-muted-foreground">Firma y aclaración {s.t}</div>
                <div className="text-sm font-medium">{s.name || "—"}</div>
              </div>
            ))}
          </div>
        </Card>
      </main>

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="¿Eliminar reporte?"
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
          Se eliminan <strong>{report.report_number}</strong>, sus fotos, firmas y PDF. Esta acción es irreversible.
        </p>
      </Modal>
      <ProgressOverlay progress={progress} />
    </>
  );
}
