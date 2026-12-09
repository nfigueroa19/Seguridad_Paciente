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

export const CLAVES_SBAR = { 'simula:sbar-challenge': GRUPOS, 'simula:broncoaspiracion': BRONCO };
