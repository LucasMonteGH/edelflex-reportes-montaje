import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Ban, CheckCircle2, Circle, Download, Mail, PenLine, Pencil, Plus, Wrench } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { AnswerView } from "@/components/DynamicField";
import { ProgressOverlay } from "@/components/ProgressOverlay";
import { Button, Card, Spinner } from "@/components/ui";
import { loadFields } from "@/lib/config";
import { buildDayPdf, loadDayBundle, pdfFileName, publishDay, type DayBundle, type SaveProgress } from "@/lib/reports";
import { useAuth } from "@/lib/auth";
import { CONFORMITY_OPTIONS, MONTAJES, hasSignatures, montajeLabel, type FormField, type ReportPart } from "@/lib/types";
import { formatDate } from "@/lib/utils";
import { EmailBadge } from "./ProjectDetailPage";

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });

export default function ReportDetailPage() {
  const { rid } = useParams(); // id del día
  const navigate = useNavigate();
  const { admin, user } = useAuth();
  const [b, setB] = useState<DayBundle | null>(null);
  const [fields, setFields] = useState<FormField[]>([]);
  const [progress, setProgress] = useState<SaveProgress | null>(null);

  const load = useCallback(async () => {
    try {
      const [bundle, f] = await Promise.all([loadDayBundle(rid!), loadFields("reporte", false)]);
      setB(bundle);
      setFields(f.filter((x) => x.active || bundle.sections.some((s) => s.data[x.field_key] != null)));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [rid]);
  useEffect(() => {
    void load();
  }, [load]);

  const download = async () => {
    if (!b) return;
    setProgress({ label: "Generando PDF" });
    try {
      const blob = await buildDayPdf(b);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = pdfFileName(b.day, b.project);
      document.body.appendChild(a); // en Android el nombre solo se respeta si el link está en la página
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
    if (!b) return;
    const res = await publishDay(b.day.id, [], setProgress);
    setProgress(null);
    if (res.ok) toast.success("Mail enviado");
    else toast.error(`El mail falló: ${res.error}`);
    void load();
  };



  if (!b)
    return (
      <>
        <AppHeader title="Reporte" />
        <Spinner className="mx-auto mt-10" />
      </>
    );

  const { day, project, parts, sections } = b;
  const loaded = new Map(sections.map((s) => [s.montaje, s]));
  const free = MONTAJES.filter((m) => !loaded.has(m.value));
  const partOf = (id: string) => parts.find((p) => p.id === id);
  const canEdit = (p: ReportPart) => admin || p.created_by === user?.full_name;

  return (
    <>
      <AppHeader title={day.report_number} subtitle={`${project.data.proyecto ?? ""} · ${formatDate(day.report_date)}`} />
      <main className="mx-auto max-w-2xl space-y-4 px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-4">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => navigate(`/proyectos/${project.id}`)}>
          <ArrowLeft className="h-4 w-4" /> Volver al proyecto
        </Button>

        <Card>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xl font-bold text-primary">{day.report_number}</div>
              <div className="text-sm font-medium">{formatDate(day.report_date)}</div>
              <div className="text-sm text-muted-foreground">
                {String(project.data.cliente ?? "")} · {String(project.data.proyecto ?? "")}
              </div>
            </div>
            <EmailBadge status={day.email_status} />
          </div>
          {day.status === "anulado" && (
            <div className="mt-3 flex gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
              <Ban className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <strong>Reporte anulado.</strong> {day.void_reason ?? ""} Su número no se vuelve a usar. Si se carga algo
                en esta fecha, se reactiva.
              </div>
            </div>
          )}
          {day.email_error && <p className="mt-2 rounded-md bg-destructive/10 p-2 text-xs text-destructive">{day.email_error}</p>}

          <ul className="mt-3 space-y-1 text-sm">
            {MONTAJES.map((m) => {
              const s = loaded.get(m.value);
              const p = s && partOf(s.part_id);
              return (
                <li key={m.value} className="flex items-center gap-2">
                  {s ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" /> : <Circle className="h-4 w-4 shrink-0 text-muted-foreground/50" />}
                  <span className={s ? "font-medium" : "text-muted-foreground"}>{m.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {s ? `· ${p?.created_by ?? ""} ${p ? hhmm(p.created_at) : ""}` : "· sin reporte para este día"}
                  </span>
                </li>
              );
            })}
          </ul>

          {day.status !== "anulado" && (
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button onClick={download}>
              <Download className="h-4 w-4" /> Descargar PDF
            </Button>
            <Button variant="outline" onClick={resend}>
              <Mail className="h-4 w-4" /> {day.email_status === "enviado" ? "Reenviar mail" : "Enviar mail"}
            </Button>
          </div>
          )}
          {day.status !== "anulado" && parts.some(canEdit) && (
            <Link to={`/reportes/${day.id}/editar`} className="mt-2 block">
              <Button variant="outline" className="w-full">
                <Pencil className="h-4 w-4" /> Editar reporte
              </Button>
            </Link>
          )}
          {free.length > 0 && project.status === "activo" && (
            <Link to={`/proyectos/${project.id}/reportes/nuevo?fecha=${day.report_date}`} className="mt-2 block">
              <Button variant="outline" className="w-full border-dashed">
                <Plus className="h-4 w-4" /> {day.status === "anulado" ? "Cargar un montaje (reactiva el reporte)" : "Agregar montaje a este día"}
              </Button>
            </Link>
          )}
        </Card>

        {sections.map((s) => (
          <Card key={s.id} className="space-y-4">
            <div>
              <div className="flex items-center gap-2">
                <Wrench className="h-5 w-5 text-primary" />
                <h2 className="text-lg font-semibold text-primary">{montajeLabel(s.montaje)}</h2>
              </div>
              {(() => {
                const p = partOf(s.part_id);
                if (!p) return null;
                return (
                  <div className="mt-0.5 pl-7 text-xs text-muted-foreground">
                    Cargado por {p.created_by ?? "—"} · {new Date(p.created_at).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}
                    {p.edelflex_signature_name ? ` · Firmado por ${p.edelflex_signature_name}` : ""}
                  </div>
                );
              })()}
            </div>
            {fields.map((f) => {
              const v = s.data[f.field_key];
              const empty = v == null || (Array.isArray(v) && !v.length) || (typeof v === "string" && !v.trim());
              if (empty && !f.required) return null;
              return (
                <div key={f.id}>
                  <div className="mb-1 text-sm font-bold text-foreground">{f.label}</div>
                  <div className="text-sm">
                    <AnswerView field={f} value={v} />
                  </div>
                </div>
              );
            })}
          </Card>
        ))}

        {parts.filter(hasSignatures).map((p) => {
          const mine = sections.filter((s) => s.part_id === p.id).map((s) => montajeLabel(s.montaje));
          const conf = CONFORMITY_OPTIONS.find((o) => o.value === p.conformity);
          return (
            <Card key={p.id}>
              {(
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-lg font-semibold text-primary">
                    <PenLine className="h-5 w-5" /> Conformidad y firmas
                    <span className="text-sm font-normal text-muted-foreground">· {mine.join(" · ")}</span>
                  </div>
                  {conf && (
                    <span className="inline-block rounded-lg px-3 py-1.5 text-sm font-bold text-white" style={{ background: conf.color }}>
                      {conf.label}
                    </span>
                  )}
                  {p.client_comment && <p className="whitespace-pre-wrap text-sm">{p.client_comment}</p>}
                  {(p.client_signature_url || p.edelflex_signature_url) && (
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { t: "Cliente", url: p.client_signature_url, name: p.client_signature_name },
                        { t: "Edelflex", url: p.edelflex_signature_url, name: p.edelflex_signature_name },
                      ].map((x) => (
                        <div key={x.t} className="rounded-lg border p-2 text-center">
                          <div className="flex h-20 items-center justify-center">
                            {x.url ? <img src={x.url} alt={`Firma ${x.t}`} className="max-h-20 object-contain" /> : <span className="text-xs text-muted-foreground">Sin firma</span>}
                          </div>
                          <div className="mt-1 border-t pt-1 text-[11px] font-bold">Firma {x.t}</div>
                          <div className="text-xs">{x.url ? x.name || "—" : "—"}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Card>
          );
        })}
      </main>

      <ProgressOverlay progress={progress} />
    </>
  );
}
