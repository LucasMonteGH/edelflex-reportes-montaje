/**
 * PDF del Reporte Diario de Montaje (RDM).
 * Mismo formato que la planilla RDS (F-AR-OP-ST-001): encabezado de 3
 * columnas con logo, barras de sección grises, filas con bordes y pie
 * "Edelflex · código · número · Página N de M".
 */
import { jsPDF } from "jspdf";
import type { Block, DailyReport, FormField, Photo, Project } from "./types";
import { CONFORMITY_OPTIONS } from "./types";
import { formatDate, formatList } from "./utils";

type RGB = [number, number, number];
const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 12;
const CONTENT_W = PAGE_W - MARGIN * 2;
const CONTENT_BOTTOM = PAGE_H - MARGIN;
const BLACK: RGB = [25, 25, 25];
const MUTED: RGB = [95, 95, 95];
const LIGHT_GREY: RGB = [225, 225, 225];
const SUB_GREY: RGB = [242, 242, 242];
const LABEL_COL_W = 38;

type Img = { data: string; width: number; height: number };
type Cell = { label: string; value: string };

// ------------------------------------------------------------- imágenes
async function toImg(src: string, maxW: number, maxH: number, quality: number): Promise<Img | null> {
  try {
    let dataUrl = src;
    if (!src.startsWith("data:")) {
      const res = await fetch(src, { mode: "cors", cache: "no-cache" });
      if (!res.ok) return null;
      const blob = await res.blob();
      dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as string);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });
    }
    const img: HTMLImageElement = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("img"));
      i.src = dataUrl;
    });
    const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return { data: canvas.toDataURL("image/jpeg", quality), width: w, height: h };
  } catch (e) {
    console.warn("[pdf] no se pudo cargar la imagen", e);
    return null;
  }
}
const loadPhoto = (src: string) => toImg(src, 1200, 900, 0.6);
const loadSignature = (src: string) => toImg(src, 600, 600, 0.85);

// ------------------------------------------------------------- helpers
function color(pdf: jsPDF, type: "text" | "fill" | "draw", c: RGB) {
  if (type === "text") pdf.setTextColor(...c);
  else if (type === "fill") pdf.setFillColor(...c);
  else pdf.setDrawColor(...c);
}
/** Helvetica estándar no tiene algunos signos tipográficos: se normalizan. */
function clean(s: string): string {
  return s.replace(/[–—]/g, "-").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, "...");
}
function split(pdf: jsPDF, value: string, width: number): string[] {
  const r = pdf.splitTextToSize(clean(value), width) as string[];
  return r.length ? r : [""];
}
function newPage(pdf: jsPDF): number {
  pdf.addPage();
  return MARGIN;
}
const txt = (v: unknown) => (v === null || v === undefined || String(v).trim() === "" ? "No informado" : String(v));

function section(pdf: jsPDF, title: string, y: number, minNext = 6.5): number {
  const h = 7;
  if (y + h + minNext > CONTENT_BOTTOM) y = newPage(pdf);
  color(pdf, "draw", BLACK);
  color(pdf, "fill", LIGHT_GREY);
  pdf.setLineWidth(0.25);
  pdf.rect(MARGIN, y, CONTENT_W, h, "FD");
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8.5);
  color(pdf, "text", BLACK);
  pdf.text(clean(title.toUpperCase()), PAGE_W / 2, y + 4.8, { align: "center", maxWidth: CONTENT_W - 4 });
  return y + h;
}

function subTitle(pdf: jsPDF, title: string, y: number, minNext = 10): number {
  const h = 6.5;
  if (y + h + minNext > CONTENT_BOTTOM) y = newPage(pdf);
  color(pdf, "draw", BLACK);
  color(pdf, "fill", SUB_GREY);
  pdf.setLineWidth(0.2);
  pdf.rect(MARGIN, y, CONTENT_W, h, "FD");
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8);
  color(pdf, "text", BLACK);
  pdf.text(clean(title), MARGIN + 1.5, y + 4.4, { maxWidth: CONTENT_W - 3 });
  return y + h;
}

function pairRows(pdf: jsPDF, rows: [Cell | null, Cell | null][], startY: number): number {
  let y = startY;
  const halfW = CONTENT_W / 2;
  const valueW = halfW - LABEL_COL_W;
  const lineH = 3.6;
  const pad = 2;
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.4);
  for (const row of rows) {
    pdf.setFont("helvetica", "normal");
    const values = row.map((c) => (c ? split(pdf, c.value, valueW - 3) : []));
    const offsets = [0, 0];
    let cont = false;
    do {
      pdf.setFont("helvetica", "bold");
      const labels = row.map((c) => (c ? split(pdf, cont ? `${c.label} (cont.)` : c.label, LABEL_COL_W - 3) : []));
      const avail = Math.floor((CONTENT_BOTTOM - y - pad * 2) / lineH);
      const chunks = values.map((l, i) => l.slice(offsets[i], offsets[i]! + Math.max(0, avail)));
      const lines = Math.max(1, ...labels.map((l) => l.length), ...chunks.map((l) => l.length));
      const rowH = Math.max(6.5, pad * 2 + lines * lineH);
      if (avail < Math.max(1, ...labels.map((l) => l.length)) || y + rowH > CONTENT_BOTTOM) {
        y = newPage(pdf);
        continue;
      }
      color(pdf, "draw", BLACK);
      pdf.setLineWidth(0.2);
      pdf.rect(MARGIN, y, CONTENT_W, rowH);
      pdf.line(MARGIN + halfW, y, MARGIN + halfW, y + rowH);
      for (let s = 0; s < 2; s++) {
        const x = MARGIN + s * halfW;
        pdf.line(x + LABEL_COL_W, y, x + LABEL_COL_W, y + rowH);
        if (!row[s]) continue;
        color(pdf, "text", BLACK);
        pdf.setFont("helvetica", "bold");
        pdf.text(labels[s]!, x + 1.5, y + pad + 2.7);
        pdf.setFont("helvetica", "normal");
        pdf.text(chunks[s]!, x + LABEL_COL_W + 1.5, y + pad + 2.7);
        offsets[s]! += chunks[s]!.length;
      }
      y += rowH;
      cont = true;
    } while (values.some((l, i) => offsets[i]! < l.length));
  }
  return y;
}

function fullRow(pdf: jsPDF, label: string, value: string, startY: number): number {
  let y = startY;
  const valueW = CONTENT_W - LABEL_COL_W;
  const lineH = 3.8;
  const pad = 2;
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.6);
  const lines = split(pdf, value, valueW - 3);
  let off = 0;
  let cont = false;
  do {
    pdf.setFont("helvetica", "bold");
    const lab = split(pdf, cont ? `${label} (cont.)` : label, LABEL_COL_W - 3);
    pdf.setFont("helvetica", "normal");
    const avail = Math.floor((CONTENT_BOTTOM - y - pad * 2) / lineH);
    const chunk = lines.slice(off, off + Math.max(0, avail));
    const rowH = Math.max(6.5, pad * 2 + Math.max(lab.length, chunk.length, 1) * lineH);
    if (avail < Math.max(1, lab.length) || y + rowH > CONTENT_BOTTOM) {
      y = newPage(pdf);
      continue;
    }
    color(pdf, "draw", BLACK);
    pdf.setLineWidth(0.2);
    pdf.rect(MARGIN, y, CONTENT_W, rowH);
    pdf.line(MARGIN + LABEL_COL_W, y, MARGIN + LABEL_COL_W, y + rowH);
    color(pdf, "text", BLACK);
    pdf.setFont("helvetica", "bold");
    pdf.text(lab, MARGIN + 1.5, y + pad + 2.8);
    pdf.setFont("helvetica", "normal");
    pdf.text(chunk, MARGIN + LABEL_COL_W + 1.5, y + pad + 2.8);
    off += chunk.length;
    y += rowH;
    cont = true;
  } while (off < lines.length);
  return y;
}

function textBlock(pdf: jsPDF, value: string, startY: number, minHeight = 10): number {
  let y = startY;
  const lineH = 3.8;
  const pad = 2;
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.6);
  const lines = split(pdf, value, CONTENT_W - 5);
  let off = 0;
  do {
    const avail = Math.floor((CONTENT_BOTTOM - y - pad * 2) / lineH);
    const chunk = lines.slice(off, off + Math.max(0, avail));
    const rowH = Math.max(off === 0 ? minHeight : 6.5, pad * 2 + Math.max(chunk.length, 1) * lineH);
    if (avail < 1 || y + rowH > CONTENT_BOTTOM) {
      y = newPage(pdf);
      continue;
    }
    color(pdf, "draw", BLACK);
    pdf.setLineWidth(0.2);
    pdf.rect(MARGIN, y, CONTENT_W, rowH);
    color(pdf, "text", BLACK);
    pdf.text(chunk, MARGIN + 1.5, y + pad + 2.8);
    off += chunk.length;
    y += rowH;
  } while (off < lines.length);
  return y;
}

/** Grilla de fotos de 3 columnas dentro de filas con borde (nunca cruza el pie). */
async function photoGrid(pdf: jsPDF, photos: Photo[], startY: number): Promise<number> {
  let y = startY;
  const cols = 3;
  const pad = 2.5;
  const gap = 2.5;
  const cellW = (CONTENT_W - pad * 2 - gap * (cols - 1)) / cols;
  const cellH = 48;
  const rowH = cellH + pad * 2;
  for (let i = 0; i < photos.length; i += cols) {
    if (y + rowH > CONTENT_BOTTOM) y = newPage(pdf);
    color(pdf, "draw", BLACK);
    pdf.setLineWidth(0.2);
    pdf.rect(MARGIN, y, CONTENT_W, rowH);
    const row = photos.slice(i, i + cols);
    const imgs = await Promise.all(row.map((p) => loadPhoto(p.url)));
    imgs.forEach((img, j) => {
      const x = MARGIN + pad + j * (cellW + gap);
      if (!img) {
        color(pdf, "draw", MUTED);
        pdf.rect(x, y + pad, cellW, cellH);
        pdf.setFontSize(7);
        color(pdf, "text", MUTED);
        pdf.text("Imagen no disponible", x + cellW / 2, y + pad + cellH / 2, { align: "center" });
        return;
      }
      const s = Math.min(cellW / img.width, cellH / img.height);
      const w = img.width * s;
      const h = img.height * s;
      pdf.addImage(img.data, "JPEG", x + (cellW - w) / 2, y + pad + (cellH - h) / 2, w, h);
    });
    y += rowH;
  }
  return y;
}

// ------------------------------------------------------------- formato
function shortValue(f: FormField, v: unknown): string {
  if (f.input_type === "yesno") return v === true ? "Sí" : v === false ? "No" : "No informado";
  if (f.input_type === "date") return v ? formatDate(v) : "No informado";
  if (Array.isArray(v)) return formatList(v) || "No informado";
  return txt(v);
}
const isLong = (f: FormField) => ["textarea", "blocks", "images"].includes(f.input_type);
const pdfLabel = (f: FormField) => f.pdf_label?.trim() || f.label;

export type PdfInput = {
  report: Pick<DailyReport, "report_number" | "report_date" | "data" | "conformity" | "client_comment" | "client_absent" | "client_signature_url" | "client_signature_name" | "edelflex_signature_url" | "edelflex_signature_name">;
  project: Pick<Project, "data">;
  projectFields: FormField[];
  reportFields: FormField[];
  settings: Record<string, string>;
};

function fillTemplate(t: string, data: Record<string, unknown>): string {
  return t.replace(/\{(\w+)\}/g, (_, k: string) => String(data[k] ?? "").trim());
}

export async function generateRdmPdf(input: PdfInput): Promise<Blob> {
  const { report, project, projectFields, reportFields, settings } = input;
  const p = project.data ?? {};
  const d = report.data ?? {};
  const pdf = new jsPDF({ orientation: "p", unit: "mm", format: "a4", compress: true });
  const formCode = settings.pdf_form_code?.trim() ?? "";

  // ---- encabezado
  let y = MARGIN;
  {
    const height = 29;
    const leftW = 48;
    const midW = 82;
    const rightW = CONTENT_W - leftW - midW;
    const midX = MARGIN + leftW;
    const rightX = midX + midW;
    color(pdf, "draw", BLACK);
    pdf.setLineWidth(0.25);
    pdf.rect(MARGIN, y, CONTENT_W, height);
    pdf.line(midX, y, midX, y + height);
    pdf.line(rightX, y, rightX, y + height);
    const logo = await toImg("/edelflex-logo.png", 800, 400, 0.92);
    if (logo) {
      const s = Math.min((leftW - 7) / logo.width, (height - 9) / logo.height);
      const w = logo.width * s;
      const h = logo.height * s;
      pdf.addImage(logo.data, "JPEG", MARGIN + (leftW - w) / 2, y + (height - h) / 2, w, h);
    }
    const titles = [
      settings.pdf_title_1 || "SISTEMA DE GESTIÓN DE LA CALIDAD",
      settings.pdf_title_2 || "REPORTE DE MONTAJE",
      fillTemplate(settings.pdf_title_3 ?? "{proyecto}", p) || "REPORTE DIARIO",
    ].map((t) => clean(t.toUpperCase()));
    const rowH = height / 3;
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8.5);
    color(pdf, "text", BLACK);
    titles.forEach((t, i) => {
      if (i > 0) pdf.line(midX, y + i * rowH, rightX, y + i * rowH);
      pdf.text(t, midX + midW / 2, y + i * rowH + 6, { align: "center", maxWidth: midW - 4 });
    });
    pdf.setFontSize(6.8);
    pdf.setFont("helvetica", "normal");
    pdf.text(`Formulario ${formCode}`, rightX + 2, y + 4.5, { maxWidth: rightW - 4 });
    pdf.text(`Última revisión ${settings.pdf_revision_date?.trim() ?? ""}`, rightX + 2, y + 9, { maxWidth: rightW - 4 });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.text(`N° RDM: ${report.report_number}`, rightX + 2, y + 17, { maxWidth: rightW - 4 });
    pdf.setFont("helvetica", "normal");
    pdf.text(`Fecha: ${formatDate(report.report_date)}`, rightX + 2, y + 23, { maxWidth: rightW - 4 });
    y += height;
  }

  // ---- información general (proyecto + datos cortos del reporte)
  const shortCells: Cell[] = [];
  const longProject: FormField[] = [];
  for (const f of projectFields) {
    if (isLong(f)) longProject.push(f);
    else shortCells.push({ label: pdfLabel(f), value: shortValue(f, p[f.field_key]) });
  }
  const reportShort = reportFields.filter((f) => !isLong(f));
  const fullWidthKeys = new Set(["people", "multiselect"]);
  const reportPairs = reportShort.filter((f) => !fullWidthKeys.has(f.input_type));
  const reportFull = reportShort.filter((f) => fullWidthKeys.has(f.input_type));
  for (const f of reportPairs) {
    const v = f.field_key === "fecha" ? report.report_date : d[f.field_key];
    shortCells.push({ label: pdfLabel(f), value: shortValue(f, v) });
  }
  y = section(pdf, "Información general", y);
  const rows: [Cell | null, Cell | null][] = [];
  for (let i = 0; i < shortCells.length; i += 2) rows.push([shortCells[i]!, shortCells[i + 1] ?? null]);
  y = pairRows(pdf, rows, y);
  for (const f of reportFull) y = fullRow(pdf, pdfLabel(f), shortValue(f, d[f.field_key]), y);
  for (const f of longProject) y = fullRow(pdf, pdfLabel(f), txt(p[f.field_key]), y);

  // ---- secciones largas del reporte, en el orden configurado
  for (const f of reportFields.filter(isLong)) {
    const v = d[f.field_key];
    if (f.input_type === "textarea") {
      y = section(pdf, pdfLabel(f), y, 12);
      y = textBlock(pdf, txt(v), y, 14);
    } else if (f.input_type === "images") {
      const photos = (Array.isArray(v) ? v : []) as Photo[];
      if (!photos.length) continue;
      y = section(pdf, pdfLabel(f), y, 53);
      y = await photoGrid(pdf, photos, y);
    } else if (f.input_type === "blocks") {
      const blocks = ((Array.isArray(v) ? v : []) as Block[]).filter(
        (b) => b.title?.trim() || b.text?.trim() || b.photos?.length,
      );
      y = section(pdf, pdfLabel(f), y, 14);
      if (!blocks.length) {
        y = textBlock(pdf, "No informado", y);
        continue;
      }
      for (const b of blocks) {
        if (b.title?.trim()) y = subTitle(pdf, b.title.trim(), y, b.text?.trim() ? 10 : 53);
        if (b.text?.trim()) y = textBlock(pdf, b.text.trim(), y, 8);
        if (b.photos?.length) y = await photoGrid(pdf, b.photos, y);
      }
    }
  }

  // ---- conformidad del cliente
  y = section(pdf, "Conformidad del cliente", y, 20);
  {
    const h = 9;
    if (y + h > CONTENT_BOTTOM) y = newPage(pdf);
    const cw = CONTENT_W / CONFORMITY_OPTIONS.length;
    color(pdf, "draw", BLACK);
    pdf.setLineWidth(0.2);
    pdf.rect(MARGIN, y, CONTENT_W, h);
    CONFORMITY_OPTIONS.forEach((o, i) => {
      const x = MARGIN + i * cw;
      if (i > 0) pdf.line(x, y, x, y + h);
      const box = 3.4;
      const bx = x + 4;
      const by = y + (h - box) / 2;
      pdf.rect(bx, by, box, box);
      if (!report.client_absent && report.conformity === o.value) {
        pdf.setLineWidth(0.45);
        pdf.line(bx + 0.6, by + 0.6, bx + box - 0.6, by + box - 0.6);
        pdf.line(bx + box - 0.6, by + 0.6, bx + 0.6, by + box - 0.6);
        pdf.setLineWidth(0.2);
      }
      pdf.setFont("helvetica", report.conformity === o.value && !report.client_absent ? "bold" : "normal");
      pdf.setFontSize(7.6);
      color(pdf, "text", BLACK);
      pdf.text(o.label.toUpperCase(), bx + box + 2, y + h / 2 + 1.2);
    });
    y += h;
  }
  y = fullRow(
    pdf,
    "Comentarios del cliente",
    report.client_absent ? "Cliente no presente" : txt(report.client_comment),
    y,
  );

  // ---- firmas
  y = section(pdf, "Firmas", y, 48);
  {
    const sigH = 36;
    const labH = 8;
    if (y + sigH + labH > CONTENT_BOTTOM) {
      y = newPage(pdf);
      y = section(pdf, "Firmas", y, 48);
    }
    const halfW = CONTENT_W / 2;
    color(pdf, "draw", BLACK);
    pdf.setLineWidth(0.2);
    pdf.rect(MARGIN, y, CONTENT_W, sigH + labH);
    pdf.line(MARGIN + halfW, y, MARGIN + halfW, y + sigH + labH);
    pdf.line(MARGIN, y + sigH, MARGIN + CONTENT_W, y + sigH);
    const sigs = await Promise.all([
      report.client_absent || !report.client_signature_url ? null : loadSignature(report.client_signature_url),
      report.edelflex_signature_url ? loadSignature(report.edelflex_signature_url) : null,
    ]);
    sigs.forEach((img, i) => {
      const x = MARGIN + i * halfW;
      if (img) {
        const s = Math.min((halfW - 20) / img.width, (sigH - 6) / img.height);
        const w = img.width * s;
        const h = img.height * s;
        pdf.addImage(img.data, "JPEG", x + (halfW - w) / 2, y + (sigH - h) / 2, w, h);
      } else if (i === 0 && report.client_absent) {
        pdf.setFont("helvetica", "italic");
        pdf.setFontSize(8);
        color(pdf, "text", MUTED);
        pdf.text("Cliente no presente", x + halfW / 2, y + sigH / 2, { align: "center" });
      }
    });
    pdf.setFontSize(7.4);
    color(pdf, "text", BLACK);
    const clientName = report.client_absent ? "-" : report.client_signature_name?.trim() || "";
    const caption = (label: string, name: string, cx: number) => {
      const l = clean(label);
      const n = clean(name);
      pdf.setFont("helvetica", "bold");
      const lw = pdf.getTextWidth(l);
      pdf.setFont("helvetica", "normal");
      const nw = pdf.getTextWidth(n);
      if (lw + nw > halfW - 4) {
        // No entra en una línea: etiqueta arriba, nombre abajo.
        pdf.setFont("helvetica", "bold");
        pdf.text(l.trim(), cx, y + sigH + 3.6, { align: "center", maxWidth: halfW - 4 });
        pdf.setFont("helvetica", "normal");
        pdf.text(n, cx, y + sigH + 6.8, { align: "center", maxWidth: halfW - 4 });
        return;
      }
      const x0 = cx - (lw + nw) / 2;
      pdf.setFont("helvetica", "bold");
      pdf.text(l, x0, y + sigH + 5);
      pdf.setFont("helvetica", "normal");
      pdf.text(n, x0 + lw, y + sigH + 5);
    };
    caption("Firma y aclaración Cliente: ", clientName, MARGIN + halfW / 2);
    caption("Firma y aclaración Edelflex: ", report.edelflex_signature_name?.trim() || "", MARGIN + halfW + halfW / 2);
    y += sigH + labH;
  }

  // ---- pie en todas las páginas
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7.5);
    color(pdf, "text", MUTED);
    const parts = ["Edelflex", formCode, report.report_number, `Página ${i} de ${pages}`].filter(Boolean);
    pdf.text(parts.join(" · "), PAGE_W / 2, PAGE_H - 5, { align: "center" });
  }
  return pdf.output("blob");
}
