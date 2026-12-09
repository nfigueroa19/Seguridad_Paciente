// Prepara una base D1 LOCAL y aislada (fuera de .wrangler/state) con usuarios sintéticos para la prueba de estrés de la API.
// No toca producción ni datos reales. Uso: node preparar-banco-local.mjs <carpeta-estado> [usuarios=300] [conLogin=40]
// Escribe <carpeta-estado>/tokens.json (tokens de sesión ya creados) y <carpeta-estado>/logins.json (usuarios con clave conocida).
import { pbkdf2Sync, randomBytes, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = resolve(aqui, '../../..');
const estado = resolve(process.argv[2] || '');
const N = Number(process.argv[3] || 300), L = Number(process.argv[4] || 40);
if (!process.argv[2]) { console.error('Falta la carpeta de estado.'); process.exit(1); }
mkdirSync(estado, { recursive: true });
const CLAVE_PRUEBA = 'ClavePrueba-' + randomBytes(4).toString('hex'); // solo existe en esta base local desechable
const hex = (b) => Buffer.from(b).toString('hex');

const wr = (args) => spawnSync('npx.cmd', ['--yes', 'wrangler@4.157.0', ...args], { cwd: raiz, encoding: 'utf8', shell: true });
const ejecutar = (archivo) => {
  const r = wr(['d1', 'execute', 'DB', '--local', '--persist-to', estado, '--file', archivo]);
  if (r.status !== 0) { console.error(r.stdout, r.stderr); process.exit(1); }
};

const sqlDir = join(raiz, 'contenido-api/sql');
for (const f of readdirSync(sqlDir).filter((x) => /^\d{4}-.*\.sql$/.test(x)).sort()) {
  if (f.startsWith('0010')) { /* tabla personas vacía: solo el esquema */ }
  console.log('migración', f); ejecutar(join(sqlDir, f));
}

const lineas = [], tokens = [], logins = [];
const salFalsa = '00'.repeat(16), hashFalso = 'ff'.repeat(32);
for (let i = 1; i <= N; i++) {
  const u = 'lt' + String(i).padStart(5, '0');
  let sal = salFalsa, hash = hashFalso;
  if (i <= L) { sal = hex(randomBytes(16)); hash = hex(pbkdf2Sync(CLAVE_PRUEBA, Buffer.from(sal, 'hex'), 100000, 32, 'sha256')); logins.push(u); }
  lineas.push(`INSERT INTO personas (cedula, nombre, area, cargo, perfil, proceso, entidad) VALUES ('${u}','Sintético ${i}','Asistencial','Enfermería','','','HSLV');`);
  lineas.push(`INSERT INTO usuarios (usuario, clave_hash, clave_sal, rol, grupo_id) VALUES ('${u}','${hash}','${sal}','usuario',${1 + (i % 12)});`);
  const tk = hex(randomBytes(32));
  tokens.push(tk);
  lineas.push(`INSERT INTO sesiones (token_hash, usuario_id, expira) SELECT '${createHash('sha256').update(tk).digest('hex')}', id, datetime('now','+8 hours') FROM usuarios WHERE usuario='${u}';`);
}
writeFileSync(join(estado, 'semilla.sql'), lineas.join('\n'));
ejecutar(join(estado, 'semilla.sql'));
writeFileSync(join(estado, 'tokens.json'), JSON.stringify(tokens));
writeFileSync(join(estado, 'logins.json'), JSON.stringify({ clave: CLAVE_PRUEBA, usuarios: logins }));
console.log(`Listo: ${N} usuarios sintéticos, ${L} con login real.`);
