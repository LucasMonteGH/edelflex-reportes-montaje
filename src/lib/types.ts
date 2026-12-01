export type InputType =
  | "text" | "textarea" | "number" | "date" | "email" | "tel" | "yesno"
  | "select" | "multiselect" | "people" | "images";

export type FormName = "proyecto" | "reporte";

export type FormField = {
  id: string;
  form: FormName;
  field_key: string;
  label: string;
  pdf_label: string | null;
  input_type: InputType;
  required: boolean;
  active: boolean;
  sort_order: number;
  options: string[] | null;
  help_text: string | null;
  builtin: boolean;
};

/** Foto: `url` es un dataURL mientras no se subió; al guardarse tiene `path` y URL pública. */
export type Photo = { id: string; url: string; path?: string };


export type Answers = Record<string, unknown>;

export type Project = {
  id: string;
  data: Answers;
  status: "activo" | "cerrado";
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type Conformity = "muy_conforme" | "conforme" | "poco_conforme" | "no_conforme";

export const CONFORMITY_OPTIONS: { value: Conformity; label: string; color: string }[] = [
  { value: "muy_conforme", label: "Muy conforme", color: "#16a34a" },
  { value: "conforme", label: "Conforme", color: "#1e3a5f" },
  { value: "poco_conforme", label: "Poco conforme", color: "#d97706" },
  { value: "no_conforme", label: "No conforme", color: "#dc2626" },
];

export type Montaje = "mecanico" | "electrico" | "pem";

export const MONTAJES: { value: Montaje; label: string }[] = [
  { value: "mecanico", label: "Montaje mecánico" },
  { value: "electrico", label: "Montaje eléctrico" },
  { value: "pem", label: "Puesta en marcha (PEM)" },
];
export const montajeLabel = (m: string) => MONTAJES.find((x) => x.value === m)?.label ?? m;
export const montajeOrder = (m: string) => MONTAJES.findIndex((x) => x.value === m);

/** El DÍA de un proyecto: un único N° RDM que junta todas las cargas. */
export type DailyReport = {
  id: string;
  project_id: string;
  report_number: string;
  report_date: string;
  /** anulado = se quedó sin cargas (se movieron o borraron); el número no se reutiliza. */
  status: "activo" | "anulado";
  void_reason: string | null;
  pdf_url: string | null;
  email_status: "pendiente" | "enviado" | "error";
  email_sent_at: string | null;
  email_error: string | null;
  created_at: string;
  updated_at: string;
};

/** Una CARGA hecha desde un dispositivo (firma y conformidad opcionales). */
export type ReportPart = {
  id: string;
  day_id: string;
  conformity: Conformity | null;
  client_comment: string | null;
  client_signature_url: string | null;
  client_signature_name: string | null;
  edelflex_signature_url: string | null;
  edelflex_signature_name: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Un MONTAJE de una carga, con sus respuestas (operarios, tareas, fotos, …). */
export type ReportSection = {
  id: string;
  part_id: string;
  day_id: string;
  montaje: Montaje;
  data: Answers;
  created_at: string;
  updated_at: string;
};

export const hasSignatures = (p: ReportPart) =>
  !!(p.client_signature_url || p.edelflex_signature_url || p.conformity || p.client_comment?.trim());
