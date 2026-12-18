/* =====================================================================
   SUSANA SEGURA: menú «Ayuda» y video introductorio
   - El menú «❓ Ayuda» de la barra superior ofrece volver a ver el video y escribir por WhatsApp.
   - La primera vez que entra una persona (rol «usuario»), el video se abre en una ventana que no se
     puede cerrar: no se puede adelantar más allá de lo ya visto y «Continuar» se activa al llegar al
     final. El servidor guarda que ya lo vio (por cuenta, no por navegador): GET/POST /api/video-introduccion.
   - Si el video aún no existe o no está listo, no se muestra ni se exige nada.
   Todo se inserta con textContent, nunca con innerHTML.
   ===================================================================== */
(function () {
  'use strict';

  var HLSJS = './vendor/hlsjs/hls.min.js';
  var PLYR = './vendor/plyr/plyr.min.js';
  var ICONOS = './vendor/plyr/plyr.svg';
  var TIPO_HLS = 'application/vnd.apple.mpegurl';

  var datos = { video: null, visto: false };
  var abierta = false;
  var promesas = {};

  var boton = document.getElementById('ayuda-btn');
  var menu = document.getElementById('ayuda-menu');
  var itemVideo = document.getElementById('ayuda-video');
  if (!boton || !menu) return;

  /* ---------- Menú ---------- */
  function abrirMenu(abrir) {
    menu.hidden = !abrir;
    boton.setAttribute('aria-expanded', abrir ? 'true' : 'false');
  }
  boton.addEventListener('click', function (e) { e.stopPropagation(); abrirMenu(menu.hidden); });
  document.addEventListener('click', function (e) { if (!menu.hidden && !menu.contains(e.target)) abrirMenu(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !menu.hidden) { abrirMenu(false); boton.focus(); }
  });
  menu.addEventListener('click', function (e) { if (e.target.closest('.ayuda-item')) abrirMenu(false); });
  itemVideo.addEventListener('click', function () { abrirVideo(false); });

  /* ---------- Carga perezosa de scripts ---------- */
  function cargarScript(url) {
    if (!promesas[url]) {
      promesas[url] = new Promise(function (ok, mal) {
        var s = document.createElement('script');
        s.src = url;
        s.onload = ok;
        s.onerror = function () { delete promesas[url]; mal(new Error(url)); };
        document.head.appendChild(s);
      });
    }
    return promesas[url];
  }

  /* ---------- Ventana del video ---------- */
  function abrirVideo(obligatorio) {
    if (abierta || !datos.video) return;
    abierta = true;
    var S = window.Susana, h = S.h;

    var video = h('video', { playsinline: true, preload: 'none', poster: datos.video.poster, 'aria-label': 'Video introductorio de SUSANA SEGURA' });
    var estado = h('p', { class: 'ayuda-video-estado', 'aria-live': 'polite' });
    var continuar = h('button', { type: 'button', class: 'btn btn-acento', disabled: obligatorio }, obligatorio ? 'Continuar' : 'Cerrar');
    var cerrar = obligatorio ? null : h('button', { type: 'button', class: 'ss-cerrar', 'aria-label': 'Cerrar' }, '✕');
    var dlg = h('dialog', { class: 'ayuda-video', 'aria-label': 'Video introductorio' },
      h('div', { class: 'ayuda-video-cab' }, h('h2', {}, 'Bienvenido/a a SUSANA SEGURA'), cerrar),
      h('div', { class: 'ayuda-video-cuerpo' }, video, estado),
      h('div', { class: 'ayuda-video-pie' },
        obligatorio ? h('p', {}, 'Mira el video completo para continuar') : null,
        continuar));
    document.body.append(dlg);

    var hls = null, plyr = null, maximo = 0, completo = !obligatorio;

    function liberar() {
      if (hls) { hls.destroy(); hls = null; }
      if (plyr) { try { plyr.destroy(); } catch (e) { /* ya liberado */ } plyr = null; }
      video.pause();
      dlg.remove();
      abierta = false;
      // Los anuncios en ventana (anuncios.js) esperan a que termine el video obligatorio.
      if (window.SusanaAyuda) window.SusanaAyuda.pendiente = false;
      document.dispatchEvent(new Event('ayuda:video-cerrado'));
    }
    function cierre() { if (dlg.open) dlg.close(); }
    dlg.addEventListener('close', function () {
      // Un segundo Esc seguido hace que el navegador cierre el <dialog> aunque se haya cancelado el primero:
      // si el video no se vio completo, la ventana se vuelve a abrir en el mismo punto.
      if (obligatorio && !completo) { dlg.showModal(); return; }
      liberar();
    });
    dlg.addEventListener('cancel', function (e) { if (obligatorio) e.preventDefault(); });
    dlg.addEventListener('keydown', function (e) { if (obligatorio && e.key === 'Escape') e.preventDefault(); });
    if (cerrar) cerrar.addEventListener('click', cierre);

    if (obligatorio) {
      // Solo se avanza hasta donde ya se vio, y solo cuenta lo visto a velocidad normal (1x).
      video.addEventListener('timeupdate', function () {
        if (video.playbackRate === 1 && !video.seeking && video.currentTime > maximo && video.currentTime - maximo < 1.5) maximo = video.currentTime;
      });
      video.addEventListener('ratechange', function () { if (video.playbackRate !== 1) video.playbackRate = 1; });
      video.addEventListener('seeking', function () {
        if (video.currentTime > maximo + 0.6) video.currentTime = maximo;
      });
      video.addEventListener('ended', function () {
        // Cuenta como visto solo si el recorrido de principio a fin fue continuo y a 1x.
        if (!(maximo >= video.duration - 2)) { maximo = 0; video.currentTime = 0; estado.textContent = 'Para continuar, mira el video completo sin adelantarlo.'; return; }
        completo = true;
        continuar.disabled = false;
        continuar.focus();
      });
      continuar.addEventListener('click', function () {
        S.accion(continuar, function () {
          return S.api('POST', 'video-introduccion').then(function () { datos.visto = true; cierre(); });
        });
      });
    } else {
      continuar.addEventListener('click', cierre);
    }

    /* Pantalla completa: la nativa del navegador y, si este no la concede (p. ej. el navegador integrado o un visor
       incrustado), una de respaldo que ocupa toda la ventana con el estilo de Plyr. */
    var CLASE_RESPALDO = 'plyr--fullscreen-fallback';
    function contenedor() { return dlg.querySelector('.plyr'); }
    function salirDePantallaCompleta() {
      var c = contenedor();
      if (c) c.classList.remove(CLASE_RESPALDO);
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
    }
    dlg.addEventListener('click', function (e) {
      if (!e.target.closest('[data-plyr="fullscreen"]')) return;
      var c = contenedor();
      if (!c) return;
      if (c.classList.contains(CLASE_RESPALDO)) { e.stopImmediatePropagation(); e.preventDefault(); c.classList.remove(CLASE_RESPALDO); return; }
      if (document.fullscreenElement) return; // Plyr sale de la nativa
      setTimeout(function () { if (!document.fullscreenElement && dlg.isConnected) c.classList.add(CLASE_RESPALDO); }, 600);
    }, true);
    dlg.addEventListener('keydown', function (e) {
      var c = contenedor();
      if (e.key === 'Escape' && c && c.classList.contains(CLASE_RESPALDO)) { e.preventDefault(); c.classList.remove(CLASE_RESPALDO); }
    });
    // Al terminar, se sale de pantalla completa para que se vea el botón «Continuar».
    video.addEventListener('ended', salirDePantallaCompleta);

    dlg.showModal();

    function reproducir() {
      var p = video.play();
      if (p && p.catch) p.catch(function () { /* el navegador exige pulsar play: los controles ya están */ });
    }
    function conPlyr() {
      return cargarScript(PLYR).then(function () {
        if (!window.Plyr || !dlg.isConnected) return;
        plyr = new window.Plyr(video, {
          controls: obligatorio
            ? ['play-large', 'play', 'progress', 'current-time', 'mute', 'volume', 'fullscreen']
            : ['play-large', 'rewind', 'play', 'fast-forward', 'progress', 'current-time', 'mute', 'volume', 'settings', 'fullscreen'],
          settings: ['speed'],
          seekTime: 10,
          iconUrl: ICONOS,
          blankVideo: '',
          ratio: '16:9',
          clickToPlay: false, // el clic sobre el video lo maneja clicSobreElVideo() más abajo, por coordenadas
          keyboard: { focused: true, global: false },
          i18n: {
            rewind: 'Retroceder {seektime} s', play: 'Reproducir', pause: 'Pausa', fastForward: 'Avanzar {seektime} s',
            seek: 'Buscar', played: 'Reproducido', buffered: 'En búfer', currentTime: 'Tiempo actual', duration: 'Duración',
            volume: 'Volumen', mute: 'Silenciar', unmute: 'Activar sonido', enterFullscreen: 'Pantalla completa',
            exitFullscreen: 'Salir de pantalla completa', settings: 'Configuración', speed: 'Velocidad', normal: 'Normal',
            menuBack: 'Volver al menú anterior'
          }
        });
        plyr.poster = datos.video.poster;
        // Clic en cualquier parte del video: pausa o reanuda. Se decide por las coordenadas del clic (no por el elemento
        // sobre el que cae) para que funcione igual con el zoom de la interfaz en pantallas grandes.
        dlg.addEventListener('click', function (e) {
          if (e.target.closest && e.target.closest('button, input, label, a, .plyr__controls, .plyr__menu')) return;
          var cont = dlg.querySelector('.plyr__video-wrapper');
          if (!cont || !plyr) return;
          var r = cont.getBoundingClientRect();
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
          var barra = dlg.querySelector('.plyr__controls');
          if (barra && barra.getBoundingClientRect().height && e.clientY >= barra.getBoundingClientRect().top && barra.getBoundingClientRect().top < r.bottom && getComputedStyle(barra).opacity !== '0') return;
          plyr.togglePlay();
        });
      }).catch(function () { video.controls = true; /* sin Plyr, controles nativos */ });
    }

    var nativo = !window.MediaSource && video.canPlayType(TIPO_HLS) !== '';
    estado.textContent = 'Preparando video…';
    conPlyr().then(function () {
      if (nativo) { video.src = datos.video.master; estado.textContent = ''; reproducir(); return; }
      return cargarScript(HLSJS).then(function () {
        if (!dlg.isConnected) return;
        var Hls = window.Hls;
        if (!Hls || !Hls.isSupported()) { estado.textContent = 'Este navegador no puede reproducir el video. Prueba con una versión más reciente de Chrome, Edge, Firefox o Safari.'; return; }
        var instancia = new Hls({ abrEwmaDefaultEstimate: 8000000 });
        hls = instancia;
        instancia.on(Hls.Events.MANIFEST_PARSED, function (_, d) {
          instancia.startLevel = d.levels.length - 1;
          estado.textContent = '';
          reproducir();
        });
        instancia.on(Hls.Events.ERROR, function (_, d) {
          if (!d.fatal) return;
          if (d.type === Hls.ErrorTypes.NETWORK_ERROR) { estado.textContent = 'Problema de red. Reintentando…'; instancia.startLoad(); }
          else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) instancia.recoverMediaError();
          else { estado.textContent = 'No se pudo reproducir el video. Recarga la página e inténtalo de nuevo.'; }
        });
        instancia.loadSource(datos.video.master);
        instancia.attachMedia(video);
      });
    }).catch(function () { estado.textContent = 'No se pudo cargar el reproductor. Recarga la página e inténtalo de nuevo.'; });
  }

  /* ---------- Arranque: consulta al servidor cuando ya se sabe quién entró ---------- */
  // El splash espera a esta promesa (máx. 2,5 s) para saber si debe ceder el paso al video apenas se retire.
  var terminarConsulta;
  window.SusanaAyuda = { listo: new Promise(function (ok) { terminarConsulta = ok; }) };

  function iniciar(yo) {
    window.Susana.api('GET', 'video-introduccion').then(function (d) {
      datos = d || datos;
      if (!datos.video) return;
      itemVideo.hidden = false;
      // Solo el personal (rol «usuario») está obligado; admin y editor lo ven cuando quieran desde el menú.
      if (yo.rol === 'usuario' && !datos.visto) { window.SusanaAyuda.pendiente = true; despuesDelSplash(function () { abrirVideo(true); }); }
    }).catch(function () { /* sin conexión o sin sesión: el menú queda solo con WhatsApp */ })
      .then(terminarConsulta);
  }

  // El video no se abre encima de los créditos del splash: espera a que empiece a retirarse y entra de una, sin pasar por Inicio.
  function despuesDelSplash(hacer) {
    var sp = document.getElementById('splash');
    if (!sp || !sp.classList.contains('show')) hacer();
    else document.addEventListener('splash:ocultando', hacer, { once: true });
  }

  if (window.Susana && window.Susana.yo) iniciar(window.Susana.yo);
  else document.addEventListener('susana:yo', function (e) { iniciar(e.detail); }, { once: true });
})();
