/* =====================================================================
   PERSONAL → EXCEL. Se carga solo al pulsar «Descargar Excel» en el Panel Admin (personal.js).
   Una sola hoja, UNA FILA POR PERSONA: sus datos y, a la derecha, un grupo de columnas por cada curso
   (estado, mejor resultado, primer intento, último intento, intentos y fecha del último intento).
   Con plantilla: título, encabezado verde de dos niveles (curso → columnas), autofiltro, franjas por fila y
   colores por estado/porcentaje. Un curso que la persona no tiene se ve en gris con «—».
   Sin librerías de hojas de cálculo: escribe el XML del libro y lo comprime con JSZip (vendor/docx-preview/jszip.min.js).
   Expone window.PersonalExcel.descargar(d, nombreArchivo) → Promise. «d» es la respuesta de GET /api/admin/personas/exportar.
   ===================================================================== */
(function () {
  'use strict';

  var NS_SS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  var NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  var NS_PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
  var TIPO = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  var CT = 'application/vnd.openxmlformats-officedocument.';
  var NOMBRE_HOJA = 'Personal y cursos';

    // Columnas de la persona: [título, ancho, alineación]
  var PERSONA = [
    ['Cédula', 13, 'center'], ['Nombre', 36, 'left'], ['Cargo', 28, 'left'], ['Proceso', 26, 'left'], ['Entidad', 24, 'left'],
    ['Registro en el aplicativo', 20, 'center'], ['Grupo', 26, 'left'], ['Registrado desde', 13, 'center'],
    ['Cursos asignados', 11, 'center'], ['Cursos aprobados', 11, 'center']
  ];
  // Columnas de cada curso con evaluación.
  var CURSO = [['Estado', 13], ['Mejor resultado', 11], ['Primer intento', 11], ['Último intento', 11], ['Intentos', 9], ['Fecha del último intento', 17]];
  var FILA_GRUPO = 2, ENCABEZADO = 3, PRIMERA = 4;   // 0 título, 1 vacía, 2 curso, 3 columnas, 4… datos

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function col(n) { var s = ''; n++; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function ref(r, c) { return col(c) + (r + 1); }

  // Las fechas llegan del servidor en UTC («2026-12-11 20:05:00»); Colombia es UTC-5 todo el año.
  function aBogota(f, conHora) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(f || '');
    if (!m) return '';
    var d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] - 5, +m[5])), p = function (n) { return (n < 10 ? '0' : '') + n; };
    var s = d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
    return conHora ? s + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) : s;
  }

  /* ---------- Estilos (se registran al usarlos y se reutilizan) ---------- */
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
  // o: { tam, neg, color, cur, fondo, borde, fmt, h, v, wrap }
  function estilo(o) {
    var k = JSON.stringify(o);
    if (MAPA[k] !== undefined) return MAPA[k];
    var f = fuente(o.tam || 11, o.neg, o.color || '1F2A24', o.cur), r = relleno(o.fondo);
    var x = '<xf numFmtId="' + (o.fmt || 0) + '" fontId="' + f + '" fillId="' + r + '" borderId="' + (o.borde ? 1 : 0) + '" xfId="0" applyFont="1" applyFill="1" applyBorder="1"' +
      (o.fmt ? ' applyNumberFormat="1"' : '') + ' applyAlignment="1"><alignment horizontal="' + (o.h || 'left') + '" vertical="' + (o.v || 'center') + '"' + (o.wrap ? ' wrapText="1"' : '') + '/></xf>';
    XFS.push(x); MAPA[k] = XFS.length - 1; return MAPA[k];
  }
  function hojaDeEstilos() {
    var borde = '<border><left style="thin"><color rgb="FFD5DDD8"/></left><right style="thin"><color rgb="FFD5DDD8"/></right><top style="thin"><color rgb="FFD5DDD8"/></top><bottom style="thin"><color rgb="FFD5DDD8"/></bottom><diagonal/></border>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="' + NS_SS + '">' +
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="0&quot; %&quot;"/></numFmts>' +
      '<fonts count="' + FUENTES.length + '">' + FUENTES.join('') + '</fonts>' +
      '<fills count="' + RELLENOS.length + '">' + RELLENOS.join('') + '</fills>' +
      '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' + borde + '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + XFS.length + '">' + XFS.join('') + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }

  // Colores (verde institucional como en Indicadores).
  var VERDE = '1F5C41', VERDE2 = '3F8A67', FRANJA = 'F4F8F5';
  var ESTADOS = {
    'Aprobado':          { fondo: 'DFF2E7', color: '1E6B47' },
    'En curso':          { fondo: 'FDEBD3', color: '9A5B12' },
    'Sin iniciar':       { fondo: 'F9DADA', color: 'A12D2D' },
    'Registrado':        { fondo: 'DFF2E7', color: '1E6B47' },
    'No registrado aún': { fondo: 'ECEFED', color: '5B6B62' },
    'Asignado':          { fondo: 'E3ECF6', color: '2F5A8A' }     // curso sin evaluación (Detecta, Simula…)
  };
  function nivel(p, umbral) { return p >= umbral ? ESTADOS['Aprobado'] : (p >= 50 ? ESTADOS['En curso'] : ESTADOS['Sin iniciar']); }

  /* ---------- Hoja ---------- */
  function construir(d, titulo) {
    var umbral = d.umbral || 80, personas = d.filas || [], catalogo = d.cursos || [];
    var celdas = {}, alturas = {}, fusiones = [], anchos = [], maxR = 0;
    function set(r, c, v, s) { (celdas[r] = celdas[r] || {})[c] = { v: v, s: s }; if (r > maxR) maxR = r; }

    // Mapa de columnas: las de la persona y, por cada curso, su grupo (con evaluación: 6 columnas; sin ella: 1).
    PERSONA.forEach(function (c) { anchos.push(c[1]); });
    var ordenado = catalogo.filter(function (c) { return c.evaluable; }).concat(catalogo.filter(function (c) { return !c.evaluable; }));   // los cursos sin evaluación van al final
    var grupos = ordenado.map(function (cu) {
      var g = { id: cu.id, titulo: cu.titulo, evaluable: cu.evaluable, c0: anchos.length };
      var cols = cu.evaluable ? CURSO : [['Asignado', 13]];
      cols.forEach(function (c) { anchos.push(c[1]); });
      g.n = cols.length; g.cols = cols;
      return g;
    });
    var nCols = anchos.length;
    // Columnas sin flecha de filtro (el autofiltro cubre toda la tabla, pero solo se filtra por las que sirven): cédula, nombre, «Registrado desde» y la fecha del último intento de cada curso.
    var sinFiltro = [0, 1, 7];
    grupos.forEach(function (g) { if (g.evaluable) sinFiltro.push(g.c0 + 5); });

    set(0, 0, titulo, estilo({ tam: 18, neg: 1, color: VERDE })); alturas[0] = 30;

    // Encabezados: datos de la persona (unidos en vertical) y un título de curso encima de sus columnas.
    var hPers = estilo({ neg: 1, color: 'FFFFFF', fondo: VERDE, borde: 1, h: 'center', wrap: 1 });
    PERSONA.forEach(function (c, i) { set(FILA_GRUPO, i, c[0], hPers); set(ENCABEZADO, i, '', hPers); fusiones.push(ref(FILA_GRUPO, i) + ':' + ref(ENCABEZADO, i)); });
    grupos.forEach(function (g, k) {
      var fondo = k % 2 ? VERDE2 : VERDE;                               // colores alternos para distinguir un curso del siguiente
      var sGrupo = estilo({ neg: 1, color: 'FFFFFF', fondo: fondo, borde: 1, h: 'center', wrap: 1 });
      var sCol = estilo({ neg: 1, color: 'FFFFFF', fondo: fondo, borde: 1, h: 'center', wrap: 1, tam: 10 });
      for (var i = 0; i < g.n; i++) { set(FILA_GRUPO, g.c0 + i, i === 0 ? g.titulo : '', sGrupo); set(ENCABEZADO, g.c0 + i, g.cols[i][0], sCol); }
      if (g.n > 1) fusiones.push(ref(FILA_GRUPO, g.c0) + ':' + ref(FILA_GRUPO, g.c0 + g.n - 1));
      else { set(FILA_GRUPO, g.c0, g.titulo, sGrupo); }
    });
    alturas[FILA_GRUPO] = 34; alturas[ENCABEZADO] = 32;

    var r = PRIMERA;
    personas.forEach(function (p, idx) {
      var fondo = idx % 2 ? FRANJA : null;
      function txt(c, v, h) { set(r, c, v, estilo({ fondo: fondo, borde: 1, h: h || 'left' })); }
      function num(c, v) { set(r, c, v, estilo({ fondo: fondo, borde: 1, h: 'center', fmt: 1 })); }
      function etiqueta(c, v) { var e = ESTADOS[v]; set(r, c, v, e ? estilo({ neg: 1, color: e.color, fondo: e.fondo, borde: 1, h: 'center' }) : estilo({ fondo: fondo, borde: 1, h: 'center' })); }
      function vacio(c) { set(r, c, '—', estilo({ color: '9AA59F', fondo: 'F1F3F2', borde: 1, h: 'center' })); }   // curso que la persona no tiene
      function porcentaje(c, v) {
        if (v === null || v === undefined) { set(r, c, '—', estilo({ color: '8A968F', fondo: fondo, borde: 1, h: 'center' })); return; }
        var n = nivel(v, umbral);
        set(r, c, v, estilo({ neg: 1, color: n.color, fondo: n.fondo, borde: 1, h: 'center', fmt: 164 }));
      }
      var porId = {}; (p.cursos || []).forEach(function (cu) { porId[cu.id] = cu; });
      var tiene = (p.cursos || []).length, aprobados = (p.cursos || []).filter(function (cu) { return cu.estado === 'Aprobado'; }).length;

      // Datos de la persona.
      txt(0, p.cedula, 'center'); txt(1, p.nombre); txt(2, p.cargo); txt(3, p.proceso); txt(4, p.entidad);
      etiqueta(5, p.registrado ? 'Registrado' : 'No registrado aún');
      txt(6, p.grupo || ''); txt(7, aBogota(p.creado, false), 'center');
      if (p.registrado) { num(8, tiene); num(9, aprobados); } else { txt(8, '', 'center'); txt(9, '', 'center'); }

      // Un grupo de columnas por curso.
      grupos.forEach(function (g) {
        var cu = porId[g.id];
        if (!cu) { for (var i = 0; i < g.n; i++) vacio(g.c0 + i); return; }
        if (!g.evaluable) { etiqueta(g.c0, 'Asignado'); return; }
        etiqueta(g.c0, cu.estado);
        if (cu.intentos > 0) { porcentaje(g.c0 + 1, cu.mejor); porcentaje(g.c0 + 2, cu.primero); porcentaje(g.c0 + 3, cu.ultimo); }
        else { porcentaje(g.c0 + 1, null); porcentaje(g.c0 + 2, null); porcentaje(g.c0 + 3, null); }
        num(g.c0 + 4, cu.intentos);
        txt(g.c0 + 5, aBogota(cu.fecha, true), 'center');
      });
      r++;
    });
    return { sinFiltro: sinFiltro, celdas: celdas, alturas: alturas, fusiones: fusiones, anchos: anchos, nCols: nCols, maxR: Math.max(maxR, r - 1), ultima: Math.max(r - 1, ENCABEZADO) };
  }

  function xmlHoja(h) {
    var f = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="' + NS_SS + '" xmlns:r="' + NS_R + '">'];
    f.push('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
    f.push('<dimension ref="A1:' + ref(h.maxR, h.nCols - 1) + '"/>');
    f.push('<sheetViews><sheetView showGridLines="0" tabSelected="1" workbookViewId="0"/></sheetViews>');
    f.push('<sheetFormatPr defaultRowHeight="18"/>');
    f.push('<cols>' + h.anchos.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>');
    f.push('<sheetData>');
    Object.keys(h.celdas).map(Number).sort(function (a, b) { return a - b; }).forEach(function (r) {
      var alto = h.alturas[r];
      f.push('<row r="' + (r + 1) + '"' + (alto ? ' ht="' + alto + '" customHeight="1"' : '') + '>');
      Object.keys(h.celdas[r]).map(Number).sort(function (a, b) { return a - b; }).forEach(function (c) {
        var x = h.celdas[r][c], a = ref(r, c);
        if (typeof x.v === 'number') f.push('<c r="' + a + '" s="' + x.s + '"><v>' + x.v + '</v></c>');
        else if (x.v === '' || x.v === null || x.v === undefined) f.push('<c r="' + a + '" s="' + x.s + '"/>');
        else f.push('<c r="' + a + '" s="' + x.s + '" t="inlineStr"><is><t xml:space="preserve">' + esc(x.v) + '</t></is></c>');   // cédulas y textos como texto: Excel no quita ceros
      });
      f.push('</row>');
    });
    f.push('</sheetData>');
    f.push('<autoFilter ref="A' + (ENCABEZADO + 1) + ':' + ref(h.ultima, h.nCols - 1) + '">' +
      h.sinFiltro.slice().sort(function (a, b) { return a - b; }).map(function (c) { return '<filterColumn colId="' + c + '" hiddenButton="1"/>'; }).join('') + '</autoFilter>');
    if (h.fusiones.length) f.push('<mergeCells count="' + h.fusiones.length + '">' + h.fusiones.map(function (m) { return '<mergeCell ref="' + m + '"/>'; }).join('') + '</mergeCells>');
    f.push('<pageMargins left="0.4" right="0.4" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>');
    f.push('<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>');
    f.push('</worksheet>');
    return f.join('');
  }

  function rels(lista) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + NS_PKG + '">' +
      lista.map(function (x) { return '<Relationship Id="' + x[0] + '" Type="' + TIPO + x[1] + '" Target="' + x[2] + '"/>'; }).join('') + '</Relationships>';
  }

  function empaquetar(d, titulo) {
    reiniciarEstilos();
    var h = construir(d, titulo);
    var hoja = xmlHoja(h);
    var estilos = hojaDeEstilos();     // después de la hoja: así quedan registrados todos los estilos usados
    var zip = new window.JSZip();
    var hojaRef = "'" + NOMBRE_HOJA + "'";
    zip.file('xl/worksheets/sheet1.xml', hoja);
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="' + CT + 'spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="' + CT + 'spreadsheetml.styles+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + CT + 'spreadsheetml.worksheet+xml"/></Types>');
    zip.file('_rels/.rels', rels([['rId1', 'officeDocument', 'xl/workbook.xml']]));
    zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="' + NS_SS + '" xmlns:r="' + NS_R + '"><bookViews><workbookView activeTab="0"/></bookViews>' +
      '<sheets><sheet name="' + esc(NOMBRE_HOJA) + '" sheetId="1" r:id="rId1"/></sheets>' +
      '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">' + hojaRef + '!$A$' + (ENCABEZADO + 1) + ':$' + col(h.nCols - 1) + '$' + (h.ultima + 1) + '</definedName>' +
      '<definedName name="_xlnm.Print_Titles" localSheetId="0">' + hojaRef + '!$' + (FILA_GRUPO + 1) + ':$' + (ENCABEZADO + 1) + '</definedName></definedNames></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'styles', 'styles.xml']]));
    zip.file('xl/styles.xml', estilos);
    return zip;
  }

  function descargar(d, nombreArchivo) {
    var zip = empaquetar(d, 'Seguridad del Paciente · Personal y cursos');
    return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' }).then(function (blob) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = nombreArchivo;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    });
  }

  window.PersonalExcel = { descargar: descargar, _empaquetar: empaquetar };
})();
