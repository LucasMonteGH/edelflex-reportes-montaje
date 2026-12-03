-- =====================================================================
-- Dictado por voz (beta). Procesamiento asíncrono:
--   1. la app sube el audio al bucket privado rdm-voice,
--   2. crea un "trabajo" (voice_jobs) y recibe su id,
--   3. la función rdm-voice transcribe, interpreta y arma la respuesta
--      hablada en segundo plano,
--   4. la app consulta el estado del trabajo hasta que está listo.
-- El audio se borra apenas se procesa. Los trabajos (con la transcripción)
-- se borran a los 7 días. Ver docs/DICTADO_POR_VOZ.md.
-- =====================================================================

create table if not exists public.voice_jobs (
  id uuid primary key default gen_random_uuid(),
  created_by uuid,                 -- app_users.id
  status text not null default 'pendiente'
    check (status in ('pendiente', 'transcribiendo', 'interpretando', 'respondiendo', 'listo', 'error')),
  audio_path text,                 -- se vacía al borrar el audio
  input jsonb not null default '{}'::jsonb,   -- contexto enviado (campos, valores, personal, historial)
  transcript text,
  result jsonb,                    -- salida validada (contrato en docs/DICTADO_POR_VOZ.md)
  tts_path text,                   -- respuesta hablada (mp3) en rdm-voice
  error text,
  metrics jsonb not null default '{}'::jsonb, -- tiempos por etapa, modelos, tokens, segundos de audio
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists voice_jobs_user_idx on public.voice_jobs (created_by, created_at desc);
create trigger voice_jobs_touch before update on public.voice_jobs
  for each row execute function public.rdm_touch_updated_at();

-- La app NO lee ni escribe esta tabla directo: todo pasa por la función
-- rdm-voice (service role). Por eso RLS sin políticas para anon.
alter table public.voice_jobs enable row level security;
grant all on public.voice_jobs to service_role;

-- Bucket privado para audios y respuestas habladas.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rdm-voice', 'rdm-voice', false, 6291456,
        array['audio/webm', 'audio/mp4', 'audio/aac', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/x-m4a'])
on conflict (id) do nothing;

-- La app solo puede SUBIR audios (no leer ni borrar). La función los lee
-- con service role, y entrega la respuesta hablada con un link firmado.
create policy "rdm-voice subir audio" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'rdm-voice' and (storage.foldername(name))[1] = 'audio');

-- Interruptor (Ajustes → Dictado por voz). Apagado hasta cargar la clave.
insert into public.app_settings (key, value) values ('voice_enabled', 'false')
on conflict (key) do nothing;
