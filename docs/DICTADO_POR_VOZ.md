# Dictado por voz (beta) — documentación técnica

Prototipo construido sobre la app **RDM (Reportes Diarios de Montaje)**, pensado para ser portable al
entorno corporativo (TST: FastAPI + PostgreSQL + Keycloak). Responde al informe de IT del 03/12/2026.

**Estado:** desarrollado y desplegado, **desactivado** (`app_settings.voice_enabled = false`). Falta la
`OPENAI_API_KEY`; sin ella no se probó el circuito con IA real (ver §7).

## 1. Qué hace

En cada montaje del formulario (reporte nuevo y edición) aparece el botón **Dictar por voz**:

1. El técnico graba (máx. 120 s).
2. La app sube el audio y crea un **trabajo asíncrono**; recibe un id.
3. El servidor transcribe, interpreta contra los campos de ese montaje y genera una respuesta hablada.
4. La app consulta el estado cada 1,5 s. Al terminar:
   - **aplica** los campos completados que el técnico no tocó mientras tanto,
   - muestra **Revisar** (dudosos, correcciones y campos editados en paralelo) con botones *Usar esto* / *Descartar*,
   - muestra **Falta** (obligatorios vacíos) y los **dice en voz alta**.
5. El técnico responde por voz (se envía el historial de la conversación) o completa a mano, y guarda con el
   botón de siempre. **El dictado nunca guarda.**

Fotos, firmas, conformidad, fecha y cierre siguen siendo acciones manuales.

## 2. Arquitectura y archivos

| Parte | Archivo | Depende de | Para portar a TST |
|---|---|---|---|
| Captura, envío, sondeo y aplicación segura | `src/lib/voice.ts` | `supabase.storage` (subida) y `supabase.functions.invoke` | Reemplazar `startVoiceJob` / `voiceJobStatus` por llamadas a la API de RDS. `planApply` es puro |
| Componente de pantalla | `src/components/VoiceAssistant.tsx` | `voice.ts`, `loadStaff()` | Reutilizable (React). Recibe `getState()` y `onApply()` |
| Integración en formularios | `src/pages/ReportFormPage.tsx`, `src/pages/DayEditPage.tsx` | — | Adaptar al formulario de RDS |
| Validación de la salida de la IA | `supabase/functions/rdm-voice/logic.ts` | Nada (TypeScript puro) | Portar a Python 1:1 (tests en `test/`) |
| Orquestación (trabajo, IA, voz, limpieza) | `supabase/functions/rdm-voice/index.ts` | Supabase Edge Functions (Deno), Storage, OpenAI | Reescribir como endpoint FastAPI + worker |
| Persistencia | `supabase/migrations/0008_dictado_por_voz.sql` | PostgreSQL + Supabase Storage | Tabla `voice_jobs` en PostgreSQL 16; audios en el almacenamiento privado |

**Dependencias de Supabase a sustituir:** Edge Functions (Deno), Storage (bucket privado `rdm-voice`),
`EdgeRuntime.waitUntil` (procesamiento en segundo plano), cliente `@supabase/supabase-js`.
**Externo:** API de OpenAI (salida HTTPS a `api.openai.com`).

## 3. Contrato de la API (`rdm-voice`)

Todas las llamadas son `POST` con JSON. Hoy la identidad se pasa como `userId` (login propio de la app);
en TST debe salir del token OIDC de Keycloak.

### `create`
```json
{
  "action": "create",
  "userId": "uuid",
  "audioPath": "audio/{userId}/{uuid}.webm",
  "mime": "audio/webm",
  "durationSec": 34,
  "uploadMs": 820,
  "context": {
    "projectLabel": "Automatización Planta 3 · Laboratorio CDV",
    "montaje": "mecanico | electrico | pem | \"\"",
    "montajesDisponibles": ["mecanico", "pem"],
    "fields": [{ "key": "tareas", "label": "Tareas realizadas", "type": "textarea", "required": true, "options": null }],
    "values": { "tareas": "texto actual o null" },
    "staff": ["Imende Gustavo Jorge", "…"],
    "history": [{ "transcript": "dictado anterior", "reply": "respuesta anterior" }]
  }
}
```
→ `{ "ok": true, "jobId": "uuid" }` (responde enseguida; el procesamiento sigue en segundo plano).

### `status`
`{ "action": "status", "userId": "uuid", "jobId": "uuid" }`
→ `{ "ok": true, "status": "pendiente|transcribiendo|interpretando|respondiendo|listo|error", "transcript": "…", "result": VoiceResult|null, "ttsUrl": "link firmado 10 min"|null, "error": "…"|null }`

### `check` (solo administradores)
→ `{ "ok": true, "keyLoaded": bool, "keyOk": bool, "keyError": string|null, "models": {…} }`

### `VoiceResult` (salida validada)
```json
{
  "transcript": "hoy con Gustavo montamos las cuatro válvulas…",
  "fields": [
    { "key": "tareas", "status": "completado", "kind": "nuevo", "value": "- Se montaron las 4 válvulas…" },
    { "key": "operarios", "status": "revisar", "kind": "nuevo", "value": ["Imende Gustavo Jorge", "Pedro"],
      "note": "\"Pedro\" no está en la lista de personal" },
    { "key": "planificadas", "status": "no_mencionado", "kind": "nuevo", "value": null }
  ],
  "missing": [{ "key": "planificadas", "label": "Tareas planificadas para el día siguiente",
                "question": "¿Qué tienen previsto para mañana?" }],
  "spoken_reply": "Cargué las tareas y los operarios. ¿Qué tienen previsto para mañana?"
}
```
- `status`: `completado` (se aplica), `revisar` (requiere confirmación), `no_mencionado` (**no** equivale a "no"; nunca carga valor).
- `kind`: `nuevo` (agrega) o `correccion` (corrige un valor existente → siempre a revisar).
- `value` según tipo: texto → `string`; `people`/`multiselect` → `string[]`; `yesno` → `boolean`; `number` → `string`; `date` → `YYYY-MM-DD`; `select` → opción exacta.
- `_montaje` es un pseudo-campo para el tipo de montaje (solo valores de `montajesDisponibles`).

## 4. Reglas de seguridad de datos (implementadas)

**Servidor** (`logic.ts`, no confía en la IA):
- Ignora campos que no existen, imágenes y claves duplicadas.
- `no_mencionado` → valor nulo aunque la IA mande algo.
- Tipos: número inválido, fecha inválida u opción inexistente → `revisar` (sin aplicar).
- Personas: se mapean a la lista de personal (sin acentos, por palabras). Ambiguos ("Varas" → 2 personas) o
  desconocidos → `revisar` con nota.
- Faltantes = obligatorios vacíos después de la propuesta; lo que está "a revisar" no se vuelve a preguntar.
- Si la IA responde mal formado, no se rompe: resultado vacío + faltantes.

**App** (`planApply` en `voice.ts`):
- Guarda una foto del formulario al enviar el audio. Al llegar el resultado, **si el técnico cambió un campo
  mientras se procesaba, no se pisa**: va a "Revisar" con la nota "Lo editaste mientras se procesaba el audio".
- Solo aplica automáticamente `completado` + `nuevo`. Correcciones y dudosos esperan confirmación.
- Nada se guarda en la base hasta que el técnico toca *Guardar*.

## 5. Proveedor y modelos

Configurables por variables de entorno de la función (secretos de Supabase):

| Variable | Default | Uso |
|---|---|---|
| `OPENAI_API_KEY` | — (obligatoria) | Clave del proyecto en platform.openai.com |
| `OPENAI_TRANSCRIBE_MODEL` | `whisper-1` | Audio → texto (`/v1/audio/transcriptions`, idioma `es`, vocabulario técnico + personal como *prompt*) |
| `OPENAI_TEXT_MODEL` | `gpt-4o-mini` | Interpretación con salida JSON estricta (`/v1/chat/completions`, `response_format: json_schema`, `temperature 0.1`) |
| `OPENAI_TTS_MODEL` | `tts-1` | Respuesta hablada (`/v1/audio/speech`, mp3) |
| `OPENAI_TTS_VOICE` | `nova` | Voz |

Verificar en Ajustes → *Verificar configuración* que la clave y los modelos respondan; si OpenAI retiró algún
modelo, cambiar la variable sin tocar código. El *prompt* está versionado en `index.ts` (`SYSTEM_PROMPT`).

## 6. Conservación de datos y límites

- **Audio:** se borra apenas se procesa (con éxito o error). Audios huérfanos (subidos sin trabajo) se borran a la hora.
- **Transcripción, resultado y respuesta hablada:** en `voice_jobs` / `rdm-voice/tts/`, se borran a los **7 días**.
- El bucket `rdm-voice` es **privado**: la app solo puede subir en `audio/`; no puede leer ni borrar. La respuesta
  hablada se entrega con link firmado de 10 minutos.
- Límites: 6 MB por audio, 120 s, 40 dictados por usuario por hora, 400 por día en total. Recomendado además un
  **tope de gasto mensual** en el proyecto de OpenAI.
- Por la API, OpenAI no usa los datos para entrenar modelos (se puede pedir retención cero a nivel organización).

## 7. Pruebas

**Hechas (sin clave de OpenAI):**
- Validación de la salida de la IA: 13 casos (`npm run test:voz`): nombres ambiguos y desconocidos, número
  inválido, opción inexistente, campos inventados, imágenes, "no mencionado" ≠ "no", faltantes, respuesta rota.
- Función desplegada: sin sesión → 401; dictado apagado → 403; trabajo ajeno/inexistente → 404; `check` sin
  clave → `keyLoaded: false`.
- Storage: subir en `audio/` permitido; leer audio → denegado; subir fuera de `audio/` → denegado.
- Pantalla (Chromium con micrófono simulado, Pixel 7): grabación con contador, envío, error claro sin clave,
  **el texto escrito a mano durante la grabación se conserva y el formulario sigue editable**.

**Pendientes (requieren `OPENAI_API_KEY`):** las de §7 del informe de IT — dictado de 30 s (tiempos por etapa),
ruido de planta, respuestas sucesivas, edición simultánea con resultado real, corte/reconexión, falla de
IA/voz, Android e iPhone reales, costo por reporte.

**Métricas:** cada trabajo guarda en `voice_jobs.metrics` los tiempos (`upload_ms`, `transcribe_ms`,
`interpret_ms`, `tts_ms`, `total_ms`), segundos de audio, formato, modelos y tokens:
```sql
select created_at, status, metrics->>'audio_seconds' seg, metrics->>'total_ms' ms_total,
       metrics->>'transcribe_ms' ms_stt, metrics->>'interpret_ms' ms_ia, metrics->>'tts_ms' ms_voz,
       metrics->'usage'->>'total_tokens' tokens, error
from voice_jobs order by created_at desc;
```

## 8. Cómo activarlo

1. Cargar `OPENAI_API_KEY` en Supabase → Edge Functions → Secrets.
2. En la app: Ajustes → *Dictado por voz (beta)* → *Verificar configuración* → activar.

## 9. Qué hay que adaptar para TST

| Tema | Hoy (prototipo) | En TST |
|---|---|---|
| Identidad | `userId` del login propio, validado contra `app_users` | Token OIDC (Keycloak) en el backend; quitar `userId` del cuerpo |
| Subida de audio | Supabase Storage (bucket privado) | Endpoint de carga de RDS: habilitar tipos `audio/*`, tamaño ~6 MB y plazo ≥ 20 s para esa ruta; ajustar el límite del proxy (hoy 64 KiB por defecto) |
| Procesamiento | Edge Function + `EdgeRuntime.waitUntil` | Endpoint FastAPI que crea el trabajo y lo encola en el procesamiento diferido existente; la llamada a IA **fuera** de transacciones |
| Sondeo de estado | `status` cada 1,5 s | Mismo patrón (respuestas < 5 s) |
| Borrador | Estado local del formulario (IndexedDB) | Borrador del servidor: vincular el trabajo a la **versión del borrador y del formulario**; al aplicar, volver a comprobar permisos, estado y versión (`If-Match`) |
| Campos | Preguntas configurables del montaje (`form_fields`) | Campos de RDS por tipo de reporte (PHE, placas, servicio general), con sus dependencias |
| Personal | Tabla `staff` | Catálogo de técnicos de RDS |
| Respuesta hablada | mp3 en Storage + link firmado | Archivo privado servido por el backend |
| Salida a internet | Supabase → OpenAI | Servidor TST → `api.openai.com` (HTTPS) |
| Red del usuario | Internet | FortiClient/VPN; los celulares deben resolver `*.lab.edelflex.com` y confiar en la CA interna |

Commit de partida del prototipo: ver `git log` de este repositorio (rama `main`); los cambios del dictado están en
los commits que mencionan "Dictado por voz".
