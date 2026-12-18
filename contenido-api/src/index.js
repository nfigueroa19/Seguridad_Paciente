/* =====================================================================
   API de contenido — Seguridad del Paciente
   Worker de Cloudflare + D1. Todo el acceso a datos está en este archivo
   (SQL simple) para poder llevarlo a la intranet con SQL Server cambiando
   solo la capa de datos. Marcado con "SQLITE:" lo que habría que adaptar.

   Sin sesión: POST /api/login   /api/logout. Páginas: "/" exige sesión, "/login" no.
   Con secreto compartido (no con sesión): POST /api/interno/video (aviso de GitHub Actions al terminar de convertir).
   Sin sesión: GET /api/certificados/<codigo> (verificar un certificado impreso) y la página /verificar/<codigo>.
   Cualquier usuario con sesión: POST /api/certificados (emitir su certificado); GET /api/yo /api/contenido /api/cursos /api/videos /api/textos,
                                 POST /api/clave (cambio de clave propio)
   Cualquier usuario con sesión: GET /api/anuncios y POST /api/anuncios/cerrar (avisos para todo el personal)
   Editores y admin:  /api/admin/anuncios, /api/admin/indicadores, /cursos, /textos, /tarjetas, /zonas, /videos, /archivos (subida a R2)
   Solo admin:        /api/admin/usuarios (incluye /lote)
   ===================================================================== */

import { CLAVES } from './claves.js';
import { CLAVES_SBAR } from './claves-sbar.js';
import { CABECERAS_SEGURIDAD } from './seguridad.js';

const SESION_HORAS = 8;
const PBKDF2_ITERACIONES = 100000; // máximo que permite Workers
const MAX_FALLOS = 5;              // intentos de login fallidos por usuario cada 15 min
const ROLES = ['admin', 'editor', 'usuario']; // usuario = personal que solo consulta
const RE_USUARIO = /^[a-z0-9_]{3,32}$/;
const MAX_CONSULTAS_IP = 40;       // verificaciones de cédula y registros sin sesión por IP cada 15 min
const CLAVE_MIN_PERSONAL = 10;     // largo mínimo de la clave al registrarse (por confirmar con el usuario)
const MAX_LOTE = 10;              // usuarios por solicitud en la importación

/* ---------- Utilidades ---------- */
function json(datos, estado = 200, cabeceras = {}) {
  return new Response(JSON.stringify(datos), {
    status: estado,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cabeceras },
  });
}
const error = (estado, mensaje) => json({ error: mensaje }, estado);

const aHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const deHex = (hex) => Uint8Array.from(hex.match(/../g) || [], (h) => parseInt(h, 16));

async function sha256Hex(texto) {
  return aHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto)));
}

async function hashClave(clave, salHex) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: deHex(salHex), iterations: PBKDF2_ITERACIONES },
    material,
    256,
  );
  return aHex(bits);
}

function iguales(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function leerCookie(request, nombre) {
  const c = request.headers.get('cookie') || '';
  for (const parte of c.split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nombre) return v.join('=');
  }
  return null;
}

async function leerJson(request) {
  try {
    const d = await request.json();
    return d && typeof d === 'object' ? d : null;
  } catch {
    return null;
  }
}

const cadena = (v, max, min = 0) => typeof v === 'string' && v.trim().length >= min && v.length <= max;
const RUTA_RELATIVA = /^[A-Za-z0-9_\-./%]+$/;
const URL_HTTP = /^https?:\/\/[^\s]+$/;

async function auditar(env, usuarioId, accion, entidad, referencia, detalle) {
  await env.DB.prepare('INSERT INTO auditoria (usuario_id, accion, entidad, referencia, detalle) VALUES (?, ?, ?, ?, ?)')
    .bind(usuarioId, accion, entidad, referencia ?? null, detalle ?? null)
    .run();
}
const stmtAuditoria = (env, usuarioId, accion, entidad, referencia, detalle) =>
  env.DB.prepare('INSERT INTO auditoria (usuario_id, accion, entidad, referencia, detalle) VALUES (?, ?, ?, ?, ?)')
    .bind(usuarioId, accion, entidad, referencia ?? null, detalle ?? null);

/* ---------- Sesión ---------- */
async function usuarioActual(request, env) {
  const token = leerCookie(request, 'sid');
  if (!token || token.length < 32) return null;
  const fila = await env.DB.prepare(
    `SELECT u.id, u.usuario, u.rol, p.nombre
       FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
       LEFT JOIN personas p ON p.cedula = u.usuario
      WHERE s.token_hash = ? AND s.expira > datetime('now') AND u.activo = 1`, // SQLITE: datetime('now')
  ).bind(await sha256Hex(token)).first();
  return fila || null;
}

function origenValido(request) {
  const origen = request.headers.get('origin');
  if (!origen) return false;
  try {
    return new URL(origen).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

async function login(request, env) {
  const d = await leerJson(request);
  if (!d || !cadena(d.usuario, 64, 1) || !cadena(d.clave, 200, 1)) return error(400, 'Faltan usuario o clave.');
  const usuario = d.usuario.trim().toLowerCase();

  const fallos = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM auditoria
      WHERE accion = 'login_fallido' AND referencia = ? AND fecha > datetime('now', '-15 minutes')`, // SQLITE: datetime
  ).bind(usuario).first();
  if (fallos.n >= MAX_FALLOS) return error(429, 'Demasiados intentos. Espera unos minutos.');

  const fila = await env.DB.prepare('SELECT id, clave_hash, clave_sal, activo FROM usuarios WHERE usuario = ?').bind(usuario).first();
  // Si el usuario no existe se hace igual el cálculo, para no delatar por tiempo qué usuarios existen.
  const sal = fila ? fila.clave_sal : '00'.repeat(16);
  const calculado = await hashClave(d.clave, sal);
  const ok = fila && fila.activo === 1 && iguales(calculado, fila.clave_hash);

  if (!ok) {
    await auditar(env, fila ? fila.id : null, 'login_fallido', 'sesion', usuario, null);
    return error(401, 'Usuario o clave incorrectos.');
  }

  return await abrirSesion(env, fila.id, usuario, 'ingreso');
}

async function abrirSesion(env, usuarioId, referencia, accion) {
  const token = aHex(crypto.getRandomValues(new Uint8Array(32)));
  // La purga recorre toda la tabla `sesiones` (no tiene índice por expira): se hace solo en 1 de cada 20 aperturas.
  // Las vencidas no molestan mientras tanto: usuarioActual ya exige expira > ahora.
  await env.DB.batch([
    ...(Math.random() < 0.05 ? [env.DB.prepare(`DELETE FROM sesiones WHERE expira <= datetime('now')`)] : []), // SQLITE: datetime
    env.DB.prepare(`INSERT INTO sesiones (token_hash, usuario_id, expira) VALUES (?, ?, datetime('now', '+${SESION_HORAS} hours'))`)
      .bind(await sha256Hex(token), usuarioId),
    stmtAuditoria(env, usuarioId, accion, 'sesion', referencia, null),
  ]);
  const cookie = `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESION_HORAS * 3600}`;
  return json({ ok: true }, 200, { 'set-cookie': cookie });
}

/* ---------- Registro por cédula (sin sesión) ---------- */
// Una cédula escrita con puntos o espacios se normaliza a solo dígitos; cualquier otro usuario (admin, editor) pasa tal cual.
const normalizarUsuario = (t) => {
  const u = t.trim().toLowerCase();
  return /^[\d.\s]+$/.test(u) ? u.replace(/\D/g, '') : u;
};

// Limita las consultas sin sesión por dirección IP (cada una deja una fila en auditoria).
async function demasiadasConsultas(request, env, accion) {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM auditoria WHERE accion = ? AND referencia = ? AND fecha > datetime('now', '-15 minutes')`, // SQLITE: datetime
  ).bind(accion, ip).first();
  if (r.n >= MAX_CONSULTAS_IP) return true;
  await auditar(env, null, accion, 'sesion', ip, null);
  return false;
}

// Paso 1 del ingreso: ¿la cédula/usuario tiene cuenta (pedir clave) o está en la lista del personal sin cuenta (pedir grupo y crear clave)?
async function verificarAcceso(request, env) {
  const d = await leerJson(request);
  if (!d || !cadena(d.usuario, 64, 1)) return error(400, 'Escribe tu cédula o usuario.');
  if (await demasiadasConsultas(request, env, 'verificacion')) return error(429, 'Demasiados intentos. Espera unos minutos.');
  const usuario = normalizarUsuario(d.usuario);

  const [cuenta, persona] = await env.DB.batch([
    env.DB.prepare('SELECT id FROM usuarios WHERE usuario = ?').bind(usuario),
    env.DB.prepare('SELECT nombre, proceso FROM personas WHERE cedula = ?').bind(usuario),
  ]);
  const p = persona.results[0] || null;
  const datos = p ? { nombre: p.nombre, proceso: p.proceso } : {};
  if (cuenta.results[0]) return json({ estado: 'registrado', ...datos });
  if (!p) {
    return error(404, /^\d+$/.test(usuario)
      ? 'Tu cédula no está en la lista del personal. Comunícate con Seguridad del Paciente.'
      : 'No encontramos ese usuario. Revísalo o comunícate con Seguridad del Paciente.');
  }
  const { results: grupos } = await env.DB.prepare('SELECT id, nombre FROM grupos ORDER BY orden, id').all();
  return json({ estado: 'nuevo', ...datos, grupos, clave_min: CLAVE_MIN_PERSONAL });
}

async function registrar(request, env) {
  const d = await leerJson(request);
  if (!d || !cadena(d.cedula, 64, 1) || !cadena(d.clave, 200, 1)) return error(400, 'Faltan datos para el registro.');
  if (await demasiadasConsultas(request, env, 'registro_intento')) return error(429, 'Demasiados intentos. Espera unos minutos.');
  const cedula = normalizarUsuario(d.cedula);
  if (d.clave.length < CLAVE_MIN_PERSONAL) return error(400, `La clave debe tener al menos ${CLAVE_MIN_PERSONAL} caracteres.`);

  const grupoId = Number(d.grupo_id);
  const [persona, cuenta, grupo] = await env.DB.batch([
    env.DB.prepare('SELECT cedula, rol_inicial FROM personas WHERE cedula = ?').bind(cedula),
    env.DB.prepare('SELECT id FROM usuarios WHERE usuario = ?').bind(cedula),
    env.DB.prepare('SELECT id FROM grupos WHERE id = ?').bind(Number.isInteger(grupoId) ? grupoId : -1),
  ]);
  if (!persona.results[0]) return error(404, 'Tu cédula no está en la lista del personal. Comunícate con Seguridad del Paciente.');
  if (cuenta.results[0]) return error(409, 'Esa cédula ya tiene cuenta. Ingresa con tu clave.');
  if (!grupo.results[0]) return error(400, 'Elige tu perfil.');

  const rol = ROLES.includes(persona.results[0].rol_inicial) ? persona.results[0].rol_inicial : 'usuario';
  const { sal, hash } = await nuevaClave(d.clave);
  // El id de la cuenta nueva se resuelve dentro de la misma transacción.
  const token = aHex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO usuarios (usuario, clave_hash, clave_sal, rol, grupo_id) VALUES (?, ?, ?, ?, ?)`).bind(cedula, hash, sal, rol, grupoId),
    env.DB.prepare(`DELETE FROM sesiones WHERE expira <= datetime('now')`), // SQLITE: datetime
    env.DB.prepare(`INSERT INTO sesiones (token_hash, usuario_id, expira) SELECT ?, id, datetime('now', '+${SESION_HORAS} hours') FROM usuarios WHERE usuario = ?`)
      .bind(await sha256Hex(token), cedula),
    env.DB.prepare(`INSERT INTO auditoria (usuario_id, accion, entidad, referencia, detalle) SELECT id, 'registro', 'usuario', ?, NULL FROM usuarios WHERE usuario = ?`).bind(cedula, cedula),
  ]);
  const cookie = `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESION_HORAS * 3600}`;
  return json({ ok: true }, 201, { 'set-cookie': cookie });
}

// «Olvidé mi contraseña» (sin sesión): solo cuentas de rol `usuario`; admin y editor piden ayuda al equipo.
// Cierra todas las sesiones abiertas de la cuenta y abre una nueva con la clave nueva.
async function restablecerClave(request, env) {
  const d = await leerJson(request);
  if (!d || !cadena(d.usuario, 64, 1) || !cadena(d.nueva, 200, 1)) return error(400, 'Faltan datos.');
  if (await demasiadasConsultas(request, env, 'restablecer_intento')) return error(429, 'Demasiados intentos. Espera unos minutos.');
  if (d.nueva.length < CLAVE_MIN_PERSONAL) return error(400, `La clave debe tener al menos ${CLAVE_MIN_PERSONAL} caracteres.`);
  const usuario = normalizarUsuario(d.usuario);

  const fila = await env.DB.prepare('SELECT id, rol, activo FROM usuarios WHERE usuario = ?').bind(usuario).first();
  if (!fila || fila.activo !== 1) return error(404, 'No encontramos esa cuenta.');
  if (fila.rol !== 'usuario') return error(403, 'Esta cuenta no se puede restablecer aquí. Escribe al equipo de Seguridad del Paciente.');

  const { sal, hash } = await nuevaClave(d.nueva);
  await env.DB.batch([
    env.DB.prepare('UPDATE usuarios SET clave_hash = ?, clave_sal = ? WHERE id = ?').bind(hash, sal, fila.id),
    env.DB.prepare('DELETE FROM sesiones WHERE usuario_id = ?').bind(fila.id),
    stmtAuditoria(env, fila.id, 'restablecer_clave', 'usuario', usuario, null),
  ]);
  return await abrirSesion(env, fila.id, usuario, 'ingreso');
}

async function logout(request, env) {
  const token = leerCookie(request, 'sid');
  if (token) await env.DB.prepare('DELETE FROM sesiones WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': 'sid=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0' });
}

/* ---------- Lectura pública ---------- */
// usuarioId: si se indica (rol `usuario`), solo los cursos obligatorios y los que le asignaron; null = todos (editor y admin).
async function listarCursos(env, soloPublicados, usuarioId = null) {
  const donde = [];
  const args = [];
  if (soloPublicados) donde.push('publicado = 1');
  if (usuarioId != null) {
    donde.push(`(obligatorio = 1 OR id IN (SELECT curso_id FROM curso_asignaciones WHERE usuario_id = ?)
                 OR id IN (SELECT cg.curso_id FROM curso_grupos cg JOIN usuarios u ON u.grupo_id = cg.grupo_id WHERE u.id = ?))`);
    args.push(usuarioId, usuarioId);
  }
  const [cursos, docs, vids] = await env.DB.batch([
    env.DB.prepare(`SELECT id, titulo, resumen, orden, publicado, obligatorio, video_id FROM cursos ${donde.length ? 'WHERE ' + donde.join(' AND ') : ''} ORDER BY orden, id`).bind(...args),
    env.DB.prepare('SELECT curso_id, titulo, url FROM curso_documentos ORDER BY curso_id, orden, id'),
    env.DB.prepare('SELECT curso_id, video_id, titulo, descripcion, documentos FROM curso_videos ORDER BY curso_id, orden, id'),
  ]);
  return cursos.results.map((c) => ({
    id: c.id,
    titulo: c.titulo,
    resumen: c.resumen,
    orden: c.orden,
    publicado: c.publicado === 1,
    obligatorio: c.obligatorio === 1,
    video: c.video_id,
    documentos: docs.results.filter((x) => x.curso_id === c.id).map((x) => ({ titulo: x.titulo, archivo: x.url })),
    videos: vids.results.filter((x) => x.curso_id === c.id).map((x) => ({
      video: x.video_id, titulo: x.titulo, descripcion: x.descripcion, documentos: documentosDeVideo(x.documentos),
    })),
  }));
}

function documentosDeVideo(texto) {
  try { const a = JSON.parse(texto); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

// Los videos convertidos en la nube (en_nube = 1) viven en un bucket público de R2 con dominio propio (VIDEOS_URL):
// reproducirlos no gasta peticiones del Worker. Los demás son archivos estáticos de la aplicación.
const formaVideo = (v, env) => {
  const base = v.en_nube && env.VIDEOS_URL ? `${env.VIDEOS_URL.replace(/\/$/, '')}/${v.id}` : `media/videos/${v.id}`;
  return { id: v.id, titulo: v.titulo, estado: v.estado, master: `${base}/master.m3u8`, poster: `${base}/poster.webp` };
};

async function listarVideos(env) {
  const { results } = await env.DB.prepare(`SELECT id, titulo, estado, en_nube FROM videos ORDER BY creado, id`).all();
  return results.map((v) => formaVideo(v, env));
}

// Un video con la misma huella (mismo contenido) ya subido y sin error: se reutiliza, no se convierte otra vez.
async function videoPorHuella(env, huella) {
  const v = await env.DB.prepare(`SELECT id, titulo, estado, en_nube FROM videos WHERE huella = ? AND estado != 'error' ORDER BY creado LIMIT 1`).bind(huella).first();
  return v ? formaVideo(v, env) : null;
}

async function listarTextos(env) {
  const { results } = await env.DB.prepare('SELECT clave, valor, descripcion FROM textos_sitio ORDER BY clave').all();
  return results;
}

/* ---------- Texto con formato: limpieza del HTML ---------- */
// Los textos editables se guardan como HTML mínimo. Aquí se filtran con una lista de permitidos (HTMLRewriter,
// un analizador HTML real). La MISMA lista vive en el navegador (app-plataforma/rico.js, limpiar): si se cambia una, se cambia la otra.
// El navegador vuelve a limpiar antes de pintar, así que esto es una segunda barrera, no la única.
const HTML_PERMITIDAS = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span', 'ul', 'ol', 'li', 'a']);
const HTML_ELIMINAR = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math', 'textarea', 'title', 'head', 'select', 'button', 'form', 'input', 'audio', 'video', 'canvas']);
const CSS_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/i;
const CSS_TAMANO = /^(\d{1,3}(\.\d{1,2})?)(px|pt|em|rem)$/i;
const CSS_ALINEACION = /^(left|right|center|justify)$/i;
const ENLACE_PERMITIDO = /^(https?:\/\/[^\s"'<>]+|mailto:[^\s"'<>]+|tel:[+0-9 ()-]+|#[a-z0-9-]{1,40}|media\/documentos\/[A-Za-z0-9_\-./%]+)$/i;

function tamanoCssValido(v) {
  const m = CSS_TAMANO.exec(v);
  if (!m) return false;
  const n = parseFloat(m[1]);
  const u = m[3].toLowerCase();
  const px = u === 'px' ? n : u === 'pt' ? (n * 4) / 3 : n * 16;
  return px >= 6 && px <= 200;
}

// Tipos de letra permitidos en los anuncios (nombre → familia completa). El cliente (rico.js) usa la MISMA lista.
const FUENTES_ANUNCIO = {
  'arial': "Arial,Helvetica,sans-serif",
  'georgia': "Georgia,'Times New Roman',serif",
  'times new roman': "'Times New Roman',Times,serif",
  'verdana': "Verdana,Geneva,sans-serif",
  'trebuchet ms': "'Trebuchet MS',Helvetica,sans-serif",
  'courier new': "'Courier New',Courier,monospace",
  'poppins': "Poppins,Inter,system-ui,sans-serif",
  'inter': "Inter,system-ui,sans-serif",
};
const ANCHO_IMG = /^(\d{1,3}%|\d{2,4}px)$/;
function anchoImgValido(v) {
  if (!ANCHO_IMG.test(v)) return false;
  const n = parseInt(v, 10);
  return v.endsWith('%') ? n >= 5 && n <= 100 : n >= 20 && n <= 1600;
}

// extras (solo anuncios): { fuente: true, ancho: true } habilita font-family y width (este último solo en imágenes).
function estiloSeguro(texto, extras = null) {
  const salida = [];
  for (const decl of String(texto || '').split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (prop === 'color' && CSS_COLOR.test(val)) salida.push(`color:${val}`);
    else if (prop === 'background-color' && (CSS_COLOR.test(val) || /^transparent$/i.test(val))) salida.push(`background-color:${val}`);
    else if (prop === 'font-size' && tamanoCssValido(val)) salida.push(`font-size:${val}`);
    else if (prop === 'text-align' && CSS_ALINEACION.test(val)) salida.push(`text-align:${val.toLowerCase()}`);
    else if (extras?.fuente && prop === 'font-family') {
      const primera = val.split(',')[0].trim().replace(/^["']|["']$/g, '').toLowerCase();
      if (FUENTES_ANUNCIO[primera]) salida.push(`font-family:${FUENTES_ANUNCIO[primera]}`);
    } else if (extras?.ancho && prop === 'width' && anchoImgValido(val)) salida.push(`width:${val}`);
  }
  return salida.join(';');
}

const HTML_PERMITIDAS_ANUNCIO = new Set([...HTML_PERMITIDAS, 'img', 'h2', 'h3', 'blockquote', 'hr']);
const SRC_IMG_ANUNCIO = /^media\/documentos\/[A-Za-z0-9_\-./%]+\.(png|jpe?g)$/i;

// anuncio = true: además de lo de siempre admite imágenes subidas por el equipo, títulos pequeños, cita, línea y tipos de letra.
async function limpiarHtml(texto, anuncio = false) {
  if (typeof texto !== 'string' || !texto.includes('<')) return texto; // sin etiquetas: nada que limpiar
  const lluvia = new HTMLRewriter()
    .on('*', {
      element(el) {
        const tag = el.tagName.toLowerCase();
        if (HTML_ELIMINAR.has(tag)) return el.remove();
        if (!(anuncio ? HTML_PERMITIDAS_ANUNCIO : HTML_PERMITIDAS).has(tag)) return el.removeAndKeepContent(); // se quita la etiqueta, se conserva el texto
        if (tag === 'img') {
          const src = (el.getAttribute('src') || '').trim();
          if (!SRC_IMG_ANUNCIO.test(src) || src.includes('..')) return el.remove();
        }
        for (const [nombre, valor] of [...el.attributes]) {
          if (nombre === 'style') {
            const estilo = estiloSeguro(valor, anuncio ? { fuente: true, ancho: tag === 'img' } : null);
            if (estilo) el.setAttribute('style', estilo); else el.removeAttribute('style');
          } else if (tag === 'a' && nombre === 'href') {
            // se valida más abajo
          } else if (tag === 'img' && (nombre === 'src' || nombre === 'alt')) {
            if (nombre === 'alt') el.setAttribute('alt', valor.slice(0, 200));
          } else {
            el.removeAttribute(nombre);
          }
        }
        if (tag === 'a') {
          const href = (el.getAttribute('href') || '').trim();
          if (!ENLACE_PERMITIDO.test(href)) return el.removeAndKeepContent();
          el.setAttribute('href', href);
          if (/^https?:/i.test(href)) { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
        }
      },
      comments(c) { c.remove(); },
    })
    .onDocument({ comments(c) { c.remove(); } });
  return (await lluvia.transform(new Response(texto, { headers: { 'content-type': 'text/html; charset=utf-8' } })).text()).trim();
}

// Limpia los campos con formato de un curso (párrafos y descripciones de video) antes de validarlo.
async function limpiarCamposCurso(d) {
  if (!d || typeof d !== 'object') return d;
  if (Array.isArray(d.videos)) {
    for (const v of d.videos) if (v && typeof v.descripcion === 'string') v.descripcion = await limpiarHtml(v.descripcion);
  }
  return d;
}

/* ---------- Cursos (editores) ---------- */
function validarCurso(d) {
  if (!d) return 'Cuerpo inválido.';
  if (!cadena(d.titulo, 200, 1)) return 'El título es obligatorio (máx. 200).';
  if (!cadena(d.resumen ?? '', 500)) return 'Resumen demasiado largo (máx. 500).';
  if (!Number.isInteger(d.orden ?? 0)) return 'El orden debe ser un número entero.';
  if (d.video != null && !cadena(d.video, 200, 1)) return 'Video inválido.';
  const docs = d.documentos ?? [];
  if (!Array.isArray(docs) || docs.length > 50) return 'Documentos inválidos.';
  for (const x of docs) {
    if (!x || !cadena(x.titulo, 200, 1) || !cadena(x.archivo, 500, 1)) return 'Cada documento necesita título y archivo.';
    if (!URL_HTTP.test(x.archivo) && !RUTA_RELATIVA.test(x.archivo)) return 'Ruta de documento inválida.';
  }
  if (d.videos !== undefined) {
    if (!Array.isArray(d.videos) || d.videos.length > 20) return 'Videos inválidos (máx. 20).';
    for (const v of d.videos) {
      if (!v || !cadena(v.video, 200, 1)) return 'Cada video necesita su identificador.';
      if (!cadena(v.titulo ?? '', 200)) return 'El título del video es demasiado largo (máx. 200).';
      if (!cadena(v.descripcion ?? '', 10000)) return 'La descripción del video es demasiado larga.';
      const dv = v.documentos ?? [];
      if (!Array.isArray(dv) || dv.length > 20) return 'Documentos de video inválidos.';
      for (const x of dv) {
        if (!x || !cadena(x.titulo, 200, 1) || !cadena(x.archivo, 500, 1)) return 'Cada documento de video necesita título y archivo.';
        if (!URL_HTTP.test(x.archivo) && !RUTA_RELATIVA.test(x.archivo)) return 'Ruta de documento de video inválida.';
      }
    }
  }
  return null;
}

function slug(texto) {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'curso';
}

async function guardarCurso(env, usuario, id, d, nuevo) {
  d = await limpiarCamposCurso(d);
  const error_ = validarCurso(d);
  if (error_) return error(400, error_);
  const existe = await env.DB.prepare('SELECT id, obligatorio FROM cursos WHERE id = ?').bind(id).first();
  if (nuevo && existe) return error(409, 'Ya existe un curso con ese identificador.');
  if (!nuevo && !existe) return error(404, 'Curso no encontrado.');

  // Videos del curso. Con `videos` se reemplaza la lista completa; con el campo antiguo `video` (formularios en ventana)
  // la lista no se toca si ese video ya era del curso.
  let lista = null;
  if (d.videos !== undefined) {
    const visto = new Set();
    lista = d.videos.filter((v) => !visto.has(v.video) && visto.add(v.video));
  } else if (d.video) {
    const previos = nuevo ? [] : (await env.DB.prepare('SELECT video_id FROM curso_videos WHERE curso_id = ?').bind(id).all()).results.map((x) => x.video_id);
    if (!previos.includes(d.video)) lista = [{ video: d.video }];
  } else {
    lista = [];
  }
  const ids = lista ? lista.map((v) => v.video) : (d.video ? [d.video] : []);
  const aProcesar = [];
  const enNube = [];
  for (const vid of ids) {
    const v = await env.DB.prepare('SELECT id, estado, en_nube FROM videos WHERE id = ?').bind(vid).first();
    if (!v) return error(400, 'Uno de los videos indicados no existe.');
    if (v.estado === 'subido' || v.estado === 'error') {
      aProcesar.push(vid);
      if (v.en_nube) enNube.push(vid);
    }
  }
  const principal = lista ? (lista[0]?.video ?? null) : (d.video ?? null);
  // Si el formulario no envía `obligatorio` (editores antiguos), se conserva el valor actual.
  const obligatorio = d.obligatorio === undefined ? (existe?.obligatorio ?? 0) : (d.obligatorio === true ? 1 : 0);

  const sentencias = [
    nuevo
      ? env.DB.prepare('INSERT INTO cursos (id, titulo, resumen, orden, publicado, obligatorio, video_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(id, d.titulo.trim(), d.resumen ?? '', d.orden ?? 0, d.publicado === false ? 0 : 1, obligatorio, principal)
      : env.DB.prepare(`UPDATE cursos SET titulo = ?, resumen = ?, orden = ?, publicado = ?, obligatorio = ?, video_id = ?, actualizado = datetime('now') WHERE id = ?`) // SQLITE: datetime
          .bind(d.titulo.trim(), d.resumen ?? '', d.orden ?? 0, d.publicado === false ? 0 : 1, obligatorio, principal, id),
    env.DB.prepare('DELETE FROM curso_documentos WHERE curso_id = ?').bind(id),
  ];
  (d.documentos ?? []).forEach((x, i) => sentencias.push(
    env.DB.prepare('INSERT INTO curso_documentos (curso_id, orden, titulo, url) VALUES (?, ?, ?, ?)').bind(id, i + 1, x.titulo.trim(), x.archivo)));
  if (lista) {
    sentencias.push(env.DB.prepare('DELETE FROM curso_videos WHERE curso_id = ?').bind(id));
    lista.forEach((v, i) => sentencias.push(
      env.DB.prepare('INSERT INTO curso_videos (curso_id, video_id, orden, titulo, descripcion, documentos) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, v.video, i + 1, (v.titulo ?? '').trim(), (v.descripcion ?? '').trim(),
          JSON.stringify((v.documentos ?? []).map((x) => ({ titulo: x.titulo.trim(), archivo: x.archivo }))))));
  }
  // La conversión empieza al guardar (no al subir), por si se sube un video equivocado.
  aProcesar.forEach((vid) => sentencias.push(env.DB.prepare(`UPDATE videos SET estado = 'procesando' WHERE id = ?`).bind(vid)));
  sentencias.push(stmtAuditoria(env, usuario.id, nuevo ? 'crear' : 'editar', 'curso', id, d.titulo.trim()));

  await env.DB.batch(sentencias);

  // Producción: la conversión la hace GitHub Actions. En local la hace convertidor-local.mjs (en_nube = 0).
  const sinIniciar = [];
  for (const vid of enNube) if (!(await dispararConversion(env, vid))) sinIniciar.push(vid);
  if (sinIniciar.length) {
    await env.DB.batch(sinIniciar.map((vid) => env.DB.prepare(`UPDATE videos SET estado = 'error' WHERE id = ?`).bind(vid)));
    return json({ ok: true, id, aviso: 'El curso se guardó, pero no se pudo iniciar la conversión de un video. Guarda de nuevo para reintentar.' }, nuevo ? 201 : 200);
  }
  return json({ ok: true, id }, nuevo ? 201 : 200);
}

// Pide a GitHub Actions que ejecute un flujo (workflow_dispatch). Devuelve false si no pudo.
async function dispararFlujo(env, flujo, inputs) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return false;
  try {
    const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${flujo}/dispatches`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'segpaciente-worker',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main', inputs }),
    });
    if (r.status !== 204) console.error('GitHub respondió', r.status, 'al iniciar', flujo);
    return r.status === 204;
  } catch (e) {
    console.error(e);
    return false;
  }
}
// Convierte el video (HLS).
const dispararConversion = (env, id) => dispararFlujo(env, 'convertir-video.yml', { video_id: id });

// Aviso de GitHub Actions al terminar. No usa sesión: exige el secreto compartido VIDEO_CALLBACK_SECRET.
async function avisoConversion(request, env) {
  const esperado = env.VIDEO_CALLBACK_SECRET;
  const recibido = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!esperado || !recibido || !iguales(await sha256Hex(recibido), await sha256Hex(esperado))) return error(401, 'No autorizado.');
  const d = await leerJson(request);
  if (!d || typeof d.id !== 'string' || !/^[a-z0-9-]{1,120}$/.test(d.id) || !['listo', 'error'].includes(d.estado)) return error(400, 'Datos inválidos.');
  const v = await env.DB.prepare('SELECT id, estado, en_nube FROM videos WHERE id = ?').bind(d.id).first();
  if (!v || !v.en_nube) return error(404, 'Video no encontrado.');
  if (v.estado !== 'procesando') return json({ ok: true, ignorado: true });
  await env.DB.prepare('UPDATE videos SET estado = ? WHERE id = ?').bind(d.estado, d.id).run();
  if (d.estado === 'listo') await env.MEDIA.delete(`entrada/${d.id}.mp4`); // el original ya no hace falta: libera cupo
  return json({ ok: true });
}

async function rutasCursos(request, env, usuario, partes) {
  const metodo = request.method;
  if (partes.length === 0) {
    if (metodo === 'GET') return json(await listarCursos(env, false));
    if (metodo === 'POST') {
      const d = await leerJson(request);
      if (!d || !cadena(d.titulo, 200, 1)) return error(400, 'El título es obligatorio.');
      let base = slug(d.titulo), id = base, n = 2;
      while (await env.DB.prepare('SELECT id FROM cursos WHERE id = ?').bind(id).first()) id = `${base}-${n++}`;
      return guardarCurso(env, usuario, id, d, true);
    }
  } else if (partes.length === 2 && partes[1] === 'grupos') {
    // Grupos a los que se asigna el curso: PUT con la lista completa de ids de grupo.
    const id = decodeURIComponent(partes[0]);
    const curso = await env.DB.prepare('SELECT id, obligatorio FROM cursos WHERE id = ?').bind(id).first();
    if (!curso) return error(404, 'Curso no encontrado.');
    if (metodo === 'GET') {
      const [gr, asig] = await env.DB.batch([
        env.DB.prepare('SELECT id, nombre FROM grupos ORDER BY orden, id'),
        env.DB.prepare('SELECT grupo_id FROM curso_grupos WHERE curso_id = ?').bind(id),
      ]);
      const marcados = new Set(asig.results.map((r) => r.grupo_id));
      return json({ obligatorio: curso.obligatorio === 1, grupos: gr.results.map((g) => ({ id: g.id, nombre: g.nombre, asignado: marcados.has(g.id) })) });
    }
    if (metodo === 'PUT') {
      const d = await leerJson(request);
      if (!d || !Array.isArray(d.grupos) || d.grupos.length > 100 || d.grupos.some((x) => !Number.isInteger(x))) return error(400, 'Lista de grupos inválida.');
      const validos = new Set((await env.DB.prepare('SELECT id FROM grupos').all()).results.map((g) => g.id));
      const ids = [...new Set(d.grupos)];
      if (ids.some((g) => !validos.has(g))) return error(400, 'Uno de los grupos no existe.');
      // `obligatorio` (opcional): «obligatorio para todos» se guarda junto con los grupos.
      const oblig = d.obligatorio === undefined ? curso.obligatorio : (d.obligatorio === true ? 1 : 0);
      await env.DB.batch([
        env.DB.prepare(`UPDATE cursos SET obligatorio = ?, actualizado = datetime('now') WHERE id = ?`).bind(oblig, id), // SQLITE: datetime
        env.DB.prepare('DELETE FROM curso_grupos WHERE curso_id = ?').bind(id),
        ...ids.map((g) => env.DB.prepare('INSERT INTO curso_grupos (curso_id, grupo_id) VALUES (?, ?)').bind(id, g)),
        stmtAuditoria(env, usuario.id, 'editar', 'curso-grupos', id, `${ids.length} grupos`),
      ]);
      return json({ ok: true, grupos: ids.length, obligatorio: oblig === 1 });
    }
  } else if (partes.length === 1) {
    const id = decodeURIComponent(partes[0]);
    if (metodo === 'PUT') return guardarCurso(env, usuario, id, await leerJson(request), false);
    if (metodo === 'DELETE') {
      const r = await env.DB.batch([
        // Antes de borrar: queda en el historial de cada persona que el curso se le quitó.
        env.DB.prepare(`INSERT INTO curso_asignaciones_historial (usuario_id, curso_id, curso_titulo, accion, por)
                        SELECT a.usuario_id, c.id, c.titulo, 'quitar', ? FROM curso_asignaciones a JOIN cursos c ON c.id = a.curso_id WHERE c.id = ?`).bind(usuario.id, id),
        env.DB.prepare('DELETE FROM cursos WHERE id = ?').bind(id), // parrafos y documentos caen por ON DELETE CASCADE
        stmtAuditoria(env, usuario.id, 'borrar', 'curso', id, null),
      ]);
      return r[1].meta.changes ? json({ ok: true }) : error(404, 'Curso no encontrado.');
    }
  }
  return error(405, 'Método no permitido.');
}

/* ---------- Tarjetas por zona ---------- */
// Cada zona corresponde a un contenedor data-zona="…" de app-plataforma/index.html.
const ZONAS = {
  'inicio-modulos': 'Inicio · Explora la plataforma',
  conoce: 'Página Conoce',
  detecta: 'Página Detecta',
  aprende: 'Página Aprende',
  perfil: 'Página Perfil',
  'panel-admin': 'Página Panel Admin',
};

async function listarTarjetas(env, soloPublicadas) {
  const { results } = await env.DB.prepare(
    `SELECT id, zona, orden, icono, titulo, texto, boton, enlace, publicado FROM tarjetas
      ${soloPublicadas ? 'WHERE publicado = 1' : ''} ORDER BY zona, orden, id`,
  ).all();
  return results.map((t) => ({ ...t, publicado: t.publicado === 1 }));
}

async function limpiarTarjeta(d) {
  if (d && typeof d === 'object') {
    if (typeof d.titulo === 'string') d.titulo = await limpiarHtml(d.titulo);
    if (typeof d.texto === 'string') d.texto = await limpiarHtml(d.texto);
  }
  return d;
}

function validarTarjeta(d) {
  if (!d) return 'Cuerpo inválido.';
  if (!Object.hasOwn(ZONAS, d.zona)) return 'Zona inválida.';
  if (!cadena(d.titulo, 1000, 1)) return 'El título es obligatorio (muy largo).';
  if (!cadena(d.texto ?? '', 20000)) return 'Texto demasiado largo.';
  if (!cadena(d.icono ?? '', 16)) return 'Icono demasiado largo (máx. 16 caracteres).';
  if (!cadena(d.boton ?? '', 60)) return 'Texto del botón demasiado largo (máx. 60).';
  if (!Number.isInteger(d.orden ?? 0)) return 'El orden debe ser un número entero.';
  const enlace = d.enlace ?? '';
  if (!cadena(enlace, 500)) return 'Enlace demasiado largo.';
  if (enlace && !/^#[a-z0-9-]{1,40}$/.test(enlace) && !URL_HTTP.test(enlace) && !RUTA_RELATIVA.test(enlace)) {
    return 'Enlace inválido: usa #seccion, una dirección https://… o una ruta de archivo.';
  }
  if ((d.boton ?? '') && !enlace) return 'Si la tarjeta tiene botón, indica a dónde lleva (enlace).';
  return null;
}

async function rutasTarjetas(request, env, usuario, partes) {
  const metodo = request.method;
  if (partes.length === 0 && metodo === 'GET') return json(await listarTarjetas(env, false));
  if (partes.length === 0 && metodo === 'POST') {
    const d = await limpiarTarjeta(await leerJson(request));
    const e = validarTarjeta(d);
    if (e) return error(400, e);
    const r = await env.DB.prepare('INSERT INTO tarjetas (zona, orden, icono, titulo, texto, boton, enlace, publicado) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(d.zona, d.orden ?? 0, d.icono ?? '', d.titulo.trim(), d.texto ?? '', d.boton ?? '', d.enlace ?? '', d.publicado === false ? 0 : 1).run();
    await auditar(env, usuario.id, 'crear', 'tarjeta', String(r.meta.last_row_id), d.titulo.trim());
    return json({ ok: true, id: r.meta.last_row_id }, 201);
  }
  const id = Number(partes[0]);
  if (partes.length === 1 && Number.isInteger(id)) {
    if (metodo === 'PUT') {
      const d = await limpiarTarjeta(await leerJson(request));
      const e = validarTarjeta(d);
      if (e) return error(400, e);
      const r = await env.DB.prepare(`UPDATE tarjetas SET zona = ?, orden = ?, icono = ?, titulo = ?, texto = ?, boton = ?, enlace = ?, publicado = ?, actualizado = datetime('now') WHERE id = ?`) // SQLITE: datetime
        .bind(d.zona, d.orden ?? 0, d.icono ?? '', d.titulo.trim(), d.texto ?? '', d.boton ?? '', d.enlace ?? '', d.publicado === false ? 0 : 1, id).run();
      if (!r.meta.changes) return error(404, 'Tarjeta no encontrada.');
      await auditar(env, usuario.id, 'editar', 'tarjeta', String(id), d.titulo.trim());
      return json({ ok: true });
    }
    if (metodo === 'DELETE') {
      const r = await env.DB.prepare('DELETE FROM tarjetas WHERE id = ?').bind(id).run();
      if (!r.meta.changes) return error(404, 'Tarjeta no encontrada.');
      await auditar(env, usuario.id, 'borrar', 'tarjeta', String(id), null);
      return json({ ok: true });
    }
  }
  return error(405, 'Método no permitido.');
}

/** Todo lo que necesita el sitio para pintarse en una sola petición. */
async function contenidoPublico(env) {
  const [textos, tarjetas] = await Promise.all([listarTextos(env), listarTarjetas(env, true)]);
  const porZona = Object.fromEntries(Object.keys(ZONAS).map((z) => [z, []]));
  for (const t of tarjetas) if (porZona[t.zona]) porZona[t.zona].push({ id: t.id, icono: t.icono, titulo: t.titulo, texto: t.texto, boton: t.boton, enlace: t.enlace });
  return { textos: Object.fromEntries(textos.map((t) => [t.clave, t.valor])), tarjetas: porZona };
}

/* ---------- Caché en memoria (por instancia del Worker) ---------- */
// Contenido, tarjetas y lista de videos son iguales para todo el personal y casi nunca cambian: se leen de D1 una vez
// cada CACHE_MS y se reparten desde la memoria. Editor y admin saltan la caché (ven siempre lo último). Una escritura
// de edición vacía la caché de esa instancia; las demás se ponen al día solas en CACHE_MS como máximo.
const CACHE_MS = 30000;
const cache = { contenido: null, videos: null };
const invalidarCaches = () => { cache.contenido = null; cache.videos = null; };
async function conCache(clave, usuario, leer) {
  if (usuario.rol !== 'usuario') return await leer();
  const c = cache[clave];
  if (c && Date.now() - c.t < CACHE_MS) return c.v;
  const v = await leer();
  cache[clave] = { t: Date.now(), v };
  return v;
}
const contenidoPara = (env, usuario) => conCache('contenido', usuario, () => contenidoPublico(env));
const videosListosPara = (env, usuario) => conCache('videos', usuario, async () => (await listarVideos(env)).filter((v) => v.estado === 'listo'));

// Arranque de la aplicación en una sola llamada: quién es, contenido y avance (antes eran tres peticiones).
async function datosDeInicio(env, usuario) {
  const [contenido, progreso, anuncios] = await Promise.all([
    contenidoPara(env, usuario), progresoDe(env, usuario),
    anunciosVigentes(env, usuario).catch(() => []), // si falla, la aplicación abre igual, sin anuncios
  ]);
  return { yo: usuario, contenido, progreso, anuncios };
}

// Vista Curso en una sola llamada: sus cursos y SOLO los videos que esos cursos usan (editor y admin reciben todos).
async function cursosYVideos(env, usuario) {
  const [cursos, videos] = await Promise.all([
    listarCursos(env, true, usuario.rol === 'usuario' ? usuario.id : null),
    videosListosPara(env, usuario),
  ]);
  if (usuario.rol !== 'usuario') return { cursos, videos };
  const usados = new Set();
  for (const c of cursos) {
    if (c.video) usados.add(c.video);
    for (const v of c.videos) if (v.video) usados.add(v.video);
  }
  return { cursos, videos: videos.filter((v) => usados.has(v.id)) };
}

/* ---------- Textos del sitio (editores) ---------- */
async function rutasTextos(request, env, usuario, partes) {
  if (partes.length === 0 && request.method === 'GET') return json(await listarTextos(env));
  if (partes.length === 1 && request.method === 'PUT') {
    const clave = decodeURIComponent(partes[0]);
    const d = await leerJson(request);
    if (!/^[a-z0-9_.-]{1,80}$/.test(clave)) return error(400, 'Clave inválida.');
    if (d && typeof d.valor === 'string') d.valor = await limpiarHtml(d.valor);
    if (!d || !cadena(d.valor, 20000)) return error(400, 'Valor inválido (máx. 20000).');
    if (!(await env.DB.prepare('SELECT clave FROM textos_sitio WHERE clave = ?').bind(clave).first())) return error(404, 'Ese texto no existe en el sitio.');
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO textos_sitio (clave, valor, descripcion) VALUES (?, ?, ?)
                      ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado = datetime('now')`) // SQLITE: upsert y datetime
        .bind(clave, d.valor, cadena(d.descripcion ?? '', 200) ? d.descripcion ?? null : null),
      stmtAuditoria(env, usuario.id, 'editar', 'texto_sitio', clave, null),
    ]);
    return json({ ok: true });
  }
  return error(405, 'Método no permitido.');
}

/* ---------- Personal (editor y admin; solo lectura) ----------
   Lista paginada en el servidor (50 por página) y detalle bajo demanda: nunca se envían las 1.830 filas.
   La cuenta se relaciona por cédula: usuarios.usuario = personas.cedula (UNIQUE, con índice). */
const PERSONAS_POR_PAGINA = 50;
const SIN_GRUPO = '__sin_grupo__'; // valor del filtro de grupo para quien aún no se registra

// Áreas permitidas (lista cerrada, la misma de la base unificada).
const AREAS_PERSONAL = ['Asistencial', 'Administrativo', 'Logístico', 'Gerencial'];
const RE_CEDULA = /^\d{5,15}$/;
const MAX_EXPORTAR = 5000;

// Búsqueda y filtros del listado (los mismos para la tabla y para la descarga en Excel).
// Tope de variables por consulta en D1: 100 (5 palabras x 5 columnas + 13 grupos + 40 entidades + límite y desplazamiento).
function filtroPersonas(url) {
  const conds = [];
  const args = [];
  // Búsqueda: cada palabra debe aparecer en alguna de estas columnas (cédula, nombre, grupo, proceso o entidad).
  const palabras = (url.searchParams.get('q') ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5);
  for (const palabra of palabras) {
    const patron = '%' + palabra.slice(0, 40).replace(/[\\%_]/g, '\\$&') + '%';
    conds.push("(p.nombre LIKE ? ESCAPE '\\' OR p.cedula LIKE ? ESCAPE '\\' OR g.nombre LIKE ? ESCAPE '\\' OR p.proceso LIKE ? ESCAPE '\\' OR p.entidad LIKE ? ESCAPE '\\')");
    args.push(patron, patron, patron, patron, patron);
  }
  // Filtros por columna (como en Excel): valores exactos elegidos; vacío = sin filtro.
  const registro = url.searchParams.getAll('registro');
  if (registro.includes('si') !== registro.includes('no')) conds.push(registro.includes('si') ? 'u.id IS NOT NULL' : 'u.id IS NULL');
  const grupos = url.searchParams.getAll('grupo').slice(0, 20);
  if (grupos.length) {
    const nombres = grupos.filter((g) => g !== SIN_GRUPO);
    const partesGrupo = [];
    if (grupos.includes(SIN_GRUPO)) partesGrupo.push('g.nombre IS NULL');
    if (nombres.length) { partesGrupo.push(`g.nombre IN (${nombres.map(() => '?').join(',')})`); args.push(...nombres); }
    conds.push('(' + partesGrupo.join(' OR ') + ')');
  }
  const entidades = url.searchParams.getAll('entidad').slice(0, 40);
  if (entidades.length) { conds.push(`p.entidad IN (${entidades.map(() => '?').join(',')})`); args.push(...entidades); }
  return { filtro: conds.length ? 'WHERE ' + conds.join(' AND ') : '', args };
}

// Valida y normaliza los datos de una persona (alta y edición).
function validarPersona(d) {
  if (!d || typeof d.cedula !== 'string') return { error: 'Escribe la cédula.' };
  const cedula = d.cedula.replace(/[.\s]/g, '');
  if (!RE_CEDULA.test(cedula)) return { error: 'La cédula debe tener solo números (entre 5 y 15 dígitos).' };
  if (!cadena(d.nombre, 120, 3)) return { error: 'Escribe el nombre completo.' };
  if (!AREAS_PERSONAL.includes(d.area)) return { error: 'Elige el área.' };
  for (const campo of ['cargo', 'perfil', 'proceso', 'entidad']) {
    if (d[campo] != null && !cadena(d[campo], 120)) return { error: `El campo ${campo} es demasiado largo.` };
  }
  const limpio = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
  return { cedula, nombre: limpio(d.nombre).toLocaleUpperCase('es-CO'), area: d.area, cargo: limpio(d.cargo), perfil: limpio(d.perfil), proceso: limpio(d.proceso), entidad: limpio(d.entidad) };
}

async function rutasPersonas(request, env, usuario, url, partes) {
  const metodo = request.method;
  // Opciones de los filtros por columna y de las listas del formulario «Agregar persona» (se piden una sola vez al abrir el panel).
  if (metodo === 'GET' && partes.length === 1 && partes[0] === 'filtros') {
    const distintos = (col) => env.DB.prepare(`SELECT DISTINCT ${col} AS v FROM personas WHERE ${col} <> '' ORDER BY ${col} COLLATE NOCASE`);
    const [gr, en, ca, pe, pr] = await env.DB.batch([
      env.DB.prepare('SELECT id, nombre FROM grupos ORDER BY orden'),
      distintos('entidad'), distintos('cargo'), distintos('perfil'), distintos('proceso'),
    ]);
    const v = (r) => r.results.map((x) => x.v);
    return json({ grupos: gr.results.map((r) => r.nombre), gruposConId: gr.results.map((r) => ({ id: r.id, nombre: r.nombre })), entidades: v(en), areas: AREAS_PERSONAL, cargos: v(ca), perfiles: v(pe), procesos: v(pr) });
  }
  // Descarga en Excel: TODO el personal (sin búsqueda ni filtros), cada persona con los cursos que tiene y sus resultados.
  if (metodo === 'GET' && partes.length === 1 && partes[0] === 'exportar') {
    const [pers, cursosR, asigR, gruposR, intentosR, primerosR, ultimosR] = await env.DB.batch([
      env.DB.prepare(
        `SELECT p.cedula, p.nombre, p.area, p.cargo, p.perfil, p.proceso, p.entidad,
                u.id AS usuario_id, u.rol, u.activo, u.creado, u.grupo_id, g.nombre AS grupo
           FROM personas p
           LEFT JOIN usuarios u ON u.usuario = p.cedula
           LEFT JOIN grupos g ON g.id = u.grupo_id
          ORDER BY p.nombre, p.cedula
          LIMIT ?`
      ).bind(MAX_EXPORTAR),
      env.DB.prepare('SELECT id, titulo, obligatorio FROM cursos WHERE publicado = 1 ORDER BY orden, id'),
      env.DB.prepare('SELECT usuario_id, curso_id FROM curso_asignaciones'),
      env.DB.prepare('SELECT curso_id, grupo_id FROM curso_grupos'),
      // Por persona y actividad: veces presentada, mejor puntaje y fecha del último intento.
      env.DB.prepare(`SELECT usuario_id, clave, actividad, COUNT(*) AS n, MAX(puntaje) AS mejor, MAX(creado) AS fecha
                        FROM progreso_intentos WHERE origen = 'presentacion' GROUP BY usuario_id, clave, actividad`),
      env.DB.prepare(`SELECT usuario_id, clave, actividad, puntaje FROM progreso_intentos
                       WHERE id IN (SELECT MIN(id) FROM progreso_intentos WHERE origen = 'presentacion' GROUP BY usuario_id, clave, actividad)`),
      env.DB.prepare(`SELECT usuario_id, clave, actividad, puntaje FROM progreso_intentos
                       WHERE id IN (SELECT MAX(id) FROM progreso_intentos WHERE origen = 'presentacion' GROUP BY usuario_id, clave, actividad)`),
    ]);
    const evaluables = await cursosEvaluables(env, request);
    // Los cursos que tiene cada persona: obligatorios, asignados a ella o a su grupo (mismas reglas que Indicadores).
    const asignados = new Map(), deGrupo = new Map();
    for (const a of asigR.results) (asignados.get(a.usuario_id) || asignados.set(a.usuario_id, new Set()).get(a.usuario_id)).add(a.curso_id);
    for (const g of gruposR.results) (deGrupo.get(g.grupo_id) || deGrupo.set(g.grupo_id, new Set()).get(g.grupo_id)).add(g.curso_id);
    // Resultados por persona y presentación: se suma lo mejor / primero / último de cada actividad (topado en su máximo).
    const res = new Map();
    const celda = (uid, clave) => { const k = uid + '|' + clave; return res.get(k) || res.set(k, { mejor: 0, primero: 0, ultimo: 0, hechas: 0, nPri: 0, nUlt: 0, intentos: 0, fecha: '' }).get(k); };
    const tope = (clave, actividad) => CLAVES['presentacion:' + clave]?.[actividad]?.max;
    for (const f of intentosR.results) {
      const max = tope(f.clave, f.actividad); if (max === undefined) continue;
      const c = celda(f.usuario_id, f.clave);
      c.mejor += Math.min(f.mejor, max); c.hechas++; c.intentos = Math.max(c.intentos, f.n); if (f.fecha > c.fecha) c.fecha = f.fecha;
    }
    for (const f of primerosR.results) { const max = tope(f.clave, f.actividad); if (max !== undefined) { const c = celda(f.usuario_id, f.clave); c.primero += Math.min(f.puntaje, max); c.nPri++; } }
    for (const f of ultimosR.results) { const max = tope(f.clave, f.actividad); if (max !== undefined) { const c = celda(f.usuario_id, f.clave); c.ultimo += Math.min(f.puntaje, max); c.nUlt++; } }
    const pct = (suma, max) => Math.round(suma * 100 / max);

    const filas = pers.results.map((f) => {
      const base = {
        cedula: f.cedula, nombre: f.nombre, area: f.area, cargo: f.cargo, perfil: f.perfil, proceso: f.proceso, entidad: f.entidad,
        registrado: f.usuario_id != null, grupo: f.grupo, rol: f.rol, activo: f.usuario_id != null ? f.activo === 1 : null, creado: f.creado,
        cursos: [],
      };
      if (f.usuario_id == null) return base;
      const propios = asignados.get(f.usuario_id) || new Set(), grupo = deGrupo.get(f.grupo_id) || new Set();
      for (const c of cursosR.results) {
        const origen = c.obligatorio === 1 ? 'Obligatorio' : propios.has(c.id) ? 'Asignado' : grupo.has(c.id) ? 'Por grupo' : null;
        if (!origen) continue;
        const ev = evaluables[c.id];
        const fila = { id: c.id, titulo: c.titulo, origen, evaluable: !!ev };
        if (ev) {
          const r = res.get(f.usuario_id + '|' + ev.pres);
          const total = Object.keys(ev.acts).length;
          fila.intentos = r ? r.intentos : 0;
          fila.mejor = r ? pct(r.mejor, ev.max) : 0;
          // Primer y último resultado solo cuando ya hizo TODAS las actividades del curso (así no se comparan peras con manzanas).
          fila.primero = r && r.nPri === total ? pct(r.primero, ev.max) : null;
          fila.ultimo = r && r.nUlt === total ? pct(r.ultimo, ev.max) : null;
          fila.fecha = r && r.fecha ? r.fecha : null;
          fila.estado = fila.mejor >= UMBRAL_APROBADO ? 'Aprobado' : fila.intentos > 0 ? 'En curso' : 'Sin iniciar';
        }
        base.cursos.push(fila);
      }
      return base;
    });
    await auditar(env, usuario.id, 'exportar', 'personas', null, `${filas.length} personas`);
    // Catálogo de cursos publicados, en su orden: son las columnas del Excel (una persona = una fila).
    return json({ filas, umbral: UMBRAL_APROBADO, cursos: cursosR.results.map((c) => ({ id: c.id, titulo: c.titulo, evaluable: !!evaluables[c.id] })) });
  }
  // Agregar a alguien que no aparece en la lista del personal: queda en `personas` y podrá registrarse con su cédula.
  if (metodo === 'POST' && partes.length === 0) {
    const v = validarPersona(await leerJson(request));
    if (v.error) return error(400, v.error);
    if (await env.DB.prepare('SELECT 1 AS x FROM personas WHERE cedula = ?').bind(v.cedula).first()) return error(409, 'Esa cédula ya está en la lista del personal.');
    await env.DB.batch([
      env.DB.prepare('INSERT INTO personas (cedula, nombre, area, cargo, perfil, proceso, entidad) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(v.cedula, v.nombre, v.area, v.cargo, v.perfil, v.proceso, v.entidad),
      stmtAuditoria(env, usuario.id, 'crear', 'persona', v.cedula, null),
    ]);
    return json({ ok: true, cedula: v.cedula, nombre: v.nombre }, 201);
  }
  // Editar cualquier dato de la persona (también la cédula: si ya tiene cuenta, la cuenta la sigue).
  if (metodo === 'PATCH' && partes.length === 1) {
    const cuerpo = await leerJson(request);
    const v = validarPersona(cuerpo);
    if (v.error) return error(400, v.error);
    const actual = partes[0];
    const [persona, cuenta] = await env.DB.batch([
      env.DB.prepare('SELECT cedula FROM personas WHERE cedula = ?').bind(actual),
      env.DB.prepare('SELECT id, rol FROM usuarios WHERE usuario = ?').bind(actual),
    ]);
    if (!persona.results[0]) return error(404, 'Persona no encontrada.');
    const sentencias = [];
    // Grupo (dato de la cuenta, no de la lista del personal): solo si la persona ya se registró.
    const d = cuerpo;
    let grupoNuevo = null;
    if (d.grupo_id !== undefined && d.grupo_id !== null) {
      if (!cuenta.results[0]) return error(409, 'Esa persona aún no se registra: todavía no tiene grupo.');
      grupoNuevo = Number(d.grupo_id);
      const existe = Number.isInteger(grupoNuevo) ? await env.DB.prepare('SELECT 1 AS x FROM grupos WHERE id = ?').bind(grupoNuevo).first() : null;
      if (!existe) return error(400, 'El grupo elegido no existe.');
    }
    if (v.cedula !== actual) {
      if (cuenta.results[0] && cuenta.results[0].rol !== 'usuario') return error(409, 'Esa persona tiene una cuenta con rol elevado: su cédula no se cambia desde el panel.');
      const [enPersonas, enUsuarios] = await env.DB.batch([
        env.DB.prepare('SELECT 1 AS x FROM personas WHERE cedula = ?').bind(v.cedula),
        env.DB.prepare('SELECT 1 AS x FROM usuarios WHERE usuario = ?').bind(v.cedula),
      ]);
      if (enPersonas.results[0] || enUsuarios.results[0]) return error(409, 'Esa cédula ya está en uso.');
      if (cuenta.results[0]) sentencias.push(env.DB.prepare('UPDATE usuarios SET usuario = ? WHERE id = ?').bind(v.cedula, cuenta.results[0].id));
    }
    let grupoCambio = false;
    if (grupoNuevo !== null) {
      const cuentaId = cuenta.results[0].id;
      const previo = await env.DB.prepare('SELECT grupo_id FROM usuarios WHERE id = ?').bind(cuentaId).first();
      if (previo && previo.grupo_id !== grupoNuevo) {
        grupoCambio = true;
        sentencias.push(env.DB.prepare('UPDATE usuarios SET grupo_id = ? WHERE id = ?').bind(grupoNuevo, cuentaId));
      }
    }
    const detalleAud = [v.cedula !== actual ? `cédula nueva: ${v.cedula}` : null, grupoCambio ? `grupo_id: ${grupoNuevo}` : null].filter(Boolean).join('; ') || null;
    sentencias.push(
      env.DB.prepare(`UPDATE personas SET cedula = ?, nombre = ?, area = ?, cargo = ?, perfil = ?, proceso = ?, entidad = ?, actualizado = datetime('now') WHERE cedula = ?`) // SQLITE: datetime
        .bind(v.cedula, v.nombre, v.area, v.cargo, v.perfil, v.proceso, v.entidad, actual),
      stmtAuditoria(env, usuario.id, 'editar', 'persona', actual, detalleAud),
    );
    await env.DB.batch(sentencias);
    return json({ ok: true, cedula: v.cedula, nombre: v.nombre });
  }
  // Eliminar a la persona con todo lo relacionado (editor y admin; el cliente pide escribir la cédula para confirmar).
  if (metodo === 'DELETE' && partes.length === 1) {
    const cedula = partes[0];
    const d = await leerJson(request);
    if (!d || d.confirmar !== cedula) return error(400, 'Falta la confirmación: escribe la cédula de la persona.');
    const [persona, cuenta] = await env.DB.batch([
      env.DB.prepare('SELECT cedula FROM personas WHERE cedula = ?').bind(cedula),
      env.DB.prepare('SELECT id, rol FROM usuarios WHERE usuario = ?').bind(cedula),
    ]);
    if (!persona.results[0]) return error(404, 'Persona no encontrada.');
    const c = cuenta.results[0];
    if (c && c.id === usuario.id) return error(409, 'No puedes eliminar tu propia cuenta.');
    if (c && c.rol !== 'usuario') return error(409, 'Esa persona tiene una cuenta con rol elevado: no se elimina desde el panel.');
    const sentencias = [];
    if (c) {
      sentencias.push(
        env.DB.prepare('DELETE FROM progreso_intentos WHERE usuario_id = ?').bind(c.id),
        env.DB.prepare('DELETE FROM curso_asignaciones WHERE usuario_id = ?').bind(c.id),
        env.DB.prepare('DELETE FROM curso_asignaciones_historial WHERE usuario_id = ?').bind(c.id),
        env.DB.prepare('UPDATE curso_asignaciones SET asignado_por = NULL WHERE asignado_por = ?').bind(c.id),
        env.DB.prepare('UPDATE curso_asignaciones_historial SET por = NULL WHERE por = ?').bind(c.id),
        env.DB.prepare('DELETE FROM sesiones WHERE usuario_id = ?').bind(c.id),
        env.DB.prepare('DELETE FROM auditoria WHERE usuario_id = ?').bind(c.id),
        env.DB.prepare('DELETE FROM usuarios WHERE id = ?').bind(c.id),
      );
    }
    sentencias.push(
      env.DB.prepare('DELETE FROM personas WHERE cedula = ?').bind(cedula),
      stmtAuditoria(env, usuario.id, 'borrar', 'persona', cedula, c ? 'con cuenta y progreso' : 'sin cuenta'),
    );
    await env.DB.batch(sentencias);
    return json({ ok: true });
  }
  if (metodo === 'GET' && partes.length === 0) {
    const pagina = Math.max(1, Math.min(Number(url.searchParams.get('pagina')) || 1, 1000));
    const { filtro, args } = filtroPersonas(url);
    const [total, lista] = await env.DB.batch([
      env.DB.prepare(
        `SELECT COUNT(*) AS n FROM personas p
           LEFT JOIN usuarios u ON u.usuario = p.cedula
           LEFT JOIN grupos g ON g.id = u.grupo_id
           ${filtro}`
      ).bind(...args),
      env.DB.prepare(
        `SELECT p.cedula, p.nombre, p.proceso, p.entidad, u.id AS usuario_id, g.nombre AS grupo
           FROM personas p
           LEFT JOIN usuarios u ON u.usuario = p.cedula
           LEFT JOIN grupos g ON g.id = u.grupo_id
           ${filtro}
          ORDER BY p.nombre, p.cedula
          LIMIT ? OFFSET ?`
      ).bind(...args, PERSONAS_POR_PAGINA, (pagina - 1) * PERSONAS_POR_PAGINA),
    ]);
    return json({
      total: total.results[0].n,
      pagina,
      porPagina: PERSONAS_POR_PAGINA,
      filas: lista.results.map((f) => ({ cedula: f.cedula, nombre: f.nombre, proceso: f.proceso, entidad: f.entidad, registrado: f.usuario_id != null, grupo: f.grupo })),
    });
  }
  if (metodo === 'GET' && partes.length === 1) {
    const persona = await env.DB.prepare(
      `SELECT p.cedula, p.nombre, p.area, p.cargo, p.perfil, p.proceso, p.entidad,
              u.id AS usuario_id, u.rol, u.activo, u.creado, u.grupo_id, g.nombre AS grupo
         FROM personas p
         LEFT JOIN usuarios u ON u.usuario = p.cedula
         LEFT JOIN grupos g ON g.id = u.grupo_id
        WHERE p.cedula = ?`
    ).bind(partes[0]).first();
    if (!persona) return error(404, 'Persona no encontrada.');
    let cursos = [];
    let historial = [];
    let porGrupo = [];
    let intentos = 0;
    if (persona.usuario_id != null) {
      const [asig, hist, pg, inte] = await env.DB.batch([
        env.DB.prepare(
          `SELECT c.id, c.titulo, a.fecha
             FROM curso_asignaciones a JOIN cursos c ON c.id = a.curso_id
            WHERE a.usuario_id = ? ORDER BY c.orden, c.titulo`
        ).bind(persona.usuario_id),
        env.DB.prepare(
          `SELECT h.curso_titulo AS curso, h.accion, h.fecha, u.usuario AS por
             FROM curso_asignaciones_historial h LEFT JOIN usuarios u ON u.id = h.por
            WHERE h.usuario_id = ? ORDER BY h.id DESC LIMIT 30`
        ).bind(persona.usuario_id),
        // Cursos que le llegan por pertenecer a un grupo al que se asignaron.
        env.DB.prepare('SELECT cg.curso_id FROM curso_grupos cg JOIN usuarios u ON u.grupo_id = cg.grupo_id WHERE u.id = ?').bind(persona.usuario_id),
        env.DB.prepare('SELECT COUNT(*) AS n FROM progreso_intentos WHERE usuario_id = ?').bind(persona.usuario_id),
      ]);
      intentos = inte.results[0].n;
      cursos = asig.results;
      historial = hist.results;
      porGrupo = pg.results.map((r) => r.curso_id);
    }
    // Catálogo para las casillas: se pide junto al detalle para que nunca quede desactualizado.
    const catalogo = (await env.DB.prepare('SELECT id, titulo, publicado, obligatorio FROM cursos ORDER BY orden, id').all()).results
      .map((c) => ({ id: c.id, titulo: c.titulo, publicado: c.publicado === 1, obligatorio: c.obligatorio === 1 }));
    const { usuario_id, ...datos } = persona;
    return json({ ...datos, registrado: usuario_id != null, cursos, porGrupo, historial, catalogo, intentos });
  }
  // Asignar o quitar cursos: se envía la lista completa y el servidor calcula qué se agregó y qué se quitó.
  if (metodo === 'PUT' && partes.length === 2 && partes[1] === 'cursos') {
    const d = await leerJson(request);
    if (!d || !Array.isArray(d.cursos) || d.cursos.length > 200 || d.cursos.some((x) => typeof x !== 'string')) return error(400, 'Lista de cursos inválida.');
    const cuenta = await env.DB.prepare('SELECT id FROM usuarios WHERE usuario = ? AND EXISTS (SELECT 1 FROM personas WHERE cedula = ?)').bind(partes[0], partes[0]).first();
    if (!cuenta) return error(409, 'Esa persona aún no se registra: no se le pueden asignar cursos.');
    const [catalogo, actuales] = await env.DB.batch([
      env.DB.prepare('SELECT id, titulo FROM cursos'),
      env.DB.prepare('SELECT curso_id FROM curso_asignaciones WHERE usuario_id = ?').bind(cuenta.id),
    ]);
    const titulos = new Map(catalogo.results.map((c) => [c.id, c.titulo]));
    const quiere = new Set(d.cursos);
    if ([...quiere].some((id) => !titulos.has(id))) return error(400, 'Uno de los cursos no existe.');
    const tiene = new Set(actuales.results.map((r) => r.curso_id));
    const agregar = [...quiere].filter((id) => !tiene.has(id));
    const quitar = [...tiene].filter((id) => !quiere.has(id));
    const sentencias = [];
    for (const id of agregar) {
      sentencias.push(env.DB.prepare('INSERT INTO curso_asignaciones (usuario_id, curso_id, asignado_por) VALUES (?, ?, ?)').bind(cuenta.id, id, usuario.id));
      sentencias.push(env.DB.prepare(`INSERT INTO curso_asignaciones_historial (usuario_id, curso_id, curso_titulo, accion, por) VALUES (?, ?, ?, 'agregar', ?)`).bind(cuenta.id, id, titulos.get(id), usuario.id));
    }
    for (const id of quitar) {
      sentencias.push(env.DB.prepare('DELETE FROM curso_asignaciones WHERE usuario_id = ? AND curso_id = ?').bind(cuenta.id, id));
      sentencias.push(env.DB.prepare(`INSERT INTO curso_asignaciones_historial (usuario_id, curso_id, curso_titulo, accion, por) VALUES (?, ?, ?, 'quitar', ?)`).bind(cuenta.id, id, titulos.get(id), usuario.id));
    }
    if (sentencias.length) {
      sentencias.push(stmtAuditoria(env, usuario.id, 'editar', 'asignaciones', partes[0], `+${agregar.length} -${quitar.length}`));
      await env.DB.batch(sentencias);
    }
    return json({ ok: true, agregados: agregar.length, quitados: quitar.length });
  }
  return error(404, 'No encontrado.');
}

/* ---------- Usuarios (solo admin) ---------- */
async function nuevaClave(clave) {
  const sal = aHex(crypto.getRandomValues(new Uint8Array(16)));
  return { sal, hash: await hashClave(clave, sal) };
}

async function rutasUsuarios(request, env, usuario, partes) {
  if (usuario.rol !== 'admin') return error(403, 'Solo un administrador puede gestionar usuarios.');
  if (partes.length === 0 && request.method === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, usuario, rol, activo, creado FROM usuarios ORDER BY id').all();
    return json(results);
  }
  // Importación en lote: el panel envía de a pocos (cada clave cuesta CPU al hashearse).
  if (partes.length === 1 && partes[0] === 'lote' && request.method === 'POST') {
    const d = await leerJson(request);
    if (!d || !Array.isArray(d.usuarios) || d.usuarios.length < 1 || d.usuarios.length > MAX_LOTE) return error(400, `Envía entre 1 y ${MAX_LOTE} usuarios por solicitud.`);
    if (!ROLES.includes(d.rol)) return error(400, 'Rol inválido.');
    const resultado = [];
    for (const u of d.usuarios) {
      const nombre = typeof u?.usuario === 'string' ? u.usuario.trim().toLowerCase() : '';
      const clave = typeof u?.clave === 'string' ? u.clave : '';
      if (!RE_USUARIO.test(nombre)) { resultado.push({ usuario: nombre, estado: 'invalido', motivo: 'Usuario: 3 a 32 caracteres (minúsculas, números y _).' }); continue; }
      if (clave.length < 10 || clave.length > 200) { resultado.push({ usuario: nombre, estado: 'invalido', motivo: 'La clave debe tener al menos 10 caracteres.' }); continue; }
      if (await env.DB.prepare('SELECT id FROM usuarios WHERE usuario = ?').bind(nombre).first()) { resultado.push({ usuario: nombre, estado: 'existe', motivo: 'Ya existe.' }); continue; }
      const { sal, hash } = await nuevaClave(clave);
      await env.DB.batch([
        env.DB.prepare('INSERT INTO usuarios (usuario, clave_hash, clave_sal, rol) VALUES (?, ?, ?, ?)').bind(nombre, hash, sal, d.rol),
        stmtAuditoria(env, usuario.id, 'crear', 'usuario', nombre, d.rol),
      ]);
      resultado.push({ usuario: nombre, estado: 'creado' });
    }
    return json({ resultado });
  }
  if (partes.length === 0 && request.method === 'POST') {
    const d = await leerJson(request);
    if (!d || !RE_USUARIO.test(d.usuario ?? '')) return error(400, 'Usuario: 3 a 32 caracteres (minúsculas, números y _).');
    if (!cadena(d.clave, 200) || d.clave.length < 10) return error(400, 'La clave debe tener al menos 10 caracteres.');
    if (!ROLES.includes(d.rol)) return error(400, 'Rol inválido.');
    if (await env.DB.prepare('SELECT id FROM usuarios WHERE usuario = ?').bind(d.usuario).first()) return error(409, 'Ese usuario ya existe.');
    const { sal, hash } = await nuevaClave(d.clave);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO usuarios (usuario, clave_hash, clave_sal, rol) VALUES (?, ?, ?, ?)').bind(d.usuario, hash, sal, d.rol),
      stmtAuditoria(env, usuario.id, 'crear', 'usuario', d.usuario, d.rol),
    ]);
    return json({ ok: true }, 201);
  }
  if (partes.length === 1 && request.method === 'PATCH') {
    const id = Number(partes[0]);
    const d = await leerJson(request);
    if (!Number.isInteger(id) || !d) return error(400, 'Solicitud inválida.');
    const objetivo = await env.DB.prepare('SELECT id, usuario FROM usuarios WHERE id = ?').bind(id).first();
    if (!objetivo) return error(404, 'Usuario no encontrado.');
    if (id === usuario.id && (d.rol !== undefined || d.activo !== undefined)) return error(400, 'No puedes cambiar tu propio rol ni desactivarte.');
    const sentencias = [];
    if (d.rol !== undefined) {
      if (!ROLES.includes(d.rol)) return error(400, 'Rol inválido.');
      sentencias.push(env.DB.prepare('UPDATE usuarios SET rol = ? WHERE id = ?').bind(d.rol, id));
    }
    if (d.activo !== undefined) {
      sentencias.push(env.DB.prepare('UPDATE usuarios SET activo = ? WHERE id = ?').bind(d.activo ? 1 : 0, id));
      if (!d.activo) sentencias.push(env.DB.prepare('DELETE FROM sesiones WHERE usuario_id = ?').bind(id));
    }
    if (d.clave !== undefined) {
      if (!cadena(d.clave, 200) || d.clave.length < 10) return error(400, 'La clave debe tener al menos 10 caracteres.');
      const { sal, hash } = await nuevaClave(d.clave);
      sentencias.push(env.DB.prepare('UPDATE usuarios SET clave_hash = ?, clave_sal = ? WHERE id = ?').bind(hash, sal, id));
      sentencias.push(env.DB.prepare('DELETE FROM sesiones WHERE usuario_id = ?').bind(id)); // cierra sus sesiones
    }
    if (!sentencias.length) return error(400, 'Nada que cambiar.');
    sentencias.push(stmtAuditoria(env, usuario.id, 'editar', 'usuario', objetivo.usuario, Object.keys(d).filter((k) => k !== 'clave').join(',') + (d.clave !== undefined ? ',clave' : '')));
    await env.DB.batch(sentencias);
    return json({ ok: true });
  }
  return error(405, 'Método no permitido.');
}

/* ---------- Cambio de clave propio (cualquier usuario) ---------- */
async function cambiarClavePropia(request, env, usuario) {
  const d = await leerJson(request);
  if (!d || !cadena(d.actual, 200, 1) || !cadena(d.nueva, 200)) return error(400, 'Faltan datos.');
  if (d.nueva.length < 10) return error(400, 'La clave nueva debe tener al menos 10 caracteres.');

  const fallos = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM auditoria
      WHERE accion = 'login_fallido' AND referencia = ? AND fecha > datetime('now', '-15 minutes')`, // SQLITE: datetime
  ).bind(usuario.usuario).first();
  if (fallos.n >= MAX_FALLOS) return error(429, 'Demasiados intentos. Espera unos minutos.');

  const fila = await env.DB.prepare('SELECT clave_hash, clave_sal FROM usuarios WHERE id = ?').bind(usuario.id).first();
  if (!fila || !iguales(await hashClave(d.actual, fila.clave_sal), fila.clave_hash)) {
    await auditar(env, usuario.id, 'login_fallido', 'sesion', usuario.usuario, 'cambio de clave');
    return error(400, 'La clave actual no es correcta.');
  }
  const { sal, hash } = await nuevaClave(d.nueva);
  const actual = await sha256Hex(leerCookie(request, 'sid'));
  await env.DB.batch([
    env.DB.prepare('UPDATE usuarios SET clave_hash = ?, clave_sal = ? WHERE id = ?').bind(hash, sal, usuario.id),
    env.DB.prepare('DELETE FROM sesiones WHERE usuario_id = ? AND token_hash <> ?').bind(usuario.id, actual), // cierra las demás sesiones
    stmtAuditoria(env, usuario.id, 'editar', 'usuario', usuario.usuario, 'clave propia'),
  ]);
  return json({ ok: true });
}

/* ---------- Archivos subidos (R2) ---------- */
// Documentos de curso y videos originales. Los documentos se sirven desde /media/documentos/… (con sesión);
// los videos van a entrada/ y se convierten a HLS al guardar el curso (GitHub Actions en producción, convertidor local en desarrollo).
const TIPOS_DOC = {
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
};
const CONVERTIBLES_PDF = new Set(['docx', 'doc', 'pptx', 'ppt']);
const MAX_DOC = 25 * 1024 * 1024;
const MAX_VIDEO = 100 * 1024 * 1024; // tope de una solicitud en el plan gratuito de Workers (subida en una sola petición)
// Los videos grandes suben por partes (multipart de R2): cada parte es una petición pequeña, así que el tope de 100 MB
// de Workers ya no aplica al video completo. Tope de un video: 400 MB.
const MAX_VIDEO_PARTES = 400 * 1024 * 1024;
const PARTE_VIDEO = 16 * 1024 * 1024;     // tamaño de cada parte (R2 exige partes iguales salvo la última, mínimo 5 MiB)
const MAX_PARTE_VIDEO = 32 * 1024 * 1024;
const ID_VIDEO = /^[a-z0-9-]{1,120}$/;
// Tope propio de almacenamiento para no pasar de los 10 GB gratuitos de R2: originales + convertidos (≈ el doble).
// Al llegar al tope las subidas se rechazan con un mensaje claro; nunca se genera un cobro.
const CUPO_VIDEOS_BYTES = 4 * 1024 * 1024 * 1024;

// Comprueba que cabe un video más en el cupo gratuito (solo cuando los videos van a la nube).
async function excedeCupo(env, largo) {
  if (!env.VIDEOS_URL) return false;
  const { usado } = await env.DB.prepare(`SELECT COALESCE(SUM(bytes), 0) AS usado FROM videos WHERE en_nube = 1`).first();
  return usado + largo > CUPO_VIDEOS_BYTES;
}
const MSG_CUPO = 'Se alcanzó el cupo de almacenamiento gratuito para videos. Para subir otro hay que liberar espacio o ampliar el plan.';

// Subida de videos grandes por partes: iniciar → parte (n veces) → completar (o abortar).
async function subirVideoPorPartes(request, env, usuario, url, accion, huella) {
  const q = url.searchParams;
  if (accion === 'iniciar') {
    const nombre = (q.get('nombre') || '').slice(0, 200);
    if (!/\.mp4$/i.test(nombre)) return error(400, 'El video debe ser un archivo MP4.');
    const tam = Number(q.get('tam'));
    if (!Number.isFinite(tam) || tam <= 0) return error(400, 'Tamaño de video inválido.');
    if (tam > MAX_VIDEO_PARTES) return error(413, 'El video supera los 400 MB que admite la plataforma. Comprímelo antes de subirlo.');
    if (huella) {
      const repetido = await videoPorHuella(env, huella);
      if (repetido) return json({ ...repetido, repetido: true });
    }
    if (await excedeCupo(env, tam)) return error(507, MSG_CUPO);
    const id = `${slug(nombre.replace(/\.[^.]*$/, '').trim())}-${crypto.randomUUID().slice(0, 8)}`;
    const mp = await env.MEDIA.createMultipartUpload(`entrada/${id}.mp4`, { httpMetadata: { contentType: 'video/mp4' } });
    return json({ id, uploadId: mp.uploadId, parte: PARTE_VIDEO }, 201);
  }
  const id = q.get('id') || '';
  const uploadId = q.get('uploadId') || '';
  if (!ID_VIDEO.test(id) || !uploadId) return error(400, 'Datos de subida inválidos.');
  const clave = `entrada/${id}.mp4`;
  const mp = env.MEDIA.resumeMultipartUpload(clave, uploadId);
  try {
    if (accion === 'parte') {
      const n = Number(q.get('n'));
      const largo = Number(request.headers.get('content-length'));
      if (!Number.isInteger(n) || n < 1 || n > 10000) return error(400, 'Número de parte inválido.');
      if (!largo || largo > MAX_PARTE_VIDEO || !request.body) return error(400, 'Parte vacía o demasiado grande.');
      const p = await mp.uploadPart(n, request.body);
      return json({ n: p.partNumber, etag: p.etag });
    }
    if (accion === 'abortar') {
      await mp.abort();
      return json({ ok: true });
    }
    if (accion === 'completar') {
      const d = await request.json().catch(() => null);
      if (!d || !Array.isArray(d.partes) || d.partes.length < 1 || d.partes.length > 10000) return error(400, 'Lista de partes inválida.');
      const partes = d.partes.map((p) => ({ partNumber: Number(p.n), etag: String(p.etag) }));
      await mp.complete(partes);
      const cab = await env.MEDIA.head(clave);
      const largo = cab ? cab.size : 0;
      if (!largo || largo > MAX_VIDEO_PARTES || await excedeCupo(env, largo)) {
        await env.MEDIA.delete(clave);
        return largo > MAX_VIDEO_PARTES ? error(413, 'El video supera los 400 MB que admite la plataforma.') : error(507, MSG_CUPO);
      }
      const base = String(d.nombre || '').slice(0, 200).replace(/\.[^.]*$/, '').trim();
      const titulo = (base || 'Video nuevo').slice(0, 200);
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO videos (id, titulo, estado, huella, en_nube, bytes) VALUES (?, ?, 'subido', ?, ?, ?)`).bind(id, titulo, huella || null, env.VIDEOS_URL ? 1 : 0, largo),
        stmtAuditoria(env, usuario.id, 'crear', 'video', id, titulo),
      ]);
      return json({ id, titulo, estado: 'subido' }, 201);
    }
  } catch (e) {
    console.error(e);
    return error(400, 'No se pudo completar la subida del video. Vuelve a intentarlo.');
  }
  return error(400, 'Acción desconocida.');
}

async function subirArchivo(request, env, usuario, url) {
  const huella = (url.searchParams.get('huella') || '').toLowerCase();
  if (huella && !/^[0-9a-f]{64}$/.test(huella)) return error(400, 'Huella inválida.');
  // GET ?huella=… → ¿ya existe este video? (se consulta antes de subirlo)
  if (request.method === 'GET') return json(huella ? await videoPorHuella(env, huella) : null);
  if (request.method !== 'POST') return error(405, 'Método no permitido.');
  const tipo = url.searchParams.get('tipo');
  const accion = url.searchParams.get('accion');
  if (tipo === 'video' && accion) return await subirVideoPorPartes(request, env, usuario, url, accion, huella);
  const nombre = (url.searchParams.get('nombre') || '').slice(0, 200);
  const largo = Number(request.headers.get('content-length'));
  if (!largo || !request.body) return error(411, 'Archivo vacío o sin tamaño.');
  const m = nombre.match(/\.([A-Za-z0-9]{1,5})$/);
  const ext = m ? m[1].toLowerCase() : '';
  const base = nombre.replace(/\.[^.]*$/, '').trim();
  const sufijo = crypto.randomUUID().slice(0, 8);

  if (tipo === 'documento') {
    if (!TIPOS_DOC[ext]) return error(400, 'Tipo de archivo no permitido. Usa PDF, Word, Excel, PowerPoint, TXT, CSV, PNG o JPG.');
    if (largo > MAX_DOC) return error(413, 'El archivo supera los 25 MB.');
    const clave = `documentos/${sufijo}-${slug(base)}.${ext}`;
    await env.MEDIA.put(clave, request.body, { httpMetadata: { contentType: TIPOS_DOC[ext] } });
    await env.DB.batch([stmtAuditoria(env, usuario.id, 'crear', 'documento', clave, nombre)]);
    // Los documentos de Office también se convierten a PDF en la nube (documentos/<archivo>.pdf) para verlos fielmente.
    // Si no se puede iniciar, el visor usa el del navegador: no es un error de la subida.
    if (CONVERTIBLES_PDF.has(ext)) await dispararFlujo(env, 'convertir-documento.yml', { clave });
    return json({ archivo: `media/${clave}`, titulo: base || 'Documento' }, 201);
  }
  if (tipo === 'video') {
    if (ext !== 'mp4') return error(400, 'El video debe ser un archivo MP4.');
    if (largo > MAX_VIDEO) return error(413, 'El video supera los 100 MB que admite esta versión de prueba.');
    if (huella) {
      const repetido = await videoPorHuella(env, huella);
      if (repetido) return json({ ...repetido, repetido: true });
    }
    const nube = env.VIDEOS_URL ? 1 : 0;
    if (nube) {
      const { usado } = await env.DB.prepare(`SELECT COALESCE(SUM(bytes), 0) AS usado FROM videos WHERE en_nube = 1`).first();
      if (usado + largo > CUPO_VIDEOS_BYTES) {
        return error(507, 'Se alcanzó el cupo de almacenamiento gratuito para videos. Para subir otro hay que liberar espacio o ampliar el plan.');
      }
    }
    const id = `${slug(base)}-${sufijo}`;
    const titulo = (base || 'Video nuevo').slice(0, 200);
    await env.MEDIA.put(`entrada/${id}.mp4`, request.body, { httpMetadata: { contentType: 'video/mp4' } });
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO videos (id, titulo, estado, huella, en_nube, bytes) VALUES (?, ?, 'subido', ?, ?, ?)`).bind(id, titulo, huella || null, nube, largo),
      stmtAuditoria(env, usuario.id, 'crear', 'video', id, titulo),
    ]);
    return json({ id, titulo, estado: 'subido' }, 201);
  }
  return error(400, 'Tipo de archivo desconocido.');
}

// Sirve un documento de R2 (solo con sesión). Si no está en R2, cae a los archivos estáticos.
async function servirDocumento(request, env, ruta) {
  let clave;
  try { clave = decodeURIComponent(ruta.slice('/media/'.length)); } catch (e) { return error(400, 'Ruta inválida.'); }
  if (clave.includes('..')) return error(400, 'Ruta inválida.');
  const objeto = await env.MEDIA.get(clave);
  if (!objeto) return env.ASSETS.fetch(request);
  const cabeceras = new Headers({
    'content-type': objeto.httpMetadata?.contentType || 'application/octet-stream',
    'content-length': String(objeto.size),
    'content-disposition': 'inline',
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, max-age=300',
  });
  return new Response(request.method === 'HEAD' ? null : objeto.body, { headers: cabeceras });
}

// Descarta un video recién subido que no se guardó en ningún curso (el editor lo quitó o descartó los cambios).
async function descartarVideoSubido(env, usuario, id) {
  const v = await env.DB.prepare('SELECT id, titulo, estado FROM videos WHERE id = ?').bind(id).first();
  if (!v) return error(404, 'Video no encontrado.');
  if (v.estado !== 'subido') return error(409, 'Solo se pueden descartar videos que aún no se mandaron a convertir.');
  const enUso = await env.DB.prepare('SELECT curso_id FROM curso_videos WHERE video_id = ? UNION SELECT id FROM cursos WHERE video_id = ?').bind(id, id).first();
  if (enUso) return error(409, 'El video está asociado a un curso.');
  await env.MEDIA.delete(`entrada/${id}.mp4`);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM videos WHERE id = ?').bind(id),
    stmtAuditoria(env, usuario.id, 'borrar', 'video', id, v.titulo),
  ]);
  return json({ ok: true });
}

/* ---------- Progreso (resultados de las actividades) ---------- */
const ORIGENES_PROGRESO = new Set(['presentacion', 'detecta', 'simula']);
const RE_CLAVE_PROGRESO = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_RESULTADOS = 12;          // actividades por solicitud
const MAX_ENVIOS_HORA = 120;        // renglones por usuario y hora (freno ante un cliente desbocado)

// Compara sin importar mayúsculas, tildes ni signos (las opciones del Simula se barajan y se comparan por texto).
function normTexto(v) {
  return String(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function valorRespuesta(v) {
  if (Array.isArray(v)) return v.slice(0, 20).map(normTexto).sort().join('|');
  if (typeof v === 'string' || typeof v === 'number') return normTexto(v);
  return null;
}

// ¿La respuesta (ya normalizada con valorRespuesta) coincide con lo esperado? Misma regla que usa la calificación y los indicadores.
//  varias correctas: 'a|b|c' (ya normalizadas); rango de días: { min, max }; varias combinaciones: { cualquiera: ['a|b', 'c|d'] }
function acierta(esperado, val) {
  if (esperado && Array.isArray(esperado.cualquiera)) return esperado.cualquiera.includes(val);
  if (esperado && typeof esperado === 'object' && !Array.isArray(esperado)) {
    const n = Number(val);
    return Number.isInteger(n) && n >= esperado.min && n <= esperado.max;
  }
  return val === valorRespuesta(typeof esperado === 'string' && esperado.includes('|') ? esperado.split('|') : esperado);
}

// Texto legible de la respuesta correcta (solo para el panel de Indicadores, que ven editor y admin).
function textoClave(esperado) {
  if (esperado && Array.isArray(esperado.cualquiera)) return 'varias combinaciones válidas';
  if (esperado && typeof esperado === 'object' && !Array.isArray(esperado)) return `${esperado.min} a ${esperado.max}`;
  if (Array.isArray(esperado)) return esperado.join(', ');
  return String(esperado).split('|').join(', ');
}

// Reglas de los juegos que no se califican ítem por ítem (g.regla en claves.js). Devuelve { puntaje, guardadas } o null si
// lo recibido no tiene forma válida. Siempre se trabaja con los nombres de elementos que el servidor conoce.
//  - 'errores' (mapa, caza, detective): respuestas = { <elemento tocado>: 1 }. Hay que haber tocado todos los de la clave;
//    cada elemento tocado que no esté en la clave es un error. Con tolerancia (ver puntajeConTolerancia). Sin todos los aciertos, 0.
//  - 'pares' (memoria): respuestas = { <n>: [carta, carta] } en orden. Con todas las parejas halladas, puntaje completo (los
//    intentos fallidos se guardan en detalle pero no restan). Sin todas, 0.
//  - 'ahorcado': respuestas = { <palabra>: "letras en el orden en que se probaron" }. Se repite la partida: la palabra se
//    adivina si salen todas sus letras antes de acumular el máximo de errores.
// Tolerancia en los juegos de tocar elementos: el primer error no resta; desde el segundo cada uno resta un punto, y
// quien halló todos los aciertos nunca baja de la mitad del máximo (redondeada hacia arriba). Los navegadores repiten esta
// misma fórmula solo para mostrarla (presentaciones.js y no-me-caigo.js): si se cambia aquí, cambiarla allá.
function puntajeConTolerancia(max, errores) {
  return Math.max(Math.ceil(max / 2), max - Math.max(0, errores - 1));
}

function calificarRegla(g, resp) {
  const guardadas = {};
  if (g.regla === 'errores') {
    const claves = new Set(Object.keys(g.clave));
    const tocados = Object.keys(resp).slice(0, 60);
    let aciertos = 0, errores = 0;
    for (const k of tocados) {
      if (typeof k !== 'string' || k.length > 40) return null;
      guardadas[k] = 1;
      if (claves.has(k)) aciertos++; else errores++;
    }
    return { puntaje: aciertos === claves.size ? puntajeConTolerancia(g.max, errores) : 0, guardadas };
  }
  if (g.regla === 'pares') {
    const pares = new Set(Object.values(g.clave).map(valorRespuesta));
    const hallados = new Set();
    let fallos = 0;
    const intentos = Object.keys(resp).slice(0, 80);
    for (const k of intentos) {
      const par = resp[k];
      if (!Array.isArray(par) || par.length !== 2) return null;
      const val = valorRespuesta(par);
      if (val === null || val.length > 200) return null;
      guardadas[k] = par.map(String);
      if (pares.has(val)) hallados.add(val); else fallos++;
    }
    // Memorama: explorar es parte del juego, así que no se descuenta por intentos fallidos; completar las parejas da el puntaje total.
    return { puntaje: hallados.size === pares.size ? g.max : 0, guardadas };
  }
  if (g.regla === 'ahorcado') {
    let puntaje = 0;
    for (const [i, palabra] of Object.entries(g.clave)) {
      const letras = resp[i];
      if (letras === undefined) continue;
      if (typeof letras !== 'string' || letras.length > 40) return null;
      guardadas[i] = letras;
      const w = String(palabra).toUpperCase(), usadas = new Set();
      let errores = 0, listo = false;
      for (const ch of letras.toUpperCase()) {
        if (usadas.has(ch)) continue;
        usadas.add(ch);
        if (!w.includes(ch)) errores++;
        if ([...w].every((c) => usadas.has(c))) { listo = true; break; }
        if (errores >= (g.maxErrores || 6)) break;
      }
      if (listo) puntaje++;
    }
    return { puntaje, guardadas };
  }
  return null;
}

// POST /api/progreso { origen, clave, resultados: [...] }
// Cada llamada agrega un intento por actividad; nada se sobrescribe. La CLAVE de respuestas vive aquí (claves.js,
// generada desde la hoja de respuestas) y no se envía nunca al navegador:
//  - grupo en modo "servidor": el navegador manda lo que la persona eligió ({ actividad, respuestas: { <ítem>: <valor> } })
//    y el servidor calcula el puntaje. Un puntaje enviado por el navegador se ignora.
//  - grupo en modo "cliente" (juegos de mecánica propia aún sin pasar a respuestas): se acepta { actividad, puntaje }
//    pero el máximo lo fija el servidor y el puntaje no puede pasarlo.
// Una actividad o una presentación que no estén en la clave se rechazan.
async function guardarProgreso(request, env, usuario) {
  const d = await leerJson(request);
  if (!d || !ORIGENES_PROGRESO.has(d.origen) || typeof d.clave !== 'string' || !RE_CLAVE_PROGRESO.test(d.clave)
    || !Array.isArray(d.resultados) || d.resultados.length < 1 || d.resultados.length > MAX_RESULTADOS) {
    return error(400, 'Resultado inválido.');
  }
  const claves = CLAVES[d.origen + ':' + d.clave] || CLAVES_SBAR[d.origen + ':' + d.clave];
  if (!claves) return error(400, 'Actividad desconocida.');
  const filas = [], vistas = new Set();
  for (const r of d.resultados) {
    const g = r && typeof r.actividad === 'string' ? claves[r.actividad] : null;
    if (!g || vistas.has(r.actividad)) return error(400, 'Actividad desconocida.');
    vistas.add(r.actividad);
    let puntaje, detalle = null;
    if (g.modo === 'servidor') {
      const resp = r.respuestas;
      if (!resp || typeof resp !== 'object' || Array.isArray(resp)) return error(400, 'Faltan las respuestas.');
      puntaje = 0;
      const guardadas = {};
      if (g.regla) {
        // Juegos con errores o con varios pasos: el servidor repite la partida con lo que hizo la persona.
        const r2 = calificarRegla(g, resp);
        if (r2 === null) return error(400, 'Respuesta inválida.');
        puntaje = r2.puntaje; Object.assign(guardadas, r2.guardadas);
      } else for (const item of Object.keys(g.clave)) {
        const v = resp[item];
        if (v === undefined) continue;
        const val = valorRespuesta(v);
        if (val === null || val.length > 400) return error(400, 'Respuesta inválida.');
        guardadas[item] = Array.isArray(v) ? v.slice(0, 20).map(String) : String(v).slice(0, 200);
        if (acierta(g.clave[item], val)) puntaje++;
      }
      detalle = JSON.stringify(guardadas);
      if (detalle.length > 2000) detalle = detalle.slice(0, 2000);
    } else {
      if (!Number.isInteger(r.puntaje) || r.puntaje < 0 || r.puntaje > g.max) return error(400, 'Resultado inválido.');
      puntaje = r.puntaje;
      if (r.detalle !== undefined) { detalle = JSON.stringify(r.detalle); if (detalle.length > 2000) return error(400, 'Detalle demasiado largo.'); }
    }
    filas.push([r.actividad, puntaje, g.max, detalle]);
  }
  const reciente = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM progreso_intentos WHERE usuario_id = ? AND creado > datetime('now', '-1 hour')`, // SQLITE: datetime
  ).bind(usuario.id).first();
  if ((reciente?.n || 0) + filas.length > MAX_ENVIOS_HORA) return error(429, 'Demasiados resultados en poco tiempo.');
  await env.DB.batch(filas.map(([actividad, puntaje, max, detalle]) => env.DB.prepare(
    'INSERT INTO progreso_intentos (usuario_id, origen, clave, actividad, puntaje, puntaje_max, detalle) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(usuario.id, d.origen, d.clave, actividad, puntaje, max, detalle)));
  return json({ ok: true, guardados: filas.length, resultados: filas.map(([actividad, puntaje, max]) => ({ actividad, puntaje, max })) }, 201);
}

// Resumen por actividad: intentos, mejor, último y fecha del último. Sirve a la persona (lo suyo) y al admin (de una cédula).
async function resumenProgreso(env, usuarioId) {
  const { results } = await env.DB.prepare(
    `SELECT origen, clave, actividad, puntaje, puntaje_max, creado, id
       FROM progreso_intentos WHERE usuario_id = ? ORDER BY id`,
  ).bind(usuarioId).all();
  const mapa = new Map();
  for (const f of results) {
    const k = `${f.origen}|${f.clave}|${f.actividad}`;
    const a = mapa.get(k) || { origen: f.origen, clave: f.clave, actividad: f.actividad, max: f.puntaje_max, intentos: 0, mejor: 0, ultimo: 0, fecha: null };
    a.intentos++;
    a.mejor = Math.max(a.mejor, f.puntaje);
    a.ultimo = f.puntaje; a.max = f.puntaje_max; a.fecha = f.creado;
    mapa.set(k, a);
  }
  return [...mapa.values()];
}

// Cursos publicados que la persona tiene hoy: obligatorios, asignados a ella o a su grupo (igual que listarCursos).
// Editor y admin ven todos los publicados. El avance se calcula con esta lista al consultar; los resultados de un
// curso que se quitó siguen guardados pero no se devuelven como curso (se ocultan a la persona y a los admins).
async function cursosVigentes(env, u) {
  const { results } = u.rol === 'usuario'
    ? await env.DB.prepare(
      `SELECT id FROM cursos WHERE publicado = 1 AND (obligatorio = 1
         OR id IN (SELECT curso_id FROM curso_asignaciones WHERE usuario_id = ?)
         OR id IN (SELECT cg.curso_id FROM curso_grupos cg JOIN usuarios x ON x.grupo_id = cg.grupo_id WHERE x.id = ?))`,
    ).bind(u.id, u.id).all()
    : await env.DB.prepare('SELECT id FROM cursos WHERE publicado = 1').all();
  return results.map((c) => c.id);
}

// { cursos: [ids vigentes], resumen: [resultados por actividad] }
async function progresoDe(env, u) {
  const [cursos, resumen] = await Promise.all([cursosVigentes(env, u), resumenProgreso(env, u.id)]);
  return { cursos, resumen };
}

// GET /api/admin/progreso?cedula=… (editor y admin)
async function rutaProgresoAdmin(env, url) {
  const cedula = (url.searchParams.get('cedula') || '').trim().toLowerCase();
  if (!cadena(cedula, 64, 1)) return error(400, 'Falta la cédula.');
  const u = await env.DB.prepare('SELECT id, rol FROM usuarios WHERE usuario = ?').bind(cedula).first();
  if (!u) return error(404, 'Esa persona aún no tiene cuenta.');
  return json(await progresoDe(env, u));
}

/* ---------- Sellos de Detecta ----------
   GET  /api/sellos            → { sellos: [id de escenario, …] } los que la persona ya descargó.
   POST /api/sellos { escenario } → registra el sello (una vez). Exige un intento guardado de ese escenario; el nombre que
   lleva el sello lo escribe el navegador con el título del escenario, así que aquí solo se guarda quién lo descargó. */
async function misSellos(env, usuario) {
  const { results } = await env.DB.prepare('SELECT escenario FROM sellos WHERE usuario_id = ? ORDER BY creado').bind(usuario.id).all();
  return { sellos: results.map((f) => f.escenario) };
}

async function emitirSello(request, env, usuario) {
  const d = await leerJson(request);
  if (!d || typeof d.escenario !== 'string' || !RE_CLAVE_PROGRESO.test(d.escenario) || !CLAVES['detecta:' + d.escenario]) {
    return error(400, 'Escenario desconocido.');
  }
  const hecho = await env.DB.prepare(`SELECT 1 AS ok FROM progreso_intentos WHERE usuario_id = ? AND origen = 'detecta' AND clave = ? LIMIT 1`)
    .bind(usuario.id, d.escenario).first();
  if (!hecho) return error(403, 'Aún no has completado este escenario.');
  await env.DB.prepare('INSERT OR IGNORE INTO sellos (usuario_id, escenario) VALUES (?, ?)').bind(usuario.id, d.escenario).run();
  return json({ escenario: d.escenario });
}

/* ---------- Video introductorio ----------
   GET  /api/video-introduccion → { video: {id,titulo,master,poster} | null, visto: bool }  (con sesión)
        `video` es null mientras la fila `videos` con id 'introduccion' no exista o no esté 'listo': sin video no se exige nada.
   POST /api/video-introduccion → marca que la persona ya lo vio (una vez por cuenta, en cualquier equipo). */
const ID_VIDEO_INTRO = 'introduccion';

async function datosVideoIntroduccion(env, usuario) {
  const [v, visto] = await Promise.all([
    env.DB.prepare(`SELECT id, titulo, estado, en_nube FROM videos WHERE id = ?`).bind(ID_VIDEO_INTRO).first(),
    env.DB.prepare('SELECT 1 AS ok FROM video_introduccion_visto WHERE usuario_id = ?').bind(usuario.id).first(),
  ]);
  const f = v && v.estado === 'listo' ? formaVideo(v, env) : null;
  return { video: f && { id: f.id, titulo: f.titulo, master: f.master, poster: f.poster }, visto: !!visto };
}

async function marcarVideoIntroduccion(env, usuario) {
  await env.DB.prepare('INSERT OR IGNORE INTO video_introduccion_visto (usuario_id) VALUES (?)').bind(usuario.id).run();
  return json({ ok: true });
}

/* ---------- Certificados de aprobación ----------
   POST /api/certificados { curso }  (con sesión) → registra (o reutiliza) el certificado y devuelve los datos para armar el PDF.
   GET  /api/certificados/<codigo>   (público)    → datos para comprobar un certificado impreso (cédula parcial).
   El porcentaje lo recalcula el servidor con el mejor resultado de cada actividad (igual que el avance); el navegador solo dibuja el PDF.
   Un certificado exige: curso evaluable vigente para la persona, aprobado (80 % o más) y cédula en la lista del personal. */
const ALFABETO_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I/L para que se pueda leer y copiar sin confundir
const RE_CODIGO = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/;

function codigoCertificado() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  const c = [...b].map((x) => ALFABETO_CODIGO[x % ALFABETO_CODIGO.length]).join('');
  return c.slice(0, 4) + '-' + c.slice(4);
}
// 'YYYY-MM-DD HH:MM:SS' (UTC, como guarda D1) → 'YYYY-MM-DD' en hora de Colombia (UTC-5).
function fechaColombia(utc) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/.exec(utc || '');
  if (!m) return '';
  return new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] - 5, +m[5], +m[6])).toISOString().slice(0, 10);
}

// Porcentaje del curso de una persona: mejor resultado de cada actividad entre el máximo (igual que el avance).
async function porcentajeDeCurso(env, usuario, ev) {
  const { results } = await env.DB.prepare(
    `SELECT actividad, MAX(puntaje) AS mejor FROM progreso_intentos WHERE usuario_id = ? AND origen = 'presentacion' AND clave = ? GROUP BY actividad`,
  ).bind(usuario.id, ev.pres).all();
  let suma = 0;
  for (const f of results) if (ev.acts[f.actividad] !== undefined) suma += Math.min(f.mejor, ev.acts[f.actividad]);
  return Math.round(suma * 100 / ev.max);
}

async function emitirCertificado(request, env, usuario) {
  const d = await leerJson(request);
  if (!d || typeof d.curso !== 'string' || d.curso.length > 120) return error(400, 'Falta el curso.');
  const evaluables = await cursosEvaluables(env, request);
  const ev = evaluables[d.curso];
  if (!ev) return error(404, 'Ese curso no tiene evaluación.');
  if (!(await cursosVigentes(env, usuario)).includes(d.curso)) return error(403, 'Ese curso no está asignado a tu cuenta.');
  const persona = await env.DB.prepare('SELECT nombre, cedula FROM personas WHERE cedula = ?').bind(usuario.usuario).first();
  if (!persona) return error(403, 'Tu cuenta no está en la lista del personal; no se puede emitir el certificado.');

  const porcentaje = await porcentajeDeCurso(env, usuario, ev);
  if (porcentaje < UMBRAL_APROBADO) return error(403, 'Aún no has aprobado este curso.');

  // Antes del certificado se pide la encuesta de satisfacción de ese curso (una sola vez por persona y curso).
  const contesto = await env.DB.prepare('SELECT 1 AS ok FROM encuestas WHERE usuario_id = ? AND curso_id = ?').bind(usuario.id, d.curso).first();
  if (!contesto) return json({ error: 'Antes de descargar tu certificado, cuéntanos tu experiencia con el módulo.', encuesta: true, curso: ev.titulo }, 409);

  let cert = await env.DB.prepare(
    'SELECT codigo, nombre, cedula, curso_titulo, porcentaje, emitido FROM certificados WHERE usuario_id = ? AND curso_id = ? AND porcentaje = ? ORDER BY id DESC LIMIT 1',
  ).bind(usuario.id, d.curso, porcentaje).first();
  if (!cert) {
    for (let i = 0; i < 5 && !cert; i++) {
      const codigo = codigoCertificado();
      try {
        await env.DB.prepare(
          'INSERT INTO certificados (codigo, usuario_id, curso_id, nombre, cedula, curso_titulo, porcentaje) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind(codigo, usuario.id, d.curso, persona.nombre, persona.cedula, ev.titulo, porcentaje).run();
        cert = await env.DB.prepare('SELECT codigo, nombre, cedula, curso_titulo, porcentaje, emitido FROM certificados WHERE codigo = ?').bind(codigo).first();
      } catch (e) { if (!/UNIQUE/i.test(String(e))) throw e; } // código repetido (casi imposible): se prueba otro
    }
    if (!cert) return error(500, 'No se pudo emitir el certificado.');
    await auditar(env, usuario.id, 'certificado_emitido', 'certificado', cert.codigo, d.curso + ' ' + porcentaje + '%');
  }
  return json({ codigo: cert.codigo, nombre: cert.nombre, cedula: cert.cedula, curso: cert.curso_titulo, porcentaje: cert.porcentaje, fecha: fechaColombia(cert.emitido) });
}

/* ---------- Encuesta de satisfacción del curso (anónima) ----------
   POST /api/encuestas { curso, respuestas: { p1: n, p2..p6: [n], p7?: texto, p8?: texto } }  (con sesión, curso aprobado)
        Guarda la respuesta con quién la dio (usuario_id y hora, solo por contingencia). Una por persona y curso.
        Las rutas de admin/editor NUNCA devuelven usuario_id ni hora: la revisión es anónima.
   GET  /api/admin/encuestas?curso=&ver=p7|p8&antes=<id>&exportar=1  (editor y admin) → resumen, comentarios o todas las filas.
   Las preguntas y opciones viven en app-plataforma/encuesta/preguntas.json; las respuestas guardan índices de opción. */
let cachePreguntasEncuesta = null;
async function preguntasEncuesta(env, request) {
  if (cachePreguntasEncuesta) return cachePreguntasEncuesta;
  const r = await env.ASSETS.fetch(new Request(new URL('/encuesta/preguntas.json', request.url)));
  if (!r.ok) throw new Error('preguntas.json ' + r.status);
  cachePreguntasEncuesta = await r.json();
  return cachePreguntasEncuesta;
}

async function guardarEncuesta(request, env, usuario) {
  const d = await leerJson(request);
  if (!d || typeof d.curso !== 'string' || d.curso.length > 120 || !d.respuestas || typeof d.respuestas !== 'object') return error(400, 'Faltan datos de la encuesta.');
  const ev = (await cursosEvaluables(env, request))[d.curso];
  if (!ev) return error(404, 'Ese curso no tiene evaluación.');
  if (!(await cursosVigentes(env, usuario)).includes(d.curso)) return error(403, 'Ese curso no está asignado a tu cuenta.');
  if ((await porcentajeDeCurso(env, usuario, ev)) < UMBRAL_APROBADO) return error(403, 'Aún no has aprobado este curso.');

  const valores = {};
  for (const p of (await preguntasEncuesta(env, request)).preguntas) {
    const v = d.respuestas[p.id];
    if (p.tipo === 'unica') {
      if (!Number.isInteger(v) || v < 0 || v >= p.opciones.length) return error(400, 'Responde todas las preguntas de selección.');
      valores[p.id] = v;
    } else if (p.tipo === 'multiple') {
      if (!Array.isArray(v) || !v.length || v.length > p.opciones.length) return error(400, 'Responde todas las preguntas de selección.');
      const set = [...new Set(v)];
      if (!set.every((i) => Number.isInteger(i) && i >= 0 && i < p.opciones.length)) return error(400, 'Respuesta no válida.');
      valores[p.id] = JSON.stringify(set.sort((a, b) => a - b));
    } else {
      const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 1000) : '';
      if (!t) return error(400, 'Responde también las preguntas abiertas.');
      valores[p.id] = t;
    }
  }
  // Una sola respuesta por persona y curso (clave única); si ya contestó, no se duplica.
  await env.DB.prepare(`INSERT OR IGNORE INTO encuestas (usuario_id, curso_id, p1, p2, p3, p4, p5, p6, p7, p8) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(usuario.id, d.curso, valores.p1, valores.p2, valores.p3, valores.p4, valores.p5, valores.p6, valores.p7, valores.p8).run();
  return json({ ok: true });
}

const COMENTARIOS_POR_PAGINA = 30;
async function rutaEncuestasAdmin(env, request, url) {
  const evaluables = await cursosEvaluables(env, request);
  const pregs = (await preguntasEncuesta(env, request)).preguntas;
  const titulo = (id) => evaluables[id]?.titulo || id;
  const curso = (url.searchParams.get('curso') || '').trim().slice(0, 120);
  const donde = curso ? 'WHERE curso_id = ?' : '';
  const b = curso ? [curso] : [];

  // Todas las respuestas (para descargar).
  if (url.searchParams.get('exportar')) {
    const { results } = await env.DB.prepare(`SELECT curso_id, fecha, p1, p2, p3, p4, p5, p6, p7, p8 FROM encuestas ${donde} ORDER BY id DESC LIMIT 20000`).bind(...b).all();
    return json({ filas: results.map((f) => ({ ...f, curso: titulo(f.curso_id) })) });
  }
  // Una página de comentarios de una pregunta abierta, de la más nueva a la más vieja.
  const ver = url.searchParams.get('ver');
  if (ver === 'p7' || ver === 'p8') {
    const antes = Number.parseInt(url.searchParams.get('antes') || '', 10);
    const cond = [`${ver} IS NOT NULL`]; const bb = [];
    if (curso) { cond.push('curso_id = ?'); bb.push(curso); }
    if (Number.isInteger(antes) && antes > 0) { cond.push('id < ?'); bb.push(antes); }
    const { results } = await env.DB.prepare(`SELECT id, curso_id, fecha, ${ver} AS texto FROM encuestas WHERE ${cond.join(' AND ')} ORDER BY id DESC LIMIT ${COMENTARIOS_POR_PAGINA + 1}`).bind(...bb).all();
    return json({ comentarios: results.slice(0, COMENTARIOS_POR_PAGINA).map((f) => ({ id: f.id, curso: titulo(f.curso_id), fecha: f.fecha, texto: f.texto })), hayMas: results.length > COMENTARIOS_POR_PAGINA });
  }

  // Resumen: respuestas por módulo, conteo de cada opción y la primera página de comentarios.
  const [porCurso, filas, c7, c8] = await Promise.all([
    env.DB.prepare('SELECT curso_id, COUNT(*) AS n FROM encuestas GROUP BY curso_id').all(),
    env.DB.prepare(`SELECT p1, p2, p3, p4, p5, p6 FROM encuestas ${donde}`).bind(...b).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM encuestas ${donde ? donde + ' AND' : 'WHERE'} p7 IS NOT NULL`).bind(...b).first(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM encuestas ${donde ? donde + ' AND' : 'WHERE'} p8 IS NOT NULL`).bind(...b).first(),
  ]);
  const conteos = {};
  for (const p of pregs) if (p.tipo !== 'abierta') conteos[p.id] = new Array(p.opciones.length).fill(0);
  for (const f of filas.results) {
    conteos.p1[f.p1] = (conteos.p1[f.p1] || 0) + 1;
    for (const id of ['p2', 'p3', 'p4', 'p5', 'p6']) {
      let lista = [];
      try { lista = JSON.parse(f[id]); } catch { /* fila dañada: se ignora */ }
      for (const i of lista) if (conteos[id][i] !== undefined) conteos[id][i]++;
    }
  }
  const primera = async (col) => {
    const { results } = await env.DB.prepare(`SELECT id, curso_id, fecha, ${col} AS texto FROM encuestas ${donde ? donde + ' AND' : 'WHERE'} ${col} IS NOT NULL ORDER BY id DESC LIMIT ${COMENTARIOS_POR_PAGINA + 1}`).bind(...b).all();
    return { lista: results.slice(0, COMENTARIOS_POR_PAGINA).map((f) => ({ id: f.id, curso: titulo(f.curso_id), fecha: f.fecha, texto: f.texto })), hayMas: results.length > COMENTARIOS_POR_PAGINA };
  };
  const [m7, m8] = await Promise.all([primera('p7'), primera('p8')]);
  const nPor = Object.fromEntries(porCurso.results.map((f) => [f.curso_id, f.n]));
  return json({
    total: filas.results.length,
    modulos: Object.entries(evaluables).map(([id, v]) => ({ id, titulo: v.titulo, respuestas: nPor[id] || 0 })),
    conteos,
    comentarios: { p7: { total: c7.n, ...m7 }, p8: { total: c8.n, ...m8 } },
  });
}

async function verificarCertificado(request, env, codigo) {
  if (await demasiadasConsultas(request, env, 'certificado_consulta')) return error(429, 'Demasiadas consultas. Intenta más tarde.');
  const c = RE_CODIGO.test(codigo)
    ? await env.DB.prepare('SELECT codigo, nombre, cedula, curso_titulo, porcentaje, emitido FROM certificados WHERE codigo = ?').bind(codigo).first()
    : null;
  if (!c) return error(404, 'No existe un certificado con ese código.');
  return json({ codigo: c.codigo, nombre: c.nombre, cedula: '•••' + c.cedula.slice(-4), curso: c.curso_titulo, porcentaje: c.porcentaje, fecha: fechaColombia(c.emitido) });
}

/* ---------- Indicadores (editor y admin) ----------
   GET /api/admin/indicadores?area=&proceso=&entidad=&curso=
   Todo se calcula aquí, con las mismas reglas del avance de cada persona (progresoDe / progreso.js):
   - Se miden las cuentas activas de personas reales (con cédula en la lista del personal), de cualquier rol; las cuentas del sistema (admin_*) y de prueba sin cédula no cuentan; cada una con sus cursos vigentes (obligatorios, propios o de su grupo).
   - Solo cuentan los cursos con puntaje (los que tienen clave en claves.js). Un curso se aprueba con 80 % o más
     (suma del mejor resultado de cada actividad entre el máximo de la presentación). Detecta y Simula no cuentan.
   - «Actividades con más fallos»: acierto del PRIMER intento de cada persona, mínimo MUESTRA_FALLOS personas por actividad. */
const UMBRAL_APROBADO = 80;
const MUESTRA_FALLOS = 3;
let cacheCursosEvaluables = null;

// { <curso_id>: { pres, titulo, max, acts: { <actividad>: max } } } desde el catálogo de presentaciones y la clave.
async function cursosEvaluables(env, request) {
  if (cacheCursosEvaluables) return cacheCursosEvaluables;
  const r = await env.ASSETS.fetch(new Request(new URL('/presentaciones/catalogo.json', request.url)));
  if (!r.ok) throw new Error('catalogo.json ' + r.status);
  const mapa = {};
  for (const p of await r.json()) {
    const g = CLAVES['presentacion:' + p.id];
    if (!g || !p.curso) continue;
    const acts = {};
    let max = 0;
    for (const [a, v] of Object.entries(g)) { acts[a] = v.max; max += v.max; }
    if (max > 0) mapa[p.curso] = { pres: p.id, titulo: p.titulo, max, acts };
  }
  cacheCursosEvaluables = mapa;
  return mapa;
}

async function rutaIndicadores(env, request, url) {
  const eval_ = await cursosEvaluables(env, request);
  const q = (k) => (url.searchParams.get(k) || '').trim().slice(0, 120);
  const filtros = { area: q('area'), proceso: q('proceso'), entidad: q('entidad') };
  const cursoFiltro = eval_[q('curso')] ? q('curso') : '';

  // Condición común (usuarios medidos y filtros de la persona), con sus valores.
  let dondeU = "pe.cedula IS NOT NULL AND u.activo = 1"; // personas reales (con cédula en la lista del personal), sea cual sea su rol
  const bindsU = [];
  for (const [k, v] of Object.entries(filtros)) if (v) { dondeU += ` AND pe.${k} = ?`; bindsU.push(v); }

  const [usuarios, opciones, cursos, asig, grupos, intentos, primeros, fallos, temasGrupo, respuestas, nombresGrupo] = await Promise.all([
    env.DB.prepare(`SELECT u.id, u.grupo_id FROM usuarios u LEFT JOIN personas pe ON pe.cedula = u.usuario WHERE ${dondeU}`).bind(...bindsU).all(),
    env.DB.prepare(`SELECT pe.area, pe.proceso, pe.entidad FROM usuarios u JOIN personas pe ON pe.cedula = u.usuario
                     WHERE u.activo = 1 GROUP BY pe.area, pe.proceso, pe.entidad`).all(),
    env.DB.prepare('SELECT id, obligatorio FROM cursos WHERE publicado = 1').all(),
    env.DB.prepare('SELECT usuario_id, curso_id FROM curso_asignaciones').all(),
    env.DB.prepare('SELECT curso_id, grupo_id FROM curso_grupos').all(),
    env.DB.prepare(`SELECT pi.usuario_id, pi.clave, pi.actividad, MAX(pi.puntaje) AS mejor, COUNT(*) AS n
                      FROM progreso_intentos pi JOIN usuarios u ON u.id = pi.usuario_id LEFT JOIN personas pe ON pe.cedula = u.usuario
                     WHERE pi.origen = 'presentacion' AND ${dondeU} GROUP BY pi.usuario_id, pi.clave, pi.actividad`).bind(...bindsU).all(),
    // Primer intento de cada persona en cada actividad (base del refuerzo histórico: no cambia aunque después mejore).
    env.DB.prepare(`SELECT pi.usuario_id, pi.clave, pi.actividad, pi.puntaje
                      FROM progreso_intentos pi JOIN usuarios u ON u.id = pi.usuario_id LEFT JOIN personas pe ON pe.cedula = u.usuario
                     WHERE pi.origen = 'presentacion' AND ${dondeU}
                       AND pi.id IN (SELECT MIN(id) FROM progreso_intentos WHERE origen = 'presentacion' GROUP BY usuario_id, clave, actividad)`).bind(...bindsU).all(),
    // Detecta y Simula (las presentaciones se analizan en «temas»); con un módulo elegido no aplica.
    cursoFiltro ? Promise.resolve({ results: [] }) : env.DB.prepare(`SELECT pi.origen, pi.clave, pi.actividad, COUNT(*) AS n, SUM(pi.puntaje) AS p, SUM(pi.puntaje_max) AS m
                      FROM progreso_intentos pi JOIN usuarios u ON u.id = pi.usuario_id LEFT JOIN personas pe ON pe.cedula = u.usuario
                     WHERE ${dondeU} AND pi.origen <> 'presentacion'
                       AND pi.id IN (SELECT MIN(id) FROM progreso_intentos GROUP BY usuario_id, origen, clave, actividad)
                     GROUP BY pi.origen, pi.clave, pi.actividad HAVING COUNT(*) >= ${MUESTRA_FALLOS} AND SUM(pi.puntaje_max) > 0
                     ORDER BY 1.0 * SUM(pi.puntaje) / SUM(pi.puntaje_max) ASC, COUNT(*) DESC LIMIT 10`)
      .bind(...bindsU).all(),
    // Temas por reforzar: primer intento de cada persona en cada actividad de una presentación, por grupo.
    env.DB.prepare(`SELECT pi.clave, pi.actividad, u.grupo_id, COUNT(*) AS n,
                           SUM(CASE WHEN pi.puntaje * 100.0 < 79.5 * pi.puntaje_max THEN 1 ELSE 0 END) AS f,
                           SUM(pi.puntaje) AS p, SUM(pi.puntaje_max) AS m
                      FROM progreso_intentos pi JOIN usuarios u ON u.id = pi.usuario_id LEFT JOIN personas pe ON pe.cedula = u.usuario
                     WHERE pi.origen = 'presentacion' AND pi.puntaje_max > 0 AND ${dondeU}
                       AND pi.id IN (SELECT MIN(id) FROM progreso_intentos WHERE origen = 'presentacion' GROUP BY usuario_id, clave, actividad)
                     GROUP BY pi.clave, pi.actividad, u.grupo_id`).bind(...bindsU).all(),
    // Respuestas del primer intento, ya agrupadas por pregunta y respuesta (nunca se traen los detalles uno a uno).
    // El CASE evita que un detalle cortado (más de 2000 caracteres) rompa json_each.
    env.DB.prepare(`SELECT pi.clave, pi.actividad, je.key AS item, je.type AS tipo, je.value AS resp, COUNT(*) AS n
                      FROM progreso_intentos pi JOIN usuarios u ON u.id = pi.usuario_id LEFT JOIN personas pe ON pe.cedula = u.usuario
                      JOIN json_each(CASE WHEN json_valid(pi.detalle) THEN pi.detalle ELSE '{}' END) je
                     WHERE pi.origen = 'presentacion' AND ${dondeU}
                       AND pi.id IN (SELECT MIN(id) FROM progreso_intentos WHERE origen = 'presentacion' GROUP BY usuario_id, clave, actividad)
                     GROUP BY pi.clave, pi.actividad, je.key, je.type, je.value`).bind(...bindsU).all(),
    env.DB.prepare('SELECT id, nombre FROM grupos').all(),
  ]);

  // Cursos vigentes por persona (solo los evaluables y publicados).
  const publicados = new Map(cursos.results.map((c) => [c.id, c.obligatorio === 1]));
  const obligatorios = [...publicados].filter(([id, ob]) => ob && eval_[id]).map(([id]) => id);
  const porUsuario = new Map(), porGrupo = new Map();
  for (const a of asig.results) (porUsuario.get(a.usuario_id) || porUsuario.set(a.usuario_id, []).get(a.usuario_id)).push(a.curso_id);
  for (const g of grupos.results) (porGrupo.get(g.grupo_id) || porGrupo.set(g.grupo_id, []).get(g.grupo_id)).push(g.curso_id);
  // Mejor resultado por persona y presentación (la suma del mejor de cada actividad, topada en su máximo).
  const mejor = new Map(), veces = new Map();
  for (const f of intentos.results) {
    const act = CLAVES['presentacion:' + f.clave]?.[f.actividad];
    if (!act) continue;
    const k = f.usuario_id + '|' + f.clave;
    mejor.set(k, (mejor.get(k) || 0) + Math.min(f.mejor, act.max));
    veces.set(k, Math.max(veces.get(k) || 0, f.n));
  }

  // Primer resultado por persona y presentación: suma del primer intento de cada actividad; solo cuenta si ya hizo TODAS.
  const primero = new Map(), hechas = new Map();
  for (const f of primeros.results) {
    const act = CLAVES['presentacion:' + f.clave]?.[f.actividad];
    if (!act) continue;
    const k = f.usuario_id + '|' + f.clave;
    primero.set(k, (primero.get(k) || 0) + Math.min(f.puntaje, act.max));
    hechas.set(k, (hechas.get(k) || 0) + 1);
  }

  const modulos = {};
  for (const [id, c] of Object.entries(eval_)) if (publicados.has(id) && (!cursoFiltro || cursoFiltro === id)) {
    modulos[id] = { curso: id, titulo: c.titulo, asignados: 0, aprobados: 0, presentados: 0, sumaPct: 0, primeros: 0, bajoPrimero: 0 };
  }
  const t = { aprobadas: 0, enCurso: 0, sinIniciar: 0, alto: 0, medio: 0, bajo: 0, sumaPct: 0, presentadas: 0, conCursos: 0, cumplen: 0, reforzar: 0, primeros: 0, bajoPrimero: 0 };
  for (const u of usuarios.results) {
    const ids = new Set([...obligatorios, ...(porUsuario.get(u.id) || []), ...(porGrupo.get(u.grupo_id) || [])]);
    let tiene = 0, todos = true, reforzar = false;
    for (const id of ids) {
      const m = modulos[id];
      if (!m) continue;
      const c = eval_[id], k = u.id + '|' + c.pres;
      const pct = Math.round((mejor.get(k) || 0) * 100 / c.max), presentado = (veces.get(k) || 0) > 0;
      tiene++; m.asignados++;
      if (pct >= UMBRAL_APROBADO) { t.aprobadas++; m.aprobados++; } else { todos = false; if (presentado) t.enCurso++; else t.sinIniciar++; }
      // Refuerzo histórico: su PRIMER resultado completo en este curso fue bajo el umbral (aunque luego haya aprobado).
      if (hechas.get(k) === Object.keys(c.acts).length) {
        m.primeros++; t.primeros++;
        if (Math.round(primero.get(k) * 100 / c.max) < UMBRAL_APROBADO) { m.bajoPrimero++; t.bajoPrimero++; reforzar = true; }
      }
      if (presentado) {
        m.presentados++; m.sumaPct += pct; t.presentadas++; t.sumaPct += pct;
        if (pct >= UMBRAL_APROBADO) t.alto++; else if (pct >= 50) t.medio++; else t.bajo++;
      }
    }
    if (tiene) { t.conCursos++; if (todos) t.cumplen++; if (reforzar) t.reforzar++; }
  }
  // Temas por reforzar: cada actividad de cada módulo, con su % de personas que no llegó a 80 % en el primer intento,
  // las preguntas más falladas y los grupos donde más se falla. Solo con muestra mínima (MUESTRA_FALLOS personas).
  const presDeModulo = new Set(Object.keys(modulos).map((id) => eval_[id].pres));
  const nombreGrupo = new Map(nombresGrupo.results.map((g) => [g.id, g.nombre]));
  const titulos = Object.fromEntries(Object.values(eval_).map((c) => [c.pres, c.titulo]));
  const temasMapa = new Map();
  for (const r of temasGrupo.results) {
    if (!presDeModulo.has(r.clave) || !CLAVES['presentacion:' + r.clave]?.[r.actividad]) continue;
    const k = r.clave + '|' + r.actividad;
    const t = temasMapa.get(k) || temasMapa.set(k, { clave: r.clave, actividad: r.actividad, n: 0, f: 0, p: 0, m: 0, grupos: [], preguntas: new Map() }).get(k);
    t.n += r.n; t.f += r.f; t.p += r.p; t.m += r.m;
    if (r.grupo_id != null && nombreGrupo.has(r.grupo_id)) t.grupos.push({ grupo: nombreGrupo.get(r.grupo_id), n: r.n, f: r.f });
  }
  for (const r of respuestas.results) {
    const t = temasMapa.get(r.clave + '|' + r.actividad);
    const g = CLAVES['presentacion:' + r.clave]?.[r.actividad];
    if (!t || !g || g.regla || g.modo !== 'servidor' || !g.clave || !(r.item in g.clave)) continue;
    let crudo = r.resp;
    if (r.tipo === 'array') { try { crudo = JSON.parse(r.resp); } catch { continue; } }
    const val = valorRespuesta(crudo);
    if (val === null) continue;
    const q = t.preguntas.get(r.item) || t.preguntas.set(r.item, { item: r.item, n: 0, mal: 0, malas: new Map() }).get(r.item);
    q.n += r.n;
    if (!acierta(g.clave[r.item], val)) {
      q.mal += r.n;
      const txt = Array.isArray(crudo) ? crudo.join(', ') : String(crudo);
      q.malas.set(txt, (q.malas.get(txt) || 0) + r.n);
    }
  }
  const temas = [...temasMapa.values()].filter((t) => t.n >= MUESTRA_FALLOS && t.f > 0)
    .sort((a, b) => b.f / b.n - a.f / a.n || b.n - a.n).slice(0, 12)
    .map((t) => {
      const g = CLAVES['presentacion:' + t.clave][t.actividad];
      return {
        origen: 'presentacion', clave: t.clave, actividad: t.actividad, titulo: titulos[t.clave] || t.clave,
        personas: t.n, pctFallo: Math.round(t.f * 100 / t.n), acierto: Math.round(t.p * 100 / t.m),
        preguntas: [...t.preguntas.values()].filter((q) => q.n >= MUESTRA_FALLOS && q.mal > 0)
          .sort((a, b) => b.mal / b.n - a.mal / a.n || b.n - a.n).slice(0, 3)
          .map((q) => {
            const [mas, veces] = [...q.malas.entries()].sort((a, b) => b[1] - a[1])[0];
            return { item: q.item, personas: q.n, pctFallo: Math.round(q.mal * 100 / q.n), correcta: textoClave(g.clave[q.item]), masMarcada: mas, pctMasMarcada: Math.round(veces * 100 / q.n) };
          }),
        grupos: t.grupos.filter((x) => x.n >= MUESTRA_FALLOS && x.f > 0).sort((a, b) => b.f / b.n - a.f / a.n || b.n - a.n).slice(0, 3)
          .map((x) => ({ grupo: x.grupo, personas: x.n, pctFallo: Math.round(x.f * 100 / x.n) })),
      };
    });
  const pc = (a, b) => (b ? Math.round(a * 100 / b) : null);
  const media = (suma, n) => (n ? Math.round(suma / n) : null);
  const lista = (i) => [...new Set(opciones.results.map((o) => o[i]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  return json({
    umbral: UMBRAL_APROBADO, muestraFallos: MUESTRA_FALLOS,
    filtros: { area: lista('area'), proceso: lista('proceso'), entidad: lista('entidad'),
      curso: Object.entries(eval_).filter(([id]) => publicados.has(id)).map(([id, c]) => ({ id, titulo: c.titulo })) },
    aplicado: { ...filtros, curso: cursoFiltro },
    personas: usuarios.results.length, personasConCursos: t.conCursos,
    cumplen: t.cumplen, cumplimiento: pc(t.cumplen, t.conCursos),
    promedio: media(t.sumaPct, t.presentadas), presentadas: t.presentadas,
    pendientes: t.enCurso + t.sinIniciar, reforzarPersonas: t.reforzar, reforzarCursos: Object.values(modulos).filter((m) => m.bajoPrimero > 0).length,
    primerIntento: pc(t.primeros - t.bajoPrimero, t.primeros), primerosCompletos: t.primeros, aprobaronPrimero: t.primeros - t.bajoPrimero, asignaciones: t.aprobadas + t.enCurso + t.sinIniciar,
    estado: { aprobadas: t.aprobadas, enCurso: t.enCurso, sinIniciar: t.sinIniciar },
    distribucion: { alto: t.alto, medio: t.medio, bajo: t.bajo },
    modulos: Object.values(modulos).map((m) => ({ curso: m.curso, titulo: m.titulo, asignados: m.asignados, aprobados: m.aprobados,
      presentados: m.presentados, pctAprobados: pc(m.aprobados, m.asignados), promedio: media(m.sumaPct, m.presentados),
      primeros: m.primeros, bajoPrimero: m.bajoPrimero, pctBajoPrimero: pc(m.bajoPrimero, m.primeros) })),
    temas,
    fallos: fallos.results.map((f) => ({ origen: f.origen, clave: f.clave, actividad: f.actividad, personas: f.n, acierto: Math.round(f.p * 100 / f.m) })),
  });
}

/* ---------- Anuncios ----------
   Con sesión (cualquier rol):
     GET  /api/anuncios         → anuncios vigentes para esta persona que aún no ha cerrado (también viajan en /api/inicio)
     POST /api/anuncios/cerrar  { ids: [..] } → marca como cerrados los anuncios que la persona ya vio
   Editores y admin:
     GET /api/admin/anuncios · POST /api/admin/anuncios · PUT /api/admin/anuncios/<id> · DELETE /api/admin/anuncios/<id>
     PUT /api/admin/anuncios/orden { ids: [..] }
   Vigente = activo, dentro de sus fechas (hora de Colombia, reloj del servidor) y, si tiene grupos, la persona pertenece a uno. */
const TIPOS_ANUNCIO = ['info', 'novedad', 'mantenimiento', 'importante'];
const FORMATOS_ANUNCIO = ['ventana', 'banner'];
const RE_FECHA_ANUNCIO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const AHORA_CO = "strftime('%Y-%m-%dT%H:%M', 'now', '-5 hours')"; // SQLITE: strftime
const MAX_ANUNCIOS_VIGENTES = 20;

const formaAnuncio = (a) => ({
  id: a.id, titulo: a.titulo, titulo_html: a.titulo_html || null, cuerpo: a.cuerpo, tipo: a.tipo, formato: a.formato, cerrable: a.formato === 'ventana' || a.cerrable === 1,
  boton: a.boton_texto && a.boton_enlace ? { texto: a.boton_texto, enlace: a.boton_enlace } : null,
});

async function anunciosVigentes(env, usuario) {
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.titulo, a.titulo_html, a.cuerpo, a.tipo, a.formato, a.cerrable, a.boton_texto, a.boton_enlace
       FROM anuncios a
      WHERE a.activo = 1
        AND (a.desde IS NULL OR a.desde <= ${AHORA_CO})
        AND (a.hasta IS NULL OR a.hasta > ${AHORA_CO})
        AND (NOT EXISTS (SELECT 1 FROM anuncio_grupos ag WHERE ag.anuncio_id = a.id)
             OR EXISTS (SELECT 1 FROM anuncio_grupos ag JOIN usuarios u ON u.grupo_id = ag.grupo_id WHERE ag.anuncio_id = a.id AND u.id = ?))
        AND NOT EXISTS (SELECT 1 FROM anuncios_vistos v WHERE v.anuncio_id = a.id AND v.usuario_id = ?)
      ORDER BY a.orden, a.id
      LIMIT ${MAX_ANUNCIOS_VIGENTES}`,
  ).bind(usuario.id, usuario.id).all();
  return results.map(formaAnuncio);
}

async function cerrarAnuncios(request, env, usuario) {
  const d = await leerJson(request);
  if (!d || !Array.isArray(d.ids) || d.ids.length > MAX_ANUNCIOS_VIGENTES || d.ids.some((x) => !Number.isInteger(x))) return error(400, 'Lista inválida.');
  const ids = [...new Set(d.ids)];
  if (ids.length) {
    await env.DB.batch(ids.map((id) => env.DB.prepare(
      `INSERT OR IGNORE INTO anuncios_vistos (anuncio_id, usuario_id)
       SELECT id, ? FROM anuncios WHERE id = ? AND (formato = 'ventana' OR cerrable = 1)`,
    ).bind(usuario.id, id)));
  }
  return json({ ok: true });
}

// Valida y limpia el cuerpo de un anuncio. Devuelve { error } o { datos, grupos }.
async function leerAnuncio(env, d) {
  if (!d || typeof d !== 'object') return { error: 'Datos inválidos.' };
  // El título admite formato en línea (negrita, color, tamaño, tipo de letra…), nunca imágenes ni bloques.
  const escapar = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const crudo = typeof d.titulo_html === 'string' && d.titulo_html.trim() ? d.titulo_html : typeof d.titulo === 'string' ? escapar(d.titulo) : '';
  if (crudo.length > 4000) return { error: 'El título es demasiado largo.' };
  const tituloHtml = (await limpiarHtml(crudo, true)).replace(/<\/?(img|h2|h3|blockquote|hr|p|div|ul|ol|li)\b[^>]*>/gi, '').trim();
  const titulo = tituloHtml.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  if (!titulo || titulo.length > 120) return { error: 'El título es obligatorio (máximo 120 caracteres).' };
  const cuerpo = typeof d.cuerpo === 'string' ? await limpiarHtml(d.cuerpo, true) : '';
  if (!cuerpo.replace(/<(?!img\b)[^>]*>|&nbsp;|\s/gi, '')) return { error: 'Escribe el mensaje del anuncio.' };
  if (cuerpo.length > 30000) return { error: 'El mensaje es demasiado largo.' };
  if (!TIPOS_ANUNCIO.includes(d.tipo)) return { error: 'Tipo de anuncio inválido.' };
  if (!FORMATOS_ANUNCIO.includes(d.formato)) return { error: 'Formato inválido.' };
  const texto = typeof d.boton_texto === 'string' ? d.boton_texto.trim() : '';
  const enlace = typeof d.boton_enlace === 'string' ? d.boton_enlace.trim() : '';
  if ((texto && !enlace) || (!texto && enlace)) return { error: 'El botón necesita texto y dirección, o ninguno de los dos.' };
  if (texto.length > 40) return { error: 'El texto del botón admite hasta 40 caracteres.' };
  if (enlace && (enlace.length > 500 || !ENLACE_PERMITIDO.test(enlace))) return { error: 'La dirección del botón no es válida. Usa https://…, #seccion o un correo.' };
  const fecha = (v) => (v === '' || v == null ? null : v);
  const desde = fecha(d.desde), hasta = fecha(d.hasta);
  if ((desde && !RE_FECHA_ANUNCIO.test(desde)) || (hasta && !RE_FECHA_ANUNCIO.test(hasta))) return { error: 'Fecha inválida.' };
  if (!desde || !hasta) return { error: 'Indica la fecha y hora de inicio y de fin.' };
  if (hasta <= desde) return { error: 'La fecha final debe ser posterior a la inicial.' };
  const grupos = Array.isArray(d.grupos) ? [...new Set(d.grupos)] : [];
  if (grupos.length > 100 || grupos.some((x) => !Number.isInteger(x))) return { error: 'Lista de grupos inválida.' };
  if (grupos.length) {
    const validos = new Set((await env.DB.prepare('SELECT id FROM grupos').all()).results.map((g) => g.id));
    if (grupos.some((g) => !validos.has(g))) return { error: 'Uno de los grupos no existe.' };
  }
  return {
    grupos,
    datos: {
      titulo, titulo_html: /<[a-z]/i.test(tituloHtml) ? tituloHtml : null, cuerpo, tipo: d.tipo, formato: d.formato,
      cerrable: d.formato === 'ventana' || d.cerrable !== false ? 1 : 0,
      boton_texto: texto || null, boton_enlace: enlace || null, desde, hasta, activo: d.activo === false ? 0 : 1,
    },
  };
}

function estadoAnuncio(a, ahora) {
  if (!a.activo) return 'pausado';
  if (a.desde && a.desde > ahora) return 'programado';
  if (a.hasta && a.hasta <= ahora) return 'vencido';
  return 'vigente';
}

async function rutasAnuncios(request, env, usuario, partes) {
  const metodo = request.method;
  if (partes.length === 0 && metodo === 'GET') {
    const [lista, grupos, nombres] = await env.DB.batch([
      env.DB.prepare(`SELECT *, ${AHORA_CO} AS ahora FROM anuncios ORDER BY orden, id`),
      env.DB.prepare('SELECT anuncio_id, grupo_id FROM anuncio_grupos'),
      env.DB.prepare('SELECT id, nombre FROM grupos ORDER BY orden, id'),
    ]);
    const porAnuncio = new Map();
    for (const g of grupos.results) (porAnuncio.get(g.anuncio_id) || porAnuncio.set(g.anuncio_id, []).get(g.anuncio_id)).push(g.grupo_id);
    return json({
      grupos: nombres.results,
      anuncios: lista.results.map((a) => ({
        ...formaAnuncio(a), desde: a.desde, hasta: a.hasta, activo: a.activo === 1, orden: a.orden,
        estado: estadoAnuncio(a, a.ahora), grupos: porAnuncio.get(a.id) || [], actualizado: a.actualizado,
      })),
    });
  }
  if (partes.length === 0 && metodo === 'POST') {
    const r = await leerAnuncio(env, await leerJson(request));
    if (r.error) return error(400, r.error);
    const x = r.datos;
    const { meta } = await env.DB.prepare(
      `INSERT INTO anuncios (titulo, titulo_html, cuerpo, tipo, formato, cerrable, boton_texto, boton_enlace, desde, hasta, activo, orden, creado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(orden), 0) + 1 FROM anuncios), ?)`,
    ).bind(x.titulo, x.titulo_html, x.cuerpo, x.tipo, x.formato, x.cerrable, x.boton_texto, x.boton_enlace, x.desde, x.hasta, x.activo, usuario.id).run();
    const id = meta.last_row_id;
    await env.DB.batch([
      ...r.grupos.map((g) => env.DB.prepare('INSERT INTO anuncio_grupos (anuncio_id, grupo_id) VALUES (?, ?)').bind(id, g)),
      stmtAuditoria(env, usuario.id, 'crear', 'anuncio', String(id), x.titulo),
    ]);
    return json({ id }, 201);
  }
  if (partes.length === 1 && partes[0] === 'orden' && metodo === 'PUT') {
    const d = await leerJson(request);
    if (!d || !Array.isArray(d.ids) || d.ids.length > 200 || d.ids.some((x) => !Number.isInteger(x))) return error(400, 'Lista inválida.');
    await env.DB.batch([
      ...d.ids.map((id, i) => env.DB.prepare('UPDATE anuncios SET orden = ? WHERE id = ?').bind(i + 1, id)),
      stmtAuditoria(env, usuario.id, 'editar', 'anuncio', null, 'orden'),
    ]);
    return json({ ok: true });
  }
  if (partes.length === 1 && /^\d+$/.test(partes[0])) {
    const id = Number(partes[0]);
    const actual = await env.DB.prepare('SELECT id, titulo FROM anuncios WHERE id = ?').bind(id).first();
    if (!actual) return error(404, 'Anuncio no encontrado.');
    if (metodo === 'PUT') {
      const d = await leerJson(request);
      const r = await leerAnuncio(env, d);
      if (r.error) return error(400, r.error);
      const x = r.datos;
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE anuncios SET titulo = ?, titulo_html = ?, cuerpo = ?, tipo = ?, formato = ?, cerrable = ?, boton_texto = ?, boton_enlace = ?,
                  desde = ?, hasta = ?, activo = ?, actualizado = datetime('now') WHERE id = ?`, // SQLITE: datetime
        ).bind(x.titulo, x.titulo_html, x.cuerpo, x.tipo, x.formato, x.cerrable, x.boton_texto, x.boton_enlace, x.desde, x.hasta, x.activo, id),
        env.DB.prepare('DELETE FROM anuncio_grupos WHERE anuncio_id = ?').bind(id),
        ...r.grupos.map((g) => env.DB.prepare('INSERT INTO anuncio_grupos (anuncio_id, grupo_id) VALUES (?, ?)').bind(id, g)),
        // «Volver a mostrar»: quien ya lo había cerrado lo ve otra vez.
        ...(d.reabrir === true ? [env.DB.prepare('DELETE FROM anuncios_vistos WHERE anuncio_id = ?').bind(id)] : []),
        stmtAuditoria(env, usuario.id, 'editar', 'anuncio', String(id), x.titulo),
      ]);
      return json({ ok: true });
    }
    if (metodo === 'DELETE') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM anuncios_vistos WHERE anuncio_id = ?').bind(id),
        env.DB.prepare('DELETE FROM anuncio_grupos WHERE anuncio_id = ?').bind(id),
        env.DB.prepare('DELETE FROM anuncios WHERE id = ?').bind(id),
        stmtAuditoria(env, usuario.id, 'eliminar', 'anuncio', String(id), actual.titulo),
      ]);
      return json({ ok: true });
    }
  }
  return error(404, 'No encontrado.');
}

/* ---------- Enrutador ---------- */
const redirigir = (destino) => new Response(null, { status: 302, headers: { location: destino, 'cache-control': 'no-store' } });

/* ---------- Cabeceras de seguridad (todas las respuestas del Worker; los estáticos las llevan en dist/_headers) ---------- */
function conCabecerasSeguridad(respuesta) {
  if (respuesta.status === 101) return respuesta;
  const r = new Response(respuesta.body, respuesta);
  for (const [k, v] of Object.entries(CABECERAS_SEGURIDAD)) r.headers.set(k, v);
  return r;
}

const enrutar = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const ruta = url.pathname;
    const escritura = request.method !== 'GET' && request.method !== 'HEAD';

    try {
      // El panel separado ya no existe: la edición se hace dentro del aplicativo.
      if (ruta === '/admin' || ruta.startsWith('/admin/')) return redirigir('/');

      // Páginas: el aplicativo exige sesión; el login solo se muestra a quien no la tiene.
      if (ruta === '/' || ruta === '/index.html' || ruta === '/login' || ruta === '/login.html') {
        if (escritura) return error(405, 'Método no permitido.');
        const usuario = await usuarioActual(request, env);
        const esLogin = ruta.startsWith('/login');
        if (!usuario && !esLogin) return redirigir('/login');
        if (usuario && esLogin) return redirigir('/');
        return env.ASSETS.fetch(request);
      }
      if (ruta.startsWith('/media/documentos/')) {
        if (escritura) return error(405, 'Método no permitido.');
        if (!(await usuarioActual(request, env))) return error(401, 'Inicia sesión.');
        return await servirDocumento(request, env, ruta);
      }
      // Página pública de verificación de certificados (el código viaja en la ruta; verificar.js lo lee).
      if (ruta.startsWith('/verificar/')) {
        if (escritura) return error(405, 'Método no permitido.');
        return env.ASSETS.fetch(new Request(new URL('/verificar', request.url), request));
      }
      if (!ruta.startsWith('/api/')) return env.ASSETS.fetch(request);

      const partes = ruta.replace(/^\/api\/?/, '').split('/').filter(Boolean);
      const recurso = partes.shift();

      if (recurso === 'interno' && partes[0] === 'video' && request.method === 'POST') return await avisoConversion(request, env);
      if (escritura && !origenValido(request)) return error(403, 'Origen no permitido.');
      if (recurso === 'login' && request.method === 'POST') return await login(request, env);
      if (recurso === 'logout' && request.method === 'POST') return await logout(request, env);
      if (recurso === 'verificar' && request.method === 'POST') return await verificarAcceso(request, env);
      if (recurso === 'registro' && request.method === 'POST') return await registrar(request, env);
      if (recurso === 'restablecer' && request.method === 'POST') return await restablecerClave(request, env);

      if (recurso === 'certificados' && partes[0] && request.method === 'GET') return await verificarCertificado(request, env, partes[0].toUpperCase());

      // Todo lo demás exige sesión (cualquier rol).
      const usuario = await usuarioActual(request, env);
      if (!usuario) return error(401, 'Inicia sesión.');

      if (recurso === 'yo' && request.method === 'GET') return json(usuario);
      if (recurso === 'clave' && request.method === 'POST') return await cambiarClavePropia(request, env, usuario);
      if (recurso === 'progreso' && request.method === 'POST') return await guardarProgreso(request, env, usuario);
      if (recurso === 'progreso' && request.method === 'GET') return json(await progresoDe(env, usuario));
      if (recurso === 'certificados' && request.method === 'POST') return await emitirCertificado(request, env, usuario);
      if (recurso === 'encuestas' && request.method === 'POST') return await guardarEncuesta(request, env, usuario);
      if (recurso === 'anuncios' && partes[0] === 'cerrar' && request.method === 'POST') return await cerrarAnuncios(request, env, usuario);
      if (recurso === 'anuncios' && !partes.length && request.method === 'GET') return json(await anunciosVigentes(env, usuario));
      if (recurso === 'video-introduccion' && request.method === 'GET') return json(await datosVideoIntroduccion(env, usuario));
      if (recurso === 'video-introduccion' && request.method === 'POST') return await marcarVideoIntroduccion(env, usuario);
      if (recurso === 'sellos' && request.method === 'GET') return json(await misSellos(env, usuario));
      if (recurso === 'sellos' && request.method === 'POST') return await emitirSello(request, env, usuario);
      if (recurso === 'inicio' && request.method === 'GET') return json(await datosDeInicio(env, usuario));
      if (recurso === 'cursos-y-videos' && request.method === 'GET') return json(await cursosYVideos(env, usuario));
      if (recurso === 'contenido' && request.method === 'GET') return json(await contenidoPara(env, usuario));
      if (recurso === 'cursos' && request.method === 'GET') return json(await listarCursos(env, true, usuario.rol === 'usuario' ? usuario.id : null));
      if (recurso === 'videos' && request.method === 'GET') return json(await videosListosPara(env, usuario));
      if (recurso === 'textos' && request.method === 'GET') {
        return json(Object.fromEntries((await listarTextos(env)).map((t) => [t.clave, t.valor])));
      }

      if (recurso !== 'admin') return error(404, 'No encontrado.');
      if (usuario.rol === 'usuario') return error(403, 'No tienes permiso para editar.');

      const seccion = partes.shift();
      if (seccion === 'cursos') return await rutasCursos(request, env, usuario, partes);
      if (seccion === 'textos') return await rutasTextos(request, env, usuario, partes);
      if (seccion === 'tarjetas') return await rutasTarjetas(request, env, usuario, partes);
      if (seccion === 'zonas' && request.method === 'GET') return json(Object.entries(ZONAS).map(([zona, nombre]) => ({ zona, nombre })));
      if (seccion === 'progreso' && request.method === 'GET') return await rutaProgresoAdmin(env, url);
      if (seccion === 'indicadores' && request.method === 'GET') return await rutaIndicadores(env, request, url);
      if (seccion === 'encuestas' && request.method === 'GET') return await rutaEncuestasAdmin(env, request, url);
      if (seccion === 'anuncios') return await rutasAnuncios(request, env, usuario, partes);
      if (seccion === 'personas') return await rutasPersonas(request, env, usuario, url, partes);
      if (seccion === 'usuarios') return await rutasUsuarios(request, env, usuario, partes);
      if (seccion === 'archivos') return await subirArchivo(request, env, usuario, url);
      if (seccion === 'videos' && request.method === 'GET') return json(await listarVideos(env));
      if (seccion === 'videos' && request.method === 'DELETE' && partes[0]) return await descartarVideoSubido(env, usuario, partes[0]);
      return error(404, 'No encontrado.');
    } catch (e) {
      console.error(e);
      return error(500, 'Error interno.');
    }
  },
};

export default {
  async fetch(request, env) {
    const respuesta = await enrutar.fetch(request, env);
    // Tras editar contenido o terminar una conversión de video, esta instancia deja de servir lo viejo.
    if (request.method !== 'GET' && request.method !== 'HEAD' && /^\/api\/(admin|interno)\//.test(new URL(request.url).pathname)) invalidarCaches();
    return conCabecerasSeguridad(respuesta);
  },
};

