/* Certificado de aprobación en PDF (se arma en el navegador).
   - Pide al servidor POST /api/certificados { curso }: el servidor comprueba la aprobación, recalcula el porcentaje,
     registra el certificado y devuelve { codigo, nombre, cedula, curso, porcentaje, fecha }.
   - Escribe esos datos sobre assets/certificado/plantilla-certificado.pdf con pdf-lib y agrega un QR a /verificar/<codigo>.
   - pdf-lib y el generador de QR se cargan solo al pulsar el botón (vendor/pdf-lib, vendor/qrcode).
   Medidas en puntos (A4 horizontal), tomadas de herramientas/certificado/generar-certificado.py: si se cambia el diseño, cambiar ambos. */
(function () {
  'use strict';
  var PLANTILLA = './assets/certificado/plantilla-certificado.pdf?v=1';
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var CX = 421, ANCHO = 560;                      // eje central y ancho máximo del texto
  var AZUL = [27 / 255, 42 / 255, 120 / 255], VERDE = [30 / 255, 122 / 255, 52 / 255], GRIS = [74 / 255, 85 / 255, 96 / 255];
  var promesaLibs = null;

  function cargarScript(src, listo) {
    return new Promise(function (ok, fallo) {
      if (listo()) return ok();
      var s = document.createElement('script'); s.src = src; s.async = true;
      s.onload = function () { listo() ? ok() : fallo(new Error('No cargó ' + src)); };
      s.onerror = function () { fallo(new Error('No cargó ' + src)); };
      document.head.append(s);
    });
  }
  function cargarLibs() {
    if (!promesaLibs) {
      promesaLibs = Promise.all([
        cargarScript('./vendor/pdf-lib/pdf-lib.min.js', function () { return window.PDFLib; }),
        cargarScript('./vendor/qrcode/qrcode.min.js', function () { return window.qrcode; }),
      ]).catch(function (e) { promesaLibs = null; throw e; });
    }
    return promesaLibs;
  }

  function cedulaFmt(c) { var d = String(c).replace(/\D/g, ''); return d ? d.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : String(c); }
  function fechaLarga(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? (+m[3]) + ' de ' + MESES[m[2] - 1] + ' de ' + m[1] : String(iso || ''); }

  function armarPdf(d, bytesPlantilla, origen) {
    var L = window.PDFLib;
    return L.PDFDocument.load(bytesPlantilla).then(function (doc) {
      return Promise.all([doc.embedFont(L.StandardFonts.Helvetica), doc.embedFont(L.StandardFonts.HelveticaBold), doc.embedFont(L.StandardFonts.HelveticaOblique)]).then(function (f) {
        var normal = f[0], negrita = f[1], cursiva = f[2];
        var pag = doc.getPage(0), H = pag.getSize().height;
        // Las fuentes estándar solo traen caracteres de Windows-1252: lo demás se sustituye por «?» para no romper el PDF.
        var codificables = new Set(normal.getCharacterSet());
        function seguro(t) { return Array.from(String(t)).map(function (c) { return codificables.has(c.codePointAt(0)) ? c : '?'; }).join(''); }
        function ancho(t, fuente, tam) { return fuente.widthOfTextAtSize(t, tam); }
        function centro(t, fuente, tam, col, sup, x) {
          t = seguro(t);
          pag.drawText(t, { x: (x === undefined ? CX : x) - ancho(t, fuente, tam) / 2, y: H - sup, size: tam, font: fuente, color: L.rgb(col[0], col[1], col[2]) });
        }
        function ajustar(t, fuente, tam, max) { while (ancho(t, fuente, tam) > max && tam > 12) tam--; return tam; }
        function partir(t, fuente, tam, max) {
          var lineas = [], act = '';
          t.split(/\s+/).forEach(function (p) { var prueba = (act + ' ' + p).trim(); if (ancho(prueba, fuente, tam) <= max) act = prueba; else { lineas.push(act); act = p; } });
          lineas.push(act); return lineas;
        }

        centro('CERTIFICADO DE APROBACIÓN', negrita, 30, AZUL, 212);
        centro('Se certifica que', normal, 14, GRIS, 240);
        var nom = seguro(d.nombre.toUpperCase());
        centro(nom, negrita, ajustar(nom, negrita, 28, ANCHO), AZUL, 284);
        pag.drawLine({ start: { x: CX - ANCHO / 2 + 40, y: H - 296 }, end: { x: CX + ANCHO / 2 - 40, y: H - 296 }, thickness: 1.5, color: L.rgb(VERDE[0], VERDE[1], VERDE[2]) });
        centro('identificado(a) con cédula de ciudadanía No. ' + cedulaFmt(d.cedula), normal, 13, GRIS, 320);
        centro('ha superado satisfactoriamente el curso', normal, 14, GRIS, 352);

        var curso = seguro(d.curso.toUpperCase()), tam = 25, lineas = partir(curso, negrita, tam, ANCHO), sup = 388;
        while (lineas.length > 2 && tam > 15) { tam--; lineas = partir(curso, negrita, tam, ANCHO); }
        lineas.forEach(function (l) { centro(l, negrita, tam, VERDE, sup); sup += tam + 5; });
        sup = Math.max(sup + 12, 432);
        centro('Puntaje obtenido: ' + d.porcentaje + '%', negrita, 15, AZUL, sup);
        centro('Fecha de aprobación: ' + fechaLarga(d.fecha), normal, 13, GRIS, sup + 24);
        centro('Juntos por una atención más segura', cursiva, 12, AZUL, 508);

        // QR de verificación (esquina inferior derecha) y código impreso debajo.
        var url = origen + '/verificar/' + d.codigo;
        var qr = window.qrcode(0, 'M'); qr.addData(url); qr.make();
        var n = qr.getModuleCount(), lado = 56, mod = lado / n, qx = 735, qy = H - 484 - lado;
        pag.drawRectangle({ x: qx - 4, y: qy - 4, width: lado + 8, height: lado + 8, color: L.rgb(1, 1, 1) });
        for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
          if (qr.isDark(r, c)) pag.drawRectangle({ x: qx + c * mod, y: qy + (n - 1 - r) * mod, width: mod + 0.2, height: mod + 0.2, color: L.rgb(0, 0, 0) });
        }
        centro('Código: ' + d.codigo, negrita, 7.5, AZUL, 484 + lado + 11, qx + lado / 2);

        doc.setTitle('Certificado - ' + seguro(d.curso));
        doc.setAuthor('Hospital Susana López de Valencia E.S.E.');
        return doc.save();
      });
    });
  }

  function nombreArchivo(d) {
    var base = (d.curso + ' ' + d.nombre).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
    return 'Certificado-' + base + '.pdf';
  }

  // Emite (o reutiliza) el certificado del curso y descarga el PDF. Rechaza con Error(mensaje legible).
  function descargar(cursoId) {
    return fetch('/api/certificados', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ curso: cursoId }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { var e = new Error(d.error || 'No se pudo emitir el certificado.'); if (d.encuesta) { e.encuesta = true; e.titulo = d.curso; } throw e; } return d; }); })
      .then(function (d) {
        return Promise.all([cargarLibs(), fetch(PLANTILLA).then(function (r) { if (!r.ok) throw new Error('No se encontró la plantilla del certificado.'); return r.arrayBuffer(); })])
          .then(function (x) { return armarPdf(d, x[1], location.origin); })
          .then(function (bytes) {
            var a = document.createElement('a'), u = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
            a.href = u; a.download = nombreArchivo(d); document.body.append(a); a.click(); a.remove();
            setTimeout(function () { URL.revokeObjectURL(u); }, 10000);
          });
      });
  }

  window.Certificado = { descargar: descargar };
})();
