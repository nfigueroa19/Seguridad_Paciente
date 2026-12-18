/* =====================================================================
   SUSANA SEGURA: anuncios para todo el personal (lo ven todos los usuarios)
   Los crean admin y editor en la sección «Anuncios» (anuncios-admin.js). Hay dos formatos:
   - ventana: se abre una vez ingresada la sesión (después del splash y del video introductorio) y, si hay varias,
     van en cola como un carrusel (Anterior / Siguiente / puntos). «Entendido» o ✕ las cierra.
   - banner: franja bajo la barra superior (#anuncios-banner); si hay varios, también carrusel. No avanza solo
     (un movimiento automático dificulta la lectura y la accesibilidad); la persona lo cambia con las flechas.
   Cada persona cierra cada anuncio una sola vez: el servidor lo guarda por cuenta (POST /api/anuncios/cerrar),
   así no reaparece en otro equipo. Solo se marcan como cerrados los que la persona alcanzó a ver.
   Los anuncios llegan en /api/inicio (clave `anuncios`) o, si no, en GET /api/anuncios.
   El texto con formato pasa SIEMPRE por SusanaRico.limpiar(…, {anuncio:true}) antes de pintarse.
   Este archivo también ofrece window.SusanaAnuncios.previa(…) para la vista previa del editor.
   Aislado: IIFE, un solo global.
   ===================================================================== */
(function () {
  'use strict';

  var TIPOS = {
    info: { icono: 'ℹ️', nombre: 'Información' },
    novedad: { icono: '🎉', nombre: 'Novedad' },
    mantenimiento: { icono: '🛠️', nombre: 'Mantenimiento' },
    importante: { icono: '⚠️', nombre: 'Importante' }
  };
  var contador = 0;

  function el(tag, clase, texto) {
    var e = document.createElement(tag);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }
  function boton(clase, texto, etiqueta, fn) {
    var b = el('button', clase, texto);
    b.type = 'button';
    if (etiqueta) b.setAttribute('aria-label', etiqueta);
    if (fn) b.addEventListener('click', fn);
    return b;
  }
  function tipoDe(a) { return TIPOS[a.tipo] ? a.tipo : 'info'; }

  // Título con su formato si lo tiene (se limpia igual que el mensaje); si no, texto plano.
  function tituloDe(etiqueta, clase, a) {
    var t = el(etiqueta, clase);
    if (a.titulo_html) window.SusanaRico.poner(t, a.titulo_html, { anuncio: true }); else t.textContent = a.titulo;
    return t;
  }
  function cuerpoDe(a) {
    var c = el('div', 'an-cuerpo');
    window.SusanaRico.poner(c, a.cuerpo, { anuncio: true });
    return c;
  }
  // Botón de acción opcional. Los enlaces a secciones (#curso…) cierran la ventana al pulsarlos.
  function accionDe(a, alIr) {
    if (!a.boton || !a.boton.enlace) return null;
    var enlace = el('a', 'btn btn-acento an-accion', a.boton.texto);
    enlace.href = a.boton.enlace;
    if (/^https?:/i.test(a.boton.enlace)) { enlace.target = '_blank'; enlace.rel = 'noopener noreferrer'; }
    else enlace.addEventListener('click', function () { if (alIr) alIr(); });
    return enlace;
  }
  function etiqueta(a) {
    var t = TIPOS[tipoDe(a)];
    var e = el('span', 'an-etq');
    e.append(el('span', 'an-etq-ico', t.icono), document.createTextNode(' ' + t.nombre));
    e.firstChild.setAttribute('aria-hidden', 'true');
    return e;
  }

  /* ---------- Ventana (una o varias en carrusel) ---------- */
  // Devuelve { el, ir, visitados }. alCerrar(visitados) lo llaman «Entendido» y ✕.
  function caja(lista, o) {
    o = o || {};
    var n = lista.length, i = 0, vistos = {};
    var raiz = el('div', 'an-caja');
    var cerrar = boton('an-x', '✕', 'Cerrar el aviso', function () { if (o.alCerrar) o.alCerrar(visitados()); });
    var host = el('div', 'an-host');
    host.setAttribute('aria-live', 'polite');
    var pie = el('div', 'an-pie');
    var ant = boton('btn btn-outline an-ant', '‹ Anterior', 'Aviso anterior', function () { ir(i - 1); });
    var sig = boton('btn btn-acento an-sig', 'Siguiente ›', 'Aviso siguiente', function () { ir(i + 1); });
    var ok = boton('btn btn-acento an-ok', 'Entendido', null, function () { if (o.alCerrar) o.alCerrar(visitados()); });
    var puntos = el('div', 'an-puntos');
    puntos.setAttribute('role', 'group');
    puntos.setAttribute('aria-label', 'Avisos');
    var botonesPunto = lista.map(function (a, k) {
      var p = boton('an-punto', '', 'Aviso ' + (k + 1) + ' de ' + n, function () { ir(k); });
      puntos.append(p);
      return p;
    });
    function visitados() { return lista.filter(function (a) { return vistos[a.id]; }).map(function (a) { return a.id; }); }

    function ir(k) {
      i = Math.max(0, Math.min(n - 1, k));
      var a = lista[i];
      vistos[a.id] = true;
      var id = 'an-t-' + (++contador);
      var s = el('article', 'an-slide an-t-' + tipoDe(a));
      var tit = tituloDe('h2', 'an-titulo', a);
      tit.id = id;
      s.setAttribute('aria-labelledby', id);
      s.append(etiqueta(a), tit, cuerpoDe(a));
      var accion = accionDe(a, function () { if (o.alCerrar) o.alCerrar(visitados()); });
      if (accion) s.append(accion);
      host.replaceChildren(s);
      host.scrollTop = 0;
      if (o.dialogo) o.dialogo.setAttribute('aria-labelledby', id);
      botonesPunto.forEach(function (p, k) { p.classList.toggle('an-punto-act', k === i); if (k === i) p.setAttribute('aria-current', 'true'); else p.removeAttribute('aria-current'); });
      ant.hidden = i === 0;
      sig.hidden = i === n - 1;
      ok.hidden = i !== n - 1;
      puntos.hidden = n < 2;
    }
    pie.append(ant, puntos, sig, ok);
    raiz.append(cerrar, host, pie);
    ir(0);
    return { el: raiz, ir: ir, indice: function () { return i; }, visitados: visitados, principal: function () { return i === n - 1 ? ok : sig; } };
  }

  function abrirVentana(lista, alCerrarTodo) {
    var dlg = el('dialog', 'an-ventana');
    var c = caja(lista, { dialogo: dlg, alCerrar: function () { if (dlg.open) dlg.close(); } });
    dlg.append(c.el);
    dlg.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') c.ir(c.indice() + 1);
      else if (e.key === 'ArrowLeft') c.ir(c.indice() - 1);
    });
    dlg.addEventListener('close', function () {
      var ids = c.visitados();
      dlg.remove();
      if (alCerrarTodo) alCerrarTodo(ids);
    });
    document.body.append(dlg);
    dlg.showModal();
    var p = c.principal();
    if (p) p.focus({ preventScroll: true });
  }

  /* ---------- Banner (uno o varios en carrusel) ---------- */
  function montarBanner(destino, lista, alCerrar) {
    var k = 0;
    var pendientes = lista.slice();
    function pintar() {
      destino.replaceChildren();
      if (!pendientes.length) return;
      k = Math.max(0, Math.min(pendientes.length - 1, k));
      var a = pendientes[k];
      var b = el('div', 'an-banner an-t-' + tipoDe(a));
      b.setAttribute('role', 'region');
      b.setAttribute('aria-label', 'Aviso: ' + a.titulo);
      var ico = el('span', 'an-b-ico', TIPOS[tipoDe(a)].icono);
      ico.setAttribute('aria-hidden', 'true');
      var txt = el('div', 'an-b-texto');
      txt.append(tituloDe('strong', 'an-b-titulo', a), cuerpoDe(a));
      var accion = accionDe(a);
      if (accion) { accion.classList.add('an-b-accion'); txt.append(accion); }
      b.append(ico, txt);
      if (pendientes.length > 1) {
        var nav = el('div', 'an-b-nav');
        nav.append(
          boton('an-b-flecha', '‹', 'Aviso anterior', function () { k = (k - 1 + pendientes.length) % pendientes.length; pintar(); }),
          el('span', 'an-b-cuenta', (k + 1) + ' / ' + pendientes.length),
          boton('an-b-flecha', '›', 'Aviso siguiente', function () { k = (k + 1) % pendientes.length; pintar(); }));
        b.append(nav);
      }
      if (a.cerrable) {
        b.append(boton('an-b-x', '✕', 'Cerrar este aviso', function () {
          if (alCerrar) alCerrar([a.id]);
          pendientes.splice(k, 1);
          pintar();
        }));
      }
      destino.append(b);
    }
    pintar();
  }

  /* ---------- Vista previa para el editor ---------- */
  // datos: un anuncio (con id opcional). modo: 'pc' | 'cel'. Pinta en `destino` cómo lo verá el personal, sin tocar el servidor.
  function previa(destino, datos, modo) {
    destino.replaceChildren();
    var a = {
      id: datos.id || 0, titulo: datos.titulo || 'Título del anuncio', titulo_html: datos.titulo ? datos.titulo_html : null, cuerpo: datos.cuerpo || '<p>Aquí aparecerá el mensaje.</p>',
      tipo: datos.tipo, formato: datos.formato, cerrable: datos.cerrable !== false,
      boton: datos.boton && datos.boton.texto && datos.boton.enlace ? datos.boton : null
    };
    var marco = el('div', 'an-marco an-marco-' + (modo === 'cel' ? 'cel' : 'pc'));
    var pagina = el('div', 'an-pagina');
    if (a.formato === 'banner') {
      var zona = el('div', 'an-pagina-banner');
      montarBanner(zona, [a], null);
      var barra = el('div', 'an-pagina-barra', 'SUSANA SEGURA');
      pagina.append(barra, zona);
      for (var k = 0; k < 3; k++) pagina.append(el('div', 'an-pagina-linea'));
    } else {
      for (var j = 0; j < 4; j++) pagina.append(el('div', 'an-pagina-linea'));
      var velo = el('div', 'an-velo');
      var c = caja([a], { alCerrar: function () {} });
      var cont = el('div', 'an-ventana an-ventana-sim');
      cont.append(c.el);
      velo.append(cont);
      pagina.append(velo);
    }
    marco.append(pagina);
    destino.append(marco);
  }

  /* ---------- Arranque ---------- */
  function cerrarEnServidor(ids) {
    if (!ids || !ids.length || !window.Susana) return;
    window.Susana.api('POST', 'anuncios/cerrar', { ids: ids }).catch(function () { /* si falla, volverá a mostrarse: no es grave */ });
  }
  // Las ventanas esperan al splash y, si la persona debe ver el video introductorio, a que lo termine.
  function cuandoLibre(hacer) {
    var A = window.SusanaAyuda;
    (A && A.listo ? A.listo : Promise.resolve()).then(function () {
      if (window.SusanaAyuda && window.SusanaAyuda.pendiente) { document.addEventListener('ayuda:video-cerrado', function () { setTimeout(hacer, 300); }, { once: true }); return; }
      var sp = document.getElementById('splash');
      if (sp && sp.classList.contains('show')) document.addEventListener('splash:ocultando', function () { setTimeout(hacer, 600); }, { once: true });
      else hacer();
    });
  }

  function iniciar() {
    var pedido = window.SusanaArranque ? window.SusanaArranque.tomar('anuncios') : Promise.resolve(null);
    pedido.then(function (lista) { return Array.isArray(lista) ? lista : window.Susana.api('GET', 'anuncios'); })
      .then(function (lista) {
        if (!Array.isArray(lista) || !lista.length) return;
        var banners = lista.filter(function (a) { return a.formato === 'banner'; });
        var ventanas = lista.filter(function (a) { return a.formato !== 'banner'; });
        var zona = document.getElementById('anuncios-banner');
        if (banners.length && zona) montarBanner(zona, banners, cerrarEnServidor);
        if (ventanas.length) cuandoLibre(function () { abrirVentana(ventanas, cerrarEnServidor); });
      })
      .catch(function () { /* sin conexión: la aplicación sigue sin anuncios */ });
  }

  window.SusanaAnuncios = { TIPOS: TIPOS, previa: previa, abrirVentana: abrirVentana };

  if (window.Susana && window.Susana.yo) iniciar();
  else document.addEventListener('susana:yo', iniciar, { once: true });
})();
