-- Numeración que nunca retrocede: aunque se borre un proyecto entero, sus
-- números RDM no se reutilizan (un número que ya salió por mail no se repite).
-- El UPDATE sobre la única fila serializa las cargas simultáneas.
create table if not exists public.rdm_counter (id int primary key default 1 check (id = 1), last_number int not null default 0);
insert into public.rdm_counter (id, last_number) values (1, 0) on conflict (id) do nothing;
alter table public.rdm_counter enable row level security;
grant select, update on public.rdm_counter to anon, authenticated;
create policy "dev all" on public.rdm_counter for all to anon, authenticated using (true) with check (true);

create or replace function public.rdm_set_report_number() returns trigger
language plpgsql set search_path = public as $$
declare v_next int;
begin
  if new.report_number is null then
    update rdm_counter
       set last_number = greatest(last_number,
             coalesce((select max(substring(report_number from 5)::int) from daily_reports), 0)) + 1
     where id = 1
     returning last_number into v_next;
    new.report_number := 'RDM-' || lpad(v_next::text, 5, '0');
  end if;
  return new;
end $$;
