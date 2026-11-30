-- Resumen por proyecto (cantidad de reportes y último día) para la lista de
-- proyectos, sin traer todos los reportes (PostgREST corta en 1000 filas).
create or replace view public.project_report_stats with (security_invoker = true) as
  select project_id, count(*)::int as reports, max(report_date) as last_date
  from public.daily_reports group by project_id;
grant select on public.project_report_stats to anon, authenticated, service_role;
