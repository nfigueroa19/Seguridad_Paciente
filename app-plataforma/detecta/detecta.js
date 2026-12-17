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
     (solo los datos que aplican al tipo) para el registro de resultados futuro,
   - al terminar también ofrece el sello «Reto completado» (botón de descarga en el cierre); al descargarlo queda
     registrado en el servidor (POST /api/sellos) y la tarjeta del escenario muestra el sello encima (GET /api/sellos).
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

  const SELLO = './assets/sello/sello-detecta-plantilla.webp?v=1';
  let sellos = new Set();    // escenarios cuyo sello ya descargó la persona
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
      <article class="game-card${sellos.has(e.id) ? ' dt-superado' : ''}">
        ${sellos.has(e.id) ? `<img class="dt-sello-tarjeta" src="${urlSello.get(e.id) || SELLO}" data-sello="${esc(e.id)}" alt="Reto completado" width="662" height="663">` : ''}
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

  /* ---------- Sellos de «Reto completado» ---------- */
  function cargarSellos() {
    return fetch('/api/sellos', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { sellos: [] }))
      .then((d) => { sellos = new Set(d.sellos || []); pintarCatalogo(); rotularSellos(); })
      .catch(() => { /* sin sellos: las tarjetas quedan como estaban */ });
  }

  // Dibuja el título del escenario en la barra blanca de la plantilla y devuelve el lienzo.
  function dibujarSello(titulo) {
    return new Promise((ok, fallo) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        // Barra blanca de la plantilla: centro (329, 493), cabe un texto de ~400 px de ancho.
        const familia = getComputedStyle(document.body).getPropertyValue('--fuente-titulos').trim() || 'Arial, sans-serif';
        let tam = 40;
        for (; tam > 18; tam--) { g.font = `800 ${tam}px ${familia}`; if (g.measureText(titulo).width <= 400) break; }
        g.fillStyle = '#1b5e20'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(titulo, 329, 494);
        ok(c);
      };
      img.onerror = () => fallo(new Error('No cargó la plantilla'));
      img.src = SELLO;
    });
  }

  // Sello con el título de cada escenario, para la tarjeta y el aviso (se dibuja una vez por escenario).
  const urlSello = new Map();
  function rotularSellos() {
    tarjetas.querySelectorAll('img[data-sello]').forEach((im) => rotular(im, im.dataset.sello));
  }
  function rotular(im, id) {
    const e = lista.find((x) => x.id === id) || (datos && datos.id === id ? datos : null) || { titulo: id };
    const titulo = e.titulo || (datos && idAbierto === id ? datos.titulo : id);
    if (urlSello.has(id)) { im.src = urlSello.get(id); return; }
    dibujarSello(titulo).then((c) => { const u = c.toDataURL('image/png'); urlSello.set(id, u); im.src = u; }).catch(() => {});
  }

  function pedirSello(id) {
    const enviar = () => fetch('/api/sellos', {
      method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ escenario: id })
    });
    // El resultado se guarda en paralelo al terminar: si aún no llegó, se reintenta una vez.
    return enviar().then((r) => (r.status === 403 ? new Promise((o) => setTimeout(o, 2500)).then(enviar) : r));
  }

  function descargarSello(boton) {
    const id = idAbierto, mensaje = boton.parentElement.querySelector('.dt-sello-msg');
    boton.disabled = true; mensaje.textContent = 'Preparando tu sello…';
    pedirSello(id).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return dibujarSello(datos.titulo).then((c) => new Promise((ok, fallo) => c.toBlob((b) => (b ? ok(b) : fallo(new Error('sin imagen'))), 'image/png')));
    }).then((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'sello-detecta-' + id + '.png';
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      sellos.add(id); pintarCatalogo(); rotularSellos();
      mensaje.textContent = '';
      boton.disabled = false;
    }).catch(() => {
      mensaje.textContent = 'No se pudo descargar el sello. Inténtalo de nuevo en unos segundos.';
      boton.disabled = false;
    });
  }

  // Al terminar el escenario, el cierre ofrece el sello. Cada tipo muestra su cierre en .dt-cierre o .dt-final.
  document.addEventListener('detecta:completado', (ev) => {
    const id = ev.detail && ev.detail.escenario;
    if (!id || id !== idAbierto || raiz.hidden) return;
    raiz.querySelectorAll('.dt-sello-aviso').forEach((n) => n.remove());
    const sitio = raiz.querySelector('.dt-cierre:not([hidden]), .dt-final:not([hidden])') || raiz.querySelector('.dt-cuerpo');
    sitio.insertAdjacentHTML('beforeend', `
      <div class="dt-sello-aviso">
        <img src="${SELLO}" data-aviso="1" alt="Sello Detecta: reto completado" width="662" height="663">
        <div>
          <strong>¡Ganaste tu sello!</strong>
          <button class="btn btn-acento btn-sm" type="button" data-dt="sello">🏅 Descargar sello</button>
          <span class="dt-sello-msg" role="status"></span>
        </div>
      </div>`);
    rotular(sitio.querySelector('img[data-aviso]'), id);
  });

  function cargarCatalogo() {
    if (!cargaCatalogo) {
      cargaCatalogo = pedir(RUTA + 'catalogo.json').then((c) => { lista = c.escenarios || []; pintarCatalogo(); return cargarSellos(); })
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

  const ACCIONES = { salir, ampliar: alternarAmpliado, sonido: alternarSonido, sello: descargarSello };
  raiz.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-dt]');
    if (b && ACCIONES[b.dataset.dt]) ACCIONES[b.dataset.dt](b);
  });

  // Con la pestaña oculta se pausa lo que suene.
  document.addEventListener('visibilitychange', () => { if (document.hidden) pararSonidos(); });
  window.addEventListener('hashchange', alCambiarHash);
  cargarCatalogo().then(alCambiarHash);
})();
