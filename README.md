# Edelflex · Reportes de Montaje (RDM)

App web (mobile-first) para cargar **reportes diarios de montaje** de proyectos. Es la app análoga a
*Edelflex Service Reports* (RDS): misma estética, mismo formato de PDF y el mismo esquema de envío de mails.

## Flujo

1. **Proyectos** → *Nuevo proyecto*: información general (cliente, nombre del proyecto, OV, ubicación,
   contacto, teléfono, email).
2. Dentro del proyecto → **Nuevo reporte diario**:
   - Fecha (por defecto, hoy; editable)
   - Tareas realizadas por (personal Edelflex de Ajustes + nombres a mano)
   - Tareas realizadas: **grupos de texto + imágenes** (ej. "Montaje mecánico", "Montaje electroneumático")
   - Imágenes generales
   - Observaciones / Tareas pendientes
   - **Conformidad del cliente** (Muy conforme / Conforme / Poco conforme / No conforme) + comentario opcional
   - **Firmas**: cliente (o "cliente no presente") y Edelflex, con aclaración
3. Al guardar: se suben fotos y firmas, se genera el PDF (numeración `RDM-00001`, `RDM-00002`, …) y se envía
   **un mail interno** con el PDF adjunto al destinatario principal (y copias) configurados en Ajustes.
   El mail incluye los datos del cliente y un texto sugerido para reenviárselo.

Los borradores se guardan solos en el dispositivo (IndexedDB) mientras se carga el reporte.

### Ajustes (solo administradores)
- Usuarios (crear, rol, habilitar, cambiar contraseña, eliminar)
- Personal Edelflex (opciones de "Tareas realizadas por")
- Notificaciones por email: destinatario principal, copias (CC), remitente
- Encabezado del PDF: 3 líneas de título (admiten `{proyecto}`, `{cliente}`, `{ov}`, `{ubicacion}`),
  código de formulario y fecha de revisión (vacíos por ahora)
- **Configurador de preguntas** del proyecto y del reporte diario: editar texto, nombre en PDF, tipo,
  obligatorio, opciones, ayuda; ordenar (↑/↓); activar/desactivar; agregar y eliminar.
  Las preguntas originales no se eliminan (se pueden desactivar). La conformidad y las firmas son fijas.

## Stack

- React 19 + TypeScript + Vite + Tailwind CSS v4 + React Router
- Supabase: Postgres + Storage (bucket `rdm-files`) + Edge Function `send-rdm-email`
- jsPDF (PDF dibujado, mismo formato que la planilla RDS), react-signature-canvas, idb-keyval
- Resend para el envío de mails

## Puesta en marcha

### 1. Supabase
1. Ejecutar `supabase/migrations/0001_init.sql` (SQL Editor o `supabase db push`).
   Crea tablas, numeración RDM, bucket de archivos y el usuario inicial **admin / CLAVE.RDM**
   (cambiar la contraseña desde Ajustes).
2. Deployar la función: `supabase functions deploy send-rdm-email --no-verify-jwt`.
3. En *Edge Functions → Secrets* cargar `RESEND_API_KEY` (la misma clave de Resend que usa RDS sirve).
   Opcional: `RESEND_FROM` como remitente por defecto.

### 2. Frontend
```bash
cp .env.example .env.local   # completar URL y anon key del proyecto Supabase
npm install
npm run dev
```
En Vercel: importar el repo, framework *Vite*, y cargar `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`.

## Modelo de datos

| Tabla | Contenido |
|---|---|
| `projects` | Datos generales del proyecto en `data` (jsonb por `field_key`), `status` activo/cerrado |
| `daily_reports` | Un reporte diario: `report_number` (RDM-NNNNN), `report_date`, respuestas en `data`, conformidad, firmas, `pdf_url`, estado del mail |
| `form_fields` | Configurador: preguntas de `proyecto` y `reporte` |
| `staff` | Personal Edelflex |
| `app_users` | Usuarios (contraseña bcrypt; login vía función `app_login`) |
| `app_settings` | Destinatario, remitente, encabezado del PDF |
| `email_settings` | Copias (CC) |

Storage (`rdm-files`): `rdm/{project_id}/{report_id}/fotos/*.jpg`, `…/firmas/*.png`, `…/RDM-00001.pdf`.

## Para la migración a un entorno seguro

Igual que RDS, esta etapa usa la clave pública (anon) con políticas permisivas para avanzar rápido.
Mejoras respecto de RDS: la contraseña se valida en la base (bcrypt) y el hash no es legible con la clave
anon. Al pasar a producción:
- Reemplazar el login propio por Supabase Auth y escribir RLS por usuario/rol.
- Restringir `app_create_user` / `app_set_password` a administradores autenticados.
- Hacer privado el bucket y servir fotos/PDF con URLs firmadas.
- Activar la verificación de JWT en `send-rdm-email`.
