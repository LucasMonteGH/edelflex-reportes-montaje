import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, FileText, HardHat, KeyRound, LogOut, Mail, Mic, Plus, ShieldCheck, ShieldOff, Trash2, Users } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { FormConfigurator } from "@/components/FormConfigurator";
import { PasswordInput } from "@/components/PasswordInput";
import { Button, Card, CardTitle, Input, Modal, Switch } from "@/components/ui";
import { loadSettings, saveSetting } from "@/lib/config";
import { logout, useAuth, type AppUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { EMAIL_RE } from "@/lib/utils";

export default function SettingsPage() {
  const { admin, user } = useAuth();
  return (
    <>
      <AppHeader title="Ajustes" />
      <main className="mx-auto max-w-2xl space-y-4 px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-4">
        <Card>
          <div className="mb-1 text-xs text-muted-foreground">Sesión activa</div>
          <div className="flex items-center gap-2">
            {admin ? <ShieldCheck className="h-5 w-5 text-primary" /> : <ShieldOff className="h-5 w-5 text-muted-foreground" />}
            <div>
              <div className="text-base font-semibold text-primary">{user?.full_name}</div>
              <div className="text-xs text-muted-foreground">
                @{user?.username} · {admin ? "Administrador" : "Usuario"}
              </div>
            </div>
          </div>
        </Card>

        {admin && (
          <>
            <UsersCard />
            <StaffCard />
            <EmailCard />
            <VoiceCard />
            <PdfCard />
            <FormConfigurator form="proyecto" />
            <FormConfigurator form="reporte" />
          </>
        )}

        <Card>
          <CardTitle icon={<LogOut className="h-5 w-5 text-destructive" />}>Sesión</CardTitle>
          <Button
            variant="outline"
            className="w-full border-destructive text-destructive hover:bg-destructive/10"
            onClick={() => {
              logout();
              toast.success("Sesión cerrada");
            }}
          >
            Cerrar sesión
          </Button>
        </Card>
      </main>
    </>
  );
}

// ------------------------------------------------------------- usuarios
function UsersCard() {
  const { user } = useAuth();
  const [users, setUsers] = useState<AppUser[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [nu, setNu] = useState({ full_name: "", username: "", password: "", role: "user" as AppUser["role"] });
  const [pwUser, setPwUser] = useState<AppUser | null>(null);
  const [newPw, setNewPw] = useState("");
  const [delUser, setDelUser] = useState<AppUser | null>(null);

  const load = async () => {
    const { data, error } = await supabase.from("app_users").select("id, full_name, username, role, enabled").order("created_at");
    if (error) toast.error(error.message);
    else setUsers((data ?? []) as AppUser[]);
  };
  useEffect(() => {
    void load();
  }, []);

  const update = async (u: AppUser, patch: Partial<AppUser>, msg?: string) => {
    const { error } = await supabase.from("app_users").update(patch).eq("id", u.id);
    if (error) return toast.error(error.message);
    if (msg) toast.success(msg);
    void load();
  };

  const create = async () => {
    if (!nu.full_name.trim() || !nu.username.trim() || !nu.password) return toast.error("Completá todos los campos");
    const { error } = await supabase.rpc("app_create_user", {
      p_full_name: nu.full_name,
      p_username: nu.username,
      p_password: nu.password,
      p_role: nu.role,
    });
    if (error) return toast.error(error.message.includes("duplicate") ? "Ese usuario ya existe" : error.message);
    toast.success("Usuario creado");
    setShowCreate(false);
    setNu({ full_name: "", username: "", password: "", role: "user" });
    void load();
  };

  const setPassword = async () => {
    if (!pwUser) return;
    const { error } = await supabase.rpc("app_set_password", { p_user_id: pwUser.id, p_password: newPw });
    if (error) return toast.error(error.message);
    toast.success("Contraseña actualizada");
    setPwUser(null);
    setNewPw("");
  };

  const remove = async () => {
    if (!delUser) return;
    const { error } = await supabase.from("app_users").delete().eq("id", delUser.id);
    if (error) return toast.error(error.message);
    toast.success("Usuario eliminado");
    setDelUser(null);
    void load();
  };

  return (
    <Card>
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Users className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-semibold text-primary">Usuarios</h2>
        </div>
        <Button size="sm" onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4" /> Nuevo
        </Button>
      </div>
      <div className="space-y-2">
        {users.map((u) => (
          <div key={u.id} className="rounded-lg border bg-background p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{u.full_name}</div>
                <div className="truncate text-xs text-muted-foreground">
                  @{u.username} {u.id === user?.id && "(vos)"}
                </div>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${u.enabled ? "bg-success/15 text-success" : "bg-destructive/15 text-destructive"}`}>
                {u.enabled ? "Activo" : "Deshabilitado"}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <select
                value={u.role}
                onChange={(e) => update(u, { role: e.target.value as AppUser["role"] }, "Rol actualizado")}
                className="h-9 flex-1 rounded-md border bg-card px-2 text-sm"
                disabled={u.id === user?.id}
              >
                <option value="user">Usuario</option>
                <option value="admin">Administrador</option>
              </select>
              <Button size="sm" variant="outline" onClick={() => update(u, { enabled: !u.enabled }, u.enabled ? "Usuario deshabilitado" : "Usuario habilitado")} disabled={u.id === user?.id}>
                {u.enabled ? "Deshabilitar" : "Habilitar"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setPwUser(u)} aria-label="Cambiar contraseña">
                <KeyRound className="h-4 w-4" />
              </Button>
              <Button size="sm" variant="outline" className="text-destructive" onClick={() => setDelUser(u)} disabled={u.id === user?.id} aria-label="Eliminar usuario">
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ))}
      </div>

      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="Nuevo usuario"
        footer={
          <>
            <Button variant="outline" onClick={() => setShowCreate(false)}>
              Cancelar
            </Button>
            <Button onClick={create}>Crear</Button>
          </>
        }
      >
        <Input placeholder="Nombre completo" value={nu.full_name} onChange={(e) => setNu({ ...nu, full_name: e.target.value })} />
        <Input placeholder="Usuario" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} />
        <PasswordInput value={nu.password} onChange={(v) => setNu({ ...nu, password: v })} placeholder="Contraseña" />
        <select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value as AppUser["role"] })} className="h-12 w-full rounded-md border bg-card px-3">
          <option value="user">Usuario</option>
          <option value="admin">Administrador</option>
        </select>
      </Modal>

      <Modal
        open={!!pwUser}
        onClose={() => setPwUser(null)}
        title={`Contraseña de ${pwUser?.full_name ?? ""}`}
        footer={
          <>
            <Button variant="outline" onClick={() => setPwUser(null)}>
              Cancelar
            </Button>
            <Button onClick={setPassword}>Guardar</Button>
          </>
        }
      >
        <PasswordInput value={newPw} onChange={setNewPw} placeholder="Nueva contraseña" />
      </Modal>

      <Modal
        open={!!delUser}
        onClose={() => setDelUser(null)}
        title="¿Eliminar usuario?"
        footer={
          <>
            <Button variant="outline" onClick={() => setDelUser(null)}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={remove}>
              Eliminar
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          Vas a eliminar a <strong>{delUser?.full_name}</strong> (@{delUser?.username}). Los reportes que cargó no se borran.
        </p>
      </Modal>
    </Card>
  );
}

// ------------------------------------------------------------- personal
function StaffCard() {
  const [staff, setStaff] = useState<{ id: string; name: string; active: boolean }[]>([]);
  const [name, setName] = useState("");
  const load = async () => {
    const { data, error } = await supabase.from("staff").select("id, name, active").order("name");
    if (error) toast.error(error.message);
    else setStaff(data ?? []);
  };
  useEffect(() => {
    void load();
  }, []);
  const add = async () => {
    const n = name.trim();
    if (!n) return;
    const { error } = await supabase.from("staff").insert({ name: n });
    if (error) return toast.error(error.message.includes("duplicate") ? "Ya está en la lista" : error.message);
    setName("");
    void load();
  };
  return (
    <Card>
      <CardTitle icon={<HardHat className="h-5 w-5 text-primary" />}>Personal Edelflex</CardTitle>
      <p className="mb-3 text-xs text-muted-foreground">Opciones de "Tareas realizadas por". Igual se puede escribir un nombre a mano en cada reporte.</p>
      <div className="mb-3 space-y-1">
        {staff.length === 0 && <p className="text-sm text-muted-foreground">Todavía no cargaste personal.</p>}
        {staff.map((s) => (
          <div key={s.id} className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${s.active ? "" : "opacity-60"}`}>
            <span className="flex-1">{s.name}</span>
            <Switch
              checked={s.active}
              label="Activo"
              onChange={async (v) => {
                const { error } = await supabase.from("staff").update({ active: v }).eq("id", s.id);
                if (error) toast.error(error.message);
                void load();
              }}
            />
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Eliminar ${s.name}`}
              onClick={async () => {
                const { error } = await supabase.from("staff").delete().eq("id", s.id);
                if (error) toast.error(error.message);
                void load();
              }}
            >
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="Nombre (ej. Gustavo Imende)" className="h-10" />
        <Button size="sm" className="h-10" onClick={add}>
          <Plus className="h-4 w-4" /> Agregar
        </Button>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------- mail
const FROM_RE = /^(.+<\s*[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+\s*>|[^\s@]+@[^\s@]+\.[^\s@]+)$/;

function EmailCard() {
  const [mainTo, setMainTo] = useState("");
  const [from, setFrom] = useState("");
  const [cc, setCc] = useState<{ id: string; email: string }[]>([]);
  const [newCc, setNewCc] = useState("");
  const [extras, setExtras] = useState<{ email: string; secret: string }[]>([]);
  const [newExtra, setNewExtra] = useState("");

  const load = async () => {
    const [s, { data }] = await Promise.all([loadSettings(), supabase.from("email_settings").select("id, email").order("created_at")]);
    setMainTo(s.internal_notification_email ?? "");
    setFrom(s.email_from ?? "");
    setCc(data ?? []);
    try {
      const x = JSON.parse(s.extra_recipients || "[]");
      setExtras(Array.isArray(x) ? x : []);
    } catch {
      setExtras([]);
    }
  };

  const saveExtras = async (next: { email: string; secret: string }[], ok: string) => {
    try {
      await saveSetting("extra_recipients", JSON.stringify(next));
      setExtras(next);
      toast.success(ok);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const addExtra = async () => {
    const v = newExtra.trim().toLowerCase();
    if (!EMAIL_RE.test(v)) return toast.error("Email inválido");
    if (v === mainTo.trim().toLowerCase()) return toast.error("Es el destinatario principal: ya recibe los mails");
    if (extras.some((x) => x.email === v)) return toast.error("Ya está en la lista");
    // Próximo nombre libre: RESEND_API_KEY_2, _3, …
    const used = new Set(extras.map((x) => x.secret));
    let n = 2;
    while (used.has(`RESEND_API_KEY_${n}`)) n++;
    setNewExtra("");
    await saveExtras([...extras, { email: v, secret: `RESEND_API_KEY_${n}` }], "Destinatario agregado: ahora falta cargar su clave en Supabase");
  };
  useEffect(() => {
    void load();
  }, []);

  const save = async (key: string, value: string, ok: string) => {
    try {
      await saveSetting(key, value);
      toast.success(ok);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <Card>
      <CardTitle icon={<Mail className="h-5 w-5 text-primary" />}>Notificaciones por email</CardTitle>
      <p className="mb-3 text-xs text-muted-foreground">
        Cada reporte guardado se envía con su PDF al destinatario principal (y a las copias). El cliente no recibe nada
        automático: el mail trae sus datos y un texto sugerido para reenviárselo.
      </p>
      <div className="space-y-4">
        <div>
          <label className="mb-1 block text-sm font-medium">Destinatario principal</label>
          <div className="flex gap-2">
            <Input value={mainTo} onChange={(e) => setMainTo(e.target.value)} className="h-10" placeholder="nombre@edelflex.com" />
            <Button
              size="sm"
              className="h-10"
              onClick={() => {
                const v = mainTo.trim().toLowerCase();
                if (!EMAIL_RE.test(v)) return toast.error("Email inválido");
                void save("internal_notification_email", v, "Destinatario guardado");
              }}
            >
              <Check className="h-4 w-4" /> Guardar
            </Button>
          </div>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">Copias (CC)</label>
          <div className="mb-2 space-y-1">
            {cc.length === 0 && <p className="text-sm text-muted-foreground">Sin copias configuradas.</p>}
            {cc.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                <span className="break-all">{c.email}</span>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive"
                  aria-label={`Quitar ${c.email}`}
                  onClick={async () => {
                    const { error } = await supabase.from("email_settings").delete().eq("id", c.id);
                    if (error) toast.error(error.message);
                    void load();
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <Input value={newCc} onChange={(e) => setNewCc(e.target.value)} className="h-10" placeholder="copia@edelflex.com" />
            <Button
              size="sm"
              className="h-10"
              onClick={async () => {
                const v = newCc.trim().toLowerCase();
                if (!EMAIL_RE.test(v)) return toast.error("Email inválido");
                const { error } = await supabase.from("email_settings").insert({ email: v });
                if (error) return toast.error(error.message.includes("duplicate") ? "Ya está en la lista" : error.message);
                setNewCc("");
                toast.success("Copia agregada");
                void load();
              }}
            >
              <Plus className="h-4 w-4" /> Agregar
            </Button>
          </div>
        </div>
        <div className="rounded-lg border border-primary/20 bg-secondary/50 p-3">
          <label className="mb-1 block text-sm font-medium">Destinatarios con cuenta propia de Resend</label>
          <p className="mb-2 text-xs text-muted-foreground">
            Sin dominio verificado, Resend solo entrega al dueño de cada cuenta. Cada persona de esta lista crea su cuenta gratis
            en resend.com con su mail, genera una clave y la carga en Supabase (Edge Functions → Secrets) con el nombre que
            figura acá. Cada reporte se le envía con su propia clave.
          </p>
          <div className="mb-2 space-y-1">
            {extras.length === 0 && <p className="text-sm text-muted-foreground">Nadie agregado.</p>}
            {extras.map((x) => (
              <div key={x.secret} className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="break-all font-medium">{x.email}</div>
                  <div className="text-xs text-muted-foreground">
                    Clave en Supabase: <code className="rounded bg-muted px-1 font-mono">{x.secret}</code>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive"
                  aria-label={`Quitar ${x.email}`}
                  onClick={() => saveExtras(extras.filter((y) => y.secret !== x.secret), "Destinatario quitado")}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <Input value={newExtra} onChange={(e) => setNewExtra(e.target.value)} className="h-10" placeholder="companero@edelflex.com" />
            <Button size="sm" className="h-10" onClick={addExtra}>
              <Plus className="h-4 w-4" /> Agregar
            </Button>
          </div>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">Remitente</label>
          <div className="flex gap-2">
            <Input value={from} onChange={(e) => setFrom(e.target.value)} className="h-10" placeholder="Reportes Edelflex <reportes@edelflex.com>" />
            <Button
              size="sm"
              className="h-10"
              onClick={() => {
                const v = from.trim();
                if (v && !FROM_RE.test(v)) return toast.error("Remitente inválido");
                void save("email_from", v, "Remitente guardado");
              }}
            >
              <Check className="h-4 w-4" /> Guardar
            </Button>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Debe ser de un dominio verificado en Resend. Si queda vacío se usa el remitente de prueba de Resend, que solo
            entrega al dueño de la cuenta de Resend.
          </p>
        </div>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------- PDF
const PDF_KEYS = [
  { key: "pdf_title_1", label: "Título (línea 1)", ph: "SISTEMA DE GESTIÓN DE LA CALIDAD" },
  { key: "pdf_title_2", label: "Título (línea 2)", ph: "REPORTE DE MONTAJE" },
  { key: "pdf_title_3", label: "Título (línea 3)", ph: "{proyecto}" },
  { key: "pdf_form_code", label: "Código de formulario", ph: "(vacío por ahora)" },
  { key: "pdf_revision_date", label: "Fecha de última revisión", ph: "dd/mm/aaaa" },
] as const;

function PdfCard() {
  const [vals, setVals] = useState<Record<string, string>>({});
  useEffect(() => {
    loadSettings()
      .then(setVals)
      .catch((e) => toast.error(e.message));
  }, []);
  const saveAll = async () => {
    try {
      for (const k of PDF_KEYS) await saveSetting(k.key, (vals[k.key] ?? "").trim());
      toast.success("Encabezado del PDF guardado");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <Card>
      <CardTitle icon={<FileText className="h-5 w-5 text-primary" />}>Encabezado del PDF</CardTitle>
      <p className="mb-3 text-xs text-muted-foreground">
        En los títulos podés usar datos del proyecto entre llaves: {"{proyecto}"}, {"{cliente}"}, {"{ov}"}, {"{ubicacion}"}.
      </p>
      <div className="space-y-3">
        {PDF_KEYS.map((k) => (
          <label key={k.key} className="block">
            <span className="text-sm font-medium">{k.label}</span>
            <Input value={vals[k.key] ?? ""} placeholder={k.ph} onChange={(e) => setVals((v) => ({ ...v, [k.key]: e.target.value }))} className="h-10" />
          </label>
        ))}
        <Button className="w-full" onClick={saveAll}>
          <Check className="h-4 w-4" /> Guardar encabezado
        </Button>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------- dictado por voz
function VoiceCard() {
  const { user } = useAuth();
  const [on, setOn] = useState(false);
  const [check, setCheck] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadSettings()
      .then((s) => setOn(s.voice_enabled === "true"))
      .catch(() => {});
  }, []);
  const toggle = async (v: boolean) => {
    try {
      await saveSetting("voice_enabled", v ? "true" : "false");
      setOn(v);
      toast.success(v ? "Dictado por voz activado" : "Dictado por voz desactivado");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const verify = async () => {
    setBusy(true);
    setCheck(null);
    const { data, error } = await supabase.functions.invoke("rdm-voice", { body: { action: "check", userId: user?.id } });
    setBusy(false);
    if (error || !data?.ok) return setCheck(`No se pudo verificar: ${data?.error ?? error?.message ?? ""}`);
    if (!data.keyLoaded) return setCheck("Falta cargar OPENAI_API_KEY en Supabase → Edge Functions → Secrets.");
    if (!data.keyOk) return setCheck(`La clave está cargada pero OpenAI la rechaza: ${data.keyError}`);
    setCheck(`✓ Clave de OpenAI funcionando. Modelos: ${data.models.transcribe} (audio), ${data.models.text} (texto), ${data.models.tts} (voz).`);
  };
  return (
    <Card>
      <CardTitle icon={<Mic className="h-5 w-5 text-primary" />}>Dictado por voz (beta)</CardTitle>
      <p className="mb-3 text-xs text-muted-foreground">
        Agrega en cada montaje el botón "Dictar por voz": la IA (OpenAI) pasa el audio a texto, completa los campos, marca
        lo que hay que revisar y dice en voz alta lo que falta. Requiere la clave OPENAI_API_KEY en Supabase → Edge
        Functions → Secrets. El audio no se guarda; las transcripciones se borran a los 7 días.
      </p>
      <label className="flex items-center gap-3 text-sm font-medium">
        <Switch checked={on} onChange={toggle} label="Dictado por voz" /> {on ? "Activado" : "Desactivado"}
      </label>
      <Button variant="outline" className="mt-3 w-full" onClick={verify} disabled={busy}>
        {busy ? "Verificando…" : "Verificar configuración"}
      </Button>
      {check && <p className="mt-2 text-sm">{check}</p>}
    </Card>
  );
}
