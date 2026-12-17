/* =====================================================================
   ENCUESTAS → EXCEL. Se carga solo al pulsar «Descargar Excel» en Encuestas (encuestas.js).
   Una hoja, UNA FILA POR RESPUESTA (anónima: sin nombre ni cédula): fecha, módulo, una columna por pregunta.
   Mismo formato del Excel de Personal: título, encabezado verde, autofiltro, franjas por fila, borde fino,
   encabezado fijo y colores en la calificación general.
   Sin librerías de hojas de cálculo: escribe el XML del libro y lo comprime con JSZip (vendor/docx-preview/jszip.min.js).
   Expone window.EncuestasExcel.descargar(filas, preguntas, nombreArchivo, filtroTexto) → Promise.
   ===================================================================== */
(function () {
  'use strict';
  var NS_SS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  var NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  var NS_PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
  var TIPO = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  var CT = 'application/vnd.openxmlformats-officedocument.';
  var NOMBRE_HOJA = 'Respuestas';
  var VERDE = '1F5C41', FRANJA = 'F4F8F5';
  var CALIF = [{ fondo: 'DFF2E7', color: '1E6B47' }, { fondo: 'DFF2E7', color: '1E6B47' }, { fondo: 'FDEBD3', color: '9A5B12' }, { fondo: 'F9DADA', color: 'A12D2D' }];
  var ENCABEZADO = 3;   // filas: 0 título, 1 filtro aplicado, 2 vacía… el encabezado es la fila 3; datos desde la 4

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function col(n) { var s = ''; n++; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function ref(r, c) { return col(c) + (r + 1); }

  var FUENTES, RELLENOS, XFS, MAPA;
  function reiniciarEstilos() { FUENTES = []; RELLENOS = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']; XFS = []; MAPA = {}; estilo({}); }
  function fuente(tam, neg, color, cur) {
    var x = '<font>' + (neg ? '<b/>' : '') + (cur ? '<i/>' : '') + '<sz val="' + tam + '"/><color rgb="FF' + color + '"/><name val="Calibri"/><family val="2"/></font>';
    var i = FUENTES.indexOf(x); if (i < 0) { FUENTES.push(x); i = FUENTES.length - 1; } return i;
  }
  function relleno(color) {
    if (!color) return 0;
    var x = '<fill><patternFill patternType="solid"><fgColor rgb="FF' + color + '"/><bgColor indexed="64"/></patternFill></fill>';
    var i = RELLENOS.indexOf(x); if (i < 0) { RELLENOS.push(x); i = RELLENOS.length - 1; } return i;
  }
  function estilo(o) {
    var k = JSON.stringify(o);
    if (MAPA[k] !== undefined) return MAPA[k];
    var f = fuente(o.tam || 11, o.neg, o.color || '1F2A24', o.cur), r = relleno(o.fondo);
    var x = '<xf numFmtId="0" fontId="' + f + '" fillId="' + r + '" borderId="' + (o.borde ? 1 : 0) + '" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">' +
      '<alignment horizontal="' + (o.h || 'left') + '" vertical="' + (o.v || 'center') + '"' + (o.wrap ? ' wrapText="1"' : '') + '/></xf>';
    XFS.push(x); MAPA[k] = XFS.length - 1; return MAPA[k];
  }
  function hojaDeEstilos() {
    var borde = '<border><left style="thin"><color rgb="FFD5DDD8"/></left><right style="thin"><color rgb="FFD5DDD8"/></right><top style="thin"><color rgb="FFD5DDD8"/></top><bottom style="thin"><color rgb="FFD5DDD8"/></bottom><diagonal/></border>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="' + NS_SS + '">' +
      '<fonts count="' + FUENTES.length + '">' + FUENTES.join('') + '</fonts>' +
      '<fills count="' + RELLENOS.length + '">' + RELLENOS.join('') + '</fills>' +
      '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' + borde + '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + XFS.length + '">' + XFS.join('') + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }

  function construir(filas, preg, filtroTexto) {
    var celdas = {}, alturas = {}, anchos = [13, 38], maxR = 0;
    function set(r, c, v, s) { (celdas[r] = celdas[r] || {})[c] = { v: v, s: s }; if (r > maxR) maxR = r; }
    preg.forEach(function (p) { anchos.push(p.tipo === 'abierta' ? 55 : (p.tipo === 'unica' ? 16 : 36)); });
    var nCols = anchos.length;

    set(0, 0, 'Seguridad del Paciente · Encuestas de satisfacción', estilo({ tam: 18, neg: 1, color: VERDE })); alturas[0] = 30;
    set(1, 0, 'Módulo: ' + filtroTexto + ' · Respuestas anónimas: ' + filas.length, estilo({ cur: 1, color: '5B6B62' }));

    var h = estilo({ neg: 1, color: 'FFFFFF', fondo: VERDE, borde: 1, h: 'center', wrap: 1 });
    set(ENCABEZADO, 0, 'Fecha', h); set(ENCABEZADO, 1, 'Módulo', h);
    preg.forEach(function (p, i) { set(ENCABEZADO, 2 + i, (i + 1) + '. ' + p.texto, h); });
    alturas[ENCABEZADO] = 62;

    filas.forEach(function (f, idx) {
      var r = ENCABEZADO + 1 + idx, fondo = idx % 2 ? FRANJA : null;
      set(r, 0, f.fecha, estilo({ fondo: fondo, borde: 1, h: 'center', v: 'top' }));
      set(r, 1, f.curso, estilo({ fondo: fondo, borde: 1, wrap: 1, v: 'top' }));
      preg.forEach(function (p, i) {
        var v = f[p.id], c = 2 + i;
        if (p.tipo === 'unica') {
          var e = CALIF[v] || {};
          set(r, c, p.opciones[v] || '', estilo({ neg: 1, color: e.color, fondo: e.fondo || fondo, borde: 1, h: 'center', v: 'top' }));
        } else if (p.tipo === 'multiple') {
          var lista = []; try { lista = JSON.parse(v); } catch (x) { /* fila dañada */ }
          set(r, c, lista.map(function (j) { return p.opciones[j]; }).join(', '), estilo({ fondo: fondo, borde: 1, wrap: 1, v: 'top' }));
        } else set(r, c, v || '', estilo({ fondo: fondo, borde: 1, wrap: 1, v: 'top' }));
      });
    });
    return { celdas: celdas, alturas: alturas, anchos: anchos, nCols: nCols, maxR: maxR, ultima: Math.max(maxR, ENCABEZADO) };
  }

  function xmlHoja(h) {
    var f = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="' + NS_SS + '" xmlns:r="' + NS_R + '">'];
    f.push('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
    f.push('<dimension ref="A1:' + ref(h.maxR, h.nCols - 1) + '"/>');
    f.push('<sheetViews><sheetView showGridLines="0" tabSelected="1" workbookViewId="0"><pane xSplit="2" ySplit="' + (ENCABEZADO + 1) + '" topLeftCell="C' + (ENCABEZADO + 2) + '" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>');
    f.push('<sheetFormatPr defaultRowHeight="18"/>');
    f.push('<cols>' + h.anchos.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>');
    f.push('<sheetData>');
    Object.keys(h.celdas).map(Number).sort(function (a, b) { return a - b; }).forEach(function (r) {
      var alto = h.alturas[r];
      f.push('<row r="' + (r + 1) + '"' + (alto ? ' ht="' + alto + '" customHeight="1"' : '') + '>');
      Object.keys(h.celdas[r]).map(Number).sort(function (a, b) { return a - b; }).forEach(function (c) {
        var x = h.celdas[r][c], a = ref(r, c);
        if (x.v === '' || x.v === null || x.v === undefined) f.push('<c r="' + a + '" s="' + x.s + '"/>');
        else f.push('<c r="' + a + '" s="' + x.s + '" t="inlineStr"><is><t xml:space="preserve">' + esc(x.v) + '</t></is></c>');
      });
      f.push('</row>');
    });
    f.push('</sheetData>');
    f.push('<autoFilter ref="A' + (ENCABEZADO + 1) + ':' + ref(h.ultima, h.nCols - 1) + '"/>');
    f.push('<pageMargins left="0.4" right="0.4" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>');
    f.push('<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>');
    f.push('</worksheet>');
    return f.join('');
  }
  function rels(lista) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + NS_PKG + '">' +
      lista.map(function (x) { return '<Relationship Id="' + x[0] + '" Type="' + TIPO + x[1] + '" Target="' + x[2] + '"/>'; }).join('') + '</Relationships>';
  }

  function empaquetar(filas, preg, filtroTexto) {
    reiniciarEstilos();
    var h = construir(filas, preg, filtroTexto), hoja = xmlHoja(h), estilos = hojaDeEstilos();
    var zip = new window.JSZip(), hojaRef = "'" + NOMBRE_HOJA + "'";
    zip.file('xl/worksheets/sheet1.xml', hoja);
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="' + CT + 'spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="' + CT + 'spreadsheetml.styles+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + CT + 'spreadsheetml.worksheet+xml"/></Types>');
    zip.file('_rels/.rels', rels([['rId1', 'officeDocument', 'xl/workbook.xml']]));
    zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="' + NS_SS + '" xmlns:r="' + NS_R + '"><bookViews><workbookView activeTab="0"/></bookViews>' +
      '<sheets><sheet name="' + NOMBRE_HOJA + '" sheetId="1" r:id="rId1"/></sheets>' +
      '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">' + hojaRef + '!$A$' + (ENCABEZADO + 1) + ':$' + col(h.nCols - 1) + '$' + (h.ultima + 1) + '</definedName>' +
      '<definedName name="_xlnm.Print_Titles" localSheetId="0">' + hojaRef + '!$' + (ENCABEZADO + 1) + ':$' + (ENCABEZADO + 1) + '</definedName></definedNames></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'styles', 'styles.xml']]));
    zip.file('xl/styles.xml', estilos);
    return zip;
  }

  function descargar(filas, preguntas, nombreArchivo, filtroTexto) {
    return empaquetar(filas, preguntas, filtroTexto).generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' }).then(function (blob) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = nombreArchivo;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    });
  }

  window.EncuestasExcel = { descargar: descargar, _empaquetar: empaquetar };
})();
