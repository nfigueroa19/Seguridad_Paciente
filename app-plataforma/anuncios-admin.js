/* =====================================================================
   ANUNCIOS (admin y editor): sección #anuncios.
   Aquí se crean los avisos que ve todo el personal al entrar (mantenimientos, cursos nuevos, lo que haga falta).
   - Lista con estado (vigente, programado, vencido, pausado), tipo, formato, a quién llega y fechas.
   - Editor con texto con formato (tamaño, tipo de letra, color, imágenes…) y VISTA PREVIA en vivo de cómo lo verá el personal
     (computador), pintada con el mismo código que usa el personal (anuncios.js).
   - Orden = orden del carrusel. Fechas en hora de Colombia: el servidor decide cuándo empieza y termina.
   La carga sesion.js solo para admin y editor (junto con formato.js). Datos: /api/admin/anuncios.
   Todo se inserta con textContent o con SusanaRico.limpiar, nunca con innerHTML crudo.
   ===================================================================== */
(function () {
  'use strict';

  var S = window.Susana, h = S.h, api = S.api, avisar = S.avisar, accion = S.accion;
  var F = window.SusanaFormato, Rico = window.SusanaRico, A = window.SusanaAnuncios;
  if (!F || !Rico || !A) return;

  var ESTADOS = { vigente: 'Vigente', programado: 'Programado', vencido: 'Vencido', pausado: 'En pausa' };
  var cuerpo = null, datos = { anuncios: [], grupos: [] }, cargando = 0;

  function fechaLarga(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v || '');
    return m ? m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5] : '';
  }
  function cuando(a) {
    if (!a.desde && !a.hasta) return 'Sin fecha límite';
    if (a.desde && a.hasta) return 'Del ' + fechaLarga(a.desde) + ' al ' + fechaLarga(a.hasta);
    return a.desde ? 'Desde el ' + fechaLarga(a.desde) : 'Hasta el ' + fechaLarga(a.hasta);
  }
  function audiencia(a) {
    if (!a.grupos.length) return 'Todos';
    var nombres = datos.grupos.filter(function (g) { return a.grupos.indexOf(g.id) >= 0; }).map(function (g) { return g.nombre; });
    return a.grupos.length === 1 ? nombres[0] || '1 grupo' : a.grupos.length + ' grupos';
  }

  /* ---------- Vista previa (ventana propia, desde la lista) ---------- */
  function abrirPrevia(a) {
    var m = S.modal('Vista previa: ' + a.titulo, 'ss-ancho');
    var zona = h('div');
    m.cuerpo.append(zona, h('p', { class: 'ss-nota' }, 'Así lo verá el personal. Esta vista no marca nada como visto.'));
    A.previa(zona, a, 'pc');
  }
  /* ---------- Editor ---------- */
  function editar(base, esCopia) {
    var nuevo = !base || esCopia;
    var a = base || { titulo: '', cuerpo: '', tipo: 'info', formato: 'ventana', cerrable: true, boton: null, desde: null, hasta: null, activo: true, grupos: [] };
    var m = S.modal(esCopia ? 'Duplicar anuncio' : nuevo ? 'Nuevo anuncio' : 'Editar anuncio', 'ss-ancho ad-modal');
    m.cuerpo.classList.add('ad-cuerpo');

    // El título también admite formato: es un campo editable de una sola línea (sin imágenes).
    var titulo = h('div', { class: 'ad-editor ad-titulo-ed rico', 'aria-label': 'Título del anuncio', role: 'textbox', 'data-placeholder': 'Ej.: Mantenimiento de la plataforma el sábado' });
    if (a.titulo_html) titulo.innerHTML = Rico.limpiar(a.titulo_html, { anuncio: true }); else titulo.textContent = a.titulo;
    titulo.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') ev.preventDefault(); });
    titulo.addEventListener('input', function () { if (!titulo.textContent.trim()) titulo.replaceChildren(); });
    var tipo = h('select', {}, Object.keys(A.TIPOS).map(function (k) { return h('option', { value: k }, A.TIPOS[k].icono + ' ' + A.TIPOS[k].nombre); }));
    tipo.value = a.tipo;
    var editor = h('div', { class: 'ad-editor rico', 'aria-label': 'Mensaje del anuncio', role: 'textbox', 'aria-multiline': 'true' });
    editor.innerHTML = Rico.limpiar(a.cuerpo, { anuncio: true });
    var desde = h('input', { type: 'datetime-local', value: a.desde || '' });
    var hasta = h('input', { type: 'datetime-local', value: a.hasta || '' });
    var activo = h('input', { type: 'checkbox' }); activo.checked = a.activo !== false;
    var reabrir = h('input', { type: 'checkbox' });

    var todos = h('input', { type: 'radio', name: 'an-aud', value: 'todos' });
    var algunos = h('input', { type: 'radio', name: 'an-aud', value: 'grupos' });
    (a.grupos.length ? algunos : todos).checked = true;
    var cajas = datos.grupos.map(function (g) {
      var c = h('input', { type: 'checkbox' }); c.checked = a.grupos.indexOf(g.id) >= 0;
      return { g: g, c: c, fila: h('label', { class: 'ad-chipg' }, c, h('span', {}, g.nombre)) };
    });
    var listaGrupos = h('div', { class: 'ad-grupos' }, cajas.length ? cajas.map(function (x) { return x.fila; }) : h('small', {}, 'Aún no hay grupos creados.'));

    var zonaPrevia = h('div', { class: 'ad-previa' });
    function leer() {
      return {
        titulo: titulo.textContent.replace(/\s+/g, ' ').trim(), titulo_html: titulo.textContent.trim() ? F.valor(titulo) : '', cuerpo: F.valor(editor), tipo: tipo.value, formato: 'ventana', cerrable: true,
        boton: { texto: '', enlace: '' },
        desde: desde.value || null, hasta: hasta.value || null
      };
    }
    var modos = { repintar: function () { A.previa(zonaPrevia, leer(), 'pc'); } };
    var t;
    function repintar() { clearTimeout(t); t = setTimeout(modos.repintar, 150); }
    function ajustar() {
      listaGrupos.hidden = !algunos.checked;
      repintar();
    }

    [tipo, desde, hasta, todos, algunos].forEach(function (x) {
      x.addEventListener('input', ajustar); x.addEventListener('change', ajustar);
    });
    editor.addEventListener('input', repintar);
    titulo.addEventListener('input', repintar);
    new MutationObserver(repintar).observe(titulo, { childList: true, subtree: true, characterData: true });
    // La imagen se inserta sin tecla: se repinta también al terminar de subirla.
    new MutationObserver(repintar).observe(editor, { childList: true, subtree: true });

    var guardar = h('button', { class: 'btn', type: 'button' }, nuevo ? 'Crear anuncio' : 'Guardar cambios');
    guardar.addEventListener('click', function () {
      var d = leer();
      d.boton_texto = d.boton.texto; d.boton_enlace = d.boton.enlace; delete d.boton;
      d.activo = activo.checked;
      d.grupos = algunos.checked ? cajas.filter(function (x) { return x.c.checked; }).map(function (x) { return x.g.id; }) : [];
      if (algunos.checked && !d.grupos.length) return avisar('Marca al menos un grupo, o elige «Todos».', false);
      if (!d.titulo) return avisar('Escribe un título.', false);
      if (d.titulo.length > 120) return avisar('El título admite hasta 120 caracteres.', false);
      if (!d.cuerpo) return avisar('Escribe el mensaje del anuncio.', false);
      if (!d.desde || !d.hasta) return avisar('Indica la fecha y hora de inicio y de fin.', false);
      if (d.hasta <= d.desde) return avisar('La fecha final debe ser posterior a la inicial.', false);
      if (!nuevo && reabrir.checked) d.reabrir = true;
      accion(guardar, function () {
        return api(nuevo ? 'POST' : 'PUT', 'admin/anuncios' + (nuevo ? '' : '/' + a.id), d).then(function () {
          avisar(nuevo ? 'Anuncio creado.' : 'Cambios guardados.');
          m.cerrar();
          cargar();
        });
      });
    });

    function campo(rotulo, control, nota) { return h('label', {}, rotulo, control, nota ? h('small', {}, nota) : null); }
    m.cuerpo.append(h('div', { class: 'ad-dos' },
      h('div', { class: 'ad-form' },
        h('div', {}, h('span', { class: 'ad-rotulo' }, 'Título'), titulo),
        campo('Tipo', tipo),
        h('div', {}, h('span', { class: 'ad-rotulo' }, 'Mensaje'), editor),
        h('div', { class: 'ad-par' }, campo('Desde (fecha y hora)', desde), campo('Hasta (fecha y hora)', hasta)),
        h('div', {}, h('span', { class: 'ad-rotulo' }, 'Quién lo ve'),
          h('div', { class: 'ad-segs' },
            h('label', { class: 'ad-seg' }, todos, h('span', {}, h('b', {}, '👥 Todo el personal'), h('small', {}, 'Lo ven todas las personas'))),
            h('label', { class: 'ad-seg' }, algunos, h('span', {}, h('b', {}, '🎯 Grupos específicos'), h('small', {}, 'Tú eliges cuáles')))),
          listaGrupos),
        h('label', { class: 'ss-check' }, activo, 'Publicado (si lo desmarcas, queda en pausa)'),
        nuevo ? null : h('label', { class: 'ss-check' }, reabrir, 'Volver a mostrarlo a quienes ya lo cerraron')),
      h('div', { class: 'ad-col-previa' }, h('h3', { class: 'ad-t' }, 'Vista previa'), zonaPrevia)),
      h('div', { class: 'ss-fila' }, guardar, h('button', { class: 'btn btn-outline', type: 'button', onclick: m.cerrar }, 'Cancelar')));
    F.activar(editor, { anuncio: true });
    F.activar(titulo, { anuncio: true, linea: true, sinImagen: true });
    ajustar();
    modos.repintar();
    setTimeout(function () { titulo.focus(); }, 50);
  }

  /* ---------- Lista ---------- */
  function mover(i, dir) {
    var j = i + dir;
    if (j < 0 || j >= datos.anuncios.length) return;
    var l = datos.anuncios.slice();
    var x = l[i]; l[i] = l[j]; l[j] = x;
    api('PUT', 'admin/anuncios/orden', { ids: l.map(function (z) { return z.id; }) }).then(cargar).catch(function (e) { avisar(e.message, false); });
  }
  function fila(a, i) {
    var etq = A.TIPOS[a.tipo] || A.TIPOS.info;
    var li = h('li', { class: 'ad-item ad-e-' + a.estado });
    var orden = h('div', { class: 'ad-orden' },
      h('button', { type: 'button', class: 'ad-flecha', 'aria-label': 'Subir en el orden del carrusel', disabled: i === 0, onclick: function () { mover(i, -1); } }, '▲'),
      h('span', { class: 'ad-num', title: 'Lugar en el carrusel' }, String(i + 1)),
      h('button', { type: 'button', class: 'ad-flecha', 'aria-label': 'Bajar en el orden del carrusel', disabled: i === datos.anuncios.length - 1, onclick: function () { mover(i, 1); } }, '▼'));
    var info = h('div', { class: 'ad-info' },
      h('strong', { class: 'ad-titulo' }, a.titulo),
      h('div', { class: 'ad-chips' },
        h('span', { class: 'ad-chip ad-estado' }, ESTADOS[a.estado]),
        h('span', { class: 'ad-chip' }, etq.icono + ' ' + etq.nombre),
        h('span', { class: 'ad-chip' }, '👥 ' + audiencia(a))),
      h('small', { class: 'ad-cuando' }, '🕒 ' + cuando(a)));
    var btn = function (texto, fn, clase) { return h('button', { type: 'button', class: 'btn btn-outline ad-b ' + (clase || ''), onclick: fn }, texto); };
    var acciones = h('div', { class: 'ad-acciones' },
      btn('👁 Vista previa', function () { abrirPrevia(a); }),
      btn('✏️ Editar', function () { editar(a, false); }),
      btn(a.activo ? '⏸ Pausar' : '▶ Publicar', function (ev) {
        accion(ev.currentTarget, function () {
          return api('PUT', 'admin/anuncios/' + a.id, anuncioComoCuerpo(a, { activo: !a.activo })).then(function () { avisar(a.activo ? 'Anuncio en pausa.' : 'Anuncio publicado.'); return cargar(); });
        });
      }),
      btn('⧉ Duplicar', function () { editar(a, true); }),
      btn('🗑 Eliminar', function (ev) {
        if (!window.confirm('¿Eliminar el anuncio «' + a.titulo + '»? No se puede deshacer.')) return;
        accion(ev.currentTarget, function () {
          return api('DELETE', 'admin/anuncios/' + a.id).then(function () { avisar('Anuncio eliminado.'); return cargar(); });
        });
      }, 'btn-peligro'));
    li.append(orden, info, acciones);
    return li;
  }
  // Para cambiar un solo dato (p. ej. pausar) se reenvía el anuncio completo con ese cambio.
  function anuncioComoCuerpo(a, cambios) {
    var d = {
      titulo: a.titulo, titulo_html: a.titulo_html, cuerpo: a.cuerpo, tipo: a.tipo, formato: a.formato, cerrable: a.cerrable,
      boton_texto: a.boton ? a.boton.texto : '', boton_enlace: a.boton ? a.boton.enlace : '', desde: a.desde, hasta: a.hasta,
      activo: a.activo, grupos: a.grupos
    };
    Object.keys(cambios).forEach(function (k) { d[k] = cambios[k]; });
    return d;
  }

  function pintar() {
    cuerpo.replaceChildren();
    var barra = h('div', { class: 'ad-barra' },
      h('button', { type: 'button', class: 'btn', onclick: function () { editar(null, false); } }, '➕ Nuevo anuncio'),
      h('p', { class: 'ss-nota' }, 'Si hay varios anuncios vigentes, el personal los ve en cola, como un carrusel, en el orden de esta lista (▲ ▼).'));
    cuerpo.append(barra);
    if (!datos.anuncios.length) { cuerpo.append(h('p', { class: 'ind-vacio' }, 'Aún no hay anuncios. Crea el primero con «Nuevo anuncio».')); return; }
    cuerpo.append(h('ul', { class: 'ad-lista' }, datos.anuncios.map(fila)));
  }

  function cargar() {
    var mio = ++cargando;
    return api('GET', 'admin/anuncios').then(function (d) { if (mio === cargando) { datos = d; pintar(); } })
      .catch(function (e) { if (mio === cargando) cuerpo.replaceChildren(h('p', { class: 'ind-vacio' }, 'No se pudieron cargar los anuncios. ' + e.message)); });
  }

  function alEntrar() {
    if (location.hash.split('/')[0] !== '#anuncios') return;
    cuerpo = document.getElementById('anuncios-cuerpo');
    if (cuerpo) cargar();
  }
  window.addEventListener('hashchange', alEntrar);
  alEntrar();
})();
