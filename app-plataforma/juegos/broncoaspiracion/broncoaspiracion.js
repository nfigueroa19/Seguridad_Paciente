/* =====================================================================
   ALERTA, SE PUEDE BRONCOASPIRAR — minijuego de la sección Simula
   5 casos clínicos con 3 vidas; se aprueba con 80 % (4 de 5) y al menos una vida. El caso 3 se resuelve
   arrastrando (o tocando) las 3 señales de alarma. Los casos viven en ./juegos/broncoaspiracion/casos.json.
   Módulo autocontenido: IIFE sin globales y estilos con prefijo .br-.
   Contrato con la plataforma (solo DOM, hash y progreso.js):
   - [data-action="abrir-broncoaspiracion"] abre el juego (sin formulario previo: entra directo al caso 1),
   - #simula-catalogo se oculta mientras se juega y #broncoaspiracion lo aloja,
   - #simula/broncoaspiracion es su entrada en el historial (el botón Atrás lo cierra y vuelve a Simula),
   - al terminar llama window.SusanaProgreso.enviar('simula', 'broncoaspiracion', ...); el puntaje lo calcula el
     servidor con lo que la persona eligió (clave en contenido-api/src/claves-sbar.js).
   ===================================================================== */
(function () {
  'use strict';

  const RUTA = './juegos/broncoaspiracion/';
  const HASH_JUEGO = '#simula/broncoaspiracion';
  const VIDAS = 3;
  const PUNTOS = 20;           // por caso bien resuelto (5 casos = 100 %)
  const UMBRAL = 80;
  const CASO_ARRASTRE = 2;     // índice (desde 0) del caso de las 3 señales de alarma
  const LETRAS = ['A', 'B', 'C'];

  const raiz = document.getElementById('broncoaspiracion');
  const catalogo = document.getElementById('simula-catalogo');
  const botonesAbrir = document.querySelectorAll('[data-action="abrir-broncoaspiracion"]');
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

  let datos = null;            // casos.json (se pide al abrir)
  let indice = 0;
  let vidas = VIDAS;
  let puntos = 0;
  let bloqueado = false;
  let respuestas = {};         // "<caso>" → letra elegida (caso 3: lista de señales elegidas); el servidor califica
  let senales = [];            // señales elegidas en el caso de arrastre
  let abierto = false;
  let abiertoConEntrada = false;
  let ultimoBotonAbrir = null;
  let audios = null;

  /* ---------- Sonido ---------- */
  function sonido(correcto) {
    if (!audios) {
      audios = { ok: new Audio(`${RUTA}audio/correcto.mp3`), mal: new Audio(`${RUTA}audio/incorrecto.mp3`) };
    }
    const a = correcto ? audios.ok : audios.mal;
    try { a.currentTime = 0; a.play().catch(() => {}); } catch (e) { /* el navegador puede bloquear el audio */ }
  }

  function cargarDatos() {
    if (datos) return Promise.resolve(datos);
    return fetch(`${RUTA}casos.json`).then((r) => { if (!r.ok) throw new Error('casos ' + r.status); return r.json(); })
      .then((d) => { datos = d; return d; });
  }

  /* ---------- Marco ---------- */
  const $ = (id) => document.getElementById(id);
  const pantalla = () => $('br-pantalla');

  function armarMarco() {
    raiz.innerHTML = `
      <div class="br-barra">
        <span class="br-marca"><span aria-hidden="true">🚨</span> Alerta, se puede broncoaspirar</span>
        <div class="br-barra-acciones">
          <span class="br-dato" id="br-caso">Caso — de —</span>
          <span class="br-dato" id="br-vidas" aria-label="Vidas"></span>
          <span class="br-dato">⭐ <b id="br-puntos">0</b> puntos</span>
          <button class="br-control" type="button" data-br="salir"><span aria-hidden="true">✕</span> Salir</button>
        </div>
      </div>
      <div class="br-progreso" aria-hidden="true"><div id="br-relleno"></div></div>
      <div class="br-pantalla" id="br-pantalla"></div>`;
  }

  function pintar(html) {
    pantalla().innerHTML = html;
    const foco = pantalla().querySelector('[data-foco]');
    if (foco) foco.focus({ preventScroll: true });
    raiz.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function pintarMarcador() {
    $('br-vidas').textContent = '❤️'.repeat(vidas) + '🖤'.repeat(VIDAS - vidas);
    $('br-vidas').setAttribute('aria-label', vidas + (vidas === 1 ? ' vida' : ' vidas'));
    $('br-puntos').textContent = puntos;
  }

  /* ---------- Partida ---------- */
  function empezar() {
    indice = 0; vidas = VIDAS; puntos = 0; respuestas = {}; senales = []; bloqueado = false;
    pintarMarcador();
    mostrarCaso();
  }

  function mostrarCaso() {
    const c = datos.casos[indice];
    bloqueado = false;
    $('br-caso').textContent = `Caso ${indice + 1} de ${datos.casos.length}`;
    $('br-relleno').style.width = (indice / datos.casos.length * 100) + '%';
    const intro = indice === 0
      ? `<p class="br-intro">Identifica riesgos y toma decisiones seguras. Tienes <strong>${VIDAS} vidas</strong> y necesitas <strong>${UMBRAL} %</strong> para aprobar.</p>`
      : '';
    pintar(`
      <div class="br-tarjeta">
        ${intro}
        <h2 class="br-titulo" tabindex="-1" data-foco>${esc(c.titulo)}</h2>
        <img class="br-imagen" src="${RUTA}img/caso-${indice + 1}.jpg" alt="Escena ilustrada del caso: ${esc(c.titulo)}" width="1120" height="631">
        <p class="br-escenario">${esc(c.escenario)}</p>
        <h3 class="br-pregunta">${esc(c.pregunta)}</h3>
        ${indice === CASO_ARRASTRE ? '<div id="br-arrastre"></div>' : '<div class="br-opciones" id="br-opciones"></div>'}
        <div class="br-retro" id="br-retro" aria-live="polite" hidden></div>
        <button class="btn btn-acento br-siguiente" id="br-siguiente" type="button" data-br="siguiente" hidden></button>
      </div>`);
    if (indice === CASO_ARRASTRE) { senales = []; dibujarArrastre(); return; }
    // Las opciones se barajan, pero cada una conserva su letra original (la que se envía al servidor).
    $('br-opciones').innerHTML = barajar(c.opciones.map((t, i) => i)).map((orig, pos) =>
      `<button class="br-opcion" type="button" data-br-op="${orig}">${pos + 1}. ${esc(c.opciones[orig])}</button>`).join('');
  }

  function elegir(orig) {
    if (bloqueado) return;
    bloqueado = true;
    const c = datos.casos[indice];
    const ok = orig === c.correcta;
    respuestas[String(indice + 1)] = LETRAS[orig];
    raiz.querySelectorAll('.br-opcion').forEach((b) => {
      b.disabled = true;
      if (Number(b.dataset.brOp) === c.correcta) b.classList.add('is-correcta');
      if (Number(b.dataset.brOp) === orig && !ok) b.classList.add('is-mala');
    });
    resolver(ok, c.porque);
  }

  function resolver(ok, porque) {
    sonido(ok);
    if (ok) puntos += PUNTOS; else vidas--;
    pintarMarcador();
    const retro = $('br-retro');
    retro.className = 'br-retro' + (ok ? '' : ' is-error');
    retro.hidden = false;
    retro.innerHTML = `<strong>${ok ? `✓ ¡Correcto! +${PUNTOS} puntos` : '✕ Respuesta incorrecta. Pierdes una vida.'}</strong><p>${esc(porque)}</p>`;
    const sig = $('br-siguiente');
    sig.textContent = vidas === 0 ? 'Ver resultado' : (indice === datos.casos.length - 1 ? 'Finalizar evaluación' : 'Siguiente caso →');
    sig.hidden = false;
  }

  /* ---------- Caso de arrastre: 3 señales de alarma ---------- */
  function dibujarArrastre() {
    const zona = $('br-arrastre');
    const elegidas = senales.map((i) => `<span class="br-elegida">${esc(datos.senales[i])}</span>`).join('');
    zona.innerHTML = `
      <p class="br-ayuda">Arrastra 3 señales al recuadro. En celular o con teclado, tócalas para seleccionarlas.</p>
      <div class="br-zona" id="br-zona" aria-label="Zona para colocar tres señales">${elegidas || 'Arrastra aquí las 3 señales de alarma'}</div>
      <div class="br-senales">${datos.senales.map((n, i) => `
        <button type="button" draggable="${!bloqueado}" class="br-senal${senales.includes(i) ? ' is-elegida' : ''}" data-br-senal="${i}"${bloqueado ? ' disabled' : ''}>
          <img src="${RUTA}img/senal-${i + 1}.jpg" alt="" width="220" height="199"><span>${esc(n)}</span>
        </button>`).join('')}
      </div>
      <div class="br-acciones-arrastre">
        <button class="btn btn-acento" type="button" data-br="comprobar"${senales.length !== 3 || bloqueado ? ' disabled' : ''}>Comprobar las 3 señales</button>
        <button class="btn btn-outline" type="button" data-br="limpiar"${bloqueado ? ' disabled' : ''}>Limpiar selección</button>
      </div>`;
  }

  function alternarSenal(i) {
    if (bloqueado || !Number.isInteger(i) || i < 0 || i >= datos.senales.length) return;
    if (senales.includes(i)) senales = senales.filter((x) => x !== i);
    else if (senales.length < 3) senales.push(i);
    dibujarArrastre();
  }

  function comprobar() {
    if (bloqueado || senales.length !== 3) return;
    bloqueado = true;
    respuestas[String(indice + 1)] = senales.map(String);
    const ok = datos.senalesCorrectas.every((i) => senales.includes(i));
    dibujarArrastre();
    resolver(ok, datos.casos[indice].porque);
  }

  function siguiente() {
    if (vidas === 0 || indice === datos.casos.length - 1) mostrarResultado();
    else { indice++; mostrarCaso(); }
  }

  /* ---------- Resultado ---------- */
  function mostrarResultado() {
    $('br-relleno').style.width = '100%';
    const aprobado = puntos >= UMBRAL && vidas > 0;
    pintar(`
      <div class="br-tarjeta br-centro">
        <span class="br-etiqueta">Resultado final</span>
        <div class="br-medalla" aria-hidden="true">${aprobado ? '🏆' : '📘'}</div>
        <h2 class="br-titulo" tabindex="-1" data-foco>${aprobado ? 'APROBADO' : 'NO APROBADO'}</h2>
        <div class="br-grande">${puntos} %</div>
        <p>Respuestas correctas: ${puntos / PUNTOS} de ${datos.casos.length} · Vidas restantes: ${vidas}.
          ${aprobado ? '¡Felicitaciones, superaste la misión!' : 'Se recomienda reforzar las barreras preventivas y hacer un nuevo intento.'}</p>
        <p class="br-estado" id="br-estado" aria-live="polite">📤 Guardando tu resultado…</p>
      </div>
      <div class="br-acciones">
        <button class="btn btn-acento" type="button" data-br="reiniciar">🔄 Nuevo intento</button>
        <button class="btn btn-outline" type="button" data-br="salir">Volver a Simula</button>
      </div>`);
    if (aprobado) sonido(true);
    guardar();
  }

  // Un intento por partida: el servidor califica con lo elegido en cada caso y fija el máximo (5).
  // Si se acabaron las vidas, los casos sin responder simplemente no se envían (cuentan como no acertados).
  function guardar() {
    const estado = $('br-estado');
    if (!window.SusanaProgreso) { estado.textContent = ''; return; }
    window.SusanaProgreso.enviar('simula', 'broncoaspiracion', [{
      actividad: 'retos', puntaje: puntos / PUNTOS, max: datos.casos.length, respuestas
    }]).then(() => { const e = $('br-estado'); if (e) { e.textContent = '✅ Resultado registrado en tu perfil'; e.classList.add('is-ok'); } });
  }

  /* ---------- Apertura, cierre e historial ---------- */
  function abrirJuego(boton) {
    ultimoBotonAbrir = boton;
    cargarDatos().then(() => {
      armarMarco();
      catalogo.hidden = true;
      raiz.hidden = false;
      abierto = true;
      empezar();
      if (location.hash !== HASH_JUEGO) {
        abiertoConEntrada = true;
        location.hash = HASH_JUEGO;
      }
    }).catch(() => {
      armarMarco();
      catalogo.hidden = true;
      raiz.hidden = false;
      abierto = true;
      pintar('<p class="br-error">No se pudieron cargar los casos. Intenta de nuevo más tarde.</p>');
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
    raiz.hidden = true;
    raiz.replaceChildren();
    catalogo.hidden = false;
    if (ultimoBotonAbrir && vista && !vista.hidden) ultimoBotonAbrir.focus();
  }

  // Atrás desde el juego (a #simula) lo cierra; una entrada vieja a #simula/broncoaspiracion sin juego abierto se normaliza.
  window.addEventListener('hashchange', () => {
    if (!abierto) { if (location.hash === HASH_JUEGO) location.replace('#simula'); return; }
    if (location.hash === '#simula') cerrarJuego();
    else if (location.hash.split('/')[0] !== '#simula') cerrarJuego();   // a otra sección: se cierra (no hay partida que reanudar)
  });
  if (location.hash === HASH_JUEGO) location.replace('#simula');

  /* ---------- Eventos ---------- */
  const ACCIONES = { siguiente, reiniciar: empezar, salir: salirJuego, comprobar, limpiar: () => { if (!bloqueado) { senales = []; dibujarArrastre(); } } };

  raiz.addEventListener('click', (ev) => {
    const boton = ev.target.closest('[data-br]');
    if (boton) { if (!boton.disabled) ACCIONES[boton.dataset.br](boton); return; }
    const opcion = ev.target.closest('[data-br-op]');
    if (opcion) { elegir(Number(opcion.dataset.brOp)); return; }
    const senal = ev.target.closest('[data-br-senal]');
    if (senal) alternarSenal(Number(senal.dataset.brSenal));
  });

  raiz.addEventListener('dragstart', (ev) => {
    const senal = ev.target.closest('[data-br-senal]');
    if (senal) ev.dataTransfer.setData('text/plain', senal.dataset.brSenal);
  });
  raiz.addEventListener('dragover', (ev) => {
    if (ev.target.closest('#br-zona')) ev.preventDefault();
  });
  raiz.addEventListener('drop', (ev) => {
    if (!ev.target.closest('#br-zona')) return;
    ev.preventDefault();
    alternarSenal(Number(ev.dataTransfer.getData('text/plain')));
  });

  botonesAbrir.forEach((boton) => boton.addEventListener('click', () => abrirJuego(boton)));
})();
