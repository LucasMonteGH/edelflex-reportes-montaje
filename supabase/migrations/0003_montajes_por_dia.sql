-- =====================================================================
-- Reportes por día con varios montajes cargados en paralelo.
--
--   daily_reports   = el DÍA de un proyecto (un único N° RDM por día).
--   report_parts    = cada CARGA hecha desde un dispositivo (firma y
--                     conformidad propias, opcionales).
--   report_sections = cada MONTAJE de una carga (mecánico / eléctrico /
--                     PEM) con sus respuestas. Único por día: la base
--                     impide dos "mecánico" el mismo día aunque dos
--                     celulares guarden al mismo tiempo.
-- =====================================================================

drop view if exists public.project_report_stats;
drop table if exists public.daily_reports cascade;
select setval('public.rdm_report_seq', 1, false);

create table public.daily_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  report_number text unique,
  report_date date not null,
  pdf_url text,
  email_status text not null default 'pendiente' check (email_status in ('pendiente', 'enviado', 'error')),
  email_sent_at timestamptz,
  email_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, report_date)
);
create trigger daily_reports_number before insert on public.daily_reports
  for each row execute function public.rdm_set_report_number();
create trigger daily_reports_touch before update on public.daily_reports
  for each row execute function public.rdm_touch_updated_at();

create table public.report_parts (
  id uuid primary key default gen_random_uuid(),
  day_id uuid not null references public.daily_reports(id) on delete cascade,
  conformity text check (conformity in ('muy_conforme', 'conforme', 'poco_conforme', 'no_conforme')),
  client_comment text,
  client_signature_url text,
  client_signature_name text,
  edelflex_signature_url text,
  edelflex_signature_name text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index report_parts_day_idx on public.report_parts (day_id);
create trigger report_parts_touch before update on public.report_parts
  for each row execute function public.rdm_touch_updated_at();

create table public.report_sections (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references public.report_parts(id) on delete cascade,
  day_id uuid not null references public.daily_reports(id) on delete cascade,
  montaje text not null check (montaje in ('mecanico', 'electrico', 'pem')),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (day_id, montaje)
);
create index report_sections_part_idx on public.report_sections (part_id);
create trigger report_sections_touch before update on public.report_sections
  for each row execute function public.rdm_touch_updated_at();

-- ---------------------------------------------------------------------
-- Guardar una carga (nueva o editada) en una sola transacción.
-- Errores con mensaje para el usuario:
--   MONTAJE_DUPLICADO:<montaje>  → ese montaje ya está cargado ese día
--   SIN_MONTAJES                 → la carga no tiene ningún montaje
-- ---------------------------------------------------------------------
create or replace function public.rdm_save_part(
  p_project_id uuid, p_date date, p_part_id uuid, p_part jsonb, p_sections jsonb, p_user text
) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_day uuid;
  v_dup text;
begin
  if jsonb_typeof(p_sections) <> 'array' or jsonb_array_length(p_sections) = 0 then
    raise exception 'SIN_MONTAJES';
  end if;
  select x->>'montaje' into v_dup
    from jsonb_array_elements(p_sections) x group by 1 having count(*) > 1 limit 1;
  if v_dup is not null then
    raise exception 'MONTAJE_DUPLICADO:%', v_dup;
  end if;

  select day_id into v_day from report_parts where id = p_part_id;
  if v_day is null then
    -- Carga nueva: busca o crea el día (seguro ante cargas simultáneas).
    insert into daily_reports (project_id, report_date) values (p_project_id, p_date)
      on conflict (project_id, report_date) do nothing;
    select id into v_day from daily_reports where project_id = p_project_id and report_date = p_date;
    insert into report_parts (id, day_id, created_by) values (p_part_id, v_day, p_user);
  end if;

  update report_parts set
    conformity = nullif(p_part->>'conformity', ''),
    client_comment = nullif(p_part->>'client_comment', ''),
    client_signature_url = nullif(p_part->>'client_signature_url', ''),
    client_signature_name = nullif(p_part->>'client_signature_name', ''),
    edelflex_signature_url = nullif(p_part->>'edelflex_signature_url', ''),
    edelflex_signature_name = nullif(p_part->>'edelflex_signature_name', '')
  where id = p_part_id;

  delete from report_sections s
   where s.part_id = p_part_id
     and s.montaje not in (select x->>'montaje' from jsonb_array_elements(p_sections) x);

  insert into report_sections (part_id, day_id, montaje, data)
  select p_part_id, v_day, x->>'montaje', coalesce(x->'data', '{}'::jsonb)
    from jsonb_array_elements(p_sections) x
  on conflict (day_id, montaje) do update
    set data = excluded.data
    where report_sections.part_id = excluded.part_id;

  -- Si algún montaje quedó en manos de OTRA carga, es un duplicado: se
  -- deshace todo (incluido el día recién creado).
  select x->>'montaje' into v_dup
    from jsonb_array_elements(p_sections) x
   where not exists (
     select 1 from report_sections s
      where s.day_id = v_day and s.montaje = x->>'montaje' and s.part_id = p_part_id)
   limit 1;
  if v_dup is not null then
    raise exception 'MONTAJE_DUPLICADO:%', v_dup;
  end if;

  update daily_reports set email_status = 'pendiente' where id = v_day;
  return jsonb_build_object('day_id', v_day,
    'report_number', (select report_number from daily_reports where id = v_day));
end $$;

-- Borra una carga; si el día queda vacío, borra también el día.
create or replace function public.rdm_delete_part(p_part_id uuid) returns jsonb
language plpgsql set search_path = public as $$
declare v_day uuid; v_left int;
begin
  delete from report_parts where id = p_part_id returning day_id into v_day;
  if v_day is null then
    return jsonb_build_object('day_id', null, 'day_deleted', false);
  end if;
  select count(*) into v_left from report_parts where day_id = v_day;
  if v_left = 0 then
    delete from daily_reports where id = v_day;
  end if;
  return jsonb_build_object('day_id', v_day, 'day_deleted', v_left = 0);
end $$;

-- Resumen por proyecto para la lista de proyectos.
create or replace view public.project_report_stats with (security_invoker = true) as
  select project_id, count(*)::int as reports, max(report_date) as last_date
  from public.daily_reports group by project_id;

-- ---------------------------------------------------------------------
-- Preguntas de cada montaje (configurables desde Ajustes)
-- ---------------------------------------------------------------------
delete from public.form_fields where form = 'reporte';
alter table public.form_fields drop constraint if exists form_fields_input_type_check;
alter table public.form_fields add constraint form_fields_input_type_check check (input_type in (
  'text', 'textarea', 'number', 'date', 'email', 'tel', 'yesno',
  'select', 'multiselect', 'people', 'images'));
insert into public.form_fields (form, field_key, label, pdf_label, input_type, required, sort_order, builtin, help_text) values
  ('reporte', 'operarios',         'Tareas realizadas por',                    'Operarios',                    'people',   true,  10, true, null),
  ('reporte', 'tareas',            'Tareas realizadas',                        null,                           'textarea', true,  20, true, null),
  ('reporte', 'fotos',             'Imágenes de las tareas',                   null,                           'images',   false, 30, true, null),
  ('reporte', 'dificultades',      'Dificultades / Inconvenientes',            'Observaciones',                'textarea', false, 40, true, 'Problemas, demoras o impedimentos del día. En el PDF para el cliente figura como «Observaciones».'),
  ('reporte', 'dificultades_fotos','Imágenes de dificultades',                 null,                           'images',   false, 50, true, null),
  ('reporte', 'planificadas',      'Tareas planificadas para el día siguiente', null,                          'textarea', false, 60, true, null);

-- ---------------------------------------------------------------------
-- Permisos (etapa de desarrollo, como el resto)
-- ---------------------------------------------------------------------
alter table public.daily_reports enable row level security;
alter table public.report_parts enable row level security;
alter table public.report_sections enable row level security;
create policy "dev all" on public.daily_reports for all to anon, authenticated using (true) with check (true);
create policy "dev all" on public.report_parts for all to anon, authenticated using (true) with check (true);
create policy "dev all" on public.report_sections for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.daily_reports, public.report_parts, public.report_sections to anon, authenticated;
grant all on public.daily_reports, public.report_parts, public.report_sections to service_role;
grant select on public.project_report_stats to anon, authenticated, service_role;
grant execute on function public.rdm_save_part(uuid, date, uuid, jsonb, jsonb, text) to anon, authenticated;
grant execute on function public.rdm_delete_part(uuid) to anon, authenticated;
