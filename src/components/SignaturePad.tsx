import { useEffect, useRef, useState } from "react";
import SignatureCanvas from "react-signature-canvas";
import { Pen, X } from "lucide-react";
import { Button } from "./ui";

export function SignaturePad({
  value,
  onChange,
  label = "Firma",
}: {
  value?: string | null;
  onChange: (dataUrl: string | null) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<SignatureCanvas | null>(null);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const confirm = () => {
    if (!ref.current || ref.current.isEmpty()) onChange(null);
    else onChange(ref.current.getCanvas().toDataURL("image/png"));
    setOpen(false);
  };

  return (
    <div>
      {value ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="block w-full rounded-lg border-2 border-primary/30 bg-white p-2 text-left transition hover:border-primary"
        >
          <img src={value} alt="firma" className="mx-auto h-32 w-auto object-contain" />
          <div className="mt-1 text-center text-xs text-muted-foreground">Tocá para volver a firmar</div>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex h-32 w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary/40 bg-primary/5 text-primary transition hover:bg-primary/10"
        >
          <Pen className="h-5 w-5" />
          <span className="font-semibold">Tocá para firmar</span>
        </button>
      )}

      {open && (
        <div className="fixed inset-0 z-[100] flex flex-col bg-white">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 className="text-base font-bold text-primary">{label}</h2>
            <button type="button" onClick={() => setOpen(false)} className="rounded-md p-2 text-muted-foreground active:bg-muted" aria-label="Cerrar">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="relative flex-1 overflow-hidden bg-white">
            <SignatureCanvas
              ref={(r) => {
                ref.current = r;
              }}
              penColor="#1e3a5f"
              canvasProps={{ className: "absolute inset-0 w-full h-full touch-none" }}
            />
            <div className="pointer-events-none absolute bottom-3 left-0 right-0 text-center text-xs text-muted-foreground">
              Firmá dentro del recuadro
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 border-t bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Button variant="outline" size="lg" onClick={() => ref.current?.clear()}>
              Limpiar
            </Button>
            <Button size="lg" onClick={confirm}>
              Confirmar firma
            </Button>
          </div>
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
              className="border-t bg-white py-2 text-xs text-destructive"
            >
              Borrar firma guardada
            </button>
          )}
        </div>
      )}
    </div>
  );
}
