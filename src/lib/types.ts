export type InputType =
  | "text" | "textarea" | "number" | "date" | "email" | "tel" | "yesno"
  | "select" | "multiselect" | "people" | "blocks" | "images";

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

/** Grupo de texto + fotos (ej. "Montaje mecánico"). */
export type Block = { id: string; title: string; text: string; photos: Photo[] };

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

export type DailyReport = {
  id: string;
  project_id: string;
  report_number: string;
  report_date: string;
  data: Answers;
  conformity: Conformity | null;
  client_comment: string | null;
  client_absent: boolean;
  client_signature_url: string | null;
  client_signature_name: string | null;
  edelflex_signature_url: string | null;
  edelflex_signature_name: string | null;
  pdf_url: string | null;
  email_status: "pendiente" | "enviado" | "error";
  email_sent_at: string | null;
  email_error: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
