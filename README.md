# KPL AGRO · Sistema de ventas y exportación

Aplicación web y web-app instalable para la facturación, las cotizaciones, el inventario, las compras, las órdenes de trabajo, el presupuesto y los reportes de KPL AGRO (ajíes y productos agrícolas).

Desarrollado por **SP BJ SOFTWARE** · Instagram @bjsoftware · 849-473-3173.

## Archivos

| Archivo | Para qué sirve |
|---|---|
| `index.html` | Toda la aplicación (HTML, CSS y JavaScript en un solo archivo) |
| `manifest.webmanifest`, `icon-192.png`, `icon-512.png` | Permiten instalarla como app en el celular y en la computadora |
| `sw.js` | Hace que abra rápido y funcione sin internet (los datos sí necesitan conexión) |
| `vercel.json` | Encabezados para Vercel |
| `supabase/schema.sql` | Tabla, permisos por rol, tiempo real y funciones atómicas de stock y NCF |
| `supabase/functions/usuarios/` | Crea usuarios, restablece contraseñas y gestiona el cambio obligatorio del primer ingreso |
| `supabase/functions/api/` | API para integraciones (asistente de IA): ver `API.md` |
| `API.md`, `api/openapi.json` | Documentación de la API y especificación OpenAPI para plataformas de IA |
| `supabase/functions/alerta-stock/` | (Opcional) Envío automático de alertas de stock bajo por correo y WhatsApp |

Sin Supabase configurado, la app arranca en **modo demostración**: carga datos de ejemplo y los guarda solo en ese navegador. Los usuarios de prueba usan la contraseña `demo123`.

## Puesta en marcha desde cero

Sigue los pasos en orden. Al terminar, el sistema arranca vacío (sin datos de ejemplo) y listo para trabajar.

### 1. Crear el proyecto en Supabase
1. Crea la cuenta en [supabase.com](https://supabase.com), idealmente con el correo de KPL AGRO, y luego un proyecto nuevo (región **East US**, la más cercana a RD).
2. Ve a **SQL Editor → New query**, pega **todo** el contenido de `supabase/schema.sql` y pulsa **Run**. Si Supabase avisa de "operaciones destructivas", confirma con **Run this query**: el script no borra datos.
3. Abajo, en **Results**, debe aparecer **INSTALACIÓN COMPLETA** (2 tablas, 18 vistas, 9 funciones). Si dice INCOMPLETA o sale un error, vuelve a ejecutarlo completo.

### 2. Configurar el acceso
1. En **Authentication → Sign In / Providers → Email**, desactiva **Confirm email**.
2. En la misma sección, desactiva **Allow new users to sign up**. Así nadie puede registrarse por su cuenta: los usuarios solo se crean desde el sistema.
3. En **Authentication → Users → Add user → Create new user**, crea tu usuario de proveedor:
   - Email: `bjsoftware@kpl.local` (en el sistema entrarás solo con `bjsoftware`).
   - Password: una contraseña segura tuya.
   - Marca **Auto Confirm User**.

### 3. Instalar las funciones
En **Edge Functions → Deploy a new function → Via Editor**:
1. Nombre **`usuarios`**: pega el contenido de `supabase/functions/usuarios/index.ts` y pulsa **Deploy**. Es la que crea los usuarios y cambia contraseñas. Es obligatoria.
2. (Opcional) Nombre **`alerta-stock`**: solo si se van a enviar alertas automáticas (ver más abajo).

Después de desplegarla, abre la función `usuarios` → **Details** y desactiva **Verify JWT with legacy secret**. Es necesario en los proyectos con claves nuevas (`sb_publishable_` / `sb_secret_`); la función comprueba la sesión por sí misma.

### 4. Conectar el sistema
1. En Supabase, pulsa el botón **Connect** (arriba en el panel del proyecto). Copia el valor de **SUPABASE_URL** y el de **SUPABASE_PUBLISHABLE_KEY**, que empieza con `sb_publishable_`. En proyectos antiguos, usa la clave **anon** (empieza con `eyJ`).
2. Abre `index.html` y pégalas al inicio del script (busca `SUPABASE_URL`):
   ```js
   const SUPABASE_URL = "https://xxxx.supabase.co";
   const SUPABASE_ANON_KEY = "sb_publishable_...";
   ```
   **Nunca** pegues la **secret key** (`sb_secret_...`) ni la `service_role`: esas no van en el navegador. La clave publishable es pública por diseño; la seguridad la dan las reglas del `schema.sql`.

### 5. Publicar
1. Crea un repositorio **privado** en GitHub (por ejemplo `kpl-agro`) y sube el **contenido** de esta carpeta, con `index.html` en la raíz.
2. En Vercel: **Add New → Project**, importa el repositorio, elige **Framework Preset: Other** y pulsa **Deploy**.
3. Cada `git push` vuelve a publicar automáticamente.

### 6. Primer ingreso (tú, como proveedor)
1. Entra con el usuario `bjsoftware` y tu contraseña. Como la base está vacía, el sistema te registra como **Propietario** y crea los roles: Propietario, Vendedor, Contabilidad y Almacén.
2. En **Usuarios y roles**, toca tu nombre y cámbialo a "BJ Software (Soporte)".
3. El panel muestra la guía **Puesta en marcha**: datos de la empresa, comprobantes NCF, usuarios, productos, clientes y proveedores. Desaparece cuando todo está listo.
4. **Inventario inicial:** crea los productos (la existencia arranca en 0 y no se escribe a mano) y luego haz un **Arqueo de inventario** con lo que hay en el almacén. Desde ahí, la existencia sube con las compras y se corrige con nuevos arqueos.
5. En **Configuración**:
   - **Empresa:** RNC, dirección, teléfono, correo y logo reales.
   - **Comprobantes:** las secuencias NCF autorizadas por la DGII.
   - **Funciones:** apaga lo que el cliente no vaya a usar.

### 7. Crear los usuarios del cliente
En **Usuarios y roles → Nuevo usuario**, crea cada acceso con un usuario genérico. El sistema genera una contraseña temporal:

| Para | Usuario genérico | Rol |
|---|---|---|
| Dueño | `propietario` | Propietario |
| Quien factura | `facturacion` | Vendedor (puedes renombrarlo a "Facturación" en Roles y permisos) |
| Contable (más adelante) | `contabilidad` | Contabilidad (ajusta sus permisos cuando definas qué verá) |

Al crearlo aparece una tarjeta con el usuario y la contraseña temporal, para copiarla o enviarla por WhatsApp. La primera vez que cada persona entra, el sistema la obliga a elegir **su propio usuario y contraseña** antes de dejarla pasar. Después puede cambiarlos cuando quiera en **Mi cuenta**: tocando su nombre, abajo a la izquierda.

Si alguien olvida su contraseña, el propietario abre su usuario y usa **Restablecer contraseña**: se genera una nueva temporal y la persona vuelve a elegir la suya al entrar.

### 8. Instalar como app en los equipos

- **Android / Chrome:** menú ⋮ → *Instalar aplicación*.
- **iPhone (Safari):** Compartir → *Agregar a inicio*.
- **Computadora (Chrome o Edge):** ícono de instalar en la barra de direcciones.

## Ambientes LIVE (producción) y PRUEBA

El mismo `index.html` sirve para los dos ambientes. El sistema detecta en cuál está por la dirección web:

| Dirección | Ambiente | Base de datos |
|---|---|---|
| `kpl-agro.vercel.app` o un dominio propio | **LIVE** | La de producción (`SUPABASE_URL`) |
| Cualquier otra dirección `*.vercel.app` (ramas y vistas previas), `localhost` o el archivo abierto en la computadora | **PRUEBA** | La de prueba (`SUPABASE_URL_PRUEBA`), o modo demostración si está vacía |

En PRUEBA aparece una franja naranja **"AMBIENTE DE PRUEBA"** y el título de la pestaña empieza con `[PRUEBA]`. En **Configuración → Nube** se ve en qué ambiente estás.

### Preparación (una sola vez)
1. **Base de prueba en Supabase:** crea un segundo proyecto (por ejemplo `KPL PRUEBA`) en la misma cuenta del cliente. El plan gratis permite dos. Haz los mismos pasos que en producción: ejecutar `schema.sql` y `verificar.sql`, configurar el acceso, crear el usuario `bjsoftware` e instalar la función `usuarios`.
2. **Claves de prueba:** pega la URL y la clave anon de ese proyecto en `SUPABASE_URL_PRUEBA` y `SUPABASE_ANON_KEY_PRUEBA` de `index.html`. Mientras estén vacías, PRUEBA funciona en modo demostración, con datos de ejemplo guardados solo en ese navegador.
3. **Rama de prueba en GitHub:** crea la rama `prueba` a partir de `main`. Vercel publica cada rama en su propia dirección, por ejemplo `kpl-agro-git-prueba-<equipo>.vercel.app`, sin configurar nada.
4. **Dominio propio (opcional):** si algún día producción usa otra dirección que termine en `vercel.app`, agrégala a `HOSTS_LIVE`.

### Cómo subir cambios sin afectar producción
1. Sube los archivos nuevos a la rama **`prueba`**.
2. Abre la dirección de prueba de Vercel (en el proyecto: **Deployments** → la de la rama `prueba`) y prueba todo ahí.
3. Si el cambio incluye un `schema.sql` nuevo, ejecútalo **primero en la base de prueba**.
4. Cuando todo esté bien, pasa los cambios a producción: en GitHub, **Pull request** de `prueba` → `main` y **Merge**. Vercel actualiza LIVE solo.
5. Si había `schema.sql` nuevo, ejecútalo en la base de producción justo antes del merge.

Las vistas previas de Vercel pueden pedir iniciar sesión en Vercel (**Deployment Protection**). Para que el cliente también pruebe, desactívalo para las vistas previas en **Settings → Deployment Protection**, o compártele un enlace de acceso.

## Monedas (RD$ y US$)

- **Precio del producto en su moneda:** en la ficha del producto, junto al precio de venta, se elige **RD$ o US$**. El costo y el valor del inventario siempre se llevan en pesos.
- **Facturas y cotizaciones:** se emiten en pesos o en dólares (campo **Moneda**). Si el precio del producto está en otra moneda, se convierte con la tasa del documento. Las listas de precios por cliente siguen teniendo prioridad.
- **Ambas monedas:** la casilla *"Mostrar el total también en la otra moneda"* muestra en pantalla y en la impresión el equivalente del total en la otra moneda, con la tasa usada.
- **Compras:** también se pueden registrar en dólares, con su tasa. Los pagos al proveedor se hacen en la moneda de la compra. Inventario, costo promedio, contabilidad, 606, caja, CxP y reportes usan el equivalente en pesos a la tasa de cada compra.
- **Diferencias cambiarias:** no se calculan; los cobros y pagos se convierten a la tasa del documento.

## Evidencias (PDF e imágenes en compras y ventas)

- **Adjuntar al crear:** al registrar una compra o una factura, en el panel **Evidencias** se pueden adjuntar PDF o imágenes (factura del proveedor, conduce, comprobante de pago, fotos). Se suben al guardar.
- **Administrar después:** en el detalle de cada compra o factura, sección **Evidencias**, se agregan, se ven o se eliminan. En las listas, el ícono 📎 indica cuántas tiene cada documento.
- **Imágenes:** se reducen automáticamente para que pesen poco.
- **Límites:** cada archivo puede pesar hasta 10 MB en la nube y hasta 900 KB en modo demostración.
- **Dónde se guardan:** en la nube, en un espacio privado de Supabase Storage llamado `evidencias`; se abren con enlaces temporales y solo para usuarios activos del sistema.
- **Permisos:** suben quienes pueden facturar o registrar compras; eliminan quienes pueden anular o quien subió el archivo. Todo queda en la bitácora.
- **Requisito:** ejecutar el `schema.sql` actualizado, que crea el espacio `evidencias` y sus reglas. `verificar.sql` muestra "Espacio de evidencias: OK".

## Editar facturas y compras

- **Facturas de venta:** se pueden editar mientras no tengan pagos ni notas de crédito. Se conserva el número, el inventario se ajusta con la diferencia y, si ya tenían NCF, el comprobante no cambia.
- **Compras:** se pueden editar mientras no tengan pagos y ninguna parte de sus lotes se haya vendido. Al guardar, el sistema revierte la compra original (existencias, costo promedio y lotes) y aplica la corregida, con el mismo número.
- **Con pagos:** un administrador (permiso de anular) puede eliminar los pagos desde el detalle; con eso aparece el botón **Editar**. Las compras y facturas de contado registran su pago al guardarse.
- **Registro:** cada edición queda en la bitácora y en el detalle se indica quién la editó y cuándo.
- **Costo exacto:** la reversión exacta del costo en la nube requiere el `schema.sql` actualizado.

## Blanquear la base de datos

En **Configuración → Respaldo → Zona de peligro** (solo el Propietario) se deja el sistema en blanco para empezar de cero. Borra productos, clientes, facturas, compras, cotizaciones, órdenes, gastos, presupuestos, ajustes, notas de crédito, lotes, cierres de caja, arqueos, asientos manuales y bitácora. Conserva usuarios y roles, proveedores, configuración de la empresa, plan de cuentas, listas de precios (vacías), secuencias NCF y tokens de API.

- Pide escribir **BLANQUEAR** y la contraseña del Propietario; antes de borrar descarga un respaldo completo a la computadora.
- La numeración interna vuelve a empezar (facturas 1001, compras 501, cotizaciones 301). Los NCF continúan donde van.
- Los archivos de evidencias se conservan, salvo que se marque borrarlos (no van en el respaldo).
- Requiere el `schema.sql` actualizado (función `blanquear`). La API no puede usarla.

## API para integraciones (asistente de IA)

Permite que un asistente de IA u otro sistema consulte y registre clientes, proveedores, productos, facturas, cobros, compras, pagos y gastos, con las mismas reglas del sistema. Documentación completa en `API.md`; especificación para importar en plataformas de IA en `api/openapi.json`.

Instalación (una sola vez):

1. Supabase → SQL Editor: ejecuta `supabase/schema.sql` (no borra datos) y luego `supabase/verificar.sql`.
2. Supabase → Edge Functions → *Deploy a new function* → *Via Editor*, nombre `api`, pega `supabase/functions/api/index.ts` y pulsa *Deploy*.
3. En la función `api` → *Settings*: **desactiva "Verify JWT with legacy secret"** y guarda (el token de API no es un JWT; la función valida su propio token).
4. En el sistema: **Configuración → API → Nuevo token**. El token se muestra una sola vez.
5. Prueba: `curl https://sptljtbilpqidqiliaoh.supabase.co/functions/v1/api/v1/ -H "Authorization: Bearer <token>"` debe responder `"ok": true`.

Seguridad: en la base solo se guarda la huella SHA-256 del token; solo quien tiene permiso de Configuración ve, crea o borra tokens; la API no borra ni anula nada; todo queda en la Bitácora como `API · <nombre del token>`. La función usa la clave secreta del proyecto que Supabase le da en el servidor: no se copia en ningún sitio.

## Funciones opcionales

En **Configuración → Funciones**, el cliente activa solo lo que va a usar. Lo desactivado se oculta del menú y de los formularios, y los datos ya guardados se conservan.

| Función | Qué hace |
|---|---|
| Comprobantes fiscales | Asigna NCF (B01, B02, B14, B15, B16, B04) o e-CF (E31, E32, E34, E44, E45, E46) según el cliente. Controla las secuencias autorizadas y su vencimiento, y avisa cuando se agotan. Genera los formatos **606 y 607** en TXT y Excel (Reportes → DGII). El envío de e-CF a la DGII requiere un proveedor de facturación electrónica autorizado. |
| Documentos de exportación | Datos de embarque en la factura, **Commercial Invoice** en inglés y **Packing List** con pesos netos y brutos. |
| Lotes y trazabilidad | Cada compra crea un lote con su finca y fecha de cosecha. Las ventas descuentan por lote (primero en entrar, primero en salir), y cada lote muestra a qué clientes se vendió. |
| Notas de crédito | Devoluciones parciales con NCF B04/E34. Rebajan el saldo o se reembolsan, y la mercancía vuelve al inventario o se registra como merma. |
| Listas de precios | Precios especiales por cliente, en pesos o dólares. |
| Conversión de unidades | Se vende y se compra por caja, libra o kilo usando el peso de cada producto. |
| Cierre de caja | Cuadre diario por efectivo, transferencia, tarjeta y cheque, con faltantes, sobrantes e historial. |
| Alertas de stock bajo | Aviso con botones para enviarlo por WhatsApp o correo. Con la función `alerta-stock` instalada, el envío es automático. |
| Arqueo de inventario | Conteo físico de todos los productos a la vez: compara contra el sistema, ajusta las diferencias sin hacer compras y guarda el historial imprimible. También sirve para cargar el inventario inicial. |
| Servicios | Productos sin inventario (fletes, empaque, fumigación…): se facturan y se compran sin mover existencias. En el 606 se reportan como servicios. |
| Contabilidad y finanzas | Partida doble automática, estados financieros, CxC, CxP y tablero de decisiones (ver sección propia). |
| Bitácora | Registro de quién hizo qué y cuándo, con filtros y exportación. |

Además, cada cliente tiene su **estado de cuenta** (botón en la ficha del cliente), que se puede imprimir, descargar en PDF o Excel y enviar por WhatsApp.

### Alertas automáticas (opcional)

1. Instala la [CLI de Supabase](https://supabase.com/docs/guides/cli) y ejecuta `supabase functions deploy alerta-stock`.
2. Configura los secretos del canal que vayas a usar: correo con [Resend](https://resend.com) (`RESEND_API_KEY`, `ALERTA_REMITENTE`) y/o WhatsApp Cloud API de Meta (`WA_TOKEN`, `WA_PHONE_ID`, `WA_TEMPLATE`).
3. En la app, ve a **Configuración → Alertas** y activa "Enviar automáticamente".

## Contabilidad y finanzas

El sistema lleva la contabilidad por **partida doble automática**: cada factura, cobro, compra, pago a proveedor, gasto, nota de crédito, ajuste de inventario, arqueo y cierre de caja genera su asiento contable, sin que nadie lo digite. Se encuentra en el grupo **Contabilidad** del menú:

| Pantalla | Contenido |
|---|---|
| Tablero de decisiones | Ventas, utilidad, efectivo, liquidez, capital de trabajo, ciclo de efectivo (días de cobro, inventario y pago), punto de equilibrio, rentabilidad por producto, concentración de clientes, tendencia de 12 meses y alertas con recomendaciones. Compara con el período anterior. |
| Estados financieros | Estado de resultados (con % de ventas y comparación), balance general (verifica que activos = pasivos + patrimonio), balanza de comprobación (con libro mayor por cuenta) y flujo de caja por el método directo (operación, inversión y financiamiento). |
| Cuentas por cobrar / por pagar | Antigüedad de saldos por cliente o proveedor (al día, 1–30, 31–60, 61–90, más de 90 días), días promedio de cobro y de pago, y cobro o pago directo desde el detalle. |
| Libro diario y cuentas | Todos los asientos con filtro por origen, asientos manuales con plantillas (apertura, aporte de capital, préstamo, activo fijo, depreciación, traspaso) y catálogo de cuentas ampliable. |

Todo se puede imprimir, ver en PDF o descargar en Excel.

### Plan de cuentas KAANAPALI y centros de costo

El sistema trae dos planes de cuentas. Se elige en **Configuración → Contabilidad**:

- **Plan básico del sistema** (29 cuentas): el que viene por defecto.
- **Plan KAANAPALI (cliente)**: 368 cuentas, 29 subcentros de costo en 8 grupos, reglas por cuenta (centro de costo obligatorio, opcional o no aplica; centros permitidos; origen propio o comprado) y homologación preliminar con los anexos y casillas de la DGII.

Cómo funciona:
- Los asientos automáticos usan **roles** (caja, bancos, cuentas por cobrar locales o de exportación, venta de exportación de producto comprado, costo, ITBIS, etc.). Cada plan indica qué cuenta corresponde a cada rol, y se pueden cambiar en *Configuración → Contabilidad → Cuentas de los asientos automáticos*.
- Al cambiar de plan, todos los asientos automáticos se regeneran con el plan nuevo, incluidos los meses anteriores. Las facturas, compras e inventario no se tocan.
- Los asientos manuales se pasan con una tabla de equivalencias que se revisa antes de aplicar. Cada línea guarda su cuenta original, así que se puede volver al plan anterior y los números quedan idénticos.
- Con el plan KAANAPALI:
  - Las ventas, costos e inventarios se separan por **origen** (producción propia o comprado), según la ficha del producto.
  - Las ventas a la **subsidiaria de EE. UU.** van a las cuentas de partes relacionadas: hay que marcar al cliente como "Parte relacionada".
  - Cada línea lleva el **centro de costo** que exige su cuenta.
  - Los gastos y los asientos manuales piden la cuenta, el centro y el origen cuando la cuenta lo exige.
- Reportes nuevos en *Estados financieros*:
  - **Estado de resultados por centro de costo**: filtro por centro o grupo.
  - **Por centro de costo**: ingresos, costos, gastos y resultado de cada centro.
  - **Casillas DGII**: saldos agrupados por anexo y casilla, de forma preliminar.
- La homologación con la DGII es **preliminar**: la contable debe verificarla con los formularios oficiales de cada ejercicio.

**Para empezar en producción:**
1. Registra el **asiento de apertura** (Libro diario → Asientos manuales → Nuevo asiento → "Apertura") con los saldos reales de caja, bancos, activos fijos, préstamos y capital.
2. Si el inventario inicial se cargó con un arqueo, abre ese arqueo (Arqueo de inventario → Historial) y marca **"Contabilizar como inventario inicial"**, para que cuente como capital y no como ganancia.
3. Para la contable, marca en **Usuarios y roles → Roles y permisos → Contabilidad** los permisos "Contabilidad y finanzas" y "Registrar asientos contables".

## Notas técnicas

- **Almacenamiento.** Todos los documentos viven en una sola tabla, `registros (coleccion, id, data jsonb)`. Esto permite agregar campos sin migraciones.
- **Sincronización.** Es en tiempo real con Supabase Realtime, y se mantiene una copia local en el navegador.
- **Reportes y listados.** Cada reporte se puede imprimir, ver en PDF o descargar en Excel/CSV. Los listados de ventas, compras, cotizaciones, clientes, proveedores, productos y kardex se exportan a PDF o Excel respetando los filtros aplicados. PDF y Excel se generan en el navegador con jsPDF y SheetJS (cargados desde cdnjs).
- **Respaldo.** **Configuración → Respaldo** descarga todo en JSON, fotos incluidas. Hazlo cada semana.
- **Fotos.** Se comprimen a unos 900 px antes de guardarse.
- **Base de datos.** Todo se guarda en Supabase: productos, clientes, facturas, pagos, lotes, cajas, usuarios, roles, configuración y bitácora. El navegador solo guarda una copia para abrir rápido. El script completo es `supabase/schema.sql`.
- **Varias personas a la vez.** Cada cambio se guarda con control de versión (`guardar`): si dos personas modifican el mismo registro, el segundo cambio no pisa al primero y la app recarga la versión correcta. El stock, los lotes, la numeración de documentos y los NCF se asignan con funciones que bloquean la fila (`mover_stock`, `mover_lotes`, `tomar_numero`, `tomar_ncf`), así nunca se repite un número ni se vende más de lo que hay. Probado con 8 usuarios simultáneos.
- **En vivo.** Los cambios llegan al instante a todos los dispositivos. El propietario ve quién está conectado y en qué pantalla, y recibe un aviso cada vez que alguien factura, compra, emite una nota o cierra la caja.
- **Vistas de consulta.** El script crea vistas (`v_ventas`, `v_ventas_lineas`, `v_pagos`, `v_productos`, `v_clientes`, `v_compras`, `v_pagos_compras`, `v_lotes`, `v_cierres_caja`, etc.) para consultar los datos como tablas normales desde Supabase o conectar Excel o Power BI.
