import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";

export function AppHeader({ title, subtitle }: { title?: string; subtitle?: string }) {
  const { admin, user } = useAuth();
  return (
    <>
    <header className="fixed inset-x-0 top-0 z-40 border-b bg-card pt-[env(safe-area-inset-top)] shadow-sm">
      <div className="mx-auto flex h-14 max-w-2xl items-center gap-3 px-4">
        <img src="/edelflex-logo.png" alt="Edelflex" className="h-7 w-auto shrink-0" />
        {admin && (
          <span className="hidden shrink-0 items-center gap-1 rounded-full bg-primary/15 px-2 py-1 text-[11px] font-semibold text-primary min-[400px]:inline-flex">
            <ShieldCheck className="h-3 w-3" />
            Admin
          </span>
        )}
        <div className="ml-auto min-w-0 text-right">
          {title && <div className="truncate text-sm font-semibold leading-tight">{title}</div>}
          {subtitle ? (
            <div className="truncate text-xs text-muted-foreground">{subtitle}</div>
          ) : (
            user && <div className="text-xs text-muted-foreground">{user.full_name}</div>
          )}
        </div>
      </div>
    </header>
    {/* Reserva el alto del encabezado fijo para que nada quede tapado. */}
    <div aria-hidden className="h-[calc(3.5rem+env(safe-area-inset-top))]" />
    </>
  );
}
