import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FileEdit, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AppHeader } from "@/components/AppHeader";
import { Button, Spinner } from "@/components/ui";
import { clearDraft, listDrafts, type ReportDraft } from "@/lib/draft";

export default function DraftsPage() {
  const [drafts, setDrafts] = useState<ReportDraft[] | null>(null);
  const load = () => listDrafts().then(setDrafts);
  useEffect(() => {
    void load();
  }, []);

  return (
    <>
      <AppHeader title="Borradores" subtitle="Guardados en este dispositivo" />
      <main className="mx-auto max-w-2xl space-y-3 px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-4">
        {!drafts ? (
          <Spinner className="mx-auto" />
        ) : drafts.length === 0 ? (
          <div className="rounded-xl border-2 border-dashed bg-card py-12 text-center">
            <FileEdit className="mx-auto mb-3 h-12 w-12 text-muted-foreground/40" />
            <p className="text-muted-foreground">No hay borradores pendientes.</p>
          </div>
        ) : (
          drafts.map((d) => (
            <div key={d.key} className="rounded-xl border bg-card p-4 shadow-sm">
              <div className="font-semibold text-primary">{d.projectLabel}</div>
              <div className="text-xs text-muted-foreground">
                {d.dayId ? "Edición del reporte" : d.partId ? "Edición de una carga" : "Reporte nuevo"}{d.date ? ` del ${d.date.split("-").reverse().join("/")}` : ""} · guardado {new Date(d.savedAt).toLocaleString("es-AR")}
              </div>
              <div className="mt-3 flex gap-2">
                <Link className="flex-1" to={d.dayId ? `/reportes/${d.dayId}/editar` : d.partId ? `/cargas/${d.partId}/editar` : `/proyectos/${d.projectId}/reportes/nuevo`}>
                  <Button className="w-full">Continuar</Button>
                </Link>
                <Button
                  variant="outline"
                  className="text-destructive"
                  aria-label="Descartar borrador"
                  onClick={async () => {
                    if (!window.confirm("¿Descartar este borrador?")) return;
                    await clearDraft(d.key);
                    toast.success("Borrador descartado");
                    void load();
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))
        )}
      </main>
    </>
  );
}
