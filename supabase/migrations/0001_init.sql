-- =====================================================================
-- RDM · Reportes Diarios de Montaje (Edelflex)
-- Esquema inicial. Etapa de desarrollo: igual que la app RDS, el acceso
-- es con la clave pública (anon) y políticas permisivas. Al migrar a un
-- entorno seguro, reemplazar por Supabase Auth + RLS por usuario.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Usuarios de la app (login propio, igual que RDS). La contraseña se
-- guarda con bcrypt y NUNCA se expone a la clave anon (ver grants).
-- ---------------------------------------------------------------------
create table public.app_users (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  username text not null unique,
  password_hash text not null,
  role text not null default 'user' check (role in ('admin', 'user')),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.app_login(p_username text, p_password text)
returns table (id uuid, full_name text, username text, role text, enabled boolean)
language sql security definer set search_path = public, extensions as $$
  select u.id, u.full_name, u.username, u.role, u.enabled
  from public.app_users u
  where lower(u.username) = lower(trim(p_username))
    and u.password_hash = crypt(p_password, u.password_hash);
$$;

create or replace function public.app_create_user(
  p_full_name text, p_username text, p_password text, p_role text
) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare new_id uuid;
begin
  if length(coalesce(p_password, '')) < 4 then
    raise exception 'La contraseña es muy corta';
  end if;
  insert into public.app_users (full_name, username, password_hash, role)
  values (trim(p_full_name), trim(p_username), crypt(p_password, gen_salt('bf')),
          case when p_role = 'admin' then 'admin' else 'user' end)
  returning id into new_id;
  return new_id;
end $$;

create or replace function public.app_set_password(p_user_id uuid, p_password text)
returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if length(coalesce(p_password, '')) < 4 then
    raise exception 'La contraseña es muy corta';
  end if;
  update public.app_users set password_hash = crypt(p_password, gen_salt('bf'))
  where id = p_user_id;
end $$;

-- Usuario inicial: admin / CLAVE.RDM  (cambiarla desde Ajustes)
insert into public.app_users (full_name, username, password_hash, role)
values ('Administrador', 'admin', extensions.crypt('CLAVE.RDM', extensions.gen_salt('bf')), 'admin');

-- ---------------------------------------------------------------------
-- Personal Edelflex (opciones de "Tareas realizadas por")
-- ---------------------------------------------------------------------
create table public.staff (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- Mismo listado de operarios que la app RDS (se pueden desactivar en Ajustes).
insert into public.staff (name, sort_order) values
  ('Almaráz Braian Fernando',10),('Castaño Walter Gastón',20),('Grabar Dario Ezequiel',30),('Colman Francisco Javier',40),
  ('Lezcano Miguel Ángel',50),('De los Santos Ricardo José Luis',60),('Fernández Julio Rubén Darío',70),('Imende Gustavo Jorge',80),
  ('Lieggi Emiliano Javier',90),('Oliver Aníbal Sebastián',100),('Segovia José María',110),('Varas Iglesias Leandro Daniel',120),
  ('Varas Iglesias Nahuel Nicolás',130),('Canteros Jesús Leonel',140),('Gutiérrez Nicolás Enrique',150),('Alderete Braian Maximiliano',160),
  ('Mauricio Ariza Pérez',170),('Jonathan Tah y Nieto',180);

-- ---------------------------------------------------------------------
-- Configurador de formularios (editable desde Ajustes, como en RDS)
--   form = 'proyecto' → datos generales del proyecto
--   form = 'reporte'  → preguntas de cada reporte diario
-- builtin = pregunta original: se puede renombrar, mover y desactivar,
-- pero no eliminar. La conformidad y las firmas son fijas (cierre).
-- ---------------------------------------------------------------------
create table public.form_fields (
  id uuid primary key default gen_random_uuid(),
  form text not null check (form in ('proyecto', 'reporte')),
  field_key text not null,
  label text not null,
  pdf_label text,
  input_type text not null check (input_type in (
    'text', 'textarea', 'number', 'date', 'email', 'tel', 'yesno',
    'select', 'multiselect', 'people', 'blocks', 'images')),
  required boolean not null default false,
  active boolean not null default true,
  sort_order int not null default 0,
  options text[],
  help_text text,
  builtin boolean not null default false,
  created_at timestamptz not null default now(),
  unique (form, field_key)
);

insert into public.form_fields (form, field_key, label, pdf_label, input_type, required, sort_order, builtin, help_text) values
  ('proyecto', 'cliente',   'Cliente',               null,         'text',  true,  10, true, null),
  ('proyecto', 'proyecto',  'Nombre del proyecto',   'Proyecto',   'text',  true,  20, true, null),
  ('proyecto', 'ov',        'Orden de Venta (OV)',   null,         'text',  false, 30, true, null),
  ('proyecto', 'ubicacion', 'Ubicación',             null,         'text',  false, 40, true, null),
  ('proyecto', 'contacto',  'Nombre del contacto',   null,         'text',  false, 50, true, null),
  ('proyecto', 'telefono',  'Número de teléfono',    null,         'tel',   false, 60, true, null),
  ('proyecto', 'email',     'Email',                 null,         'email', false, 70, true, null),
  ('reporte',  'fecha',         'Fecha',                           null, 'date',     true,  10, true, 'Por defecto es la fecha de hoy.'),
  ('reporte',  'realizado_por', 'Tareas realizadas por',           null, 'people',   true,  20, true, 'Elegí del personal cargado en Ajustes o agregá un nombre.'),
  ('reporte',  'tareas',        'Tareas realizadas',               null, 'blocks',   true,  30, true, 'Cargá un grupo por frente de trabajo (ej. Montaje mecánico, Montaje electroneumático), cada uno con su texto y sus fotos.'),
  ('reporte',  'imagenes',      'Imágenes',                        null, 'images',   false, 40, true, 'Fotos generales del día que no pertenezcan a un grupo.'),
  ('reporte',  'observaciones', 'Observaciones / Tareas pendientes', null, 'textarea', false, 50, true, null);

-- ---------------------------------------------------------------------
-- Proyectos: los datos generales viven en `data` (jsonb, por field_key)
-- ---------------------------------------------------------------------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  data jsonb not null default '{}'::jsonb,
  status text not null default 'activo' check (status in ('activo', 'cerrado')),
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Reportes diarios (RDM-00001, RDM-00002, …)
-- ---------------------------------------------------------------------
create sequence public.rdm_report_seq start 1;

create table public.daily_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  report_number text unique,
  report_date date not null default current_date,
  data jsonb not null default '{}'::jsonb,
  conformity text check (conformity in ('muy_conforme', 'conforme', 'poco_conforme', 'no_conforme')),
  client_comment text,
  client_absent boolean not null default false,
  client_signature_url text,
  client_signature_name text,
  edelflex_signature_url text,
  edelflex_signature_name text,
  pdf_url text,
  email_status text not null default 'pendiente' check (email_status in ('pendiente', 'enviado', 'error')),
  email_sent_at timestamptz,
  email_error text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index daily_reports_project_idx on public.daily_reports (project_id, report_date desc);

create or replace function public.rdm_set_report_number() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.report_number is null then
    new.report_number := 'RDM-' || lpad(nextval('public.rdm_report_seq')::text, 5, '0');
  end if;
  return new;
end $$;
create trigger daily_reports_number before insert on public.daily_reports
  for each row execute function public.rdm_set_report_number();

create or replace function public.rdm_touch_updated_at() returns trigger
language plpgsql set search_path = public as $$ begin new.updated_at := now(); return new; end $$;
create trigger projects_touch before update on public.projects
  for each row execute function public.rdm_touch_updated_at();
create trigger daily_reports_touch before update on public.daily_reports
  for each row execute function public.rdm_touch_updated_at();

-- ---------------------------------------------------------------------
-- Configuración general + destinatarios de mail (igual que RDS)
-- ---------------------------------------------------------------------
create table public.app_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);
insert into public.app_settings (key, value) values
  ('internal_notification_email', 'lucas.monte@edelflex.com'),
  ('email_from', ''),
  ('pdf_title_1', 'SISTEMA DE GESTIÓN DE LA CALIDAD'),
  ('pdf_title_2', 'REPORTE DE MONTAJE'),
  ('pdf_title_3', '{proyecto}'),
  ('pdf_form_code', ''),
  ('pdf_revision_date', ''),
  ('pdf_country', 'Argentina');

create table public.email_settings (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Permisos (etapa de desarrollo: permisivo con anon, sin exponer claves)
-- ---------------------------------------------------------------------
alter table public.app_users enable row level security;
alter table public.staff enable row level security;
alter table public.form_fields enable row level security;
alter table public.projects enable row level security;
alter table public.daily_reports enable row level security;
alter table public.app_settings enable row level security;
alter table public.email_settings enable row level security;

create policy "dev all" on public.app_users for all to anon, authenticated using (true) with check (true);
create policy "dev all" on public.staff for all to anon, authenticated using (true) with check (true);
create policy "dev all" on public.form_fields for all to anon, authenticated using (true) with check (true);
create policy "dev all" on public.projects for all to anon, authenticated using (true) with check (true);
create policy "dev all" on public.daily_reports for all to anon, authenticated using (true) with check (true);
create policy "dev all" on public.app_settings for all to anon, authenticated using (true) with check (true);
create policy "dev all" on public.email_settings for all to anon, authenticated using (true) with check (true);

-- Grants explícitos (los proyectos nuevos de Supabase no los dan por defecto).
grant select, insert, update, delete on public.staff, public.form_fields, public.projects,
  public.daily_reports, public.app_settings, public.email_settings to anon, authenticated;
grant usage, select on sequence public.rdm_report_seq to anon, authenticated;
grant all on public.app_users, public.staff, public.form_fields, public.projects,
  public.daily_reports, public.app_settings, public.email_settings to service_role;
grant usage, select on sequence public.rdm_report_seq to service_role;

-- app_users: la clave anon no puede leer ni escribir password_hash.
revoke all on public.app_users from anon, authenticated;
grant select (id, full_name, username, role, enabled, created_at) on public.app_users to anon, authenticated;
grant update (full_name, role, enabled) on public.app_users to anon, authenticated;
grant delete on public.app_users to anon, authenticated;
revoke all on function public.app_login(text, text) from public;
revoke all on function public.app_create_user(text, text, text, text) from public;
revoke all on function public.app_set_password(uuid, text) from public;
grant execute on function public.app_login(text, text) to anon, authenticated;
grant execute on function public.app_create_user(text, text, text, text) to anon, authenticated;
grant execute on function public.app_set_password(uuid, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Storage: fotos, firmas y PDFs (bucket público, como en RDS)
--   rdm/{project_id}/{report_id}/fotos/{uuid}.jpg
--   rdm/{project_id}/{report_id}/firmas/{cliente|edelflex}.png
--   rdm/{project_id}/{report_id}/{RDM-00001}.pdf
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('rdm-files', 'rdm-files', true)
on conflict (id) do nothing;

create policy "rdm-files read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'rdm-files');
create policy "rdm-files insert" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'rdm-files');
create policy "rdm-files update" on storage.objects for update to anon, authenticated
  using (bucket_id = 'rdm-files') with check (bucket_id = 'rdm-files');
create policy "rdm-files delete" on storage.objects for delete to anon, authenticated
  using (bucket_id = 'rdm-files');
