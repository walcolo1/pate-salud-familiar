# Guía de Despliegue y Operación Manual — Paté · Salud Familiar

Esta es la guía operativa canónica para desplegar, publicar, mantener y validar **Paté · Salud Familiar** en producción bajo la arquitectura **Soberana Multi-Titular (Contrato `e8`)**:

- **Una sola PWA en Vercel** (sin backend central ni base de datos propia).
- **N backends soberanos en Google Apps Script** (una hoja de cálculo + un despliegue Web App `/exec` por cada familia titular, en su propio Google Drive).
- **Cero scopes OAuth sensibles en el navegador:** la PWA solicita exclusivamente `openid`, `email` y `profile` mediante Google Identity Services (GIS). La lectura/escritura de Google Sheets, la subida/descarga de documentos en Google Drive y la sincronización con Google Calendar se ejecutan del lado del titular dentro de su Web App `Pate.gs`.

> [!IMPORTANT]
> Todos los identificadores, correos y URLs que aparecen en este documento son **marcadores de posición sintéticos**. Sustitúyelos únicamente en tus consolas reales (Google Cloud, Vercel, Google Drive) y **nunca** los subas a Git.

---

## 1. Google Cloud Console — OAuth en Producción sin Verificación CASA

Configura el proyecto de Google Cloud donde vive el *OAuth Client ID* de la PWA:

1. **Pantalla de consentimiento OAuth (*OAuth consent screen* / *Google Auth Platform*):**
   - **Tipo de usuario (*Audience*):** `External`.
   - **Estado de publicación (*Publishing status*):** cambiar de `Testing` a **`In production`** (*Publish app*).
   - **Por qué NO requiere verificación CASA ni tiene límite de 100 usuarios:** la PWA **no** solicita scopes restringidos ni sensibles (`drive.*`, `calendar.*`, `gmail.*`). Solo solicita los scopes básicos de identidad OpenID Connect:
     - `openid`
     - `email`
     - `profile`
   - Al publicar en `In production` únicamente con esos 3 scopes no sensibles, Google elimina el tope de 100 *Test Users* y permite que **cualquier cuenta Gmail del mundo** inicie sesión en la PWA sin pantalla de advertencia OAuth y sin auditoría CASA.

2. **Credenciales (*Clients* → *Web application*):**
   - **Authorized JavaScript origins** (sin barra final `/`):
     - `https://<tu-dominio-produccion>.vercel.app` (y tu dominio personalizado si aplica)
     - `http://localhost:3000` (solo para desarrollo local)
   - **Authorized redirect URIs:** no son necesarios para Google Identity Services (*One Tap* / botón `renderButton` con entrega directa de `id_token`).
   - **Client Secret:** **NO** se usa ni se configura en Vercel ni en el repositorio. La aplicación es una PWA estática/cliente que entrega únicamente el `id_token` firmado por Google al Web App GAS del titular, donde el servidor verifica firma, `aud` y correo contra `tokeninfo`.

3. **Lista de verificación de GCP:**
   - [ ] Pantalla de consentimiento en estado **`In production`** (`External`).
   - [ ] Scopes configurados en la app OAuth: únicamente `openid`, `email`, `profile`.
   - [ ] `Authorized JavaScript origins` coincide exactamente con el origen HTTPS de producción.
   - [ ] Cero `Client Secret` guardado en variables de entorno del frontend.

---

## 2. Variables de Entorno en Vercel y Verificación Post-Despliegue de CSP

Configura las variables de entorno del proyecto en Vercel (**Settings → Environment Variables**) para los entornos *Production* y *Preview*:

| Variable | Obligatoria | Valor recomendado en producción | Propósito |
| :--- | :---: | :--- | :--- |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Sí | `<numero>-<hash>.apps.googleusercontent.com` | Identificador público del cliente OAuth Web (solo `openid email profile`). |
| `NEXT_PUBLIC_PLANTILLA_URL` | Sí | `https://docs.google.com/spreadsheets/d/<ID_PLANTILLA_MAESTRA>/copy` | Enlace `/copy` de la Plantilla Maestra para el asistente `/crear-expediente`. |
| `NEXT_PUBLIC_WEBAPP_URL` | Sí | `off` | Desactiva cualquier backend fijo por defecto y habilita el modo 100 % multi-titular / multi-familia. |

> [!WARNING]
> **Nunca** pongas la URL `/exec` personal de una familia en `NEXT_PUBLIC_WEBAPP_URL` en producción: el código retiró `URL_BACKEND_OFICIAL` para evitar que terceros sin acceso intenten hablar con la hoja de otro titular. Usa `off` (o déjala sin definir).

### Comprobación post-despliegue de cabeceras de seguridad (CSP)

Tras desplegar en Vercel, inspecciona la respuesta HTTP de tu dominio (por ejemplo con las herramientas de red del navegador o `curl -I https://<tu-dominio>.vercel.app/login`) y confirma la cabecera `Content-Security-Policy`:

1. **`connect-src`** debe permitir **exclusivamente estos 4 orígenes**:
   - `'self'`
   - `https://script.google.com`
   - `https://script.googleusercontent.com`
   - `https://accounts.google.com`
2. **NO** deben aparecer `https://www.googleapis.com`, `https://oauth2.googleapis.com` ni `blob:` en `connect-src` / `object-src` (los documentos PDF se descargan vía proxy GAS en JSON base64 y se renderizan sobre `<canvas>` con `pdfjs-dist`).
3. Confirma igualmente la presencia de `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` (o equivalente estricto definido en `next.config.ts`) y `X-Frame-Options: DENY`.

---

## 3. Construcción de la Plantilla Maestra (`/copy`)

Cada familia nueva obtiene su propio expediente haciendo una copia de la **Plantilla Maestra** desde `/crear-expediente`. Para construir o renovar la Plantilla Maestra:

1. **Verificar que el artefacto único `Pate.gs` está actualizado** (en tu equipo local, dentro de `web/`):
   ```powershell
   node scripts/generar-gs.mjs --revisar
   ```
   Debe terminar sin diferencias. El archivo listo para copiar es `web/apps-script/dist/Pate.gs` y el manifiesto es `web/apps-script/plantilla/appsscript.json`.

2. **Crear una Hoja de cálculo de Google completamente en blanco** en Google Drive (por ejemplo con el nombre `Paté · Salud Familiar — Plantilla`).

3. **Abrir `Extensiones → Apps Script`** dentro de esa hoja:
   - En **Configuración del proyecto** (icono de engranaje), marca **«Mostrar el archivo de manifiesto "appsscript.json" en el editor»**.
   - Abre `appsscript.json`, borra su contenido y pega exactamente el contenido de `web/apps-script/plantilla/appsscript.json` (define zona horaria `America/Bogota`, runtime `V8`, los 8 scopes requeridos por el titular y los servicios avanzados `Drive` v3 y `Calendar` v3).
   - Abre `Código.gs` (puedes renombrarlo a `Pate.gs`), borra todo su contenido y pega el contenido completo de `web/apps-script/dist/Pate.gs`.
   - Guarda el proyecto (`Ctrl+S`).

4. **Verificar Servicios Avanzados en el editor de Apps Script:**
   - En el panel izquierdo (**Servicios +**), confirma que figuran activos:
     - **`Drive`** (`Drive API`, versión **`v3`**, identificador `Drive`)
     - **`Calendar`** (`Google Calendar API`, versión **`v3`**, identificador `Calendar`)
   - Si no aparecen listados tras guardar `appsscript.json`, añádelos manualmente con el botón **Servicios +** usando exactamente los identificadores `Drive` (v3) y `Calendar` (v3).

5. **Comprobar la virginidad absoluta de la Plantilla Maestra (OBLIGATORIO):**
   - [ ] **0 datos clínicos ni personales:** solo existe la pestaña vacía por defecto (NO ejecutes `instalar()` en la plantilla maestra; cada titular ejecuta `Paté Salud → Instalar` en *su propia copia*).
   - [ ] **0 disparadores (*Triggers*):** la pestaña **Activadores** (icono de reloj) está vacía.
   - [ ] **0 propiedades de script:** en **Configuración del proyecto → Propiedades de secuencia de comandos** no hay ninguna clave guardada (ni `CLAVE_SESION`, ni `CLIENT_ID`, ni IDs de carpetas).
   - [ ] **0 implementaciones Web App publicadas** en la plantilla maestra (cada copia creará su propio `/exec`).

6. **Compartir la Plantilla Maestra como solo lectura y construir la URL `/copy`:**
   - En Google Sheets: **Compartir → Acceso general → Cualquier persona con el enlace → Lector** (*Viewer*).
   - Copia el ID de la hoja desde su URL (`https://docs.google.com/spreadsheets/d/<ID_PLANTILLA_MAESTRA>/edit`).
   - Construye la URL de copia directa:
     ```text
     https://docs.google.com/spreadsheets/d/<ID_PLANTILLA_MAESTRA>/copy
     ```
   - Pega esa URL en la variable `NEXT_PUBLIC_PLANTILLA_URL` de Vercel y redespliega.

---

## 4. Actualización de `Pate.gs` para Titulares Existentes (de `e7` a `e8`)

Los titulares que ya tienen una hoja instalada en producción (`e7`) siguen funcionando sin interrupciones gracias a la compatibilidad retroactiva de la PWA, pero en **Ajustes** verán un aviso amable indicando que existe una actualización disponible (`e8`: proxy soberano de documentos, calendario en GAS, `leerExpediente` y respaldos semanales automáticos).

Para actualizar un expediente existente **conservando intactos todos los datos y la misma URL `/exec`** (sin que nadie de la familia tenga que reconectar dispositivos):

1. Abre tu hoja de cálculo familiar en Google Drive y ve a **`Extensiones → Apps Script`**.
2. En **Configuración del proyecto**, asegúrate de tener visible `appsscript.json` y actualízalo con el contenido de `web/apps-script/plantilla/appsscript.json` (esto agrega el servicio `Calendar` v3 y los scopes del proxy del titular).
3. Abre el archivo de código (`Pate.gs` o `Código.gs`), reemplaza **todo** el código anterior por el nuevo contenido de `web/apps-script/dist/Pate.gs` y guarda (`Ctrl+S`).
   - Si tu proyecto tenía múltiples archivos `.gs` separados de una instalación muy antigua, elimina los archivos antiguos sobrantes dejando únicamente `Pate.gs` y `appsscript.json` para evitar funciones duplicadas.
4. En el menú de la hoja, ejecuta **`Paté Salud → Instalar o reparar hoja`** (es idempotente: conserva tus datos, agrega la columna `sucesor_email` en `CONFIG` si faltaba, y registra/actualiza el disparador diario `tareaDiaria`).
   - Si Google pide reautorizar permisos nuevos (Calendar / Drive del titular), acepta en **Configuración avanzada → Ir a…**.
5. **Publicar nueva versión sobre el MISMO despliegue `/exec` (paso crítico):**
   - En Apps Script, haz clic en **`Implementar → Gestionar implementaciones`** (*Deploy → Manage deployments*).
   - Selecciona tu implementación activa de tipo **Aplicación web** y haz clic en el icono de **lápiz (Editar)**.
   - En **Versión**, elige **`Nueva versión`** (p. ej. descripción `e8 — Proxy Drive/Calendar y respaldos`).
   - Verifica que **Ejecutar como** siga en **`Yo`** y **Quién tiene acceso** siga en **`Cualquier usuario`** (NO «Cualquier usuario con una cuenta de Google»).
   - Haz clic en **`Implementar`**.
6. La URL `/exec` **no cambia**. Al recargar la PWA, el aviso de actualización desaparecerá automáticamente al recibir respuesta de `leerExpediente`.

---

## 5. Regla Crítica de Google Sheets: NO Formatear Pestañas como Texto sin Formato (`@`)

> [!CAUTION]
> **NUNCA** selecciones columnas ni pestañas completas de datos clínicos en Google Sheets para aplicarles manualmente el formato **`Formato → Número → Texto sin formato` (`@`)**.

### Por qué es crítico

- El backend (`Pate.gs`) protege contra **OWASP Formula Injection (CSV/Sheet Injection)** prefijando con una comilla simple líder (`'`) cualquier valor textual que comience por `=`, `+`, `-`, `@`, tabulación o salto de línea antes de escribirlo en la hoja.
- En el **formato por defecto (`Automático`)** de Google Sheets, la comilla simple líder es **transparente**: Sheets la interpreta como marca de texto literal (neutraliza cualquier fórmula), pero **la oculta al leer con `getValues()`**, de modo que la PWA recibe los datos limpios sin comillas espurias.
- Si alguien cambia manualmente una columna a **`Texto sin formato` (`@`)**, Google Sheets **deja de tratar la comilla líder como metadato** y pasa a guardarla como un carácter visible más dentro del texto, provocando que nombres, notas o teléfonos aparezcan con apóstrofos (`'+57...`, `'=nota`) en la aplicación y en las exportaciones.
- **Si alguna pestaña fue formateada por error como `@`:** selecciona las celdas de datos (sin tocar la fila de encabezados), aplica **`Formato → Número → Automático`** y evita volver a aplicar `@`.

---

## 6. Plan de Continuidad y Recuperación ante Pérdida de Cuenta Gmail del Titular

En una arquitectura soberana sin servidor central, la información pertenece íntegramente al Google Drive del titular. Para garantizar que la familia no pierda su historial clínico si el titular pierde acceso a su cuenta o queda incapacitado, aplica estas dos capas:

### Capa preventiva (configurar una sola vez)

1. **Respaldos semanales automáticos (`tareaDiaria`):**
   - Al ejecutar `Paté Salud → Instalar`, `Pate.gs` programa el disparador diario `tareaDiaria` (a las 03:00 hora `America/Bogota`).
   - Además de depurar archivos huérfanos en la subcarpeta `Temporal` (> 24 h), `tareaDiaria` genera automáticamente una copia completa en JSON cada 7 días dentro de tu Google Drive:
     ```text
     Paté · Salud Familiar / Respaldos / respaldo-AAAA-MM-DD.json
     ```
   - Mantiene una retención rotativa de **las últimas 8 copias** (≈ 2 meses de historia).
   - **Seguridad del respaldo:** el JSON exporta únicamente las tablas clínicas y de configuración, excluyendo deliberadamente `token_hash`, `token_expira`, secretos HMAC y propiedades de script.
2. **Designar sucesor de confianza:**
   - Anota el correo de tu familiar de respaldo en la columna `sucesor_email` de la pestaña **`CONFIG`** (y opcionalmente compártele acceso de lectura únicamente a la carpeta `Paté · Salud Familiar/Respaldos` si deseas redundancia física).
   - Configura el **Administrador de cuentas inactivas de Google** (*Google Inactive Account Manager*, `myaccount.google.com/inactive`) designando a esa misma persona para recibir acceso a Google Drive tras un periodo de inactividad.

### Procedimiento de recuperación paso a paso

Si una familia necesita reconstruir su expediente en una nueva cuenta titular a partir de un respaldo:

1. La nueva cuenta titular crea un expediente limpio desde `/crear-expediente` (copia de la Plantilla Maestra, ejecuta `Paté Salud → Instalar` y publica su nueva Web App `/exec` como **`Cualquier usuario`**).
2. Obtiene el archivo más reciente `respaldo-AAAA-MM-DD.json` (desde la carpeta `Respaldos` compartida o entregada por el Administrador de cuentas inactivas).
3. En la PWA, conecta la nueva URL `/exec` e importa o restaura los registros desde **Ajustes → Herramientas avanzadas → Copias de seguridad** (o cargando las tablas del JSON en la nueva hoja).
4. Reenvía invitaciones nuevas a los familiares desde **Ajustes → Accesos de tu familia** para emitir accesos vinculados a la nueva URL `/exec`.
5. Si se recuperaron archivos adjuntos de la carpeta `Paté · Salud Familiar/Documentos`, re-adjúntalos desde la interfaz para que queden indexados bajo el nuevo titular.

---

## 7. Protocolo de Validación en Vivo (10 Minutos) con 2 Cuentas Gmail Reales

Ejecuta esta verificación inmediatamente después de publicar GCP en `In production`, actualizar la Plantilla Maestra y desplegar en Vercel. Usa **dos cuentas `@gmail.com` reales**, asegurándote de que **al menos una de ellas NO figure en *Test Users*** de Google Cloud.

### Preparación (1 min)
- **Cuenta 1 (`titular-prueba@gmail.com`):** actuará como Titular de Familia A.
- **Cuenta 2 (`familiar-prueba@gmail.com`, fuera de *Test Users*):** actuará primero como invitado en Familia A y luego como Titular de su propia Familia B.
- Abre una ventana normal para Cuenta 1 y una ventana de incógnito (o segundo perfil de Chrome) para Cuenta 2.

### Frente A — Compartir expediente dentro de una familia (5 min)

| Paso | Acción | Resultado esperado |
| :---: | :--- | :--- |
| A1 | Con **Cuenta 1**, abre la PWA en producción, inicia sesión con Google y entra a **Ajustes → Accesos de tu familia**. | Entra sin advertencia de OAuth (solo identidad básica). La pantalla muestra la lista de accesos activos. |
| A2 | Invita a **Cuenta 2** con rol **Lector** (o **Cuidador**) y pulsa **Crear y enviar invitación**. | Se muestra el enlace único y los botones **Copiar enlace** y **Enviar por WhatsApp** (el mensaje de WhatsApp no incluye nombres de pacientes ni datos clínicos). El correo llega desde el Gmail de Cuenta 1 (sin `no-reply`). |
| A3 | Con **Cuenta 2** (fuera de *Test Users*), abre el enlace de invitación recibido. | Aparece la pantalla de bienvenida con el aviso **Ley 1581 de 2012**. El botón de Google solo se habilita al marcar la casilla. |
| A4 | Marca la casilla y haz clic en **Acceder con Google** con Cuenta 2. | Entra **en un solo clic directo al `/dashboard`** sin pedir un segundo inicio de sesión y sin pedir permisos de Drive ni Calendar. Si es `LECTOR`, se muestra la insignia **«Modo consulta (solo lectura)»** y desaparecen los botones de edición. |
| A5 | Con **Cuenta 1**, sube un PDF pequeño (< 1 MB) a un familiar y crea una cita médica. | El PDF se guarda en `Paté · Salud Familiar/Documentos/…` vía proxy GAS; la cita aparece en la agenda y se sincroniza con el Google Calendar de Cuenta 1. |
| A6 | Con **Cuenta 2**, abre ese PDF y pulsa **Añadir a mi Google Calendar** en la cita. | El PDF se visualiza dentro de la app (visor `<canvas>`, sin abrir Google Drive). El botón de calendario abre la plantilla oficial de Google Calendar sin pedir OAuth. |
| A7 | Con **Cuenta 1**, pulsa **Revocar** sobre Cuenta 2 en Ajustes. Recarga o intenta abrir el PDF con Cuenta 2. | Corte **inmediato**: Cuenta 2 ve **«Acceso retirado»** y ya no puede descargar documentos ni consultar el expediente de Familia A. |

### Frente B — Compartir la aplicación con un nuevo titular (4 min)

| Paso | Acción | Resultado esperado |
| :---: | :--- | :--- |
| B1 | Con **Cuenta 2**, entra a `/crear-expediente`, marca la autorización Ley 1581 y haz clic en **Hacer mi copia de la plantilla**. | Google Drive crea una copia limpia en la cuenta de Cuenta 2 con `Pate.gs` ya incluido. |
| B2 | En la copia, ejecuta **`Paté Salud → Instalar`** siguiendo la guía visual para superar **«Google no ha verificado esta aplicación»** (Errata E-1: *Configuración avanzada → Ir a…*). | Se crean las 21 pestañas, las carpetas de Drive y el disparador diario `tareaDiaria`. |
| B3 | Publica en **`Implementar → Nueva implementación → Aplicación web`** como **Ejecutar como: Yo** y **Quién tiene acceso: Cualquier usuario** (`ANYONE_ANONYMOUS`). Copia la URL `/exec`. | La PWA valida la URL `/exec` en `/crear-expediente` y conecta a Cuenta 2 como `TITULAR` de su propia Familia B. |
| B4 | Si vuelves a invitar a Cuenta 2 a Familia A (o usas una cuenta con 2 familias activas), verifica el **selector de familia en la barra lateral**. | Cambiar entre Familia A y Familia B destruye al instante los datos de la familia saliente, aplica el rol correcto en cada una y mantiene aislamiento total entre ambas hojas. |

---

*Fin de la guía operativa de despliegue manual.*
