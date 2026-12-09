// =====================================================================
// Prueba de estrés de la API del Worker (login, sesión, contenido, cursos, progreso) con k6.
// Modelo ABIERTO: se fija cuántas VISITAS por segundo llegan y se sube por escalones hasta romper.
//   (un modelo cerrado de usuarios fijos se frena solo cuando el servidor se pone lento y oculta el punto de ruptura)
// Cada visita = lo que hace la app al abrirse con sesión: GET /api/yo, /api/contenido, /api/cursos, /api/videos, /api/progreso
//   y, con probabilidad P_PROGRESO, un POST /api/progreso (calificación en el servidor).
// Escenario aparte "login": POST /api/login con PBKDF2 (el punto más caro en CPU), con usuarios sintéticos.
//
// Parámetros (-e NOMBRE=valor):
//   BASE_URL   (http://127.0.0.1:8788)   DATOS  carpeta con tokens.json y logins.json (preparar-banco-local.mjs)
//   ESCALONES  visitas/s por escalón, ej. "2,5,10,20,40,80"   TIEMPO  duración de cada escalón (30s)
//   LOGIN_RPS  inicios de sesión/s durante la prueba (0 = sin escenario login)   P_PROGRESO  (0.3)
//   Contra producción, el gasto es predecible: peticiones ≈ Σ(visitas/s × (TIEMPO+5 s)) × 6,3. Calcúlalo ANTES de correr (cuota diaria: 100.000).
//   SOLO       "visita" | "login" para correr un solo escenario
// =====================================================================
import http from 'k6/http';
import exec from 'k6/execution';
import { SharedArray } from 'k6/data';
import { check, sleep } from 'k6';
import { Counter, Rate } from 'k6/metrics';

const BASE = (__ENV.BASE_URL || 'http://127.0.0.1:8788').replace(/\/+$/, '');
const DATOS = __ENV.DATOS;
const ESCALONES = (__ENV.ESCALONES || '2,5,10,20,40').split(',').map(Number).filter((n) => n > 0);
const TIEMPO = __ENV.TIEMPO || '30s';
const LOGIN_RPS = Number(__ENV.LOGIN_RPS || 0);
const P_PROGRESO = Number(__ENV.P_PROGRESO ?? 0.3);
const SOLO = __ENV.SOLO || '';
// MODO=antes reproduce el arranque anterior (yo + contenido + progreso, y cursos + videos al abrir Curso);
// MODO=despues reproduce el actual (inicio, y cursos-y-videos al abrir Curso). P_CURSO = fracción de visitas que abren Curso.
const MODO = __ENV.MODO || 'despues';
const P_CURSO = Number(__ENV.P_CURSO ?? 0.5);

const tokens = new SharedArray('tokens', () => JSON.parse(open(DATOS + '/tokens.json')));
const logins = new SharedArray('logins', () => { const d = JSON.parse(open(DATOS + '/logins.json')); return d.usuarios.map((u) => ({ u, c: d.clave })); });

const peticiones = new Counter('peticiones_worker');
const fallo5xx = new Rate('tasa_5xx');
const fallo429 = new Rate('tasa_429');
const errorTotal = new Rate('tasa_error');
const unidades = http.expectedStatuses({ min: 200, max: 499 });

const escenarios = {};
if (SOLO !== 'login') {
  escenarios.visita = {
    executor: 'ramping-arrival-rate', exec: 'visita', startRate: 1, timeUnit: '1s',
    preAllocatedVUs: 50, maxVUs: 2000,
    stages: ESCALONES.flatMap((r) => [{ target: r, duration: '5s' }, { target: r, duration: TIEMPO }]),
    tags: { tipo: 'visita' },
  };
}
if (LOGIN_RPS > 0 || SOLO === 'login') {
  escenarios.login = {
    executor: 'ramping-arrival-rate', exec: 'iniciarSesion', startRate: 1, timeUnit: '1s',
    preAllocatedVUs: 20, maxVUs: 400,
    stages: ESCALONES.flatMap((r) => [{ target: Math.max(1, Math.round(r * (LOGIN_RPS || 1) / ESCALONES[ESCALONES.length - 1])), duration: '5s' }, { target: Math.max(1, Math.round(r * (LOGIN_RPS || 1) / ESCALONES[ESCALONES.length - 1])), duration: TIEMPO }]),
    tags: { tipo: 'login' },
  };
}

export const options = {
  scenarios: escenarios,
  discardResponseBodies: true,
  summaryTrendStats: ['avg', 'p(50)', 'p(90)', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    // Se detiene cuando la API ya está claramente rota (ayuda a ubicar el punto de ruptura sin seguir martillando)
    'tasa_5xx': [{ threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '10s' }],
    'http_req_duration{tipo:visita}': ['p(95)<800'],
    'http_req_duration{tipo:login}': ['p(95)<2000'],
    'tasa_error': ['rate<0.01'],
  },
};

const cabeceras = (t) => ({ headers: { cookie: 'sid=' + t, accept: 'application/json' }, responseCallback: unidades });
const cuenta = (r, esperado) => {
  peticiones.add(1);
  fallo5xx.add(r.status >= 500 || r.status === 0);
  fallo429.add(r.status === 429);
  errorTotal.add(r.status !== esperado);
};

export function visita() {
  const t = tokens[(exec.scenario.iterationInTest) % tokens.length];
  const rutas = MODO === 'antes' ? ['/api/yo', '/api/contenido', '/api/progreso'] : ['/api/inicio'];
  if (Math.random() < P_CURSO) rutas.push(...(MODO === 'antes' ? ['/api/cursos', '/api/videos'] : ['/api/cursos-y-videos']));
  for (const ruta of rutas) cuenta(http.get(BASE + ruta, { ...cabeceras(t), tags: { ruta } }), 200);
  if (Math.random() < P_PROGRESO) {
    const cuerpo = JSON.stringify({ origen: 'presentacion', clave: 'modulo-1', resultados: [{ actividad: 'retos', respuestas: { 1: 'B', 2: 'C', 3: 'A', 4: 'B', 5: 'B' } }] });
    const h = cabeceras(t); h.headers['content-type'] = 'application/json'; h.headers.origin = BASE;
    cuenta(http.post(BASE + '/api/progreso', cuerpo, { ...h, tags: { ruta: 'POST /api/progreso' } }), 201);
  }
  sleep(0.5);
}

export function iniciarSesion() {
  const l = logins[exec.scenario.iterationInTest % logins.length];
  const r = http.post(BASE + '/api/login', JSON.stringify({ usuario: l.u, clave: l.c }),
    { headers: { 'content-type': 'application/json', origin: BASE }, tags: { ruta: 'POST /api/login' }, responseCallback: unidades });
  cuenta(r, 200);
}
