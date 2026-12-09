/* =====================================================================
   SUSANA SEGURA — tabla de personal en el Panel Admin (editor y admin)
   La carga sesion.js junto con edicion.js; el personal normal nunca la descarga.
   - La lista se pide por páginas de 50 al servidor (nunca las 1.830 filas) y solo
     la primera vez que se abre el Panel Admin.
   - Búsqueda en cédula, nombre, grupo, proceso y entidad (cada palabra debe aparecer).
   - Filtros tipo Excel en «Registro», «Grupo» y «Entidad» (se aplican en el servidor).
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
  var SIN_GRUPO = '__sin_grupo__';
  var pagina = 1, busqueda = '', pedido = 0, temporizador, iniciado = false;
  // Valores elegidos en cada filtro; vacío = sin filtro.
  var filtros = { registro: [], grupo: [], entidad: [] };
  var opciones = { registro: [{ v: 'si', t: 'Registrado' }, { v: 'no', t: 'No registrado aún' }], grupo: null, entidad: null };
  var botonesFiltro = {};

  /* ---------- Estructura ---------- */
  var buscador = h('input', { type: 'search', class: 'ss-buscar-campo', placeholder: 'Buscar por nombre, cédula, grupo, proceso o entidad', 'aria-label': 'Buscar persona', maxlength: 120, autocomplete: 'off' });
  var limpiarTodo = h('button', { type: 'button', class: 'ss-limpiar-filtros', hidden: true }, 'Quitar filtros');
  var cuerpo = h('tbody');
  var anterior = h('button', { type: 'button', class: 'btn btn-sm btn-outline' }, '← Anterior');
  var siguiente = h('button', { type: 'button', class: 'btn btn-sm btn-outline' }, 'Siguiente →');
  var indicador = h('span', { class: 'ss-nota' });

  function encabezado(titulo, clave) {
    if (!clave) return h('th', { scope: 'col' }, titulo);
    var b = h('button', { type: 'button', class: 'ss-filtro-btn', 'aria-haspopup': 'dialog', 'aria-label': 'Filtrar por ' + titulo }, h('span', {}, titulo), h('span', { class: 'ss-flecha', 'aria-hidden': 'true' }, '▾'));
    b.addEventListener('click', function (ev) { ev.stopPropagation(); abrirFiltro(clave, titulo, b); });
    botonesFiltro[clave] = b;
    return h('th', { scope: 'col' }, b);
  }

  var tabla = h('table', { class: 'ss-tabla' },
    h('thead', {}, h('tr', {},
      encabezado('Cédula'), encabezado('Nombre'), encabezado('Registro en el aplicativo', 'registro'),
      encabezado('Grupo', 'grupo'), encabezado('Proceso'), encabezado('Entidad', 'entidad'))),
    cuerpo);

  var panel = h('div', { class: 'panel ss-personal' },
    h('h2', {}, '👥 Personal'),
    h('div', { class: 'ss-personal-barra' },
      h('label', { class: 'ss-buscar' }, h('span', { class: 'ss-buscar-icono', 'aria-hidden': 'true' }, '🔍'), buscador),
      limpiarTodo),
    h('div', { class: 'ss-tabla-caja' }, tabla),
    h('div', { class: 'ss-paginacion' }, anterior, indicador, siguiente));

  var cabecera = vista.querySelector('.heading');
  if (cabecera) cabecera.after(panel); else vista.prepend(panel);
  var vacio = vista.querySelector('[data-vacio="panel-admin"]');
  if (vacio) vacio.hidden = true;

  /* ---------- Tabla ---------- */
  function celda(texto) { return h('td', {}, texto || '—'); }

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

  function hayFiltros() { return Object.keys(filtros).some(function (k) { return filtros[k].length; }); }

  function pintarEstadoFiltros() {
    Object.keys(botonesFiltro).forEach(function (k) {
      botonesFiltro[k].classList.toggle('ss-activo', filtros[k].length > 0);
    });
    limpiarTodo.hidden = !hayFiltros();
  }

  function cargar() {
    var este = ++pedido;
    var p = new URLSearchParams();
    p.set('pagina', pagina);
    if (busqueda) p.set('q', busqueda);
    Object.keys(filtros).forEach(function (k) { filtros[k].forEach(function (v) { p.append(k, v); }); });
    pintarEstadoFiltros();
    cuerpo.classList.add('ss-cargando');
    api('GET', 'admin/personas?' + p.toString()).then(function (r) {
      if (este !== pedido) return; // llegó una respuesta vieja
      cuerpo.classList.remove('ss-cargando');
      var paginas = Math.max(1, Math.ceil(r.total / r.porPagina));
      if (pagina > paginas) { pagina = paginas; return cargar(); }
      cuerpo.replaceChildren.apply(cuerpo, r.filas.length ? r.filas.map(pintarFila)
        : [h('tr', {}, h('td', { colspan: '6', class: 'ss-vacio' }, 'Nadie coincide con la búsqueda o los filtros.'))]);
      indicador.textContent = 'Página ' + pagina + ' de ' + paginas;
      anterior.disabled = pagina <= 1;
      siguiente.disabled = pagina >= paginas;
    }).catch(function (e) { if (este === pedido) { cuerpo.classList.remove('ss-cargando'); avisar(e.message, false); } });
  }

  /* ---------- Filtro tipo Excel ---------- */
  var abierto = null; // { caja, boton }

  function cerrarFiltro() {
    if (!abierto) return;
    abierto.caja.remove();
    abierto.boton.setAttribute('aria-expanded', 'false');
    abierto = null;
  }

  function abrirFiltro(clave, titulo, boton) {
    var mismo = abierto && abierto.boton === boton;
    cerrarFiltro();
    if (mismo) return;
    var lista = opciones[clave];
    if (!lista) { avisar('Las opciones del filtro aún se están cargando.', false); return; }
    var marcadas = filtros[clave].length ? filtros[clave].slice() : lista.map(function (o) { return o.v; });

    var busca = lista.length > 8 ? h('input', { type: 'search', class: 'ss-filtro-busca', placeholder: 'Buscar…', 'aria-label': 'Buscar en las opciones' }) : null;
    var todo = h('input', { type: 'checkbox' });
    var cajas = lista.map(function (o) {
      var c = h('input', { type: 'checkbox' });
      c.checked = marcadas.indexOf(o.v) >= 0;
      c.addEventListener('change', function () {
        var i = marcadas.indexOf(o.v);
        if (c.checked && i < 0) marcadas.push(o.v);
        if (!c.checked && i >= 0) marcadas.splice(i, 1);
        sincronizar();
      });
      return { o: o, c: c, fila: h('label', { class: 'ss-filtro-op' }, c, h('span', {}, o.t)) };
    });
    var aplicar = h('button', { type: 'button', class: 'btn btn-sm' }, 'Aplicar');
    var limpiar = h('button', { type: 'button', class: 'btn btn-sm btn-outline' }, 'Limpiar');

    function visibles() { return cajas.filter(function (x) { return !x.fila.hidden; }); }
    function sincronizar() {
      var v = visibles();
      var marcadasVisibles = v.filter(function (x) { return x.c.checked; }).length;
      todo.checked = v.length > 0 && marcadasVisibles === v.length;
      todo.indeterminate = marcadasVisibles > 0 && marcadasVisibles < v.length;
      aplicar.disabled = marcadas.length === 0;
    }
    todo.addEventListener('change', function () {
      visibles().forEach(function (x) {
        x.c.checked = todo.checked;
        var i = marcadas.indexOf(x.o.v);
        if (todo.checked && i < 0) marcadas.push(x.o.v);
        if (!todo.checked && i >= 0) marcadas.splice(i, 1);
      });
      sincronizar();
    });
    if (busca) busca.addEventListener('input', function () {
      var q = busca.value.trim().toLowerCase();
      cajas.forEach(function (x) { x.fila.hidden = q && x.o.t.toLowerCase().indexOf(q) < 0; });
      sincronizar();
    });
    aplicar.addEventListener('click', function () {
      // Todo marcado equivale a no filtrar.
      filtros[clave] = marcadas.length === lista.length ? [] : marcadas.slice();
      cerrarFiltro(); pagina = 1; cargar();
    });
    limpiar.addEventListener('click', function () { filtros[clave] = []; cerrarFiltro(); pagina = 1; cargar(); });

    var caja = h('div', { class: 'ss-filtro', role: 'dialog', 'aria-label': 'Filtrar por ' + titulo },
      busca, h('label', { class: 'ss-filtro-op ss-filtro-todo' }, todo, h('span', {}, '(Seleccionar todo)')),
      h('div', { class: 'ss-filtro-lista' }, cajas.map(function (x) { return x.fila; })),
      h('div', { class: 'ss-filtro-pie' }, limpiar, aplicar));
    document.body.append(caja);
    var r = boton.getBoundingClientRect();
    caja.style.top = (r.bottom + 6) + 'px';
    caja.style.left = Math.max(8, Math.min(r.left, window.innerWidth - caja.offsetWidth - 8)) + 'px';
    boton.setAttribute('aria-expanded', 'true');
    abierto = { caja: caja, boton: boton };
    sincronizar();
    (busca || todo).focus();
  }

  document.addEventListener('click', function (ev) { if (abierto && !abierto.caja.contains(ev.target)) cerrarFiltro(); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && abierto) { var b = abierto.boton; cerrarFiltro(); b.focus(); } });
  window.addEventListener('resize', cerrarFiltro);
  window.addEventListener('scroll', cerrarFiltro, { passive: true });
  window.addEventListener('hashchange', cerrarFiltro);

  /* ---------- Detalle ---------- */
  function dato(etiqueta, valor) {
    return h('div', { class: 'ss-dato' }, h('dt', {}, etiqueta), h('dd', {}, valor || '—'));
  }

  // Casillas de cursos: los obligatorios aparecen marcados y bloqueados (los ve todo el personal);
  // el resto se marca o desmarca y se guarda con «Guardar cursos».
  function bloqueCursos(p, recargar) {
    if (!p.registrado) return h('p', { class: 'ss-nota' }, 'Esta persona aún no se registra: podrás asignarle cursos cuando cree su cuenta.');
    if (!p.catalogo.length) return h('p', { class: 'ss-nota' }, 'Todavía no hay cursos creados.');
    var asignados = p.cursos.map(function (c) { return c.id; });
    var elegidos = asignados.slice();
    var guardar = h('button', { type: 'button', class: 'btn btn-sm', disabled: true }, 'Guardar cursos');
    var filas = p.catalogo.map(function (c) {
      var caja = h('input', { type: 'checkbox' });
      var porGrupo = (p.porGrupo || []).indexOf(c.id) >= 0;
      caja.checked = c.obligatorio || porGrupo || asignados.indexOf(c.id) >= 0;
      caja.disabled = c.obligatorio || porGrupo;
      caja.addEventListener('change', function () {
        var i = elegidos.indexOf(c.id);
        if (caja.checked && i < 0) elegidos.push(c.id);
        if (!caja.checked && i >= 0) elegidos.splice(i, 1);
        guardar.disabled = elegidos.slice().sort().join('|') === asignados.slice().sort().join('|');
      });
      return h('label', { class: 'ss-curso-op' }, caja, h('span', {}, c.titulo),
        c.obligatorio ? h('small', { class: 'ss-etq' }, 'Obligatorio para todos') : (porGrupo ? h('small', { class: 'ss-etq' }, 'Por su grupo' + (p.grupo ? ': ' + p.grupo : '')) : null),
        c.publicado ? null : h('small', { class: 'ss-etq ss-etq-gris' }, 'Oculto'));
    });
    guardar.addEventListener('click', function () {
      S.accion(guardar, function () {
        return api('PUT', 'admin/personas/' + encodeURIComponent(p.cedula) + '/cursos', { cursos: elegidos }).then(function (r) {
          avisar(r.agregados || r.quitados ? 'Cursos actualizados: ' + r.agregados + ' agregados, ' + r.quitados + ' quitados.' : 'Sin cambios.');
          recargar();
        });
      });
    });
    return h('div', {}, h('div', { class: 'ss-cursos-lista' }, filas), h('div', { class: 'ss-fila' }, guardar));
  }

  function bloqueHistorial(p) {
    if (!p.registrado) return null;
    return [h('h3', {}, 'Historial de cursos'),
      p.historial.length
        ? h('ul', { class: 'ss-historial' }, p.historial.map(function (e) {
          return h('li', {}, h('span', { class: e.accion === 'agregar' ? 'ss-hist-mas' : 'ss-hist-menos' }, e.accion === 'agregar' ? 'Agregado' : 'Quitado'),
            ' ' + e.curso, h('small', {}, ' · ' + (e.fecha || '').slice(0, 16).replace('T', ' ') + (e.por ? ' · por ' + e.por : '')));
        }))
        : h('p', { class: 'ss-nota' }, 'Aún no se ha agregado ni quitado ningún curso.')];
  }

  function pintarDetalle(m, cedula) {
    return api('GET', 'admin/personas/' + encodeURIComponent(cedula)).then(function (p) {
      var cuenta = p.registrado
        ? [dato('Registro', 'Registrado' + (p.activo ? '' : ' (cuenta desactivada)')), dato('Rol', ETIQUETA_ROL[p.rol] || p.rol),
          dato('Grupo', p.grupo), dato('Registrado desde', (p.creado || '').slice(0, 10))]
        : [dato('Registro', 'No registrado aún')];
      var bloques = [
        h('dl', { class: 'ss-datos' }, dato('Cédula', p.cedula), dato('Área', p.area), dato('Cargo', p.cargo),
          dato('Perfil', p.perfil), dato('Proceso', p.proceso), dato('Entidad', p.entidad)),
        h('h3', {}, 'Cuenta en el aplicativo'),
        h('dl', { class: 'ss-datos' }, cuenta),
        h('h3', {}, 'Cursos asignados'),
        bloqueCursos(p, function () { pintarDetalle(m, cedula).catch(function (e) { avisar(e.message, false); }); })
      ].concat(bloqueHistorial(p) || []);
      // Resultados en las actividades (los pinta progreso.js; solo si la persona ya tiene cuenta).
      if (p.registrado && window.SusanaProgreso) {
        var zonaRes = h('div', { class: 'pg-zona-admin' }, h('p', { class: 'ss-nota' }, 'Cargando resultados…'));
        bloques.push(h('h3', {}, 'Resultados en las actividades'), zonaRes);
        api('GET', 'admin/progreso?cedula=' + encodeURIComponent(p.cedula))
          .then(function (r) { return window.SusanaProgreso.montar(zonaRes, r, 'Esta persona aún no ha completado actividades.'); })
          .catch(function (e) { zonaRes.replaceChildren(h('p', { class: 'ss-nota' }, e.message)); });
      }
      m.cuerpo.replaceChildren.apply(m.cuerpo, bloques);
    });
  }

  function detalle(cedula, nombre) {
    var m = modal(nombre, 'ss-ancho');
    m.cuerpo.append(h('p', { class: 'ss-nota' }, 'Cargando…'));
    pintarDetalle(m, cedula).catch(function (e) { m.cerrar(); avisar(e.message, false); });
  }

  /* ---------- Eventos y arranque ---------- */
  buscador.addEventListener('input', function () {
    clearTimeout(temporizador);
    temporizador = setTimeout(function () { busqueda = buscador.value.trim(); pagina = 1; cargar(); }, 300);
  });
  limpiarTodo.addEventListener('click', function () {
    filtros = { registro: [], grupo: [], entidad: [] };
    pagina = 1; cargar();
  });
  anterior.addEventListener('click', function () { pagina--; cargar(); });
  siguiente.addEventListener('click', function () { pagina++; cargar(); });

  // La primera carga ocurre al abrir el Panel Admin, no al iniciar sesión.
  function alMostrar() {
    if (iniciado || vista.hidden) return;
    iniciado = true;
    cargar();
    api('GET', 'admin/personas/filtros').then(function (f) {
      opciones.grupo = [{ v: SIN_GRUPO, t: '(Sin grupo)' }].concat(f.grupos.map(function (g) { return { v: g, t: g }; }));
      opciones.entidad = f.entidades.map(function (e) { return { v: e, t: e }; });
    }).catch(function (e) { avisar(e.message, false); });
  }
  new MutationObserver(alMostrar).observe(vista, { attributes: true, attributeFilter: ['hidden'] });
  alMostrar();
})();
