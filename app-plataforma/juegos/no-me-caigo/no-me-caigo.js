/* =====================================================================
   MISIÓN ¡NO ME CAIGO! — minijuego de la sección Simula
   6 niveles (habitación, pasillo, baño, niños, gestantes y personal de salud). En cada uno hay 6 tarjetas: 3 seguras y
   3 de riesgo; hay que tocar las 3 seguras. Una de riesgo cuesta una vida; sin vidas se repite el nivel. Los niveles viven
   en ./juegos/no-me-caigo/niveles.json. Módulo autocontenido: IIFE sin globales y estilos con prefijo .nc-.
   Contrato con la plataforma (solo DOM, hash y progreso.js):
   - [data-action="abrir-no-me-caigo"] abre el juego (sin formulario previo: entra directo al nivel 1),
   - #simula-catalogo se oculta mientras se juega y #no-me-caigo lo aloja,
   - #simula/no-me-caigo es su entrada en el historial (el botón Atrás lo cierra y vuelve a Simula),
   - al terminar llama window.SusanaProgreso.enviar('simula', 'no-me-caigo', ...); la nota la calcula el servidor con
     las tarjetas que la persona tocó (regla "errores", clave en contenido-api/src/claves-sbar.js).
   ===================================================================== */
(function () {
  'use strict';

  const RUTA = './juegos/no-me-caigo/';
  const HASH_JUEGO = '#simula/no-me-caigo';
  const VIDAS = 3;
  const PUNTOS = 150;          // por tarjeta segura encontrada (como en el original)
  const SEGURAS_POR_NIVEL = 3;

  const raiz = document.getElementById('no-me-caigo');
  const catalogo = document.getElementById('simula-catalogo');
  const botonesAbrir = document.querySelectorAll('[data-action="abrir-no-me-caigo"]');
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

  let datos = null;            // niveles.json (se pide al abrir)
  let nivel = 0;               // índice del nivel en curso
  let vidas = VIDAS;
  let puntos = 0;
  let encontradas = 0;         // seguras halladas en el nivel actual
  let respuestas = {};         // "<nivel>-<tarjeta>" → 1, cada tarjeta que se tocó (el servidor califica con esto)
  let tarjetas = [];           // tarjetas del nivel, ya barajadas
  let voz = true;              // lectura en voz alta de la retroalimentación
  let abierto = false;
  let abiertoConEntrada = false;
  let ultimoBotonAbrir = null;
  let audios = null;

  /* ---------- Sonido y voz ---------- */
  function sonido(correcto) {
    if (!audios) {
      audios = { ok: new Audio(`${RUTA}audio/correcto.mp3`), mal: new Audio(`${RUTA}audio/incorrecto.mp3`) };
      audios.ok.volume = 0.6; audios.mal.volume = 0.6;
    }
    const a = correcto ? audios.ok : audios.mal;
    try { a.currentTime = 0; a.play().catch(() => {}); } catch (e) { /* el navegador puede bloquear el audio */ }
  }

  const hayVoz = () => 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function';
  function hablar(texto) {
    if (!voz || !hayVoz()) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(texto);
      u.lang = 'es-ES'; u.rate = 1;
      window.speechSynthesis.speak(u);
    } catch (e) { /* sin voz disponible */ }
  }
  function callar() { try { if (hayVoz()) window.speechSynthesis.cancel(); } catch (e) { /* nada */ } }

  function cargarDatos() {
    if (datos) return Promise.resolve(datos);
    return fetch(`${RUTA}niveles.json`).then((r) => { if (!r.ok) throw new Error('niveles ' + r.status); return r.json(); })
      .then((d) => { datos = d; return d; });
  }

  /* ---------- Marco ---------- */
  const $ = (id) => document.getElementById(id);
  const pantalla = () => $('nc-pantalla');

  function armarMarco() {
    raiz.innerHTML = `
      <div class="nc-barra">
        <span class="nc-marca"><span aria-hidden="true">🛡️</span> Misión ¡No me caigo!</span>
        <div class="nc-barra-acciones">
          <span class="nc-dato" id="nc-nivel">Nivel — de —</span>
          <span class="nc-dato" id="nc-vidas" aria-label="Vidas"></span>
          <span class="nc-dato">⭐ <b id="nc-puntos">0</b> puntos</span>
          ${hayVoz() ? '<button class="nc-control" type="button" data-nc="voz" id="nc-voz" aria-pressed="true">🔊 Voz</button>' : ''}
          <button class="nc-control" type="button" data-nc="salir"><span aria-hidden="true">✕</span> Salir</button>
        </div>
      </div>
      <div class="nc-progreso" aria-hidden="true"><div id="nc-relleno"></div></div>
      <div class="nc-pantalla" id="nc-pantalla"></div>`;
  }

  function pintar(html) {
    pantalla().innerHTML = html;
    const foco = pantalla().querySelector('[data-foco]');
    if (foco) foco.focus({ preventScroll: true });
    raiz.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function pintarMarcador() {
    $('nc-vidas').textContent = '❤️'.repeat(vidas) + '🖤'.repeat(VIDAS - vidas);
    $('nc-vidas').setAttribute('aria-label', vidas + (vidas === 1 ? ' vida' : ' vidas'));
    $('nc-puntos').textContent = puntos;
  }

  /* ---------- Partida ---------- */
  function empezar() {
    nivel = 0; vidas = VIDAS; puntos = 0; respuestas = {};
    pintarMarcador();
    mostrarNivel(true);
  }

  function mostrarNivel(hablarEnunciado) {
    const n = datos.niveles[nivel];
    encontradas = 0;
    $('nc-nivel').textContent = `Nivel ${nivel + 1} de ${datos.niveles.length}`;
    $('nc-relleno').style.width = (nivel / datos.niveles.length * 100) + '%';
    const intro = nivel === 0
      ? `<p class="nc-intro">Toca las <strong>3 tarjetas seguras</strong> de cada escena. Si tocas una de riesgo pierdes una de tus <strong>${VIDAS} vidas</strong>; sin vidas, se repite el nivel.</p>`
      : '';
    tarjetas = barajar(n.items);
    pintar(`
      <div class="nc-tarjeta">
        ${intro}
        <span class="nc-etiqueta">${n.icono} Nivel ${nivel + 1} · ${esc(n.titulo)}</span>
        <h2 class="nc-titulo" tabindex="-1" data-foco>${esc(n.instruccion)}</h2>
        <img class="nc-escena" src="${RUTA}img/escena-${esc(n.escena)}.webp" alt="${esc(datos.escenas[n.escena] || '')}" width="1120" height="630">
        <p class="nc-contador" id="nc-contador" aria-live="polite"></p>
        <div class="nc-items" id="nc-items">${tarjetas.map((t, i) => `
          <button class="nc-item" type="button" data-nc-item="${i}">
            <img src="${RUTA}img/${esc(t.img)}.webp" alt="" width="110" height="105"><span>${esc(t.nombre)}</span>
          </button>`).join('')}
        </div>
        <div class="nc-retro" id="nc-retro" aria-live="polite" hidden></div>
        <button class="btn btn-acento nc-siguiente" id="nc-siguiente" type="button" hidden></button>
      </div>`);
    pintarContador();
    if (hablarEnunciado) hablar(n.voz);
  }

  function pintarContador() {
    const c = $('nc-contador');
    if (c) c.textContent = `Seguras encontradas: ${encontradas} de ${SEGURAS_POR_NIVEL}`;
  }

  function tocar(i) {
    const t = tarjetas[i];
    const boton = raiz.querySelector(`[data-nc-item="${i}"]`);
    if (!t || !boton || boton.disabled) return;
    boton.disabled = true;
    respuestas[`${nivel + 1}-${t.id}`] = 1;
    sonido(t.segura);
    const retro = $('nc-retro');
    retro.hidden = false;
    if (t.segura) {
      boton.classList.add('is-segura');
      puntos += PUNTOS; encontradas++;
      retro.className = 'nc-retro';
      retro.innerHTML = `<strong>✓ ¡Correcto! +${PUNTOS} puntos</strong><p>${esc(t.voz)}</p>`;
    } else {
      boton.classList.add('is-riesgo');
      vidas--;
      retro.className = 'nc-retro is-error';
      retro.innerHTML = `<strong>✕ Esa es de riesgo. Pierdes una vida.</strong><p>${esc(t.voz)}</p>`;
    }
    pintarMarcador();
    pintarContador();
    hablar(t.voz);

    const sig = $('nc-siguiente');
    if (vidas === 0) {
      raiz.querySelectorAll('.nc-item').forEach((b) => { b.disabled = true; });
      sig.textContent = '🔄 Reintentar este nivel';
      sig.dataset.nc = 'reintentar';
      sig.hidden = false;
      retro.innerHTML += '<p><strong>Te quedaste sin vidas.</strong> Volvamos a intentarlo para aprender juntos.</p>';
    } else if (encontradas >= SEGURAS_POR_NIVEL) {
      raiz.querySelectorAll('.nc-item').forEach((b) => { b.disabled = true; });
      sig.textContent = nivel === datos.niveles.length - 1 ? 'Ver resultado →' : 'Siguiente nivel →';
      sig.dataset.nc = 'siguiente';
      sig.hidden = false;
    }
  }

  function reintentar() {
    vidas = VIDAS;
    pintarMarcador();
    mostrarNivel(true);
  }

  function siguiente() {
    if (nivel === datos.niveles.length - 1) mostrarResultado();
    else { nivel++; mostrarNivel(true); }
  }

  /* ---------- Resultado ---------- */
  // Misma cuenta que hace el servidor: 18 seguras menos las tarjetas de riesgo distintas que se tocaron (con tolerancia).
  function notaLocal() {
    const total = datos.niveles.reduce((s, n) => s + n.items.filter((i) => i.segura).length, 0);
    const claves = new Set();
    datos.niveles.forEach((n, k) => n.items.forEach((i) => { if (i.segura) claves.add(`${k + 1}-${i.id}`); }));
    const errores = Object.keys(respuestas).filter((k) => !claves.has(k)).length;
    // Con tolerancia (igual que puntajeConTolerancia en el servidor): el primer error no resta y nunca baja de la mitad.
    return { nota: Math.max(Math.ceil(total / 2), total - Math.max(0, errores - 1)), total, errores };
  }

  function mostrarResultado() {
    $('nc-relleno').style.width = '100%';
    const r = notaLocal();
    const resumen = datos.resumen.map((c) => `
      <div class="nc-resumen-item"><img src="${RUTA}img/${esc(c.img)}.webp" alt="" width="56" height="56" loading="lazy"><span>${esc(c.texto)}</span></div>`).join('');
    pintar(`
      <div class="nc-tarjeta nc-centro">
        <span class="nc-etiqueta">Misión cumplida</span>
        <div class="nc-medalla" aria-hidden="true">🎉</div>
        <h2 class="nc-titulo" tabindex="-1" data-foco>¡Felicidades! Completaste la misión ¡No me caigo!</h2>
        <div class="nc-grande">${r.nota} / ${r.total}</div>
        <p>Puntaje obtenido: <strong>${puntos} pts</strong> · Tarjetas de riesgo tocadas: ${r.errores}.</p>
        <p class="nc-estado" id="nc-estado" aria-live="polite">📤 Guardando tu resultado…</p>
      </div>
      <div class="nc-tarjeta">
        <h3 class="nc-pregunta">Barreras clave para prevenir caídas</h3>
        <div class="nc-resumen">${resumen}</div>
      </div>
      <div class="nc-acciones">
        <button class="btn btn-acento" type="button" data-nc="reiniciar">🔄 Nuevo intento</button>
        <button class="btn btn-outline" type="button" data-nc="salir">Volver a Simula</button>
      </div>`);
    sonido(true);
    hablar('¡Felicidades! Has completado con éxito la Misión No Me Caigo.');
    guardar(r);
  }

  // Un intento por partida: el servidor califica con las tarjetas tocadas y fija el máximo (18).
  function guardar(r) {
    const estado = $('nc-estado');
    if (!window.SusanaProgreso) { estado.textContent = ''; return; }
    window.SusanaProgreso.enviar('simula', 'no-me-caigo', [{
      actividad: 'mision', puntaje: r.nota, max: r.total, respuestas
    }]).then(() => { const e = $('nc-estado'); if (e) { e.textContent = '✅ Resultado registrado en tu perfil'; e.classList.add('is-ok'); } });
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
      pintar('<p class="nc-error">No se pudieron cargar los niveles. Intenta de nuevo más tarde.</p>');
    });
  }

  function salirJuego() {
    callar();
    if (abierto && abiertoConEntrada) history.back();   // el hashchange resultante cierra el juego
    else {
      if (location.hash === HASH_JUEGO) location.replace('#simula');
      cerrarJuego();
    }
  }

  function cerrarJuego() {
    callar();
    abiertoConEntrada = false;
    if (!abierto) return;
    abierto = false;
    raiz.hidden = true;
    raiz.replaceChildren();
    catalogo.hidden = false;
    if (ultimoBotonAbrir && vista && !vista.hidden) ultimoBotonAbrir.focus();
  }

  // Atrás desde el juego (a #simula) lo cierra; una entrada vieja a #simula/no-me-caigo sin juego abierto se normaliza.
  window.addEventListener('hashchange', () => {
    if (!abierto) { if (location.hash === HASH_JUEGO) location.replace('#simula'); return; }
    if (location.hash === '#simula') cerrarJuego();
    else if (location.hash.split('/')[0] !== '#simula') cerrarJuego();   // a otra sección: se cierra (no hay partida que reanudar)
  });
  if (location.hash === HASH_JUEGO) location.replace('#simula');

  /* ---------- Eventos ---------- */
  const ACCIONES = {
    siguiente, reintentar, reiniciar: empezar, salir: salirJuego,
    voz: (boton) => {
      voz = !voz;
      boton.setAttribute('aria-pressed', String(voz));
      boton.textContent = voz ? '🔊 Voz' : '🔇 Voz';
      if (!voz) callar();
    },
  };

  raiz.addEventListener('click', (ev) => {
    const boton = ev.target.closest('[data-nc]');
    if (boton) { if (!boton.disabled && ACCIONES[boton.dataset.nc]) ACCIONES[boton.dataset.nc](boton); return; }
    const item = ev.target.closest('[data-nc-item]');
    if (item) tocar(Number(item.dataset.ncItem));
  });

  botonesAbrir.forEach((boton) => boton.addEventListener('click', () => abrirJuego(boton)));
})();
