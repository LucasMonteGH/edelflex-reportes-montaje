# Edelflex · Reportes de Montaje (RDM)

App web (mobile-first) para cargar **reportes diarios de montaje** de proyectos. Es la app análoga a
*Edelflex Service Reports* (RDS): misma estética, mismo formato de PDF y el mismo esquema de envío de mails.

## Flujo

1. **Proyectos** → *Nuevo proyecto*: información general (cliente, nombre del proyecto, OV, ubicación,
   contacto, teléfono, email).
2. Dentro del proyecto → **Nuevo reporte diario** (una *carga*):
   - Fecha (por defecto, hoy).
   - Uno o más **montajes**, cada uno con su desplegable (Montaje mecánico / Montaje eléctrico /
     Puesta en marcha – PEM) y sus preguntas: operarios, tareas realizadas, imágenes (opcional),
     dificultades / inconvenientes (+ imágenes, opcional) y tareas planificadas para el día siguiente.
   - **Conformidad y firmas** (opcional, plegado): conformidad, comentario, firma del cliente y de Edelflex.
3. **Varios dispositivos en paralelo:** todas las cargas de un proyecto en una misma fecha se juntan en
   **un único reporte del día** (`RDM-00001`, numeración correlativa sin saltos). Un mismo montaje no se
   puede cargar dos veces el mismo día: la app lo marca y la base lo impide aunque dos celulares guarden a
   la vez (función `rdm_save_part`).
4. **Cada carga dispara un mail** con el PDF del día completo hasta ese momento. El mail lista los tres
   montajes: los cargados (con operarios y quién/cuándo) y el resto como "Sin reporte para este día".
5. **PDF:** un bloque por montaje. Firmas: si firmaron varias cargas, cada firma va debajo de su(s)
   montaje(s); si firmó una sola, va al final; si nadie firmó, no hay sección de firmas.

Los borradores se guardan solos en el dispositivo (IndexedDB) mientras se carga.

### Edición

Desde el reporte del día, **Editar reporte** abre todos los montajes del día juntos (los que el usuario puede
editar: admin todos, usuario los suyos). Cada montaje tiene su **fecha**, tipo, preguntas y **Quitar**; la
conformidad y las firmas de cada carga se editan en la misma pantalla. Al guardar sale **un mail por cada
reporte afectado** con el resumen ("Se actualizó…", "Se movió … a RDM-…", "Se sumó … movido desde…", "Se quitó…").

- Cambiar la fecha de un montaje lo pasa al RDM de esa fecha (se crea si no existe) con sus textos y fotos. La
  firma queda con su carga; si era el último montaje de la carga, la firma se va con él.
- No se puede mover un montaje a un día que ya lo tiene (la app lo marca y la base lo impide).

- Un RDM que se queda sin cargas **se anula** (no se borra): queda en la lista como "Anulado", su número
  no se reutiliza y el mail avisa "ANULADO". Si después se carga algo en ese proyecto y fecha, el mismo RDM
  se reactiva.
- Nunca se puede mover un montaje a un día que ya lo tiene (lo bloquea la base).
- Numeración compartida entre proyectos y correlativa (`rdm_counter`): nunca retrocede, ni siquiera si se
  borra un proyecto entero.



### Ajustes (solo administradores)
- Usuarios (crear, rol, habilitar, cambiar contraseña, eliminar)
- Personal Edelflex (opciones de "Tareas realizadas por")
- Notificaciones por email: destinatario principal, copias (CC), remitente
- Encabezado del PDF: 3 líneas de título (admiten `{proyecto}`, `{cliente}`, `{ov}`, `{ubicacion}`),
  código de formulario y fecha de revisión (vacíos por ahora)
- **Configurador de preguntas** del proyecto y del reporte diario: editar texto, nombre en PDF, tipo,
  obligatorio, opciones, ayuda; ordenar (↑/↓); activar/desactivar; agregar y eliminar.
  Las preguntas originales no se eliminan (se pueden desactivar). La conformidad y las firmas son fijas.

## Mails a más de una persona (sin dominio verificado)

Sin dominio verificado, Resend solo entrega al dueño de cada cuenta. Para sumar destinatarios:
1. La persona crea una cuenta gratis en resend.com **con su propio mail** y genera una API Key
   (*API Keys → Create API Key*, permiso *Sending access*).
2. En la app: *Ajustes → Notificaciones por email → Destinatarios con cuenta propia de Resend* → agregar su
   mail. La app muestra el nombre del secreto que le corresponde (`RESEND_API_KEY_2`, `_3`, …).
3. La persona (o el admin de Supabase) carga la clave en Supabase → *Edge Functions → Secrets* con ese nombre.
4. Cada reporte se le envía con su propia clave. Si falta la clave o falla, el reporte lo indica
   ("Enviado, pero no a: …") y el mail principal sale igual.

Cuando se verifique el dominio (edelflex.com) en Resend, alcanza con poner el remitente en Ajustes y usar
*Copias (CC)*.

## Stack

- React 19 + TypeScript + Vite + Tailwind CSS v4 + React Router
- Supabase: Postgres + Storage (bucket `rdm-files`) + Edge Function `send-rdm-email`
- jsPDF (PDF dibujado, mismo formato que la planilla RDS), react-signature-canvas, idb-keyval
- Resend para el envío de mails

## Puesta en marcha

### 1. Supabase
1. Ejecutar las migraciones de `supabase/migrations/` en orden (SQL Editor o `supabase db push`).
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
| `daily_reports` | El **día** de un proyecto: `report_number` (RDM-NNNNN), `report_date`, `pdf_url`, estado del mail. Único por (proyecto, fecha) |
| `report_parts` | Cada **carga** (dispositivo): conformidad, comentario y firmas (opcionales), `created_by` |
| `report_sections` | Cada **montaje** de una carga (`mecanico`/`electrico`/`pem`) con sus respuestas en `data`. Único por (día, montaje) |
| `form_fields` | Configurador: preguntas de `proyecto` y de cada montaje (`reporte`) |
| `staff` | Personal Edelflex |
| `app_users` | Usuarios (contraseña bcrypt; login vía función `app_login`) |
| `app_settings` | Destinatario, remitente, encabezado del PDF |
| `email_settings` | Copias (CC) |

Storage (`rdm-files`): `rdm/{project_id}/{fecha}/{carga_id}/fotos|firmas/…` y el PDF del día en `rdm/{project_id}/{fecha}/RDM-00001.pdf`.

## Para la migración a un entorno seguro

Igual que RDS, esta etapa usa la clave pública (anon) con políticas permisivas para avanzar rápido.
Mejoras respecto de RDS: la contraseña se valida en la base (bcrypt) y el hash no es legible con la clave
anon. Al pasar a producción:
- Reemplazar el login propio por Supabase Auth y escribir RLS por usuario/rol.
- Restringir `app_create_user` / `app_set_password` a administradores autenticados.
- Hacer privado el bucket y servir fotos/PDF con URLs firmadas.
- Activar la verificación de JWT en `send-rdm-email`.
