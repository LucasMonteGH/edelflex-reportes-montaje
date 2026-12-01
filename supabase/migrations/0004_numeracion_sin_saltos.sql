-- Numeración correlativa SIN saltos (RDM-00001, 00002, …).
-- Antes, con una secuencia, cada carga nueva sobre un día existente
-- consumía un número aunque no se usara. Ahora el número es max+1 bajo un
-- candado, y solo se inserta el día si todavía no existe.
create or replace function public.rdm_set_report_number() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.report_number is null then
    perform pg_advisory_xact_lock(hashtext('rdm_report_number'));
    select 'RDM-' || lpad((coalesce(max(substring(report_number from 5)::int), 0) + 1)::text, 5, '0')
      into new.report_number from public.daily_reports;
  end if;
  return new;
end $$;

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
    select id into v_day from daily_reports where project_id = p_project_id and report_date = p_date;
    if v_day is null then
      begin
        insert into daily_reports (project_id, report_date) values (p_project_id, p_date) returning id into v_day;
      exception when unique_violation then
        select id into v_day from daily_reports where project_id = p_project_id and report_date = p_date;
      end;
    end if;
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

