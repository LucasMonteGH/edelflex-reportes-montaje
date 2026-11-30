import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import type { Block, FormField, Photo } from "@/lib/types";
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
    case "blocks":
      control = <BlocksEditor value={Array.isArray(value) ? (value as Block[]) : []} onChange={onChange} />;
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

/** Personal Edelflex (catálogo de Ajustes) + nombres agregados a mano. */
function PeoplePicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [staff, setStaff] = useState<string[]>([]);
  const [extra, setExtra] = useState("");
  useEffect(() => {
    loadStaff()
      .then((s) => setStaff(s.filter((x) => x.active).map((x) => x.name)))
      .catch(() => setStaff([]));
  }, []);
  const others = value.filter((v) => !staff.includes(v));
  const add = () => {
    const n = extra.trim();
    if (!n) return;
    if (!value.includes(n)) onChange([...value, n]);
    setExtra("");
  };
  return (
    <div className="space-y-2">
      {staff.length > 0 && <ChipMulti value={value} onChange={onChange} options={staff} />}
      {others.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {others.map((o) => (
            <span key={o} className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground">
              {o}
              <button type="button" aria-label={`Quitar ${o}`} onClick={() => onChange(value.filter((v) => v !== o))}>
                <X className="h-4 w-4" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Input
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={staff.length ? "Otro nombre o equipo (ej. Contratista X)" : "Nombre o iniciales"}
        />
        <Button variant="outline" className="h-12" onClick={add}>
          <Plus className="h-4 w-4" /> Agregar
        </Button>
      </div>
    </div>
  );
}

/** Grupos de texto + fotos (ej. "Montaje mecánico", "Montaje electroneumático"). */
function BlocksEditor({ value, onChange }: { value: Block[]; onChange: (v: Block[]) => void }) {
  const blocks = value.length ? value : [];
  const update = (id: string, patch: Partial<Block>) => onChange(blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= blocks.length) return;
    const next = [...blocks];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next);
  };
  const remove = (b: Block) => {
    const hasContent = b.text.trim() || b.title.trim() || b.photos.length;
    if (hasContent && !window.confirm(`¿Eliminar el grupo "${b.title || "sin título"}" con su texto y fotos?`)) return;
    onChange(blocks.filter((x) => x.id !== b.id));
  };
  const add = () => onChange([...blocks, { id: crypto.randomUUID(), title: "", text: "", photos: [] }]);

  useEffect(() => {
    if (value.length === 0) add();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-3">
      {blocks.map((b, i) => (
        <div key={b.id} className="rounded-lg border-2 border-primary/15 bg-secondary/40 p-3">
          <div className="mb-2 flex items-center gap-1">
            <span className="text-xs font-bold uppercase tracking-wide text-primary">Grupo {i + 1}</span>
            <div className="ml-auto flex items-center">
              <Button size="icon" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Subir grupo">
                <ArrowUp className="h-4 w-4" />
              </Button>
              <Button size="icon" variant="ghost" disabled={i === blocks.length - 1} onClick={() => move(i, 1)} aria-label="Bajar grupo">
                <ArrowDown className="h-4 w-4" />
              </Button>
              <Button size="icon" variant="ghost" onClick={() => remove(b)} aria-label="Eliminar grupo">
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </div>
          </div>
          <div className="space-y-2">
            <Input value={b.title} onChange={(e) => update(b.id, { title: e.target.value })} placeholder="Título (ej. Montaje mecánico)" className="font-semibold" />
            <Textarea value={b.text} onChange={(e) => update(b.id, { text: e.target.value })} placeholder="Descripción de las tareas realizadas" />
            <ImageUploader photos={b.photos} onChange={(photos) => update(b.id, { photos })} />
          </div>
        </div>
      ))}
      <Button variant="outline" className="h-12 w-full border-dashed" onClick={add}>
        <Plus className="h-4 w-4" /> Agregar grupo de texto e imágenes
      </Button>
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
  if (f.input_type === "blocks") {
    const blocks = (Array.isArray(value) ? (value as Block[]) : []).filter((b) => b.title || b.text || b.photos?.length);
    if (!blocks.length) return empty;
    return (
      <div className="space-y-4">
        {blocks.map((b) => (
          <div key={b.id} className="space-y-2">
            {b.title && <div className="font-semibold text-primary">{b.title}</div>}
            {b.text && <p className="whitespace-pre-wrap text-sm">{b.text}</p>}
            <PhotoGrid photos={b.photos ?? []} />
          </div>
        ))}
      </div>
    );
  }
  if (f.input_type === "yesno") return <span>{value === true ? "Sí" : value === false ? "No" : "No informado"}</span>;
  if (f.input_type === "date") return value ? <span>{formatDate(value)}</span> : empty;
  if (Array.isArray(value)) return value.length ? <span>{formatList(value)}</span> : empty;
  if (value == null || String(value).trim() === "") return empty;
  return <span className="whitespace-pre-wrap">{String(value)}</span>;
}
