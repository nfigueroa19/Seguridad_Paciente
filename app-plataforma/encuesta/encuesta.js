/* Encuesta de satisfacción del curso: ventana que se muestra al descargar el certificado.
   Window.Encuesta.abrir(cursoId, tituloCurso) → Promise que se cumple cuando la respuesta quedó guardada
   y se rechaza si la persona cierra la ventana. Preguntas y opciones: encuesta/preguntas.json.
   El servidor guarda la respuesta sin usuario ni hora (POST /api/encuestas). */
(function () {
  'use strict';
  var promesaPreguntas = null, estilos = false;

  function el(tag, clase, texto) { var e = document.createElement(tag); if (clase) e.className = clase; if (texto !== undefined) e.textContent = texto; return e; }
  function cargarPreguntas() {
    if (!promesaPreguntas) {
      promesaPreguntas = fetch('./encuesta/preguntas.json?v=1').then(function (r) { if (!r.ok) throw new Error('No se pudo cargar la encuesta.'); return r.json(); })
        .catch(function (e) { promesaPreguntas = null; throw e; });
    }
    return promesaPreguntas;
  }
  function cargarEstilos() {
    if (estilos) return Promise.resolve();
    return new Promise(function (ok) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = './encuesta/encuesta.css?v=1';
      l.onload = l.onerror = function () { estilos = true; ok(); };
      document.head.append(l);
    });
  }

  function abrir(cursoId, titulo) {
    return Promise.all([cargarPreguntas(), cargarEstilos()]).then(function (r) { return montar(r[0], cursoId, titulo); });
  }

  function montar(def, cursoId, titulo) {
    return new Promise(function (listo, cancelado) {
      var previo = document.activeElement;
      var fondo = el('div', 'enc-fondo'), caja = el('div', 'enc-caja');
      caja.setAttribute('role', 'dialog'); caja.setAttribute('aria-modal', 'true'); caja.setAttribute('aria-labelledby', 'enc-titulo');
      var cerrar = el('button', 'enc-cerrar', '×'); cerrar.type = 'button'; cerrar.setAttribute('aria-label', 'Cerrar');

      var cab = el('header', 'enc-cab');
      var h = el('h2', '', def.titulo); h.id = 'enc-titulo';
      cab.append(h);
      def.intro.forEach(function (t) { cab.append(el('p', '', t)); });
      var meta = el('p', 'enc-meta');
      meta.append(el('b', '', 'Módulo: '), document.createTextNode(titulo || ''));
      cab.append(meta, el('p', 'enc-tiempo', def.tiempo + ' Quienes revisan las respuestas no ven tu nombre.'));

      var form = el('form', 'enc-form'); form.noValidate = true;
      form.append(el('p', 'enc-obj', def.objetivo));
      def.preguntas.forEach(function (p, i) {
        var fs = el('fieldset', 'enc-preg'); fs.dataset.id = p.id;
        var lg = el('legend', '', (i + 1) + '. ' + p.texto); fs.append(lg);
        if (p.tipo === 'abierta') {
          var ta = el('textarea', 'enc-texto'); ta.name = p.id; ta.rows = 3; ta.maxLength = 1000;
          ta.setAttribute('aria-label', p.texto); ta.placeholder = 'Escribe aquí';
          fs.append(ta);
        } else {
          fs.append(el('small', 'enc-ayuda', p.tipo === 'unica' ? 'Elige una opción.' : 'Puedes elegir varias.'));
          var lista = el('div', 'enc-opciones');
          p.opciones.forEach(function (o, j) {
            var lab = el('label', 'enc-op'), inp = el('input'); inp.type = p.tipo === 'unica' ? 'radio' : 'checkbox'; inp.name = p.id; inp.value = String(j);
            lab.append(inp, el('span', '', o)); lista.append(lab);
          });
          fs.append(lista);
        }
        form.append(fs);
      });

      var aviso = el('p', 'enc-error'); aviso.setAttribute('role', 'alert'); aviso.hidden = true;
      var enviar = el('button', 'enc-enviar', 'Enviar y descargar mi certificado'); enviar.type = 'submit';
      var pie = el('div', 'enc-pie'); pie.append(aviso, enviar);
      form.append(pie);
      caja.append(cerrar, cab, form); fondo.append(caja);

      function cerrarVentana() { document.removeEventListener('keydown', teclas, true); fondo.remove(); document.body.classList.remove('enc-abierta'); if (previo && previo.focus) previo.focus(); }
      function teclas(ev) { if (ev.key === 'Escape') { ev.preventDefault(); cerrarVentana(); cancelado(new Error('Para descargar tu certificado, responde la encuesta.')); } }
      cerrar.addEventListener('click', function () { cerrarVentana(); cancelado(new Error('Para descargar tu certificado, responde la encuesta.')); });
      document.addEventListener('keydown', teclas, true);

      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var r = {}, faltan = [];
        def.preguntas.forEach(function (p, i) {
          var fs = form.querySelector('fieldset[data-id="' + p.id + '"]');
          fs.classList.remove('enc-falta');
          if (p.tipo === 'abierta') { var tx = fs.querySelector('textarea'); r[p.id] = tx.value; if (!tx.value.trim()) { faltan.push(i + 1); fs.classList.add('enc-falta'); } return; }
          var marcados = Array.prototype.map.call(fs.querySelectorAll('input:checked'), function (x) { return +x.value; });
          if (!marcados.length) { faltan.push(i + 1); fs.classList.add('enc-falta'); return; }
          r[p.id] = p.tipo === 'unica' ? marcados[0] : marcados;
        });
        if (faltan.length) {
          aviso.hidden = false; aviso.textContent = 'Falta responder: pregunta' + (faltan.length > 1 ? 's ' : ' ') + faltan.join(', ') + '.';
          form.querySelector('.enc-falta').scrollIntoView({ block: 'center', behavior: 'smooth' });
          return;
        }
        aviso.hidden = true; enviar.disabled = true; enviar.textContent = 'Enviando…';
        fetch('/api/encuestas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ curso: cursoId, respuestas: r }) })
          .then(function (res) { return res.json().catch(function () { return {}; }).then(function (d) { if (!res.ok) throw new Error(d.error || 'No se pudo enviar la encuesta.'); }); })
          .then(function () { cerrarVentana(); listo(); })
          .catch(function (e) { aviso.hidden = false; aviso.textContent = e.message || 'No se pudo enviar la encuesta. Intenta de nuevo.'; enviar.disabled = false; enviar.textContent = 'Enviar y descargar mi certificado'; });
      });

      document.body.append(fondo); document.body.classList.add('enc-abierta');
      caja.scrollTop = 0; cerrar.focus();
    });
  }

  window.Encuesta = { abrir: abrir };
})();
