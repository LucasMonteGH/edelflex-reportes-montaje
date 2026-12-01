// Borradores de reportes en IndexedDB (por dispositivo), como en RDS.
import { del, entries, get, set } from "idb-keyval";

const key = (id: string) => `rdm-draft:${id}`;

export async function loadDraft<T>(id: string): Promise<T | undefined> {
  try {
    return await get<T>(key(id));
  } catch {
    return undefined;
  }
}
export async function saveDraft<T>(id: string, value: T) {
  try {
    await set(key(id), value);
  } catch (e) {
    console.warn("[draft] no se pudo guardar", e);
  }
}
export async function clearDraft(id: string) {
  try {
    await del(key(id));
  } catch {
    /* ignore */
  }
}


export type ReportDraft = {
  key: string;
  projectId: string;
  partId?: string;
  /** Borrador de la edición de un reporte del día. */
  dayId?: string;
  projectLabel: string;
  date: string;
  sections: { key: string; montaje: string; answers: Record<string, unknown> }[];
  closure: Record<string, unknown>;
  savedAt: string;
};

export const newDraftKey = (projectId: string) => `new:${projectId}`;
export const editDraftKey = (partId: string) => `edit:${partId}`;

export async function listDrafts(): Promise<ReportDraft[]> {
  try {
    const all = await entries<string, ReportDraft>();
    return all
      .filter(([k]) => typeof k === "string" && k.startsWith("rdm-draft:"))
      .map(([, v]) => v)
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  } catch {
    return [];
  }
}
