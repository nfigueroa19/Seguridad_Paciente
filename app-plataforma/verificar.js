/* Página pública /verificar/<codigo>: consulta GET /api/certificados/<codigo> y muestra los datos del certificado.
   Sin sesión. Solo texto (textContent), nunca HTML. */
(function () {
  'use strict';
  var caja = document.getElementById('vf-resultado');
  var codigo = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '').toUpperCase();
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  function el(tag, clase, texto) { var e = document.createElement(tag); if (clase) e.className = clase; if (texto !== undefined) e.textContent = texto; return e; }
  function fechaLarga(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? (+m[3]) + ' de ' + MESES[m[2] - 1] + ' de ' + m[1] : iso; }
  function mostrar(clase, texto, datos) {
    var nodos = [el('p', 'vf-estado ' + clase, texto)];
    if (datos) {
      var dl = el('dl', 'vf-datos');
      datos.forEach(function (d) { var b = el('div'); b.append(el('dt', '', d[0]), el('dd', '', d[1])); dl.append(b); });
      nodos.push(dl);
    }
    caja.replaceChildren.apply(caja, nodos);
  }

  fetch('/api/certificados/' + encodeURIComponent(codigo))
    .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, estado: r.status, d: d }; }); })
    .then(function (r) {
      if (r.ok) {
        mostrar('vf-ok', '✔ Certificado auténtico', [
          ['Nombre', r.d.nombre], ['Cédula', r.d.cedula], ['Curso aprobado', r.d.curso],
          ['Porcentaje', r.d.porcentaje + ' %'], ['Fecha de aprobación', fechaLarga(r.d.fecha)], ['Código', r.d.codigo],
        ]);
      } else if (r.estado === 429) {
        mostrar('vf-mal', 'Demasiadas consultas. Intenta de nuevo en unos minutos.');
      } else {
        mostrar('vf-mal', '✖ No existe un certificado con el código ' + codigo + '. Este documento no se puede verificar.');
      }
    })
    .catch(function () { mostrar('vf-mal', 'No se pudo consultar. Revisa tu conexión e intenta de nuevo.'); });
})();
