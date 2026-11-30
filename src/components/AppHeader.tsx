import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";

export function AppHeader({ title, subtitle }: { title?: string; subtitle?: string }) {
  const { admin, user } = useAuth();
  return (
    <header className="sticky top-0 z-40 border-b bg-card/95 backdrop-blur">
      <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
        <img src="/edelflex-logo.png" alt="Edelflex" className="h-8 w-auto" />
        {admin && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-1 text-[11px] font-semibold text-primary">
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
  );
}
