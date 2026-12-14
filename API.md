# API de KPL AGRO

API REST para que otro sistema o un asistente de IA consulte y registre datos en KPL AGRO. Usa las mismas reglas que la app: numeración de facturas y compras, comprobantes fiscales (NCF), existencias, costo promedio, lotes, cuentas por cobrar y pagar, y bitácora. La contabilidad se genera sola a partir de lo que entra por la API.

Versión de la API: **1.0**

## 1. Conexión

| Dato | Valor |
|---|---|
| Dirección base | `https://sptljtbilpqidqiliaoh.supabase.co/functions/v1/api/v1` |
| Credencial | Token de API (empieza por `kpl_`), creado en **Configuración → API** |
| Cómo se envía | Encabezado `Authorization: Bearer kpl_…` (o `X-API-Key: kpl_…`) |
| Formato | JSON en UTF-8 (`Content-Type: application/json`) |
| Moneda base | Pesos dominicanos (DOP). También acepta dólares (USD) con su tasa |
| Fechas | `AAAA-MM-DD`. Si no se envía fecha, se usa la de hoy en República Dominicana |

El ambiente de PRUEBA tiene su propio proyecto de Supabase: su dirección base es la de ese proyecto con la misma ruta `/functions/v1/api/v1`, y sus tokens se crean en la app de prueba.

### Crear un token

1. Entra al sistema como Propietario (o con un rol que tenga permiso de Configuración).
2. Ve a **Configuración → API → Nuevo token**.
3. Ponle un nombre (por ejemplo "Asistente IA de facturación"), marca solo los permisos que necesite y, si quieres, una fecha de vencimiento.
4. Copia el token. **Se muestra una sola vez**: el sistema guarda solo una huella cifrada (SHA-256), no el token.

Desde esa pantalla se ve el último uso de cada token, y se puede desactivar o eliminar al instante.

### Permisos del token

| Permiso | Qué permite |
|---|---|
| `leer` | Consultar clientes, proveedores, productos, facturas, compras y gastos |
| `clientes` | Crear y modificar clientes |
| `proveedores` | Crear y modificar proveedores |
| `productos` | Crear y modificar productos y servicios (la existencia no) |
| `ventas` | Emitir facturas (descuenta inventario y toma NCF) |
| `cobros` | Registrar cobros a facturas |
| `compras` | Registrar compras (suma inventario y crea lotes) |
| `pagos` | Registrar pagos a compras de proveedores |
| `gastos` | Registrar gastos |

### Seguridad

- Trata el token como una contraseña. Va en el servidor o en la configuración del asistente de IA, nunca en una página web pública.
- Usa un token por integración, con los permisos mínimos.
- La API **no borra ni anula** nada. Anular facturas, notas de crédito, arqueos de inventario, usuarios y configuración se siguen haciendo solo desde la app.
- Todo lo que hace la API queda en la **Bitácora** con el usuario `API · <nombre del token>`, y los documentos llevan `usuario: "API · <nombre>"` y `origenRegistro: "api"`.

## 2. Respuestas y errores

Respuesta correcta:

```json
{ "ok": true, "data": { ... } }
```

Los listados agregan `pagina`, `limite` y `total`. Si se ignoró algún campo desconocido, viene `avisos`.

Respuesta con error:

```json
{ "ok": false, "error": { "codigo": "STOCK_INSUFICIENTE", "mensaje": "No hay suficiente Ají Cubanela: quedan 12." } }
```

| HTTP | Códigos | Significado |
|---|---|---|
| 400 | `JSON_INVALIDO` | El cuerpo no es un objeto JSON válido |
| 401 | `TOKEN_REQUERIDO`, `TOKEN_INVALIDO`, `TOKEN_VENCIDO` | Falta el token, no existe, está desactivado o venció |
| 403 | `SIN_PERMISO` | El token no tiene el permiso necesario |
| 404 | `NO_ENCONTRADO`, `RUTA_NO_ENCONTRADA` | No existe el registro o la ruta |
| 405 | `METODO_NO_PERMITIDO` | Operación no disponible (por ejemplo DELETE) |
| 409 | `DUPLICADO`, `STOCK_INSUFICIENTE`, `NCF_NO_DISPONIBLE`, `SIN_SALDO`, `DOCUMENTO_ANULADO`, `CONFLICTO` | La operación choca con el estado actual de los datos |
| 422 | `CAMPO_REQUERIDO`, `VALOR_INVALIDO`, `CAMPO_NO_PERMITIDO`, `CLIENTE_NO_ENCONTRADO`, `PROVEEDOR_NO_ENCONTRADO`, `CLIENTE_AMBIGUO`, `PROVEEDOR_AMBIGUO`, `PRODUCTO_NO_ENCONTRADO`, `PRODUCTO_INACTIVO`, `MONTO_EXCEDE_SALDO`, `DEMASIADAS_LINEAS` | Datos incompletos o incorrectos |
| 500 | `ERROR_BASE`, `BASE_DESACTUALIZADA`, `ERROR_INTERNO` | Error del servidor |

Si una operación falla, no queda nada a medias: por ejemplo, si se agotan los NCF, la existencia que se había descontado se devuelve.

### Evitar duplicados (`Idempotency-Key`)

Un asistente de IA puede reintentar la misma llamada si se corta la conexión. Para que eso no cree dos facturas, envía un encabezado `Idempotency-Key` con un valor único por operación (por ejemplo el número de pedido o un UUID). Si llega otra vez la misma clave, la API devuelve el documento que ya creó, con `"repetido": true` y HTTP 200, sin crear otro. Funciona en todas las operaciones `POST`.

## 3. Cómo se identifican clientes, proveedores y productos

- **Cliente**: `clienteId`, o `clienteRnc` (con o sin guiones), o `clienteNombre` (exacto, sin importar mayúsculas ni acentos).
- **Proveedor**: `proveedorId`, `proveedorRnc` o `proveedorNombre`, igual que el cliente.
- **Producto** en cada línea: `sku` (recomendado) o `productoId`.

Si el nombre coincide con más de uno, la API responde `CLIENTE_AMBIGUO` / `PROVEEDOR_AMBIGUO` y hay que usar el id. Si no existe, hay que crearlo primero.

## 4. Endpoints

| Método | Ruta | Permiso | Descripción |
|---|---|---|---|
| GET | `/` | cualquiera | Datos de la conexión: empresa, tasa, ITBIS, secuencias NCF disponibles, permisos del token |
| GET | `/clientes` | leer | Lista clientes |
| GET | `/clientes/{id}` | leer | Un cliente |
| POST | `/clientes` | clientes | Crea un cliente |
| PATCH | `/clientes/{id}` | clientes | Modifica un cliente |
| GET | `/proveedores` | leer | Lista proveedores |
| GET | `/proveedores/{id}` | leer | Un proveedor |
| POST | `/proveedores` | proveedores | Crea un proveedor |
| PATCH | `/proveedores/{id}` | proveedores | Modifica un proveedor |
| GET | `/productos` | leer | Lista productos y servicios con su existencia |
| GET | `/productos/{id o sku}` | leer | Un producto |
| POST | `/productos` | productos | Crea un producto o servicio |
| PATCH | `/productos/{id}` | productos | Modifica precio, costo, nombre, etc. |
| GET | `/ventas` | leer | Lista facturas con su saldo |
| GET | `/ventas/{id o número}` | leer | Una factura |
| POST | `/ventas` | ventas | Emite una factura |
| POST | `/ventas/{id o número}/cobros` | cobros | Registra un cobro a una factura |
| GET | `/compras` | leer | Lista compras con su saldo |
| GET | `/compras/{id o número}` | leer | Una compra |
| POST | `/compras` | compras | Registra una compra |
| POST | `/compras/{id o número}/pagos` | pagos | Registra un pago a una compra |
| GET | `/gastos` | leer | Lista gastos |
| GET | `/gastos/{id}` | leer | Un gasto |
| POST | `/gastos` | gastos | Registra un gasto |

### Parámetros de los listados (GET)

| Parámetro | Uso |
|---|---|
| `buscar` | Texto en nombre, SKU, RNC, correo, categoría o descripción |
| `desde`, `hasta` | Rango de fechas `AAAA-MM-DD` (facturas, compras, gastos) |
| `clienteId`, `proveedorId`, `estado`, `categoria`, `tipo` | Filtros exactos. `estado`: `Pagada`, `Pendiente` o `Anulada` |
| `activos=todos` | En productos, incluye los inactivos |
| `pagina`, `limite` | Paginación. `limite` por defecto 50, máximo 200 |

Facturas y compras vienen de la más reciente a la más antigua y traen el campo `saldo`.

## 5. Detalle y ejemplos

En los ejemplos, `$KPL` es la dirección base y `$TOKEN` el token:

```bash
KPL="https://sptljtbilpqidqiliaoh.supabase.co/functions/v1/api/v1"
TOKEN="kpl_…"
```

### GET `/` — comprobar la conexión

```bash
curl "$KPL/" -H "Authorization: Bearer $TOKEN"
```

```json
{ "ok": true, "data": {
  "api": "KPL AGRO", "version": "1.0", "empresa": "KPL AGRO",
  "token": { "nombre": "Asistente IA", "permisos": ["leer", "ventas"] },
  "configuracion": { "monedaBase": "DOP", "tasaUSD": 60, "itbisPorDefecto": 18, "diasCredito": 30, "modoNCF": "B" },
  "secuenciasNCF": [ { "tipo": "B01", "disponibles": 44, "vence": "2027-12-31" } ],
  "metodosDePago": ["Efectivo", "Transferencia", "Tarjeta", "Cheque"], "fechaServidor": "2026-12-14" } }
```

### POST `/clientes` — crear cliente

| Campo | Tipo | Notas |
|---|---|---|
| `nombre` | texto | **Obligatorio** |
| `tipo` | `Local` \| `Exportación` | Por defecto `Local` |
| `rnc` | texto | RNC o cédula. No se puede repetir |
| `pais`, `ciudad`, `direccion`, `telefono`, `email`, `contacto`, `notas` | texto | |
| `tipoNCF` | `B01`, `B02`, `B14`, `B15`, `B16`, `E31`… o `SIN` | Comprobante fijo para este cliente. `SIN` = no lleva comprobante |
| `listaId` | texto | Lista de precios asignada |
| `relacionada` | sí/no | Parte relacionada (para reportes) |

```bash
curl -X POST "$KPL/clientes" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "nombre": "Supermercado Bravo", "rnc": "101-00000-1", "telefono": "809-555-0000", "ciudad": "Santiago" }'
```

`PATCH /clientes/{id}` acepta los mismos campos; solo cambia los que envíes.

### POST `/proveedores` — crear proveedor

Campos: `nombre` (obligatorio), `rnc`, `ciudad`, `direccion`, `telefono`, `email`, `suministra`, `tipo606` (tipo de bienes y servicios del 606), `sinNCF` (`true` si el proveedor no entrega comprobante fiscal), `notas`.

```bash
curl -X POST "$KPL/proveedores" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "nombre": "Finca El Cibao", "rnc": "130-11111-2", "ciudad": "Moca", "suministra": "Ají cubanela" }'
```

### POST `/productos` — crear producto o servicio

| Campo | Tipo | Notas |
|---|---|---|
| `nombre` | texto | **Obligatorio** |
| `sku` | texto | **Obligatorio**, único (se guarda en mayúsculas) |
| `tipo` | `Producto` \| `Servicio` | Los servicios no llevan inventario |
| `precio` | número | Precio de venta |
| `monedaPrecio` | `DOP` \| `USD` | Moneda del precio. Por defecto DOP |
| `costo` | número | Costo en RD$ |
| `unidad`, `categoria`, `desc`, `hs` | texto | `hs` = código arancelario para exportación |
| `minimo` | número | Existencia mínima para alertas |
| `pesoKg`, `pesoBrutoKg` | número | Por unidad, para documentos de exportación |
| `origen` | `Comprado` \| `Propio` \| `Insumo` | Para la contabilidad |
| `activo` | sí/no | |

La **existencia no se puede enviar**: empieza en 0, sube con compras y se corrige con un arqueo en la app.

```bash
curl -X POST "$KPL/productos" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "nombre": "Ají Morrón", "sku": "AJI-MOR", "unidad": "Caja", "precio": 300, "costo": 120 }'
```

### POST `/ventas` — emitir factura

| Campo | Tipo | Notas |
|---|---|---|
| `clienteId` / `clienteRnc` / `clienteNombre` | texto | **Obligatorio** uno de los tres |
| `lineas` | lista | **Obligatorio**. Cada línea: `sku` o `productoId`, `cantidad`, y opcional `precio` |
| `fecha` | fecha | Por defecto hoy |
| `tipo` | `Local` \| `Exportación` | Por defecto el tipo del cliente |
| `moneda` | `DOP` \| `USD` | Por defecto DOP; en exportación, USD |
| `tasa` | número | Tasa del dólar. Por defecto la del sistema |
| `condicion` | `Contado` \| `Crédito` | Por defecto `Contado` (queda pagada) |
| `metodo` | `Efectivo`, `Transferencia`, `Tarjeta`, `Cheque` | Para contado. Por defecto `Efectivo` |
| `vence` | fecha | Para crédito. Por defecto fecha + días de crédito |
| `itbisPct` | número | Por defecto el ITBIS del sistema; 0 en exportación |
| `ncfTipo` | texto | Por defecto lo decide el sistema como en la app (B01 con RNC, B02 consumidor, B16 exportación, o el fijo del cliente). `""` = sin comprobante |
| `notas` | texto | |

Si una línea no trae `precio`, se usa el precio del producto (o el de la lista de precios del cliente), convertido a la moneda de la factura.

Lo que hace el sistema: descuenta la existencia (los servicios no), toma el siguiente número de factura y el siguiente NCF, asigna los lotes, guarda el costo de cada línea para la ganancia, y si es de contado registra el cobro.

```bash
curl -X POST "$KPL/ventas" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -H "Idempotency-Key: pedido-2026-0457" \
  -d '{
    "clienteRnc": "101-00000-1",
    "condicion": "Crédito",
    "lineas": [
      { "sku": "AJI-CUB", "cantidad": 30 },
      { "sku": "SRV-FLETE", "cantidad": 1, "precio": 1500 }
    ],
    "notas": "Pedido por WhatsApp"
  }'
```

```json
{ "ok": true, "data": {
  "id": "mxnoxqu3zuw5ac", "num": 1001, "fecha": "2026-12-14", "clienteId": "c1",
  "tipo": "Local", "moneda": "DOP", "condicion": "Crédito", "vence": "2027-01-13",
  "ncfTipo": "B01", "ncf": "B0100000007",
  "lineas": [ { "productoId": "x1", "nombre": "Ají Cubanela", "cant": 30, "precio": 250, "costo": 110,
                "lotes": [ { "codigo": "L261210-501-1", "cant": 30 } ] }, … ],
  "subtotal": 9000, "itbisPct": 18, "itbis": 1620, "total": 10620,
  "abonos": [], "pagado": 0, "estado": "Pendiente", "usuario": "API · Asistente IA" } }
```

Factura de exportación en dólares:

```json
{ "clienteNombre": "Fresh Imports LLC", "tipo": "Exportación", "tasa": 60.5,
  "lineas": [ { "sku": "AJI-GUS", "cantidad": 40, "precio": 10 } ] }
```

### POST `/ventas/{id o número}/cobros` — cobrar

Campos: `monto` (si no se envía, cobra todo el saldo), `metodo`, `fecha`, `referencia`. El monto va en la moneda de la factura. Cuando el saldo llega a cero, la factura pasa a `Pagada`.

```bash
curl -X POST "$KPL/ventas/1001/cobros" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -H "Idempotency-Key: deposito-88213" \
  -d '{ "monto": 5000, "metodo": "Transferencia", "referencia": "Popular 88213" }'
```

### POST `/compras` — registrar compra

| Campo | Tipo | Notas |
|---|---|---|
| `proveedorId` / `proveedorRnc` / `proveedorNombre` | texto | **Obligatorio** uno de los tres |
| `lineas` | lista | **Obligatorio**. Cada línea: `sku` o `productoId`, `cantidad`, `precio` (costo unitario; si falta, el costo actual), y opcional `finca`, `cosecha` (fecha) |
| `documento` | texto | NCF de la factura del proveedor. Se ignora si el proveedor está marcado sin NCF |
| `fecha`, `condicion`, `metodo`, `vence`, `notas` | | Como en ventas. Por defecto contado y transferencia |
| `moneda`, `tasa` | | Compra en dólares: el costo se convierte a RD$ con la tasa |
| `itbisPct` | número | Por defecto 0 |

Lo que hace el sistema: suma la existencia, recalcula el costo promedio, toma el número de compra, crea un lote por línea (rastreo finca/cosecha) y, si es de contado, registra el pago.

```bash
curl -X POST "$KPL/compras" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -H "Idempotency-Key: compra-cibao-1210" \
  -d '{
    "proveedorRnc": "130-11111-2", "documento": "B0100000123", "fecha": "2026-12-10",
    "condicion": "Crédito",
    "lineas": [ { "sku": "AJI-CUB", "cantidad": 100, "precio": 110, "finca": "El Cibao (Moca)", "cosecha": "2026-12-09" } ]
  }'
```

### POST `/compras/{id o número}/pagos` — pagar al proveedor

Campos: `monto` (si no se envía, paga todo el saldo), `metodo` (por defecto Transferencia), `fecha`, `referencia`.

```bash
curl -X POST "$KPL/compras/501/pagos" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "monto": 5000, "metodo": "Cheque", "referencia": "Cheque 1045" }'
```

### POST `/gastos` — registrar gasto

| Campo | Tipo | Notas |
|---|---|---|
| `categoria` | texto | **Obligatorio**, por ejemplo `Combustible`, `Flete y exportación`, `Nómina` |
| `monto` | número | **Obligatorio**, en RD$, ITBIS incluido |
| `descripcion` | texto | |
| `fecha`, `metodo` | | Por defecto hoy y efectivo |
| `ncf`, `rnc`, `itbis`, `tipo606` | | Si el gasto tiene comprobante fiscal, entra al 606 |

```bash
curl -X POST "$KPL/gastos" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "categoria": "Combustible", "descripcion": "Gasoil camión", "monto": 3540, "itbis": 540,
        "ncf": "B0100000999", "rnc": "101-99999-9", "metodo": "Tarjeta" }'
```

### Consultas

```bash
# Productos con existencia (buscar por texto)
curl "$KPL/productos?buscar=aji" -H "Authorization: Bearer $TOKEN"
# Facturas pendientes de un cliente
curl "$KPL/ventas?clienteId=c1&estado=Pendiente" -H "Authorization: Bearer $TOKEN"
# Una factura por número
curl "$KPL/ventas/1001" -H "Authorization: Bearer $TOKEN"
# Compras de diciembre
curl "$KPL/compras?desde=2026-12-01&hasta=2026-12-31&limite=100" -H "Authorization: Bearer $TOKEN"
```

## 6. Ejemplos en código

### JavaScript (Node 18+)

```js
const KPL = "https://sptljtbilpqidqiliaoh.supabase.co/functions/v1/api/v1";
const TOKEN = process.env.KPL_TOKEN;

async function kpl(metodo, ruta, cuerpo, clave) {
  const r = await fetch(KPL + ruta, {
    method: metodo,
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", ...(clave ? { "Idempotency-Key": clave } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`${j.error.codigo}: ${j.error.mensaje}`);
  return j.data;
}

const factura = await kpl("POST", "/ventas", { clienteRnc: "101-00000-1", lineas: [{ sku: "AJI-CUB", cantidad: 10 }] }, "pedido-457");
console.log(factura.num, factura.ncf, factura.total);
```

### Python

```python
import os, requests
KPL = "https://sptljtbilpqidqiliaoh.supabase.co/functions/v1/api/v1"
H = {"Authorization": f"Bearer {os.environ['KPL_TOKEN']}"}

r = requests.post(f"{KPL}/compras", headers={**H, "Idempotency-Key": "compra-1210"}, json={
    "proveedorNombre": "Finca El Cibao", "documento": "B0100000123",
    "lineas": [{"sku": "AJI-CUB", "cantidad": 100, "precio": 110}],
})
j = r.json()
print(j["data"]["num"] if j["ok"] else j["error"])
```

## 7. Conectar un asistente de IA

El archivo **`api/openapi.json`** describe toda la API en formato OpenAPI 3.1. La mayoría de las plataformas de IA lo importan directamente para crear las "herramientas" o "acciones" del asistente:

- **Asistentes con acciones (por ejemplo GPTs personalizados):** en Acciones, importa `openapi.json`; en Autenticación elige "API Key", tipo "Bearer", y pega el token.
- **n8n, Make, Zapier:** usa un nodo HTTP Request con el encabezado `Authorization: Bearer <token>`, o importa el OpenAPI si la plataforma lo permite.
- **Agentes propios (Claude, OpenAI, etc. por código):** define cada endpoint como una herramienta (function calling) con el esquema del OpenAPI y haz la llamada HTTP con el token desde tu servidor.

Instrucciones sugeridas para el asistente:

> Eres el asistente de registro de KPL AGRO. Antes de facturar, consulta `GET /productos?buscar=` para obtener el SKU exacto y la existencia, y `GET /clientes?buscar=` para el cliente; si el cliente no existe, créalo con `POST /clientes`. No inventes precios: si el usuario no da precio, omite `precio` y el sistema usa el de la lista. En cada `POST` envía un `Idempotency-Key` único por operación y reutiliza la misma clave si reintentas. Si la respuesta trae `ok: false`, explica el `mensaje` al usuario y no reintentes con otros datos sin confirmarlo. Confirma con el usuario el resumen (cliente, productos, cantidades, condición) antes de emitir una factura.

## 8. Instalación (una sola vez)

1. **Base de datos:** en Supabase → SQL Editor, ejecuta el `supabase/schema.sql` de este paquete (no borra datos) y luego `supabase/verificar.sql`.
2. **Función:** en Supabase → Edge Functions → *Deploy a new function* → *Via Editor*. Nombre: `api`. Pega el contenido de `supabase/functions/api/index.ts` y pulsa *Deploy*.
3. En la función `api` → *Settings* (o *Details*), **desactiva "Verify JWT with legacy secret"** y guarda. Esto es necesario porque el token de API no es un JWT de Supabase; la función valida su propio token.
4. Sube el `index.html` nuevo a GitHub/Vercel como siempre.
5. En el sistema: **Configuración → API → Nuevo token**.
6. Prueba: `curl https://sptljtbilpqidqiliaoh.supabase.co/functions/v1/api/v1/ -H "Authorization: Bearer <token>"` debe responder `"ok": true`.

La función usa la clave secreta del proyecto, que Supabase le da en el servidor. No hay que copiarla en ningún sitio.
