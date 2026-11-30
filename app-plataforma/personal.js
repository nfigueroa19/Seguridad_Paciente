/* =====================================================================
   SUSANA SEGURA — tabla de personal en el Panel Admin (editor y admin)
   La carga sesion.js junto con edicion.js; el personal normal nunca la descarga.
   - La lista se pide por páginas de 50 al servidor (nunca las 1.830 filas) y solo
     la primera vez que se abre el Panel Admin.
   - El detalle de una persona se pide al hacer clic en su fila.
   Todo se inserta con textContent, nunca con innerHTML.
   ===================================================================== */
(function () {
  'use strict';

  var S = window.Susana;
  if (!S || !S.yo) return;
  var h = S.h, api = S.api, avisar = S.avisar, modal = S.modal;
  var vista = document.getElementById('view-admin');
  if (!vista) return;

  var ETIQUETA_ROL = { admin: 'Administrador/a', editor: 'Editor/a', usuario: 'Personal' };
  var pagina = 1, total = 0, porPagina = 50, busqueda = '', pedido = 0, temporizador, iniciado = false;

  var buscador = h('input', { type: 'search', placeholder: 'Buscar por nombre o cédula…', 'aria-label': 'Buscar persona por nombre o cédula', maxlength: 60 });
  var resumen = h('p', { class: 'ss-nota', role: 'status' });
  var cuerpo = h('tbody');
  var anterior = h('button', { type: 'button', class: 'btn btn-sm btn-outline' }, '← Anterior');
  var siguiente = h('button', { type: 'button', class: 'btn btn-sm btn-outline' }, 'Siguiente →');
  var indicador = h('span', { class: 'ss-nota' });

  var tabla = h('table', { class: 'ss-tabla' },
    h('thead', {}, h('tr', {},
      ['Cédula', 'Nombre', 'Registro en el aplicativo', 'Grupo', 'Proceso', 'Entidad'].map(function (t) { return h('th', { scope: 'col' }, t); }))),
    cuerpo);

  var panel = h('div', { class: 'panel ss-personal' },
    h('h2', {}, '👥 Personal'),
    h('div', { class: 'ss-personal-barra' }, buscador, resumen),
    h('div', { class: 'ss-tabla-caja' }, tabla),
    h('div', { class: 'ss-paginacion' }, anterior, indicador, siguiente));

  var cabecera = vista.querySelector('.heading');
  if (cabecera) cabecera.after(panel); else vista.prepend(panel);
  var vacio = vista.querySelector('[data-vacio="panel-admin"]');
  if (vacio) vacio.hidden = true;

  function celda(texto, clase) { return h('td', { class: clase || '' }, texto || '—'); }

  function pintarFila(f) {
    var fila = h('tr', { class: 'ss-fila-clic', tabindex: '0', role: 'button', 'aria-label': 'Ver resumen de ' + f.nombre },
      celda(f.cedula), celda(f.nombre),
      h('td', {}, h('span', { class: f.registrado ? 'ss-ins-si' : 'ss-ins-no' }, f.registrado ? 'Registrado' : 'No registrado aún')),
      celda(f.grupo), celda(f.proceso), celda(f.entidad));
    function abrir() { detalle(f.cedula, f.nombre); }
    fila.addEventListener('click', abrir);
    fila.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrir(); } });
    return fila;
  }

  function cargar() {
    var este = ++pedido;
    var ruta = 'admin/personas?pagina=' + pagina + (busqueda ? '&q=' + encodeURIComponent(busqueda) : '');
    resumen.textContent = 'Cargando…';
    api('GET', ruta).then(function (r) {
      if (este !== pedido) return; // llegó una respuesta vieja
      total = r.total; porPagina = r.porPagina;
      var paginas = Math.max(1, Math.ceil(total / porPagina));
      if (pagina > paginas) { pagina = paginas; return cargar(); }
      var desde = total ? (pagina - 1) * porPagina + 1 : 0;
      resumen.textContent = total + (busqueda ? ' coincidencias' : ' personas') + (total ? ' · mostrando ' + desde + '–' + (desde + r.filas.length - 1) : '');
      cuerpo.replaceChildren.apply(cuerpo, r.filas.length ? r.filas.map(pintarFila)
        : [h('tr', {}, h('td', { colspan: '6', class: 'ss-vacio' }, 'Nadie coincide con la búsqueda.'))]);
      indicador.textContent = 'Página ' + pagina + ' de ' + paginas;
      anterior.disabled = pagina <= 1;
      siguiente.disabled = pagina >= paginas;
    }).catch(function (e) { if (este === pedido) { resumen.textContent = ''; avisar(e.message, false); } });
  }

  function dato(etiqueta, valor) {
    return h('div', { class: 'ss-dato' }, h('dt', {}, etiqueta), h('dd', {}, valor || '—'));
  }

  function detalle(cedula, nombre) {
    var m = modal(nombre, 'ss-ancho');
    m.cuerpo.append(h('p', { class: 'ss-nota' }, 'Cargando…'));
    api('GET', 'admin/personas/' + encodeURIComponent(cedula)).then(function (p) {
      var cuenta = p.registrado
        ? [dato('Registro', 'Registrado' + (p.activo ? '' : ' (cuenta desactivada)')), dato('Rol', ETIQUETA_ROL[p.rol] || p.rol),
          dato('Grupo', p.grupo), dato('Registrado desde', (p.creado || '').slice(0, 10))]
        : [dato('Registro', 'No registrado aún')];
      m.cuerpo.replaceChildren(
        h('dl', { class: 'ss-datos' }, dato('Cédula', p.cedula), dato('Área', p.area), dato('Cargo', p.cargo),
          dato('Perfil', p.perfil), dato('Proceso', p.proceso), dato('Entidad', p.entidad)),
        h('h3', {}, 'Cuenta en el aplicativo'),
        h('dl', { class: 'ss-datos' }, cuenta),
        h('h3', {}, 'Cursos asignados (' + p.cursos.length + ')'),
        p.cursos.length
          ? h('ul', { class: 'ss-cursos-asig' }, p.cursos.map(function (c) { return h('li', {}, c.titulo, h('small', {}, ' · desde ' + (c.fecha || '').slice(0, 10))); }))
          : h('p', { class: 'ss-nota' }, p.registrado ? 'Aún no tiene cursos asignados.' : 'Sin cursos asignados: la persona todavía no se registra.'));
    }).catch(function (e) { m.cerrar(); avisar(e.message, false); });
  }

  buscador.addEventListener('input', function () {
    clearTimeout(temporizador);
    temporizador = setTimeout(function () { busqueda = buscador.value.trim(); pagina = 1; cargar(); }, 300);
  });
  anterior.addEventListener('click', function () { pagina--; cargar(); });
  siguiente.addEventListener('click', function () { pagina++; cargar(); });

  // La primera carga ocurre al abrir el Panel Admin, no al iniciar sesión.
  function alMostrar() {
    if (iniciado || vista.hidden) return;
    iniciado = true;
    cargar();
  }
  new MutationObserver(alMostrar).observe(vista, { attributes: true, attributeFilter: ['hidden'] });
  alMostrar();
})();
