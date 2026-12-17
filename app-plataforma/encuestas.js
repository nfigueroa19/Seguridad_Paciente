/* =====================================================================
   ENCUESTAS — sección solo para admin y editor (#encuestas).
   Muestra las respuestas anónimas de la encuesta de satisfacción que se contesta al descargar un certificado:
   resumen por módulo (tarjetas y barras por pregunta de selección), comentarios abiertos (positivo / qué mejorar)
   con búsqueda y «Ver más», y descarga de todas las respuestas en Excel.
   Datos: GET /api/admin/encuestas. Reutiliza las clases ind-* de indicadores.css. Aislado: IIFE, sin globales.
   ===================================================================== */
(function () {
  'use strict';
  var raiz = null, cuerpo = null, curso = '', pedido = 0, def = null;
  var ABIERTAS = [['p7', '👍 Lo que destacan'], ['p8', '💡 Qué cambiarían, eliminarían o agregarían']];
  var estadoCom = {};   // p7/p8 → { lista, hayMas, total, busqueda }

  function el(tag, clase, texto) { var e = document.createElement(tag); if (clase) e.className = clase; if (texto !== undefined) e.textContent = texto; return e; }
  function num(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function pc(n, total) { return total ? Math.round(n * 100 / total) : 0; }
  function pedirPreguntas() {
    if (def) return Promise.resolve(def);
    return fetch('./encuesta/preguntas.json?v=1').then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).then(function (d) { def = d; return d; });
  }
  function url(extra) {
    var q = new URLSearchParams(extra || {});
    if (curso) q.set('curso', curso);
    return '/api/admin/encuestas' + (q.toString() ? '?' + q : '');
  }
  function getJson(u) { return fetch(u, { credentials: 'same-origin' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); }

  /* ---------- Piezas ---------- */
  function tarjeta(clase, etq, valor, pie) {
    var t = el('div', 'ind-tarjeta ' + clase);
    t.append(el('span', 'ind-etq', etq), el('strong', 'ind-valor', valor), el('small', 'ind-pie', pie));
    return t;
  }
  function filtros(d) {
    var barra = el('div', 'ind-filtros');
    var lab = el('label', 'ind-filtro'); lab.append(el('span', '', 'Módulo'));
    var s = el('select'); s.name = 'curso'; s.append(new Option('Todos los módulos (' + num(d.modulos.reduce(function (a, m) { return a + m.respuestas; }, 0)) + ')', ''));
    d.modulos.forEach(function (m) { s.append(new Option(m.titulo + ' (' + num(m.respuestas) + ')', m.id)); });
    s.value = curso;
    s.addEventListener('change', function () { curso = s.value; cargar(); });
    lab.append(s); barra.append(lab);
    var xl = el('button', 'ind-excel', '⬇ Descargar Excel'); xl.type = 'button';
    xl.title = 'Descarga todas las respuestas (del módulo elegido) en Excel.';
    xl.addEventListener('click', function () { descargar(xl, d.modulos); });
    barra.append(xl);
    return barra;
  }
  function panelPregunta(p, cuentas, total, indice) {
    var caja = el('section', 'ind-panel');
    caja.append(el('h3', 'ind-t', (indice + 1) + '. ' + p.texto), el('p', 'ind-nota', p.tipo === 'unica' ? 'Selección única.' : 'Selección múltiple: una persona puede marcar varias, por eso los porcentajes pueden sumar más de 100 %.'));
    var lista = el('ul', 'ind-barras');
    // Ordenadas de la más marcada a la menos marcada (la selección única conserva su orden natural: Excelente → Mala).
    var filas = p.opciones.map(function (o, i) { return { o: o, n: cuentas[i] || 0, i: i }; });
    if (p.tipo === 'multiple') filas.sort(function (a, b) { return b.n - a.n || a.i - b.i; });
    var max = Math.max.apply(null, filas.map(function (f) { return f.n; }).concat([1]));
    filas.forEach(function (f) {
      var li = el('li', 'ind-fila');
      li.append(el('span', 'ind-fila-etq', f.o));
      var pista = el('div', 'ind-pista-h'); pista.setAttribute('role', 'img'); pista.setAttribute('aria-label', f.o + ': ' + f.n + ' (' + pc(f.n, total) + ' %)');
      var r = el('div', 'ind-relleno ' + (p.tipo === 'unica' ? ['ind-ok', 'ind-ok', 'ind-medio', 'ind-bajo'][f.i] || 'ind-neutro' : 'ind-ok')); r.style.width = (f.n * 100 / max) + '%';
      pista.append(r);
      li.append(pista, el('b', 'ind-fila-val', pc(f.n, total) + ' % · ' + num(f.n)));
      lista.append(li);
    });
    caja.append(lista);
    return caja;
  }

  /* ---------- Comentarios abiertos ---------- */
  function fechaCorta(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] : iso; }
  function panelComentarios(id, titulo, datos) {
    var est = estadoCom[id] = { lista: datos.lista.slice(), hayMas: datos.hayMas, total: datos.total, busqueda: '' };
    var caja = el('section', 'ind-panel enc-com');
    caja.append(el('h3', 'ind-t', titulo + ' · ' + num(datos.total) + (datos.total === 1 ? ' comentario' : ' comentarios')));
    caja.append(el('p', 'ind-nota', 'De la más reciente a la más antigua. Se muestran sin nombre.'));
    if (!datos.total) { caja.append(el('p', 'ind-vacio', 'Aún nadie ha escrito en esta pregunta.')); return caja; }
    var buscar = el('input', 'enc-buscar'); buscar.type = 'search'; buscar.placeholder = 'Buscar en los comentarios cargados…'; buscar.setAttribute('aria-label', 'Buscar en ' + titulo);
    var lista = el('ul', 'enc-lista'), mas = el('button', 'ind-limpiar enc-mas', 'Ver más comentarios'); mas.type = 'button';
    var cuenta = el('small', 'ind-nota enc-cuenta');
    function pintarLista() {
      var q = est.busqueda.toLowerCase();
      var vistos = est.lista.filter(function (c) { return !q || c.texto.toLowerCase().indexOf(q) >= 0; });
      lista.replaceChildren();
      vistos.forEach(function (c) {
        var li = el('li', 'enc-item');
        li.append(el('p', 'enc-texto-com', c.texto));
        var pie = el('div', 'enc-item-pie'); pie.append(el('span', 'enc-etiqueta', c.curso), el('span', '', fechaCorta(c.fecha)));
        li.append(pie); lista.append(li);
      });
      if (!vistos.length) lista.append(el('li', 'ind-vacio', q ? 'Ningún comentario cargado coincide con la búsqueda.' : 'Sin comentarios.'));
      cuenta.textContent = 'Mostrando ' + num(vistos.length) + ' de ' + num(est.total) + (est.lista.length < est.total ? ' (hay más sin cargar)' : '');
      mas.hidden = !est.hayMas;
    }
    buscar.addEventListener('input', function () { est.busqueda = buscar.value.trim(); pintarLista(); });
    mas.addEventListener('click', function () {
      mas.disabled = true; mas.textContent = 'Cargando…';
      getJson(url({ ver: id, antes: est.lista[est.lista.length - 1].id }))
        .then(function (r) { est.lista = est.lista.concat(r.comentarios); est.hayMas = r.hayMas; pintarLista(); })
        .catch(function () { mas.textContent = 'No se pudo cargar. Intenta de nuevo.'; })
        .then(function () { mas.disabled = false; if (est.hayMas && mas.textContent !== 'No se pudo cargar. Intenta de nuevo.') mas.textContent = 'Ver más comentarios'; });
    });
    caja.append(buscar, cuenta, lista, mas);
    pintarLista();
    return caja;
  }

  /* ---------- Descarga a Excel: se cargan JSZip y el generador solo al pulsar el botón ---------- */
  function cargarScript(src, listo) {
    if (listo()) return Promise.resolve();
    return new Promise(function (ok, mal) {
      var sc = document.createElement('script'); sc.src = src; sc.async = true;
      sc.onload = ok; sc.onerror = function () { mal(new Error('No se pudo cargar ' + src)); };
      document.head.appendChild(sc);
    });
  }
  function descargar(boton, modulos) {
    var rotulo = boton.textContent, fallo = false;
    boton.disabled = true; boton.textContent = 'Preparando Excel…';
    var nombreModulo = 'Todos los módulos';
    modulos.forEach(function (m) { if (m.id === curso) nombreModulo = m.titulo; });
    Promise.all([pedirPreguntas(), getJson(url({ exportar: 1 })),
      cargarScript('./vendor/docx-preview/jszip.min.js', function () { return window.JSZip; })
        .then(function () { return cargarScript('./encuestas-excel.js?v=1', function () { return window.EncuestasExcel; }); })
    ]).then(function (r) {
      return window.EncuestasExcel.descargar(r[1].filas, r[0].preguntas, 'encuestas-' + new Date().toISOString().slice(0, 10) + '.xlsx', nombreModulo);
    }).catch(function () { fallo = true; boton.textContent = 'No se pudo descargar'; setTimeout(function () { boton.textContent = rotulo; }, 2500); })
      .then(function () { boton.disabled = false; if (!fallo) boton.textContent = rotulo; });
  }

  /* ---------- Pintado ---------- */
  function pintar(d, preguntas) {
    cuerpo.replaceChildren();
    cuerpo.append(filtros(d));
    if (!d.total) {
      cuerpo.append(el('p', 'ind-vacio', curso ? 'Aún no hay respuestas de este módulo.' : 'Aún no hay respuestas. Aparecerán cuando las personas descarguen su primer certificado.'));
      return;
    }
    var c = d.conteos, buenas = (c.p1[0] || 0) + (c.p1[1] || 0);
    var sinDif = (c.p5[preguntas.preguntas[4].opciones.indexOf('No presenté dificultades')] || 0);
    var util = (c.p4[preguntas.preguntas[3].opciones.indexOf('Útil para mi práctica laboral')] || 0);
    var tarjetas = el('div', 'ind-tarjetas');
    tarjetas.append(
      tarjeta('ind-t-azul', 'Respuestas', num(d.total), curso ? 'de este módulo' : 'de todos los módulos'),
      tarjeta('ind-t-verde', 'Experiencia excelente o buena', pc(buenas, d.total) + ' %', num(buenas) + ' de ' + num(d.total) + ' respuestas'),
      tarjeta('ind-t-gris', 'Sin dificultades', pc(sinDif, d.total) + ' %', num(sinDif) + ' marcaron «No presenté dificultades»'),
      tarjeta('ind-t-naranja', 'Lo ven útil para su práctica', pc(util, d.total) + ' %', num(util) + ' lo describieron como útil para su práctica laboral'));
    cuerpo.append(tarjetas);

    // Los comentarios van primero: es lo que más se quiere leer. Debajo, las preguntas de selección.
    var grupo = el('div', 'ind-doble enc-doble');
    ABIERTAS.forEach(function (a) { grupo.append(panelComentarios(a[0], a[1], d.comentarios[a[0]])); });
    cuerpo.append(grupo);
    preguntas.preguntas.forEach(function (p, i) { if (p.tipo !== 'abierta') cuerpo.append(panelPregunta(p, c[p.id], d.total, i)); });
    cuerpo.append(el('p', 'ind-aviso', 'Aquí las respuestas se ven sin nombre: ni esta pantalla ni el Excel muestran quién contestó cada una.'));
  }

  function cargar() {
    var mio = ++pedido;
    cuerpo.setAttribute('aria-busy', 'true');
    Promise.all([getJson(url()), pedirPreguntas()])
      .then(function (r) { if (mio === pedido) pintar(r[0], r[1]); })
      .catch(function () { if (mio === pedido) cuerpo.replaceChildren(el('p', 'ind-vacio', 'No se pudieron cargar las encuestas. Intenta de nuevo en un momento.')); })
      .then(function () { if (mio === pedido) cuerpo.removeAttribute('aria-busy'); });
  }

  function alEntrar() {
    if (location.hash.split('/')[0] !== '#encuestas') return;
    raiz = document.getElementById('view-encuestas');
    cuerpo = document.getElementById('encuestas-cuerpo');
    if (raiz && cuerpo) cargar();
  }
  window.addEventListener('hashchange', alEntrar);
  document.addEventListener('DOMContentLoaded', alEntrar);
})();
