// Supabase Edge Function: api
// API REST de KPL AGRO para integraciones (por ejemplo, un asistente de IA que registra datos).
//
// Autenticación: token de API creado en el sistema (Configuración → API), enviado como
//   Authorization: Bearer kpl_xxxxxxxxxxxxxxxx      (o en el encabezado  X-API-Key)
// En la base solo se guarda la huella SHA-256 del token; el token se muestra una sola vez al crearlo.
//
// Despliegue: Panel de Supabase → Edge Functions → Deploy a new function → Via Editor,
//   nombre "api", pega este archivo y pulsa Deploy. Luego, en la pestaña Settings de la función,
//   desactiva "Verify JWT with legacy secret" (los tokens de API no son JWT de Supabase).
//
// La función usa la clave secreta del proyecto, que Supabase inyecta en el servidor; nunca sale de aquí.
// Hace exactamente lo mismo que la app: numeración, NCF, existencias, costo promedio, lotes y bitácora.
// La contabilidad se genera sola a partir de los documentos.

import { createClient } from "npm:@supabase/supabase-js@2";

const VERSION_API = "1.0";
const PERMISOS = ["leer", "clientes", "proveedores", "productos", "ventas", "cobros", "compras", "pagos", "gastos"];
const METODOS = ["Efectivo", "Transferencia", "Tarjeta", "Cheque"];
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-api-key, idempotency-key, content-type, apikey, x-client-info",
};

class ApiError extends Error {
  constructor(public status: number, public codigo: string, mensaje: string, public detalle?: unknown) { super(mensaje); }
}
const fallo = (status: number, codigo: string, mensaje: string, detalle?: unknown) => { throw new ApiError(status, codigo, mensaje, detalle); };
const responder = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });

// ---------- utilidades ----------
const r2 = (n: number) => Math.round((+n + Number.EPSILON) * 100) / 100;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10); // República Dominicana (UTC−4)
const addDays = (f: string, n: number) => { const d = new Date(f + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const soloDig = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const esFecha = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const num = (v: unknown, campo: string, { min = -Infinity, requerido = false } = {}) => {
  if (v === undefined || v === null || v === "") { if (requerido) fallo(422, "CAMPO_REQUERIDO", `Falta el campo "${campo}".`); return undefined; }
  const n = Number(v); if (!isFinite(n)) fallo(422, "VALOR_INVALIDO", `"${campo}" debe ser un número.`);
  if (n < min) fallo(422, "VALOR_INVALIDO", `"${campo}" debe ser mayor o igual que ${min}.`);
  return n;
};
const txt = (v: unknown, max = 300) => (v === undefined || v === null) ? undefined : String(v).trim().slice(0, max);
async function sha256(t: string) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); }
const fmtNCF = (tipo: string, n: number) => tipo + String(n).padStart(tipo.startsWith("E") ? 10 : 8, "0");

// ---------- acceso a datos (tabla única "registros") ----------
type Doc = Record<string, any>;
const db = () => createClient(Deno.env.get("SUPABASE_URL")!, (Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"))!, { auth: { persistSession: false } });
let sb: ReturnType<typeof db>;
async function todos(col: string): Promise<Doc[]> {
  const out: Doc[] = []; const paso = 1000;
  for (let desde = 0; ; desde += paso) {
    const { data, error } = await sb.from("registros").select("data").eq("coleccion", col).range(desde, desde + paso - 1);
    if (error) fallo(500, "ERROR_BASE", error.message);
    out.push(...(data || []).map((r: any) => r.data)); if (!data || data.length < paso) break;
  }
  return out;
}
async function uno(col: string, id: string): Promise<Doc | null> {
  const { data, error } = await sb.from("registros").select("data").eq("coleccion", col).eq("id", id).maybeSingle();
  if (error) fallo(500, "ERROR_BASE", error.message); return data?.data ?? null;
}
async function porCampo(col: string, campo: string, valor: string): Promise<Doc[]> {
  const { data, error } = await sb.from("registros").select("data").eq("coleccion", col).eq(`data->>${campo}`, valor);
  if (error) fallo(500, "ERROR_BASE", error.message); return (data || []).map((r: any) => r.data);
}
async function rpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) {
    const m = error.message || "";
    const st = /STOCK_INSUFICIENTE:([^:]*):([-\d.]+)/.exec(m); if (st) fallo(409, "STOCK_INSUFICIENTE", `No hay suficiente ${st[1]}: quedan ${+st[2]}.`);
    if (/CONFLICTO/.test(m)) fallo(409, "CONFLICTO", "El registro cambió mientras se procesaba. Vuelve a intentarlo.");
    if (/agotada|vencida|Secuencia no encontrada/.test(m)) fallo(409, "NCF_NO_DISPONIBLE", m);
    if (/Could not find the function|PGRST202/.test(m + (error as any).code)) fallo(500, "BASE_DESACTUALIZADA", "Falta ejecutar el schema.sql actualizado en Supabase.");
    fallo(500, "ERROR_BASE", m);
  }
  return data;
}
/** Guarda con control de versión: v = versión que se leyó (0 si es nuevo). */
async function guardar(col: string, d: Doc, v: number) {
  d.updated = Date.now();
  const nv = await rpc("guardar", { p_col: col, p_id: d.id, p_data: d, p_ver: v }); d.v = +nv; return d;
}

// ---------- contexto: configuración y token ----------
let config: Doc = {};
const feat = (k: string) => (config.funciones || {})[k] !== false;
let token: Doc | null = null;
const quien = () => "API · " + (token?.nombre || "token");
async function bitacora(accion: string, modulo: string, detalle: string) {
  if (!feat("bitacora")) return;
  const id = uid();
  await guardar("bitacora", { id, fecha: new Date().toISOString(), usuario: quien(), email: "api", accion, modulo, detalle: detalle.slice(0, 300) }, 0).catch(() => {});
}
function exigir(p: string) { if (!token!.permisos?.includes(p)) fallo(403, "SIN_PERMISO", `Este token no tiene el permiso "${p}". Actívalo en Configuración → API.`); }

async function autenticar(req: Request) {
  const h = req.headers.get("x-api-key") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!h || !h.startsWith("kpl_")) fallo(401, "TOKEN_REQUERIDO", "Envía el token de API en el encabezado Authorization: Bearer kpl_… (o X-API-Key).");
  const hash = await sha256(h.trim());
  const [t] = await porCampo("apitokens", "hash", hash);
  if (!t || t.activo === false) fallo(401, "TOKEN_INVALIDO", "El token no existe o fue desactivado.");
  if (t.vence && t.vence < hoyRD()) fallo(401, "TOKEN_VENCIDO", "El token está vencido.");
  token = t;
  const ahora = Date.now();
  if (!t.ultimoUso || ahora - Date.parse(t.ultimoUso) > 5 * 60e3) { const t2 = { ...t, ultimoUso: new Date().toISOString() }; await guardar("apitokens", t2, t.v || 0).catch(() => {}); }
  config = (await uno("config", "main")) || {};
}

// ---------- reglas de negocio compartidas con la app ----------
const tasaDe = (d: Doc) => d?.moneda === "USD" ? (+d.tasa || config.tasa || 1) : 1;
const esServicio = (p: Doc) => p?.tipo === "Servicio";
const monP = (p: Doc) => p?.monedaPrecio === "USD" ? "USD" : "DOP";
const toE = (t: string) => config.ncfModo === "E" ? (({ B01: "E31", B02: "E32", B14: "E44", B15: "E45", B16: "E46", B04: "E34" } as Record<string, string>)[t] || t) : t;
function ncfDefault(c: Doc, tipoVenta: string) {
  if (c?.tipoNCF === "SIN") return ""; if (c?.tipoNCF) return toE(c.tipoNCF);
  if (tipoVenta === "Exportación") return toE("B16");
  if (c?.rnc && c.tipo !== "Exportación") return toE("B01");
  return config.ncfSinRnc === "SIN" ? "" : toE("B02");
}
const saldoVenta = (v: Doc) => r2(v.total - (v.abonos || []).reduce((a: number, x: Doc) => a + (+x.monto || 0), 0));
const pagosCompra = (c: Doc) => c.pagos || (c.estado === "Pagada" ? [{ fecha: c.pagadaEl || c.fecha, monto: c.total, metodo: c.metodo || "Transferencia" }] : []);
const saldoCompra = (c: Doc) => r2(c.total - pagosCompra(c).reduce((a: number, x: Doc) => a + (+x.monto || 0), 0));

async function buscarProducto(ref: Doc, i: number) {
  if (ref.productoId) { const p = await uno("productos", String(ref.productoId)); if (p) return p; }
  if (ref.sku) { const ps = await porCampo("productos", "sku", String(ref.sku).toUpperCase().trim()); if (ps[0]) return ps[0]; }
  return fallo(422, "PRODUCTO_NO_ENCONTRADO", `Línea ${i + 1}: no existe el producto ${ref.productoId || ref.sku || "(sin productoId ni sku)"}.`);
}
async function buscarTercero(col: "clientes" | "proveedores", b: Doc) {
  const pre = col === "clientes" ? "cliente" : "proveedor";
  const id = b[pre + "Id"], rnc = soloDig(b[pre + "Rnc"]), nombre = b[pre + "Nombre"];
  if (id) { const x = await uno(col, String(id)); if (x) return x; fallo(422, pre.toUpperCase() + "_NO_ENCONTRADO", `No existe el ${pre} con id ${id}.`); }
  const L = await todos(col);
  if (rnc) { const x = L.find(c => soloDig(c.rnc) === rnc); if (x) return x; fallo(422, pre.toUpperCase() + "_NO_ENCONTRADO", `No existe un ${pre} con RNC ${rnc}.`); }
  if (nombre) { const xs = L.filter(c => norm(c.nombre) === norm(nombre)); if (xs.length === 1) return xs[0]; fallo(422, pre.toUpperCase() + (xs.length ? "_AMBIGUO" : "_NO_ENCONTRADO"), xs.length ? `Hay ${xs.length} ${col} con ese nombre; usa ${pre}Id.` : `No existe el ${pre} "${nombre}". Créalo primero con POST /${col}.`); }
  return fallo(422, "CAMPO_REQUERIDO", `Indica el ${pre} con ${pre}Id, ${pre}Rnc o ${pre}Nombre.`);
}
async function precioVenta(p: Doc, cli: Doc, cur: string, tasa: number) {
  let base = +p.precio || 0, mon = monP(p);
  if (feat("listas") && cli?.listaId) { const L = await uno("listas", cli.listaId); if (L?.precios?.[p.id] != null && L.precios[p.id] !== "") { base = +L.precios[p.id]; mon = L.moneda || "DOP"; } }
  if (mon === cur) return r2(base); return cur === "USD" ? r2(base / tasa) : r2(base * tasa);
}
async function moverStock(items: { id: string; delta: number; costo?: number }[], negativo = false) {
  const m: Record<string, Doc> = {};
  items.forEach(i => { if (!i.delta) return; const x = m[i.id] ||= { id: i.id, delta: 0 }; if (i.costo != null) { const q0 = Math.abs(x._q || 0), q1 = Math.abs(i.delta); x.costo = x.costo != null && q0 + q1 ? r2((x.costo * q0 + i.costo * q1) / (q0 + q1)) : i.costo; x._q = q0 + q1; } x.delta = r2(x.delta + i.delta); });
  const list = Object.values(m).filter(i => i.delta).map(({ _q, ...x }) => x); if (!list.length) return;
  await rpc("mover_stock", { items: list, permitir_negativo: negativo });
}
async function seqNCF(tipo: string) {
  const hoy = hoyRD();
  return (await todos("ncf")).filter(s => s.activo !== false && s.tipo === tipo && +s.actual <= +s.hasta && (!s.vence || s.vence >= hoy)).sort((a, b) => a.actual - b.actual)[0];
}
async function yaExiste(col: string, clave: string | null) {
  if (!clave) return null; const [d] = await porCampo(col, "apiClave", clave); return d || null;
}

// ---------- vistas públicas de cada recurso ----------
const pub = (d: Doc) => { const { v, updated, por, passHash, ...x } = d; return x; };

// ---------- catálogos: clientes, proveedores, productos ----------
const CAMPOS: Record<string, string[]> = {
  clientes: ["nombre", "tipo", "rnc", "pais", "ciudad", "telefono", "email", "contacto", "direccion", "tipoNCF", "listaId", "relacionada", "notas"],
  proveedores: ["nombre", "rnc", "ciudad", "telefono", "email", "suministra", "direccion", "tipo606", "sinNCF", "notas"],
  productos: ["nombre", "sku", "tipo", "categoria", "unidad", "costo", "precio", "monedaPrecio", "minimo", "pesoKg", "pesoBrutoKg", "hs", "desc", "activo", "origen"],
};
function limpiarCatalogo(col: string, b: Doc, nuevo: boolean) {
  const o: Doc = {};
  for (const k of CAMPOS[col]) if (b[k] !== undefined) o[k] = b[k];
  const desconocidos = Object.keys(b).filter(k => !CAMPOS[col].includes(k) && !["id", "stock"].includes(k));
  if (b.stock !== undefined) fallo(422, "CAMPO_NO_PERMITIDO", "La existencia no se escribe directamente: sube con compras (POST /compras) y se corrige con un arqueo en el sistema.");
  if (nuevo && !txt(o.nombre)) fallo(422, "CAMPO_REQUERIDO", 'Falta el campo "nombre".');
  if (o.nombre !== undefined) o.nombre = txt(o.nombre, 160);
  if (col === "clientes") {
    if (o.tipo !== undefined && !["Local", "Exportación"].includes(o.tipo)) fallo(422, "VALOR_INVALIDO", '"tipo" debe ser "Local" o "Exportación".');
    if (o.tipoNCF !== undefined && o.tipoNCF !== "" && !["SIN", "B01", "B02", "B14", "B15", "B16", "E31", "E32", "E44", "E45", "E46"].includes(o.tipoNCF)) fallo(422, "VALOR_INVALIDO", '"tipoNCF" no es válido.');
    if (o.relacionada !== undefined) o.relacionada = !!o.relacionada;
    if (nuevo) { o.tipo ||= "Local"; o.pais ||= o.tipo === "Exportación" ? "" : "República Dominicana"; }
  }
  if (col === "proveedores" && o.sinNCF !== undefined) o.sinNCF = o.sinNCF ? "1" : "";
  if (col === "productos") {
    if (o.sku !== undefined) o.sku = String(o.sku).toUpperCase().trim();
    if (nuevo && !o.sku) fallo(422, "CAMPO_REQUERIDO", 'Falta el campo "sku" (código único del producto).');
    if (o.tipo !== undefined && !["Producto", "Servicio"].includes(o.tipo)) fallo(422, "VALOR_INVALIDO", '"tipo" debe ser "Producto" o "Servicio".');
    if (o.monedaPrecio !== undefined && !["DOP", "USD"].includes(o.monedaPrecio)) fallo(422, "VALOR_INVALIDO", '"monedaPrecio" debe ser "DOP" o "USD".');
    if (o.origen !== undefined && !["Comprado", "Propio", "Insumo"].includes(o.origen)) fallo(422, "VALOR_INVALIDO", '"origen" debe ser "Comprado", "Propio" o "Insumo".');
    for (const k of ["costo", "precio", "minimo", "pesoKg", "pesoBrutoKg"]) if (o[k] !== undefined) o[k] = num(o[k], k, { min: 0 });
    if (o.activo !== undefined) o.activo = !!o.activo;
    if (nuevo) Object.assign(o, { tipo: o.tipo || "Producto", categoria: o.categoria || (o.tipo === "Servicio" ? "Servicios" : "General"), unidad: o.unidad || (o.tipo === "Servicio" ? "Servicio" : "Unidad"), costo: o.costo ?? 0, precio: o.precio ?? 0, minimo: o.tipo === "Servicio" ? 0 : (o.minimo ?? 0), stock: 0, color: "#1E6B45", forma: o.tipo === "Servicio" ? "servicio" : "caja", activo: o.activo ?? true, foto: "" });
    if (o.monedaPrecio === "DOP") delete o.monedaPrecio;
  }
  for (const k of Object.keys(o)) if (typeof o[k] === "string") o[k] = txt(o[k], k === "desc" || k === "notas" ? 1000 : 300);
  return { o, desconocidos };
}
async function crearCatalogo(col: string, b: Doc, clave: string | null) {
  exigir(col);
  const prev = await yaExiste(col, clave); if (prev) return { status: 200, body: { ok: true, repetido: true, data: pub(prev) } };
  const { o, desconocidos } = limpiarCatalogo(col, b, true);
  const L = await todos(col);
  if (col === "productos" && L.some(x => x.sku === o.sku)) fallo(409, "DUPLICADO", `Ya existe un producto con el SKU ${o.sku}.`, { id: L.find(x => x.sku === o.sku)!.id });
  if (col !== "productos" && soloDig(o.rnc) && L.some(x => soloDig(x.rnc) === soloDig(o.rnc))) { const x = L.find(x => soloDig(x.rnc) === soloDig(o.rnc))!; fallo(409, "DUPLICADO", `Ya existe "${x.nombre}" con el RNC ${o.rnc}.`, { id: x.id }); }
  const d = await guardar(col, { id: uid(), ...o, ...(clave ? { apiClave: clave } : {}), origenRegistro: "api", creadoPor: quien() }, 0);
  await bitacora("Creó", { clientes: "Clientes", proveedores: "Proveedores", productos: "Productos" }[col]!, `${d.nombre} (vía API)`);
  return { status: 201, body: { ok: true, data: pub(d), ...(desconocidos.length ? { avisos: [`Campos ignorados: ${desconocidos.join(", ")}`] } : {}) } };
}
async function editarCatalogo(col: string, id: string, b: Doc) {
  exigir(col);
  const actual = await uno(col, id); if (!actual) fallo(404, "NO_ENCONTRADO", `No existe ${col.slice(0, -1)} con id ${id}.`);
  const { o, desconocidos } = limpiarCatalogo(col, b, false);
  if (col === "productos" && o.sku && o.sku !== actual!.sku && (await porCampo("productos", "sku", o.sku)).length) fallo(409, "DUPLICADO", `Ya existe un producto con el SKU ${o.sku}.`);
  const d = { ...actual!, ...o }; if (col === "productos" && b.monedaPrecio === "DOP") delete d.monedaPrecio;
  await guardar(col, d, actual!.v || 0);
  await bitacora("Modificó", { clientes: "Clientes", proveedores: "Proveedores", productos: "Productos" }[col]!, `${d.nombre} (vía API): ${Object.keys(o).join(", ")}`);
  return { status: 200, body: { ok: true, data: pub(d), ...(desconocidos.length ? { avisos: [`Campos ignorados: ${desconocidos.join(", ")}`] } : {}) } };
}

// ---------- documentos: lectura de líneas ----------
async function leerLineas(b: Doc, kind: "venta" | "compra", ctx: { cur: string; tasa: number; cli?: Doc; prov?: Doc; fecha: string }) {
  if (!Array.isArray(b.lineas) || !b.lineas.length) fallo(422, "CAMPO_REQUERIDO", 'Incluye "lineas": [{ "sku" o "productoId", "cantidad", "precio" }].');
  if (b.lineas.length > 200) fallo(422, "DEMASIADAS_LINEAS", "Máximo 200 líneas por documento.");
  const out: Doc[] = [];
  for (const [i, l] of (b.lineas as Doc[]).entries()) {
    const p = await buscarProducto(l, i);
    if (p.activo === false) fallo(422, "PRODUCTO_INACTIVO", `Línea ${i + 1}: ${p.nombre} está inactivo.`);
    const cant = num(l.cantidad ?? l.cant, `lineas[${i}].cantidad`, { requerido: true })!; if (!(cant > 0)) fallo(422, "VALOR_INVALIDO", `Línea ${i + 1}: la cantidad debe ser mayor que cero.`);
    let precio = num(l.precio, `lineas[${i}].precio`, { min: 0 });
    if (precio === undefined) precio = kind === "compra" ? (ctx.cur === "USD" ? r2(p.costo / ctx.tasa) : +p.costo || 0) : await precioVenta(p, ctx.cli!, ctx.cur, ctx.tasa);
    const x: Doc = { productoId: p.id, nombre: p.nombre, unidad: p.unidad, pesoKg: p.pesoKg || 0, pesoBrutoKg: p.pesoBrutoKg || 0, hs: p.hs || "", uv: "base", cant: Math.round(cant * 1e5) / 1e5, precio: Math.round(precio * 1e4) / 1e4 };
    if (kind === "compra") { const pv = ctx.prov!; x.finca = txt(l.finca, 120) || (pv.nombre + (pv.ciudad ? ` (${pv.ciudad})` : "")); x.cosecha = esFecha(l.cosecha) ? l.cosecha : ctx.fecha; }
    out.push(Object.assign(x, { _p: p }));
  }
  return out;
}
const totales = (lineas: Doc[], itbisPct: number) => { const subtotal = r2(lineas.reduce((a, l) => a + l.cant * l.precio, 0)); const itbis = r2(subtotal * itbisPct / 100); return { subtotal, itbis, total: r2(subtotal + itbis) }; };
function comunes(b: Doc) {
  const fecha = b.fecha === undefined ? hoyRD() : esFecha(b.fecha) ? b.fecha : fallo(422, "VALOR_INVALIDO", '"fecha" debe tener el formato AAAA-MM-DD.');
  const condicion = b.condicion ?? "Contado"; if (!["Contado", "Crédito"].includes(condicion)) fallo(422, "VALOR_INVALIDO", '"condicion" debe ser "Contado" o "Crédito".');
  const metodo = b.metodo ?? "Efectivo"; if (!METODOS.includes(metodo)) fallo(422, "VALOR_INVALIDO", `"metodo" debe ser uno de: ${METODOS.join(", ")}.`);
  const moneda = b.moneda; if (moneda !== undefined && !["DOP", "USD"].includes(moneda)) fallo(422, "VALOR_INVALIDO", '"moneda" debe ser "DOP" o "USD".');
  return { fecha: fecha as string, condicion, metodo, moneda };
}

// ---------- ventas (facturas) ----------
async function crearVenta(b: Doc, clave: string | null) {
  exigir("ventas");
  const prev = await yaExiste("ventas", clave); if (prev) return { status: 200, body: { ok: true, repetido: true, data: pub(prev) } };
  const cli = await buscarTercero("clientes", b);
  const c = comunes(b);
  const tipo = b.tipo ?? (cli.tipo === "Exportación" ? "Exportación" : "Local"); if (!["Local", "Exportación"].includes(tipo)) fallo(422, "VALOR_INVALIDO", '"tipo" debe ser "Local" o "Exportación".');
  const moneda = c.moneda ?? (tipo === "Exportación" ? "USD" : "DOP");
  const tasa = num(b.tasa, "tasa", { min: 0.0001 }) ?? (+config.tasa || 1);
  const itbisPct = num(b.itbisPct, "itbisPct", { min: 0 }) ?? (tipo === "Exportación" ? 0 : (+config.itbis || 0));
  const lineas = await leerLineas(b, "venta", { cur: moneda, tasa, cli, fecha: c.fecha });
  let ncfTipo = b.ncfTipo === undefined ? ncfDefault(cli, tipo) : (b.ncfTipo || "");
  if (!feat("ncf")) ncfTipo = "";
  const seq = ncfTipo ? await seqNCF(ncfTipo) : null;
  if (ncfTipo && !seq) fallo(409, "NCF_NO_DISPONIBLE", `No hay secuencia NCF ${ncfTipo} vigente. Agrégala en el sistema (Configuración → Comprobantes) o envía "ncfTipo": "" para facturar sin comprobante.`);
  const t = totales(lineas, itbisPct);
  const usuario = quien();
  // 1) existencias (atómico; si no alcanza, no se descuenta nada)
  await moverStock(lineas.filter(l => !esServicio(l._p)).map(l => ({ id: l.productoId, delta: -l.cant })));
  let ncf = "", ncfVence = "";
  try { if (seq) { const n = await rpc("tomar_ncf", { seq_id: seq.id }); ncf = fmtNCF(ncfTipo, +n); ncfVence = seq.vence || ""; } }
  catch (e) { await moverStock(lineas.filter(l => !esServicio(l._p)).map(l => ({ id: l.productoId, delta: l.cant })), true); throw e; }
  const numero = +(await rpc("tomar_numero", { p_col: "ventas", p_inicio: 1001 }));
  for (const l of lineas) {
    l.costo = +l._p.costo || 0;
    l.lotes = feat("lotes") && !esServicio(l._p) ? ((await rpc("mover_lotes", { p_ops: [{ accion: "consumir", producto: l.productoId, cant: l.cant }] })) as Doc[])[0]?.asig || [] : [];
    delete l._p;
  }
  const v: Doc = {
    id: uid(), num: numero, clienteId: cli.id, fecha: c.fecha, tipo, moneda, tasa: moneda === "USD" ? tasa : (+config.tasa || tasa), condicion: c.condicion,
    vence: c.condicion === "Crédito" ? (esFecha(b.vence) ? b.vence : addDays(c.fecha, +config.diasCredito || 30)) : "",
    itbisPct, lineas, ...t, notas: txt(b.notas, 1000) || "", emb: {}, usuario, origenRegistro: "api", ...(clave ? { apiClave: clave } : {}),
    ...(feat("ncf") && ncfTipo ? { ncfTipo } : {}), ncf, ncfVence,
  };
  if (c.condicion === "Contado") { v.metodo = c.metodo; v.abonos = [{ fecha: v.fecha, monto: v.total, metodo: c.metodo, usuario }]; v.pagado = v.total; v.estado = "Pagada"; }
  else { v.abonos = []; v.pagado = 0; v.estado = "Pendiente"; }
  await guardar("ventas", v, 0);
  await bitacora("Emitió", "Ventas", `Factura #${v.num}${v.ncf ? " · " + v.ncf : ""} a ${cli.nombre} por ${v.moneda === "USD" ? "US$" : "RD$"}${v.total.toFixed(2)} (vía API)`);
  return { status: 201, body: { ok: true, data: pub(v) } };
}
async function cobrarVenta(ref: string, b: Doc, clave: string | null) {
  exigir("cobros");
  for (let intento = 0; intento < 3; intento++) {
    const v = await docPorRef("ventas", ref);
    if (clave && (v.abonos || []).some((a: Doc) => a.apiClave === clave)) return { status: 200, body: { ok: true, repetido: true, data: pub(v) } };
    if (v.estado === "Anulada") fallo(409, "DOCUMENTO_ANULADO", `La factura #${v.num} está anulada.`);
    const sal = saldoVenta(v); if (sal <= 0.01) fallo(409, "SIN_SALDO", `La factura #${v.num} ya está saldada.`);
    const monto = r2(num(b.monto, "monto", { min: 0 }) ?? sal); if (!(monto > 0)) fallo(422, "VALOR_INVALIDO", '"monto" debe ser mayor que cero.');
    if (monto > sal + 0.01) fallo(422, "MONTO_EXCEDE_SALDO", `El monto supera el saldo pendiente (${sal}).`);
    const metodo = b.metodo ?? "Efectivo"; if (!METODOS.includes(metodo)) fallo(422, "VALOR_INVALIDO", `"metodo" debe ser uno de: ${METODOS.join(", ")}.`);
    const fecha = b.fecha === undefined ? hoyRD() : esFecha(b.fecha) ? b.fecha : fallo(422, "VALOR_INVALIDO", '"fecha" debe tener el formato AAAA-MM-DD.');
    const ab: Doc = { fecha, monto, metodo, usuario: quien(), ...(txt(b.referencia) ? { referencia: txt(b.referencia) } : {}), ...(clave ? { apiClave: clave } : {}) };
    const n: Doc = { ...v, abonos: [...(v.abonos || []), ab] }; n.pagado = r2((v.pagado || 0) + monto); if (saldoVenta(n) <= 0.01) n.estado = "Pagada";
    try { await guardar("ventas", n, v.v || 0); } catch (e) { if (e instanceof ApiError && e.codigo === "CONFLICTO") continue; throw e; }
    await bitacora("Cobró", "Ventas", `${v.moneda === "USD" ? "US$" : "RD$"}${monto.toFixed(2)} en ${metodo} a la factura #${v.num} (vía API)`);
    return { status: 201, body: { ok: true, data: pub(n) } };
  }
  return fallo(409, "CONFLICTO", "La factura cambió varias veces mientras se cobraba. Vuelve a intentarlo.");
}

// ---------- compras ----------
async function crearCompra(b: Doc, clave: string | null) {
  exigir("compras");
  const prev = await yaExiste("compras", clave); if (prev) return { status: 200, body: { ok: true, repetido: true, data: pub(prev) } };
  const prov = await buscarTercero("proveedores", b);
  const c = comunes(b);
  const moneda = c.moneda ?? "DOP";
  const tasa = num(b.tasa, "tasa", { min: 0.0001 }) ?? (+config.tasa || 1);
  const itbisPct = num(b.itbisPct, "itbisPct", { min: 0 }) ?? 0;
  const lineas = await leerLineas(b, "compra", { cur: moneda, tasa, prov, fecha: c.fecha });
  const documento = prov.sinNCF ? "" : (txt(b.documento ?? b.ncf, 19) || "").toUpperCase();
  const t = totales(lineas, itbisPct);
  const k = moneda === "USD" ? tasa : 1;
  await moverStock(lineas.filter(l => !esServicio(l._p)).map(l => ({ id: l.productoId, delta: l.cant, costo: r2(l.precio * k) })));
  const numero = +(await rpc("tomar_numero", { p_col: "compras", p_inicio: 501 }));
  const id = uid();
  if (feat("lotes")) for (const [i, l] of lineas.entries()) {
    if (esServicio(l._p)) continue;
    const lote = await guardar("lotes", { id: uid(), codigo: `L${String(l.cosecha || c.fecha).replace(/-/g, "").slice(2)}-${numero}-${i + 1}`, productoId: l.productoId, finca: l.finca, cosecha: l.cosecha || c.fecha, fecha: c.fecha, compraId: id, compraNum: numero, proveedorId: prov.id, cantidad: l.cant, disponible: l.cant }, 0);
    l.loteId = lote.id; l.lote = lote.codigo;
  }
  lineas.forEach(l => delete l._p);
  const usuario = quien();
  const co: Doc = { id, num: numero, proveedorId: prov.id, fecha: c.fecha, condicion: c.condicion, documento, itbisPct, lineas, ...t, notas: txt(b.notas, 1000) || "", usuario, origenRegistro: "api", ...(clave ? { apiClave: clave } : {}),
    ...(moneda === "USD" ? { moneda: "USD", tasa } : {}), ...(esFecha(b.vence) && c.condicion === "Crédito" ? { vence: b.vence } : {}) };
  if (c.condicion === "Contado") { co.metodo = c.metodo; co.pagos = [{ fecha: co.fecha, monto: co.total, metodo: c.metodo, usuario }]; co.pagado = co.total; co.estado = "Pagada"; co.pagadaEl = co.fecha; }
  else { co.pagos = []; co.pagado = 0; co.estado = "Pendiente"; }
  await guardar("compras", co, 0);
  await bitacora("Registró", "Compras", `Compra #${co.num} a ${prov.nombre} por ${moneda === "USD" ? "US$" : "RD$"}${co.total.toFixed(2)} (vía API)`);
  return { status: 201, body: { ok: true, data: pub(co) } };
}
async function pagarCompra(ref: string, b: Doc, clave: string | null) {
  exigir("pagos");
  for (let intento = 0; intento < 3; intento++) {
    const c = await docPorRef("compras", ref);
    if (clave && pagosCompra(c).some((a: Doc) => a.apiClave === clave)) return { status: 200, body: { ok: true, repetido: true, data: pub(c) } };
    if (c.estado === "Anulada") fallo(409, "DOCUMENTO_ANULADO", `La compra #${c.num} está anulada.`);
    const sal = saldoCompra(c); if (sal <= 0.01) fallo(409, "SIN_SALDO", `La compra #${c.num} ya está pagada.`);
    const monto = r2(num(b.monto, "monto", { min: 0 }) ?? sal); if (!(monto > 0)) fallo(422, "VALOR_INVALIDO", '"monto" debe ser mayor que cero.');
    if (monto > sal + 0.01) fallo(422, "MONTO_EXCEDE_SALDO", `El monto supera el saldo pendiente (${sal}).`);
    const metodo = b.metodo ?? "Transferencia"; if (!METODOS.includes(metodo)) fallo(422, "VALOR_INVALIDO", `"metodo" debe ser uno de: ${METODOS.join(", ")}.`);
    const fecha = b.fecha === undefined ? hoyRD() : esFecha(b.fecha) ? b.fecha : fallo(422, "VALOR_INVALIDO", '"fecha" debe tener el formato AAAA-MM-DD.');
    const pg: Doc = { fecha, monto, metodo, usuario: quien(), ...(txt(b.referencia) ? { referencia: txt(b.referencia) } : {}), ...(clave ? { apiClave: clave } : {}) };
    const n: Doc = { ...c, pagos: [...pagosCompra(c), pg] }; n.pagado = r2(n.pagos.reduce((a: number, x: Doc) => a + (+x.monto || 0), 0));
    if (saldoCompra(n) <= 0.01) { n.estado = "Pagada"; n.pagadaEl = fecha; }
    try { await guardar("compras", n, c.v || 0); } catch (e) { if (e instanceof ApiError && e.codigo === "CONFLICTO") continue; throw e; }
    await bitacora("Pagó", "Compras", `${c.moneda === "USD" ? "US$" : "RD$"}${monto.toFixed(2)} en ${metodo} a la compra #${c.num} (vía API)`);
    return { status: 201, body: { ok: true, data: pub(n) } };
  }
  return fallo(409, "CONFLICTO", "La compra cambió varias veces mientras se pagaba. Vuelve a intentarlo.");
}

// ---------- gastos ----------
async function crearGasto(b: Doc, clave: string | null) {
  exigir("gastos");
  const prev = await yaExiste("gastos", clave); if (prev) return { status: 200, body: { ok: true, repetido: true, data: pub(prev) } };
  const categoria = txt(b.categoria, 80); if (!categoria) fallo(422, "CAMPO_REQUERIDO", 'Falta el campo "categoria" (por ejemplo "Combustible", "Flete y exportación", "Nómina").');
  const monto = num(b.monto, "monto", { min: 0, requerido: true })!; if (!(monto > 0)) fallo(422, "VALOR_INVALIDO", '"monto" debe ser mayor que cero.');
  const itbis = num(b.itbis, "itbis", { min: 0 }) ?? 0; if (itbis > monto) fallo(422, "VALOR_INVALIDO", '"itbis" no puede ser mayor que "monto" (el monto incluye el ITBIS).');
  const c = comunes(b);
  const g: Doc = { id: uid(), fecha: c.fecha, categoria, descripcion: txt(b.descripcion, 300) || categoria, monto: r2(monto), metodo: c.metodo, usuario: quien(), origenRegistro: "api", ...(clave ? { apiClave: clave } : {}) };
  if (b.ncf) { g.ncf = String(b.ncf).toUpperCase().trim(); g.rnc = txt(b.rnc, 20) || ""; g.itbis = r2(itbis); if (b.tipo606) g.tipo606 = String(b.tipo606); }
  else if (itbis) g.itbis = r2(itbis);
  await guardar("gastos", g, 0);
  await bitacora("Registró", "Gastos", `${g.descripcion} · RD$${g.monto.toFixed(2)} (vía API)`);
  return { status: 201, body: { ok: true, data: pub(g) } };
}

// ---------- lectura ----------
async function docPorRef(col: string, ref: string) {
  const d = /^\d+$/.test(ref) ? (await porCampo(col, "num", ref))[0] || (await todos(col)).find(x => String(x.num) === ref) : await uno(col, ref);
  if (!d) fallo(404, "NO_ENCONTRADO", `No existe ${col === "ventas" ? "la factura" : "la compra"} ${ref}.`);
  return d!;
}
function paginar(L: Doc[], q: URLSearchParams) {
  const limite = Math.min(200, Math.max(1, +(q.get("limite") || 50))), pagina = Math.max(1, +(q.get("pagina") || 1));
  return { data: L.slice((pagina - 1) * limite, pagina * limite).map(pub), pagina, limite, total: L.length };
}
async function listar(col: string, q: URLSearchParams) {
  exigir("leer");
  let L = await todos(col);
  const buscar = norm(q.get("buscar"));
  if (buscar) L = L.filter(d => norm([d.nombre, d.sku, d.rnc, d.email, d.categoria, d.descripcion].filter(Boolean).join(" ")).includes(buscar));
  const desde = q.get("desde"), hasta = q.get("hasta");
  if (desde) L = L.filter(d => (d.fecha || "") >= desde); if (hasta) L = L.filter(d => (d.fecha || "") <= hasta);
  for (const k of ["clienteId", "proveedorId", "estado", "categoria", "tipo"]) { const v = q.get(k); if (v) L = L.filter(d => String(d[k] ?? "") === v); }
  if (col === "productos" && q.get("activos") !== "todos") L = L.filter(d => d.activo !== false);
  L.sort((a, b) => ["ventas", "compras"].includes(col) ? (b.num || 0) - (a.num || 0) : col === "gastos" ? String(b.fecha).localeCompare(String(a.fecha)) : String(a.nombre || "").localeCompare(String(b.nombre || "")));
  if (col === "ventas") L = L.map(v => ({ ...v, saldo: saldoVenta(v) })); if (col === "compras") L = L.map(c => ({ ...c, saldo: saldoCompra(c) }));
  return { status: 200, body: { ok: true, ...paginar(L, q) } };
}
async function obtener(col: string, ref: string) {
  exigir("leer");
  let d: Doc | null;
  if (col === "ventas" || col === "compras") { d = await docPorRef(col, ref); d = { ...d, saldo: col === "ventas" ? saldoVenta(d) : saldoCompra(d) }; }
  else if (col === "productos") d = await uno(col, ref) || (await porCampo(col, "sku", ref.toUpperCase()))[0] || null;
  else d = await uno(col, ref);
  if (!d) fallo(404, "NO_ENCONTRADO", `No existe el registro ${ref} en ${col}.`);
  return { status: 200, body: { ok: true, data: pub(d!) } };
}
async function info() {
  const ncfs = feat("ncf") ? (await todos("ncf")).filter(s => s.activo !== false && +s.actual <= +s.hasta && (!s.vence || s.vence >= hoyRD())).map(s => ({ tipo: s.tipo, disponibles: +s.hasta - +s.actual + 1, vence: s.vence || null })) : [];
  return { status: 200, body: { ok: true, data: {
    api: "KPL AGRO", version: VERSION_API, empresa: config.empresa || "", token: { nombre: token!.nombre, permisos: token!.permisos },
    configuracion: { monedaBase: "DOP", tasaUSD: +config.tasa || null, itbisPorDefecto: +config.itbis || 0, diasCredito: +config.diasCredito || 30, modoNCF: config.ncfModo === "E" ? "e-CF" : "B" },
    funciones: { ncf: feat("ncf"), lotes: feat("lotes"), listasDePrecios: feat("listas"), bitacora: feat("bitacora") },
    secuenciasNCF: ncfs, metodosDePago: METODOS, fechaServidor: hoyRD(),
  } } };
}

// ---------- enrutador ----------
async function enrutar(req: Request) {
  const url = new URL(req.url);
  const partes = url.pathname.split("/").filter(Boolean);
  const i = partes.indexOf("api"); let ruta = i >= 0 ? partes.slice(i + 1) : partes;
  if (ruta[0] === "v1") ruta = ruta.slice(1);
  const [recurso, ref, sub] = ruta, m = req.method, q = url.searchParams;
  const clave = req.headers.get("idempotency-key")?.trim().slice(0, 100) || null;
  let body: Doc = {};
  if (m === "POST" || m === "PATCH") { try { body = await req.json(); } catch { fallo(400, "JSON_INVALIDO", "El cuerpo debe ser JSON válido."); } if (!body || typeof body !== "object" || Array.isArray(body)) fallo(400, "JSON_INVALIDO", "El cuerpo debe ser un objeto JSON."); }
  if (!recurso && m === "GET") return info();
  const COLS = ["clientes", "proveedores", "productos", "ventas", "compras", "gastos"];
  if (!COLS.includes(recurso)) fallo(404, "RUTA_NO_ENCONTRADA", `Recurso desconocido: /${recurso || ""}. Recursos: ${COLS.join(", ")}.`);
  if (m === "GET" && !ref) return listar(recurso, q);
  if (m === "GET" && ref && !sub) return obtener(recurso, decodeURIComponent(ref));
  if (m === "POST" && !ref) {
    if (["clientes", "proveedores", "productos"].includes(recurso)) return crearCatalogo(recurso, body, clave);
    if (recurso === "ventas") return crearVenta(body, clave);
    if (recurso === "compras") return crearCompra(body, clave);
    if (recurso === "gastos") return crearGasto(body, clave);
  }
  if (m === "PATCH" && ref && ["clientes", "proveedores", "productos"].includes(recurso)) return editarCatalogo(recurso, decodeURIComponent(ref), body);
  if (m === "POST" && recurso === "ventas" && ref && sub === "cobros") return cobrarVenta(decodeURIComponent(ref), body, clave);
  if (m === "POST" && recurso === "compras" && ref && sub === "pagos") return pagarCompra(decodeURIComponent(ref), body, clave);
  return fallo(405, "METODO_NO_PERMITIDO", `${m} /${ruta.join("/")} no está disponible. Consulta la documentación.`);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { status: 200, headers: cors });
  try {
    sb = db(); token = null; config = {};
    await autenticar(req);
    const r = await enrutar(req);
    return responder(r.status, r.body);
  } catch (e) {
    if (e instanceof ApiError) return responder(e.status, { ok: false, error: { codigo: e.codigo, mensaje: e.message, ...(e.detalle ? { detalle: e.detalle } : {}) } });
    console.error(e);
    return responder(500, { ok: false, error: { codigo: "ERROR_INTERNO", mensaje: String((e as Error)?.message || e) } });
  }
});
