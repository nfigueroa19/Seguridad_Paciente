/* =====================================================================
   SUSANA SEGURA — contenido editable
   Pide /api/contenido y lo aplica sobre la página:
   - Los elementos con data-texto="clave" cambian su texto.
   - Los contenedores data-zona="zona" se rellenan con sus tarjetas.
   El HTML ya trae los valores por defecto: si la API no responde (sin red, o
   sitio servido sin API), la página se queda tal cual, sin errores visibles.
   Los textos con formato se insertan solo después de SusanaRico.limpiar (rico.js);
   los demás, con textContent.
   ===================================================================== */
(function () {
  'use strict';

  // rico.js se carga antes; si faltara, se cae a texto plano.
  function Rico() { return window.SusanaRico || { poner: function (el, v) { el.textContent = v; }, aTexto: function (v) { return v; } }; }

  function aplicarTextos(textos) {
    document.querySelectorAll('[data-texto]').forEach(function (el) {
      var clave = el.getAttribute('data-texto');
      if (!Object.prototype.hasOwnProperty.call(textos, clave)) return;
      // Los nombres de las secciones (barra lateral) se usan como título de página: siempre texto plano.
      if (el.hasAttribute('data-vista') || el.closest('[data-vista]')) el.textContent = Rico().aTexto(textos[clave]);
      else Rico().poner(el, textos[clave]);
    });

    // El nombre de una sección en la barra lateral también es el título de su página y el de la miga de pan.
    document.querySelectorAll('[data-vista]').forEach(function (el) {
      var vista = document.getElementById('view-' + el.getAttribute('data-vista'));
      if (!vista || !el.textContent) return;
      vista.dataset.title = el.textContent;
      if (!vista.hidden) {
        var crumb = document.getElementById('crumb-actual');
        if (crumb) crumb.textContent = el.textContent;
        document.title = el.textContent + ' · Susana Segura';
      }
    });
  }

  // Tarjetas de «Conoce»: si el texto es largo se ve solo el comienzo, con «Ver más» (#conoce/<id>) hacia el texto completo.
  var LARGO_VISTA_PREVIA = 420;
  var tarjetasConoce = {};
  var datosListos = false;
  var abiertoDesdeLista = false;

  function crearTarjeta(t, vistaPrevia) {
    var art = document.createElement('article');
    art.className = 'module-card';

    if (t.icono) {
      var icono = document.createElement('span');
      icono.className = 'module-card-icon';
      icono.setAttribute('aria-hidden', 'true');
      icono.textContent = t.icono;
      art.appendChild(icono);
    }

    var h3 = document.createElement('h3');
    Rico().poner(h3, t.titulo);
    art.appendChild(h3);

    if (t.texto) {
      var p = document.createElement('div');
      p.className = 'module-card-texto';
      Rico().poner(p, t.texto);
      if (vistaPrevia && t.id != null && Rico().aTexto(t.texto).length > LARGO_VISTA_PREVIA) {
        p.classList.add('module-card-previa');
        art.dataset.largo = '1';
      }
      art.appendChild(p);
    }
    // En modo edición (vistaPrevia === 'siempre') toda tarjeta de Conoce se abre, aunque el texto sea corto o falte:
    // el texto se edita dentro del detalle.
    if (vistaPrevia === 'siempre' && t.id != null) art.dataset.largo = '1';

    if (t.boton && t.enlace) {
      var a = document.createElement('a');
      a.className = 'btn btn-outline btn-sm';
      a.href = t.enlace;
      a.textContent = t.boton;
      if (/^https?:\/\//i.test(t.enlace)) {
        a.target = '_blank';
        a.rel = 'noopener';
      }
      art.appendChild(a);
    }

    if (art.dataset.largo) {
      var mas = document.createElement('a');
      mas.className = 'btn btn-outline btn-sm';
      mas.href = '#conoce/' + encodeURIComponent(t.id);
      mas.textContent = 'Ver más';
      mas.setAttribute('aria-label', 'Ver más: ' + Rico().aTexto(t.titulo));
      art.appendChild(mas);
    }
    return art;
  }

  function aplicarTarjetas(zonas) {
    document.querySelectorAll('[data-zona]').forEach(function (cont) {
      var zona = cont.getAttribute('data-zona');
      if (!Array.isArray(zonas[zona])) return;
      cont.replaceChildren.apply(cont, zonas[zona].map(function (t) { return crearTarjeta(t, zona === 'conoce'); }));
      // El aviso «Sección en maquetación» solo se muestra mientras la zona no tenga tarjetas.
      document.querySelectorAll('[data-vacio="' + zona + '"]').forEach(function (aviso) {
        aviso.style.display = zonas[zona].length ? 'none' : '';
      });
    });
  }

  /* ---------- Detalle de una tarjeta de «Conoce» (#conoce/<id>) ---------- */
  // Cada paso añade una entrada al historial: «Atrás» del navegador vuelve a la lista.
  function alNavegarConoce() {
    var detalle = document.getElementById('conoce-detalle');
    var lista = document.querySelector('[data-zona="conoce"]');
    if (!detalle || !lista) return;
    var partes = location.hash.slice(1).split('/');
    if (partes[0] !== 'conoce') return;
    var id = partes[1] ? decodeURIComponent(partes[1]) : '';
    var avisos = document.querySelectorAll('[data-vacio="conoce"]');
    var t = id ? tarjetasConoce[id] : null;
    if (id && !t && !datosListos) return; // se reintenta cuando lleguen los datos
    if (id && !t) { location.replace('#conoce'); return; }
    if (!t) {
      detalle.hidden = true;
      lista.style.display = '';
      abiertoDesdeLista = false;
      document.dispatchEvent(new CustomEvent('conoce-detalle', { detail: { tarjeta: null } }));
      document.title = (document.getElementById('view-conoce').dataset.title || 'Conoce') + ' · Susana Segura';
      return;
    }
    var titulo = document.getElementById('conoce-detalle-titulo');
    Rico().poner(titulo, t.titulo);
    if (t.icono) titulo.insertBefore(document.createTextNode(t.icono + ' '), titulo.firstChild);
    Rico().poner(document.getElementById('conoce-detalle-texto'), t.texto);
    lista.style.display = 'none';
    avisos.forEach(function (a) { a.style.display = 'none'; });
    detalle.hidden = false;
    document.title = Rico().aTexto(t.titulo) + ' · Susana Segura';
    titulo.focus({ preventScroll: true });
    document.dispatchEvent(new CustomEvent('conoce-detalle', { detail: { tarjeta: t } }));
  }

  // Toda la tarjeta larga abre el detalle, no solo «Ver más». No actúa sobre enlaces/botones propios,
  // ni al seleccionar texto, ni en modo edición.
  function abrirTarjetaConoce(ev) {
    var art = ev.target.closest && ev.target.closest('.module-card[data-largo]');
    if (!art || ev.target.closest('a, button, input, textarea, select')) return;
    if (document.body.classList.contains('ss-editando') || art.closest('.ss-editable, .ss-en-edicion')) return;
    var sel = window.getSelection && window.getSelection();
    if (sel && String(sel).length) return;
    var mas = art.querySelector('a[href^="#conoce/"]');
    if (mas) mas.click();
  }

  document.addEventListener('click', function (ev) {
    abrirTarjetaConoce(ev);
    if (ev.target.closest && ev.target.closest('a[href^="#conoce/"]')) abiertoDesdeLista = true;
    if (ev.target.closest && ev.target.closest('[data-conoce="volver"]')) {
      if (abiertoDesdeLista) history.back();   // deshace la entrada que añadió «Ver más»
      else location.replace('#conoce');        // enlace directo: no hay entrada que deshacer
    }
  });
  window.addEventListener('hashchange', alNavegarConoce);

  var primeraCarga = true;
  function pedirContenido() {
    // Solo la primera carga del aplicativo reutiliza el arranque; las posteriores (p. ej. tras editar) piden lo último.
    var del_arranque = primeraCarga && window.SusanaArranque ? window.SusanaArranque.tomar('contenido') : Promise.resolve(null);
    primeraCarga = false;
    return del_arranque.then(function (datos) {
      if (datos) return datos;
      return fetch('/api/contenido', { cache: 'no-store', credentials: 'same-origin' })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        });
    });
  }

  function cargar() {
    return pedirContenido()
      .then(function (datos) {
        if (datos && datos.textos) aplicarTextos(datos.textos);
        if (datos && datos.tarjetas && Array.isArray(datos.tarjetas.conoce)) {
          tarjetasConoce = {};
          datos.tarjetas.conoce.forEach(function (t) { if (t.id != null) tarjetasConoce[String(t.id)] = t; });
        }
        datosListos = true;
        // En modo edición (edicion.js) las tarjetas las pinta el editor, con las ocultas incluidas.
        if (datos && datos.tarjetas && !document.body.classList.contains('ss-editando')) aplicarTarjetas(datos.tarjetas);
        alNavegarConoce();
      });
  }

  // edicion.js (solo editores y admins) reutiliza estas funciones.
  // El editor da aquí todas las tarjetas de Conoce (también las ocultas) para poder abrir su detalle.
  function registrarConoce(lista) {
    tarjetasConoce = {};
    lista.forEach(function (t) { if (t.id != null) tarjetasConoce[String(t.id)] = t; });
    datosListos = true;
    alNavegarConoce();
  }

  window.SusanaContenido = { aplicarTextos: aplicarTextos, aplicarTarjetas: aplicarTarjetas, crearTarjeta: crearTarjeta, cargar: cargar, registrarConoce: registrarConoce };

  cargar().catch(function () { /* se mantiene el contenido por defecto del HTML */ });
})();
