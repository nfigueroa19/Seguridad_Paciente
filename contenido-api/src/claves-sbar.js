/* Clave de calificación del SBAR Challenge (Simula). Va aparte de claves.js porque ese archivo se regenera desde la hoja de
   respuestas y este juego no está en ella.
   Cada rol tiene 3 casos de 4 tarjetas (S, B, A, R). La tarjeta de un caso se identifica con "<caso><categoría correcta>"
   (p. ej. "2b" = tarjeta de Antecedentes del caso 2) y su respuesta correcta es esa categoría: el navegador manda la
   categoría que la persona eligió al primer intento y el servidor cuenta las que coinciden. Los casos mismos viven en
   app-plataforma/juegos/sbar/casos.json; si se agregan casos o tarjetas, hay que ampliar la clave y el máximo. */
const CLAVE = {};
for (let caso = 1; caso <= 3; caso++) for (const cat of ['s', 'b', 'a', 'r']) CLAVE[`${caso}${cat}`] = cat;

// Un grupo por banco de casos (las mismas claves de casos.json).
const BANCOS = ['medico', 'clinico', 'camillero', 'laboratorio', 'consulta', 'fono', 'terapiafisica', 'terapiarespiratoria'];
const GRUPOS = {};
for (const banco of BANCOS) GRUPOS[`casos-${banco}`] = { max: 12, modo: 'servidor', clave: CLAVE };

// Alerta, se puede broncoaspirar (5 casos): A/B/C = posición original de la opción en casos.json; el caso 3 es de
// arrastre y se manda la lista de señales elegidas (índices "0", "1", "2" = tos súbita, dificultad respiratoria,
// caída de saturación). Si se cambian los casos o sus opciones hay que cambiar esta clave.
const BRONCO = { retos: { max: 5, modo: 'servidor', clave: { 1: 'B', 2: 'B', 3: '0|1|2', 4: 'A', 5: 'B' } } };

// Misión ¡No me caigo! (6 niveles de 6 tarjetas, 3 seguras cada uno). Regla "errores": las claves son las 18 tarjetas seguras
// ("<nivel>-<id>", ids de niveles.json); hay que haberlas tocado todas y cada tarjeta de riesgo distinta que se tocó resta un
// punto (mínimo 0). Si se cambian las tarjetas seguras de niveles.json hay que cambiar esta clave.
const SEGURAS_NO_ME_CAIGO = ['1-barandas', '1-calzado', '1-timbre', '2-caminador', '2-baston', '2-silla',
  '3-barandas', '3-calzado', '3-timbre', '4-cuna_barandas', '4-calzado', '4-acompanante',
  '5-calzado', '5-apoyo_personal', '5-levantarse_despacio', '6-downton_ok', '6-educar_ok', '6-identificar_ok'];
const NO_ME_CAIGO = { mision: { max: SEGURAS_NO_ME_CAIGO.length, modo: 'servidor', regla: 'errores',
  clave: Object.fromEntries(SEGURAS_NO_ME_CAIGO.map((k) => [k, 1])) } };

// Barandas Arriba (5 casos, 2 ítems por caso). "<caso>-escala": total de la Escala de Downton que marcó la persona; se acepta a ≤1
// del correcto (como el original, donde más de 1 punto de diferencia cuesta una vida). "<caso>-medidas": ids de las medidas
// elegidas; cuenta si son exactamente las correctas, y como el navegador muestra un subconjunto al azar, se aceptan todas las
// combinaciones posibles del nivel de riesgo del caso (clave { cualquiera: [...] }, ids ordenados y unidos con "|").
// Si se cambian los casos de casos.json (totales o nivel de riesgo) o el banco de medidas, hay que cambiar esta clave.
const TOTALES_DOWNTON = [3, 3, 7, 3, 4];
const NIVEL_DOWNTON = ['alto', 'alto', 'alto', 'alto', 'alto'];
const UNIVERSALES = ['timbre', 'entorno', 'educa'];
const ALTAS = ['calzado', 'cama', 'supervisa', 'ayudatec', 'acompana'];
const elegir = (lista, n) => (n === 0 ? [[]] : lista.flatMap((x, i) => elegir(lista.slice(i + 1), n - 1).map((r) => [x, ...r])));
const COMBOS = {
  alto: elegir(ALTAS, 3).flatMap((a) => UNIVERSALES.map((u) => ['sticker', ...a, u])),
  medio: elegir(UNIVERSALES, 2).map((u) => [...u, 'reevalua']),
  bajo: [UNIVERSALES],
};
const CLAVE_DOWNTON = {};
TOTALES_DOWNTON.forEach((total, i) => {
  CLAVE_DOWNTON[`${i + 1}-escala`] = { min: total - 1, max: total + 1 };
  CLAVE_DOWNTON[`${i + 1}-medidas`] = { cualquiera: COMBOS[NIVEL_DOWNTON[i]].map((c) => [...c].sort().join('|')) };
});
const DOWNTON = { downton: { max: TOTALES_DOWNTON.length * 2, modo: 'servidor', clave: CLAVE_DOWNTON } };

// Identificación segura (8 prácticas). "<n>" = primera respuesta de la práctica n, con los índices de las opciones tal como están en
// retos.json: varias correctas → 'a|b|c' (sin importar el orden); práctica de ordenar → 'a-b-c' (el orden importa); única → 'a'.
// Si se cambian las prácticas o sus opciones hay que cambiar esta clave.
const IDENTIFICACION = { practicas: { max: 8, modo: 'servidor', clave: {
  1: '0|1|4', 2: '1-2-0', 3: '1', 4: '0|2|4', 5: '1', 6: '2-1-0', 7: '0|1', 8: '1' } } };

export const CLAVES_SBAR = { 'simula:sbar-challenge': GRUPOS, 'simula:broncoaspiracion': BRONCO, 'simula:no-me-caigo': NO_ME_CAIGO,
  'simula:barandas-arriba': DOWNTON, 'simula:identificacion-segura': IDENTIFICACION };
