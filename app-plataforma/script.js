/* =====================================================================
   SUSANA SEGURA — interacción visual básica
   Solo muestra la sección activa del sidebar y abre/cierra el menú en móvil.
   Sin estado, almacenamiento ni lógica de negocio.
   ===================================================================== */
(function () {
  'use strict';

  var VISTA_INICIAL = 'inicio';

  var shell = document.querySelector('.shell');
  var botonMenu = document.querySelector('[data-action="menu"]');
  var enlaces = document.querySelectorAll('.sidebar-nav a');
  var vistas = document.querySelectorAll('.view');
  var crumb = document.getElementById('crumb-actual');
  var contenido = document.getElementById('content');

  /* ---------- Secciones ---------- */
  function existeVista(id) {
    return document.getElementById('view-' + id) !== null;
  }

  function mostrarVista(id, moverFoco) {
    var titulo = '';

    vistas.forEach(function (vista) {
      var activa = vista.id === 'view-' + id;
      vista.hidden = !activa;
      if (activa) titulo = vista.dataset.title;
    });

    enlaces.forEach(function (enlace) {
      var activo = enlace.getAttribute('href') === '#' + id;
      enlace.classList.toggle('active', activo);
      if (activo) enlace.setAttribute('aria-current', 'page');
      else enlace.removeAttribute('aria-current');
    });

    if (crumb) crumb.textContent = titulo;
    document.title = titulo + ' · Susana Segura';
    cerrarMenu();

    if (moverFoco) {
      window.scrollTo(0, 0);
      contenido.focus({ preventScroll: true });
    }
  }

  // El hash puede llevar un subnivel (#curso/<id>, #simula/jugar): la sección es lo anterior a la "/".
  function vistaDeHash() {
    return location.hash.slice(1).split('/')[0];
  }

  // Los hashes que no son secciones (p. ej. #content del enlace "Ir al contenido") no cambian la vista.
  function alCambiarHash() {
    var id = vistaDeHash();
    if (id === '' && !location.hash) id = VISTA_INICIAL;   // dirección limpia = Inicio
    if (existeVista(id)) mostrarVista(id, true);
    limpiarHashInicio();
  }

  // Inicio se muestra con la dirección limpia (sin "#inicio"); el resto de secciones sigue con su hash.
  function limpiarHashInicio() {
    if (location.hash === '#inicio') {
      history.replaceState(history.state, '', location.pathname + location.search);
    }
  }

  /* ---------- Historial para ventanas (presentaciones, visor) ----------
     Cada ventana modal añade una entrada al historial al abrirse, así "Atrás" la cierra
     en vez de sacar al usuario de la aplicación. Los subniveles de página (detalle de un
     curso, juego) usan el hash (#curso/<id>, #simula/jugar) y no pasan por aquí. */
  var pilaVentanas = [];
  var ignorarPop = 0;
  var cerrandoPorAtras = false;

  window.SusanaHistoria = {
    // Registra una ventana recién abierta; "cerrar" la cierra desde el botón Atrás. Devuelve su ficha.
    abrir: function (cerrar) {
      var ficha = { cerrar: cerrar };
      pilaVentanas.push(ficha);
      history.pushState({ susanaVentana: pilaVentanas.length }, '');
      return ficha;
    },
    // La ventana se cerró (botón, Esc…): se retira su entrada del historial sin disparar nada más.
    cerrado: function (ficha) {
      if (cerrandoPorAtras || !ficha) return;
      var i = pilaVentanas.indexOf(ficha);
      if (i === -1) return;
      var sobrantes = pilaVentanas.length - i;
      pilaVentanas.length = i;
      ignorarPop++;
      history.go(-sobrantes);
    }
  };

  window.addEventListener('popstate', function () {
    if (ignorarPop > 0) { ignorarPop--; return; }
    var nivel = (history.state && history.state.susanaVentana) || 0;
    cerrandoPorAtras = true;
    try {
      while (pilaVentanas.length > nivel) {
        var ficha = pilaVentanas.pop();
        try { ficha.cerrar(); } catch (e) { /* la ventana ya estaba cerrada */ }
      }
    } finally { cerrandoPorAtras = false; }
  });

  /* ---------- Menú móvil ---------- */
  function abrirMenu() {
    shell.classList.add('menu-open');
    botonMenu.setAttribute('aria-expanded', 'true');
    botonMenu.setAttribute('aria-label', 'Cerrar menú');
  }

  function cerrarMenu() {
    shell.classList.remove('menu-open');
    botonMenu.setAttribute('aria-expanded', 'false');
    botonMenu.setAttribute('aria-label', 'Abrir menú');
  }

  botonMenu.addEventListener('click', function () {
    if (shell.classList.contains('menu-open')) cerrarMenu();
    else abrirMenu();
  });

  document.querySelector('[data-action="close-menu"]').addEventListener('click', cerrarMenu);

  document.addEventListener('keydown', function (evento) {
    if (evento.key === 'Escape' && shell.classList.contains('menu-open')) {
      cerrarMenu();
      botonMenu.focus();
    }
  });

  /* ---------- Arranque ---------- */
  window.addEventListener('hashchange', alCambiarHash);

  var idInicial = vistaDeHash();
  mostrarVista(existeVista(idInicial) ? idInicial : VISTA_INICIAL, false);
  limpiarHashInicio();
})();
