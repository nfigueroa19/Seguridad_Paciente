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

    var hls = null, plyr = null, maximo = 0;

    function liberar() {
      if (hls) { hls.destroy(); hls = null; }
      if (plyr) { try { plyr.destroy(); } catch (e) { /* ya liberado */ } plyr = null; }
      video.pause();
      dlg.remove();
      abierta = false;
    }
    function cierre() { if (dlg.open) dlg.close(); }
    dlg.addEventListener('close', liberar);
    // Esc no cierra la ventana obligatoria.
    dlg.addEventListener('cancel', function (e) { if (obligatorio) e.preventDefault(); });
    if (cerrar) cerrar.addEventListener('click', cierre);

    if (obligatorio) {
      // Solo se avanza hasta donde ya se vio (con un pequeño margen para el avance normal).
      video.addEventListener('timeupdate', function () {
        if (!video.seeking && video.currentTime > maximo && video.currentTime - maximo < 1.5) maximo = video.currentTime;
      });
      video.addEventListener('seeking', function () {
        if (video.currentTime > maximo + 0.6) video.currentTime = maximo;
      });
      video.addEventListener('ended', function () {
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
  function iniciar(yo) {
    window.Susana.api('GET', 'video-introduccion').then(function (d) {
      datos = d || datos;
      if (!datos.video) return;
      itemVideo.hidden = false;
      // Solo el personal (rol «usuario») está obligado; admin y editor lo ven cuando quieran desde el menú.
      if (yo.rol === 'usuario' && !datos.visto) abrirVideo(true);
    }).catch(function () { /* sin conexión o sin sesión: el menú queda solo con WhatsApp */ });
  }

  if (window.Susana && window.Susana.yo) iniciar(window.Susana.yo);
  else document.addEventListener('susana:yo', function (e) { iniciar(e.detail); }, { once: true });
})();
