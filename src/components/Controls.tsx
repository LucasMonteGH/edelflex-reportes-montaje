import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function YesNoToggle({ value, onChange }: { value: boolean | null | undefined; onChange: (v: boolean) => void }) {
  const style = (active: boolean, c: string) =>
    active ? { background: c, borderColor: c, color: "white" } : { background: "white", borderColor: c, color: c };
  const cls = (active: boolean) =>
    cn("min-h-[52px] rounded-lg border-2 px-4 text-base font-bold transition-all", active && "shadow");
  return (
    <div className="grid w-full grid-cols-2 gap-2">
      <button type="button" onClick={() => onChange(true)} className={cls(value === true)} style={style(value === true, "#16a34a")}>
        Sí
      </button>
      <button type="button" onClick={() => onChange(false)} className={cls(value === false)} style={style(value === false, "#dc2626")}>
        No
      </button>
    </div>
  );
}

export function ChipMulti({
  value,
  onChange,
  options,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  options: readonly string[];
}) {
  const toggle = (o: string) => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o]);
  return (
    <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3">
      {options.map((o) => {
        const active = value.includes(o);
        return (
          <button
            type="button"
            key={o}
            onClick={() => toggle(o)}
            className={cn(
              "min-h-[48px] rounded-lg border-2 px-3 text-sm font-semibold transition-all",
              active
                ? "border-primary bg-primary text-primary-foreground shadow"
                : "border-border bg-white text-foreground hover:border-primary/50",
            )}
          >
            {o}
          </button>
        );
      })}
    </div>
  );
}

export function ChipSingle({
  value,
  onChange,
  options,
}: {
  value: string | null;
  onChange: (v: string) => void;
  options: readonly string[];
}) {
  return (
    <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3">
      {options.map((o) => (
        <button
          type="button"
          key={o}
          onClick={() => onChange(o)}
          className={cn(
            "min-h-[48px] rounded-lg border-2 px-3 text-sm font-semibold transition-all",
            value === o
              ? "border-primary bg-primary text-primary-foreground shadow"
              : "border-border bg-white text-foreground hover:border-primary/50",
          )}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

export function Field({
  label,
  required,
  error,
  help,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  help?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium">
        {label}
        {required && <span className="ml-1 text-destructive">*</span>}
      </label>
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
      {children}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
