/* =====================================================================
   IDENTIFICACIÓN SEGURA — minijuego de la sección Simula
   8 prácticas clínicas de verificación cruzada de la identidad del paciente (admisión, manilla, medicamentos, diálogo,
   homónimos, muestras, traslado, discrepancias). En cada práctica se puede reintentar hasta acertar; la nota cuenta las
   prácticas resueltas al primer intento. Las prácticas viven en ./juegos/identificacion-segura/retos.json.
   Módulo autocontenido: IIFE sin globales y estilos con prefijo .is-.
   Contrato con la plataforma (solo DOM, hash y progreso.js):
   - [data-action="abrir-identificacion-segura"] abre el juego (portada y luego la práctica 1; sin formulario),
   - #simula-catalogo se oculta mientras se juega y #identificacion-segura lo aloja,
   - #simula/identificacion-segura es su entrada en el historial (el botón Atrás lo cierra y vuelve a Simula),
   - al terminar llama window.SusanaProgreso.enviar('simula', 'identificacion-segura', ...); la nota la calcula el
     servidor con la primera respuesta de cada práctica (clave en contenido-api/src/claves-sbar.js).
   ===================================================================== */
(function () {
  'use strict';

  const RUTA = './juegos/identificacion-segura/';
  const HASH_JUEGO = '#simula/identificacion-segura';
  const UMBRAL = 80;

  const raiz = document.getElementById('identificacion-segura');
  const catalogo = document.getElementById('simula-catalogo');
  const botonesAbrir = document.querySelectorAll('[data-action="abrir-identificacion-segura"]');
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

  let datos = null;            // retos.json (se pide al abrir)
  let indice = 0;
  let seleccion = [];          // índices ORIGINALES de las opciones elegidas (en orden de elección)
  let orden = [];              // orden en que se muestran las opciones (índices originales)
  let resuelto = false;
  let intentos = 0;            // intentos en la práctica actual
  let primeros = [];           // práctica → true si se resolvió al primer intento
  let respuestas = {};         // "<n>" → primera respuesta enviada (el servidor califica)
  let sonidoActivo = true;
  let abierto = false;
  let abiertoConEntrada = false;
  let ultimoBotonAbrir = null;
  let audios = null;

  /* ---------- Sonido ---------- */
  function sonido(correcto) {
    if (!sonidoActivo) return;
    if (!audios) audios = { ok: new Audio(`${RUTA}audio/correcto.mp3`), mal: new Audio(`${RUTA}audio/incorrecto.mp3`) };
    const a = correcto ? audios.ok : audios.mal;
    try { a.currentTime = 0; a.play().catch(() => {}); } catch (e) { /* el navegador puede bloquear el audio */ }
  }

  function cargarDatos() {
    if (datos) return Promise.resolve(datos);
    return fetch(`${RUTA}retos.json`).then((r) => { if (!r.ok) throw new Error('retos ' + r.status); return r.json(); })
      .then((d) => { datos = d; return d; });
  }

  /* ---------- Marco ---------- */
  const $ = (id) => document.getElementById(id);
  const pantalla = () => $('is-pantalla');

  function armarMarco() {
    raiz.innerHTML = `
      <div class="is-barra">
        <span class="is-marca"><span aria-hidden="true">🪪</span> Identificación segura</span>
        <div class="is-barra-acciones">
          <span class="is-dato" id="is-reto"></span>
          <button class="is-control" type="button" data-is="sonido" id="is-sonido" aria-pressed="true"><span aria-hidden="true">🔊</span> Sonido</button>
          <button class="is-control" type="button" data-is="salir"><span aria-hidden="true">✕</span> Salir</button>
        </div>
      </div>
      <div class="is-progreso" aria-hidden="true"><div id="is-relleno"></div></div>
      <div class="is-pantalla" id="is-pantalla"></div>`;
    sonidoActivo = true;
  }

  function pintar(html) {
    pantalla().innerHTML = html;
    const foco = pantalla().querySelector('[data-foco]');
    if (foco) foco.focus({ preventScroll: true });
    raiz.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /* ---------- Portada ---------- */
  function mostrarPortada() {
    $('is-reto').textContent = '';
    $('is-relleno').style.width = '0';
    pintar(`
      <div class="is-tarjeta is-portada">
        <div class="is-portada-img">
          <img src="${RUTA}img/portada.webp" alt="Identificación segura del paciente. Ocho momentos de verificación cruzada durante todo el ciclo de atención." width="880" height="495">
          <button class="is-entrar" type="button" data-is="empezar" aria-label="Ingresar al simulador" data-foco>Ingresar</button>
        </div>
        <p class="is-nota">${datos.retos.length} prácticas clínicas · 3 a 5 minutos · Pulsa Ingresar para comenzar</p>
      </div>`);
  }

  /* ---------- Partida ---------- */
  function empezar() {
    indice = 0; primeros = []; respuestas = {};
    mostrarReto();
  }

  function mostrarReto() {
    const r = datos.retos[indice];
    const n = datos.retos.length;
    seleccion = []; resuelto = false; intentos = 0;
    orden = r.opciones.map((o, i) => i);
    if (r.barajar) orden = barajar(orden);
    $('is-reto').textContent = `Práctica ${indice + 1} de ${n}`;
    $('is-relleno').style.width = (indice / n * 100) + '%';
    const pasos = datos.retos.map((_, j) => `<span class="${j < indice ? 'is-hecho' : ''}"></span>`).join('');
    pintar(`
      <div class="is-tarjeta">
        <div class="is-pasos" aria-hidden="true">${pasos}</div>
        <h2 class="is-titulo" tabindex="-1" data-foco>${esc(r.titulo)}</h2>
        <p class="is-caso">${esc(r.caso)}</p>
        <div class="is-escena">
          <img class="is-imagen" src="${RUTA}img/reto-${indice + 1}.webp" alt="Escenario clínico: ${esc(r.area)}" width="960" height="540">
          <div class="is-documento"><b>${esc(r.area)}</b><br>${esc(r.documento)}</div>
        </div>
        <h3 class="is-indicacion">${esc(r.indicacion)}</h3>
        <div id="is-actividad"></div>
        <div class="is-acciones">
          <button class="btn btn-acento" type="button" data-is="verificar" id="is-verificar">Verificar práctica</button>
          <button class="btn btn-outline" type="button" data-is="limpiar" id="is-limpiar">Limpiar</button>
        </div>
        <div class="is-retro" id="is-retro" role="status" aria-live="polite" hidden></div>
        <button class="btn btn-acento is-siguiente" id="is-siguiente" type="button" data-is="siguiente" hidden></button>
      </div>`);
    dibujar();
  }

  function dibujar() {
    const r = datos.retos[indice];
    const zona = $('is-actividad');
    if (r.zona) {
      const ficha = (j, k) => `<button type="button" class="is-ficha" draggable="${!resuelto}" data-is-op="${j}"${resuelto ? ' disabled' : ''}>${k === undefined ? '' : (r.tipo === 'orden' ? `${k + 1}. ` : '✓ ')}${esc(r.opciones[j])}</button>`;
      zona.innerHTML = `
        <div class="is-banco">
          <h4>Tarjetas disponibles</h4>
          <div class="is-bandeja" id="is-bandeja" data-destino="fuera">${orden.filter((j) => !seleccion.includes(j)).map((j) => ficha(j)).join('')}</div>
          <h4>${r.tipo === 'orden' ? 'Secuencia de acciones' : 'Ficha de identificación'}</h4>
          <div class="is-destino" id="is-destino" data-destino="dentro" data-vacio="Arrastra o toca las tarjetas para colocarlas aquí">${seleccion.map((j, k) => ficha(j, k)).join('')}</div>
          <small>Toca una tarjeta o arrástrala. Toca una tarjeta colocada para retirarla.</small>
        </div>`;
      return;
    }
    zona.innerHTML = `<div class="is-opciones">${orden.map((j) => {
      const on = seleccion.includes(j);
      const marca = r.tipo === 'multiple' ? (on ? '☑ ' : '☐ ') : (on ? '✓ ' : '');
      return `<button type="button" class="is-opcion${on ? ' is-elegida' : ''}" data-is-op="${j}" aria-pressed="${on}"${resuelto ? ' disabled' : ''}>${marca}${esc(r.opciones[j])}</button>`;
    }).join('')}</div>`;
  }

  function alternar(j) {
    if (resuelto) return;
    const r = datos.retos[indice];
    if (!Number.isInteger(j) || j < 0 || j >= r.opciones.length) return;
    if (r.tipo === 'unica') seleccion = [j];
    else if (seleccion.includes(j)) seleccion = seleccion.filter((x) => x !== j);
    else seleccion.push(j);
    dibujar();
  }

  function limpiar() {
    if (resuelto) return;
    seleccion = [];
    const retro = $('is-retro');
    retro.hidden = true; retro.textContent = '';
    dibujar();
  }

  // Lo que se manda al servidor: lista de índices (multiple), índices en orden unidos con "-" (orden) o un índice (unica).
  function formaRespuesta(r) {
    if (r.tipo === 'multiple') return seleccion.map(String);
    if (r.tipo === 'orden') return seleccion.join('-');
    return String(seleccion[0]);
  }

  function esCorrecta(r) {
    if (seleccion.length !== r.correctas.length) return false;
    if (r.tipo === 'orden') return seleccion.every((v, k) => v === r.correctas[k]);
    return r.correctas.every((v) => seleccion.includes(v));
  }

  function verificar() {
    if (resuelto) return;
    const r = datos.retos[indice];
    const retro = $('is-retro');
    if (!seleccion.length || (r.tipo === 'orden' && seleccion.length !== r.opciones.length)) {
      retro.className = 'is-retro is-error'; retro.hidden = false;
      retro.textContent = r.tipo === 'orden' ? 'Coloca todas las tarjetas en el orden que consideres correcto.' : 'Elige al menos una opción.';
      return;
    }
    intentos++;
    const ok = esCorrecta(r);
    if (intentos === 1) { respuestas[String(indice + 1)] = formaRespuesta(r); primeros[indice] = ok; }
    sonido(ok);
    retro.hidden = false;
    retro.className = 'is-retro' + (ok ? '' : ' is-error');
    retro.innerHTML = `<strong>${ok ? '✓ Práctica segura realizada.' : '✕ Revisa y vuelve a intentarlo.'}</strong><p>${esc(ok ? r.porque : r.pista)}</p>`;
    if (!ok) return;
    resuelto = true;
    dibujar();
    $('is-verificar').disabled = true; $('is-limpiar').disabled = true;
    $('is-relleno').style.width = ((indice + 1) / datos.retos.length * 100) + '%';
    const sig = $('is-siguiente');
    sig.textContent = indice === datos.retos.length - 1 ? 'Ver resultado' : 'Continuar →';
    sig.hidden = false;
    sig.focus({ preventScroll: true });
  }

  function siguiente() {
    if (!resuelto) return;
    if (indice === datos.retos.length - 1) mostrarResultado();
    else { indice++; mostrarReto(); }
  }

  /* ---------- Resultado ---------- */
  function mostrarResultado() {
    const total = datos.retos.length;
    const aciertos = primeros.filter(Boolean).length;
    const porcentaje = Math.round(aciertos / total * 100);
    const aprobado = porcentaje >= UMBRAL;
    $('is-reto').textContent = '';
    $('is-relleno').style.width = '100%';
    pintar(`
      <div class="is-tarjeta is-centro">
        <span class="is-etiqueta">Práctica completada</span>
        <div class="is-medalla" aria-hidden="true">${aprobado ? '🏆' : '📘'}</div>
        <h2 class="is-titulo" tabindex="-1" data-foco>${aprobado ? '¡Identificación segura lograda!' : 'Sigue practicando la identificación segura'}</h2>
        <div class="is-grande">${aciertos} / ${total}</div>
        <p>Prácticas resueltas al primer intento (${porcentaje} %). Recuerda verificar activamente la identidad y resolver discrepancias antes de continuar.</p>
        <h3 class="is-indicacion">8 momentos para recordar</h3>
        <ol class="is-momentos">${datos.momentos.map((m) => `<li>${esc(m)}</li>`).join('')}</ol>
        <p class="is-estado" id="is-estado" aria-live="polite">📤 Guardando tu resultado…</p>
      </div>
      <div class="is-acciones is-acciones-fin">
        <button class="btn btn-acento" type="button" data-is="reiniciar">🔄 Nuevo intento</button>
        <button class="btn btn-outline" type="button" data-is="salir">Volver a Simula</button>
      </div>`);
    if (aprobado) sonido(true);
    guardar(aciertos);
  }

  // Un intento por partida: el servidor califica con la primera respuesta de cada práctica y fija el máximo (8).
  function guardar(aciertos) {
    const estado = $('is-estado');
    if (!window.SusanaProgreso) { estado.textContent = ''; return; }
    window.SusanaProgreso.enviar('simula', 'identificacion-segura', [{
      actividad: 'practicas', puntaje: aciertos, max: datos.retos.length, respuestas
    }]).then(() => { const e = $('is-estado'); if (e) { e.textContent = '✅ Resultado registrado en tu perfil'; e.classList.add('is-ok'); } });
  }

  /* ---------- Apertura, cierre e historial ---------- */
  function abrirJuego(boton) {
    ultimoBotonAbrir = boton;
    cargarDatos().then(() => {
      armarMarco();
      catalogo.hidden = true;
      raiz.hidden = false;
      abierto = true;
      mostrarPortada();
      if (location.hash !== HASH_JUEGO) {
        abiertoConEntrada = true;
        location.hash = HASH_JUEGO;
      }
    }).catch(() => {
      armarMarco();
      catalogo.hidden = true;
      raiz.hidden = false;
      abierto = true;
      pintar('<p class="is-error">No se pudieron cargar las prácticas. Intenta de nuevo más tarde.</p>');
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

  // Atrás desde el juego (a #simula) lo cierra; una entrada vieja a #simula/identificacion-segura sin juego abierto se normaliza.
  window.addEventListener('hashchange', () => {
    if (!abierto) { if (location.hash === HASH_JUEGO) location.replace('#simula'); return; }
    if (location.hash === '#simula') cerrarJuego();
    else if (location.hash.split('/')[0] !== '#simula') cerrarJuego();   // a otra sección: se cierra (no hay partida que reanudar)
  });
  if (location.hash === HASH_JUEGO) location.replace('#simula');

  /* ---------- Eventos ---------- */
  const ACCIONES = {
    empezar, siguiente, verificar, limpiar, reiniciar: mostrarPortada, salir: salirJuego,
    sonido: (b) => {
      sonidoActivo = !sonidoActivo;
      b.setAttribute('aria-pressed', String(sonidoActivo));
      b.innerHTML = `<span aria-hidden="true">${sonidoActivo ? '🔊' : '🔇'}</span> Sonido`;
    },
  };

  raiz.addEventListener('click', (ev) => {
    const boton = ev.target.closest('[data-is]');
    if (boton) { if (!boton.disabled) ACCIONES[boton.dataset.is](boton); return; }
    const opcion = ev.target.closest('[data-is-op]');
    if (opcion && !opcion.disabled) alternar(Number(opcion.dataset.isOp));
  });

  raiz.addEventListener('dragstart', (ev) => {
    const ficha = ev.target.closest('[data-is-op]');
    if (ficha) ev.dataTransfer.setData('text/plain', ficha.dataset.isOp);
  });
  raiz.addEventListener('dragover', (ev) => {
    if (ev.target.closest('[data-destino]')) ev.preventDefault();
  });
  raiz.addEventListener('drop', (ev) => {
    const zona = ev.target.closest('[data-destino]');
    if (!zona || resuelto) return;
    ev.preventDefault();
    const crudo = ev.dataTransfer.getData('text/plain');
    if (!/^\d+$/.test(crudo)) return;
    const j = Number(crudo);
    if (!datos || j >= datos.retos[indice].opciones.length) return;
    const dentro = seleccion.includes(j);
    if (zona.dataset.destino === 'dentro' && !dentro) alternar(j);
    else if (zona.dataset.destino === 'fuera' && dentro) alternar(j);
  });

  botonesAbrir.forEach((boton) => boton.addEventListener('click', () => abrirJuego(boton)));
})();
