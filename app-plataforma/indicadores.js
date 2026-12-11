/* =====================================================================
   INDICADORES — sección solo para admin y editor (#indicadores).
   Pide todo calculado a GET /api/admin/indicadores (el servidor aplica las reglas del avance:
   curso aprobado con 80 % o más, cursos vigentes de cada persona, Detecta y Simula aparte)
   y lo dibuja: 4 tarjetas, 2 gráficos circulares, barras por módulo y actividades con más fallos.
   Gráficos en SVG y CSS propios (sin librerías). Aislado: IIFE, sin globales.
   ===================================================================== */
(function () {
  'use strict';

  var SVGNS = 'http://www.w3.org/2000/svg';
  var FILTROS = [['area', 'Área'], ['proceso', 'Servicio'], ['entidad', 'Entidad'], ['curso', 'Módulo']];
  var JUEGOS_SIMULA = { 'neumonia-cero': 'Neumonía Cero', 'sbar-challenge': 'SBAR Challenge', 'broncoaspiracion': 'Alerta, se puede broncoaspirar',
    'no-me-caigo': 'Misión ¡No me caigo!', 'barandas-arriba': 'Barandas Arriba',
    'identificacion-segura': 'Identificación segura' };
  var raiz = null, cuerpo = null, estado = { area: '', proceso: '', entidad: '', curso: '' }, pedido = 0, cargado = false;
  var cache = {};   // nombres de actividades: url -> promesa

  function el(tag, clase, texto) {
    var e = document.createElement(tag);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }
  function svg(tag, attrs) {
    var e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  function num(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function pct(n) { return n === null || n === undefined ? '—' : n + ' %'; }
  function pedirJson(url) {
    if (!cache[url]) cache[url] = fetch(url).then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).catch(function () { delete cache[url]; return null; });
    return cache[url];
  }

  /* ---------- Piezas ---------- */
  function tarjeta(clase, etq, valor, pie) {
    var t = el('div', 'ind-tarjeta ' + clase);
    t.append(el('span', 'ind-etq', etq), el('strong', 'ind-valor', valor), el('small', 'ind-pie', pie));
    return t;
  }

  // Dona: trozos = [{ n, clase, etq }]; centro = texto grande; resumen para lectores de pantalla.
  function dona(titulo, nota, trozos, centro, centroPie) {
    var caja = el('section', 'ind-panel');
    caja.append(el('h3', 'ind-t', titulo), el('p', 'ind-nota', nota));
    var total = trozos.reduce(function (s, x) { return s + x.n; }, 0);
    if (!total) { caja.append(el('p', 'ind-vacio', 'Aún no hay datos para mostrar.')); return caja; }
    var cont = el('div', 'ind-dona');
    var g = svg('svg', { viewBox: '0 0 42 42', class: 'ind-svg', role: 'img',
      'aria-label': titulo + ': ' + trozos.map(function (x) { return x.etq + ' ' + x.n; }).join(', ') });
    g.append(svg('circle', { cx: 21, cy: 21, r: 15.9155, fill: 'none', class: 'ind-pista', 'stroke-width': 6 }));
    var acumulado = 0;
    trozos.forEach(function (x) {
      if (!x.n) return;
      var parte = x.n * 100 / total;
      var c = svg('circle', { cx: 21, cy: 21, r: 15.9155, fill: 'none', class: 'ind-trozo ' + x.clase, 'stroke-width': 6,
        'stroke-dasharray': parte + ' ' + (100 - parte), 'stroke-dashoffset': 25 - acumulado, transform: '' });
      g.append(c); acumulado += parte;
    });
    var tx = svg('text', { x: 21, y: 21.6, 'text-anchor': 'middle', class: 'ind-centro' }); tx.textContent = centro;
    var tx2 = svg('text', { x: 21, y: 26.2, 'text-anchor': 'middle', class: 'ind-centro-pie' }); tx2.textContent = centroPie;
    g.append(tx, tx2);
    var leyenda = el('ul', 'ind-leyenda');
    trozos.forEach(function (x) {
      var li = el('li');
      li.append(el('i', 'ind-punto ' + x.clase), el('span', 'ind-leyenda-t', x.etq), el('b', '', num(x.n) + ' · ' + Math.round(x.n * 100 / total) + ' %'));
      leyenda.append(li);
    });
    cont.append(g, leyenda);
    caja.append(cont);
    return caja;
  }

  // Barras horizontales: filas = [{ etq, valor (0-100), texto, clase }].
  function barras(titulo, nota, filas, vacio) {
    var caja = el('section', 'ind-panel');
    caja.append(el('h3', 'ind-t', titulo), el('p', 'ind-nota', nota));
    if (!filas.length) { caja.append(el('p', 'ind-vacio', vacio)); return caja; }
    var lista = el('ul', 'ind-barras');
    filas.forEach(function (f) {
      var li = el('li', 'ind-fila');
      li.append(el('span', 'ind-fila-etq', f.etq));
      var pista = el('div', 'ind-pista-h'); pista.setAttribute('role', 'img'); pista.setAttribute('aria-label', f.etq + ': ' + f.texto);
      var r = el('div', 'ind-relleno ' + f.clase); r.style.width = Math.max(0, Math.min(100, f.valor)) + '%';
      pista.append(r);
      li.append(pista, el('b', 'ind-fila-val', f.texto));
      if (f.pie) li.append(el('small', 'ind-fila-pie', f.pie));
      lista.append(li);
    });
    caja.append(lista);
    return caja;
  }
  // Sección «Temas por reforzar»: cada tema con su porcentaje, las preguntas que más se fallan y los grupos donde más se falla.
  function temas(d, nombre) {
    var u = d.umbral;
    var caja = el('section', 'ind-panel');
    caja.append(el('h3', 'ind-t', 'Temas por reforzar'),
      el('p', 'ind-nota', 'Actividades donde más personas no llegaron a ' + u + ' % en su primer intento (mínimo ' + d.muestraFallos + ' personas). Ordenadas de mayor a menor porcentaje, con la razón y los grupos donde más se falla.'));
    if (!d.temas.length) { caja.append(el('p', 'ind-vacio', 'Aún no hay actividades con al menos ' + d.muestraFallos + ' personas que las hayan jugado.')); return caja; }
    var lista = el('ul', 'ind-temas');
    d.temas.forEach(function (t) {
      var li = el('li', 'ind-tema');
      var cab = el('div', 'ind-tema-cab');
      cab.append(el('span', 'ind-fila-etq', nombre(t)), el('b', 'ind-fila-val', t.pctFallo + ' %'));
      var pista = el('div', 'ind-pista-h'); pista.setAttribute('role', 'img'); pista.setAttribute('aria-label', nombre(t) + ': ' + t.pctFallo + ' % no llegó a ' + u + ' %');
      var r = el('div', 'ind-relleno ' + claveNivel(100 - t.pctFallo, u)); r.style.width = t.pctFallo + '%';
      pista.append(r);
      li.append(cab, pista, el('small', 'ind-fila-pie', t.pctFallo + ' % de ' + num(t.personas) + ' personas no llegó a ' + u + ' % en su primer intento · acierto medio ' + t.acierto + ' %'));
      var det = el('div', 'ind-tema-det');
      if (t.preguntas.length) {
        det.append(el('b', '', 'Por qué'));
        var ul = el('ul', 'ind-tema-lista');
        t.preguntas.forEach(function (q) {
          var nom = /^\d+$/.test(q.item) ? 'Pregunta ' + q.item : 'Elemento ' + q.item;
          ul.append(el('li', '', nom + ': la falló el ' + q.pctFallo + ' % (' + num(q.personas) + ' personas). Correcta: ' + q.correcta + '. La respuesta equivocada más marcada: ' + q.masMarcada + ' (' + q.pctMasMarcada + ' %).'));
        });
        det.append(ul);
      } else {
        det.append(el('b', '', 'Por qué'), el('p', 'ind-nota', 'Esta actividad se califica por reglas del juego y no guarda respuesta por pregunta, o aún no hay ' + d.muestraFallos + ' respuestas por pregunta.'));
      }
      if (t.grupos.length) {
        det.append(el('b', '', 'Dónde'));
        det.append(el('p', 'ind-nota', t.grupos.map(function (g) { return g.grupo + ' ' + g.pctFallo + ' % (' + num(g.personas) + ' personas)'; }).join(' · ')));
      }
      li.append(det);
      lista.append(li);
    });
    caja.append(lista);
    return caja;
  }
  function claveNivel(p, umbral) { return p >= umbral ? 'ind-ok' : (p >= 50 ? 'ind-medio' : 'ind-bajo'); }

  /* ---------- Nombres de las actividades con más fallos ---------- */
  function nombresFallos(d) {
    var pres = {};
    d.fallos.concat(d.temas || []).forEach(function (f) { if (f.origen === 'presentacion') pres[f.clave] = 1; });
    return Promise.all([
      pedirJson('./presentaciones/catalogo.json'),
      pedirJson('./detecta/catalogo.json'),
      Promise.all(Object.keys(pres).map(function (id) { return pedirJson('./presentaciones/' + encodeURIComponent(id) + '/presentacion.json').then(function (p) { return [id, p]; }); }))
    ]).then(function (r) {
      var cat = {}, det = {}, acts = {};
      (r[0] || []).forEach(function (p) { cat[p.id] = p.titulo; });
      ((r[1] && r[1].escenarios) || []).forEach(function (e) { det[e.id] = e.titulo; });
      r[2].forEach(function (par) { ((par[1] && par[1].puntaje) || []).forEach(function (x) { acts[par[0] + '|' + x.id] = x.id === 'retos' ? 'Retos de selección' : x.nombre; }); });
      return function (f) {
        if (f.origen === 'presentacion') return (cat[f.clave] || f.clave) + ' · ' + (acts[f.clave + '|' + f.actividad] || f.actividad);
        if (f.origen === 'detecta') return 'Detecta · ' + (det[f.clave] || f.clave);
        return 'Simula · ' + (JUEGOS_SIMULA[f.clave] || f.clave) + (f.actividad.indexOf('casos-') === 0 ? ' (' + f.actividad.slice(6) + ')' : '');
      };
    });
  }

  /* ---------- Pintado ---------- */
  function filtros(d, nombre) {
    var barra = el('div', 'ind-filtros');
    FILTROS.forEach(function (par) {
      var k = par[0], lab = el('label', 'ind-filtro');
      lab.append(el('span', '', par[1]));
      var s = el('select'); s.name = k;
      s.append(new Option('Todos', ''));
      (d.filtros[k] || []).forEach(function (o) { s.append(typeof o === 'string' ? new Option(o, o) : new Option(o.titulo, o.id)); });
      s.value = estado[k] || '';
      s.addEventListener('change', function () { estado[k] = s.value; cargar(); });
      lab.append(s); barra.append(lab);
    });
    var limpiar = el('button', 'ind-limpiar', 'Quitar filtros'); limpiar.type = 'button';
    limpiar.hidden = !FILTROS.some(function (p) { return estado[p[0]]; });
    limpiar.addEventListener('click', function () { estado = { area: '', proceso: '', entidad: '', curso: '' }; cargar(); });
    barra.append(limpiar);
    var xl = el('button', 'ind-excel', '⬇ Descargar Excel'); xl.type = 'button';
    xl.title = 'Descarga lo mismo que ves aquí (con los filtros aplicados): tarjetas, gráficos y tablas de datos.';
    xl.addEventListener('click', function () { descargarExcel(d, nombre, xl); });
    barra.append(xl);
    return barra;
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
  function textoFiltros(d) {
    var t = FILTROS.filter(function (p) { return estado[p[0]]; }).map(function (p) {
      var v = estado[p[0]];
      if (p[0] === 'curso') (d.filtros.curso || []).forEach(function (o) { if (o.id === v) v = o.titulo; });
      return p[1] + ': ' + v;
    });
    return t.length ? t.join(' · ') : 'ninguno (todas las personas)';
  }
  function descargarExcel(d, nombre, boton) {
    var rotulo = boton.textContent;
    boton.disabled = true; boton.textContent = 'Preparando Excel…';
    cargarScript('./vendor/docx-preview/jszip.min.js', function () { return window.JSZip; })
      .then(function () { return cargarScript('./indicadores-excel.js?v=1', function () { return window.IndicadoresExcel; }); })
      .then(function () { return window.IndicadoresExcel.descargar(d, nombre, textoFiltros(d)); })
      .catch(function () { window.alert('No se pudo generar el Excel. Intenta de nuevo en un momento.'); })
      .then(function () { boton.disabled = false; boton.textContent = rotulo; });
  }

  function pintar(d, nombre) {
    cuerpo.replaceChildren();
    cuerpo.append(filtros(d, nombre));
    var u = d.umbral;
    if (!d.personas) {
      cuerpo.append(el('p', 'ind-vacio', 'No hay personas registradas con estos filtros.'));
      return;
    }
    var tarjetas = el('div', 'ind-tarjetas');
    tarjetas.append(
      tarjeta('ind-t-verde', 'Cumplimiento', pct(d.cumplimiento),
        d.personasConCursos ? num(d.cumplen) + ' de ' + num(d.personasConCursos) + ' personas con todos sus cursos aprobados' : 'Aún no hay personas con cursos evaluables'),
      tarjeta('ind-t-azul', 'Promedio de calificación', pct(d.promedio),
        d.presentadas ? 'Entre ' + num(d.presentadas) + (d.presentadas === 1 ? ' curso presentado' : ' cursos presentados') : 'Aún no hay cursos presentados'),
      tarjeta('ind-t-gris', 'Cursos pendientes', num(d.pendientes),
        d.asignaciones ? 'de ' + num(d.asignaciones) + ' cursos asignados (sin iniciar o bajo ' + u + ' %)' : 'Aún no hay cursos asignados'),
      tarjeta('ind-t-naranja', 'Aprobación al primer intento', pct(d.primerIntento),
        d.primerosCompletos
          ? num(d.aprobaronPrimero) + ' de ' + num(d.primerosCompletos) + ' cursos completados se aprobaron (' + u + ' % o más) sin repetir'
          : 'Aún no hay cursos completados')
    );
    cuerpo.append(tarjetas);

    var donas = el('div', 'ind-doble');
    var e = d.estado, x = d.distribucion;
    donas.append(
      dona('Estado de las asignaciones', 'Cada curso asignado a cada persona cuenta una vez.',
        [{ n: e.aprobadas, clase: 'ind-ok', etq: 'Aprobadas' }, { n: e.enCurso, clase: 'ind-medio', etq: 'En curso (bajo ' + u + ' %)' }, { n: e.sinIniciar, clase: 'ind-neutro', etq: 'Sin iniciar' }],
        d.asignaciones ? Math.round(e.aprobadas * 100 / d.asignaciones) + ' %' : '', 'aprobadas'),
      dona('Distribución de calificaciones', 'Solo cursos presentados: la nota es el mejor resultado de cada actividad.',
        [{ n: x.alto, clase: 'ind-ok', etq: u + ' % o más' }, { n: x.medio, clase: 'ind-medio', etq: '50 a ' + (u - 1) + ' %' }, { n: x.bajo, clase: 'ind-bajo', etq: 'Menos de 50 %' }],
        d.presentadas ? num(d.presentadas) : '', 'presentados')
    );
    cuerpo.append(donas);

    var filasMod = d.modulos.filter(function (m) { return m.asignados > 0; }).map(function (m) {
      return { etq: m.titulo, valor: m.pctAprobados || 0, texto: pct(m.pctAprobados), clase: claveNivel(m.pctAprobados || 0, u),
        pie: num(m.aprobados) + ' de ' + num(m.asignados) + ' aprobaron · promedio ' + pct(m.promedio) + (m.presentados ? ' (' + num(m.presentados) + ' presentaron)' : '') };
    });
    cuerpo.append(barras('Aprobación por módulo', 'Porcentaje de personas con el curso asignado que lo aprobó (' + u + ' % o más).', filasMod, 'Ningún módulo tiene personas asignadas con estos filtros.'));

    var filasRef = d.modulos.filter(function (m) { return m.primeros > 0; })
      .sort(function (a, b) { return (b.pctBajoPrimero - a.pctBajoPrimero) || (b.bajoPrimero - a.bajoPrimero); })
      .map(function (m) {
        return { etq: m.titulo, valor: m.pctBajoPrimero || 0, texto: pct(m.pctBajoPrimero), clase: claveNivel(100 - (m.pctBajoPrimero || 0), u),
          pie: num(m.bajoPrimero) + ' de ' + num(m.primeros) + ' no llegaron a ' + u + ' % en su primer intento' };
      });
    cuerpo.append(barras('Cursos que más necesitan refuerzo', 'De quienes ya completaron todas las actividades del curso, porcentaje cuyo primer resultado quedó bajo ' + u + ' %, aunque después hayan aprobado. Un porcentaje alto indica un tema que conviene reforzar.',
      filasRef, 'Aún no hay personas que hayan completado todas las actividades de un curso.'));

    cuerpo.append(temas(d, nombre));

    if (d.fallos.length) {
      var filasFallo = d.fallos.map(function (f) {
        return { etq: nombre(f), valor: f.acierto, texto: f.acierto + ' %', clase: claveNivel(f.acierto, u), pie: num(f.personas) + ' personas · acierto en su primer intento' };
      });
      cuerpo.append(barras('Detecta y Simula: actividades con más fallos', 'Las 10 con menor acierto en el primer intento de cada persona (mínimo ' + d.muestraFallos + ' personas).',
        filasFallo, ''));
    }

    cuerpo.append(el('p', 'ind-aviso', 'Se miden las cuentas de personal (no editores ni administradores). Detecta y Simula no cuentan para aprobar; solo aparecen en su propia lista de actividades con más fallos.'));
  }

  function cargar() {
    var mio = ++pedido;
    var qs = new URLSearchParams();
    FILTROS.forEach(function (p) { if (estado[p[0]]) qs.set(p[0], estado[p[0]]); });
    cuerpo.setAttribute('aria-busy', 'true');
    fetch('/api/admin/indicadores' + (qs.toString() ? '?' + qs : ''), { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) { return nombresFallos(d).then(function (n) { return [d, n]; }); })
      .then(function (r) { if (mio !== pedido) return; cargado = true; pintar(r[0], r[1]); })
      .catch(function () { if (mio !== pedido) return; cuerpo.replaceChildren(el('p', 'ind-vacio', 'No se pudieron cargar los indicadores. Intenta de nuevo en un momento.')); })
      .then(function () { if (mio === pedido) cuerpo.removeAttribute('aria-busy'); });
  }

  function alEntrar() {
    if (location.hash.split('/')[0] !== '#indicadores') return;
    raiz = document.getElementById('view-indicadores');
    cuerpo = document.getElementById('indicadores-cuerpo');
    if (raiz && cuerpo) cargar();   // cada vez que se entra se pide de nuevo: los datos cambian con el uso
  }
  window.addEventListener('hashchange', alEntrar);
  document.addEventListener('DOMContentLoaded', alEntrar);
})();
