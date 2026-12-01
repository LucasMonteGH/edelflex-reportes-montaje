import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { loadFields } from "@/lib/config";
import type { FormField, FormName, InputType } from "@/lib/types";
import { slug } from "@/lib/utils";
import { Badge, Button, Card, CardTitle, Input, Switch, Textarea } from "./ui";

export const INPUT_TYPE_LABEL: Record<InputType, string> = {
  text: "Texto corto",
  textarea: "Texto largo",
  number: "Número",
  date: "Fecha",
  email: "Email",
  tel: "Teléfono",
  yesno: "Sí / No",
  select: "Opción única",
  multiselect: "Opción múltiple",
  people: "Personal Edelflex",
  images: "Imágenes",
};
const TYPES_FOR: Record<FormName, InputType[]> = {
  proyecto: ["text", "textarea", "number", "date", "email", "tel", "yesno", "select", "multiselect"],
  reporte: ["text", "textarea", "number", "date", "yesno", "select", "multiselect", "people", "images"],
};
const FORM_TITLE: Record<FormName, string> = {
  proyecto: "Datos del proyecto",
  reporte: "Preguntas de cada montaje",
};
const LOCKED = new Set<string>(); // preguntas que no se pueden desactivar

type Draft = {
  label: string;
  pdf_label: string;
  input_type: InputType;
  required: boolean;
  options: string;
  help_text: string;
};
const emptyDraft: Draft = { label: "", pdf_label: "", input_type: "text", required: false, options: "", help_text: "" };

function toRow(d: Draft) {
  const hasOptions = d.input_type === "select" || d.input_type === "multiselect";
  return {
    label: d.label.trim(),
    pdf_label: d.pdf_label.trim() || null,
    input_type: d.input_type,
    required: d.required,
    options: hasOptions ? d.options.split(",").map((o) => o.trim()).filter(Boolean) : null,
    help_text: d.help_text.trim() || null,
  };
}

export function FormConfigurator({ form }: { form: FormName }) {
  const [fields, setFields] = useState<FormField[] | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = async () => {
    try {
      setFields(await loadFields(form, false));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  const patch = async (id: string, p: Partial<FormField>, msg: string) => {
    const { error } = await supabase.from("form_fields").update(p).eq("id", id);
    if (error) return toast.error(error.message);
    toast.success(msg);
    await load();
  };

  const move = async (i: number, dir: -1 | 1) => {
    if (!fields) return;
    const j = i + dir;
    if (j < 0 || j >= fields.length) return;
    // Renumera toda la lista para que el orden quede siempre consistente.
    const next = [...fields];
    [next[i], next[j]] = [next[j]!, next[i]!];
    const results = await Promise.all(
      next.map((f, k) => supabase.from("form_fields").update({ sort_order: (k + 1) * 10 }).eq("id", f.id)),
    );
    const err = results.find((r) => r.error)?.error;
    if (err) return toast.error(err.message);
    await load();
  };

  const add = async (d: Draft) => {
    const max = Math.max(0, ...(fields ?? []).map((f) => f.sort_order));
    let key = slug(d.label);
    if ((fields ?? []).some((f) => f.field_key === key)) key = `${key}_${Date.now().toString(36)}`;
    const { error } = await supabase.from("form_fields").insert({ ...toRow(d), form, field_key: key, sort_order: max + 10 });
    if (error) return toast.error(error.message);
    setAdding(false);
    toast.success("Pregunta agregada");
    await load();
  };

  const remove = async (f: FormField) => {
    if (f.builtin) return toast.error("Es una pregunta original: no se puede eliminar, pero podés desactivarla.");
    if (!window.confirm(`¿Eliminar la pregunta "${f.label}"? Los reportes ya cargados conservan su respuesta en el PDF.`)) return;
    const { error } = await supabase.from("form_fields").delete().eq("id", f.id);
    if (error) return toast.error(error.message);
    toast.success("Pregunta eliminada");
    await load();
  };

  const draftOf = (f: FormField): Draft => ({
    label: f.label,
    pdf_label: f.pdf_label ?? "",
    input_type: f.input_type,
    required: f.required,
    options: (f.options ?? []).join(", "),
    help_text: f.help_text ?? "",
  });

  return (
    <Card>
      <CardTitle icon={<ListChecks className="h-5 w-5 text-primary" />}>{FORM_TITLE[form]}</CardTitle>
      <p className="mb-3 text-xs text-muted-foreground">
        Editá, ordená, activá/desactivá o agregá preguntas. Los cambios aplican a lo que se cargue desde ahora; los
        reportes ya guardados no se modifican.
        {form === "reporte" && " Se repiten dentro de cada montaje (mecánico, eléctrico, PEM). La fecha, el tipo de montaje, la conformidad y las firmas son fijos."}
      </p>
      {!fields ? (
        <p className="text-sm text-muted-foreground">Cargando…</p>
      ) : (
        <ul className="space-y-2">
          {fields.map((f, i) =>
            editId === f.id ? (
              <li key={f.id}>
                <FieldForm
                  form={form}
                  initial={draftOf(f)}
                  lockType={f.builtin}
                  onCancel={() => setEditId(null)}
                  onSave={async (d) => {
                    const { error } = await supabase.from("form_fields").update(toRow(d)).eq("id", f.id);
                    if (error) return toast.error(error.message);
                    setEditId(null);
                    toast.success("Pregunta actualizada");
                    await load();
                  }}
                />
              </li>
            ) : (
              <li key={f.id} className={`flex items-center gap-2 rounded-lg border px-2 py-2 text-sm ${f.active ? "" : "opacity-60"}`}>
                <div className="flex flex-col">
                  <Button size="icon" variant="ghost" className="h-7 w-7" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Subir">
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button size="icon" variant="ghost" className="h-7 w-7" disabled={i === fields.length - 1} onClick={() => move(i, 1)} aria-label="Bajar">
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="break-words font-medium">{f.label}</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Badge>{INPUT_TYPE_LABEL[f.input_type]}</Badge>
                    {f.required && <Badge className="border bg-transparent">Obligatorio</Badge>}
                    {f.builtin && <Badge className="border bg-transparent font-normal text-muted-foreground">Original</Badge>}
                  </div>
                  {f.pdf_label && <div className="mt-1 text-xs text-muted-foreground">PDF: "{f.pdf_label}"</div>}
                  {f.options?.length ? <div className="mt-1 text-xs text-muted-foreground">Opciones: {f.options.join(", ")}</div> : null}
                </div>
                {!LOCKED.has(f.field_key) && (
                  <Switch
                    checked={f.active}
                    label="Activa"
                    onChange={(v) => patch(f.id, { active: v }, v ? "Pregunta activada" : "Pregunta desactivada")}
                  />
                )}
                <Button size="icon" variant="ghost" aria-label={`Editar ${f.label}`} onClick={() => { setAdding(false); setEditId(f.id); }}>
                  <Pencil className="h-4 w-4" />
                </Button>
                {!f.builtin && (
                  <Button size="icon" variant="ghost" aria-label={`Eliminar ${f.label}`} onClick={() => remove(f)}>
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                )}
              </li>
            ),
          )}
        </ul>
      )}
      {adding ? (
        <div className="mt-2">
          <FieldForm form={form} initial={emptyDraft} onSave={add} onCancel={() => setAdding(false)} />
        </div>
      ) : (
        <Button variant="outline" className="mt-2 w-full" onClick={() => { setEditId(null); setAdding(true); }}>
          <Plus className="h-4 w-4" /> Agregar pregunta
        </Button>
      )}
    </Card>
  );
}

function FieldForm({
  form,
  initial,
  lockType,
  onSave,
  onCancel,
}: {
  form: FormName;
  initial: Draft;
  lockType?: boolean;
  onSave: (d: Draft) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));
  const hasOptions = d.input_type === "select" || d.input_type === "multiselect";
  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
      <label className="block">
        <span className="text-xs text-muted-foreground">Pregunta</span>
        <Input value={d.label} onChange={(e) => set("label", e.target.value)} className="h-10" autoFocus />
      </label>
      <label className="block">
        <span className="text-xs text-muted-foreground">Nombre en el PDF (opcional, para acortarlo)</span>
        <Input value={d.pdf_label} onChange={(e) => set("pdf_label", e.target.value)} className="h-10" />
      </label>
      <label className="block">
        <span className="text-xs text-muted-foreground">Tipo de respuesta</span>
        <select
          value={d.input_type}
          disabled={lockType}
          onChange={(e) => set("input_type", e.target.value as InputType)}
          className="h-10 w-full rounded-md border bg-card px-2 disabled:opacity-60"
        >
          {(TYPES_FOR[form].includes(d.input_type) ? TYPES_FOR[form] : [d.input_type, ...TYPES_FOR[form]]).map((t) => (
            <option key={t} value={t}>
              {INPUT_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
        {lockType && <span className="text-xs text-muted-foreground">El tipo de una pregunta original no se puede cambiar.</span>}
      </label>
      {hasOptions && (
        <label className="block">
          <span className="text-xs text-muted-foreground">Opciones (separadas por coma)</span>
          <Textarea value={d.options} onChange={(e) => set("options", e.target.value)} className="min-h-[60px]" />
        </label>
      )}
      <label className="block">
        <span className="text-xs text-muted-foreground">Nota de ayuda (opcional)</span>
        <Input value={d.help_text} onChange={(e) => set("help_text", e.target.value)} className="h-10" />
      </label>
      <label className="flex items-center gap-2">
        <Switch checked={d.required} onChange={(v) => set("required", v)} label="Obligatorio" /> Obligatorio
      </label>
      <div className="flex gap-2 pt-1">
        <Button
          size="sm"
          onClick={() => {
            if (!d.label.trim()) return toast.error("Ingresá el texto de la pregunta");
            if (hasOptions && !d.options.split(",").map((o) => o.trim()).filter(Boolean).length)
              return toast.error("Cargá al menos una opción");
            onSave(d);
          }}
        >
          Guardar
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}
