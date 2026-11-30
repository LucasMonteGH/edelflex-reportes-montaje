import { NavLink } from "react-router-dom";
import { FolderOpen, Settings, FileEdit } from "lucide-react";

const tabs = [
  { to: "/proyectos", icon: FolderOpen, label: "Proyectos" },
  { to: "/borradores", icon: FileEdit, label: "Borradores" },
  { to: "/ajustes", icon: Settings, label: "Ajustes" },
];

export function BottomNav() {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 border-t bg-card shadow-[0_-4px_20px_-8px_rgba(0,0,0,0.1)]">
      <div className="mx-auto flex max-w-2xl items-stretch justify-around">
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            className={({ isActive }) =>
              `flex min-h-[60px] flex-1 flex-col items-center justify-center gap-1 px-2 py-2 text-xs font-medium transition-colors ${
                isActive ? "text-accent" : "text-muted-foreground hover:text-foreground"
              }`
            }
          >
            {({ isActive }) => (
              <>
                <t.icon className={`h-6 w-6 ${isActive ? "stroke-[2.5]" : ""}`} />
                <span>{t.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
      <div className="h-[env(safe-area-inset-bottom)]" />
    </nav>
  );
}
