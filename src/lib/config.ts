import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { FormField, FormName } from "./types";

/** Preguntas configuradas (Ajustes → Formularios), ordenadas. */
export async function loadFields(form: FormName, onlyActive = true): Promise<FormField[]> {
  let q = supabase.from("form_fields").select("*").eq("form", form);
  if (onlyActive) q = q.eq("active", true);
  const { data, error } = await q.order("sort_order").order("created_at");
  if (error) throw error;
  return (data ?? []) as FormField[];
}

export function useFields(form: FormName) {
  const [fields, setFields] = useState<FormField[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadFields(form).then(setFields).catch((e) => setError(e.message ?? String(e)));
  }, [form]);
  return { fields, error };
}

export async function loadSettings(): Promise<Record<string, string>> {
  const { data, error } = await supabase.from("app_settings").select("key, value");
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((r: { key: string; value: string }) => [r.key, r.value]));
}

export async function saveSetting(key: string, value: string) {
  const { error } = await supabase
    .from("app_settings")
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw error;
}

export async function loadStaff(): Promise<{ id: string; name: string; active: boolean }[]> {
  const { data, error } = await supabase.from("staff").select("id, name, active").order("sort_order").order("name");
  if (error) throw error;
  return data ?? [];
}

/** Valor "vacío" según el tipo de pregunta (para validar obligatorios). */
export function isEmptyValue(f: FormField, v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (f.input_type === "yesno") return typeof v !== "boolean";
  if (f.input_type === "blocks") {
    const arr = Array.isArray(v) ? (v as { title?: string; text?: string; photos?: unknown[] }[]) : [];
    return !arr.some((b) => (b.text ?? "").trim() || (b.title ?? "").trim() || (b.photos ?? []).length);
  }
  if (Array.isArray(v)) return v.length === 0;
  return String(v).trim() === "";
}

export function validate(fields: FormField[], answers: Record<string, unknown>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const v = answers[f.field_key];
    if (f.required && isEmptyValue(f, v)) errors[f.field_key] = "Campo obligatorio";
    else if (f.input_type === "email" && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim()))
      errors[f.field_key] = "Email inválido";
  }
  return errors;
}
