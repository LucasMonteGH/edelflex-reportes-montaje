// Lógica pura del dictado (sin red ni base): tipos del contrato y validación
// de lo que devuelve la IA. Se puede portar tal cual a otro backend.
// ------------------------------------------------------------------ tipos
export type FieldDef = { key: string; label: string; type: string; required: boolean; options?: string[] };
export type Context = {
  projectLabel?: string;
  montaje?: string; // "" si todavía no se eligió
  montajesDisponibles?: string[];
  fields: FieldDef[];
  values: Record<string, unknown>;
  staff: string[];
  history?: { transcript: string; reply: string }[];
};
export type OutField = {
  key: string;
  status: "completado" | "no_mencionado" | "revisar";
  kind: "nuevo" | "correccion";
  value: unknown;
  note?: string;
};
export type VoiceResult = {
  transcript: string;
  fields: OutField[];
  missing: { key: string; label: string; question: string }[];
  spoken_reply: string;
};

export const MONTAJE_LABEL: Record<string, string> = {
  mecanico: "Montaje mecánico",
  electrico: "Montaje eléctrico",
  pem: "Puesta en marcha (PEM)",
};

// ------------------------------------------------------------------ validación
export const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Busca a quién de la lista de personal se refiere un nombre dicho. */
export function matchStaff(name: string, staff: string[]): { match?: string; ambiguous?: string[] } {
  const exact = staff.find((s) => norm(s) === norm(name));
  if (exact) return { match: exact };
  const tokens = norm(name).split(" ").filter((t) => t.length > 1);
  if (!tokens.length) return {};
  const cands = staff.filter((s) => {
    const st = norm(s).split(" ");
    return tokens.every((t) => st.includes(t));
  });
  if (cands.length === 1) return { match: cands[0] };
  if (cands.length > 1) return { ambiguous: cands };
  return {};
}

export const isEmpty = (v: unknown) =>
  v === null || v === undefined || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && v.length === 0);

export function validate(raw: any, ctx: Context, transcript: string): VoiceResult {
  const defs = new Map<string, FieldDef>([
    ["_montaje", { key: "_montaje", label: "Tipo de montaje", type: "select", required: true, options: ctx.montajesDisponibles ?? [] }],
    ...ctx.fields.map((f) => [f.key, f] as [string, FieldDef]),
  ]);
  const out: OutField[] = [];
  const seen = new Set<string>();
  for (const f of Array.isArray(raw?.fields) ? raw.fields : []) {
    const def = defs.get(String(f?.key ?? ""));
    if (!def || seen.has(def.key) || def.type === "images") continue;
    seen.add(def.key);
    let status: OutField["status"] = ["completado", "no_mencionado", "revisar"].includes(f.status) ? f.status : "revisar";
    const kind: OutField["kind"] = f.kind === "correccion" ? "correccion" : "nuevo";
    let note: string | undefined = f.note ? String(f.note).slice(0, 300) : undefined;
    let value: unknown = null;
    if (status === "no_mencionado") {
      out.push({ key: def.key, status, kind, value: null });
      continue;
    }
    switch (def.type) {
      case "textarea":
      case "text":
      case "email":
      case "tel": {
        const t = typeof f.value_text === "string" ? f.value_text.trim() : "";
        value = t || null;
        break;
      }
      case "number": {
        const n = typeof f.value_number === "number" ? f.value_number : parseFloat(String(f.value_text ?? "").replace(",", "."));
        if (Number.isFinite(n)) value = String(n);
        else if (f.value_text) {
          value = String(f.value_text);
          status = "revisar";
          note = note ?? "No es un número válido";
        }
        break;
      }
      case "yesno":
        value = typeof f.value_bool === "boolean" ? f.value_bool : null;
        break;
      case "date": {
        const t = String(f.value_text ?? "");
        value = /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
        if (t && !value) {
          status = "revisar";
          note = note ?? `Fecha no reconocida: ${t}`;
        }
        break;
      }
      case "select": {
        const t = String(f.value_text ?? f.value_list?.[0] ?? "").trim();
        const opt = (def.options ?? []).find((o) => norm(o) === norm(t));
        if (opt) value = opt;
        else if (t) {
          status = "revisar";
          note = note ?? `"${t}" no es una opción válida`;
        }
        break;
      }
      case "multiselect": {
        const list: string[] = Array.isArray(f.value_list) ? f.value_list : f.value_text ? [String(f.value_text)] : [];
        const ok = list.map((t) => (def.options ?? []).find((o) => norm(o) === norm(t))).filter(Boolean) as string[];
        if (ok.length < list.length) {
          status = "revisar";
          note = note ?? "Alguna opción dictada no está en la lista";
        }
        value = ok.length ? ok : null;
        break;
      }
      case "people": {
        const list: string[] = Array.isArray(f.value_list) ? f.value_list : f.value_text ? String(f.value_text).split(/,| y /) : [];
        const names: string[] = [];
        const problems: string[] = [];
        for (const n of list.map((x) => x.trim()).filter(Boolean)) {
          const m = matchStaff(n, ctx.staff);
          if (m.match) names.push(m.match);
          else if (m.ambiguous) problems.push(`"${n}" puede ser ${m.ambiguous.join(" o ")}`);
          else {
            names.push(n);
            problems.push(`"${n}" no está en la lista de personal`);
          }
        }
        value = names.length ? [...new Set(names)] : null;
        if (problems.length) {
          status = "revisar";
          note = problems.join("; ");
        }
        break;
      }
      default:
        value = f.value_text ?? null;
    }
    if (isEmpty(value) && status === "completado") status = "no_mencionado";
    out.push({ key: def.key, status, kind, value: isEmpty(value) ? null : value, ...(note ? { note } : {}) });
  }

  // Faltantes: obligatorios que siguen vacíos (con lo actual + lo completado).
  const after: Record<string, unknown> = { _montaje: ctx.montaje || null, ...ctx.values };
  // Lo que hay que revisar ya se dijo: no se vuelve a preguntar como faltante.
  for (const f of out) if (f.status !== "no_mencionado" && !isEmpty(f.value)) after[f.key] = f.value;
  const questions = new Map<string, string>(
    (Array.isArray(raw?.missing) ? raw.missing : []).map((m: any) => [String(m?.key ?? ""), String(m?.question ?? "")]),
  );
  const missing = [...defs.values()]
    .filter((d) => d.required && d.type !== "images" && isEmpty(after[d.key]))
    .map((d) => ({ key: d.key, label: d.label, question: questions.get(d.key) || `Falta: ${d.label}.` }));

  let spoken = typeof raw?.spoken_reply === "string" ? raw.spoken_reply.trim() : "";
  if (!spoken)
    spoken = missing.length
      ? `Listo. Me falta: ${missing.map((m) => m.label.toLowerCase()).join(", ")}.`
      : "Listo, completé el reporte. Revisalo y guardalo.";
  return { transcript, fields: out, missing, spoken_reply: spoken.slice(0, 600) };
}

