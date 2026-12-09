/* Construye ../../dist a partir de ../../app-plataforma: minifica JS propio, CSS, JSON y HTML.
   - Los archivos de vendor/ (librerías de terceros ya minificadas) y los binarios se copian tal cual.
   - Se quitan los comentarios (pueden traer notas internas). No se generan mapas de fuentes.
   - No se ofusca: el código de /dist se sirve igual que el fuente, solo más corto. Mismas rutas y mismos ?v=. */
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import { transform } from 'esbuild';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const origen = join(raiz, 'app-plataforma');
const destino = join(raiz, 'dist');

async function* recorrer(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) yield* recorrer(ruta);
    else yield ruta;
  }
}

const quitarComentariosHtml = (h) => h.replace(/<!--(?!\[if)[\s\S]*?-->/g, '');
const colapsarHtml = (h) => h.replace(/>\s+</g, '> <').replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n');

async function minificarHtml(texto) {
  let h = quitarComentariosHtml(texto);
  // <script> y <style> en línea
  const piezas = [...h.matchAll(/<(script|style)(\s[^>]*)?>([\s\S]*?)<\/\1>/gi)];
  for (const m of piezas.reverse()) {
    if (!m[3].trim() || /type\s*=\s*["']?(?!module|text\/javascript)/i.test(m[2] || '')) continue;
    const r = await transform(m[3], { loader: m[1].toLowerCase() === 'script' ? 'js' : 'css', minify: true, legalComments: 'none' });
    h = h.slice(0, m.index) + `<${m[1]}${m[2] || ''}>${r.code.trim()}</${m[1]}>` + h.slice(m.index + m[0].length);
  }
  return colapsarHtml(h);
}

await rm(destino, { recursive: true, force: true });
await mkdir(destino, { recursive: true });

let antes = 0, despues = 0, n = 0;
for await (const ruta of recorrer(origen)) {
  const rel = relative(origen, ruta);
  const salida = join(destino, rel);
  await mkdir(dirname(salida), { recursive: true });
  const ext = extname(ruta).toLowerCase();
  const enVendor = rel.split(sep)[0] === 'vendor';
  const procesable = !enVendor && ['.js', '.css', '.json', '.html'].includes(ext);
  if (!procesable) { await cp(ruta, salida); continue; }

  const fuente = await readFile(ruta, 'utf8');
  let codigo;
  if (ext === '.js') codigo = (await transform(fuente, { loader: 'js', minify: true, legalComments: 'none', target: 'es2019' })).code;
  else if (ext === '.css') codigo = (await transform(fuente, { loader: 'css', minify: true, legalComments: 'none' })).code;
  else if (ext === '.json') codigo = JSON.stringify(JSON.parse(fuente));
  else codigo = await minificarHtml(fuente);
  await writeFile(salida, codigo);
  antes += Buffer.byteLength(fuente); despues += Buffer.byteLength(codigo); n++;
}
// _headers de los archivos estáticos (el Worker no los atiende): cabeceras de seguridad + las de siempre.
const { CABECERAS_SEGURIDAD } = await import(pathToFileURL(join(raiz, 'contenido-api', 'src', 'seguridad.js')).href);
const base = (await readFile(join(origen, '_headers'), 'utf8')).replace(/\r/g, '').trimEnd()
  .split('\n').filter((l) => !Object.keys(CABECERAS_SEGURIDAD).includes(l.split(':')[0].trim().toLowerCase())).join('\n');
const extra = Object.entries(CABECERAS_SEGURIDAD).map(([k, v]) => `  ${k}: ${v}`).join('\n');
await writeFile(join(destino, '_headers'), base + '\n' + extra + '\n');
console.log(`Listo: ${n} archivos procesados, ${(antes / 1024).toFixed(0)} KB -> ${(despues / 1024).toFixed(0)} KB (${Math.round((1 - despues / antes) * 100)} % menos). Salida: dist/`);
