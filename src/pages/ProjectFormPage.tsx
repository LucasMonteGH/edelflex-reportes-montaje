import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Save } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { DynamicField } from "@/components/DynamicField";
import { Button, Card, Spinner } from "@/components/ui";
import { useFields, validate } from "@/lib/config";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import type { Answers, Project } from "@/lib/types";

export default function ProjectFormPage() {
  const { pid } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { fields, error } = useFields("proyecto");
  const [answers, setAnswers] = useState<Answers>({});
  const [loaded, setLoaded] = useState(!pid);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!pid) return;
    let cancelled = false;
    supabase
      .from("projects")
      .select("*")
      .eq("id", pid)
      .single()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) toast.error(error.message);
        else setAnswers((data as Project).data ?? {});
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [pid]);

  const save = async () => {
    if (!fields) return;
    const errs = validate(fields, answers);
    setErrors(errs);
    if (Object.keys(errs).length) return toast.error("Completá los campos obligatorios");
    setSaving(true);
    const clean: Answers = {};
    for (const [k, v] of Object.entries(answers)) clean[k] = typeof v === "string" ? v.trim() : v;
    const res = pid
      ? await supabase.from("projects").update({ data: clean }).eq("id", pid).select("id").single()
      : await supabase.from("projects").insert({ data: clean, created_by: user?.full_name }).select("id").single();
    setSaving(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(pid ? "Proyecto actualizado" : "Proyecto creado");
    navigate(`/proyectos/${res.data.id}`, { replace: true });
  };

  return (
    <>
      <AppHeader title={pid ? "Editar proyecto" : "Nuevo proyecto"} subtitle="Información general" />
      <main className="mx-auto max-w-2xl space-y-4 px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-4">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4" /> Volver
        </Button>
        {error && <p className="text-destructive">{error}</p>}
        {!fields || !loaded ? (
          <Spinner className="mx-auto" />
        ) : (
          <Card className="space-y-4">
            {fields.map((f) => (
              <DynamicField
                key={f.id}
                field={f}
                value={answers[f.field_key]}
                error={errors[f.field_key]}
                onChange={(v) => setAnswers((a) => ({ ...a, [f.field_key]: v }))}
              />
            ))}
          </Card>
        )}
        <Button size="lg" className="w-full" onClick={save} disabled={saving || !fields}>
          <Save className="h-5 w-5" /> {saving ? "Guardando…" : "Guardar proyecto"}
        </Button>
      </main>
    </>
  );
}
