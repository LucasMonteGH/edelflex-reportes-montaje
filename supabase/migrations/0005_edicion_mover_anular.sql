-- =====================================================================
-- Lógica de edición:
--  * Cambiar la fecha de una carga = moverla (entera) al RDM de esa fecha.
--  * Mover UN montaje de una carga a otra fecha (nace una carga nueva allá;
--    la firma queda con la carga original). Si era el único montaje de la
--    carga, se mueve la carga entera (con su firma).
--  * Un RDM que queda sin cargas NO se borra: queda "anulado" y su número
--    no se reutiliza. Si después se carga algo en ese proyecto y fecha, el
--    mismo RDM se reactiva.
-- Todo es por proyecto: la numeración es compartida y correlativa entre
-- proyectos, pero cada RDM pertenece a un único proyecto y fecha.
-- =====================================================================

alter table public.daily_reports
  add column if not exists status text not null default 'activo' check (status in ('activo', 'anulado')),
  add column if not exists void_reason text;

-- Busca o crea el día (proyecto + fecha); si estaba anulado, lo reactiva.
create or replace function public.rdm_get_day(p_project_id uuid, p_date date) returns uuid
language plpgsql set search_path = public as $$
declare v_day uuid;
begin
  select id into v_day from daily_reports where project_id = p_project_id and report_date = p_date for update;
  if v_day is null then
    begin
      insert into daily_reports (project_id, report_date) values (p_project_id, p_date) returning id into v_day;
    exception when unique_violation then
      select id into v_day from daily_reports where project_id = p_project_id and report_date = p_date for update;
    end;
  end if;
  update daily_reports set status = 'activo', void_reason = null where id = v_day and status = 'anulado';
  return v_day;
end $$;

-- Si un día quedó sin cargas, lo anula (no lo borra).
create or replace function public.rdm_void_if_empty(p_day uuid, p_reason text) returns boolean
language plpgsql set search_path = public as $$
begin
  if exists (select 1 from report_parts where day_id = p_day) then return false; end if;
  update daily_reports set status = 'anulado', void_reason = p_reason, pdf_url = null where id = p_day;
  return true;
end $$;

create or replace function public.rdm_save_part(
  p_project_id uuid, p_date date, p_part_id uuid, p_part jsonb, p_sections jsonb, p_user text
) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_day uuid;
  v_old_day uuid;
  v_old_date date;
  v_old_num text;
  v_dup text;
  v_new_num text;
  v_voided boolean := false;
begin
  if jsonb_typeof(p_sections) <> 'array' or jsonb_array_length(p_sections) = 0 then
    raise exception 'SIN_MONTAJES';
  end if;
  select x->>'montaje' into v_dup
    from jsonb_array_elements(p_sections) x group by 1 having count(*) > 1 limit 1;
  if v_dup is not null then raise exception 'MONTAJE_DUPLICADO:%', v_dup; end if;

  select p.day_id, d.report_date, d.report_number into v_old_day, v_old_date, v_old_num
    from report_parts p join daily_reports d on d.id = p.day_id where p.id = p_part_id;

  v_day := rdm_get_day(p_project_id, p_date);
  if v_old_day is null then
    insert into report_parts (id, day_id, created_by) values (p_part_id, v_day, p_user);
  elsif v_old_day <> v_day then
    -- Cambio de fecha: la carga pasa al día nuevo (sus montajes se reinsertan abajo).
    update report_parts set day_id = v_day where id = p_part_id;
  end if;

  update report_parts set
    conformity = nullif(p_part->>'conformity', ''),
    client_comment = nullif(p_part->>'client_comment', ''),
    client_signature_url = nullif(p_part->>'client_signature_url', ''),
    client_signature_name = nullif(p_part->>'client_signature_name', ''),
    edelflex_signature_url = nullif(p_part->>'edelflex_signature_url', ''),
    edelflex_signature_name = nullif(p_part->>'edelflex_signature_name', '')
  where id = p_part_id;

  -- Montajes que se sacaron de la carga (o que quedaron en el día viejo).
  delete from report_sections s
   where s.part_id = p_part_id
     and (s.day_id <> v_day or s.montaje not in (select x->>'montaje' from jsonb_array_elements(p_sections) x));

  insert into report_sections (part_id, day_id, montaje, data)
  select p_part_id, v_day, x->>'montaje', coalesce(x->'data', '{}'::jsonb)
    from jsonb_array_elements(p_sections) x
  on conflict (day_id, montaje) do update
    set data = excluded.data
    where report_sections.part_id = excluded.part_id;

  select x->>'montaje' into v_dup
    from jsonb_array_elements(p_sections) x
   where not exists (select 1 from report_sections s
                      where s.day_id = v_day and s.montaje = x->>'montaje' and s.part_id = p_part_id)
   limit 1;
  if v_dup is not null then raise exception 'MONTAJE_DUPLICADO:%', v_dup; end if;

  select report_number into v_new_num from daily_reports where id = v_day;
  if v_old_day is not null and v_old_day <> v_day then
    v_voided := rdm_void_if_empty(v_old_day, 'Su contenido se movió a ' || v_new_num || ' (' || to_char(p_date, 'DD/MM/YYYY') || ')');
    update daily_reports set email_status = 'pendiente' where id = v_old_day;
  end if;

  update daily_reports set email_status = 'pendiente' where id = v_day;
  return jsonb_build_object(
    'day_id', v_day, 'report_number', v_new_num,
    'moved', v_old_day is not null and v_old_day <> v_day,
    'old_day_id', v_old_day, 'old_report_number', v_old_num, 'old_date', v_old_date, 'old_day_voided', v_voided);
end $$;

-- Mueve UN montaje a otra fecha. Si era el único de su carga, mueve la carga entera.
create or replace function public.rdm_move_section(p_section_id uuid, p_date date, p_user text) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_sec report_sections%rowtype;
  v_project uuid;
  v_old_date date;
  v_old_num text;
  v_day uuid;
  v_new_num text;
  v_part uuid;
  v_alone boolean;
  v_voided boolean;
begin
  select * into v_sec from report_sections where id = p_section_id for update;
  if v_sec.id is null then raise exception 'NO_ENCONTRADO'; end if;
  select project_id, report_date, report_number into v_project, v_old_date, v_old_num from daily_reports where id = v_sec.day_id;
  if v_old_date = p_date then raise exception 'MISMA_FECHA'; end if;

  v_day := rdm_get_day(v_project, p_date);
  if exists (select 1 from report_sections where day_id = v_day and montaje = v_sec.montaje) then
    raise exception 'MONTAJE_DUPLICADO:%', v_sec.montaje;
  end if;
  v_alone := not exists (select 1 from report_sections where part_id = v_sec.part_id and id <> v_sec.id);
  if v_alone then
    update report_parts set day_id = v_day where id = v_sec.part_id;
    v_part := v_sec.part_id;
  else
    insert into report_parts (day_id, created_by) values (v_day, p_user) returning id into v_part;
  end if;
  update report_sections set day_id = v_day, part_id = v_part where id = v_sec.id;

  select report_number into v_new_num from daily_reports where id = v_day;
  v_voided := rdm_void_if_empty(v_sec.day_id, 'Su contenido se movió a ' || v_new_num || ' (' || to_char(p_date, 'DD/MM/YYYY') || ')');
  update daily_reports set email_status = 'pendiente' where id in (v_day, v_sec.day_id);
  return jsonb_build_object(
    'day_id', v_day, 'report_number', v_new_num, 'montaje', v_sec.montaje, 'whole_part', v_alone,
    'old_day_id', v_sec.day_id, 'old_report_number', v_old_num, 'old_date', v_old_date, 'old_day_voided', v_voided);
end $$;

-- Borra una carga; si el día queda vacío, se anula (no se borra).
drop function if exists public.rdm_delete_part(uuid);
create or replace function public.rdm_delete_part(p_part_id uuid) returns jsonb
language plpgsql set search_path = public as $$
declare v_day uuid; v_voided boolean;
begin
  delete from report_parts where id = p_part_id returning day_id into v_day;
  if v_day is null then
    return jsonb_build_object('day_id', null, 'day_voided', false);
  end if;
  v_voided := rdm_void_if_empty(v_day, 'Se eliminaron todas sus cargas');
  update daily_reports set email_status = 'pendiente' where id = v_day;
  return jsonb_build_object('day_id', v_day, 'day_voided', v_voided);
end $$;

-- La lista de proyectos cuenta solo los reportes activos.
create or replace view public.project_report_stats with (security_invoker = true) as
  select project_id, count(*)::int as reports, max(report_date) as last_date
  from public.daily_reports where status = 'activo' group by project_id;

grant execute on function public.rdm_get_day(uuid, date) to anon, authenticated;
grant execute on function public.rdm_void_if_empty(uuid, text) to anon, authenticated;
grant execute on function public.rdm_move_section(uuid, date, text) to anon, authenticated;
grant execute on function public.rdm_delete_part(uuid) to anon, authenticated;
grant select on public.project_report_stats to anon, authenticated, service_role;
