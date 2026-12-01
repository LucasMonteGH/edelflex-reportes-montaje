import { useRef, useState } from "react";
import { Camera, Image as ImageIcon, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { fileToCompressedDataUrl } from "@/lib/images";
import type { Photo } from "@/lib/types";

export function ImageUploader({ photos, onChange }: { photos: Photo[]; onChange: (p: Photo[]) => void }) {
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setSheet(false);
    setBusy(true);
    try {
      const next: Photo[] = [];
      for (const f of Array.from(files)) {
        next.push({ id: crypto.randomUUID(), url: await fileToCompressedDataUrl(f) });
      }
      onChange([...photos, ...next]);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
      if (cameraRef.current) cameraRef.current.value = "";
      if (galleryRef.current) galleryRef.current.value = "";
    }
  };

  return (
    <div>
      {photos.length === 0 ? (
        // Sin fotos: botón chico para no ocupar lugar.
        <button
          type="button"
          onClick={() => setSheet(true)}
          disabled={busy}
          className="inline-flex h-10 items-center gap-2 rounded-md border border-dashed border-primary/40 bg-card px-3 text-sm font-medium text-primary active:bg-muted"
        >
          <Camera className="h-4 w-4" />
          {busy ? "Procesando…" : "Agregar fotos"}
        </button>
      ) : (
      <div className="grid grid-cols-3 gap-2">
        {photos.map((p) => (
          <div key={p.id} className="relative aspect-square overflow-hidden rounded-lg border bg-muted">
            <img src={p.url} alt="" className="h-full w-full cursor-zoom-in object-cover" onClick={() => setZoom(p.url)} />
            <button
              type="button"
              onClick={() => onChange(photos.filter((i) => i.id !== p.id))}
              className="absolute right-1 top-1 rounded-full bg-destructive p-1 text-destructive-foreground shadow"
              aria-label="Eliminar foto"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setSheet(true)}
          disabled={busy}
          className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border bg-muted/40 text-muted-foreground transition hover:border-accent hover:text-accent"
        >
          <Plus className="h-6 w-6" />
          <span className="text-xs">{busy ? "Procesando…" : "Agregar"}</span>
        </button>
      </div>
      )}

      {sheet && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/50" onClick={() => setSheet(false)}>
          <div className="w-full rounded-t-2xl bg-card p-4 pb-8 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mb-4 h-1 w-12 rounded-full bg-muted" />
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              className="flex min-h-[56px] w-full items-center gap-3 rounded-lg border bg-card px-4 text-base font-medium active:bg-muted"
            >
              <Camera className="h-5 w-5 text-accent" />
              Tomar foto
            </button>
            <button
              type="button"
              onClick={() => galleryRef.current?.click()}
              className="mt-2 flex min-h-[56px] w-full items-center gap-3 rounded-lg border bg-card px-4 text-base font-medium active:bg-muted"
            >
              <ImageIcon className="h-5 w-5 text-accent" />
              Elegir de galería
            </button>
            <button
              type="button"
              onClick={() => setSheet(false)}
              className="mt-3 min-h-[48px] w-full rounded-lg bg-muted px-4 text-base font-medium"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {zoom && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/90 p-4" onClick={() => setZoom(null)}>
          <img src={zoom} alt="" className="max-h-full max-w-full object-contain" />
        </div>
      )}

      <input ref={cameraRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => handleFiles(e.target.files)} />
      <input ref={galleryRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => handleFiles(e.target.files)} />
    </div>
  );
}

export function PhotoGrid({ photos }: { photos: Photo[] }) {
  const [zoom, setZoom] = useState<string | null>(null);
  if (!photos.length) return null;
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        {photos.map((p) => (
          <img
            key={p.id}
            src={p.url}
            alt=""
            loading="lazy"
            onClick={() => setZoom(p.url)}
            className="aspect-square w-full cursor-zoom-in rounded-lg border object-cover"
          />
        ))}
      </div>
      {zoom && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/90 p-4" onClick={() => setZoom(null)}>
          <img src={zoom} alt="" className="max-h-full max-w-full object-contain" />
        </div>
      )}
    </>
  );
}
