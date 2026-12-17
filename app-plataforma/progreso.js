/* =====================================================================
   PROGRESO — envía al servidor lo que cada persona logra en las actividades.
   - window.SusanaProgreso.enviar(origen, clave, [{ actividad, puntaje, max, detalle? }])
     → POST /api/progreso (cada llamada es un intento nuevo; el servidor no sobrescribe).
   - Escucha "detecta:completado" (ver el contrato en detecta/detecta.js) y lo guarda como
     origen "detecta", actividad "escenario".
   - Si el envío falla no se interrumpe el juego: se reintenta una vez y se avisa en consola.
   Aislado: IIFE, un solo global.
   ===================================================================== */
(function () {
  'use strict';

  function enviar(origen, clave, resultados) {
    var cuerpo = JSON.stringify({ origen: origen, clave: clave, resultados: resultados });
    var intento = function () {
      return fetch('/api/progreso', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: cuerpo,
        credentials: 'same-origin'
      }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); });
    };
    return intento().catch(function () {
      return new Promise(function (ok) { setTimeout(ok, 2000); }).then(intento);
    }).catch(function (e) { console.warn('No se pudo guardar el resultado:', e.message); });
  }

  // Grupo de actividad de cada escenario de Detecta (los mismos nombres de contenido-api/src/claves.js).
  var GRUPO_DETECTA = { 'habitacion-segura': 'riesgos', 'identificacion-segura': 'pasos', 'lo-que-no-se-dijo': 'omisiones',
    'antes-de-administrar': 'pasos', 'cirugia-segura': 'pasos', 'infecciones-bajo-control': 'barreras' };

  document.addEventListener('detecta:completado', function (ev) {
    var d = ev.detail || {};
    if (!d.escenario || !(d.total > 0)) return;
    var aciertos = Math.max(0, Math.min(d.total, Math.round(Number(d.aciertos) || 0)));
    var detalle = {};
    ['errores', 'pistas', 'desenlace', 'tipo'].forEach(function (k) { if (d[k] !== undefined) detalle[k] = d[k]; });
    var grupo = GRUPO_DETECTA[d.escenario];
    if (!grupo) return;
    // El servidor califica con la clave de la hoja de respuestas a partir de "respuestas"; el puntaje es solo para los
    // escenarios cuya mecánica aún no reporta respuestas (modo "cliente" en claves.js).
    enviar('detecta', String(d.escenario), [{ actividad: grupo, puntaje: aciertos, max: Math.round(d.total), respuestas: d.respuestas || {}, detalle: detalle }]);
  });


  /* ---------- Pantalla de avance (la persona en su Perfil; admin y editor en el detalle de una persona) ----------
     Reglas (decididas por el usuario):
     - Solo cuentan los cursos que la persona tiene HOY (obligatorios, propios o de su grupo): el servidor los envía en "cursos".
     - Un curso se aprueba con el 80 % o más del puntaje total de su presentación (mejor resultado de cada actividad).
     - Si se le quita un curso, sus resultados siguen guardados pero no se muestran (ni a la persona ni a los admins);
       si se lo vuelven a asignar, reaparecen.
     - Detecta y Simula van aparte como práctica extra y no cuentan para la barra. Para que cuenten a futuro basta
       poner EXTRAS_CUENTAN en true (ver sumarExtras). */
  var UMBRAL = 80;
  var EXTRAS_CUENTAN = false;
  var ORIGEN = { presentacion: { etq: 'Aprende', ico: '🎓' }, detecta: { etq: 'Detecta', ico: '🧭' }, simula: { etq: 'Simula', ico: '🎮' } };
  // Juegos de Simula (clave → título) y, en el SBAR Challenge, un grupo de actividad por rol.
  var JUEGOS_SIMULA = { 'neumonia-cero': 'Neumonía Cero', 'sbar-challenge': 'SBAR Challenge', 'broncoaspiracion': 'Alerta, se puede broncoaspirar', 'no-me-caigo': 'Misión ¡No me caigo!', 'barandas-arriba': 'Barandas Arriba',
    'identificacion-segura': 'Identificación segura' };
  var ROLES_SBAR = { medico: 'Médico/a', clinico: 'Enfermería y auxiliares', camillero: 'Camillero/a', laboratorio: 'Laboratorio',
    consulta: 'Consulta externa', fono: 'Fonoaudiología', terapiafisica: 'Terapia física', terapiarespiratoria: 'Terapia respiratoria' };
  function nombreActividad(a) {
    if (a.actividad.indexOf('casos-') === 0) return 'Casos · ' + (ROLES_SBAR[a.actividad.slice(6)] || a.actividad.slice(6));
    return a.actividad === 'escenario' ? 'Escenario completo' : 'Retos';
  }
  var catalogos = null;   // promesa: presentaciones, escenarios de Detecta
  var datosPres = {};     // modulo-N -> promesa de presentacion.json

  function pedirJson(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); }

  function cargarCatalogos() {
    if (!catalogos) {
      catalogos = Promise.all([
        pedirJson('./presentaciones/catalogo.json').catch(function () { return []; }),
        pedirJson('./detecta/catalogo.json').catch(function () { return { escenarios: [] }; })
      ]).then(function (r) {
        var detecta = {};
        (r[1].escenarios || []).forEach(function (e) { detecta[e.id] = e.titulo; });
        return { presentaciones: r[0], detecta: detecta };
      });
    }
    return catalogos;
  }

  // Actividades evaluables de una presentación: [{ id, nombre, max }] (vacío si no tiene puntaje).
  function actividadesDe(id) {
    if (!datosPres[id]) {
      datosPres[id] = pedirJson('./presentaciones/' + encodeURIComponent(id) + '/presentacion.json')
        .then(function (p) { return (p.puntaje || []).map(function (x) { return { id: x.id, nombre: x.id === 'retos' ? 'Retos de selección' : x.nombre, max: x.max }; }); })
        .catch(function () { delete datosPres[id]; return []; });
    }
    return datosPres[id];
  }

  function el(tag, clase, texto) {
    var e = document.createElement(tag);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }
  // Las fechas llegan del servidor en UTC («2026-12-11 20:05:00»); Colombia es UTC-5 todo el año (sin horario de verano).
  function aBogota(f, conHora) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(f || '');
    if (!m) return (f || '').slice(0, conHora ? 16 : 10).replace('T', ' ');
    var d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] - 5, +m[5])), p = function (n) { return (n < 10 ? '0' : '') + n; };
    var s = d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
    return conHora ? s + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) : s;
  }
  function fechaCorta(f) { return aBogota(f, true); }
  function claseBarra(pct) { return pct >= UMBRAL ? ' pg-alto' : (pct >= 50 ? ' pg-medio' : ' pg-bajo'); }
  function barra(pct, etiqueta) {
    var b = el('div', 'pg-barra'); b.setAttribute('role', 'img'); b.setAttribute('aria-label', etiqueta || (pct + ' por ciento'));
    var r = el('div', 'pg-relleno' + claseBarra(pct)); r.style.width = Math.min(100, pct) + '%';
    b.append(r); return b;
  }

  // Tarjeta desplegable: cab {etq, titulo, estado?}, cifra, pct, pie y filas de la tabla [nombre, mejor, ultimo, intentos].
  function tarjeta(cab, cifra, pct, pie, filas) {
    var det = el('details', 'pg-tarjeta');
    var res = el('summary', 'pg-resumen');
    var c = el('div', 'pg-cab');
    c.append(el('span', 'pg-etq', cab.etq), el('strong', 'pg-titulo', cab.titulo));
    res.append(c);
    if (cab.estado) res.append(el('span', 'pg-estado pg-estado-' + cab.estado[0], cab.estado[1]));
    if (cifra) res.append(el('div', 'pg-cifra', cifra), barra(pct));
    res.append(el('small', 'pg-pie', pie));
    var tabla = el('table', 'pg-tabla'), thead = el('thead'), tr = el('tr'), tb = el('tbody');
    ['Actividad', 'Mejor', 'Último', 'Intentos'].forEach(function (x) { tr.append(el('th', '', x)); });
    thead.append(tr); tabla.append(thead);
    filas.forEach(function (f) { var r = el('tr'); f.forEach(function (x) { r.append(el('td', '', x)); }); tb.append(r); });
    tabla.append(tb);
    det.append(res);
    if (filas.length) det.append(tabla);
    return det;
  }

  // Botón «Descargar certificado» de un curso aprobado: el servidor lo emite y certificado.js arma el PDF (se carga al pulsar).
  function botonCertificado(cursoId) {
    var caja = el('div', 'pg-cert-pie'), b = el('button', 'pg-cert-btn', '🎓 Descargar certificado'), msg = el('small', 'pg-cert-msg');
    b.type = 'button'; msg.setAttribute('role', 'status');
    b.addEventListener('click', function () {
      b.disabled = true; msg.textContent = 'Preparando tu certificado…'; msg.className = 'pg-cert-msg';
      function cargarJs(src, hay, fallo) {
        return hay() ? Promise.resolve() : new Promise(function (ok, mal) {
          var sc = document.createElement('script'); sc.src = src; sc.onload = ok; sc.onerror = function () { mal(new Error(fallo)); };
          document.head.append(sc);
        });
      }
      var listo = cargarJs('./certificado.js?v=4', function () { return window.Certificado; }, 'No se pudo cargar el generador del certificado.');
      listo.then(function () { return window.Certificado.descargar(cursoId); })
        .catch(function (e) {
          if (!e || !e.encuesta) throw e;
          // Primera descarga de este curso: antes se pide la encuesta de satisfacción y luego se descarga.
          return cargarJs('./encuesta/encuesta.js?v=2', function () { return window.Encuesta; }, 'No se pudo cargar la encuesta.')
            .then(function () { msg.textContent = 'Cuéntanos tu experiencia con el módulo…'; return window.Encuesta.abrir(cursoId, e.titulo); })
            .then(function () { msg.textContent = 'Preparando tu certificado…'; return window.Certificado.descargar(cursoId); });
        })
        .then(function () { msg.textContent = 'Certificado descargado.'; })
        .catch(function (e) { msg.textContent = e.message || 'No se pudo generar el certificado.'; msg.className = 'pg-cert-msg pg-cert-error'; })
        .then(function () { b.disabled = false; });
    });
    caja.append(b, msg);
    return caja;
  }

  function resultadosDe(resumen, origen, clave) {
    var m = {};
    resumen.forEach(function (a) { if (a.origen === origen && a.clave === clave) m[a.actividad] = a; });
    return m;
  }
  function ultimaFecha(lista) { var u = ''; lista.forEach(function (a) { if (a.fecha > u) u = a.fecha; }); return u; }

  // Cruza los cursos vigentes con el catálogo y los resultados: { cat, cursos, extras }.
  function calcular(datos) {
    var vigentes = datos.cursos || [], resumen = datos.resumen || [];
    return cargarCatalogos().then(function (cat) {
      var asignadas = cat.presentaciones.filter(function (p) { return vigentes.indexOf(p.curso) >= 0; });
      return Promise.all(asignadas.map(function (p) { return actividadesDe(p.id); })).then(function (acts) {
        var cursos = asignadas.map(function (p, i) {
          var def = acts[i], res = resultadosDe(resumen, 'presentacion', p.id);
          var mejor = 0, max = 0, intentos = 0;
          def.forEach(function (a) { var r = res[a.id]; mejor += r ? r.mejor : 0; max += a.max; if (r) intentos = Math.max(intentos, r.intentos); });
          var pct = max ? Math.round(mejor * 100 / max) : 0;
          var estado = !def.length ? ['n', 'Sin evaluación aún'] : (pct >= UMBRAL ? ['a', 'Aprobado'] : (intentos ? ['e', 'En curso'] : ['s', 'Sin iniciar']));
          return { p: p, def: def, res: res, mejor: mejor, max: max, pct: pct, intentos: intentos, estado: estado, evaluable: def.length > 0 };
        });
        var extras = [];
        resumen.forEach(function (a) {
          if (a.origen === 'presentacion') return;
          var k = a.origen + '|' + a.clave;
          var g = extras.filter(function (x) { return x.k === k; })[0];
          if (!g) { g = { k: k, origen: a.origen, clave: a.clave, acts: [] }; extras.push(g); }
          g.acts.push(a);
        });
        return { cat: cat, cursos: cursos, extras: extras };
      });
    });
  }

  // Avance general: cursos aprobados entre cursos evaluables (los de la persona hoy). Lo usan la pantalla de avance y la barra lateral.
  function general(cursos, extras) {
    var evaluables = cursos.filter(function (c) { return c.evaluable; });
    var total = evaluables.length, sumados = evaluables.filter(function (c) { return c.pct >= UMBRAL; }).length;
    if (EXTRAS_CUENTAN) extras.forEach(function (g) { total++; var m = 0, x = 0; g.acts.forEach(function (a) { m += a.mejor; x += a.max; }); if (x && m * 100 / x >= UMBRAL) sumados++; });
    return { evaluables: evaluables, total: total, sumados: sumados, pct: total ? Math.round(sumados * 100 / total) : 0 };
  }

  // Pinta en "cont" el avance. datos = { cursos: [ids vigentes], resumen: [...] } (respuesta de /api/progreso).
  // propio: true solo en «Mi progreso» (la persona); en el detalle que ve un admin no se ofrece el certificado.
  function montar(cont, datos, vacio, propio) {
    var resumen = datos.resumen || [];
    return calcular(datos).then(function (r) {
      var cat = r.cat, cursos = r.cursos, extras = r.extras;
      {
        cont.replaceChildren();
        if (!cursos.length && !extras.length && !Object.keys(cat.detecta).length && !Object.keys(JUEGOS_SIMULA).length) { cont.append(el('p', 'pg-vacio', vacio || 'Aún no hay resultados guardados.')); return; }

        var ge = general(cursos, extras), evaluables = ge.evaluables, total = ge.total, sumados = ge.sumados;
        var caja = el('div', 'pg-general');
        caja.append(el('strong', 'pg-general-t', 'Avance general'));
        if (total) {
          var pg = ge.pct;
          caja.append(el('div', 'pg-cifra', sumados + ' de ' + total + (total === 1 ? ' curso aprobado' : ' cursos aprobados') + ' · ' + pg + ' %'), barra(pg));
          caja.append(el('small', 'pg-pie', 'Un curso se aprueba con ' + UMBRAL + ' % o más de su puntaje total.'
            + (cursos.length > evaluables.length ? ' ' + (cursos.length - evaluables.length) + ' curso(s) aún no tienen actividades con puntaje.' : '')));
        } else {
          caja.append(el('small', 'pg-pie', cursos.length ? 'Los cursos asignados aún no tienen actividades con puntaje.' : 'No hay cursos asignados por ahora.'));
        }
        cont.append(caja);

        if (cursos.length) {
          cont.append(el('h3', 'pg-sec', 'Mis cursos'));
          var rej = el('div', 'pg-rejilla');
          cursos.forEach(function (c) {
            var filas = c.def.map(function (a) { var r = c.res[a.id]; return [a.nombre, (r ? r.mejor : 0) + ' / ' + a.max, r ? r.ultimo + ' / ' + a.max : '—', String(r ? r.intentos : 0)]; });
            var fecha = ultimaFecha(Object.keys(c.res).map(function (k) { return c.res[k]; }));
            var tj = tarjeta({ etq: '🎓 Aprende', titulo: c.p.titulo, estado: c.estado },
              c.evaluable ? c.mejor + ' / ' + c.max + ' · ' + c.pct + ' %' : '', c.pct,
              c.intentos ? 'Mejor resultado · ' + c.intentos + (c.intentos === 1 ? ' intento' : ' intentos') + ' · último ' + fechaCorta(fecha) : (c.evaluable ? 'Aún no se han jugado sus actividades.' : 'Este curso todavía no registra puntaje.'), filas);
            if (propio && c.estado[0] === 'a' && c.p.curso) {
              var env = el('div', 'pg-cert');
              env.append(tj, botonCertificado(c.p.curso));
              rej.append(env);
            } else rej.append(tj);
          });
          cont.append(rej);
        }

        // Se listan TODOS los juegos de Simula y escenarios de Detecta (como los cursos), jugados o no;
        // los que aún no tienen resultados salen «Sin iniciar». Se añaden al final los que tengan resultados y ya no estén en el catálogo.
        var lista = [];
        function aLista(origen, clave) {
          var g = extras.filter(function (x) { return x.origen === origen && x.clave === clave; })[0];
          lista.push(g || { origen: origen, clave: clave, acts: [] });
        }
        Object.keys(JUEGOS_SIMULA).forEach(function (k) { aLista('simula', k); });
        Object.keys(cat.detecta).forEach(function (k) { aLista('detecta', k); });
        extras.forEach(function (g) { if (lista.indexOf(g) < 0) lista.push(g); });

        if (lista.length) {
          cont.append(el('h3', 'pg-sec', 'Práctica extra'));
          cont.append(el('p', 'pg-nota', EXTRAS_CUENTAN ? 'Estas actividades cuentan para el avance.' : 'Detecta y Simula son práctica adicional: se guardan, pero no cuentan para el avance general.'));
          var rej2 = el('div', 'pg-rejilla');
          lista.forEach(function (g) {
            var m = 0, x = 0, it = 0;
            g.acts.forEach(function (a) { m += a.mejor; x += a.max; it = Math.max(it, a.intentos); });
            var pct = x ? Math.round(m * 100 / x) : 0, o = ORIGEN[g.origen] || { etq: g.origen, ico: '•' };
            var titulo = g.origen === 'simula' ? (JUEGOS_SIMULA[g.clave] || g.clave) : (cat.detecta[g.clave] || g.clave);
            if (!g.acts.length) { rej2.append(tarjeta({ etq: o.ico + ' ' + o.etq, titulo: titulo, estado: ['s', 'Sin iniciar'] }, '', 0, 'Aún no se ha jugado.', [])); return; }
            rej2.append(tarjeta({ etq: o.ico + ' ' + o.etq, titulo: titulo }, m + ' / ' + x + ' · ' + pct + ' %', pct,
              'Mejor resultado · ' + it + (it === 1 ? ' intento' : ' intentos') + ' · último ' + fechaCorta(ultimaFecha(g.acts)),
              g.acts.map(function (a) { return [nombreActividad(a), a.mejor + ' / ' + a.max, a.ultimo + ' / ' + a.max, String(a.intentos)]; })));
          });
          cont.append(rej2);
        }
      }
    });
  }

  // Perfil: «Mi progreso» (la persona ve solo lo suyo).
  function pintarMiProgreso() {
    var cont = document.getElementById('mi-progreso');
    if (!cont) return;
    // Entrar directo al perfil reutiliza el arranque; si se abre más tarde (o tras guardar) se pide de nuevo.
    (window.SusanaArranque ? window.SusanaArranque.tomar('progreso') : Promise.resolve(null))
      .then(function (d) { return d || fetch('/api/progreso').then(function (r) { if (!r.ok) throw new Error(); return r.json(); }); })
      .then(function (r) { return montar(cont, r, 'Cuando completes actividades de Aprende, Detecta o Simula, tus resultados aparecerán aquí.', true); })
      .catch(function () { cont.replaceChildren(el('p', 'pg-vacio', 'No se pudieron cargar tus resultados.')); });
  }
  window.addEventListener('hashchange', function () { if (location.hash.split('/')[0] === '#perfil') pintarMiProgreso(); });
  document.addEventListener('DOMContentLoaded', function () { if (location.hash.split('/')[0] === '#perfil') pintarMiProgreso(); });

  // Inicio: tarjetas (aprobados, pendientes, por reforzar, última actividad) y banner según el estado de la persona.
  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  function fechaLarga(f) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(aBogota(f, false));
    return m ? Number(m[3]) + ' ' + MESES[Number(m[2]) - 1] + ' ' + m[1] : '—';
  }
  function actualizarInicio(r) {
    var vista = document.getElementById('inicio-stats');
    if (!vista) return;
    var ge = general(r.cursos, r.extras), ev = ge.evaluables;
    var aprobados = ev.filter(function (c) { return c.pct >= UMBRAL; });
    var pendientes = ev.filter(function (c) { return c.pct < UMBRAL; });
    var reforzar = pendientes.filter(function (c) { return c.intentos > 0; }).sort(function (a, b) { return a.pct - b.pct; });
    var ultima = ultimaFecha(r.resumen || []);
    function poner(k, valor, nota) {
      var b = vista.querySelector('[data-stat="' + k + '"]'), n = vista.querySelector('[data-stat-nota="' + k + '"]');
      if (b) b.textContent = valor;
      if (n) n.textContent = nota || '';
    }
    if (!ev.length) {
      poner('aprobados', '—', r.cursos.length ? 'Aún sin actividades con puntaje' : 'Aún no tienes cursos asignados');
      poner('pendientes', '—'); poner('reforzar', '—');
    } else {
      poner('aprobados', aprobados.length + ' de ' + ev.length, 'Con ' + UMBRAL + ' % o más');
      poner('pendientes', String(pendientes.length), pendientes.length ? 'Por aprobar' : 'Estás al día');
      poner('reforzar', reforzar.length ? reforzar.length + (reforzar.length === 1 ? ' curso' : ' cursos') : 'Nada por ahora',
        reforzar.length ? reforzar[0].p.titulo + ' (' + reforzar[0].pct + ' %)' : 'Ningún curso bajo ' + UMBRAL + ' %');
    }
    poner('ultima', ultima ? fechaLarga(ultima) : '—', ultima ? '' : 'Aún sin resultados guardados');

    // Banner: si no hay cursos evaluables se deja el texto original (editable desde el sitio).
    var t = document.getElementById('inicio-banner-titulo'), x = document.getElementById('inicio-banner-texto'), bt = document.getElementById('inicio-banner-boton');
    if (!t || !x || !bt || !ev.length) return;
    var sig = pendientes.filter(function (c) { return c.intentos > 0; })[0] || pendientes[0];
    [t, x, bt].forEach(function (e) { e.removeAttribute('data-texto'); });   // texto calculado: no se edita como texto fijo
    if (sig) {
      t.textContent = (sig.intentos ? 'Continúa con ' : 'Comienza con ') + sig.p.titulo;
      x.textContent = 'Llevas ' + aprobados.length + ' de ' + ev.length + (ev.length === 1 ? ' curso aprobado.' : ' cursos aprobados.');
      bt.textContent = 'Ir al curso'; bt.setAttribute('href', '#curso/' + encodeURIComponent(sig.p.curso));
    } else {
      t.textContent = '¡Estás al día!';
      x.textContent = 'Aprobaste todos tus cursos asignados. Puedes repasarlos cuando quieras.';
      bt.textContent = 'Ver mis cursos'; bt.setAttribute('href', '#curso');
    }
  }

  // Barra lateral «Tu progreso»: el mismo avance general de la pantalla de avance (cursos aprobados entre los evaluables de hoy).
  function actualizarBarra(fresco) {
    var caja = document.querySelector('.sidebar-progress');
    if (!caja) return Promise.resolve();
    // La primera vez (al abrir la app) se usa el avance que ya trajo el arranque; después de guardar (fresco) se pide de nuevo.
    var previo = !fresco && window.SusanaArranque ? window.SusanaArranque.tomar('progreso') : Promise.resolve(null);
    return previo
      .then(function (d) {
        if (d) return d;
        return fetch('/api/progreso', { credentials: 'same-origin', cache: 'no-store' })
          .then(function (r) { if (!r.ok) throw new Error(); return r.json(); });
      })
      .then(function (datos) { return calcular(datos).then(function (r) { r.resumen = datos.resumen || []; return r; }); })
      .then(function (r) {
        try { actualizarInicio(r); } catch (e) { console.warn('Inicio:', e.message); }
        var ge = general(r.cursos, r.extras);
        var cifra = caja.querySelector('.sidebar-progress-head b:last-child'), pista = caja.querySelector('p'), barraEl = caja.querySelector('.progress');
        if (cifra) cifra.textContent = ge.pct + '%';
        if (barraEl) { barraEl.setAttribute('aria-valuenow', String(ge.pct)); barraEl.setAttribute('aria-label', 'Avance general'); barraEl.firstElementChild.style.width = ge.pct + '%'; }
        // Sin cursos evaluables se deja el texto original (editable desde el sitio); con ellos se muestra cuántos van aprobados.
        if (pista && ge.total) pista.textContent = ge.sumados + ' de ' + ge.total + (ge.total === 1 ? ' curso aprobado.' : ' cursos aprobados.');
      })
      .catch(function () { /* sin sesión o sin conexión: la barra queda como está */ });
  }
  document.addEventListener('DOMContentLoaded', function () { actualizarBarra(false); });
  // Tras guardar un resultado se vuelve a calcular (el envío ya terminó cuando se resuelve enviar()).
  var enviarBase = enviar;
  enviar = function () { return enviarBase.apply(null, arguments).then(function () { return actualizarBarra(true); }); };

  window.SusanaProgreso = { enviar: enviar, montar: montar, pintarMiProgreso: pintarMiProgreso, actualizarBarra: actualizarBarra };
})();
