import { useEffect } from "react";
import { Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { Toaster } from "sonner";
import { refreshSession, useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { supabaseConfigured } from "@/lib/supabase";
import { LoginScreen } from "@/components/LoginScreen";
import { BottomNav } from "@/components/BottomNav";
import ProjectsPage from "@/pages/ProjectsPage";
import ProjectFormPage from "@/pages/ProjectFormPage";
import ProjectDetailPage from "@/pages/ProjectDetailPage";
import ReportFormPage from "@/pages/ReportFormPage";
import ReportDetailPage from "@/pages/ReportDetailPage";
import DayEditPage from "@/pages/DayEditPage";
import DraftsPage from "@/pages/DraftsPage";
import SettingsPage from "@/pages/SettingsPage";

export default function App() {
  const { authed } = useAuth();
  useEffect(() => {
    if (!supabaseConfigured) return;
    void refreshSession();
    const onVisible = () => document.visibilityState === "visible" && void refreshSession();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  if (!supabaseConfigured) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-center">
        <div className="max-w-md rounded-xl border bg-card p-6 shadow-sm">
          <img src="/edelflex-logo.png" alt="Edelflex" className="mx-auto mb-4 h-10" />
          <h1 className="mb-2 text-lg font-semibold text-primary">Falta configurar Supabase</h1>
          <p className="text-sm text-muted-foreground">
            Definí <code>VITE_SUPABASE_URL</code> y <code>VITE_SUPABASE_ANON_KEY</code> (ver README).
          </p>
        </div>
      </div>
    );
  }
  return (
    <>
      {!authed ? (
        <LoginScreen />
      ) : (
        <div className="min-h-dvh overflow-x-clip bg-background">
          <Routes>
            <Route path="/" element={<Navigate to="/proyectos" replace />} />
            <Route path="/proyectos" element={<ProjectsPage />} />
            <Route path="/proyectos/nuevo" element={<ProjectFormPage />} />
            <Route path="/proyectos/:pid" element={<ProjectDetailPage />} />
            <Route path="/proyectos/:pid/editar" element={<ProjectFormPage />} />
            <Route path="/proyectos/:pid/reportes/nuevo" element={<ReportFormPage />} />
            <Route path="/reportes/:rid" element={<ReportDetailPage />} />
            <Route path="/reportes/:rid/editar" element={<DayEditPage />} />
            <Route path="/cargas/:partId/editar" element={<PartEditRedirect />} />
            <Route path="/borradores" element={<DraftsPage />} />
            <Route path="/ajustes" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/proyectos" replace />} />
          </Routes>
          <BottomNav />
        </div>
      )}
      <Toaster position="top-center" richColors closeButton offset={72} mobileOffset={{ top: 72, left: 12, right: 12 }} />
    </>
  );
}

/** Enlaces viejos a "editar carga": ahora se edita el reporte del día completo. */
function PartEditRedirect() {
  const { partId } = useParams();
  const navigate = useNavigate();
  useEffect(() => {
    supabase
      .from("report_parts")
      .select("day_id")
      .eq("id", partId!)
      .maybeSingle()
      .then(({ data }) => navigate(data ? `/reportes/${data.day_id}/editar` : "/proyectos", { replace: true }));
  }, [partId, navigate]);
  return null;
}
