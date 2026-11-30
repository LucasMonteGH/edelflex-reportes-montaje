import type { SaveProgress } from "@/lib/reports";
import { Spinner } from "./ui";

export function ProgressOverlay({ progress }: { progress: SaveProgress | null }) {
  if (!progress) return null;
  const pct = progress.total ? Math.round(((progress.current ?? 0) / progress.total) * 100) : null;
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-6">
      <div className="w-full max-w-xs rounded-2xl bg-card p-6 text-center shadow-2xl">
        <Spinner className="mx-auto mb-4" />
        <div className="font-semibold text-primary">{progress.label}…</div>
        {progress.total ? (
          <>
            <div className="mt-1 text-sm text-muted-foreground">
              {progress.current ?? 0} de {progress.total}
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
            </div>
          </>
        ) : null}
        <p className="mt-4 text-xs text-muted-foreground">No cierres ni bloquees la pantalla.</p>
      </div>
    </div>
  );
}
