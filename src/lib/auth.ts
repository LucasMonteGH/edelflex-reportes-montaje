// Login propio contra la tabla app_users (como RDS), validado en la base
// con la función app_login (bcrypt). La sesión vive en localStorage.
import { useSyncExternalStore } from "react";
import { supabase } from "./supabase";

const SESSION_KEY = "edelflex_rdm_session_v1";

export type AppUser = {
  id: string;
  full_name: string;
  username: string;
  role: "admin" | "user";
  enabled: boolean;
};

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
let cachedRaw: string | null | undefined;
let cachedUser: AppUser | null = null;

export function getSession(): AppUser | null {
  const raw = localStorage.getItem(SESSION_KEY);
  if (raw === cachedRaw) return cachedUser;
  cachedRaw = raw;
  try {
    cachedUser = raw ? (JSON.parse(raw) as AppUser) : null;
  } catch {
    cachedUser = null;
  }
  return cachedUser;
}

export function useAuth() {
  const user = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSession,
  );
  return { user, authed: !!user, admin: user?.role === "admin" };
}

export type LoginResult = { ok: true } | { ok: false; reason: "invalid" | "disabled" | "error"; detail?: string };

export async function login(username: string, password: string): Promise<LoginResult> {
  const { data, error } = await supabase.rpc("app_login", { p_username: username, p_password: password });
  if (error) return { ok: false, reason: "error", detail: error.message };
  const row = (data as AppUser[] | null)?.[0];
  if (!row) return { ok: false, reason: "invalid" };
  if (!row.enabled) return { ok: false, reason: "disabled" };
  localStorage.setItem(SESSION_KEY, JSON.stringify(row));
  emit();
  return { ok: true };
}

export function logout() {
  localStorage.removeItem(SESSION_KEY);
  emit();
}

/**
 * Revalida la sesión contra la base (al abrir la app y al volver a ella):
 * si el usuario fue eliminado o deshabilitado se cierra la sesión, y si le
 * cambiaron el rol o el nombre se actualiza sin tener que volver a entrar.
 */
export async function refreshSession(): Promise<void> {
  const s = getSession();
  if (!s) return;
  const { data, error } = await supabase
    .from("app_users")
    .select("id, full_name, username, role, enabled")
    .eq("id", s.id)
    .maybeSingle();
  if (error) return; // sin conexión: se mantiene la sesión
  if (!data || !data.enabled) {
    logout();
    return;
  }
  const next = JSON.stringify(data);
  if (next !== localStorage.getItem(SESSION_KEY)) {
    localStorage.setItem(SESSION_KEY, next);
    emit();
  }
}
