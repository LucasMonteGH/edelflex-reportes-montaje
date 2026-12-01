-- No se aceptan reportes de días futuros (fecha de hoy en Argentina; México va
-- detrás, así que también queda cubierto). Aplica a cargas nuevas y a mover
-- montajes de fecha, porque ambos pasan por rdm_get_day.
create or replace function public.rdm_get_day(p_project_id uuid, p_date date) returns uuid
language plpgsql set search_path = public as $$
declare v_day uuid;
begin
  if p_date > (now() at time zone 'America/Argentina/Buenos_Aires')::date then
    raise exception 'FECHA_FUTURA';
  end if;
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
