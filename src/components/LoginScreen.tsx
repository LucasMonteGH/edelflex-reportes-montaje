import { useState } from "react";
import { toast } from "sonner";
import { Button, Input } from "./ui";
import { PasswordInput } from "./PasswordInput";
import { login } from "@/lib/auth";

export function LoginScreen() {
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    const res = await login(user, pass);
    if (!res.ok) {
      if (res.reason === "disabled") toast.error("Tu cuenta está deshabilitada. Contactá al administrador.");
      else if (res.reason === "invalid") toast.error("Usuario o contraseña incorrectos");
      else toast.error(`No se pudo iniciar sesión. ${res.detail ?? ""}`);
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-5 rounded-2xl border bg-card p-6 shadow-lg">
        <div className="flex flex-col items-center gap-2 pb-2">
          <img src="/edelflex-logo.png" alt="Edelflex" className="h-14 w-auto" />
          <h1 className="text-lg font-semibold text-primary">Reportes de Montaje</h1>
          <p className="text-xs text-muted-foreground">Ingresá tus credenciales</p>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Usuario</label>
          <Input value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" placeholder="usuario" />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Contraseña</label>
          <PasswordInput value={pass} onChange={setPass} placeholder="••••••••" />
        </div>
        <Button type="submit" size="lg" disabled={submitting} className="w-full font-semibold">
          {submitting ? "Ingresando..." : "Ingresar"}
        </Button>
      </form>
    </div>
  );
}
