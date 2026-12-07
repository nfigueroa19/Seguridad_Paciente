/* =====================================================================
   DETECTA — escenarios de la sección Detecta
   Marco común para todos los escenarios. Cada escenario vive en
   ./detecta/<nombre>/ con su escenario.json y sus imágenes, y se anuncia
   en ./detecta/catalogo.json. Su campo "tipo" elige la mecánica, que se carga
   solo al abrir el escenario desde ./detecta/tipos/<tipo>.js:
     - zonas      → zonas tocables sobre una imagen (con o sin pregunta),
     - secuencia  → pasos uno tras otro con imagen, opciones y desenlace,
     - omisiones  → escuchar una entrega y marcar lo que faltó.
   Añadir un escenario de un tipo existente no requiere tocar este archivo.
   Módulo autocontenido: IIFE sin globales y estilos con prefijo .dt-.
   Contrato con la plataforma (solo DOM y hash):
   - #detecta-tarjetas aloja las tarjetas; #detecta-catalogo se oculta mientras se juega
     y #detecta-escenario aloja el escenario,
   - #detecta/<nombre> abre el escenario (el botón Atrás lo cierra y vuelve a #detecta),
   - al terminar dispara "detecta:completado" en document con
     detail = { escenario, titulo, tipo, total, aciertos, errores, pistas, desenlace }
     (solo los datos que aplican al tipo) para el registro de resultados futuro.
   ===================================================================== */
(function () {
  'use strict';

  const RUTA = './detecta/';
  const TIPOS = ['zonas', 'secuencia', 'omisiones'];
  const raiz = document.getElementById('detecta-escenario');
  const catalogo = document.getElementById('detecta-catalogo');
  const tarjetas = document.getElementById('detecta-tarjetas');
  if (!raiz || !catalogo || !tarjetas) return;
  const vista = raiz.closest('.view');

  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmt = (texto, valores) => String(texto).replace(/\{(\w+)\}/g, (m, k) => (k in valores ? valores[k] : m));

  let lista = [];            // catálogo
  let datos = null;          // escenario abierto (escenario.json)
  let idAbierto = null;
  let limpiezas = [];        // funciones a ejecutar al cerrar (listeners globales, voz, audio)
  let ultimoBoton = null;
  let abiertoConEntrada = false;
  let cargaCatalogo = null;
  let sonidoActivo = true;
  let audios = null;
  let aperturaEnCurso = 0;
  const cache = {};

  const pedir = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });

  /* ---------- Catálogo ---------- */
  function pintarCatalogo() {
    tarjetas.innerHTML = lista.map((e) => `
      <article class="game-card">
        <img class="game-card-cover" src="${RUTA}${esc(e.id)}/${esc(e.portada)}" alt="" width="1280" height="720" loading="lazy">
        <div class="game-card-body">
          <span class="game-card-tag">${esc(e.etiqueta)}</span>
          <h3>${esc(e.titulo)}</h3>
          <p>${esc(e.descripcion)}</p>
          <ul class="game-card-meta">${(e.datos || []).map((d) => `<li>${esc(d)}</li>`).join('')}</ul>
          <button class="btn btn-acento" type="button" data-detecta="${esc(e.id)}">▶ Explorar</button>
        </div>
      </article>`).join('');
  }

  function cargarCatalogo() {
    if (!cargaCatalogo) {
      cargaCatalogo = pedir(RUTA + 'catalogo.json').then((c) => { lista = c.escenarios || []; pintarCatalogo(); })
        .catch(() => { cargaCatalogo = null; tarjetas.innerHTML = '<p class="dt-error">No se pudieron cargar los escenarios. Recarga la página.</p>'; });
    }
    return cargaCatalogo;
  }

  /* ---------- Sonido compartido (acierto / error) ---------- */
  function sonar(ok) {
    if (!sonidoActivo) return;
    if (!audios) audios = { ok: new Audio(RUTA + 'audio/correcto.mp3'), mal: new Audio(RUTA + 'audio/incorrecto.mp3') };
    const a = ok ? audios.ok : audios.mal;
    a.currentTime = 0;
    a.play().catch(() => {});
  }
  function pararSonidos() { if (audios) { audios.ok.pause(); audios.mal.pause(); } }

  function alternarSonido() {
    sonidoActivo = !sonidoActivo;
    if (!sonidoActivo) pararSonidos();
    const b = raiz.querySelector('[data-dt="sonido"]');
    if (b) { b.setAttribute('aria-pressed', sonidoActivo); b.textContent = sonidoActivo ? '🔊 Sonido' : '🔇 Sin sonido'; }
  }

  /* ---------- Escenario ---------- */
  function contexto(id) {
    const base = RUTA + id + '/';
    return {
      id, base, datos, esc, fmt, sonar,
      cuerpo: raiz.querySelector('.dt-cuerpo'),
      alDestruir: (fn) => limpiezas.push(fn),
      // Aviso para el registro de resultados (a futuro): ver el contrato al inicio de este archivo.
      completar: (detalle) => document.dispatchEvent(new CustomEvent('detecta:completado', {
        detail: Object.assign({ escenario: id, titulo: datos.titulo, tipo: datos.tipo }, detalle)
      }))
    };
  }

  function pintarMarco() {
    raiz.innerHTML = `
      <div class="dt-barra">
        <span class="dt-marca">🧭 Detecta · ${esc(datos.etiqueta)}</span>
        <span class="dt-barra-acciones">
          ${datos.sonido ? `<button class="dt-control" type="button" data-dt="sonido" aria-pressed="${sonidoActivo}">${sonidoActivo ? '🔊 Sonido' : '🔇 Sin sonido'}</button>` : ''}
          <button class="dt-control" type="button" data-dt="ampliar" aria-pressed="false">⤢ Ampliar</button>
          <button class="dt-control" type="button" data-dt="salir">← Volver a Detecta</button>
        </span>
      </div>
      <div class="dt-cuerpo"></div>`;
  }

  /* ---------- Modo ampliado ----------
     Pantalla completa del navegador sobre el contenedor del escenario; si no existe (iPhone)
     o el navegador la niega, una capa fija que cubre la ventana (.dt-ampliado). */
  const hayPantallaCompleta = !!raiz.requestFullscreen;
  function ampliado() { return raiz.classList.contains('dt-ampliado'); }

  function ponerAmpliado(si) {
    raiz.classList.toggle('dt-ampliado', si);
    document.documentElement.classList.toggle('dt-sin-scroll', si && !hayPantallaCompleta);
    const b = raiz.querySelector('[data-dt="ampliar"]');
    if (b) { b.setAttribute('aria-pressed', si); b.textContent = si ? '⤡ Reducir' : '⤢ Ampliar'; }
    if (!si && document.fullscreenElement === raiz) document.exitFullscreen();
    if (si && hayPantallaCompleta && document.fullscreenElement !== raiz) {
      raiz.requestFullscreen().catch(() => document.documentElement.classList.add('dt-sin-scroll'));
    }
    raiz.scrollTop = 0;
  }
  function alternarAmpliado() { ponerAmpliado(!ampliado()); }

  document.addEventListener('fullscreenchange', () => {
    if (ampliado() && hayPantallaCompleta && document.fullscreenElement !== raiz) ponerAmpliado(false);
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && ampliado() && document.fullscreenElement !== raiz && !raiz.querySelector('dialog[open]')) ponerAmpliado(false);
  });

  /* ---------- Abrir y cerrar ---------- */
  function abrir(id, boton) {
    const turno = ++aperturaEnCurso;
    const cargado = cache[id] ? Promise.resolve(cache[id]) : pedir(RUTA + id + '/escenario.json').then((d) => (cache[id] = d));
    return cargado.then((d) => {
      if (!TIPOS.includes(d.tipo)) throw new Error('tipo desconocido: ' + d.tipo);
      return import('./tipos/' + d.tipo + '.js').then((m) => [d, m]);
    }).then(([d, m]) => {
      // El usuario ya se fue a otra parte, o pidió otro escenario mientras cargaba este.
      if (turno !== aperturaEnCurso || location.hash !== '#detecta/' + id) return;
      cerrarModulo();
      datos = d; idAbierto = id;
      if (boton) ultimoBoton = boton;
      pintarMarco();
      m.montar(contexto(id));
      catalogo.hidden = true; raiz.hidden = false;
      const t = raiz.querySelector('.dt-titulo');
      if (t) t.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }).catch(() => {
      if (turno !== aperturaEnCurso) return;
      tarjetas.insertAdjacentHTML('beforebegin', '<p class="dt-error">No se pudo abrir el escenario. Inténtalo de nuevo.</p>');
      location.replace('#detecta');
    });
  }

  function cerrarModulo() {
    limpiezas.forEach((fn) => { try { fn(); } catch (e) { /* una limpieza fallida no debe impedir cerrar */ } });
    limpiezas = [];
  }

  function cerrar() {
    abiertoConEntrada = false;
    aperturaEnCurso++;
    if (raiz.hidden) return;
    raiz.querySelectorAll('dialog[open]').forEach((d) => d.close());
    if (ampliado()) ponerAmpliado(false);
    cerrarModulo();
    pararSonidos();
    raiz.hidden = true; raiz.innerHTML = '';
    datos = null; idAbierto = null;
    catalogo.hidden = false;
    if (ultimoBoton && !vista.hidden) ultimoBoton.focus();
  }

  function salir() {
    if (abiertoConEntrada) history.back(); // el hashchange resultante lo cierra
    else { location.replace('#detecta'); cerrar(); }
  }

  // #detecta/<nombre> abre; #detecta (o cualquier otra sección) cierra. Un enlace directo también funciona.
  function alCambiarHash() {
    const m = location.hash.match(/^#detecta\/([a-z0-9-]+)$/);
    if (m) {
      if (idAbierto === m[1] && !raiz.hidden) return;
      cargarCatalogo().then(() => abrir(m[1]));
    } else if (!raiz.hidden) {
      cerrar();
    }
  }

  /* ---------- Eventos ---------- */
  tarjetas.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-detecta]');
    if (!b) return;
    ultimoBoton = b;
    abiertoConEntrada = true;
    location.hash = '#detecta/' + b.dataset.detecta;
  });

  const ACCIONES = { salir, ampliar: alternarAmpliado, sonido: alternarSonido };
  raiz.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-dt]');
    if (b && ACCIONES[b.dataset.dt]) ACCIONES[b.dataset.dt]();
  });

  // Con la pestaña oculta se pausa lo que suene.
  document.addEventListener('visibilitychange', () => { if (document.hidden) pararSonidos(); });
  window.addEventListener('hashchange', alCambiarHash);
  cargarCatalogo().then(alCambiarHash);
})();
