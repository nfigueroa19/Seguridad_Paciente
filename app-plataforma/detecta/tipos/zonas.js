/* =====================================================================
   DETECTA · tipo "zonas"
   Una imagen con zonas tocables (áreas invisibles o pines numerados). Cada zona abre un
   diálogo que puede ser solo informativo (se da por identificada al abrirla) o contener un
   reto con opciones (documento de apoyo, imagen propia, selección simple o múltiple).
   Al identificar todas las zonas se muestra el cierre. Datos: ver escenario.json de
   habitacion-segura, identificacion-segura e infecciones-bajo-control.
   ===================================================================== */

export function montar(ctx) {
  const { datos: d, base, cuerpo, esc, fmt } = ctx;
  const zonas = d.zonas;
  const total = zonas.length;
  const unidad = d.unidad || 'riesgos';
  const textoProgreso = d.textoProgreso || '{n} de {total} ' + unidad;
  const mensajes = d.mensajes || {};
  const cierre = d.cierre || {};
  const modoVerificar = d.retoModo === 'verificar';

  let hallados = new Set();
  let pistas = 0;
  let errores = 0;
  const sinRetos = zonas.every((z) => !z.reto);
  let primeras = {};   // primer intento de cada reto: letras elegidas (el servidor tiene la clave y califica)
  let terminado = false;
  let actual = -1;        // zona abierta en el diálogo
  let seleccion = new Set();
  let ultimaZona = null;

  /* ---------- Marco ---------- */
  cuerpo.innerHTML = `
    <div class="dt-cabecera">
      <h2 class="dt-titulo" tabindex="-1">${esc(d.titulo)}</h2>
      <div class="dt-marcador" aria-hidden="true"></div>
    </div>
    <p class="dt-contexto">${esc(d.contexto || '')}</p>
    ${d.referencia ? `<div class="dt-ref">${d.referencia}</div>` : ''}
    <div class="dt-progreso" role="progressbar" aria-label="Avance" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="0"><div></div></div>
    <div class="dt-vista">
      <div class="dt-escena"><img class="dt-foto" alt="${esc(d.imagenes.antes.alt)}" src="${base}${esc(d.imagenes.antes.archivo)}"></div>
      ${d.listaZonas ? '<div class="dt-lista"></div>' : ''}
      ${d.notaEscena ? `<p class="dt-nota">${esc(d.notaEscena)}</p>` : ''}
    </div>
    <div class="dt-mensaje" role="status" aria-live="polite"></div>
    <div class="dt-acciones">
      <button class="btn btn-acento" type="button" data-z="terminar" hidden>${esc(cierre.boton || '')}</button>
      <button class="btn btn-outline" type="button" data-z="pista">💡 Pista</button>
      <button class="btn btn-outline" type="button" data-z="reiniciar">↻ Reiniciar</button>
    </div>
    <div class="dt-cierre" hidden></div>
    <p class="dt-pie">${esc(d.pie || '')}</p>
    <dialog class="dt-dialogo">
      <button class="dt-cerrar" type="button" data-z="cerrar" aria-label="Cerrar">×</button>
      <span class="dt-dialogo-tag"></span>
      <h2 class="dt-dialogo-titulo"></h2>
      <div class="dt-dialogo-cuerpo"></div>
    </dialog>`;

  const q = (s) => cuerpo.querySelector(s);
  const escena = q('.dt-escena');
  const foto = q('.dt-foto');
  const dialogo = q('.dt-dialogo');
  const mensaje = (t) => { q('.dt-mensaje').textContent = t; };

  /* ---------- Estado visible ---------- */
  function actualizar() {
    q('.dt-marcador').textContent = fmt(textoProgreso, { n: hallados.size, total });
    const barra = q('.dt-progreso');
    barra.setAttribute('aria-valuenow', hallados.size);
    barra.firstElementChild.style.width = (hallados.size * 100 / total) + '%';
    escena.querySelectorAll('.dt-zona').forEach((b) => {
      const i = Number(b.dataset.zona), hecha = hallados.has(i);
      b.classList.toggle('dt-hecha', hecha);
      b.textContent = hecha ? '✓' : (d.forma === 'pin' ? String(i + 1) : '');
      b.setAttribute('aria-label', hecha ? zonas[i].nombre + ' identificado' : etiquetaZona(i));
    });
    const lista = q('.dt-lista');
    if (lista) {
      lista.innerHTML = zonas.map((z, i) =>
        `<button type="button" class="dt-item${hallados.has(i) ? ' dt-hecha' : ''}" data-zona="${i}">${hallados.has(i) ? '✓ ' : (i + 1) + '. '}${esc(z.nombre)}</button>`).join('');
    }
  }

  // Las zonas sin pregunta no deben revelar de qué trata cada una; las demás se llaman por su nombre.
  const etiquetaZona = (i) => (zonas[i].reto ? 'Examinar ' + zonas[i].nombre : 'Explorar zona ' + (i + 1));

  function dibujarZonas() {
    escena.querySelectorAll('.dt-zona, .dt-sobre').forEach((e) => e.remove());
    (d.superposiciones || []).forEach((s) => {
      const e = document.createElement('span');
      e.className = 'dt-sobre';
      e.style.cssText = `left:${s.x}%;top:${s.y}%;width:${s.ancho}%;height:${s.alto}%`;
      e.textContent = s.texto;
      escena.append(e);
    });
    zonas.forEach((z, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.zona = i;
      b.className = 'dt-zona' + (d.forma === 'pin' ? ' dt-pin' : '');
      b.style.cssText = d.forma === 'pin'
        ? `left:${z.x}%;top:${z.y}%`
        : `left:${z.x}%;top:${z.y}%;width:${z.ancho}%;height:${z.alto}%`;
      escena.append(b);
    });
  }

  function reiniciar() {
    if (dialogo.open) dialogo.close();
    hallados = new Set(); pistas = 0; errores = 0; primeras = {}; terminado = false; ultimaZona = null;
    foto.src = base + d.imagenes.antes.archivo;
    foto.alt = d.imagenes.antes.alt;
    q('.dt-vista').hidden = false;
    q('.dt-cierre').hidden = true; q('.dt-cierre').innerHTML = '';
    q('[data-z="terminar"]').hidden = true;
    q('[data-z="pista"]').hidden = false;
    dibujarZonas();
    mensaje(d.ayuda || '');
    actualizar();
  }

  /* ---------- Diálogo de una zona ---------- */
  const bloquesHtml = (bloques) => bloques.map((b) =>
    `<p class="dt-bloque">${b.etiqueta ? `<strong>${esc(b.etiqueta)}</strong>` : ''}${esc(b.texto)}</p>`).join('');

  function abrirZona(i, boton) {
    const z = zonas[i];
    actual = i; seleccion = new Set();
    ultimaZona = boton || ultimaZona;
    dialogo.querySelector('.dt-dialogo-tag').textContent = z.reto ? '' : 'APRENDE Y PREVIENE';
    dialogo.querySelector('.dt-dialogo-titulo').textContent = z.nombre;
    const cuerpoDialogo = dialogo.querySelector('.dt-dialogo-cuerpo');

    if (!z.reto) {
      identificar(i);
      cuerpoDialogo.innerHTML = bloquesHtml(z.bloques) + '<button class="btn" type="button" data-z="cerrar">Continuar</button>';
    } else {
      const r = z.reto;
      const multiple = !!r.multiple;
      cuerpoDialogo.innerHTML = `
        ${z.imagen ? `<img class="dt-dialogo-img" src="${base}${esc(z.imagen)}" alt="Escenario clínico ilustrativo">` : ''}
        ${z.documento ? `<div class="dt-documento">${z.documento.split('{{base}}').join(base)}</div>` : ''}
        <p class="dt-pregunta">${esc(r.pregunta)}</p>
        ${modoVerificar ? `<small>${multiple ? 'Selecciona todas las acciones correctas.' : 'Selecciona una respuesta.'}</small>` : ''}
        <div class="dt-opciones">${r.opciones.map((o, j) =>
          `<button type="button" class="dt-opcion" data-z="opcion" data-j="${j}" ${modoVerificar ? 'aria-pressed="false"' : ''}>${modoVerificar ? '○ ' : ''}${esc(o)}</button>`).join('')}</div>
        ${modoVerificar ? '<button class="btn" type="button" data-z="verificar">Verificar acción</button>' : ''}
        <div class="dt-retro-caja" role="status"></div>
        <button class="btn" type="button" data-z="cerrar" hidden>Continuar</button>`;
      if (hallados.has(i)) resolver(true, true); // al reabrir una zona resuelta se muestra su respuesta
    }
    dialogo.showModal();
  }

  function identificar(i) {
    if (hallados.has(i)) return;
    hallados.add(i);
    if (sinRetos) primeras[i + 1] = 1;   // escenario sin retos de opciones (habitación segura): cada zona hallada es un riesgo identificado
    actualizar();
  }

  function pintarSeleccion() {
    dialogo.querySelectorAll('.dt-opcion').forEach((b) => {
      const sel = seleccion.has(Number(b.dataset.j));
      b.classList.toggle('dt-sel', sel);
      b.setAttribute('aria-pressed', sel);
      b.textContent = (sel ? '● ' : '○ ') + zonas[actual].reto.opciones[Number(b.dataset.j)];
    });
  }

  function elegir(j) {
    const r = zonas[actual].reto;
    if (modoVerificar) {
      if (!r.multiple) seleccion.clear();
      if (seleccion.has(j)) seleccion.delete(j); else seleccion.add(j);
      pintarSeleccion();
      return;
    }
    evaluar(new Set([j]));
  }

  function evaluar(sel) {
    const r = zonas[actual].reto;
    const caja = dialogo.querySelector('.dt-retro-caja');
    if (!sel.size) { caja.innerHTML = '<p>Selecciona una respuesta.</p>'; return; }
    const num = zonas.slice(0, actual + 1).filter((x) => x.reto).length;
    if (primeras[num] === undefined) primeras[num] = [...sel].sort((a, b) => a - b).map((j) => 'ABCDEF'[j]).join('');
    const ok = sel.size === r.correctas.length && r.correctas.every((c) => sel.has(c));
    ctx.sonar(ok);
    if (!ok) {
      errores++;
      caja.innerHTML = `<div class="dt-retro dt-mala"><p>${esc(r.errorTexto || 'Revisa tu decisión. Inténtalo nuevamente.')}</p></div>`;
      return;
    }
    resolver(true, false);
  }

  function resolver(ok, revision) {
    const z = zonas[actual];
    identificar(actual);
    dialogo.querySelector('.dt-retro-caja').innerHTML =
      `<div class="dt-retro"><strong>${modoVerificar ? 'Barrera activada' : 'Riesgo identificado'}</strong>${bloquesHtml(z.bloques)}</div>`;
    dialogo.querySelectorAll('.dt-opcion, [data-z="verificar"]').forEach((b) => { b.disabled = true; });
    if (revision) {
      z.reto.correctas.forEach((c) => seleccion.add(c));
      if (modoVerificar) pintarSeleccion();
    }
    const seguir = dialogo.querySelector('.dt-dialogo-cuerpo > [data-z="cerrar"]');
    if (seguir) { seguir.hidden = false; }
  }

  function alCerrarDialogo() {
    if (terminado) return;
    if (hallados.size === total) {
      if (cierre.boton) {
        mensaje(fmt(mensajes.completo || '', { total }));
        const fin = q('[data-z="terminar"]');
        fin.hidden = false;
        q('[data-z="pista"]').hidden = true;
        fin.focus();
      } else {
        terminar();
      }
    } else {
      if (mensajes.parcial) mensaje(fmt(mensajes.parcial, { n: hallados.size, total }));
      if (ultimaZona && ultimaZona.isConnected) ultimaZona.focus({ preventScroll: true });
    }
  }

  /* ---------- Pista, cierre ---------- */
  function pedirPista() {
    const i = zonas.findIndex((_, k) => !hallados.has(k));
    if (i < 0) { mensaje('Ya completaste el reto.'); return; }
    pistas++;
    mensaje(zonas[i].pista || '');
  }

  function terminar() {
    terminado = true;
    if (d.imagenes.despues) {
      foto.src = base + d.imagenes.despues.archivo;
      foto.alt = d.imagenes.despues.alt;
    }
    escena.querySelectorAll('.dt-zona, .dt-sobre').forEach((e) => e.remove());
    if (cierre.reemplazaEscena) q('.dt-vista').hidden = true;
    q('[data-z="terminar"]').hidden = true;
    q('[data-z="pista"]').hidden = true;
    mensaje('');
    const c = cierre;
    const lista = zonas.map((z) => fmt(c.formatoResumen || '<b>{nombre}:</b> {texto}', { nombre: esc(z.nombre), texto: esc(z.resumen || '') }));
    const resumen = c.resumenLista === 'ol'
      ? '<ol>' + lista.map((x) => `<li>${x}</li>`).join('') + '</ol>'
      : lista.map((x) => `<p>${x}</p>`).join('');
    const caja = q('.dt-cierre');
    caja.innerHTML = `
      <h3 class="dt-cierre-titulo" tabindex="-1">${esc(c.titulo || '')}</h3>
      ${c.introduccion ? `<p>${esc(c.introduccion)}</p>` : ''}
      ${c.mostrarIntentos ? `<p>Intentos que requirieron corrección: ${errores}</p>` : ''}
      ${c.extraAntes || ''}
      ${c.resumenTitulo ? `<h4>${esc(c.resumenTitulo)}</h4>` : ''}
      ${resumen}
      ${c.nota ? `<p>${esc(c.nota)}</p>` : ''}
      ${c.notaHtml ? `<p>${c.notaHtml}</p>` : ''}
      ${c.compromiso ? `<p><b>Compromiso:</b> ${esc(c.compromiso)}</p>` : ''}
      ${c.extraDespues || ''}
      <div class="dt-cierre-acciones">
        ${c.repaso ? `<a class="btn btn-outline btn-sm" href="${esc(c.repaso.enlace)}">${esc(c.repaso.texto)}</a>` : ''}
        ${c.reiniciar ? `<button class="btn btn-acento btn-sm" type="button" data-z="reiniciar">${esc(c.reiniciar)}</button>` : ''}
      </div>`;
    caja.hidden = false;
    caja.querySelector('.dt-cierre-titulo').focus({ preventScroll: true });
    caja.scrollIntoView({ block: 'nearest' });
    ctx.completar({ total, aciertos: total, errores, pistas, respuestas: primeras });
  }

  /* ---------- Eventos ---------- */
  const ACCIONES = {
    terminar,
    pista: pedirPista,
    reiniciar,
    cerrar: () => dialogo.close(),
    opcion: (b) => elegir(Number(b.dataset.j)),
    verificar: () => evaluar(seleccion)
  };

  cuerpo.addEventListener('click', (ev) => {
    const z = ev.target.closest('[data-zona]');
    if (z && !terminado) return abrirZona(Number(z.dataset.zona), z.classList.contains('dt-zona') ? z : null);
    const b = ev.target.closest('[data-z]');
    if (b && !b.disabled) return ACCIONES[b.dataset.z](b);
    if (ev.target === foto && !terminado && mensajes.sinRiesgo && hallados.size < total) mensaje(mensajes.sinRiesgo);
  });
  dialogo.addEventListener('close', alCerrarDialogo);

  reiniciar();
}
