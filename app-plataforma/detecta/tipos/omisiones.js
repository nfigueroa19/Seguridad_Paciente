/* =====================================================================
   DETECTA · tipo "omisiones"
   Se escucha (o se lee) una entrega y se marcan, entre varias tarjetas, los datos que faltaron.
   La narración usa la voz del navegador (speechSynthesis) en español latino, según disponibilidad;
   siempre queda la transcripción escrita. Al marcar todas las omisiones se muestra la entrega
   completa y el cierre. Datos: escenario.json de lo-que-no-se-dijo.
   ===================================================================== */

export function montar(ctx) {
  const { datos: d, base, cuerpo, esc, fmt } = ctx;
  const t = d.textos || {};
  const cierre = d.cierre || {};
  const total = d.tarjetas.filter((x) => x.omision).length;
  const hayVoz = 'speechSynthesis' in window;

  let hallados = new Set();
  let marcadas = new Set();   // tarjetas que la persona marcó (acertadas o no); el servidor tiene la clave y califica
  let activa = -1;     // narración que está sonando

  /* ---------- Marco ---------- */
  const narracion = (k, etiqueta) => `
    <button class="btn btn-outline" type="button" data-o="voz" data-k="${k}">${esc(t.escuchar)}</button>
    <p class="dt-estado-voz" data-k="${k}" role="status"></p>
    <details class="dt-detalle"><summary>${esc(etiqueta)}</summary><p>${esc(d.narraciones[k].texto)}</p></details>`;

  cuerpo.innerHTML = `
    <div class="dt-cabecera"><h2 class="dt-titulo" tabindex="-1">${esc(d.titulo)}</h2></div>
    <p class="dt-contexto">${esc(d.contexto || '')}</p>
    <section class="dt-seccion">
      <h3>1. Escucha</h3>
      <img class="dt-foto dt-foto-intro" src="${base}${esc(d.imagen.archivo)}" alt="${esc(d.imagen.alt)}">
      ${narracion(0, d.narraciones[0].leer)}
    </section>
    <section class="dt-seccion">
      <h3>2. Revisa la ficha clínica</h3>
      <p>${esc(d.ficha)}</p>
      <p>Selecciona los datos omitidos en la entrega.</p>
      <div class="dt-tarjetas">${d.tarjetas.map((x, i) => `<button type="button" class="dt-tarjeta" data-o="tarjeta" data-i="${i}" aria-pressed="false">${esc(x.texto)}</button>`).join('')}</div>
      <p class="dt-avance"></p>
      <div class="dt-progreso" role="progressbar" aria-label="Omisiones identificadas" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="0"><div></div></div>
      <div class="dt-mensaje" role="status" aria-live="polite"></div>
    </section>
    <section class="dt-seccion dt-cierre" hidden>
      <h3 class="dt-cierre-titulo" tabindex="-1">${esc(cierre.titulo)}</h3>
      ${narracion(1, d.narraciones[1].leer)}
      <h4>Las 4C</h4>
      <p>${esc(cierre.cuatroC)}</p>
      <p><b>Compromiso:</b> ${esc(cierre.compromiso)}</p>
      <div class="dt-cierre-acciones"><a class="btn btn-outline btn-sm" href="${esc(cierre.repaso.enlace)}">${esc(cierre.repaso.texto)}</a></div>
    </section>
    <button class="btn btn-outline" type="button" data-o="reiniciar">${esc(cierre.reiniciar || 'Reiniciar')}</button>
    <p class="dt-pie">${esc(d.pie || '')}</p>`;

  const q = (s) => cuerpo.querySelector(s);
  const mensaje = (x) => { q('.dt-mensaje').textContent = x; };

  /* ---------- Voz ---------- */
  function detenerVoz() {
    if (hayVoz) speechSynthesis.cancel();
    activa = -1;
    cuerpo.querySelectorAll('[data-o="voz"]').forEach((b) => { b.textContent = t.escuchar; });
  }
  ctx.alDestruir(() => { if (hayVoz) speechSynthesis.cancel(); });

  function estadoVoz(k, texto) { cuerpo.querySelector(`.dt-estado-voz[data-k="${k}"]`).textContent = texto; }

  function hablar(k) {
    if (activa === k) { detenerVoz(); return; }
    detenerVoz();
    estadoVoz(k, '');
    if (!hayVoz) { estadoVoz(k, t.sinVoz); return; }
    const voces = speechSynthesis.getVoices();
    const latinas = voces.filter((v) => /^es[-_](CO|MX|US|AR|CL|PE|VE|419|EC|PR|UY|CR|PA|GT|BO|DO)/i.test(v.lang));
    const femenina = (v) => /female|mujer|salom[eé]|dalia|paulina|sabina|helena|valentina|camila|monica|mónica|paloma/i.test(v.name);
    const voz = latinas.find((v) => /es[-_]CO/i.test(v.lang) && femenina(v)) || latinas.find(femenina) ||
      latinas.find((v) => /es[-_]CO/i.test(v.lang)) || latinas[0];
    if (!voz) { estadoVoz(k, t.sinVoz); return; }
    const u = new SpeechSynthesisUtterance(d.narraciones[k].voz);
    u.voice = voz; u.lang = voz.lang; u.rate = 0.88; u.pitch = 1;
    u.onend = () => { if (activa === k) detenerVoz(); };
    u.onerror = () => { if (activa === k) { detenerVoz(); estadoVoz(k, t.errorVoz); } };
    activa = k;
    cuerpo.querySelector(`[data-o="voz"][data-k="${k}"]`).textContent = t.detener;
    speechSynthesis.speak(u);
  }
  if (hayVoz) speechSynthesis.getVoices(); // algunos navegadores cargan las voces de forma diferida

  /* ---------- Tarjetas ---------- */
  function actualizar() {
    q('.dt-avance').textContent = fmt(t.contador, { n: hallados.size, total });
    const b = q('.dt-progreso');
    b.setAttribute('aria-valuenow', hallados.size);
    b.firstElementChild.style.width = (hallados.size * 100 / total) + '%';
    const cierreSec = q('.dt-cierre');
    const mostrar = hallados.size === total;
    const yaVisible = !cierreSec.hidden;
    cierreSec.hidden = !mostrar;
    if (mostrar && !yaVisible) {
      const respuestas = {};
      d.tarjetas.forEach((_, i) => { respuestas[i + 1] = marcadas.has(i) ? 'si' : 'no'; });
      ctx.completar({ total, aciertos: total, errores, respuestas });
    }
  }
  let errores = 0;

  function tarjeta(i, boton) {
    const x = d.tarjetas[i];
    if (!hallados.has(i)) { ctx.sonar(x.omision); if (!x.omision) errores++; marcadas.add(i); }
    mensaje((x.omision ? t.omision : t.revisa) + ' ' + x.retro);
    if (x.omision) {
      hallados.add(i);
      boton.classList.add('dt-hecha');
      boton.setAttribute('aria-pressed', 'true');
    }
    actualizar();
  }

  function reiniciar() {
    hallados = new Set(); marcadas = new Set(); errores = 0;
    cuerpo.querySelectorAll('.dt-tarjeta').forEach((b) => { b.classList.remove('dt-hecha'); b.setAttribute('aria-pressed', 'false'); });
    mensaje(t.inicial);
    detenerVoz();
    actualizar();
    window.scrollTo(0, 0);
  }

  /* ---------- Eventos ---------- */
  const ACCIONES = {
    voz: (b) => hablar(Number(b.dataset.k)),
    tarjeta: (b) => tarjeta(Number(b.dataset.i), b),
    reiniciar
  };
  cuerpo.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-o]');
    if (b) ACCIONES[b.dataset.o](b);
  });

  mensaje(t.inicial);
  actualizar();
}
