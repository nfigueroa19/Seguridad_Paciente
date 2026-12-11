/* =====================================================================
   INDICADORES → EXCEL. Se carga solo al pulsar «Descargar Excel» (indicadores.js).
   Arma un .xlsx con lo mismo que se ve en pantalla: tarjetas, gráficos nativos de Excel
   (2 circulares y barras) y las tablas de datos, en hojas separadas.
   Sin librerías de hojas de cálculo: escribe el XML del libro y lo comprime con JSZip
   (vendor/docx-preview/jszip.min.js, ya incluido en la plataforma).
   Expone window.IndicadoresExcel.descargar(d, nombre, filtrosTexto) → Promise.
   ===================================================================== */
(function () {
  'use strict';

  var VERDE = '3F9E77', NARANJA = 'F2994A', ROJO = 'D64545', NEUTRO = 'B7C2BC';
  var NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
  var NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  var NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  var NS_SS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  var NS_PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
  var TIPO = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  var CT = 'application/vnd.openxmlformats-officedocument.';

  // Índices de estilo (ver estilos() más abajo).
  var S = { TITULO: 1, ENC: 2, TEXTO: 3, ENTERO: 4, PCT: 5, NOTA: 6, ETQ: 7, VALOR: 8, DET: 9, SECCION: 10 };

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function col(n) { var s = ''; n++; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function ref(r, c) { return col(c) + (r + 1); }                 // r y c base 0
  function abs(hoja, c1, r1, c2, r2) { return "'" + hoja + "'!$" + col(c1) + '$' + (r1 + 1) + ':$' + col(c2) + '$' + (r2 + 1); }
  function nivel(p, umbral) { return p >= umbral ? VERDE : (p >= 50 ? NARANJA : ROJO); }
  function pct(n) { return n === null || n === undefined ? '—' : n + ' %'; }

  /* ---------- Hoja ---------- */
  function Hoja(nombre, anchos) {
    this.nombre = nombre; this.anchos = anchos; this.celdas = {}; this.alturas = {}; this.fusiones = []; this.maxR = 0; this.maxC = 0;
    this.graficos = [];   // { xml, c1, r1, c2, r2 }
  }
  Hoja.prototype.set = function (r, c, v, estilo) {
    (this.celdas[r] = this.celdas[r] || {})[c] = { v: v, s: estilo || 0 };
    if (r > this.maxR) this.maxR = r; if (c > this.maxC) this.maxC = c;
  };
  Hoja.prototype.fusion = function (r1, c1, r2, c2, estilo) {
    // El estilo (relleno) se aplica a todas las celdas del rango para que el color cubra toda la tarjeta.
    for (var r = r1; r <= r2; r++) for (var c = c1; c <= c2; c++) if (!(this.celdas[r] && this.celdas[r][c])) this.set(r, c, '', estilo);
    this.fusiones.push(ref(r1, c1) + ':' + ref(r2, c2));
  };
  Hoja.prototype.xml = function (primera, tieneDibujo) {
    var f = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="' + NS_SS + '" xmlns:r="' + NS_R + '">'];
    f.push('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
    f.push('<dimension ref="A1:' + ref(this.maxR, this.maxC) + '"/>');
    f.push('<sheetViews><sheetView showGridLines="0" workbookViewId="0"' + (primera ? ' tabSelected="1"' : '') + '/></sheetViews>');
    f.push('<sheetFormatPr defaultRowHeight="15"/>');
    f.push('<cols>' + this.anchos.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>');
    f.push('<sheetData>');
    var filas = Object.keys(this.celdas).map(Number).sort(function (a, b) { return a - b; });
    var self = this;
    filas.forEach(function (r) {
      var h = self.alturas[r];
      f.push('<row r="' + (r + 1) + '"' + (h ? ' ht="' + h + '" customHeight="1"' : '') + '>');
      Object.keys(self.celdas[r]).map(Number).sort(function (a, b) { return a - b; }).forEach(function (c) {
        var x = self.celdas[r][c], a = ref(r, c);
        if (typeof x.v === 'number') f.push('<c r="' + a + '" s="' + x.s + '"><v>' + x.v + '</v></c>');
        else if (x.v === '' || x.v === null || x.v === undefined) f.push('<c r="' + a + '" s="' + x.s + '"/>');
        else f.push('<c r="' + a + '" s="' + x.s + '" t="inlineStr"><is><t xml:space="preserve">' + esc(x.v) + '</t></is></c>');
      });
      f.push('</row>');
    });
    f.push('</sheetData>');
    if (this.fusiones.length) f.push('<mergeCells count="' + this.fusiones.length + '">' + this.fusiones.map(function (m) { return '<mergeCell ref="' + m + '"/>'; }).join('') + '</mergeCells>');
    f.push('<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>');
    f.push('<pageSetup orientation="portrait" fitToWidth="1" fitToHeight="0"/>');
    if (tieneDibujo) f.push('<drawing r:id="rId1"/>');
    f.push('</worksheet>');
    return f.join('');
  };

  /* ---------- Estilos ---------- */
  function estilos() {
    var borde = '<border><left style="thin"><color rgb="FFD5DDD8"/></left><right style="thin"><color rgb="FFD5DDD8"/></right><top style="thin"><color rgb="FFD5DDD8"/></top><bottom style="thin"><color rgb="FFD5DDD8"/></bottom><diagonal/></border>';
    function fuente(tam, neg, color, cur) { return '<font>' + (neg ? '<b/>' : '') + (cur ? '<i/>' : '') + '<sz val="' + tam + '"/><color rgb="FF' + color + '"/><name val="Calibri"/><family val="2"/></font>'; }
    function xf(fuenteId, relleno, bordeId, fmt, alin) {
      return '<xf numFmtId="' + (fmt || 0) + '" fontId="' + fuenteId + '" fillId="' + relleno + '" borderId="' + bordeId + '" xfId="0" applyFont="1" applyFill="1" applyBorder="1"' + (fmt ? ' applyNumberFormat="1"' : '') + (alin ? ' applyAlignment="1">' + alin + '</xf>' : '/>');
    }
    var al = function (h, v, wrap) { return '<alignment horizontal="' + h + '" vertical="' + v + '"' + (wrap ? ' wrapText="1"' : '') + '/>'; };
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="' + NS_SS + '">' +
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="0&quot; %&quot;"/></numFmts>' +
      '<fonts count="8">' + fuente(11, 0, '1F2A24') + fuente(11, 1, 'FFFFFF') + fuente(20, 1, '1F5C41') + fuente(13, 1, '1F5C41') +
        fuente(10, 0, '5B6B62', 1) + fuente(22, 1, '1F2A24') + fuente(9, 1, '5B6B62') + fuente(10, 0, '5B6B62') + '</fonts>' +
      '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF1F5C41"/><bgColor indexed="64"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFE8F5EE"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' + borde + '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="11">' +
        xf(0, 0, 0) +                                              // 0 normal
        xf(2, 0, 0, 0, al('left', 'center')) +                     // 1 título
        xf(1, 2, 1, 0, al('center', 'center', true)) +             // 2 encabezado de tabla
        xf(0, 0, 1, 0, al('left', 'top', true)) +                  // 3 texto
        xf(0, 0, 1, 0, al('center', 'top')) +                      // 4 entero / texto corto
        xf(0, 0, 1, 164, al('center', 'top')) +                    // 5 porcentaje (85 → «85 %»)
        xf(4, 0, 0, 0, al('left', 'top', true)) +                  // 6 nota
        xf(6, 3, 0, 0, al('left', 'center', true)) +               // 7 tarjeta: etiqueta
        xf(5, 3, 0, 0, al('left', 'center')) +                     // 8 tarjeta: valor
        xf(7, 3, 0, 0, al('left', 'top', true)) +                  // 9 tarjeta: detalle
        xf(3, 0, 0, 0, al('left', 'center')) +                     // 10 título de sección
      '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }

  /* ---------- Gráficos nativos ---------- */
  function cacheTxt(arr) { return '<c:strCache><c:ptCount val="' + arr.length + '"/>' + arr.map(function (t, i) { return '<c:pt idx="' + i + '"><c:v>' + esc(t) + '</c:v></c:pt>'; }).join('') + '</c:strCache>'; }
  function cacheNum(arr, fmt) { return '<c:numCache><c:formatCode>' + esc(fmt || 'General') + '</c:formatCode><c:ptCount val="' + arr.length + '"/>' + arr.map(function (t, i) { return '<c:pt idx="' + i + '"><c:v>' + t + '</c:v></c:pt>'; }).join('') + '</c:numCache>'; }
  function tituloGraf(t) {
    return '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200" b="1"/></a:pPr><a:r><a:rPr lang="es-CO" sz="1200" b="1"/><a:t>' + esc(t) + '</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>';
  }
  function relleno(color) { return '<c:spPr><a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill></c:spPr>'; }
  function envolver(cuerpo, leyenda) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="' + NS_C + '" xmlns:a="' + NS_A + '" xmlns:r="' + NS_R + '"><c:roundedCorners val="0"/>' +
      '<c:chart>' + cuerpo.titulo + '<c:plotArea><c:layout/>' + cuerpo.trazo + '</c:plotArea>' +
      (leyenda ? '<c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>' : '') + '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>' +
      '<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="D5DDD8"/></a:solidFill></a:ln></c:spPr></c:chartSpace>';
  }
  // Circular con hueco: cats/vals son los datos; refs apuntan a la hoja «Datos».
  function chartDona(titulo, refCat, refVal, cats, vals, colores) {
    var dpt = colores.map(function (c, i) { return '<c:dPt><c:idx val="' + i + '"/><c:bubble3D val="0"/>' + relleno(c) + '</c:dPt>'; }).join('');
    var ser = '<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>' + esc(titulo) + '</c:v></c:tx>' + dpt +
      '<c:dLbls><c:numFmt formatCode="0;;;" sourceLinked="0"/><c:spPr><a:noFill/></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="es-CO"/></a:p></c:txPr>' +
      '<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/><c:showLeaderLines val="0"/></c:dLbls>' +
      '<c:cat><c:strRef><c:f>' + esc(refCat) + '</c:f>' + cacheTxt(cats) + '</c:strRef></c:cat>' +
      '<c:val><c:numRef><c:f>' + esc(refVal) + '</c:f>' + cacheNum(vals) + '</c:numRef></c:val></c:ser>';
    return envolver({ titulo: tituloGraf(titulo), trazo: '<c:doughnutChart><c:varyColors val="1"/>' + ser + '<c:firstSliceAng val="0"/><c:holeSize val="58"/></c:doughnutChart>' }, true);
  }
  // Barras horizontales en porcentaje (0-100), una a una con su color.
  function chartBarras(titulo, refCat, refVal, cats, vals, colores) {
    var dpt = colores.map(function (c, i) { return '<c:dPt><c:idx val="' + i + '"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/>' + relleno(c) + '</c:dPt>'; }).join('');
    var fmt = '0&quot; %&quot;';
    var ser = '<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>' + esc(titulo) + '</c:v></c:tx>' + relleno(VERDE) + '<c:invertIfNegative val="0"/>' + dpt +
      '<c:dLbls><c:numFmt formatCode="' + fmt + '" sourceLinked="0"/><c:spPr><a:noFill/></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000" b="1"/></a:pPr><a:endParaRPr lang="es-CO"/></a:p></c:txPr><c:dLblPos val="outEnd"/>' +
      '<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>' +
      '<c:cat><c:strRef><c:f>' + esc(refCat) + '</c:f>' + cacheTxt(cats) + '</c:strRef></c:cat>' +
      '<c:val><c:numRef><c:f>' + esc(refVal) + '</c:f>' + cacheNum(vals) + '</c:numRef></c:val></c:ser>';
    var ejes = '<c:gapWidth val="45"/><c:axId val="111"/><c:axId val="222"/></c:barChart>' +
      '<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="maxMin"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>' +
        '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"/></a:pPr><a:endParaRPr lang="es-CO"/></a:p></c:txPr><c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>' +
      '<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/><c:max val="100"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>' +
        '<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E3E9E5"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>' +
        '<c:numFmt formatCode="' + fmt + '" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="111"/><c:crosses val="max"/><c:crossBetween val="between"/><c:majorUnit val="20"/></c:valAx>';
    return envolver({ titulo: tituloGraf(titulo), trazo: '<c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>' + ser + ejes }, false);
  }

  function dibujoXml(graficos) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="' + NS_A + '">' +
      graficos.map(function (g, i) {
        return '<xdr:twoCellAnchor><xdr:from><xdr:col>' + g.c1 + '</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>' + g.r1 + '</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>' +
          '<xdr:to><xdr:col>' + g.c2 + '</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>' + g.r2 + '</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>' +
          '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="' + (i + 2) + '" name="Gráfico ' + (i + 1) + '" descr="' + esc(g.titulo) + '"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>' +
          '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="' + NS_C + '"><c:chart xmlns:c="' + NS_C + '" xmlns:r="' + NS_R + '" r:id="rId' + (i + 1) + '"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>';
      }).join('') + '</xdr:wsDr>';
  }
  function rels(items) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + NS_PKG + '">' +
      items.map(function (x) { return '<Relationship Id="' + x[0] + '" Type="' + TIPO + x[1] + '" Target="' + x[2] + '"/>'; }).join('') + '</Relationships>';
  }

  /* ---------- Construcción del libro a partir de los datos de pantalla ---------- */
  function tabla(hoja, r, encabezados, filas, estilos_) {
    encabezados.forEach(function (t, c) { hoja.set(r, c, t, S.ENC); });
    hoja.alturas[r] = 32;
    filas.forEach(function (fila, i) {
      fila.forEach(function (v, c) { hoja.set(r + 1 + i, c, v === null || v === undefined ? '—' : v, estilos_[c]); });
    });
    return r + 1;   // primera fila de datos
  }

  function construir(d, nombre, filtrosTexto) {
    var u = d.umbral, hoy = new Date();
    var iso = new Date(hoy.getTime() - 5 * 3600000).toISOString().slice(0, 10);   // fecha en Colombia (UTC-5)
    var rs = new Hoja('Resumen', [11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11]);
    var datos = new Hoja('Datos', [58, 16, 16, 16, 16, 16]);
    var temas = new Hoja('Temas por reforzar', [50, 12, 16, 16, 90]);
    var preg = new Hoja('Preguntas más falladas', [46, 20, 14, 12, 40, 40, 16]);
    var hojas = [rs, datos, temas, preg];

    rs.set(0, 0, '📈 Indicadores · Seguridad del Paciente', S.TITULO); rs.fusion(0, 0, 0, 11, S.TITULO); rs.alturas[0] = 34;
    rs.set(1, 0, 'Generado el ' + iso + ' · Filtros: ' + filtrosTexto, S.NOTA); rs.fusion(1, 0, 1, 11, S.NOTA);
    if (!d.personas) {
      rs.set(3, 0, 'No hay personas registradas con estos filtros.', S.NOTA); rs.fusion(3, 0, 3, 11, S.NOTA);
      return hojas;
    }

    /* Tarjetas (fila 4-6): 4 bloques de 3 columnas */
    var tj = [
      ['CUMPLIMIENTO', pct(d.cumplimiento), d.personasConCursos ? d.cumplen + ' de ' + d.personasConCursos + ' personas con todos sus cursos aprobados' : 'Aún no hay personas con cursos evaluables'],
      ['PROMEDIO DE CALIFICACIÓN', pct(d.promedio), d.presentadas ? 'Entre ' + d.presentadas + (d.presentadas === 1 ? ' curso presentado' : ' cursos presentados') : 'Aún no hay cursos presentados'],
      ['CURSOS PENDIENTES', d.pendientes, d.asignaciones ? 'de ' + d.asignaciones + ' cursos asignados (sin iniciar o bajo ' + u + ' %)' : 'Aún no hay cursos asignados'],
      ['APROBACIÓN AL PRIMER INTENTO', pct(d.primerIntento), d.primerosCompletos ? d.aprobaronPrimero + ' de ' + d.primerosCompletos + ' cursos completados se aprobaron (' + u + ' % o más) sin repetir' : 'Aún no hay cursos completados']
    ];
    tj.forEach(function (t, i) {
      var c = i * 3;
      rs.set(3, c, t[0], S.ETQ); rs.fusion(3, c, 3, c + 2, S.ETQ);
      rs.set(4, c, typeof t[1] === 'number' ? String(t[1]) : t[1], S.VALOR); rs.fusion(4, c, 4, c + 2, S.VALOR);
      rs.set(5, c, t[2], S.DET); rs.fusion(5, c, 5, c + 2, S.DET);
    });
    rs.alturas[3] = 22; rs.alturas[4] = 38; rs.alturas[5] = 50;

    /* ---- Hoja Datos: tablas apiladas ---- */
    var fd = 0;
    datos.set(fd, 0, 'Datos de los indicadores', S.TITULO); datos.alturas[fd] = 30; fd += 2;

    datos.set(fd, 0, 'Tarjetas', S.SECCION); fd++;
    tabla(datos, fd, ['Indicador', 'Valor', 'Detalle'], tj.map(function (t) { return [t[0].charAt(0) + t[0].slice(1).toLowerCase(), t[1], t[2]]; }), [S.TEXTO, S.ENTERO, S.TEXTO]);
    fd += tj.length + 2;
    // El detalle es largo: se funde en C:F para que se lea completo.
    for (var i = 0; i < tj.length; i++) datos.fusion(fd - tj.length - 1 + i, 2, fd - tj.length - 1 + i, 5, S.TEXTO);
    datos.fusion(fd - tj.length - 2, 2, fd - tj.length - 2, 5, S.ENC);

    var e = d.estado, x = d.distribucion, tot = d.asignaciones || 1;
    datos.set(fd, 0, 'Estado de las asignaciones', S.SECCION); fd++;
    var est = [['Aprobadas', e.aprobadas, VERDE], ['En curso (bajo ' + u + ' %)', e.enCurso, NARANJA], ['Sin iniciar', e.sinIniciar, NEUTRO]];
    var f0 = tabla(datos, fd, ['Estado', 'Cursos asignados', '% del total'], est.map(function (t) { return [t[0], t[1], Math.round(t[1] * 100 / tot)]; }), [S.TEXTO, S.ENTERO, S.PCT]);
    var refEst = [abs('Datos', 0, f0, 0, f0 + 2), abs('Datos', 1, f0, 1, f0 + 2)];
    fd += est.length + 2;

    var dist = [[u + ' % o más', x.alto, VERDE], ['50 a ' + (u - 1) + ' %', x.medio, NARANJA], ['Menos de 50 %', x.bajo, ROJO]], totD = d.presentadas || 1;
    datos.set(fd, 0, 'Distribución de calificaciones (solo cursos presentados)', S.SECCION); fd++;
    f0 = tabla(datos, fd, ['Rango de calificación', 'Cursos presentados', '% del total'], dist.map(function (t) { return [t[0], t[1], Math.round(t[1] * 100 / totD)]; }), [S.TEXTO, S.ENTERO, S.PCT]);
    var refDist = [abs('Datos', 0, f0, 0, f0 + 2), abs('Datos', 1, f0, 1, f0 + 2)];
    fd += dist.length + 2;

    var mods = d.modulos.filter(function (m) { return m.asignados > 0; });
    datos.set(fd, 0, 'Aprobación por módulo', S.SECCION); fd++;
    f0 = tabla(datos, fd, ['Módulo', 'Personas asignadas', 'Aprobaron', '% de aprobación', 'Presentaron', 'Promedio'],
      mods.map(function (m) { return [m.titulo, m.asignados, m.aprobados, m.pctAprobados === null ? '—' : m.pctAprobados, m.presentados, m.promedio === null ? '—' : m.promedio]; }),
      [S.TEXTO, S.ENTERO, S.ENTERO, S.PCT, S.ENTERO, S.PCT]);
    var refMod = mods.length ? [abs('Datos', 0, f0, 0, f0 + mods.length - 1), abs('Datos', 3, f0, 3, f0 + mods.length - 1)] : null;
    fd += mods.length + 2;

    var ref_ = d.modulos.filter(function (m) { return m.primeros > 0; })
      .sort(function (a, b) { return (b.pctBajoPrimero - a.pctBajoPrimero) || (b.bajoPrimero - a.bajoPrimero); });
    datos.set(fd, 0, 'Cursos que más necesitan refuerzo (primer intento)', S.SECCION); fd++;
    f0 = tabla(datos, fd, ['Módulo', 'Completaron el curso', 'No llegaron a ' + u + ' % al primer intento', '% que necesita refuerzo'],
      ref_.map(function (m) { return [m.titulo, m.primeros, m.bajoPrimero, m.pctBajoPrimero === null ? '—' : m.pctBajoPrimero]; }), [S.TEXTO, S.ENTERO, S.ENTERO, S.PCT]);
    var refRef = ref_.length ? [abs('Datos', 0, f0, 0, f0 + ref_.length - 1), abs('Datos', 3, f0, 3, f0 + ref_.length - 1)] : null;
    fd += ref_.length + 2;

    var fallos = d.fallos.map(function (f) { return { n: nombre(f), f: f }; });
    var refFal = null;
    if (fallos.length) {
      datos.set(fd, 0, 'Detecta y Simula: actividades con más fallos (acierto en el primer intento)', S.SECCION); fd++;
      f0 = tabla(datos, fd, ['Actividad', 'Personas', '% de acierto'], fallos.map(function (t) { return [t.n, t.f.personas, t.f.acierto]; }), [S.TEXTO, S.ENTERO, S.PCT]);
      refFal = [abs('Datos', 0, f0, 0, f0 + fallos.length - 1), abs('Datos', 2, f0, 2, f0 + fallos.length - 1)];
      fd += fallos.length + 2;
    }
    datos.set(fd, 0, 'Se miden las cuentas de personal (no editores ni administradores). Detecta y Simula no cuentan para aprobar; solo aparecen en su propia lista de actividades con más fallos.', S.NOTA);
    datos.fusion(fd, 0, fd, 5, S.NOTA); datos.alturas[fd] = 32;

    /* ---- Hoja Temas por reforzar ---- */
    temas.set(0, 0, 'Temas por reforzar', S.TITULO); temas.alturas[0] = 30;
    temas.set(1, 0, 'Actividades donde más personas no llegaron a ' + u + ' % en su primer intento (mínimo ' + d.muestraFallos + ' personas), de mayor a menor.', S.NOTA); temas.fusion(1, 0, 1, 4, S.NOTA);
    var ts = (d.temas || []);
    var f1 = tabla(temas, 3, ['Actividad', 'Personas', '% que no llegó a ' + u + ' %', 'Acierto medio', 'Grupos donde más se falla'],
      ts.map(function (t) { return [nombre(t), t.personas, t.pctFallo, t.acierto, t.grupos.map(function (g) { return g.grupo + ' ' + g.pctFallo + ' % (' + g.personas + ' personas)'; }).join(' · ')]; }),
      [S.TEXTO, S.ENTERO, S.PCT, S.PCT, S.TEXTO]);
    if (!ts.length) temas.set(4, 0, 'Aún no hay actividades con al menos ' + d.muestraFallos + ' personas que las hayan jugado.', S.NOTA);
    var refTem = ts.length ? [abs('Temas por reforzar', 0, f1, 0, f1 + ts.length - 1), abs('Temas por reforzar', 2, f1, 2, f1 + ts.length - 1)] : null;

    /* ---- Hoja Preguntas más falladas ---- */
    preg.set(0, 0, 'Preguntas más falladas por actividad', S.TITULO); preg.alturas[0] = 30;
    preg.set(1, 0, 'Por qué cada tema aparece en «Temas por reforzar»: la respuesta correcta y la equivocada que más marcaron.', S.NOTA); preg.fusion(1, 0, 1, 6, S.NOTA);
    var filasP = [];
    ts.forEach(function (t) {
      t.preguntas.forEach(function (q) {
        filasP.push([nombre(t), /^\d+$/.test(q.item) ? 'Pregunta ' + q.item : 'Elemento ' + q.item, q.pctFallo, q.personas, q.correcta, q.masMarcada, q.pctMasMarcada]);
      });
    });
    tabla(preg, 3, ['Actividad', 'Pregunta', '% que la falló', 'Personas', 'Respuesta correcta', 'Respuesta equivocada más marcada', '% que marcó esa'], filasP, [S.TEXTO, S.ENTERO, S.PCT, S.ENTERO, S.TEXTO, S.TEXTO, S.PCT]);
    if (!filasP.length) preg.set(4, 0, 'Aún no hay respuestas por pregunta suficientes (mínimo ' + d.muestraFallos + ' personas) o las actividades se califican por reglas del juego.', S.NOTA);

    /* ---- Gráficos en Resumen (dos por fila los circulares; barras a todo el ancho) ---- */
    var fr = 7;
    rs.graficos.push({ titulo: 'Estado de las asignaciones', c1: 0, r1: fr, c2: 6, r2: fr + 17,
      xml: chartDona('Estado de las asignaciones', refEst[0], refEst[1], est.map(function (t) { return t[0]; }), est.map(function (t) { return t[1]; }), est.map(function (t) { return t[2]; })) });
    rs.graficos.push({ titulo: 'Distribución de calificaciones', c1: 6, r1: fr, c2: 12, r2: fr + 17,
      xml: chartDona('Distribución de calificaciones', refDist[0], refDist[1], dist.map(function (t) { return t[0]; }), dist.map(function (t) { return t[1]; }), dist.map(function (t) { return t[2]; })) });
    fr += 19;
    function barrasGraf(titulo, refs, cats, vals, colores) {
      var alto = Math.max(10, cats.length * 2 + 5);
      rs.graficos.push({ titulo: titulo, c1: 0, r1: fr, c2: 12, r2: fr + alto, xml: chartBarras(titulo, refs[0], refs[1], cats, vals, colores) });
      fr += alto + 2;
    }
    if (mods.length) barrasGraf('Aprobación por módulo (% de personas asignadas que aprobó)', refMod, mods.map(function (m) { return m.titulo; }),
      mods.map(function (m) { return m.pctAprobados || 0; }), mods.map(function (m) { return nivel(m.pctAprobados || 0, u); }));
    if (ref_.length) barrasGraf('Cursos que más necesitan refuerzo (% bajo ' + u + ' % al primer intento)', refRef, ref_.map(function (m) { return m.titulo; }),
      ref_.map(function (m) { return m.pctBajoPrimero || 0; }), ref_.map(function (m) { return nivel(100 - (m.pctBajoPrimero || 0), u); }));
    if (ts.length) barrasGraf('Temas por reforzar (% que no llegó a ' + u + ' % al primer intento)', refTem, ts.map(nombre),
      ts.map(function (t) { return t.pctFallo; }), ts.map(function (t) { return nivel(100 - t.pctFallo, u); }));
    if (fallos.length) barrasGraf('Detecta y Simula: acierto al primer intento (actividades con más fallos)', refFal, fallos.map(function (t) { return t.n; }),
      fallos.map(function (t) { return t.f.acierto; }), fallos.map(function (t) { return nivel(t.f.acierto, u); }));
    rs.set(fr, 0, 'Detalle en las hojas «Datos», «Temas por reforzar» y «Preguntas más falladas». Se miden las cuentas de personal (no editores ni administradores).', S.NOTA);
    rs.fusion(fr, 0, fr, 11, S.NOTA);
    return hojas;
  }

  function empaquetar(hojas) {
    var zip = new window.JSZip();
    var tipos = [], libroRels = [], hojasXml = [], nGraf = 0, nDib = 0;
    hojas.forEach(function (h, i) {
      var n = i + 1, tiene = h.graficos.length > 0;
      zip.file('xl/worksheets/sheet' + n + '.xml', h.xml(i === 0, tiene));
      tipos.push('<Override PartName="/xl/worksheets/sheet' + n + '.xml" ContentType="' + CT + 'spreadsheetml.worksheet+xml"/>');
      libroRels.push(['rId' + n, 'worksheet', 'worksheets/sheet' + n + '.xml']);
      hojasXml.push('<sheet name="' + esc(h.nombre) + '" sheetId="' + n + '" r:id="rId' + n + '"/>');
      if (tiene) {
        nDib++;
        zip.file('xl/worksheets/_rels/sheet' + n + '.xml.rels', rels([['rId1', 'drawing', '../drawings/drawing' + nDib + '.xml']]));
        zip.file('xl/drawings/drawing' + nDib + '.xml', dibujoXml(h.graficos));
        tipos.push('<Override PartName="/xl/drawings/drawing' + nDib + '.xml" ContentType="' + CT + 'drawing+xml"/>');
        var rd = [];
        h.graficos.forEach(function (g, k) {
          nGraf++;
          zip.file('xl/charts/chart' + nGraf + '.xml', g.xml);
          tipos.push('<Override PartName="/xl/charts/chart' + nGraf + '.xml" ContentType="' + CT + 'drawingml.chart+xml"/>');
          rd.push(['rId' + (k + 1), 'chart', '../charts/chart' + nGraf + '.xml']);
        });
        zip.file('xl/drawings/_rels/drawing' + nDib + '.xml.rels', rels(rd));
      }
    });
    libroRels.push(['rId' + (hojas.length + 1), 'styles', 'styles.xml']);
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="' + CT + 'spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="' + CT + 'spreadsheetml.styles+xml"/>' + tipos.join('') + '</Types>');
    zip.file('_rels/.rels', rels([['rId1', 'officeDocument', 'xl/workbook.xml']]));
    zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="' + NS_SS + '" xmlns:r="' + NS_R + '"><bookViews><workbookView activeTab="0"/></bookViews><sheets>' + hojasXml.join('') + '</sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', rels(libroRels));
    zip.file('xl/styles.xml', estilos());
    return zip;
  }

  function descargar(d, nombre, filtrosTexto) {
    var zip = empaquetar(construir(d, nombre, filtrosTexto || 'ninguno'));
    return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' }).then(function (blob) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'indicadores-' + new Date().toISOString().slice(0, 10) + '.xlsx';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    });
  }

  window.IndicadoresExcel = { descargar: descargar, _construir: construir, _empaquetar: empaquetar };
})();
