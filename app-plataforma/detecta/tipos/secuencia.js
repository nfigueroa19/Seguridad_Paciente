/* =====================================================================
   DETECTA · tipo "secuencia"
   Pasos uno tras otro, cada uno con su imagen, un enunciado y opciones (o un valor numérico).
   Dos modos:
   - "reintentar": hay que acertar para avanzar; los errores se cuentan (antes-de-administrar),
   - "definitivo": la decisión no se puede cambiar y el desenlace depende de lo decidido
     (cirugia-segura, con introducción y dos finales).
   ===================================================================== */

export function montar(ctx) {
  const { datos: d, base, cuerpo, esc, fmt } = ctx;
  const pasos = d.pasos;
  const total = pasos.length;
  const t = d.textos || {};
  const definitivo = d.modo === 'definitivo';

  let i = 0;
  let hechos = 0;          // pasos completados (modo reintentar)
  let errores = 0;
  let bloqueado = false;
  let respuestas = [];     // modo definitivo: lo elegido en cada paso
  let primeras = {};       // primera respuesta de cada paso (letra o número): el servidor tiene la clave y califica
  let interceptado = -1;   // primer paso (anterior al límite) en el que se acertó

  /* ---------- Marco ---------- */
  cuerpo.innerHTML = `
    <div class="dt-cabecera"><h2 class="dt-titulo" tabindex="-1">${esc(d.titulo)}</h2></div>
    <section class="dt-intro" ${d.intro ? '' : 'hidden'}></section>
    <section class="dt-juego" ${d.intro ? 'hidden' : ''}>
      <p class="dt-contexto">${esc(d.contexto || '')}</p>
      ${d.etapas ? '<div class="dt-etapas"></div>' : ''}
      ${t.avance ? '<p class="dt-avance"></p>' : ''}
      <div class="dt-progreso" role="progressbar" aria-label="Avance" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="0"><div></div></div>
      <div class="dt-dos-col">
        <div class="dt-col-img">
          <img class="dt-foto" alt="${esc(d.imagenAlt || '')}">
          ${d.notaImagen ? `<p class="dt-nota">${esc(d.notaImagen)}</p>` : ''}
        </div>
        <div class="dt-col-txt">
          <small class="dt-contador"></small>
          <h3 class="dt-paso-titulo"></h3>
          <p class="dt-estado"></p>
          <p class="dt-enunciado"></p>
          <div class="dt-ref" hidden></div>
          <div class="dt-opciones"></div>
          <div class="dt-retro-caja" role="status" aria-live="polite"></div>
          <button class="btn" type="button" data-s="siguiente" hidden></button>
        </div>
      </div>
    </section>
    <section class="dt-final" hidden></section>
    <p class="dt-pie">${esc(d.pie || '')}</p>`;

  const q = (s) => cuerpo.querySelector(s);
  const progreso = (n) => {
    const b = q('.dt-progreso');
    b.setAttribute('aria-valuenow', n);
    b.firstElementChild.style.width = (n * 100 / total) + '%';
  };

  /* ---------- Introducción (solo si el escenario la trae) ---------- */
  function pintarIntro() {
    const n = d.intro;
    q('.dt-intro').innerHTML = `
      <img class="dt-foto dt-foto-intro" src="${base}${esc(n.imagen)}" alt="${esc(n.alt || '')}">
      <h3>${esc(n.encabezado || n.titulo || '')}</h3>
      ${n.texto.map((p) => `<p>${esc(p)}</p>`).join('')}
      <button class="btn btn-acento" type="button" data-s="empezar">${esc(n.boton)}</button>`;
  }

  /* ---------- Un paso ---------- */
  function mostrarPaso() {
    bloqueado = false;
    const p = pasos[i];
    q('.dt-intro').hidden = true; q('.dt-final').hidden = true; q('.dt-juego').hidden = false;
    const foto = q('.dt-juego .dt-foto');
    foto.src = base + p.imagen;
    foto.alt = d.imagenAlt || p.titulo;
    q('.dt-contador').textContent = fmt(t.contador || '{n} de {total}', { n: i + 1, total });
    q('.dt-paso-titulo').textContent = p.titulo;
    q('.dt-enunciado').textContent = p.enunciado;
    const ref = q('.dt-ref');
    ref.hidden = !p.referencia; ref.textContent = p.referencia || '';
    q('.dt-estado').textContent = estadoTexto();
    if (d.etapas) {
      q('.dt-etapas').innerHTML = d.etapas.map((e, k) => `<span class="dt-etapa${k === p.etapa ? ' dt-activa' : ''}">${esc(e)}</span>`).join('');
    }
    if (t.avance) q('.dt-avance').textContent = fmt(t.avance, { hechos, total });
    progreso(definitivo ? i : hechos);
    q('.dt-retro-caja').innerHTML = '';
    q('[data-s="siguiente"]').hidden = true;
    const op = q('.dt-opciones');
    if (p.numerico) {
      op.innerHTML = `<div class="dt-bomba"><label>${esc(p.numerico.etiqueta)}<input class="dt-numero" type="number" min="1" step="1" placeholder="0"></label>
        <button class="btn btn-acento" type="button" data-s="numero">${esc(p.numerico.boton)}</button></div>`;
    } else {
      op.innerHTML = p.opciones.map((o, j) => `<button type="button" class="dt-opcion" data-s="opcion" data-j="${j}">${esc(o)}</button>`).join('');
    }
  }

  function estadoTexto() {
    if (!d.estado) return '';
    if (i > 0 && interceptado >= 0) return d.estado.interceptado;
    if (i >= d.estado.desdePaso) return d.estado.posterior;
    return d.estado.base;
  }

  function responder(valor, boton) {
    const p = pasos[i];
    if (bloqueado) return;
    if (definitivo && respuestas.length !== i) return;
    const ok = p.numerico ? valor === p.numerico.correcta : valor === p.correcta;
    if (primeras[i + 1] === undefined) primeras[i + 1] = p.numerico ? valor : 'ABCDEF'[valor];
    ctx.sonar(ok);
    if (!ok) errores++;
    const aviso = ok ? t.acierto : t.error;
    q('.dt-retro-caja').innerHTML = `<div class="dt-retro${ok ? '' : ' dt-mala'}"><strong>${esc(aviso)}</strong>` +
      p.retro.map((b) => `<p>${b.etiqueta ? `<b>${esc(b.etiqueta)}:</b> ` : ''}${esc(b.texto)}</p>`).join('') + '</div>';
    const siguiente = q('[data-s="siguiente"]');

    if (definitivo) {
      respuestas.push(valor);
      if (ok && i < (d.final.limite ?? total) && interceptado < 0) interceptado = i;
      bloqueado = true;
      q('.dt-opciones').querySelectorAll('button').forEach((b, j) => {
        b.disabled = true;
        if (j === valor) b.classList.add(ok ? 'dt-sel-ok' : 'dt-sel-mal');
      });
      siguiente.textContent = i === total - 1 ? t.ultimo : t.continuar;
      siguiente.hidden = false;
      return;
    }

    // Modo reintentar: solo se avanza con la respuesta correcta.
    if (!ok) return;
    bloqueado = true; hechos++;
    if (t.avance) q('.dt-avance').textContent = fmt(t.avance, { hechos, total });
    progreso(hechos);
    q('.dt-opciones').querySelectorAll('button, input').forEach((b) => { b.disabled = true; });
    siguiente.textContent = t.continuar;
    siguiente.hidden = false;
  }

  function siguiente() {
    if (!bloqueado) return;
    if (++i < total) mostrarPaso(); else final();
  }

  /* ---------- Final ---------- */
  function final() {
    const f = d.final;
    q('.dt-juego').hidden = true;
    const caja = q('.dt-final');
    let detalle;
    if (f.tipo === 'desenlace') {
      const seguro = interceptado >= 0;
      const aplicadas = respuestas.filter((r, k) => r === pasos[k].correcta).length;
      const v = seguro ? f.seguro : f.adverso;
      caja.innerHTML = `
        <h3 class="dt-cierre-titulo" tabindex="-1">${esc(v.titulo)}</h3>
        <img class="dt-foto dt-foto-intro" src="${base}${esc(v.imagen)}" alt="${esc(v.alt)}">
        <p>${esc(fmt(v.texto, { paso: seguro ? pasos[interceptado].titulo : '' }))}</p>
        <h4>${esc(fmt(f.aplicadas, { n: aplicadas, total }))}</h4>
        <p>${esc(f.aviso)}</p>
        ${pasos.map((p, k) => `<div class="dt-resumen-item"><b>${k + 1}. ${esc(p.titulo)} — ${respuestas[k] === p.correcta ? 'Aplicada' : 'Omitida'}</b>
          <p>Tu decisión: ${esc(p.opciones[respuestas[k]])}</p><p>${esc(p.retro[p.retro.length - 1].texto)}</p></div>`).join('')}
        <h4>${esc(f.momentosTitulo)}</h4>
        <ol>${f.momentos.map((m) => `<li>${esc(m)}</li>`).join('')}</ol>
        <p><strong>${esc(f.cierre)}</strong></p>
        <button class="btn btn-acento" type="button" data-s="reiniciar">${esc(f.reiniciar)}</button>`;
      detalle = { total, aciertos: aplicadas, errores: total - aplicadas, desenlace: seguro ? 'seguro' : 'adverso', respuestas: primeras };
    } else {
      caja.innerHTML = `
        <h3 class="dt-cierre-titulo" tabindex="-1">${esc(f.titulo)}</h3>
        <p>${esc(fmt(f.introduccion, { total, errores }))}</p>
        <h4>${esc(f.subtitulo)}</h4>
        ${pasos.map((p) => `<p><b>${esc(p.titulo)}:</b> ${esc(p.retro.map((b) => b.texto).join(' '))}</p>`).join('')}
        <button class="btn btn-acento" type="button" data-s="reiniciar">${esc(f.reiniciar)}</button>`;
      detalle = { total, aciertos: total, errores, respuestas: primeras };
    }
    caja.hidden = false;
    caja.querySelector('.dt-cierre-titulo').focus({ preventScroll: true });
    q('.dt-titulo').scrollIntoView({ block: 'start' });
    ctx.completar(detalle);
  }

  function reiniciar() {
    i = 0; hechos = 0; errores = 0; bloqueado = false; respuestas = []; primeras = {}; interceptado = -1;
    q('.dt-final').hidden = true;
    if (d.intro) {
      q('.dt-juego').hidden = true; q('.dt-intro').hidden = false;
      q('.dt-titulo').focus({ preventScroll: true });
    } else {
      mostrarPaso();
    }
  }

  /* ---------- Eventos ---------- */
  const ACCIONES = {
    empezar: mostrarPaso,
    opcion: (b) => responder(Number(b.dataset.j), b),
    numero: () => { const v = q('.dt-numero').value; if (v !== '') responder(Number(v)); },
    siguiente,
    reiniciar
  };
  cuerpo.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-s]');
    if (b && !b.disabled) ACCIONES[b.dataset.s](b);
  });

  if (d.intro) pintarIntro(); else mostrarPaso();
}
