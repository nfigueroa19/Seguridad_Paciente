/* =====================================================================
   SUSANA SEGURA — tabla de personal en el Panel Admin (editor y admin)
   La carga sesion.js junto con edicion.js; el personal normal nunca la descarga.
   - La lista se pide por páginas de 50 al servidor (nunca las 1.830 filas) y solo
     la primera vez que se abre el Panel Admin.
   - Búsqueda en cédula, nombre, grupo, proceso y entidad (cada palabra debe aparecer).
   - Filtros tipo Excel en «Registro», «Grupo» y «Entidad» (se aplican en el servidor).
   - El detalle de una persona se pide al hacer clic en su fila.
   - «Agregar persona»: alta en la tabla de personal de quien no aparece en la lista (podrá registrarse con su cédula).
   - «Descargar Excel»: baja todas las filas que cumplen la búsqueda y los filtros del momento (sin paginar).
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
  var listas = null; // áreas, cargos, perfiles, procesos y entidades existentes (para el formulario de alta)
  var VENDOR = 'vendor/';
  var botonesFiltro = {};

  /* ---------- Estructura ---------- */
  var buscador = h('input', { type: 'search', class: 'ss-buscar-campo', placeholder: 'Buscar por nombre, cédula, grupo, proceso o entidad', 'aria-label': 'Buscar persona', maxlength: 120, autocomplete: 'off' });
  var limpiarTodo = h('button', { type: 'button', class: 'ss-limpiar-filtros', hidden: true }, 'Quitar filtros');
  var agregar = h('button', { type: 'button', class: 'btn btn-sm' }, '➕ Agregar persona');
  var descargar = h('button', { type: 'button', class: 'btn btn-sm btn-outline' }, '⬇ Descargar Excel');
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
      limpiarTodo,
      h('span', { class: 'ss-personal-acciones' }, agregar, descargar)),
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

  // Búsqueda y filtros del momento (los usa la tabla y la descarga a Excel).
  function parametros() {
    var p = new URLSearchParams();
    if (busqueda) p.set('q', busqueda);
    Object.keys(filtros).forEach(function (k) { filtros[k].forEach(function (v) { p.append(k, v); }); });
    return p;
  }

  function cargar() {
    var este = ++pedido;
    var p = parametros();
    p.set('pagina', pagina);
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
            ' ' + e.curso, h('small', {}, ' · ' + aBogota(e.fecha, true) + (e.por ? ' · por ' + e.por : '')));
        }))
        : h('p', { class: 'ss-nota' }, 'Aún no se ha agregado ni quitado ningún curso.')];
  }

  function pintarDetalle(m, cedula) {
    return api('GET', 'admin/personas/' + encodeURIComponent(cedula)).then(function (p) {
      var cuenta = p.registrado
        ? [dato('Registro', 'Registrado' + (p.activo ? '' : ' (cuenta desactivada)')), dato('Rol', ETIQUETA_ROL[p.rol] || p.rol),
          dato('Grupo', p.grupo), dato('Registrado desde', aBogota(p.creado, false))]
        : [dato('Registro', 'No registrado aún')];
      var puedeBorrar = !p.registrado || p.rol === 'usuario';
      var editar = h('button', { type: 'button', class: 'btn btn-sm btn-outline' }, '✏️ Editar datos');
      editar.addEventListener('click', function () {
        formularioPersona(p, function (r) {
          avisar('Datos actualizados.');
          m.cerrar(); cargar();
          detalle(r.cedula, r.nombre);
        });
      });
      var eliminar = puedeBorrar ? h('button', { type: 'button', class: 'btn btn-sm btn-peligro' }, '🗑 Eliminar') : null;
      if (eliminar) eliminar.addEventListener('click', function () {
        confirmarEliminar(p, function () { m.cerrar(); cargar(); });
      });
      var bloques = [
        h('div', { class: 'ss-fila' }, editar, eliminar),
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

  /* ---------- Agregar persona ---------- */
  // Área: lista cerrada. Cargo, perfil, proceso y entidad: se escribe o se elige de lo que ya existe en la base
  // (así se evitan variantes mal escritas, pero se puede poner uno nuevo si hace falta).
  function campoLista(titulo, nombre, opciones, requerido) {
    var id = 'ss-lista-' + nombre;
    var entrada = h('input', { type: 'text', maxlength: 120, list: id, autocomplete: 'off', placeholder: 'Elige o escribe' });
    return { entrada: entrada, fila: h('label', {}, titulo + (requerido ? ' *' : ''),
      entrada, h('datalist', { id: id }, (opciones || []).map(function (o) { return h('option', { value: o }); }))) };
  }

  // Formulario único para agregar (inicial = null) y editar (inicial = datos de la persona).
  // alGuardar(respuesta, m) se llama tras guardar con éxito.
  function formularioPersona(inicial, alGuardar) {
    if (!listas) { avisar('Las listas del formulario aún se están cargando. Intenta de nuevo en un momento.', false); return; }
    var editando = !!inicial;
    var m = modal(editando ? 'Editar datos' : 'Agregar persona', 'ss-ancho');
    var cedula = h('input', { type: 'text', inputmode: 'numeric', maxlength: 15, required: true, autocomplete: 'off', placeholder: 'Solo números' });
    var nombre = h('input', { type: 'text', maxlength: 120, required: true, autocomplete: 'off', placeholder: 'Nombres y apellidos' });
    var area = h('select', { required: true }, [h('option', { value: '' }, 'Elige el área')].concat(listas.areas.map(function (a) { return h('option', { value: a }, a); })));
    var cargo = campoLista('Cargo', 'cargo', listas.cargos);
    var perfil = campoLista('Perfil / formación', 'perfil', listas.perfiles);
    var proceso = campoLista('Proceso / servicio', 'proceso', listas.procesos);
    var entidad = campoLista('Entidad / contratista', 'entidad', listas.entidades);
    // Grupo: dato de la cuenta; solo se puede cambiar si la persona ya se registró.
    var grupo = h('select', {}, (listas.gruposConId || []).map(function (g) { return h('option', { value: g.id }, g.nombre); }));
    var conGrupo = editando && inicial.registrado;
    if (conGrupo && inicial.grupo_id != null) grupo.value = String(inicial.grupo_id);
    if (editando) {
      cedula.value = inicial.cedula; nombre.value = inicial.nombre; area.value = inicial.area || '';
      cargo.entrada.value = inicial.cargo || ''; perfil.entrada.value = inicial.perfil || '';
      proceso.entrada.value = inicial.proceso || ''; entidad.entrada.value = inicial.entidad || '';
    }
    var guardar = h('button', { class: 'btn', type: 'submit' }, editando ? 'Guardar cambios' : 'Agregar');
    var aviso = editando
      ? (inicial.registrado ? 'Si cambias la cédula, la persona ingresará con la cédula nueva (su cuenta y su progreso se conservan).' : 'Cambia los datos que necesites. Los campos con * son obligatorios.')
      : 'Úsalo solo si la persona no aparece al buscarla. Queda en la lista del personal y podrá crear su cuenta con su cédula. Los campos con * son obligatorios.';
    var form = h('form', { class: 'ss-tira' },
      h('p', { class: 'ss-nota' }, aviso),
      h('div', { class: 'ss-cols' }, h('label', {}, 'Cédula *', cedula), h('label', {}, 'Área *', area)),
      h('label', {}, 'Nombre completo *', nombre),
      conGrupo ? h('label', {}, 'Grupo en el aplicativo', grupo, h('small', { class: 'ss-nota' }, 'Define qué cursos le llegan por su grupo. Al cambiarlo, dejan de llegarle los cursos del grupo anterior (los asignados a ella directamente se conservan).')) : null,
      cargo.fila, perfil.fila, proceso.fila, entidad.fila,
      h('div', { class: 'ss-fila' }, guardar, h('button', { class: 'btn btn-outline', type: 'button', onclick: m.cerrar }, 'Cancelar')));
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      S.accion(guardar, function () {
        var cuerpo = {
          cedula: cedula.value, nombre: nombre.value, area: area.value,
          cargo: cargo.entrada.value, perfil: perfil.entrada.value, proceso: proceso.entrada.value, entidad: entidad.entrada.value
        };
        if (conGrupo && grupo.value) cuerpo.grupo_id = Number(grupo.value);
        return api(editando ? 'PATCH' : 'POST', 'admin/personas' + (editando ? '/' + encodeURIComponent(inicial.cedula) : ''), cuerpo).then(function (r) {
          m.cerrar();
          // Las listas pueden haber ganado un valor nuevo (p. ej. una entidad): se vuelven a pedir.
          cargarOpciones();
          alGuardar(r);
        });
      });
    });
    m.cuerpo.append(form);
    (editando ? nombre : cedula).focus();
  }

  function formularioAgregar() {
    formularioPersona(null, function (r) {
      avisar('Persona agregada: ' + r.nombre + '.');
      buscador.value = r.cedula; busqueda = r.cedula; pagina = 1; cargar();
    });
  }

  /* ---------- Eliminar persona ---------- */
  // Confirmación en dos pasos: se muestra qué se borra y hay que escribir la cédula para habilitar el botón.
  function confirmarEliminar(p, alEliminar) {
    var m = modal('Eliminar persona', 'ss-ancho');
    var entrada = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Escribe la cédula para confirmar', placeholder: p.cedula });
    var borrar = h('button', { class: 'btn btn-peligro', type: 'button', disabled: true }, 'Eliminar definitivamente');
    var lista = [h('li', {}, 'Sus datos en la lista del personal (' + p.nombre + ', cédula ' + p.cedula + ').')];
    if (p.registrado) {
      lista.push(h('li', {}, 'Su cuenta en el aplicativo y sus sesiones abiertas.'));
      lista.push(h('li', {}, 'Su progreso: ' + p.intentos + ' resultado' + (p.intentos === 1 ? '' : 's') + ' en actividades.'));
      lista.push(h('li', {}, 'Sus cursos asignados (' + p.cursos.length + ') y su historial de asignaciones.'));
    }
    entrada.addEventListener('input', function () { borrar.disabled = entrada.value.replace(/\D/g, '') !== p.cedula; });
    borrar.addEventListener('click', function () {
      S.accion(borrar, function () {
        return api('DELETE', 'admin/personas/' + encodeURIComponent(p.cedula), { confirmar: p.cedula }).then(function () {
          m.cerrar(); alEliminar(); avisar('Persona eliminada.');
        });
      });
    });
    m.cuerpo.append(
      h('p', {}, 'Vas a eliminar a esta persona y todo lo relacionado. Esto no se puede deshacer:'),
      h('ul', { class: 'ss-historial' }, lista),
      h('label', { class: 'ss-tira' }, 'Para confirmar, escribe su cédula (' + p.cedula + ')', entrada),
      h('div', { class: 'ss-fila' }, borrar, h('button', { class: 'btn btn-outline', type: 'button', onclick: m.cerrar }, 'Cancelar')));
    entrada.focus();
  }

  /* ---------- Descargar Excel ---------- */
  var COLUMNAS_EXCEL = [
    ['Cédula', 'cedula'], ['Nombre', 'nombre'], ['Área', 'area'], ['Cargo', 'cargo'], ['Perfil', 'perfil'],
    ['Proceso', 'proceso'], ['Entidad', 'entidad'], ['Registro en el aplicativo', 'registro'], ['Grupo', 'grupo'],
    ['Rol', 'rol'], ['Cuenta activa', 'activa'], ['Registrado desde', 'creado'], ['Cursos asignados', 'cursos_asignados']
  ];

  // Las fechas llegan del servidor en UTC («2026-12-11 20:05:00»); Colombia es UTC-5 todo el año (sin horario de verano).
  function aBogota(f, conHora) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(f || '');
    if (!m) return (f || '').slice(0, conHora ? 16 : 10).replace('T', ' ');
    var d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] - 5, +m[5])), p = function (n) { return (n < 10 ? '0' : '') + n; };
    var s = d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
    return conHora ? s + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) : s;
  }

  function cargarLibreriaExcel() {
    if (window.XLSX) return Promise.resolve();
    return new Promise(function (ok, mal) {
      var sc = document.createElement('script');
      sc.src = VENDOR + 'sheetjs/xlsx.mini.min.js'; sc.async = true;
      sc.onload = ok;
      sc.onerror = function () { mal(new Error('No se pudo cargar el generador de Excel.')); };
      document.head.appendChild(sc);
    });
  }

  function descargarExcel() {
    S.accion(descargar, function () {
      return Promise.all([api('GET', 'admin/personas/exportar?' + parametros().toString()), cargarLibreriaExcel()]).then(function (res) {
        var filas = res[0].filas;
        if (!filas.length) { avisar('No hay filas para descargar con la búsqueda y los filtros actuales.', false); return; }
        var datos = [COLUMNAS_EXCEL.map(function (c) { return c[0]; })].concat(filas.map(function (f) {
          var v = {
            cedula: f.cedula, nombre: f.nombre, area: f.area, cargo: f.cargo, perfil: f.perfil, proceso: f.proceso, entidad: f.entidad,
            registro: f.registrado ? 'Registrado' : 'No registrado aún', grupo: f.grupo || '', rol: f.rol ? (ETIQUETA_ROL[f.rol] || f.rol) : '',
            activa: f.activo == null ? '' : (f.activo ? 'Sí' : 'No'), creado: aBogota(f.creado, false),
            cursos_asignados: f.cursos_asignados == null ? '' : f.cursos_asignados
          };
          // Todo como texto: así Excel no quita ceros ni convierte las cédulas a notación científica.
          return COLUMNAS_EXCEL.map(function (c) { return v[c[1]] == null ? '' : String(v[c[1]]); });
        }));
        var hoja = window.XLSX.utils.aoa_to_sheet(datos);
        hoja['!cols'] = [12, 36, 14, 28, 26, 26, 24, 22, 28, 16, 14, 16, 16].map(function (w) { return { wch: w }; });
        hoja['!autofilter'] = { ref: hoja['!ref'] };
        var libro = window.XLSX.utils.book_new();
        window.XLSX.utils.book_append_sheet(libro, hoja, 'Personal');
        window.XLSX.writeFile(libro, 'personal-' + new Date().toISOString().slice(0, 10) + '.xlsx');
        avisar('Excel descargado: ' + filas.length + ' personas' + (hayFiltros() || busqueda ? ' (con los filtros actuales).' : '.'));
      });
    });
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
  agregar.addEventListener('click', formularioAgregar);
  descargar.addEventListener('click', descargarExcel);
  anterior.addEventListener('click', function () { pagina--; cargar(); });
  siguiente.addEventListener('click', function () { pagina++; cargar(); });

  // La primera carga ocurre al abrir el Panel Admin, no al iniciar sesión.
  function alMostrar() {
    if (iniciado || vista.hidden) return;
    iniciado = true;
    cargar();
    cargarOpciones();
  }

  function cargarOpciones() {
    api('GET', 'admin/personas/filtros').then(function (f) {
      opciones.grupo = [{ v: SIN_GRUPO, t: '(Sin grupo)' }].concat(f.grupos.map(function (g) { return { v: g, t: g }; }));
      opciones.entidad = f.entidades.map(function (e) { return { v: e, t: e }; });
      listas = { gruposConId: f.gruposConId, areas: f.areas, cargos: f.cargos, perfiles: f.perfiles, procesos: f.procesos, entidades: f.entidades };
    }).catch(function (e) { avisar(e.message, false); });
  }
  new MutationObserver(alMostrar).observe(vista, { attributes: true, attributeFilter: ['hidden'] });
  alMostrar();
})();
