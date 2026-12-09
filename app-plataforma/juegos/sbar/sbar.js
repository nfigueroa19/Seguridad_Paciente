/* =====================================================================
   SBAR CHALLENGE — minijuego de la sección Simula
   Clasificar en Situación, Antecedentes, Valoración y Recomendación los datos de
   3 casos clínicos que dependen del rol elegido. Los casos viven en ./juegos/sbar/casos.json.
   Módulo autocontenido: IIFE sin globales y estilos con prefijo .sb-.
   Contrato con la plataforma (solo DOM, hash y progreso.js):
   - [data-action="abrir-sbar"] abre el juego,
   - #simula-catalogo se oculta mientras se juega y #sbar-challenge lo aloja,
   - #simula/sbar es su entrada en el historial (el botón Atrás lo cierra y vuelve a Simula),
   - el nombre sale de la sesión (/api/yo → nombre de la base de personal),
   - al terminar llama window.SusanaProgreso.enviar('simula', 'sbar-challenge', ...);
     el puntaje lo calcula el servidor con lo que la persona eligió al primer intento.
   ===================================================================== */
(function () {
  'use strict';

  const RUTA = './juegos/sbar/';
  const HASH_JUEGO = '#simula/sbar';
  const PUNTOS = 25;            // por tarjeta bien ubicada al primer intento
  const SEGUNDOS_MONITOR = 4;
  const CATS = ['s', 'b', 'a', 'r'];

  // Cada rol elige el banco de casos. "clinico" lo comparten enfermería y auxiliares.
  const ROLES = [
    { banco: 'medico', etiqueta: 'Médico/a' },
    { banco: 'clinico', etiqueta: 'Enfermero/a' },
    { banco: 'clinico', etiqueta: 'Auxiliar de enfermería' },
    { banco: 'camillero', etiqueta: 'Camillero/a' },
    { banco: 'laboratorio', etiqueta: 'Laboratorio' },
    { banco: 'consulta', etiqueta: 'Consulta externa' },
    { banco: 'fono', etiqueta: 'Fonoaudiología' },
    { banco: 'terapiafisica', etiqueta: 'Terapia física' },
    { banco: 'terapiarespiratoria', etiqueta: 'Terapia respiratoria' }
  ];

  const raiz = document.getElementById('sbar-challenge');
  const catalogo = document.getElementById('simula-catalogo');
  const botonesAbrir = document.querySelectorAll('[data-action="abrir-sbar"]');
  if (!raiz || !catalogo) return;
  const vista = raiz.closest('.view');

  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const barajar = (lista) => {
    const copia = lista.slice();
    for (let i = copia.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copia[i], copia[j]] = [copia[j], copia[i]];
    }
    return copia;
  };
  const formatoTiempo = (ms) => {
    const t = Math.floor(ms / 1000);
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  };

  let bancos = null;          // casos.json (se pide al abrir)
  let nombre = '';
  let rol = ROLES[1];         // rol elegido en la pantalla inicial
  let casos = [];
  let indice = 0;
  let tarjetas = [];          // tarjetas del caso actual
  let puntaje = 0;
  let respuestas = {};        // "<caso><categoría correcta>" → categoría elegida al primer intento
  let inicio = 0;
  let relojTimer = null, cuentaTimer = null, pitidoTimer = null;
  let pitido = true;
  let seleccionada = null;
  let abierto = false;
  let abiertoConEntrada = false;
  let ultimoBotonAbrir = null;
  let ctxAudio = null;
  let audios = null;

  /* ---------- Sonido ---------- */
  function sonido(clave) {
    if (!audios) {
      audios = {};
      ['correcto', 'incorrecto', 'aplausos'].forEach((n) => { audios[n] = new Audio(`${RUTA}audio/${n}.mp3`); });
    }
    const a = audios[clave];
    try { a.currentTime = 0; a.play().catch(() => {}); } catch (e) { /* el navegador puede bloquear el audio */ }
  }

  // Pitido de monitor sintetizado (no depende de ningún archivo).
  function pitar() {
    try {
      if (!ctxAudio) ctxAudio = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctxAudio.createOscillator();
      const ganancia = ctxAudio.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      ganancia.gain.value = 0.05;
      osc.connect(ganancia).connect(ctxAudio.destination);
      osc.start();
      osc.stop(ctxAudio.currentTime + 0.08);
    } catch (e) { /* sin audio */ }
  }

  function detenerTemporizadores(todos) {
    clearInterval(cuentaTimer); clearInterval(pitidoTimer);
    cuentaTimer = pitidoTimer = null;
    if (todos) { clearInterval(relojTimer); relojTimer = null; }
  }

  /* ---------- Nombre desde la base de datos ---------- */
  function cargarNombre() {
    const poner = (yo) => { nombre = (yo && (yo.nombre || yo.usuario)) || ''; };
    if (window.Susana && window.Susana.yo) { poner(window.Susana.yo); return Promise.resolve(); }
    return fetch('/api/yo', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).then(poner).catch(() => { nombre = ''; });
  }

  function cargarCasos() {
    if (bancos) return Promise.resolve(bancos);
    return fetch(`${RUTA}casos.json`).then((r) => { if (!r.ok) throw new Error('casos ' + r.status); return r.json(); })
      .then((d) => { bancos = d; return d; });
  }

  /* ---------- Marco ---------- */
  function armarMarco() {
    raiz.innerHTML = `
      <div class="sb-barra">
        <span class="sb-marca"><span aria-hidden="true">🩺</span> SBAR Challenge</span>
        <div class="sb-barra-acciones">
          <span class="sb-dato" id="sb-caso">Caso — de —</span>
          <span class="sb-dato">⏱ <b id="sb-tiempo">00:00</b></span>
          <span class="sb-dato">⭐ <b id="sb-puntos">0</b></span>
          <button class="sb-control" type="button" data-sb="salir"><span aria-hidden="true">✕</span> Salir</button>
        </div>
      </div>
      <div class="sb-progreso" aria-hidden="true"><div id="sb-relleno"></div></div>
      <div class="sb-pantalla" id="sb-pantalla"></div>`;
  }

  const $ = (id) => document.getElementById(id);
  const pantalla = () => $('sb-pantalla');

  function pintar(html) {
    pantalla().innerHTML = html;
    const foco = pantalla().querySelector('[data-foco]');
    if (foco) foco.focus({ preventScroll: true });
    raiz.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function pintarMarcador() {
    $('sb-puntos').textContent = puntaje;
  }

  /* ---------- Inicio ---------- */
  function mostrarInicio() {
    detenerTemporizadores(true);
    puntaje = 0; indice = 0; respuestas = {};
    $('sb-caso').textContent = 'Caso — de —';
    $('sb-tiempo').textContent = '00:00';
    $('sb-puntos').textContent = '0';
    $('sb-relleno').style.width = '0%';
    const opciones = ROLES.map((r, i) => `<option value="${i}"${r === rol ? ' selected' : ''}>${esc(r.etiqueta)}</option>`).join('');
    pintar(`
      <div class="sb-tarjeta">
        <span class="sb-etiqueta">Seguridad del Paciente</span>
        <h2 class="sb-titulo" tabindex="-1" data-foco>SBAR Challenge<br>Comunica para salvar vidas</h2>
        <p>Vas a recibir 3 casos ajustados a tu rol. Clasifica cada dato en <strong>Situación, Antecedentes, Valoración y Recomendación</strong>, arrastrando o tocando cada tarjeta hacia su categoría.</p>
        <label class="sb-label" for="sb-nombre">Participante</label>
        <input class="sb-campo" id="sb-nombre" type="text" value="${esc(nombre)}" readonly aria-readonly="true">
        <label class="sb-label" for="sb-rol">Rol</label>
        <select class="sb-campo" id="sb-rol">${opciones}</select>
        <p class="sb-nota">Tu rol define los casos que vas a resolver. Tu resultado se guarda en tu perfil.</p>
        <button class="btn btn-acento sb-comenzar" type="button" data-sb="comenzar">COMENZAR</button>
      </div>`);
  }

  function comenzar() {
    rol = ROLES[Number($('sb-rol').value)] || rol;
    casos = (bancos && bancos[rol.banco]) || [];
    if (!casos.length) { pintar('<p class="sb-error">No se pudieron cargar los casos. Intenta de nuevo más tarde.</p>'); return; }
    puntaje = 0; respuestas = {};
    pintarMarcador();
    inicio = Date.now();
    clearInterval(relojTimer);
    relojTimer = setInterval(() => { $('sb-tiempo').textContent = formatoTiempo(Date.now() - inicio); }, 1000);
    irAMonitor(0);
  }

  /* ---------- Monitor previo a cada caso ---------- */
  function irAMonitor(idx) {
    indice = idx;
    const c = casos[idx];
    $('sb-caso').textContent = `Caso ${idx + 1} de ${casos.length}`;
    $('sb-relleno').style.width = (idx / casos.length * 100) + '%';
    const v = c.vitals;
    pintar(`
      <div class="sb-tarjeta sb-centro">
        <span class="sb-chip">${esc(rol.etiqueta)}</span>
        <h2 class="sb-titulo" tabindex="-1" data-foco>${esc(c.title)}</h2>
        <div class="sb-monitor">
          <div class="sb-monitor-cab">
            <span class="sb-monitor-etq">Monitor de signos vitales</span>
            <button class="sb-pitido" type="button" data-sb="pitido" aria-pressed="${pitido}">${pitido ? '🔊 Pitido activo' : '🔇 Pitido silenciado'}</button>
          </div>
          <svg viewBox="0 0 300 54" width="100%" height="54" preserveAspectRatio="none" aria-hidden="true">
            <path class="sb-ecg" d="M0,27 L30,27 L38,10 L46,44 L54,27 L70,27 L78,14 L86,38 L94,27 L300,27"/>
          </svg>
          <div class="sb-vitales">
            <div class="sb-vital sb-fc"><i aria-hidden="true">❤️</i><b>${esc(v.hr)}</b><span>FC</span></div>
            <div class="sb-vital sb-ta"><i aria-hidden="true">🩸</i><b>${esc(v.bp)}</b><span>TA</span></div>
            <div class="sb-vital sb-sat"><i aria-hidden="true">🫁</i><b>${esc(v.sat)}</b><span>SAT</span></div>
            <div class="sb-vital sb-temp"><i aria-hidden="true">🌡</i><b>${esc(v.temp)}</b><span>TEMP</span></div>
            <div class="sb-vital sb-resp"><i aria-hidden="true">🫀</i><b>${esc(v.resp)}</b><span>RESP</span></div>
          </div>
        </div>
        <p class="sb-cuenta" id="sb-cuenta" aria-live="polite">El caso aparece en ${SEGUNDOS_MONITOR}…</p>
      </div>`);
    detenerTemporizadores(false);
    let faltan = SEGUNDOS_MONITOR;
    pitidoTimer = setInterval(() => { if (pitido) pitar(); }, 750);
    cuentaTimer = setInterval(() => {
      faltan -= 1;
      if (faltan > 0) { $('sb-cuenta').textContent = `El caso aparece en ${faltan}…`; return; }
      detenerTemporizadores(false);
      mostrarCaso(idx);
    }, 1000);
  }

  /* ---------- Caso ---------- */
  function mostrarCaso(idx) {
    const c = casos[idx];
    // id = "<caso><categoría correcta>": identifica la tarjeta sin depender del orden en que se barajó.
    tarjetas = barajar(c.statements).map((s) => ({ ...s, id: `${idx + 1}${s.cat}`, intentos: 0, puesta: false }));
    seleccionada = null;
    const ultimo = idx === casos.length - 1;
    const zonas = [['s', '🟥', 'Situación'], ['b', '🟨', 'Antecedentes'], ['a', '🟦', 'Valoración'], ['r', '🟩', 'Recomendación']]
      .map(([k, ico, nom]) => `
        <div class="sb-zona sb-z-${k}" data-sb-zona="${k}" role="button" tabindex="0" aria-label="${k.toUpperCase()}: ${nom}">
          <div class="sb-zona-cab"><span aria-hidden="true">${ico}</span> ${k.toUpperCase()} — ${nom}</div>
          <div data-sb-slot="${k}"></div>
        </div>`).join('');
    pintar(`
      <span class="sb-chip">${esc(rol.etiqueta)}</span>
      <div class="sb-tarjeta">
        <span class="sb-etiqueta">${esc(c.title)}</span>
        <p class="sb-escenario" tabindex="-1" data-foco>${esc(c.scenario)}</p>
      </div>
      <div class="sb-tarjeta">
        <h3 class="sb-sub">Clasifica la información</h3>
        <p class="sb-pista">Arrastra cada tarjeta hacia su categoría, o tócala y luego toca la categoría. Debes ubicar las 4 para avanzar.</p>
        <div class="sb-zonas">${zonas}</div>
        <div class="sb-pool" id="sb-pool">
          ${tarjetas.map((t) => `<div class="sb-stmt" id="sb-${t.id}" data-sb-id="${t.id}" draggable="true" role="button" tabindex="0">${esc(t.text)}</div>`).join('')}
        </div>
        <button class="btn btn-acento sb-siguiente" id="sb-siguiente" type="button" data-sb="siguiente" hidden>${ultimo ? 'Ver resultado final →' : 'Siguiente caso →'}</button>
      </div>`);
  }

  function seleccionar(id) {
    const t = tarjetas.find((x) => x.id === id);
    if (!t || t.puesta) return;
    raiz.querySelectorAll('.sb-stmt').forEach((e) => e.classList.remove('is-seleccionada'));
    seleccionada = id;
    const el = $('sb-' + id);
    if (el) el.classList.add('is-seleccionada');
  }

  function alZona(cat) {
    if (!seleccionada) return;
    ubicar(seleccionada, cat);
    seleccionada = null;
  }

  function ubicar(id, cat) {
    const t = tarjetas.find((x) => x.id === id);
    if (!t || t.puesta) return;
    t.intentos += 1;
    if (t.intentos === 1) respuestas[t.id] = cat;   // lo que eligió al primer intento (el servidor compara con la clave)
    const el = $('sb-' + id);
    if (t.cat === cat) {
      t.puesta = true;
      if (t.intentos === 1) { puntaje += PUNTOS; pintarMarcador(); }
      sonido('correcto');
      el.remove();
      const slot = raiz.querySelector(`[data-sb-slot="${cat}"]`);
      const div = document.createElement('div');
      div.className = 'sb-slot';
      div.innerHTML = `${esc(t.text)}<div class="sb-explica">✓ ${esc(t.explain)}</div>`;
      slot.appendChild(div);
      if (tarjetas.every((x) => x.puesta)) $('sb-siguiente').hidden = false;
    } else {
      sonido('incorrecto');
      el.classList.add('is-error');
      setTimeout(() => el.classList.remove('is-error'), 350);
    }
  }

  function siguienteCaso() {
    if (indice < casos.length - 1) irAMonitor(indice + 1);
    else mostrarResultado();
  }

  /* ---------- Resultado ---------- */
  function mostrarResultado() {
    detenerTemporizadores(true);
    $('sb-relleno').style.width = '100%';
    const maximo = casos.length * CATS.length * PUNTOS;
    const pct = puntaje / maximo;
    const nivel = pct >= 0.85 ? ['oro', 'NIVEL ORO 🥇'] : (pct >= 0.5 ? ['plata', 'NIVEL PLATA 🥈'] : ['bronce', 'NIVEL BRONCE 🥉']);
    const significado = [
      ['s', 'S', 'Situación', '¿Qué está ocurriendo ahora? Describe de forma clara y concisa el problema actual.'],
      ['b', 'B', 'Antecedentes', '¿Qué antecedentes son importantes? Información relevante sobre el paciente y el contexto clínico.'],
      ['a', 'A', 'Valoración', '¿Cuál es mi valoración? Lo que has encontrado u observado: signos, síntomas, resultados relevantes.'],
      ['r', 'R', 'Recomendación', '¿Qué necesito o recomiendo? Lo que sugieres o requieres que se haga ahora.']
    ].map(([k, l, n, d]) => `
      <div class="sb-def sb-d-${k}"><div class="sb-letra">${l}</div><div><b>${n}</b><span>${d}</span></div></div>`).join('');
    pintar(`
      <div class="sb-tarjeta sb-centro">
        <span class="sb-etiqueta">Resultado final</span>
        <h2 class="sb-titulo" tabindex="-1" data-foco>${esc(nombre || 'Participante')}</h2>
        <div class="sb-grande">${puntaje}<small> / ${maximo}</small></div>
        <div class="sb-nivel sb-n-${nivel[0]}">${nivel[1]}</div>
        <p class="sb-nota">Tiempo: ${formatoTiempo(Date.now() - inicio)} · Rol: ${esc(rol.etiqueta)}</p>
        <p class="sb-estado" id="sb-estado" aria-live="polite">📤 Guardando tu resultado…</p>
      </div>
      <div class="sb-tarjeta">
        <h3 class="sb-sub">¿Qué significa SBAR?</h3>
        <div class="sb-defs">${significado}</div>
        <p class="sb-cita">Tu comunicación clara, oportuna y efectiva <strong>puede cambiar el desenlace de un paciente.</strong> 🤍</p>
      </div>
      <div class="sb-acciones">
        <button class="btn btn-acento" type="button" data-sb="reiniciar">🔄 Volver a jugar</button>
        <button class="btn btn-outline" type="button" data-sb="salir">Volver a Simula</button>
      </div>`);
    sonido('aplausos');
    guardar();
  }

  // Un intento por rol: el servidor califica con lo elegido al primer intento y fija el máximo (12 tarjetas).
  function guardar() {
    const estado = $('sb-estado');
    if (!window.SusanaProgreso) { estado.textContent = ''; return; }
    window.SusanaProgreso.enviar('simula', 'sbar-challenge', [{
      actividad: 'casos-' + rol.banco, puntaje: puntaje / PUNTOS, max: casos.length * CATS.length, respuestas
    }]).then(() => { const e = $('sb-estado'); if (e) { e.textContent = '✅ Resultado registrado en tu perfil'; e.classList.add('is-ok'); } });
  }

  /* ---------- Apertura, cierre e historial ---------- */
  function abrirJuego(boton) {
    ultimoBotonAbrir = boton;
    Promise.all([cargarNombre(), cargarCasos()]).catch(() => {}).then(() => {
      armarMarco();
      catalogo.hidden = true;
      raiz.hidden = false;
      abierto = true;
      if (!bancos) pintar('<p class="sb-error">No se pudieron cargar los casos. Intenta de nuevo más tarde.</p>');
      else mostrarInicio();
      if (location.hash !== HASH_JUEGO) {
        abiertoConEntrada = true;
        location.hash = HASH_JUEGO;
      }
    });
  }

  function salirJuego() {
    if (abierto && abiertoConEntrada) history.back();   // el hashchange resultante cierra el juego
    else {
      if (location.hash === HASH_JUEGO) location.replace('#simula');
      cerrarJuego();
    }
  }

  function cerrarJuego() {
    abiertoConEntrada = false;
    if (!abierto) return;
    abierto = false;
    detenerTemporizadores(true);
    raiz.hidden = true;
    raiz.replaceChildren();
    catalogo.hidden = false;
    if (ultimoBotonAbrir && vista && !vista.hidden) ultimoBotonAbrir.focus();
  }

  // Atrás desde el juego (a #simula) lo cierra; una entrada vieja a #simula/sbar sin juego abierto se normaliza.
  window.addEventListener('hashchange', () => {
    if (!abierto) { if (location.hash === HASH_JUEGO) location.replace('#simula'); return; }
    if (location.hash === '#simula') cerrarJuego();
    else if (location.hash.split('/')[0] !== '#simula') cerrarJuego();   // a otra sección: se cierra (no hay partida que reanudar)
  });
  if (location.hash === HASH_JUEGO) location.replace('#simula');

  /* ---------- Eventos ---------- */
  const ACCIONES = {
    comenzar,
    siguiente: siguienteCaso,
    reiniciar: mostrarInicio,
    salir: salirJuego,
    pitido: (boton) => {
      pitido = !pitido;
      boton.setAttribute('aria-pressed', String(pitido));
      boton.textContent = pitido ? '🔊 Pitido activo' : '🔇 Pitido silenciado';
    }
  };

  raiz.addEventListener('click', (ev) => {
    const boton = ev.target.closest('[data-sb]');
    if (boton) { ACCIONES[boton.dataset.sb](boton); return; }
    const zona = ev.target.closest('[data-sb-zona]');
    if (zona) { alZona(zona.dataset.sbZona); return; }
    const carta = ev.target.closest('.sb-stmt');
    if (carta) seleccionar(carta.dataset.sbId);
  });

  // Teclado: Enter o espacio equivalen al toque en tarjetas y zonas.
  raiz.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const objetivo = ev.target.closest('.sb-stmt, [data-sb-zona]');
    if (!objetivo) return;
    ev.preventDefault();
    objetivo.click();
  });

  raiz.addEventListener('dragstart', (ev) => {
    const carta = ev.target.closest('.sb-stmt');
    if (carta) ev.dataTransfer.setData('text/plain', carta.dataset.sbId);
  });
  raiz.addEventListener('dragover', (ev) => {
    const zona = ev.target.closest('[data-sb-zona]');
    if (!zona) return;
    ev.preventDefault();
    zona.classList.add('is-sobre');
  });
  raiz.addEventListener('dragleave', (ev) => {
    const zona = ev.target.closest('[data-sb-zona]');
    if (zona) zona.classList.remove('is-sobre');
  });
  raiz.addEventListener('drop', (ev) => {
    const zona = ev.target.closest('[data-sb-zona]');
    if (!zona) return;
    ev.preventDefault();
    zona.classList.remove('is-sobre');
    const id = ev.dataTransfer.getData('text/plain');
    if (id) ubicar(id, zona.dataset.sbZona);
  });

  botonesAbrir.forEach((boton) => boton.addEventListener('click', () => abrirJuego(boton)));
})();
