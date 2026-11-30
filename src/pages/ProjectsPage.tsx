import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CalendarDays, Eye, FolderOpen, MapPin, Plus, Search } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { Badge, Button, Input } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import type { Project } from "@/lib/types";
import { formatDate } from "@/lib/utils";

type Row = Project & { reports: number; last_date: string | null };

const TABS = [
  { id: "activo", label: "Activos", empty: "No hay proyectos activos." },
  { id: "cerrado", label: "Cerrados", empty: "No hay proyectos cerrados." },
] as const;

export default function ProjectsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "cerrado" ? "cerrado" : "activo";
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");

  useEffect(() => {
    (async () => {
      setLoading(true);
      const [{ data, error }, { data: reps }] = await Promise.all([
        supabase.from("projects").select("*").order("created_at", { ascending: false }),
        supabase.from("daily_reports").select("project_id, report_date"),
      ]);
      if (error) {
        toast.error(error.message);
        setLoading(false);
        return;
      }
      const count: Record<string, number> = {};
      const last: Record<string, string> = {};
      (reps ?? []).forEach((r: { project_id: string; report_date: string }) => {
        count[r.project_id] = (count[r.project_id] ?? 0) + 1;
        if (!last[r.project_id] || r.report_date > last[r.project_id]!) last[r.project_id] = r.report_date;
      });
      setRows(((data ?? []) as Project[]).map((p) => ({ ...p, reports: count[p.id] ?? 0, last_date: last[p.id] ?? null })));
      setLoading(false);
    })();
  }, []);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows
      .filter((r) => r.status === tab)
      .filter((r) => !t || ["cliente", "proyecto", "ov", "ubicacion"].some((k) => String(r.data[k] ?? "").toLowerCase().includes(t)));
  }, [rows, tab, q]);

  return (
    <>
      <AppHeader title="Proyectos" subtitle="Reportes diarios de montaje" />
      <main className="mx-auto max-w-2xl px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-4">
        <div className="mb-4 flex justify-end">
          <Link to="/proyectos/nuevo">
            <Button>
              <Plus className="h-4 w-4" /> Nuevo proyecto
            </Button>
          </Link>
        </div>

        <div className="mb-4 flex gap-1 rounded-lg bg-muted p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setParams({ tab: t.id }, { replace: true })}
              className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                tab === t.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Buscar por cliente, proyecto, OV o ubicación..." value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
        </div>

        {loading && (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-32 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        )}

        {!loading && filtered.length === 0 && (
          <div className="rounded-xl border-2 border-dashed bg-card py-12 text-center">
            <FolderOpen className="mx-auto mb-3 h-12 w-12 text-muted-foreground/40" />
            <p className="text-muted-foreground">{TABS.find((t) => t.id === tab)!.empty}</p>
          </div>
        )}

        <div className="space-y-3">
          {filtered.map((p) => (
            <Link key={p.id} to={`/proyectos/${p.id}`} className="block rounded-xl border bg-card p-4 shadow-sm transition-colors">
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-base font-bold text-primary">{String(p.data.proyecto ?? "Sin nombre")}</div>
                  <div className="text-sm font-medium">{String(p.data.cliente ?? "—")}</div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {p.data.ov ? <Badge>OV {String(p.data.ov)}</Badge> : null}
                  <Badge className={p.status === "activo" ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}>
                    {p.status === "activo" ? "Activo" : "Cerrado"}
                  </Badge>
                </div>
              </div>
              <div className="space-y-1 text-sm text-muted-foreground">
                {p.data.ubicacion ? (
                  <div className="flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" /> {String(p.data.ubicacion)}
                  </div>
                ) : null}
                <div className="flex items-center gap-1">
                  <CalendarDays className="h-3.5 w-3.5" />
                  {p.reports === 0
                    ? "Sin reportes todavía"
                    : `${p.reports} ${p.reports === 1 ? "reporte" : "reportes"} · último ${formatDate(p.last_date)}`}
                </div>
              </div>
              <div className="mt-3">
                <span className="inline-flex h-10 w-full items-center justify-center gap-1 rounded-md bg-primary text-sm font-medium text-primary-foreground">
                  <Eye className="h-4 w-4" /> Ver proyecto
                </span>
              </div>
            </Link>
          ))}
        </div>
      </main>
    </>
  );
}
