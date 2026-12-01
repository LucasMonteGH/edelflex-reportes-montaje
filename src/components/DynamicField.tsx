import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, Plus, Trash2, X } from "lucide-react";
import type { FormField, Photo } from "@/lib/types";
import { loadStaff } from "@/lib/config";
import { ChipMulti, ChipSingle, Field, YesNoToggle } from "./Controls";
import { ImageUploader, PhotoGrid } from "./ImageUploader";
import { Button, Input, Textarea } from "./ui";
import { formatDate, formatList } from "@/lib/utils";

export function DynamicField({
  field,
  value,
  onChange,
  error,
}: {
  field: FormField;
  value: unknown;
  onChange: (v: unknown) => void;
  error?: string;
}) {
  const f = field;
  const str = value == null ? "" : String(value);
  let control: React.ReactNode;
  switch (f.input_type) {
    case "textarea":
      control = <Textarea value={str} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "number":
      control = <Input type="number" inputMode="decimal" value={str} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "date":
      control = <Input type="date" value={str} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "email":
      control = <Input type="email" inputMode="email" autoComplete="email" value={str} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "tel":
      control = <Input type="tel" inputMode="tel" value={str} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "yesno":
      control = <YesNoToggle value={typeof value === "boolean" ? value : null} onChange={onChange} />;
      break;
    case "select":
      control = <ChipSingle value={str || null} onChange={onChange} options={f.options ?? []} />;
      break;
    case "multiselect":
      control = <ChipMulti value={Array.isArray(value) ? (value as string[]) : []} onChange={onChange} options={f.options ?? []} />;
      break;
    case "people":
      control = <PeoplePicker value={Array.isArray(value) ? (value as string[]) : []} onChange={onChange} />;
      break;
    case "images":
      control = <ImageUploader photos={Array.isArray(value) ? (value as Photo[]) : []} onChange={onChange} />;
      break;
    default:
      control = <Input value={str} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <Field label={f.label} required={f.required} error={error} help={f.help_text}>
      {control}
    </Field>
  );
}

/**
 * Personal Edelflex (catálogo de Ajustes) + nombres agregados a mano.
 * Desplegable compacto: cerrado muestra solo lo elegido; se contrae solo
 * al tocar o pasar a otra pregunta.
 */
function PeoplePicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [staff, setStaff] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [extra, setExtra] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadStaff()
      .then((s) => setStaff(s.filter((x) => x.active).map((x) => x.name)))
      .catch(() => setStaff([]));
  }, []);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  const toggle = (n: string) => onChange(value.includes(n) ? value.filter((v) => v !== n) : [...value, n]);
  const add = () => {
    const n = extra.trim();
    if (!n) return;
    if (!value.includes(n)) onChange([...value, n]);
    setExtra("");
  };
  const options = [...staff, ...value.filter((v) => !staff.includes(v))];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-12 w-full items-center gap-2 rounded-md border border-input bg-card px-3 py-2 text-left text-base transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
      >
        <span className={value.length ? "min-w-0 flex-1 break-words" : "min-w-0 flex-1 text-muted-foreground"}>
          {value.length ? formatList(value) : "Elegí quiénes trabajaron"}
        </span>
        {value.length > 1 && (
          <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground">{value.length}</span>
        )}
        <ChevronDown className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="mt-1 overflow-hidden rounded-md border bg-card shadow-sm">
          <ul className="divide-y">
            {options.length === 0 && (
              <li className="px-3 py-2 text-sm text-muted-foreground">No hay personal cargado en Ajustes.</li>
            )}
            {options.map((n) => {
              const on = value.includes(n);
              return (
                <li key={n}>
                  <button
                    type="button"
                    onClick={() => toggle(n)}
                    aria-pressed={on}
                    className={`flex min-h-12 w-full touch-manipulation select-none items-center gap-3 px-3 py-2 text-left text-[15px] leading-snug ${
                      on ? "bg-primary/5 font-semibold text-primary" : "bg-card text-foreground"
                    }`}
                  >
                    <span
                      aria-hidden
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2"
                      style={on ? { background: "#1e3a5f", borderColor: "#1e3a5f" } : { background: "#ffffff", borderColor: "#cbd5e1" }}
                    >
                      {on && <Check className="h-4 w-4 text-white" strokeWidth={3} />}
                    </span>
                    <span className="min-w-0 flex-1 break-words">{n}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex gap-2 border-t p-2">
            <Input
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add();
                }
              }}
              placeholder="Otro nombre (ej. contratista)"
              className="h-10 flex-1"
            />
            <Button variant="outline" className="h-10 shrink-0" onClick={add}>
              <Plus className="h-4 w-4" /> Agregar
            </Button>
          </div>
          <div className="border-t p-2">
            <Button className="w-full" onClick={() => setOpen(false)}>
              Listo
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Vista de solo lectura de una respuesta. */
export function AnswerView({ field, value }: { field: FormField; value: unknown }) {
  const f = field;
  const empty = <span className="text-muted-foreground">No informado</span>;
  if (f.input_type === "images") {
    const photos = Array.isArray(value) ? (value as Photo[]) : [];
    return photos.length ? <PhotoGrid photos={photos} /> : <span className="text-sm text-muted-foreground">Sin imágenes</span>;
  }
  if (f.input_type === "yesno") return <span>{value === true ? "Sí" : value === false ? "No" : "No informado"}</span>;
  if (f.input_type === "date") return value ? <span>{formatDate(value)}</span> : empty;
  if (Array.isArray(value)) return value.length ? <span>{formatList(value)}</span> : empty;
  if (value == null || String(value).trim() === "") return empty;
  return <span className="whitespace-pre-wrap">{String(value)}</span>;
}
