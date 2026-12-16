/* =====================================================================
   SUSANA SEGURA — presentaciones interactivas de los módulos
   - Los datos los genera herramientas/presentaciones/generar.py a partir de los
     PowerPoint de cada módulo: presentaciones/catalogo.json (qué presentación va en
     qué curso) y presentaciones/<id>/presentacion.json (diapositivas y actividades).
   - curso.js llama a SusanaPresentaciones.pintar(cursoId, contenedor) al abrir un
     curso: si el curso tiene presentación, se muestra su tarjeta en Documentos.
   - Al abrirla, cada diapositiva es su imagen y encima van, como botones reales,
     las opciones de los retos, las piezas que se mueven a su casilla o se sacuden,
     el cronómetro y el audio, tal como estaban animados en el PowerPoint.
   - Los módulos con macros (.pptm) traen sus juegos (mapa, unir, sopa, detective, monitor, candado) y retos
     con puntaje en d.juego / d.formas; ver «Juegos y retos de los módulos con macros».
   - Aislado: IIFE, clases .pi-, un solo global (window.SusanaPresentaciones).
   ===================================================================== */
(function () {
  'use strict';

  var BASE = './presentaciones/';
  var catalogo = null;   // promesa del catálogo
  var datos = {};        // id -> promesa de presentacion.json

  var dlg, escenario, fondo, capa, sr, vivo, hTitulo, hContador, hNota, bAnt, bSig, bSonido, bPantalla;
  var pres = null;       // presentación abierta
  var indice = 0;
  var resueltas = {};    // diapositivas con actividad ya resuelta en esta apertura (índice -> true)
  var sonido = true;
  var reloj = null;      // intervalo del cronómetro
  var audios = [];       // audios en reproducción
  var origenFoco = null;

  function pedir(url) {
    // no-cache: el navegador revalida, así una presentación regenerada se ve sin limpiar la caché
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function h(tag, attrs, hijos) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'class') el.className = attrs[k];
      else if (k === 'text') el.textContent = attrs[k];
      else el.setAttribute(k, attrs[k]);
    });
    (hijos || []).forEach(function (c) { if (c) el.append(c); });
    return el;
  }

  /* ---------- Tarjetas en Documentos ---------- */
  function pedirCatalogo() {
    if (!catalogo) {
      catalogo = pedir(BASE + 'catalogo.json').catch(function () { catalogo = null; return []; });
    }
    return catalogo;
  }

  function tarjeta(p) {
    var ficha = h('article', { class: 'game-card pi-tarjeta' }, [
      h('img', { class: 'game-card-cover', src: BASE + p.portada, alt: '', width: '1600', height: '900', loading: 'lazy' }),
      h('div', { class: 'game-card-body' }, [
        h('span', { class: 'game-card-tag', text: 'Presentación interactiva' }),
        h('h3', { text: p.titulo }),
        h('p', { text: p.descripcion }),
        h('ul', { class: 'game-card-meta' }, [
          h('li', { text: '🖼️ ' + p.diapositivas + ' diapositivas' }),
          p.actividades ? h('li', { text: '🧩 ' + p.actividades + (p.actividades === 1 ? ' actividad' : ' actividades') }) : null
        ]),
        h('button', { class: 'btn btn-acento', type: 'button', 'data-presentacion': p.id, text: '▶ Abrir presentación' })
      ])
    ]);
    return ficha;
  }

  // Pinta en `contenedor` las presentaciones del curso. Devuelve una promesa con true si hay alguna.
  function pintar(cursoId, contenedor) {
    contenedor.textContent = '';
    contenedor.hidden = true;
    return pedirCatalogo().then(function (lista) {
      var delCurso = (lista || []).filter(function (p) { return p.curso === cursoId; });
      // Se limpia aquí también: si se abrió otro curso mientras cargaba, la última llamada es la que queda.
      if (!delCurso.length) { contenedor.textContent = ''; contenedor.hidden = true; return false; }
      var rejilla = h('div', { class: 'game-grid' }, delCurso.map(tarjeta));
      contenedor.replaceChildren(rejilla);
      contenedor.hidden = false;
      return true;
    });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-presentacion]');
    if (b) { abrir(b.getAttribute('data-presentacion'), b); return; }
    // Toda la tarjeta abre la presentación, no solo el botón (salvo al seleccionar texto).
    var ficha = ev.target.closest('.pi-tarjeta');
    if (!ficha) return;
    var sel = window.getSelection && window.getSelection();
    if (sel && String(sel).length) return;
    var boton = ficha.querySelector('[data-presentacion]');
    if (boton) abrir(boton.getAttribute('data-presentacion'), boton);
  });

  /* ---------- Ventana ---------- */
  function crearVentana() {
    hTitulo = h('h2', { class: 'pi-titulo', id: 'pi-titulo' });
    bSonido = h('button', { type: 'button', class: 'pi-hbtn', 'aria-pressed': 'true', title: 'Activar o silenciar el audio', text: '🔊 Sonido' });
    bPantalla = h('button', { type: 'button', class: 'pi-hbtn', 'aria-pressed': 'false', text: '⛶ Pantalla completa' });
    var bCerrar = h('button', { type: 'button', class: 'pi-hbtn', 'aria-label': 'Cerrar la presentación', text: '✕ Cerrar' });
    fondo = h('img', { class: 'pi-fondo', alt: '', draggable: 'false' });
    capa = h('div', { class: 'pi-capa' });
    sr = h('p', { class: 'pi-sr' });
    escenario = h('div', { class: 'pi-escenario' }, [fondo, capa, sr]);
    vivo = h('p', { class: 'pi-sr', role: 'status', 'aria-live': 'polite' });
    bAnt = h('button', { type: 'button', class: 'pi-nav', text: '← Anterior' });
    bSig = h('button', { type: 'button', class: 'pi-nav', text: 'Siguiente →' });
    hContador = h('span', { class: 'pi-contador', 'aria-live': 'polite' });
    hNota = h('p', { class: 'pi-nota', hidden: '' });
    dlg = h('dialog', { class: 'pi', 'aria-labelledby': 'pi-titulo' }, [
      h('div', { class: 'pi-barra' }, [hTitulo, bSonido, bPantalla, bCerrar]),
      h('div', { class: 'pi-cuerpo' }, [escenario]),
      h('div', { class: 'pi-pie' }, [bAnt, hContador, bSig]),
      hNota,
      vivo
    ]);
    document.body.append(dlg);

    bAnt.addEventListener('click', function () { ir(indice - 1); });
    bSig.addEventListener('click', function () { ir(indice + 1); });
    bCerrar.addEventListener('click', function () { dlg.close(); });
    bSonido.addEventListener('click', function () {
      sonido = !sonido;
      bSonido.setAttribute('aria-pressed', String(sonido));
      bSonido.textContent = sonido ? '🔊 Sonido' : '🔇 Sin sonido';
      audios.forEach(function (a) { a.muted = !sonido; });
    });
    bPantalla.addEventListener('click', function () { ponerPantalla(!dlg.classList.contains('pi-max')); });
    document.addEventListener('fullscreenchange', function () {
      if (!document.fullscreenElement && dlg.classList.contains('pi-max')) ponerPantalla(false);
    });
    dlg.addEventListener('close', alCerrar);
    dlg.addEventListener('keydown', function (ev) {
      if (ev.target.closest('input, textarea')) return;
      if (ev.key === 'ArrowRight' || ev.key === 'PageDown') { ev.preventDefault(); ir(indice + 1); }
      else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); ir(indice - 1); }
      else if (ev.key === 'Home') { ev.preventDefault(); ir(0); }
      else if (ev.key === 'End') { ev.preventDefault(); ir(pres.diapositivas.length - 1); }
    });
    // Pausar cronómetro y audio si la pestaña se oculta
    document.addEventListener('visibilitychange', function () {
      if (!dlg.open) return;
      if (document.hidden) { pausarReloj(); audios.forEach(function (a) { a.pause(); }); }
      else { reanudarReloj(); }
    });
  }

  // Un <dialog> modal no admite requestFullscreen: se agranda la ventana y se pide pantalla completa a la página.
  function ponerPantalla(si) {
    dlg.classList.toggle('pi-max', si);
    bPantalla.setAttribute('aria-pressed', String(si));
    bPantalla.textContent = si ? '⤢ Salir de pantalla completa' : '⛶ Pantalla completa';
    if (si) {
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(function () { /* se queda en ventana grande */ });
      }
    } else if (document.fullscreenElement) {
      try { document.exitFullscreen(); } catch (e) { /* nada */ }
    }
  }

  function abrir(id, desde) {
    if (!datos[id]) datos[id] = pedir(BASE + id + '/presentacion.json').catch(function (e) { delete datos[id]; throw e; });
    if (!dlg) crearVentana();
    origenFoco = desde || document.activeElement;
    datos[id].then(function (p) {
      pres = p;
      resueltas = {};
      puntos = { retos: {}, resp: {} };
      hTitulo.textContent = p.titulo;
      escenario.style.setProperty('--pi-prop', p.proporcion || 16 / 9);
      if (!dlg.open) {
        dlg.showModal();
        if (window.SusanaHistoria) fichaHistoria = window.SusanaHistoria.abrir(function () { dlg.close(); });
      }
      ir(0, true);
      bSig.focus();
    }).catch(function () {
      window.alert('No se pudo abrir la presentación. Revisa tu conexión e inténtalo de nuevo.');
    });
  }

  var fichaHistoria = null; // entrada del historial de la ventana abierta (script.js)

  function alCerrar() {
    if (window.SusanaHistoria) window.SusanaHistoria.cerrado(fichaHistoria);
    fichaHistoria = null;
    limpiarDiapositiva();
    if (dlg.classList.contains('pi-max')) ponerPantalla(false);
    if (origenFoco && document.contains(origenFoco)) origenFoco.focus();
  }

  /* ---------- Diapositivas ---------- */
  function url(archivo) { return BASE + pres.id + '/' + archivo; }

  function limpiarDiapositiva() {
    pararReloj();
    limpiezas.forEach(function (fn) { fn(); });
    limpiezas = [];
    audios.forEach(function (a) { a.pause(); a.removeAttribute('src'); a.load(); });
    audios = [];
    capa.textContent = '';
  }

  function ir(n, forzar) {
    if (!pres) return;
    var total = pres.diapositivas.length;
    if (n < 0 || n >= total || (n === indice && !forzar)) return;
    // No se avanza más allá de una actividad sin resolver (ni con teclado ni con Fin).
    if (n > indice) {
      for (var k = indice; k < n; k++) {
        if (pendiente(k)) { n = k; break; }
      }
      if (n === indice && !forzar) { anunciar('Resuelve la actividad para continuar.'); return; }
    }
    indice = n;
    limpiarDiapositiva();
    var d = pres.diapositivas[n];
    fondo.src = url(d.img);
    sr.textContent = 'Diapositiva ' + (n + 1) + '. ' + (d.texto || '');
    hContador.textContent = 'Diapositiva ' + (n + 1) + ' de ' + total;
    bAnt.disabled = n === 0;
    actualizarNav();
    escenario.classList.remove('pi-entra');
    void escenario.offsetWidth; // reinicia la animación de entrada
    escenario.classList.add('pi-entra');
    montarActividad(d);
    if (d.audio) tocar(d.audio);
    // Precarga de la siguiente
    if (n + 1 < total) { var sig = new Image(); sig.src = url(pres.diapositivas[n + 1].img); }
  }

  function esActividad(d) {
    if (d.juego) return d.juego !== 'cierre' && d.juego !== 'revelar';
    return (d.elementos || []).some(function (e) { return e.tipo === 'opcion' || e.tipo === 'mover'; });
  }
  function pendiente(n) { return esActividad(pres.diapositivas[n]) && !resueltas[n]; }

  function actualizarNav() {
    var bloqueada = pendiente(indice);
    bSig.disabled = indice === pres.diapositivas.length - 1 || bloqueada;
    hNota.hidden = !bloqueada;
    hNota.textContent = bloqueada ? 'Resuelve la actividad para continuar.' : '';
  }

  function resolver() { resueltas[indice] = true; actualizarNav(); }

  function posicionar(el, e, x, y) {
    el.style.left = (x == null ? e.x : x) + '%';
    el.style.top = (y == null ? e.y : y) + '%';
    el.style.width = e.w + '%';
    el.style.height = e.h + '%';
  }

  function marca(el, ok) {
    var m = el.querySelector('.pi-marca');
    if (!m) { m = h('span', { class: 'pi-marca', 'aria-hidden': 'true' }); el.append(m); }
    m.textContent = ok ? '✓' : '✕';
  }

  function anunciar(t) { vivo.textContent = ''; setTimeout(function () { vivo.textContent = t; }, 30); }

  // Presentaciones con el motor genérico (módulos 0 a 2): qué diapositiva es qué grupo del puntaje.
  var GRUPO_PAREJAS = { 8: 'conceptos', 10: 'imagenes1', 11: 'imagenes2' };   // módulo 0: índices de diapositiva (9, 11 y 12)
  function numeroReto() {   // posición de este reto entre los de la presentación (1, 2, ...)
    return pres.diapositivas.slice(0, indice + 1).filter(function (x) {
      return (x.elementos || []).some(function (e) { return e.tipo === 'opcion'; });
    }).length;
  }

  function montarActividad(d) {
    if (d.juego) { montarJuego(d); return; }
    // Sin diapositiva de cierre (módulos 0 a 2): al llegar a la última, todo lo anterior ya está resuelto.
    if (indice === pres.diapositivas.length - 1 && !pres.diapositivas.some(function (x) { return x.juego === 'cierre'; })) enviarResultados();
    var els = d.elementos || [];
    var piezas = els.filter(function (e) { return e.tipo === 'mover'; }).length;
    var colocadas = 0;
    var terminado = false;

    // Unir pieza con recuadro (definición o casilla) en cualquier orden: lo primero que se pulsa queda
    // elegido y lo segundo comprueba la pareja. La respuesta no se revela con un solo clic.
    var destinos = d.destinos || [];
    var selDestino = null;   // índice del recuadro elegido
    var selPieza = null;     // { e, b } de la pieza elegida
    var botonesDestino = [];
    var nombreDestino = destinos.some(function (x) { return x.etiqueta.length > 30; }) ? 'definición' : 'casilla';
    var nombrePieza = nombreDestino === 'definición' ? 'concepto' : 'imagen';

    function elegir(b, si) { b.classList.toggle('pi-elegido', si); b.setAttribute('aria-pressed', String(si)); if (!si) b.classList.remove('pi-error'); }
    function soltarDestino() { if (selDestino !== null) { elegir(botonesDestino[selDestino], false); selDestino = null; } }
    function soltarPieza() { if (selPieza) { elegir(selPieza.b, false); selPieza = null; } }

    function sacudir(b) {
      b.classList.remove('pi-sacude');
      void b.offsetWidth;
      b.classList.add('pi-sacude', 'pi-mal');
      marca(b, false);
      setTimeout(function () {
        if (b.classList.contains('pi-ok')) return; // ya se acertó: conservar la ✓
        b.classList.remove('pi-mal'); var m = b.querySelector('.pi-marca'); if (m) m.remove();
      }, 1200);
    }

    function colocar(e, b) {
      b.disabled = true;
      b.classList.remove('pi-mal', 'pi-sacude');
      b.classList.add('pi-ok');
      b.style.left = (e.x + e.dx) + '%';
      b.style.top = (e.y + e.dy) + '%';
      setTimeout(function () { marca(b, true); }, 900);
      colocadas++;
      anunciar('¡Correcto! ' + (e.etiqueta.indexOf('Imagen') === 0 ? 'La imagen pasa a su casilla.' : e.etiqueta + ' pasa a su definición.'));
      if (colocadas === piezas) {
        terminado = true;
        pararReloj();
        resolver();
        setTimeout(function () { aviso('¡Muy bien! Completaste la actividad.', d); }, 950);
      }
    }

    // Comprueba la pareja. `primero` dice qué se eligió antes: eso queda elegido si se falla.
    function comprobar(e, b, i, primero) {
      var bd = botonesDestino[i];
      var grupoPar = pres.id === 'modulo-0' ? GRUPO_PAREJAS[indice] : null;
      if (grupoPar) registrar(grupoPar, i + 1, e.etiqueta);
      if (e.tipo === 'mover' && e.destino === i) {
        elegir(b, false); elegir(bd, false);
        bd.classList.add('pi-hecho'); bd.disabled = true;
        selDestino = null; selPieza = null;
        colocar(e, b);
        return;
      }
      sacudir(b);
      bd.classList.remove('pi-error'); void bd.offsetWidth; bd.classList.add('pi-error');
      if (primero === 'destino') { soltarPieza(); } else { soltarDestino(); setTimeout(function () { bd.classList.remove('pi-error'); }, 700); }
      anunciar('Incorrecto. Ese ' + nombrePieza + ' no corresponde a ' + (nombreDestino === 'definición' ? 'esa definición' : 'esa casilla') + '. Intenta de nuevo.');
    }

    destinos.forEach(function (x, i) {
      var bd = h('button', { type: 'button', class: 'pi-destino', 'aria-pressed': 'false',
        'aria-label': (nombreDestino === 'definición' ? 'Definición: ' : 'Casilla: ') + x.etiqueta });
      posicionar(bd, x);
      bd.addEventListener('click', function () {
        if (terminado) return;
        if (selPieza) { comprobar(selPieza.e, selPieza.b, i, 'pieza'); return; }
        var antes = selDestino;
        soltarDestino();
        if (antes !== i) {
          selDestino = i; elegir(bd, true);
          anunciar('Elegiste ' + (nombreDestino === 'definición' ? 'la definición: ' : 'la casilla: ') + x.etiqueta + '. Ahora elige ' +
            (nombrePieza === 'concepto' ? 'el concepto' : 'la imagen') + ' que le corresponde.');
        }
      });
      botonesDestino.push(bd);
      capa.append(bd);
    });

    els.forEach(function (e) {
      var b;
      if (e.tipo === 'opcion') {
        b = h('button', { type: 'button', class: 'pi-opcion', 'aria-label': 'Opción: ' + e.etiqueta });
        b.style.setProperty('--pi-color', e.color);
        posicionar(b, e);
        b.addEventListener('click', function () {
          registrar('retos', numeroReto(), e.etiqueta.charAt(0));
          if (e.correcta) {
            b.classList.add('pi-ok'); marca(b, true);
            resolver();
            capa.querySelectorAll('.pi-opcion').forEach(function (o) { o.disabled = true; });
            anunciar('¡Correcto! ' + e.etiqueta + ' Ya puedes continuar.');
          } else {
            b.classList.add('pi-mal'); marca(b, false); b.disabled = true;
            anunciar('Incorrecto. Intenta de nuevo.');
          }
        });
      } else {
        b = h('button', { type: 'button', class: 'pi-pieza', 'aria-label': e.etiqueta, 'aria-pressed': 'false' }, [h('img', { src: url(e.img), alt: '' })]);
        posicionar(b, e);
        b.addEventListener('click', function () {
          if (terminado) return;
          if (!destinos.length) { // sin recuadros: comportamiento original del PowerPoint
            if (e.tipo === 'mover') colocar(e, b); else { sacudir(b); anunciar('Incorrecto. Esa no corresponde.'); }
            return;
          }
          if (selDestino !== null) { comprobar(e, b, selDestino, 'destino'); return; }
          var era = selPieza && selPieza.b === b;
          soltarPieza();
          if (!era) {
            selPieza = { e: e, b: b }; elegir(b, true);
            anunciar('Elegiste ' + e.etiqueta + '. Ahora elige ' + (nombreDestino === 'definición' ? 'la definición' : 'la casilla') + ' que le corresponde.');
          }
        });
      }
      capa.append(b);
    });

    if (d.cronometro) {
      var c = d.cronometro;
      var r = h('div', { class: 'pi-reloj', role: 'timer', 'aria-label': 'Tiempo restante' });
      posicionar(r, c);
      capa.append(r);
      reloj = { el: r, quedan: c.segundos, id: null, alAcabar: function () {
        terminado = true;
        capa.querySelectorAll('.pi-pieza:not(:disabled)').forEach(function (p) { p.disabled = true; });
        aviso('¡Se acabó el tiempo!', d, true);
      } };
      pintarReloj();
      reanudarReloj();
    }
  }

  function aviso(texto, d, reintentar) {
    var botones = [];
    if (reintentar || (d.elementos || []).some(function (e) { return e.tipo === 'mover'; })) {
      var bR = h('button', { type: 'button', class: 'btn btn-outline btn-sm', text: '↻ Repetir' });
      bR.style.background = '#fff';
      bR.addEventListener('click', function () { ir(indice, true); });
      botones.push(bR);
    }
    if (indice < pres.diapositivas.length - 1 && resueltas[indice]) {
      var bS = h('button', { type: 'button', class: 'btn btn-acento btn-sm', text: 'Continuar →' });
      bS.addEventListener('click', function () { ir(indice + 1); });
      botones.push(bS);
    }
    var caja = h('div', { class: 'pi-aviso', role: 'status' }, [h('span', { text: texto })].concat(botones));
    capa.append(caja);
    anunciar(texto);
    if (botones.length) botones[botones.length - 1].focus();
  }

  /* ---------- Juegos y retos de los módulos con macros (.pptm) ----------
     Cada forma interactiva llega en d.formas (caja, forma, relleno, texto) y se reconstruye como botón HTML sobre el
     fondo. La lógica es la de las macros VBA del PowerPoint (Interactividad): mismos colores, mensajes y puntajes.
     La unión (categoría ↔ descripción) acepta cualquier orden, como en los módulos 0 a 2. */
  var COLOR = {
    rojo: '#C62828', gris: '#969696', verde: '#196C33', lima: '#8DC63F', palido: '#C8E6C9', rosa: '#FBE2E2',
    rosaOpc: '#F4C7C7', naranja: '#AF5A19', seleccion: '#F0A050', blanco: '#FFFFFF', claro: '#EAF5EC'
  };
  var CLICABLES = {
    mapa: /^(Zona_|Boton_Reiniciar$)/,
    une: /^(Une_[ID]_|Boton_Reiniciar$)/,
    sopa: /^Sopa_\d_\d$/,
    detective: /^(Det_[BE]|Boton_Reiniciar$)/,
    monitor: /^Mon_(Iniciar|Suspender|Siguiente)$/,
    candado: /^Can_(P_\d|O_[AB]|K_\d|Borrar)$/,
    clasifica: /^(Col_|Con_|Boton_Reiniciar$)/,
    concepto: /^(Con_\d|Def_\d(_slot|_txt)?|Boton_Reiniciar$)/,
    orden: /^(Ord_\d|Boton_Reiniciar$)/,
    memoria: /^(Mem_B_|Boton_Reiniciar$)/,
    metodo: /^(Met_(Alcohol|Agua)|Boton_Reiniciar$)/,
    manillas: /^(Man_[ABC]|Boton_Reiniciar$)/,
    ruleta: /^(Rul_Girar|Rul_O_[ABC]|Boton_Reiniciar$)/,
    letras: /^(Ana_T_\d|Ana_Borrar|Ana_Siguiente|Boton_Reiniciar$)/,
    domino: /^(Dom_\d|Boton_Reiniciar$)/,
    calendario: /^(Cal_(\d+|Trim)|Boton_Reiniciar$)/,
    poct: /^(Map_([1-6]|Verificar)|Boton_Reiniciar$)/,
    inspector: /^(Insp_P\d|Insp_Usar|Insp_Retirar|Boton_Reiniciar$)/,
    bingo: /^(Bin_\d_\d|Bin_Sacar|Boton_Reiniciar$)/,
    tablero: /^(Tab_\d_\d|Tab_O_[ABC]|Boton_Reiniciar$)/,
    vf: /^(VF_|Boton_Reiniciar$)/,
    caza: /^(Caz_[RS]_\d|Boton_Reiniciar$)/,
    ahorcado: /^(Tecla_\d+|Ahc_Siguiente)$/,
    caso: /^Caso_[AB]$/,
    buzones: /^(Buz_\d|Boton_Reiniciar$)/,
    reporte: /^(Rep_\d_[AB]|Rep_Enviar|Boton_Reiniciar$)/,
    chat: /^Chat_[AB]$/,
    reto: /^Op_/,
    cierre: /^Boton_Puntaje$/
  };
  var PT = 12700 / 12192000 * 100;   // un punto tipográfico en cqw (igual que PT_CQW del generador)
  var limpiezas = [];   // funciones que apagan temporizadores al salir de la diapositiva
  var puntos = { retos: {}, resp: {} };   // puntaje de la presentación abierta (se reinicia al abrirla)
  // Lo que la persona eligió al primer intento, por grupo y ELEMENTO: es lo que se envía al servidor, que tiene la clave
  // de respuestas (hoja de respuestas) y calcula el puntaje. Solo cuenta el primer intento de cada elemento.
  function registrar(grupo, clave, valor) {
    var o = puntos.resp[grupo] || (puntos.resp[grupo] = {});
    if (o[String(clave)] === undefined) o[String(clave)] = valor;
  }
  // Juegos de tocar elementos: el primer error no resta, cada uno desde el segundo resta 1 y nunca baja de la mitad.
  // Es la misma fórmula del servidor (puntajeConTolerancia en contenido-api/src/index.js); allá es la que vale.
  function conTolerancia(max, errores) { return Math.max(Math.ceil(max / 2), max - Math.max(0, errores - 1)); }
  // Puntaje de un grupo según el cliente (solo para mostrarlo; el que vale lo calcula el servidor).
  function valorGrupo(p) {
    return p.id === 'retos'
      ? Object.keys(puntos.retos).filter(function (k) { return puntos.retos[k] === 1; }).length
      : (puntos[p.id] || 0);
  }
  // Envía un intento por actividad (lo que no se jugó cuenta 0). Una sola vez por apertura.
  function enviarResultados() {
    if (!window.SusanaProgreso || puntos.enviado || !pres || !(pres.puntaje || []).length) return;
    puntos.enviado = true;
    window.SusanaProgreso.enviar('presentacion', pres.id, pres.puntaje.map(function (p) {
      return { actividad: p.id, puntaje: valorGrupo(p), max: p.max, respuestas: puntos.resp[p.id] || {} };
    }));
  }

  function rgba(hex, a) {
    if (a == null || a >= 1) return hex;
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function pintarTexto(el, parrafos) {
    el.textContent = '';
    parrafos.forEach(function (p) {
      var pe = h('p', { class: 'pi-p' });
      pe.style.textAlign = p.al;
      pe.style.marginBottom = (p.sa || 0) + 'cqw';
      p.r.forEach(function (r) {
        var s = h('span', { text: r.t });
        s.style.fontSize = r.sz + 'cqw';
        s.style.color = r.c;
        s.style.fontWeight = r.b ? '700' : '400';
        pe.append(s);
      });
      el.append(pe);
    });
  }

  function crearForma(f, clicable) {
    var el = h(clicable ? 'button' : 'div', { class: 'pi-f' + (clicable ? ' pi-clic' : '') });
    if (clicable) el.type = 'button';
    el.style.left = f.x + '%'; el.style.top = f.y + '%'; el.style.width = f.w + '%'; el.style.height = f.h + '%';
    el.style.padding = f.i[1] + 'cqw ' + f.i[2] + 'cqw ' + f.i[3] + 'cqw ' + f.i[0] + 'cqw';
    el.style.justifyContent = f.an;
    if (f.g === 'ellipse') el.style.borderRadius = '50%';
    else if (f.g === 'roundRect') el.style.borderRadius = ((f.adj != null ? f.adj : 0.16667) * Math.min(f.w, f.h / (pres.proporcion || 1.7778))) + 'cqw';
    if (f.l) el.style.border = f.lw + 'cqw solid ' + f.l;
    el.style.background = f.f ? rgba(f.f, f.a) : 'transparent';
    pintarTexto(el, f.p);
    if (f.oculto) el.hidden = true;
    return el;
  }

  function textoPlano(f) {
    return f.p.map(function (p) { return p.r.map(function (r) { return r.t; }).join(''); }).join(' ').replace(/\s+/g, ' ').trim();
  }

  function montarJuego(d) {
    var F = {};   // nombre -> { f, el, p } (p = párrafos actuales)
    var juego = d.juego;
    var re = CLICABLES[juego];
    var terminadoJuego = false;

    d.formas.forEach(function (f) {
      var clic = !!(re && re.test(f.n));
      var el = crearForma(f, clic);
      var etiqueta = textoPlano(f) || f.n.replace(/_/g, ' ');
      if (clic) el.setAttribute('aria-label', etiqueta);
      F[f.n] = { f: f, el: el, p: f.p };
      capa.append(el);
    });

    function S(n) { return F[n]; }
    function fondo_(n, hex, a) { if (F[n]) F[n].el.style.background = rgba(hex, a); }
    function ver(n, si) { if (F[n]) F[n].el.hidden = !si; }
    // Cambia el texto conservando el estilo del primer fragmento; `color` y `sz` (en cqw) son opcionales.
    function texto(n, lineas, color) {
      var o = F[n]; if (!o) return;
      var base = (o.f.p[0] && o.f.p[0].r[0]) || { sz: 1.6, b: false, c: '#000' };
      var al = (o.f.p[0] && o.f.p[0].al) || 'left';
      o.p = (Array.isArray(lineas) ? lineas : [lineas]).map(function (l) {
        var t = typeof l === 'string' ? { t: l } : l;
        return { al: al, sa: 0, r: [{ t: t.t, sz: t.sz || base.sz, b: t.b != null ? t.b : base.b, c: t.c || color || base.c }] };
      });
      pintarTexto(o.el, o.p);
    }
    function activo(n, si) { if (F[n]) F[n].el.disabled = !si; }
    function clic(n, fn) { if (F[n]) F[n].el.addEventListener('click', function () { if (!terminadoJuego || n === 'Boton_Reiniciar') fn(F[n].el); }); }
    function nombres(rx) { return Object.keys(F).filter(function (n) { return rx.test(n); }); }
    function guardar(id, v) { if (puntos[id] === undefined) puntos[id] = v; }
    function terminar() { resolver(); }
    function pad(n) { return (n < 10 ? '0' : '') + n; }

    clic('Boton_Reiniciar', function () {
      delete resueltas[indice]; delete puntos[juego];
      ir(indice, true);
      anunciar('Juego reiniciado.');
    });

    /* --- Mapa de la piel --- */
    if (juego === 'mapa') {
      var enc = 0, err = 0, marcadas = {};
      var marcador = function () {
        texto('Mapa_Marcador', [{ t: 'Zonas de riesgo: ' + enc + ' de 7', c: COLOR.verde }, { t: 'Errores: ' + err, c: COLOR.naranja }]);
      };
      nombres(/^Zona_/).forEach(function (n) {
        clic(n, function (el) {
          if (marcadas[n] || enc >= 7) return;
          marcadas[n] = true; el.disabled = true; registrar('mapa', n, 1);
          var riesgo = n.charAt(5) === 'R', nombre = n.slice(n.indexOf('_', 5) + 1);
          if (riesgo) {
            fondo_(n, COLOR.rojo); enc++;
            fondo_('Mapa_Retro', COLOR.palido); texto('Mapa_Retro', '¡Correcto! ' + nombre + ': zona de riesgo de lesión por presión');
          } else {
            fondo_(n, COLOR.gris); err++;
            fondo_('Mapa_Retro', COLOR.rosa); texto('Mapa_Retro', nombre + ': no es una de las zonas de mayor riesgo');
          }
          anunciar(riesgo ? '¡Correcto! ' + nombre + ' es una zona de riesgo.' : nombre + ' no es una de las zonas de mayor riesgo.');
          marcador();
          if (enc >= 7) {
            var pts = conTolerancia(7, err);
            guardar('mapa', pts);
            texto('Puntaje_Mapa', '¡Encontraste las 7 zonas!  Errores: ' + err + '  ·  Puntaje: ' + pts + ' de 7'); ver('Puntaje_Mapa', true);
            terminadoJuego = true; terminar();
          }
        });
      });
    }

    /* --- Une cada categoría con su descripción --- */
    else if (juego === 'une') {
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'pi-lineas'); svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('aria-hidden', 'true');
      capa.insertBefore(svg, capa.firstChild);
      var sel = null, unidos = {}, fallos = {}, aciertos1 = 0, hechos = 0;
      var dibujar = function (a, b, color, punteada) {
        var fa = F[a].f, fb = F[b].f, l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        l.setAttribute('x1', fa.x + fa.w); l.setAttribute('y1', fa.y + fa.h / 2);
        l.setAttribute('x2', fb.x); l.setAttribute('y2', fb.y + fb.h / 2);
        l.setAttribute('stroke', color); l.setAttribute('stroke-width', '3'); l.setAttribute('stroke-linecap', 'round');
        l.setAttribute('vector-effect', 'non-scaling-stroke');
        if (punteada) l.setAttribute('stroke-dasharray', '6 5');
        svg.append(l);
        return l;
      };
      var avisoEl = null, avisoT = null;
      var aviso_ = function (t, ok) {   // aviso breve de acierto o error, abajo en la diapositiva
        if (avisoEl) avisoEl.remove();
        clearTimeout(avisoT);
        avisoEl = h('div', { class: 'pi-aviso pi-aviso-' + (ok ? 'ok' : 'mal'), role: 'status', text: t });
        capa.append(avisoEl);
        avisoT = setTimeout(function () { if (avisoEl) avisoEl.remove(); avisoEl = null; }, 2200);
        limpiezas.push(function () { clearTimeout(avisoT); });
      };
      var marcarSel = function (n, si) { F[n].el.classList.toggle('pi-sel', si); F[n].el.setAttribute('aria-pressed', String(si)); };
      nombres(/^Une_[ID]_/).forEach(function (n) {
        clic(n, function () {
          if (unidos[n]) return;
          var lado = n.charAt(4);
          if (!sel || sel.charAt(4) === lado) {   // elegir (o cambiar de elegida en el mismo lado)
            var antes = sel;
            if (sel) { marcarSel(sel, false); sel = null; }
            if (antes !== n) { sel = n; marcarSel(n, true); }
            return;
          }
          var izq = lado === 'I' ? n : sel, der = lado === 'D' ? n : sel;
          marcarSel(sel, false); sel = null;
          registrar('une', izq.slice(6), der.slice(6));
          if (izq.slice(6) === der.slice(6)) {
            dibujar(izq, der, COLOR.verde);
            unidos[izq] = unidos[der] = true;
            fondo_(izq, COLOR.lima); fondo_(der, COLOR.palido);
            F[izq].el.disabled = F[der].el.disabled = true;
            F[izq].el.classList.add('pi-ok'); F[der].el.classList.add('pi-ok'); marca(F[izq].el, true); marca(F[der].el, true);
            if (!fallos[izq.slice(6)]) aciertos1++;
            hechos++;
            if (hechos < 6) aviso_('¡Correcto! Pareja ' + hechos + ' de 6.', true);
            anunciar('¡Correcto! Pareja ' + hechos + ' de 6.');
            if (hechos >= 6) {
              guardar('une', aciertos1);
              texto('Puntaje_Une', '¡Terminaste! Acertaste ' + aciertos1 + ' de 6 al primer intento'); ver('Puntaje_Une', true);
              terminadoJuego = true; terminar();
            }
          } else {
            fallos[izq.slice(6)] = true;
            var l = dibujar(izq, der, COLOR.rojo, true);
            // Error bien visible: ambos recuadros en rojo con ✕ y aviso; luego vuelven a su estado y se pueden unir de nuevo
            fondo_(izq, COLOR.rojo); fondo_(der, COLOR.rosaOpc);
            F[izq].el.classList.add('pi-mal'); F[der].el.classList.add('pi-mal'); marca(F[izq].el, false); marca(F[der].el, false);
            aviso_('Incorrecto: esa descripción no corresponde a «' + textoPlano(F[izq].f) + '». Intenta de nuevo.', false);
            anunciar('Incorrecto. Esa descripción no corresponde. Intenta de nuevo.');
            var t = setTimeout(function () {
              l.remove();
              [izq, der].forEach(function (x) {
                F[x].el.classList.remove('pi-mal');
                var m = F[x].el.querySelector('.pi-marca'); if (m) m.remove();
              });
              fondo_(izq, COLOR.verde); fondo_(der, COLOR.claro);
            }, 1400);
            limpiezas.push(function () { clearTimeout(t); });
          }
        });
      });
    }

    /* --- Sopa de letras --- */
    else if (juego === 'sopa') {
      var palabras = (pres.datos && pres.datos.sopa && pres.datos.sopa.palabras) || [];
      var seleccion = null, halladas = {}, celdasOk = {}, total = 0;
      var colorCelda = function (n) { fondo_(n, celdasOk[n] ? COLOR.lima : COLOR.claro); };
      nombres(/^Sopa_\d_\d$/).forEach(function (n) {
        clic(n, function () {
          if (seleccion === null) { seleccion = n; fondo_(n, COLOR.seleccion); return; }
          var primera = seleccion; seleccion = null;
          colorCelda(primera);
          if (primera === n) return;
          var r1 = +primera.charAt(5), k1 = +primera.charAt(7), r2 = +n.charAt(5), k2 = +n.charAt(7);
          var dr = r2 - r1, dc = k2 - k1;
          if (!(dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc))) return;
          var largo = Math.max(Math.abs(dr), Math.abs(dc)), ids = [], w = '';
          for (var i = 0; i <= largo; i++) {
            var id = 'Sopa_' + (r1 + i * Math.sign(dr)) + '_' + (k1 + i * Math.sign(dc));
            if (!F[id]) return;
            ids.push(id); w += textoPlano(F[id].f);
          }
          var rev = w.split('').reverse().join(''), k = -1;
          palabras.forEach(function (p, i) { if (w === p || rev === p) k = i + 1; });
          if (k < 0) {
            fondo_(n, COLOR.rosa); fondo_(primera, COLOR.rosa);
            var t = setTimeout(function () { colorCelda(n); colorCelda(primera); }, 500);
            limpiezas.push(function () { clearTimeout(t); });
            return;
          }
          if (halladas[k]) return;
          halladas[k] = true; registrar('sopa', k, palabras[k - 1]);
          ids.forEach(function (id) { celdasOk[id] = true; colorCelda(id); });
          if (F['Sopa_W_' + k]) {
            fondo_('Sopa_W_' + k, COLOR.verde);
            F['Sopa_W_' + k].el.querySelectorAll('span').forEach(function (s) { s.style.color = '#fff'; });
          }
          total++;
          anunciar('¡Encontraste ' + w + '! ' + total + ' de ' + palabras.length + ' palabras.');
          if (total >= palabras.length) {
            guardar('sopa', total);
            texto('Puntaje_Sopa', '¡Encontraste las ' + palabras.length + ' palabras!'); ver('Puntaje_Sopa', true);
            terminadoJuego = true; terminar();
          }
        });
      });
    }

    /* --- Detective de discrepancias --- */
    else if (juego === 'detective') {
      var det = 0, errD = 0, vistas = {};
      var marcadorD = function () {
        if (det >= 4) {
          var pts = conTolerancia(4, errD);
          guardar('detective', pts);
          fondo_('Det_Marcador', COLOR.verde);
          texto('Det_Marcador', { t: '¡4 de 4! Puntaje: ' + pts + '/4. Con discrepancias NO se inicia la transfusión.', sz: F.Det_Marcador.f.p[0].r[0].sz * 13 / 15 });
        } else {
          texto('Det_Marcador', 'Discrepancias: ' + det + ' de 4  ·  Errores: ' + errD);
        }
      };
      nombres(/^Det_[BE]/).forEach(function (n) {
        clic(n, function (el) {
          if (vistas[n] || det >= 4) return;
          vistas[n] = true; el.disabled = true; registrar('detective', n, 1);
          var esError = n.charAt(4) === 'E';
          fondo_(n, esError ? COLOR.rojo : COLOR.verde);
          el.querySelectorAll('span').forEach(function (s) { s.style.color = '#fff'; });
          if (esError) det++; else errD++;
          anunciar(esError ? '¡Correcto! Ese dato no coincide.' : 'Ese dato sí coincide con la orden.');
          marcadorD();
          if (det >= 4) { terminadoJuego = true; terminar(); }
        });
      });
    }

    /* --- Monitor de la transfusión --- */
    else if (juego === 'monitor') {
      var pacientes = pres.datos.monitor.pacientes, r = 1, corriendo = false, hecho = false, ptsM = 0;
      var reloj_ = null, t0, tReac, tr_, reacciono;
      var signos = function (alarma) {
        var v = pacientes[r - 1][alarma ? 'alarma' : 'normal'];
        ['Mon_Temp', 'Mon_FC', 'Mon_PA', 'Mon_FR', 'Mon_Obs'].forEach(function (n, k) {
          texto(n, v[k], k < 4 ? (alarma ? '#FF6E6E' : '#7EF09E') : (alarma ? '#FFB478' : '#FFFFFF'));
        });
      };
      var preparar = function (n) {
        r = n; corriendo = false; hecho = false;
        signos(false); texto('Mon_Tiempo', '00:00'); texto('Mon_Ronda', 'Paciente ' + r + ' de 3'); ver('Mon_Retro', false);
      };
      var parar = function () { if (reloj_) { clearInterval(reloj_); reloj_ = null; } };
      limpiezas.push(parar);
      var finalizar = function (detuvo) {
        parar(); corriendo = false; hecho = true;
        registrar('monitor', r, detuvo && reacciono ? 'si' : 'no');
        var p = pacientes[r - 1], ok = false, msg;
        if (detuvo && reacciono) {
          ok = true; ptsM++;
          msg = '¡Bien! Suspendiste a los ' + ((Date.now() - tReac) / 1000).toFixed(1).replace('.', ',') + ' s ante ' + p.reaccion +
            '. Ahora: valora, mantén el acceso venoso, informa al médico y al banco de sangre, conserva la unidad y reporta.';
        } else if (detuvo) {
          msg = 'Suspendiste sin signos de reacción. Vigila de cerca, sobre todo al inicio, y actúa ante signos de alarma.';
        } else {
          msg = 'No suspendiste a tiempo ante ' + p.reaccion + '. Ante signos de alarma, suspende de inmediato.';
        }
        if (r >= 3) msg += '  Puntaje: ' + ptsM + ' de 3.';
        fondo_('Mon_Retro', ok ? COLOR.verde : COLOR.rojo);
        texto('Mon_Retro', msg); ver('Mon_Retro', true);
        anunciar(msg);
        if (r >= 3) { guardar('monitor', ptsM); terminadoJuego = true; terminar(); }
      };
      clic('Mon_Iniciar', function () {
        if (corriendo || hecho) return;
        corriendo = true; reacciono = false; ver('Mon_Retro', false); signos(false);
        tr_ = 4000 + Math.random() * 5000; t0 = Date.now();
        reloj_ = setInterval(function () {
          var el = Date.now() - t0;
          texto('Mon_Tiempo', '00:' + pad(Math.floor(el / 1000)));
          if (!reacciono && el >= tr_) { signos(true); reacciono = true; tReac = Date.now(); anunciar('Atención: cambian los signos del paciente.'); }
          if (reacciono && Date.now() - tReac > 6000) finalizar(false);
        }, 200);
      });
      clic('Mon_Suspender', function () { if (corriendo) finalizar(true); });
      clic('Mon_Siguiente', function () { if (!corriendo && hecho && r < 3) preparar(r + 1); });
      // 'Mon_Siguiente' y los demás botones nunca se bloquean al terminar el juego
      terminadoJuego = false;
    }

    /* --- Candado de seguridad --- */
    else if (juego === 'candado') {
      var cd = pres.datos.candado, act = null, resp = {}, aciertosC = 0, cod = '', abierto = false, ocupado = false;
      var pintarCodigo = function () {
        var s = [];
        for (var i = 0; i < 4; i++) s.push(i < cod.length ? cod.charAt(i) : '_');
        texto('Can_Codigo', s.join('  '));
      };
      [1, 2, 3, 4].forEach(function (k) {
        clic('Can_P_' + k, function () {
          if (resp[k] !== undefined) return;
          act = k;
          var p = cd.pistas[k - 1];
          texto('Can_Pregunta', p.q); texto('Can_O_A', p.A); texto('Can_O_B', p.B);
          fondo_('Can_O_A', COLOR.blanco); fondo_('Can_O_B', COLOR.blanco); ver('Can_Retro', false);
          anunciar(p.q);
        });
      });
      ['A', 'B'].forEach(function (L) {
        clic('Can_O_' + L, function () {
          if (act === null) return;
          var k = act, p = cd.pistas[k - 1], ok = L === p.ok;
          registrar('candado', k, L);
          resp[k] = ok ? 1 : 0; if (ok) aciertosC++;
          act = null;
          puntos.candado = aciertosC;
          fondo_('Can_O_' + p.ok, COLOR.palido);
          if (!ok) fondo_('Can_O_' + L, COLOR.rosaOpc);
          fondo_('Can_P_' + k, ok ? COLOR.verde : COLOR.naranja);
          if (F['Can_P_' + k]) {
            var b = F['Can_P_' + k].f.p[0].r[0];
            F['Can_P_' + k].p = [{ al: 'center', sa: 0, r: [{ t: 'Pista ' + k, sz: b.sz * 14 / 16, b: true, c: '#fff' }] },
              { al: 'center', sa: 0, r: [{ t: 'Dígito: ' + p.digito, sz: b.sz * 18 / 16, b: true, c: '#fff' }] }];
            pintarTexto(F['Can_P_' + k].el, F['Can_P_' + k].p);
          }
          var n = Object.keys(resp).length;
          var msg = (ok ? '¡Correcto! Tu dígito es ' : 'Incorrecto (sin punto). Tu dígito es ') + p.digito + '.';
          if (n >= 4) msg += '  Ya tienes los 4 dígitos: digita el código.';
          fondo_('Can_Retro', ok ? COLOR.verde : COLOR.naranja); texto('Can_Retro', msg); ver('Can_Retro', true);
          anunciar(msg);
        });
      });
      nombres(/^Can_K_\d$/).forEach(function (n) {
        clic(n, function () {
          if (abierto || ocupado || cod.length >= 4) return;
          cod += textoPlano(F[n].f); pintarCodigo();
          if (cod.length < 4) return;
          if (cod === cd.codigo) {
            abierto = true;
            fondo_('Can_Codigo', COLOR.verde);
            texto('Can_Codigo', cod.split('').join('  '), '#fff');
            texto('Can_Estado', '¡ABIERTO!');
            fondo_('Can_Retro', COLOR.verde); texto('Can_Retro', '¡Candado abierto!  Pistas acertadas: ' + aciertosC + ' de 4'); ver('Can_Retro', true);
            anunciar('¡Candado abierto!');
            guardar('candado', aciertosC);
            terminadoJuego = true; terminar();
          } else {
            ocupado = true;
            fondo_('Can_Codigo', COLOR.rojo); texto('Can_Estado', 'Código incorrecto');
            anunciar('Código incorrecto.');
            var t = setTimeout(function () {
              fondo_('Can_Codigo', '#142B20'); cod = ''; pintarCodigo(); ocupado = false;
            }, 900);
            limpiezas.push(function () { clearTimeout(t); });
          }
        });
      });
      clic('Can_Borrar', function () { if (abierto || ocupado) return; cod = ''; pintarCodigo(); });
      terminadoJuego = false;
    }

    /* --- Ayudas de los juegos con pasos y esperas (módulos 4, 6 y 11) --- */
    function espera(fn, ms) { var t = setTimeout(fn, ms); limpiezas.push(function () { clearTimeout(t); }); }
    function borde(n, color, pt) {
      if (!F[n]) return;
      F[n].el.style.border = color ? (pt * PT) + 'cqw solid ' + color : '0';
    }
    function tinta(n, color) {   // color de todo el texto de la forma
      if (F[n]) F[n].el.querySelectorAll('span').forEach(function (s) { s.style.color = color; });
    }

    /* --- Pulsar para ver (la animación de entrada del PowerPoint con desencadenador) --- */
    if (juego === 'revelar') {
      (d.revelar || []).forEach(function (r) {
        var b = h('button', { type: 'button', class: 'pi-disparo', 'aria-label': r.etiqueta + ': ver el tiempo de atención' });
        posicionar(b, r);
        b.addEventListener('click', function () {
          var o = F[r.destino];
          if (!o) return;
          if (o.el.hidden) {
            o.el.hidden = false; o.el.classList.remove('pi-nuevo'); void o.el.offsetWidth; o.el.classList.add('pi-nuevo');
            anunciar(r.etiqueta + ': ' + textoPlano(o.f));
          }
        });
        capa.append(b);
      });
    }

    /* --- Módulo 4, juego 1: elige un ítem y luego el momento de la lista al que pertenece --- */
    else if (juego === 'clasifica') {
      var concep = nombres(/^Con_/), elegido = null, ubicados = 0, primeros = 0, ubic = {}, fallos = {}, ocupados = {}, ocupadoCl = false;
      var origen = {};
      concep.forEach(function (n) { origen[n] = { x: F[n].f.x, y: F[n].f.y }; F[n].el.classList.add('pi-mueve'); });
      [1, 2, 3].forEach(function (i) {   // el fondo y los espacios de cada columna se anuncian con el nombre del momento
        var t = F['Col_' + i + '_t'];
        ['', '_s1', '_s2'].forEach(function (s) {
          if (t && F['Col_' + i + s]) F['Col_' + i + s].el.setAttribute('aria-label', 'Momento: ' + textoPlano(t.f));
        });
      });
      var quitarBorde = function () { concep.forEach(function (n) { if (!ubic[n]) borde(n, null); }); };
      concep.forEach(function (n) {
        clic(n, function () {
          if (ubic[n] || ocupadoCl) return;
          quitarBorde();
          borde(n, COLOR.naranja, 4);
          elegido = n;
          anunciar('Elegiste: ' + textoPlano(F[n].f) + '. Ahora elige el momento de la lista al que pertenece.');
        });
      });
      nombres(/^Col_/).forEach(function (n) {
        clic(n, function () {
          if (!elegido || ocupadoCl) return;
          var c = F[elegido], idx = n.charAt(4), slot = null;
          if (ubic[elegido]) return;
          [1, 2].some(function (j) { var s = F['Col_' + idx + '_s' + j]; if (s && !ocupados[s.f.n]) { slot = s; return true; } return false; });
          var nom = elegido;
          registrar('clasifica', nom, idx);
          borde(nom, null); elegido = null;
          var centrar = function (s) {
            c.el.style.left = (s.f.x + (s.f.w - c.f.w) / 2) + '%';
            c.el.style.top = (s.f.y + (s.f.h - c.f.h) / 2) + '%';
          };
          if (nom.charAt(4) === idx && slot) {
            centrar(slot); ubic[nom] = true; ocupados[slot.f.n] = true;
            fondo_(nom, COLOR.lima);
            if (!fallos[nom]) primeros++;
            ubicados++;
            anunciar('¡Correcto! ' + textoPlano(c.f) + ' va en «' + textoPlano(F['Col_' + idx + '_t'].f) + '».');
            if (ubicados >= concep.length) {
              guardar('clasifica', primeros);
              texto('Puntaje_Juego', '¡Terminaste! Acertaste ' + primeros + ' de ' + concep.length + ' al primer intento'); ver('Puntaje_Juego', true);
              terminadoJuego = true; terminar();
            }
          } else {
            fallos[nom] = true; ocupadoCl = true;
            centrar(slot || F['Col_' + idx + '_s1']);
            fondo_(nom, COLOR.rojo);
            anunciar('Incorrecto. ' + textoPlano(c.f) + ' no va en «' + textoPlano(F['Col_' + idx + '_t'].f) + '». Vuelve a intentarlo.');
            espera(function () {
              c.el.style.left = origen[nom].x + '%'; c.el.style.top = origen[nom].y + '%';
              fondo_(nom, COLOR.verde); ocupadoCl = false;
            }, 900);
          }
        });
      });
    }

    /* --- Módulo 3: relaciona cada concepto con su definición (macros SeleccionarConcepto / ColocarConcepto).
           Como en los demás juegos de unir, se puede elegir primero el concepto o la definición. --- */
    else if (juego === 'concepto') {
      var conceptos = nombres(/^Con_\d$/), elegidoC = null, defElegida = null, ubicC = {}, falloC = {}, slotOcupado = {};
      var totalC = conceptos.length, ubicadosC = 0, primerosC = 0, ocupadoC = false, origenC = {};
      conceptos.forEach(function (n) { origenC[n] = { x: F[n].f.x, y: F[n].f.y }; F[n].el.classList.add('pi-mueve'); });
      var defTexto = function (i) { return textoPlano(F['Def_' + i + '_txt'].f); };
      [1, 2, 3, 4, 5, 6].forEach(function (i) {   // las tres formas de cada definición se anuncian con su texto
        ['', '_slot', '_txt'].forEach(function (s) { if (F['Def_' + i + s]) F['Def_' + i + s].el.setAttribute('aria-label', 'Definición: ' + defTexto(i)); });
      });
      var soltarElegidos = function () {
        conceptos.forEach(function (n) { if (!ubicC[n]) borde(n, null); });
        [1, 2, 3, 4, 5, 6].forEach(function (i) { if (!slotOcupado[i]) borde('Def_' + i, null); });
        elegidoC = null; defElegida = null;
      };
      var colocar = function (nom, idx) {
        var c = F[nom], slot = F['Def_' + idx + '_slot'];
        registrar('concepto', nom, String(idx));
        soltarElegidos();
        if (!slot) return;
        c.el.style.left = (slot.f.x + (slot.f.w - c.f.w) / 2) + '%';
        c.el.style.top = (slot.f.y + (slot.f.h - c.f.h) / 2) + '%';
        if (nom.charAt(4) === String(idx)) {
          ubicC[nom] = true; slotOcupado[idx] = true;
          fondo_(nom, COLOR.lima);
          c.el.classList.add('pi-ok'); marca(c.el, true);
          if (!falloC[nom]) primerosC++;
          ubicadosC++;
          anunciar('¡Correcto! ' + textoPlano(c.f) + ' corresponde a esa definición. ' + ubicadosC + ' de ' + totalC + '.');
          if (ubicadosC >= totalC) {
            guardar('concepto', primerosC);
            texto('Puntaje_Juego', '¡Terminaste! Acertaste ' + primerosC + ' de ' + totalC + ' al primer intento'); ver('Puntaje_Juego', true);
            terminadoJuego = true; terminar();
          }
        } else {
          falloC[nom] = true; ocupadoC = true;
          fondo_(nom, COLOR.rojo);
          c.el.classList.add('pi-mal'); marca(c.el, false);
          anunciar('Incorrecto. ' + textoPlano(c.f) + ' no corresponde a esa definición. Vuelve a intentarlo.');
          espera(function () {
            c.el.classList.remove('pi-mal'); var m = c.el.querySelector('.pi-marca'); if (m) m.remove();
            c.el.style.left = origenC[nom].x + '%'; c.el.style.top = origenC[nom].y + '%';
            fondo_(nom, COLOR.verde); ocupadoC = false;
          }, 900);
        }
      };
      conceptos.forEach(function (n) {
        clic(n, function () {
          if (ubicC[n] || ocupadoC) return;
          if (defElegida) { colocar(n, defElegida); return; }
          var igual = elegidoC === n;
          soltarElegidos();
          if (igual) return;
          borde(n, COLOR.naranja, 4); elegidoC = n;
          anunciar('Elegiste: ' + textoPlano(F[n].f) + '. Ahora elige su definición.');
        });
      });
      [1, 2, 3, 4, 5, 6].forEach(function (i) {
        ['', '_slot', '_txt'].forEach(function (s) {
          clic('Def_' + i + s, function () {
            if (ocupadoC || slotOcupado[i]) return;
            if (elegidoC) { colocar(elegidoC, i); return; }
            var igual = defElegida === i;
            soltarElegidos();
            if (igual) return;
            borde('Def_' + i, COLOR.naranja, 4); defElegida = i;
            anunciar('Elegiste la definición: ' + defTexto(i) + '. Ahora elige su concepto.');
          });
        });
      });
    }

    /* --- Módulo 5, juego 1: ordena los 5 momentos de la higiene de manos (clic en orden, del 1 al 5) --- */
    else if (juego === 'orden') {
      var sigO = 1, ocupadoO = false, falloO = {};
      nombres(/^Ord_\d$/).forEach(function (n) {
        F[n].el.classList.add('pi-mueve');
        clic(n, function (el) {
          var paso = Number(n.charAt(4)), c = F[n], slot = F['Ord_slot_' + paso];
          if (ocupadoO || c.ubicada) return;
          registrar('orden', sigO, paso);
          if (paso === sigO) {
            if (slot) {   // se coloca en su casilla, pegada abajo (como la macro: 0,08 in sobre el borde inferior)
              el.style.left = (slot.f.x + (slot.f.w - c.f.w) / 2) + '%';
              el.style.top = (slot.f.y + slot.f.h - c.f.h - 1.07) + '%';
            }
            c.ubicada = true; el.disabled = true;
            fondo_(n, COLOR.lima); tinta(n, '#203728'); el.classList.add('pi-ok'); marca(el, true);
            anunciar('¡Correcto! Momento ' + paso + ': ' + textoPlano(c.f) + '.');
            sigO++;
            if (paso === 5) {
              var ptsO = [1, 2, 3, 4, 5].filter(function (k) { return !falloO[k]; }).length;
              guardar('orden', ptsO);
              texto('Puntaje_Orden', '¡Terminaste! Acertaste ' + ptsO + ' de 5 al primer intento'); ver('Puntaje_Orden', true);
              anunciar('Terminaste. Acertaste ' + ptsO + ' de 5 al primer intento.');
              terminadoJuego = true; terminar();
            }
          } else {   // paso equivocado: parpadea en rojo y el paso que tocaba ya no suma
            falloO[sigO] = true; ocupadoO = true;
            fondo_(n, COLOR.rojo); el.classList.add('pi-mal'); marca(el, false);
            anunciar('Incorrecto. Ese no es el momento ' + sigO + '.');
            espera(function () {
              el.classList.remove('pi-mal'); var m = el.querySelector('.pi-marca'); if (m) m.remove();
              fondo_(n, COLOR.verde); ocupadoO = false;
            }, 700);
          }
        });
      });
    }

    /* --- Módulo 5, juego 2: memoria de aislamientos (4 parejas; al completarlas se obtiene el puntaje total) --- */
    else if (juego === 'memoria') {
      var selM = null, parejasM = 0, erroresM = 0, ocupadoM = false, intentosM = 0;
      var cara = function (n) { return 'Mem_F_' + n.slice(6); };
      nombres(/^Mem_B_/).forEach(function (n) {
        F[n].el.setAttribute('aria-label', 'Carta tapada');
        clic(n, function () {
          if (ocupadoM || selM === n) return;
          ver(n, false);   // destapa la carta
          anunciar('Carta: ' + textoPlano(F[cara(n)].f));
          if (!selM) { selM = n; return; }
          var a = selM, b = n;
          selM = null;
          registrar('memoria', ++intentosM, [a, b]);
          if (a.charAt(6) === b.charAt(6)) {   // misma pareja (el número que sigue a Mem_B_)
            fondo_(cara(a), COLOR.palido); fondo_(cara(b), COLOR.palido);
            parejasM++;
            anunciar('¡Pareja! ' + textoPlano(F[cara(a)].f) + ' con ' + textoPlano(F[cara(b)].f) + '.');
            if (parejasM >= 4) {
              var ptsM = 4;   // completar las 4 parejas da el puntaje total: equivocarse al explorar no resta (igual en el servidor)
              guardar('memoria', ptsM);
              texto('Puntaje_Memoria', '¡Completaste las 4 parejas!  Intentos: ' + intentosM + '  ·  Puntaje: ' + ptsM + ' de 4'); ver('Puntaje_Memoria', true);
              anunciar('Completaste las 4 parejas en ' + intentosM + ' intentos. Puntaje: ' + ptsM + ' de 4.');
              terminadoJuego = true; terminar();
            }
          } else {   // no es pareja: se muestran en rojo y se vuelven a tapar
            erroresM++; ocupadoM = true;
            fondo_(cara(a), COLOR.rosa); fondo_(cara(b), COLOR.rosa);
            anunciar('Esas cartas no son pareja. Sigue buscando.');
            espera(function () {
              fondo_(cara(a), COLOR.blanco); fondo_(cara(b), COLOR.blanco);
              ver(a, true); ver(b, true); ocupadoM = false;
            }, 1200);
          }
        });
      });
    }

    /* --- Módulo 5, juego 3: ¿alcohol o agua y jabón? (5 situaciones) --- */
    else if (juego === 'metodo') {
      var sitM = pres.datos.metodo.situaciones, im = 1, ptsT = 0, ocupadoT = false;
      [['Met_Alcohol', false], ['Met_Agua', true]].forEach(function (par) {
        clic(par[0], function () {
          if (ocupadoT || im > sitM.length) return;
          var s = sitM[im - 1], ok = par[1] === s.agua;
          registrar('metodo', im, par[1] ? 'agua' : 'alcohol');
          if (ok) ptsT++;
          var msg = (ok ? '¡Correcto! ' : 'Incorrecto. ') + s.exp;
          fondo_('Met_Retro', ok ? COLOR.verde : COLOR.rojo); texto('Met_Retro', msg); ver('Met_Retro', true);
          anunciar(msg);
          ocupadoT = true;
          espera(function () {
            im++;
            if (im <= sitM.length) {
              texto('Met_Situacion', sitM[im - 1].t); texto('Met_Contador', 'Situación ' + im + ' de ' + sitM.length);
              anunciar('Situación ' + im + ' de ' + sitM.length + '. ' + sitM[im - 1].t);
            } else {
              texto('Met_Situacion', '¡Terminaste! Acertaste ' + ptsT + ' de ' + sitM.length); texto('Met_Contador', 'Juego terminado');
              anunciar('Juego terminado. Acertaste ' + ptsT + ' de ' + sitM.length + '.');
              guardar('metodo', ptsT); terminadoJuego = true; terminar();
            }
            ver('Met_Retro', false);
            ocupadoT = false;
          }, 2200);
        });
      });
    }

    /* --- Módulo 10, juego 1: inspector de equipos (3 equipos; se revisan las 5 partes y se decide si se usa) --- */
    else if (juego === 'inspector') {
      var eqI = pres.datos.inspector.equipos, parI = pres.datos.inspector.partes, rI = 1, visI = {}, hechoI = false, ocupadoI = false, ptsI = 0;
      var prepararI = function (r) {   // deja el equipo r listo para revisar (macro PrepararInspector)
        rI = r; visI = {}; hechoI = false;
        texto('Insp_Equipo', eqI[r - 1].t);
        for (var k = 1; k <= 5; k++) {
          borde('Insp_P' + k, '#1E6E7A', 2);
          fondo_('Insp_H' + k, '#DDEEF0'); texto('Insp_H' + k, parI[k - 1] + ': sin revisar', '#203728');
          if (F['Insp_P' + k]) F['Insp_P' + k].el.disabled = false;
        }
        ver('Insp_Retro', false);
        anunciar(eqI[r - 1].t + '. Revisa las 5 partes.');
      };
      for (var kI = 1; kI <= 5; kI++) (function (k) {
        clic('Insp_P' + k, function () {
          if (hechoI || ocupadoI) return;
          var dato = eqI[rI - 1].h[k - 1], bien = dato[0] === 1;
          visI[k] = true;
          borde('Insp_P' + k, bien ? '#196C33' : '#C62828', 5);
          fondo_('Insp_H' + k, bien ? '#C8E6C9' : '#F4C7C7'); texto('Insp_H' + k, parI[k - 1] + ': ' + dato[1], '#203728');
          anunciar(parI[k - 1] + ': ' + dato[1] + (bien ? '. Bien.' : '. Falla.'));
        });
      })(kI);
      ['Insp_Usar', 'Insp_Retirar'].forEach(function (n) {
        clic(n, function () {
          if (hechoI || ocupadoI) return;
          for (var k = 1; k <= 5; k++) {
            if (!visI[k]) {
              fondo_('Insp_Retro', COLOR.naranja); texto('Insp_Retro', 'Primero revisa las 5 partes del equipo.'); ver('Insp_Retro', true);
              anunciar('Primero revisa las 5 partes del equipo.');
              return;
            }
          }
          var todoBien = eqI[rI - 1].h.every(function (x) { return x[0] === 1; });
          var usar = n === 'Insp_Usar', ok = usar === todoBien, msg;
          registrar('inspector', rI, usar ? 'A' : 'B');
          if (ok) ptsI++;
          hechoI = true;
          if (ok && usar) msg = '¡Correcto! Todo está en buen estado: el equipo se puede usar.';
          else if (ok) msg = '¡Correcto! Retíralo del servicio, rotúlalo, comunica y reporta la falla.';
          else if (usar) msg = 'Incorrecto: tiene fallas que comprometen la seguridad. Debe retirarse y reportarse.';
          else msg = 'Incorrecto: todas las partes están bien; el equipo se puede usar.';
          if (rI >= 3) msg += '  Puntaje: ' + ptsI + ' de 3.';
          fondo_('Insp_Retro', ok ? COLOR.verde : COLOR.rojo); texto('Insp_Retro', msg); ver('Insp_Retro', true);
          anunciar(msg);
          if (rI < 3) {
            ocupadoI = true;
            espera(function () { prepararI(rI + 1); ocupadoI = false; }, 3500);
          } else {
            guardar('inspector', ptsI); terminadoJuego = true; terminar();
          }
        });
      });
    }

    /* --- Módulo 10, juego 2: bingo de tecnovigilancia (9 balotas; cada acierto al primer intento suma) --- */
    else if (juego === 'bingo') {
      var defB = pres.datos.bingo.definiciones, salidasB = [], actB = 0, falloB = false, ocupadoB = false, ptsB = 0, marcadasB = {}, lineaB = false;
      var celdaB = {};   // número de término -> nombre de la casilla (Bin_<término>_<posición>)
      nombres(/^Bin_\d_\d$/).forEach(function (n) { celdaB[n.charAt(4)] = n; });
      var LINEAS = ['123', '456', '789', '147', '258', '369', '159', '357'];   // por posición en el cartón (3 x 3)
      var posB = {};
      nombres(/^Bin_\d_\d$/).forEach(function (n) { posB[n.charAt(6)] = n; });
      var hayLinea = function () {
        return LINEAS.some(function (l) { return l.split('').every(function (p) { return marcadasB[posB[p]]; }); });
      };
      clic('Bin_Sacar', function () {
        if (actB || ocupadoB || salidasB.length >= 9) return;
        var pend = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(function (k) { return salidasB.indexOf(k) < 0; });
        actB = pend[Math.floor(Math.random() * pend.length)];
        salidasB.push(actB); falloB = false;
        texto('Bin_Contador', 'Balota ' + salidasB.length + ' de 9'); texto('Bin_Definicion', defB[actB - 1]); ver('Bin_Retro', false);
        anunciar('Balota ' + salidasB.length + ' de 9. ' + defB[actB - 1]);
      });
      nombres(/^Bin_\d_\d$/).forEach(function (n) {
        clic(n, function (el) {
          if (!actB || ocupadoB || marcadasB[n]) return;
          var k = Number(n.charAt(4));
          registrar('bingo', actB, k);
          if (k === actB) {
            marcadasB[n] = true; fondo_(n, COLOR.verde); tinta(n, '#fff');
            if (!falloB) ptsB++;
            texto('Bin_Aciertos', 'Aciertos: ' + ptsB);
            actB = 0;
            var msg = '¡Correcto! Saca la siguiente balota.';
            if (!lineaB && hayLinea()) { lineaB = true; msg = '¡BINGO! Completaste una línea. Sigue sacando balotas.'; }
            if (salidasB.length >= 9) {
              msg = '¡Cartón completo! Aciertos al primer intento: ' + ptsB + ' de 9.';
              guardar('bingo', ptsB); terminadoJuego = true;
            }
            fondo_('Bin_Retro', COLOR.verde); texto('Bin_Retro', msg); ver('Bin_Retro', true);
            anunciar(msg);
            if (terminadoJuego) terminar();
          } else {   // equivocada: parpadea 0,7 s y esta balota ya no suma
            falloB = true; ocupadoB = true;
            fondo_(n, COLOR.rosaOpc);
            fondo_('Bin_Retro', COLOR.naranja); texto('Bin_Retro', 'No es ese término. Busca de nuevo (esta balota ya no suma).'); ver('Bin_Retro', true);
            anunciar('No es ese término. Busca de nuevo.');
            espera(function () { fondo_(n, COLOR.blanco); ocupadoB = false; }, 700);
          }
        });
      });
    }

    /* --- Módulo 10, juego 3: tablero de puntos (9 casillas, un solo intento por pregunta) --- */
    else if (juego === 'tablero') {
      var casT = pres.datos.tablero.casillas, actT = '', respT = {}, nT = 0, ptsPT = 0, aciertosT = 0;
      var puntosT = function () { texto('Tab_Puntos', 'Puntos: ' + ptsPT + '  ·  Aciertos: ' + aciertosT + ' de 9'); };
      nombres(/^Tab_\d_\d$/).forEach(function (n) {
        clic(n, function () {
          if (actT || respT[n] !== undefined) return;
          var c = n.charAt(4), v = Number(n.charAt(6)), q = casT[c + v];
          actT = n;
          fondo_(n, '#1E6E7A');
          texto('Tab_Pregunta', '(' + v * 100 + ' puntos)  ' + q.q);
          ['A', 'B', 'C'].forEach(function (L, i) { fondo_('Tab_O_' + L, COLOR.blanco); texto('Tab_O_' + L, L + '.  ' + q.o[i]); });
          ver('Tab_Retro', false);
          anunciar('(' + v * 100 + ' puntos) ' + q.q + ' A. ' + q.o[0] + '. B. ' + q.o[1] + '. C. ' + q.o[2] + '.');
        });
      });
      ['A', 'B', 'C'].forEach(function (L) {
        clic('Tab_O_' + L, function () {
          if (!actT) return;
          var n = actT, c = n.charAt(4), v = Number(n.charAt(6)), q = casT[c + v], ok = L === q.ok;
          actT = ''; nT++;
          registrar('tablero', (Number(c) - 1) * 3 + v, L);
          fondo_('Tab_O_' + q.ok, COLOR.palido);
          var msg;
          if (ok) {
            ptsPT += v * 100; aciertosT++; respT[n] = 1;
            fondo_(n, COLOR.verde); texto(n, '+' + v * 100);
            msg = '¡Correcto! Ganas ' + v * 100 + ' puntos.';
          } else {
            respT[n] = 0;
            fondo_('Tab_O_' + L, COLOR.rosaOpc); fondo_(n, COLOR.gris); texto(n, '0');
            msg = 'Incorrecto. La respuesta correcta es la ' + q.ok + '.';
          }
          puntosT();
          if (nT >= 9) { msg += '  Tablero completo: ' + ptsPT + ' puntos.'; guardar('tablero', aciertosT); terminadoJuego = true; }
          fondo_('Tab_Retro', ok ? COLOR.verde : COLOR.rojo); texto('Tab_Retro', msg); ver('Tab_Retro', true);
          anunciar(msg);
          if (terminadoJuego) terminar();
        });
      });
    }

    /* --- Módulo 8, juego 1: verifica la manilla (4 rondas; se elige la manilla que coincide con los datos de la madre) --- */
    else if (juego === 'manillas') {
      var ronM = pres.datos.manillas.rondas, iM = 1, ptsMa = 0, ocupadoMa = false;
      var mostrarM = function (r) {   // macro MostrarRonda
        var o = ronM[r - 1];
        texto('Man_Ronda', 'Ronda ' + r + ' de ' + ronM.length);
        fondo_('Man_Situacion', '#EAF5EC'); texto('Man_Situacion', o.s, '#203728');
        texto('Man_Madre', o.m);
        ['A', 'B', 'C'].forEach(function (L, k) { fondo_('Man_' + L, '#FBE7EF'); texto('Man_' + L, o.o[k]); ver('Man_' + L, true); });
        anunciar('Ronda ' + r + ' de ' + ronM.length + '. ' + o.s + ' ' + o.m);
      };
      ['A', 'B', 'C'].forEach(function (L) {
        clic('Man_' + L, function () {
          if (ocupadoMa || iM > ronM.length) return;
          var o = ronM[iM - 1], ok = L === o.ok;
          registrar('manillas', iM, L);
          if (ok) ptsMa++;
          fondo_('Man_' + o.ok, COLOR.palido);
          if (!ok) fondo_('Man_' + L, COLOR.rosaOpc);
          var msg = (ok ? '¡Correcto! ' : 'Manilla equivocada. ') + o.e;
          fondo_('Man_Situacion', ok ? COLOR.verde : COLOR.rojo); texto('Man_Situacion', msg, '#FFFFFF');
          anunciar(msg);
          ocupadoMa = true;
          if (iM >= ronM.length) guardar('manillas', ptsMa);
          espera(function () {
            iM++;
            if (iM <= ronM.length) mostrarM(iM);
            else {
              var fin = '¡Terminaste! Verificaste correctamente ' + ptsMa + ' de ' + ronM.length + ' manillas.';
              fondo_('Man_Situacion', COLOR.naranja); texto('Man_Situacion', fin, '#FFFFFF'); texto('Man_Ronda', 'Juego terminado');
              anunciar(fin);
              terminadoJuego = true; terminar();
            }
            ocupadoMa = false;
          }, 3000);
        });
      });
    }

    /* --- Módulo 8, juego 2: ruleta del binomio (6 temas, una pregunta por tema) --- */
    else if (juego === 'ruleta') {
      var preR = pres.datos.ruleta.preguntas, estR = {}, posR = 0, actR = 0, nR = 0, ptsR = 0, girandoR = false;
      if (F.Rul_Retro) {   // el mensaje puede ocupar dos líneas: la caja crece hacia abajo en vez de desbordarse sobre el fondo
        F.Rul_Retro.el.style.height = 'auto'; F.Rul_Retro.el.style.minHeight = F.Rul_Retro.f.h + '%';
      }
      var pintarTema = function (k, act) {   // macro PintarTema
        var e = estR[k];
        fondo_('Rul_T_' + k, act ? COLOR.naranja : e === 'OK' ? COLOR.lima : e === 'NO' ? COLOR.rosaOpc : '#FBE7EF');
        tinta('Rul_T_' + k, act ? '#FFFFFF' : '#203728');
      };
      clic('Rul_Girar', function () {
        if (girandoR || actR) return;
        var pend = [1, 2, 3, 4, 5, 6].filter(function (k) { return !estR[k]; });
        if (!pend.length) return;
        var destino = pend[Math.floor(Math.random() * pend.length)];
        girandoR = true; ver('Rul_Retro', false);
        ['A', 'B', 'C'].forEach(function (L) { fondo_('Rul_O_' + L, COLOR.blanco); texto('Rul_O_' + L, ''); });
        texto('Rul_Pregunta', 'Girando...');
        anunciar('Girando la ruleta.');
        var actual = posR || 1, pasos = 12 + ((destino - actual + 6) % 6), p = 0;
        var paso = function () {
          p++;
          pintarTema(actual, false);
          actual = (actual % 6) + 1;
          pintarTema(actual, true);
          if (p < pasos) espera(paso, 50 + 300 * Math.pow(p / pasos, 2));
          else {
            posR = actual; actR = destino; girandoR = false;
            var q = preR[destino - 1];
            texto('Rul_Pregunta', q.q);
            ['A', 'B', 'C'].forEach(function (L, i) { texto('Rul_O_' + L, q.o[i]); });
            anunciar(q.q + ' ' + q.o.join('. '));
          }
        };
        espera(paso, 50);
      });
      ['A', 'B', 'C'].forEach(function (L) {
        clic('Rul_O_' + L, function () {
          if (!actR) return;
          var k = actR, q = preR[k - 1], ok = L === q.ok;
          registrar('ruleta', k, L);
          if (ok) ptsR++;
          nR++; actR = 0;
          fondo_('Rul_O_' + q.ok, COLOR.palido);
          if (!ok) fondo_('Rul_O_' + L, COLOR.rosaOpc);
          estR[k] = ok ? 'OK' : 'NO'; pintarTema(k, false);
          var msg = (ok ? '¡Correcto! ' : 'Incorrecto. ') + q.e;
          if (nR >= 6) msg += '  ·  Puntaje: ' + ptsR + ' de 6';
          fondo_('Rul_Retro', ok ? COLOR.verde : COLOR.rojo); texto('Rul_Retro', msg); ver('Rul_Retro', true);
          anunciar(msg);
          if (nR >= 6) {
            texto('Rul_Pregunta', '¡Terminaste la ruleta! Puntaje: ' + ptsR + ' de 6');
            guardar('ruleta', ptsR); terminadoJuego = true; terminar();
          }
        });
      });
    }

    /* --- Módulo 8, juego 3: ordena las letras (4 palabras; un error en una palabra la deja sin punto) --- */
    else if (juego === 'letras') {
      var palA = pres.datos.letras.palabras, iA = 1, txtA = '', finA = false, falloA = false, ocupadoA = false, ptsA = 0, usadaA = {};
      var limpiarA = function () {   // macro LimpiarAnagrama
        for (var k = 0; k < 10; k++) {
          texto('Ana_S_' + k, ''); fondo_('Ana_S_' + k, COLOR.blanco);
          fondo_('Ana_T_' + k, '#E48FB0');
        }
        usadaA = {}; txtA = '';
      };
      var prepararA = function (i) {   // macro PrepararAnagrama
        var w = palA[i - 1].w, scr = palA[i - 1].s;
        texto('Ana_Pista', palA[i - 1].p); texto('Ana_Contador', 'Palabra ' + i + ' de ' + palA.length);
        for (var k = 0; k < 10; k++) {
          ver('Ana_S_' + k, k < w.length); ver('Ana_T_' + k, k < w.length);
          texto('Ana_T_' + k, k < scr.length ? scr.charAt(k) : '');
        }
        limpiarA(); ver('Ana_Retro', false);
        iA = i; finA = false; falloA = false;
        anunciar('Palabra ' + i + ' de ' + palA.length + '. ' + palA[i - 1].p + '. Letras: ' + scr.split('').join(' '));
      };
      for (var kA = 0; kA < 10; kA++) (function (k) {
        clic('Ana_T_' + k, function () {
          if (finA || ocupadoA || usadaA[k]) return;
          var w = palA[iA - 1].w;
          if (txtA.length >= w.length) return;
          var letra = textoPlano(F['Ana_T_' + k] ? { p: F['Ana_T_' + k].p } : { p: [] }).trim();
          texto('Ana_S_' + txtA.length, letra);
          txtA += letra; usadaA[k] = true;
          fondo_('Ana_T_' + k, '#C8C8C8');
          if (txtA.length < w.length) return;
          registrar('letras', iA, txtA);
          var i, msg;
          if (txtA === w) {
            for (i = 0; i < w.length; i++) fondo_('Ana_S_' + i, COLOR.palido);
            if (!falloA) ptsA++;
            finA = true;
            msg = '¡Correcto! La palabra es ' + w + (iA >= palA.length ? '  ·  Puntaje: ' + ptsA + ' de ' + palA.length : '  ·  Pasa a la siguiente palabra');
            fondo_('Ana_Retro', COLOR.verde); texto('Ana_Retro', msg); ver('Ana_Retro', true);
            anunciar(msg);
            if (iA >= palA.length) { guardar('letras', ptsA); terminadoJuego = true; terminar(); }
          } else {
            falloA = true; ocupadoA = true;
            for (i = 0; i < w.length; i++) fondo_('Ana_S_' + i, COLOR.rosaOpc);
            fondo_('Ana_Retro', COLOR.naranja); texto('Ana_Retro', 'No es la palabra. Intenta de nuevo (esta palabra ya no suma punto).'); ver('Ana_Retro', true);
            anunciar('No es la palabra. Intenta de nuevo.');
            espera(function () { limpiarA(); ocupadoA = false; }, 1000);
          }
        });
      })(kA);
      clic('Ana_Borrar', function () { if (finA || ocupadoA) return; limpiarA(); anunciar('Letras borradas.'); });
      clic('Ana_Siguiente', function () { if (ocupadoA || iA >= palA.length) return; prepararA(iA + 1); });
    }

    /* --- Módulo 12, juego 1: dominó (6 fichas; la ficha Dom_k va en la casilla Dom_slot_k, en orden) --- */
    else if (juego === 'domino') {
      var domSig = 1, domPts = 0, domFallo = {}, domOcupado = false, domPuesta = {};
      if (F.Dom_Retro) { F.Dom_Retro.el.style.height = 'auto'; F.Dom_Retro.el.style.minHeight = F.Dom_Retro.f.h + '%'; }
      nombres(/^Dom_\d$/).forEach(function (n) {
        clic(n, function (el) {
          var k = Number(n.slice(4));
          if (domOcupado || domPuesta[k]) return;
          registrar('domino', domSig, k);
          var msg;
          if (k === domSig) {   // macro JugarFicha: acierto
            var casilla = F['Dom_slot_' + k];
            if (casilla) { el.style.left = casilla.f.x + '%'; el.style.top = casilla.f.y + '%'; }
            fondo_(n, COLOR.palido); domPuesta[k] = true; el.disabled = true;
            if (!domFallo[k]) domPts++;
            domSig = k + 1;
            msg = k >= 6 ? '¡Cadena completa! ' + domPts + ' de 6 al primer intento.' : '¡Correcto! Busca la siguiente ficha.';
            fondo_('Dom_Retro', COLOR.verde); texto('Dom_Retro', msg); ver('Dom_Retro', true);
            anunciar(msg);
            if (k >= 6) { guardar('domino', domPts); terminadoJuego = true; terminar(); }
          } else {   // ficha que no continúa la cadena: la ficha esperada ya no suma punto
            domFallo[domSig] = true; domOcupado = true;
            fondo_(n, COLOR.rosaOpc);
            msg = 'Esa ficha no continúa la cadena.';
            fondo_('Dom_Retro', COLOR.naranja); texto('Dom_Retro', msg); ver('Dom_Retro', true);
            anunciar(msg);
            espera(function () { fondo_(n, '#E1EEF6'); domOcupado = false; }, 700);
          }
        });
      });
    }

    /* --- Módulo 12, juego 2: calendario de reporte al INVIMA (4 casos; evento adverso = hasta 5 días calendario, incidente = trimestral) --- */
    else if (juego === 'calendario') {
      var calCasos = pres.datos.calendario.casos, calI = 1, calPts = 0, calOcupado = false;
      if (F.Cal_Retro) { F.Cal_Retro.el.style.height = 'auto'; F.Cal_Retro.el.style.minHeight = F.Cal_Retro.f.h + '%'; }
      var calMostrar = function (i) {   // macro MostrarCaso (con LimpiarCalendario)
        var c = calCasos[i - 1];
        for (var dd = 1; dd <= 31; dd++) { fondo_('Cal_' + dd, COLOR.blanco); tinta('Cal_' + dd, '#203728'); }
        texto('Cal_Caso', 'Caso ' + i + ' de ' + calCasos.length);
        texto('Cal_Situacion', c.s);
        fondo_('Cal_' + c.i, COLOR.naranja); tinta('Cal_' + c.i, '#FFFFFF');
        ver('Cal_Retro', false);
        anunciar('Caso ' + i + ' de ' + calCasos.length + '. ' + c.s);
      };
      var calEvaluar = function (ok) {   // macro EvaluarCaso
        var c = calCasos[calI - 1], dd, msg;
        if (ok) calPts++;
        calOcupado = true;
        if (c.t === 'EA') for (dd = c.i + 1; dd <= c.f; dd++) fondo_('Cal_' + dd, COLOR.palido);
        msg = (ok ? '¡Correcto! ' : 'Incorrecto. ') + c.e;
        if (calI >= calCasos.length) { msg += '  Puntaje: ' + calPts + ' de ' + calCasos.length + '.'; guardar('calendario', calPts); }
        fondo_('Cal_Retro', ok ? COLOR.verde : COLOR.rojo); texto('Cal_Retro', msg); ver('Cal_Retro', true);
        anunciar(msg);
        espera(function () {
          calI++;
          if (calI <= calCasos.length) calMostrar(calI);
          else {
            var fin = '¡Terminaste! Acertaste ' + calPts + ' de ' + calCasos.length + ' casos.';
            texto('Cal_Situacion', fin); texto('Cal_Caso', 'Juego terminado');
            anunciar(fin);
            terminadoJuego = true; terminar();
          }
          calOcupado = false;
        }, 4000);
      };
      nombres(/^Cal_\d+$/).forEach(function (n) {
        clic(n, function () {
          if (calOcupado || calI > calCasos.length) return;
          var c = calCasos[calI - 1], dia = Number(n.slice(4));
          var ok = c.t === 'EA' && dia >= c.i && dia <= c.f;
          registrar('calendario', calI, dia);
          if (!ok) fondo_(n, COLOR.rosaOpc);
          calEvaluar(ok);
        });
      });
      clic('Cal_Trim', function () {
        if (calOcupado || calI > calCasos.length) return;
        registrar('calendario', calI, 'trimestral');
        calEvaluar(calCasos[calI - 1].t === 'INC');
      });
    }

    /* --- Módulo 12, juego 3: mapa de las pruebas POCT (3 preguntas; se marcan los servicios correctos y se verifica) --- */
    else if (juego === 'poct') {
      var pocPre = pres.datos.poct.preguntas, pocI = 1, pocPts = 0, pocOcupado = false, pocSel = {};
      if (F.Map_Retro) { F.Map_Retro.el.style.height = 'auto'; F.Map_Retro.el.style.minHeight = F.Map_Retro.f.h + '%'; }
      var pocLimpiar = function () {   // macro LimpiarMapa
        for (var k = 1; k <= 6; k++) { fondo_('Map_' + k, COLOR.blanco); tinta('Map_' + k, '#203728'); }
        pocSel = {};
      };
      for (var kP = 1; kP <= 6; kP++) (function (k) {
        clic('Map_' + k, function () {   // macro TocarSala: marca o desmarca
          if (pocOcupado || pocI > pocPre.length) return;
          pocSel[k] = !pocSel[k];
          fondo_('Map_' + k, pocSel[k] ? '#2E6F95' : COLOR.blanco);
          tinta('Map_' + k, pocSel[k] ? '#FFFFFF' : '#203728');
        });
      })(kP);
      clic('Map_Verificar', function () {   // macro VerificarMapa
        if (pocOcupado || pocI > pocPre.length) return;
        var q = pocPre[pocI - 1], ok = true, n = 0, k, sel, debe, msg;
        for (k = 1; k <= 6; k++) {
          sel = !!pocSel[k]; debe = q.r.indexOf(String(k)) >= 0;
          if (sel) n++;
          if (sel !== debe) ok = false;
          if (sel && debe) fondo_('Map_' + k, COLOR.verde);
          else if (sel) fondo_('Map_' + k, COLOR.rojo);
          else if (debe) fondo_('Map_' + k, COLOR.seleccion);
          if (sel || debe) tinta('Map_' + k, '#FFFFFF');
        }
        if (n === 0) {
          pocLimpiar();
          msg = 'Primero selecciona al menos un servicio en el plano.';
          fondo_('Map_Retro', COLOR.naranja); texto('Map_Retro', msg); ver('Map_Retro', true);
          anunciar(msg);
          return;
        }
        registrar('poct', pocI, [1, 2, 3, 4, 5, 6].filter(function (k) { return pocSel[k]; }).map(String));
        if (ok) pocPts++;
        msg = (ok ? '¡Correcto! ' : 'Verde: correcto; rojo: sobra; naranja: faltó. ') + q.e;
        if (pocI >= pocPre.length) { msg += '  Puntaje: ' + pocPts + ' de ' + pocPre.length + '.'; guardar('poct', pocPts); }
        fondo_('Map_Retro', ok ? COLOR.verde : COLOR.naranja); texto('Map_Retro', msg); ver('Map_Retro', true);
        anunciar(msg);
        pocOcupado = true;
        espera(function () {
          pocI++;
          if (pocI <= pocPre.length) {
            pocLimpiar();
            texto('Map_Contador', 'Pregunta ' + pocI + ' de ' + pocPre.length);
            texto('Map_Pregunta', pocPre[pocI - 1].q);
            ver('Map_Retro', false);
            anunciar('Pregunta ' + pocI + ' de ' + pocPre.length + '. ' + pocPre[pocI - 1].q);
          } else {
            var fin = '¡Terminaste el mapa! Puntaje: ' + pocPts + ' de ' + pocPre.length + '.';
            texto('Map_Contador', 'Juego terminado'); texto('Map_Pregunta', fin);
            anunciar(fin);
            terminadoJuego = true; terminar();
          }
          pocOcupado = false;
        }, 4000);
      });
    }

    /* --- Módulo 4, juego 2: verdadero o falso (solo el primer intento de cada afirmación suma) --- */
    else if (juego === 'vf') {
      var filas = {}, respVF = {};
      nombres(/^VF_\d_[VF]_(ok|no)$/).forEach(function (n) {
        var m = /^VF_(\d)_([VF])_(ok|no)$/.exec(n);
        filas[m[1]] = true;
        clic(n, function (el) {
          var correcta = m[3] === 'ok';
          registrar('vf', m[1], m[2]);
          if (respVF[m[1]] === undefined) respVF[m[1]] = correcta ? 1 : 0;
          fondo_(n, correcta ? COLOR.verde : COLOR.rojo); tinta(n, '#fff');
          anunciar(correcta ? '¡Correcto!' : 'Incorrecto.');
          var total = Object.keys(filas).length;
          if (Object.keys(respVF).length >= total) {
            var ac = Object.keys(respVF).filter(function (k) { return respVF[k] === 1; }).length;
            guardar('vf', ac);
            texto('Puntaje_VF', 'Acertaste ' + ac + ' de ' + total + ' al primer intento'); ver('Puntaje_VF', true);
            anunciar('Acertaste ' + ac + ' de ' + total + ' al primer intento.');
            terminadoJuego = true; terminar();
          }
        });
      });
    }

    /* --- Módulo 6, juego 1: caza de riesgos (hay 5; clic solo en las situaciones de riesgo) --- */
    else if (juego === 'caza') {
      var encC = 0, errC = 0, marcadasC = {}, totalC = nombres(/^Caz_R_\d$/).length;
      var marcadorC = function () {
        texto('Caz_Marcador', [{ t: 'Riesgos', sz: 14 * PT, c: COLOR.verde }, { t: encC + ' de ' + totalC, sz: 26 * PT, c: COLOR.verde },
          { t: 'Errores', sz: 14 * PT, c: COLOR.naranja }, { t: String(errC), sz: 26 * PT, c: COLOR.naranja }]);
      };
      nombres(/^Caz_[RS]_\d$/).forEach(function (n) {
        clic(n, function (el) {
          if (marcadasC[n]) return;
          marcadasC[n] = true; el.disabled = true; registrar('caza', n, 1);
          var riesgo = n.charAt(4) === 'R';
          fondo_(n, riesgo ? COLOR.rojo : COLOR.verde); tinta(n, '#fff');
          el.classList.add(riesgo ? 'pi-ok' : 'pi-mal');
          if (riesgo) encC++; else errC++;
          anunciar(riesgo ? '¡Correcto! ' + textoPlano(F[n].f) + ' es una situación de riesgo.' : 'Incorrecto. ' + textoPlano(F[n].f) + ' no es un riesgo de caída.');
          marcadorC();
          if (encC >= totalC) {
            var pts = conTolerancia(totalC, errC);
            guardar('caza', pts);
            texto('Puntaje_Caza', '¡Encontraste los ' + totalC + ' riesgos!  Errores: ' + errC + '  ·  Puntaje: ' + pts + ' de ' + totalC); ver('Puntaje_Caza', true);
            terminadoJuego = true; terminar();
          }
        });
      });
    }

    /* --- Módulo 6, juego 2: ahorcado de la prevención (3 palabras, máximo 6 errores cada una) --- */
    else if (juego === 'ahorcado') {
      var ah = pres.datos.ahorcado, iw = 1, usadas = '', errA = 0, finA = false, okA = 0;
      var mascara = function (w, usa) { return w.split('').map(function (ch) { return usa.indexOf(ch) >= 0 ? ch : '_'; }).join('  '); };
      var prepararPalabra = function (i) {
        iw = i; usadas = ''; errA = 0; finA = false;
        nombres(/^Tecla_\d+$/).forEach(function (n) { fondo_(n, COLOR.blanco); tinta(n, COLOR.verde); F[n].el.disabled = false; });
        texto('Ahc_Pista', ah.palabras[i - 1].pista);
        texto('Ahc_Contador', 'Palabra ' + i + ' de ' + ah.palabras.length);
        texto('Ahc_Palabra', mascara(ah.palabras[i - 1].p, ''));
        texto('Ahc_Errores', 'Errores: 0 de ' + ah.maxErrores);
        ver('Ahc_Retro', false);
        anunciar('Palabra ' + i + ' de ' + ah.palabras.length + '. ' + ah.palabras[i - 1].pista);
      };
      nombres(/^Tecla_\d+$/).forEach(function (n) {
        clic(n, function (el) {
          if (finA) return;
          var w = ah.palabras[iw - 1].p, letra = textoPlano(F[n].f);
          if (usadas.indexOf(letra) >= 0) return;
          usadas += letra; el.disabled = true;
          // Se envían las letras en el orden probado de cada palabra (solo hasta terminarla la primera vez); el servidor repite la partida
          var rA = puntos.resp.ahorcado || (puntos.resp.ahorcado = {}), cerr = puntos.ahorCerradas || (puntos.ahorCerradas = {});
          if (!cerr[iw]) rA[iw] = usadas;
          var esta = w.indexOf(letra) >= 0;
          fondo_(n, esta ? COLOR.verde : COLOR.rojo); tinta(n, '#fff');
          if (!esta) errA++;
          var mask = mascara(w, usadas), msg = '';
          texto('Ahc_Palabra', mask);
          texto('Ahc_Errores', 'Errores: ' + errA + ' de ' + ah.maxErrores);
          if (mask.indexOf('_') < 0) {
            okA++; finA = true; msg = '¡Muy bien! La palabra es ' + w;
            fondo_('Ahc_Retro', COLOR.verde);
          } else if (errA >= ah.maxErrores) {
            finA = true; msg = 'Se acabaron los intentos. La palabra era ' + w;
            texto('Ahc_Palabra', mascara(w, w));
            fondo_('Ahc_Retro', COLOR.rojo);
          }
          if (finA) {
            cerr[iw] = true;
            var ultima = iw >= ah.palabras.length;
            msg += ultima ? '   ·   Adivinaste ' + okA + ' de ' + ah.palabras.length + ' palabras' : '   ·   Pasa a la siguiente palabra';
            texto('Ahc_Retro', msg); ver('Ahc_Retro', true);
            anunciar(msg);
            if (ultima) { guardar('ahorcado', okA); terminadoJuego = true; terminar(); }
          } else {
            anunciar(esta ? 'La letra ' + letra + ' está en la palabra.' : 'La letra ' + letra + ' no está en la palabra.');
          }
        });
      });
      clic('Ahc_Siguiente', function () {
        if (!finA || iw >= ah.palabras.length) return;
        prepararPalabra(iw + 1);
      });
    }

    /* --- Módulo 6, juego 3: la noche de Don Jorge (5 decisiones) --- */
    else if (juego === 'caso') {
      var pasos = pres.datos.caso.pasos, ic = 1, ptsK = 0, ocupadoK = false;
      var mostrarPaso = function (i) {
        var p = pasos[i - 1];
        texto('Caso_Paso', 'Decisión ' + i + ' de ' + pasos.length); texto('Caso_Texto', p.q);
        ['A', 'B'].forEach(function (L) { texto('Caso_' + L, p[L]); fondo_('Caso_' + L, COLOR.blanco); ver('Caso_' + L, true); activo('Caso_' + L, true); });
        ver('Caso_Retro', false);
        anunciar('Decisión ' + i + ' de ' + pasos.length + '. ' + p.q);
      };
      ['A', 'B'].forEach(function (L) {
        clic('Caso_' + L, function () {
          if (ocupadoK || ic > pasos.length) return;
          var p = pasos[ic - 1], ok = L === p.ok;
          registrar('caso', ic, L);
          if (ok) ptsK++;
          ocupadoK = true; activo('Caso_A', false); activo('Caso_B', false);
          fondo_('Caso_' + L, ok ? COLOR.palido : COLOR.rosa);
          if (!ok) fondo_('Caso_' + p.ok, COLOR.palido);
          var msg = (ok ? '¡Decisión segura! ' : 'Riesgo de caída. ') + p.exp;
          fondo_('Caso_Retro', ok ? COLOR.verde : COLOR.rojo); texto('Caso_Retro', msg); ver('Caso_Retro', true);
          anunciar(msg);
          espera(function () {
            ic++;
            if (ic <= pasos.length) { mostrarPaso(ic); }
            else {
              texto('Caso_Texto', 'Caso terminado: tomaste ' + ptsK + ' de ' + pasos.length + ' decisiones seguras.');
              texto('Caso_Paso', 'Fin del caso');
              ver('Caso_A', false); ver('Caso_B', false); ver('Caso_Retro', false);
              anunciar('Caso terminado: tomaste ' + ptsK + ' de ' + pasos.length + ' decisiones seguras.');
              guardar('caso', ptsK); terminadoJuego = true; terminar();
            }
            ocupadoK = false;
          }, 2800);
        });
      });
    }

    /* --- Módulo 11, juego 1: los buzones (6 situaciones) --- */
    else if (juego === 'buzones') {
      var bz = pres.datos.buzones, ib = 1, ptsB = 0, ocupadoB = false;
      if (F.Buz_Tarjeta) F.Buz_Tarjeta.el.classList.add('pi-mueve');
      var mostrarSituacion = function (i) {
        var c = F.Buz_Tarjeta;
        if (c) {
          c.el.classList.remove('pi-mueve');
          c.el.style.left = c.f.x + '%'; c.el.style.top = c.f.y + '%';
          void c.el.offsetWidth; c.el.classList.add('pi-mueve');
        }
        texto('Buz_Tarjeta', bz.situaciones[i - 1].t); ver('Buz_Tarjeta', true);
        [1, 2, 3, 4].forEach(function (k) { borde('Buz_' + k, null); });
        texto('Buz_Contador', 'Situación ' + i + ' de ' + bz.situaciones.length);
        ver('Buz_Retro', false);
        anunciar('Situación ' + i + ' de ' + bz.situaciones.length + '. ' + bz.situaciones[i - 1].t);
      };
      [1, 2, 3, 4].forEach(function (k) {
        clic('Buz_' + k, function () {
          if (ocupadoB || ib > bz.situaciones.length) return;
          var s = bz.situaciones[ib - 1], ok = k === s.ok, c = F.Buz_Tarjeta, b = F['Buz_' + k];
          registrar('buzones', ib, k);
          if (ok) ptsB++;
          ocupadoB = true;
          if (c) {   // la tarjeta «entra» al buzón elegido
            c.el.style.left = (b.f.x + b.f.w / 2 - c.f.w / 2) + '%';
            c.el.style.top = (b.f.y - c.f.h / 2) + '%';
            espera(function () { c.el.hidden = true; }, 350);
          }
          borde('Buz_' + k, ok ? COLOR.verde : '#203728', 5);
          var msg;
          if (ok) msg = '¡Correcto! ' + bz.nombres[k - 1] + ': ' + s.exp;
          else { borde('Buz_' + s.ok, COLOR.verde, 5); msg = 'Era «' + bz.nombres[s.ok - 1] + '». ' + s.exp; }
          fondo_('Buz_Retro', ok ? COLOR.verde : COLOR.rojo); texto('Buz_Retro', msg); ver('Buz_Retro', true);
          anunciar(msg);
          espera(function () {
            ib++;
            if (ib <= bz.situaciones.length) { mostrarSituacion(ib); }
            else {
              mostrarSituacion(bz.situaciones.length);
              texto('Buz_Tarjeta', '¡Terminaste! Clasificaste bien ' + ptsB + ' de ' + bz.situaciones.length + ' situaciones.');
              texto('Buz_Contador', 'Juego terminado');
              anunciar('Juego terminado: clasificaste bien ' + ptsB + ' de ' + bz.situaciones.length + ' situaciones.');
              guardar('buzones', ptsB); terminadoJuego = true; terminar();
            }
            ocupadoB = false;
          }, 3000);
        });
      });
    }

    /* --- Módulo 11, juego 2: arma el reporte (5 campos, se elige la mejor redacción y se envía) --- */
    else if (juego === 'reporte') {
      var buenas = pres.datos.reporte.correctas, elegidas = {}, enviado = false;
      nombres(/^Rep_\d_[AB]$/).forEach(function (n) {
        clic(n, function () {
          if (enviado) return;
          var f = n.charAt(4), L = n.charAt(6), otra = 'Rep_' + f + '_' + (L === 'A' ? 'B' : 'A');
          elegidas[f] = L;
          fondo_(n, '#1E6E7A'); tinta(n, '#fff');
          fondo_(otra, COLOR.blanco); tinta(otra, '#203728');
        });
      });
      clic('Rep_Enviar', function () {
        if (enviado) return;
        var campos = buenas.length;
        for (var f = 1; f <= campos; f++) {
          if (!elegidas[f]) {
            fondo_('Rep_Retro', COLOR.naranja); texto('Rep_Retro', 'Elige una opción en los ' + campos + ' campos antes de enviar.'); ver('Rep_Retro', true);
            anunciar('Elige una opción en los ' + campos + ' campos antes de enviar.');
            return;
          }
        }
        enviado = true;
        var pts = 0;
        for (var g = 1; g <= campos; g++) {
          var buena = buenas.charAt(g - 1), el_ = elegidas[g];
          registrar('reporte', g, el_);
          if (el_ === buena) pts++;
          fondo_('Rep_' + g + '_' + buena, COLOR.palido); tinta('Rep_' + g + '_' + buena, '#203728');
          if (el_ !== buena) { fondo_('Rep_' + g + '_' + el_, COLOR.rosaOpc); tinta('Rep_' + g + '_' + el_, '#203728'); }
        }
        guardar('reporte', pts);
        var msg = 'Reporte enviado: ' + pts + ' de ' + campos + ' campos bien redactados. En verde, la mejor opción: hechos claros, sin señalamientos.';
        fondo_('Rep_Retro', pts === campos ? COLOR.verde : COLOR.naranja); texto('Rep_Retro', msg); ver('Rep_Retro', true);
        anunciar(msg);
        terminadoJuego = true; terminar();
      });
    }

    /* --- Módulo 11, juego 3: chat con Susanita Súper Segura (4 pasos) --- */
    else if (juego === 'chat') {
      var pc = pres.datos.chat.pasos, ip = 1, ptsC = 0, ocupadoC = false;
      var mostrarPasoChat = function (i) {
        var p = pc[i - 1];
        texto('Chat_Bot', p.q); texto('Chat_Paso', 'Paso ' + i + ' de ' + pc.length);
        ['A', 'B'].forEach(function (L) { texto('Chat_' + L, p[L]); fondo_('Chat_' + L, COLOR.blanco); ver('Chat_' + L, true); activo('Chat_' + L, true); });
        ver('Chat_User', false); ver('Chat_FB', false);
        anunciar('Paso ' + i + ' de ' + pc.length + '. Susanita dice: ' + p.q);
      };
      ['A', 'B'].forEach(function (L) {
        clic('Chat_' + L, function () {
          if (ocupadoC || ip > pc.length) return;
          var p = pc[ip - 1], ok = L === p.ok;
          registrar('chat', ip, L);
          if (ok) ptsC++;
          ocupadoC = true; activo('Chat_A', false); activo('Chat_B', false);
          fondo_('Chat_' + L, ok ? COLOR.palido : COLOR.rosaOpc);
          texto('Chat_User', p[L]); ver('Chat_User', true);
          espera(function () {
            fondo_('Chat_FB', ok ? COLOR.palido : COLOR.rosa); texto('Chat_FB', ok ? p.S : p.N); ver('Chat_FB', true);
            texto('Chat_Puntaje', 'Respuestas seguras: ' + ptsC + ' de ' + pc.length);
            anunciar((ok ? 'Respuesta segura. ' : 'Respuesta no segura. ') + (ok ? p.S : p.N));
          }, 800);
          espera(function () {
            ip++;
            if (ip <= pc.length) { mostrarPasoChat(ip); }
            else {
              texto('Chat_Bot', 'Tu reporte quedó registrado. ¡Gracias por reportar! Respuestas seguras: ' + ptsC + ' de ' + pc.length + '.');
              texto('Chat_Paso', 'Conversación terminada');
              ['Chat_User', 'Chat_FB', 'Chat_A', 'Chat_B'].forEach(function (n) { ver(n, false); });
              anunciar('Conversación terminada. Respuestas seguras: ' + ptsC + ' de ' + pc.length + '.');
              guardar('chat', ptsC); terminadoJuego = true; terminar();
            }
            ocupadoC = false;
          }, 4000);
        });
      });
    }

    /* --- Reto de selección --- */
    else if (juego === 'reto') {
      var numReto = pres.diapositivas.slice(0, indice).filter(function (x) { return x.juego === 'reto'; }).length + 1;
      var acerto = false;
      var letras = {};
      Object.keys(F).forEach(function (n) { var m = /^Op_([A-Z])_(ok|no|c)$/.exec(n); if (m) letras[m[1]] = true; });
      Object.keys(letras).forEach(function (L) {
        var caja = F['Op_' + L + '_ok'] || F['Op_' + L + '_no'], correcta = !!F['Op_' + L + '_ok'];
        var botones = [S('Op_' + L + '_ok'), S('Op_' + L + '_no'), S('Op_' + L + '_c')].filter(Boolean);
        var elegir = function () {
          if (acerto) return;
          if (puntos.retos[numReto] === undefined) puntos.retos[numReto] = correcta ? 1 : 0;   // solo el primer intento suma
          registrar('retos', numReto, L);
          ver('Ic_' + L, true);
          if (correcta) {
            acerto = true;
            fondo_(caja.f.n, COLOR.palido); ver('RetroNo', false); ver('RetroSi', true);
            Object.keys(F).filter(function (n) { return /^Op_/.test(n); }).forEach(function (n) { F[n].el.disabled = true; });
            anunciar('¡Correcto! ' + textoPlano(F.RetroSi ? F.RetroSi.f : caja.f) + ' Ya puedes continuar.');
            terminadoJuego = true; terminar();
          } else {
            fondo_(caja.f.n, COLOR.rosa);
            if (F.RetroSi && F.RetroSi.el.hidden) ver('RetroNo', true);
            botones.forEach(function (b) { b.el.disabled = true; });
            anunciar('Incorrecto. Intenta de nuevo.');
          }
        };
        botones.forEach(function (b) { b.el.addEventListener('click', elegir); });
      });
    }

    /* --- Cierre con el puntaje --- */
    else if (juego === 'cierre') {
      var valorDe = valorGrupo;
      // Al llegar a la diapositiva de cierre se guarda un intento por actividad.
      enviarResultados();
      clic('Boton_Puntaje', function () {
        var suma = 0, max = 0;
        var partes = (pres.puntaje || []).map(function (p) {
          var v = valorDe(p);
          suma += v; max += p.max;
          return p.nombre + ': ' + v + '/' + p.max;
        });
        var t = partes.join('  ·  ') + '  ·  Total: ' + suma + '/' + max;
        texto('Puntaje_Final', t);
        anunciar(t);
      });
    }

    // Cronómetro decorativo de los retos (en el PowerPoint solo cuenta 30 → 1 y al acabar muestra «¡Tiempo!»)
    if (d.cronometro) {
      var c = d.cronometro;
      var rel = h('div', { class: 'pi-reloj', role: 'timer', 'aria-label': 'Tiempo restante' });
      posicionar(rel, c);
      capa.append(rel);
      reloj = { el: rel, quedan: c.segundos, id: null, alAcabar: function () { ver('Fin del tiempo', true); } };
      pintarReloj();
      reanudarReloj();
    }
  }

  /* ---------- Cronómetro ---------- */
  function pintarReloj() {
    reloj.el.textContent = String(reloj.quedan);
    reloj.el.classList.toggle('pi-urgente', reloj.quedan <= 5);
  }
  function reanudarReloj() {
    if (!reloj || reloj.id || reloj.quedan <= 0 || document.hidden) return;
    reloj.id = setInterval(function () {
      reloj.quedan--;
      pintarReloj();
      if (reloj.quedan <= 0) { var fin = reloj.alAcabar; pausarReloj(); fin(); }
    }, 1000);
  }
  function pausarReloj() { if (reloj && reloj.id) { clearInterval(reloj.id); reloj.id = null; } }
  function pararReloj() { pausarReloj(); reloj = null; }

  /* ---------- Audio (como en el PowerPoint: suena al entrar en la diapositiva) ---------- */
  function tocar(lista) {
    lista.forEach(function (a) {
      var el = new Audio(url(a.src));
      el.volume = Math.max(0, Math.min(1, a.volumen == null ? 1 : a.volumen));
      el.muted = !sonido;
      audios.push(el);
      el.play().catch(function () { /* el navegador puede bloquearlo: el botón de sonido no cambia nada más */ });
    });
  }

  window.SusanaPresentaciones = { pintar: pintar, abrir: abrir };
})();
