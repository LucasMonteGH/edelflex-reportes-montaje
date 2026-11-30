import { BUCKET, supabase } from "./supabase";
import type { Block, Photo } from "./types";

/** Achica la foto al cargarla (máx. 1600 px, JPEG 0.8) para no saturar el almacenamiento. */
export async function fileToCompressedDataUrl(file: File, max = 1600, quality = 0.8): Promise<string> {
  const src: string = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  const img: HTMLImageElement = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("No se pudo leer la imagen"));
    i.src = src;
  });
  const scale = Math.min(1, max / img.naturalWidth, max / img.naturalHeight);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", quality);
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

export function publicUrl(path: string): string {
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function uploadBlob(path: string, blob: Blob, contentType: string): Promise<string> {
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { upsert: true, contentType });
  if (error) throw new Error(`No se pudo subir ${path}: ${error.message}`);
  return publicUrl(path);
}

const isLocal = (url: string) => url.startsWith("data:");

/** Sube las fotos nuevas (dataURL) y devuelve la lista con URL pública. */
export async function uploadPhotos(photos: Photo[], folder: string, onEach?: () => void): Promise<Photo[]> {
  const out: Photo[] = [];
  for (const p of photos) {
    if (!isLocal(p.url)) {
      out.push(p);
      continue;
    }
    const path = `${folder}/${p.id}.jpg`;
    const url = await uploadBlob(path, await dataUrlToBlob(p.url), "image/jpeg");
    out.push({ id: p.id, url, path });
    onEach?.();
  }
  return out;
}

export function countLocalPhotos(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  let n = 0;
  for (const item of value as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const it = item as Partial<Photo & Block>;
    if (Array.isArray(it.photos)) n += it.photos.filter((p) => isLocal(p.url)).length;
    else if (typeof it.url === "string" && isLocal(it.url)) n += 1;
  }
  return n;
}

/** Todas las rutas de storage de un reporte (para borrar). */
export async function listFolder(prefix: string): Promise<string[]> {
  const paths: string[] = [];
  const walk = async (p: string) => {
    const { data } = await supabase.storage.from(BUCKET).list(p, { limit: 1000 });
    for (const it of data ?? []) {
      const full = `${p}/${it.name}`;
      if (it.id) paths.push(full);
      else await walk(full);
    }
  };
  await walk(prefix);
  return paths;
}

export async function removeFolder(prefix: string) {
  const paths = await listFolder(prefix);
  for (let i = 0; i < paths.length; i += 100) {
    await supabase.storage.from(BUCKET).remove(paths.slice(i, i + 100));
  }
}
