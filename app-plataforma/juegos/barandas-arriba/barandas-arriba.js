/* =====================================================================
   BARANDAS ARRIBA — minijuego de la sección Simula (Escala de Downton institucional, SLV-AS-545-FO1)
   5 casos clínicos en 2 niveles. En cada caso hay que calcular la escala (7 dimensiones, A-G) y elegir las medidas de
   prevención de caídas; después se "sube la baranda". Se tienen 3 vidas; sin vidas termina el intento. Los casos viven en
   ./juegos/barandas-arriba/casos.json. Módulo autocontenido: IIFE sin globales y estilos con prefijo .ba-.
   Contrato con la plataforma (solo DOM, hash y progreso.js):
   - [data-action="abrir-barandas-arriba"] abre el juego (sin formulario de nombre, servicio ni documento: eso ya está en
     la cuenta; solo se pide el rol, porque cambia el texto de «cuidados según tu profesión»),
   - #simula-catalogo se oculta mientras se juega y #barandas-arriba lo aloja,
   - #simula/barandas-arriba es su entrada en el historial (el botón Atrás lo cierra y vuelve a Simula),
   - al terminar llama window.SusanaProgreso.enviar('simula', 'barandas-arriba', ...); la nota la calcula el servidor
     con lo que la persona marcó (clave en contenido-api/src/claves-sbar.js).
   ===================================================================== */
(function () {
  'use strict';

  const RUTA = './juegos/barandas-arriba/';
  const HASH_JUEGO = '#simula/barandas-arriba';
  const VIDAS = 3;
  const PUNTOS_ESCALA_EXACTA = 15;   // como en el original
  const PUNTOS_ESCALA_CERCA = 7;     // a un punto de la correcta
  const PUNTOS_MEDIDA = 6;           // por medida correcta; cada medida no indicada resta 4
  const NIVELES = [
    { nombre: 'Nivel 1 · Fundamentos', casos: 2 },
    { nombre: 'Nivel 2 · Aplicación', casos: 3 }
  ];
  const TIPOS = {                    // rol elegido → texto de «cuidados según tu profesión» (como en el original)
    'Enfermero(a) profesional': 'enfermera',
    'Auxiliar de enfermería': 'auxiliar',
    'Médico(a) general': 'medico',
    'Médico(a) especialista': 'medico',
    'Terapeuta': 'otro',
    'Otro profesional de la salud': 'otro'
  };
  const ROLES = Object.keys(TIPOS);

  const raiz = document.getElementById('barandas-arriba');
  const catalogo = document.getElementById('simula-catalogo');
  const botonesAbrir = document.querySelectorAll('[data-action="abrir-barandas-arriba"]');
  if (!raiz || !catalogo) return;
  const vista = raiz.closest('.view');

  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const barajar = (lista) => {
    const copia = lista.slice();
    for (let i = copia.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copia[i], copia[j]] = [copia[j], copia[i]];
    }
    return copia;
  };
  // Máximo de puntos de un caso: la escala exacta + todas las medidas correctas (5 en riesgo alto, 3 en medio y bajo). El original
  // fijaba 39 por caso, pero en riesgo alto se podían sumar 45 y el porcentaje final pasaba de 100.
  const maxCaso = (c) => PUNTOS_ESCALA_EXACTA + PUNTOS_MEDIDA * (c.nivel === 'alto' ? 5 : 3);
  const nivelDeCaso = (i) => (i < NIVELES[0].casos ? 0 : 1);
  const finDeNivel = (i) => i === NIVELES[0].casos - 1 || i === NIVELES[0].casos + NIVELES[1].casos - 1;

  let datos = null;            // casos.json (se pide al abrir)
  let rol = ROLES[0];          // solo cambia el texto de cuidados; no se guarda
  let indice = 0;              // caso en curso
  let vidas = VIDAS;
  let puntos = 0;
  let seleccion = {};          // dimensión (a-g) → índice de la opción marcada
  let medidas = [];            // opciones de medidas del caso: { id, texto, correcta }
  let elegidas = [];           // ids de las medidas marcadas
  let respuestas = {};         // "<caso>-escala" → total marcado; "<caso>-medidas" → ids elegidos (el servidor califica)
  let registro = [];           // por caso: { escalaOk, medidasOk, puntos, nivel }
  let ultimaEscala = null;
  let barandasSubidas = 0;
  let perfectas = [];
  let subida = false;          // la baranda del caso en curso ya se subió
  let sonidoActivo = true;
  let abierto = false;
  let abiertoConEntrada = false;
  let ultimoBotonAbrir = null;
  let audios = null;

  /* ---------- Sonido ---------- */
  function sonido(correcto) {
    if (!sonidoActivo) return;
    if (!audios) {
      audios = { ok: new Audio(`${RUTA}audio/correcto.mp3`), mal: new Audio(`${RUTA}audio/incorrecto.mp3`) };
      audios.ok.volume = 0.6; audios.mal.volume = 0.6;
    }
    const a = correcto ? audios.ok : audios.mal;
    try { a.currentTime = 0; a.play().catch(() => {}); } catch (e) { /* el navegador puede bloquear el audio */ }
  }

  function cargarDatos() {
    if (datos) return Promise.resolve(datos);
    return fetch(`${RUTA}casos.json`).then((r) => { if (!r.ok) throw new Error('casos ' + r.status); return r.json(); })
      .then((d) => { datos = d; return d; });
  }

  /* ---------- Marco ---------- */
  const $ = (id) => document.getElementById(id);
  const pantalla = () => $('ba-pantalla');

  function armarMarco() {
    const barras = [0, 1, 2, 3, 4, 5].map((i) => `<line x1="${55 + i * 76}" y1="-46" x2="${55 + i * 76}" y2="6" stroke="#8B9895" stroke-width="4"/>`).join('');
    raiz.innerHTML = `
      <div class="ba-barra">
        <span class="ba-marca"><span aria-hidden="true">🛏️</span> Barandas Arriba</span>
        <div class="ba-barra-acciones">
          <span class="ba-dato" id="ba-caso">Caso — de —</span>
          <span class="ba-dato" id="ba-vidas" aria-label="Vidas"></span>
          <span class="ba-dato">⭐ <b id="ba-puntos">0</b> puntos</span>
          <button class="ba-control" type="button" data-ba="sonido" id="ba-sonido" aria-pressed="true">🔊 Sonido</button>
          <button class="ba-control" type="button" data-ba="salir"><span aria-hidden="true">✕</span> Salir</button>
        </div>
      </div>
      <div class="ba-progreso" aria-hidden="true"><div id="ba-relleno"></div></div>
      <div class="ba-baranda" aria-hidden="true">
        <span class="ba-baranda-etq" id="ba-baranda-etq"></span>
        <svg viewBox="0 0 780 140" xmlns="http://www.w3.org/2000/svg" focusable="false">
          <defs>
            <pattern id="ba-piso" width="46" height="46" patternUnits="userSpaceOnUse"><rect width="46" height="46" fill="#9AA6A2"/><rect width="44" height="44" x="1" y="1" fill="#A6B1AD"/></pattern>
            <linearGradient id="ba-pared" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#E4EEEB"/><stop offset="100%" stop-color="#CFDBD7"/></linearGradient>
          </defs>
          <rect x="0" y="0" width="780" height="45" fill="url(#ba-pared)"/>
          <line x1="0" y1="45" x2="780" y2="45" stroke="#B9C4C2" stroke-width="2"/>
          <rect x="0" y="45" width="780" height="65" fill="url(#ba-piso)"/>
          <rect x="0" y="110" width="780" height="30" fill="#5C6360"/>
          <rect x="0" y="108" width="780" height="6" fill="#4A504D"/>
          <rect x="40" y="12" width="9" height="128" rx="2" fill="#8B9895"/>
          <rect x="731" y="12" width="9" height="128" rx="2" fill="#8B9895"/>
          <g id="ba-baranda-grupo" transform="translate(0,102)">
            <rect x="20" y="-8" width="740" height="12" rx="6" fill="#B9C4C2" stroke="#8B9895" stroke-width="1.5"/>
            ${barras}
            <g id="ba-estrellas"></g>
          </g>
        </svg>
      </div>
      <div class="ba-pantalla" id="ba-pantalla"></div>`;
  }

  function pintar(html) {
    pantalla().innerHTML = html;
    const foco = pantalla().querySelector('[data-foco]');
    if (foco) foco.focus({ preventScroll: true });
    raiz.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function pintarMarcador() {
    $('ba-vidas').textContent = '❤️'.repeat(vidas) + '🖤'.repeat(VIDAS - vidas);
    $('ba-vidas').setAttribute('aria-label', vidas + (vidas === 1 ? ' vida' : ' vidas'));
    $('ba-puntos').textContent = puntos;
    const total = datos.casos.length;
    $('ba-relleno').style.width = (registro.length / total * 100) + '%';
    $('ba-caso').textContent = `${NIVELES[nivelDeCaso(Math.min(indice, total - 1))].nombre} · Caso ${Math.min(indice + 1, total)} de ${total}`;
  }

  function pintarBaranda() {
    const total = datos.casos.length;
    const y = 102 - Math.min(barandasSubidas / total, 1) * 96;
    $('ba-baranda-grupo').setAttribute('transform', `translate(0,${y})`);
    $('ba-estrellas').innerHTML = perfectas.map((p, i) => {
      const x = 55 + i * 76 + 38;
      return p ? `<text x="${x}" y="-16" font-size="20" text-anchor="middle" fill="#E8A33D">★</text>`
        : `<text x="${x}" y="-16" font-size="16" text-anchor="middle" fill="#B9C0BE" opacity="0.7">●</text>`;
    }).join('');
    $('ba-baranda-etq').textContent = `Baranda: ${barandasSubidas} / ${total} casos asegurados · ★ ${perfectas.filter(Boolean).length} perfectos`;
  }

  /* ---------- Inicio ---------- */
  function mostrarInicio() {
    indice = 0; vidas = VIDAS; puntos = 0; respuestas = {}; registro = []; barandasSubidas = 0; perfectas = [];
    pintarMarcador(); pintarBaranda();
    pintar(`
      <div class="ba-tarjeta">
        <span class="ba-etiqueta">Prevención de caídas · SLV-AS-545-FO1</span>
        <h2 class="ba-titulo" tabindex="-1" data-foco>Escala de Downton institucional</h2>
        <p class="ba-intro">Resuelve <strong>${datos.casos.length} casos clínicos</strong> en 2 niveles. Tienes <strong>${VIDAS} vidas</strong>.</p>
        <ol class="ba-reglas">
          <li>Lee la viñeta clínica de cada paciente.</li>
          <li>Marca la opción correcta en cada una de las 7 dimensiones (A-G) de la escala.</li>
          <li>Si te equivocas por más de 1 punto en el total, pierdes una vida.</li>
          <li>Verás si corresponde colocar el sticker azul en la manilla y el tablero.</li>
          <li>Selecciona las medidas de prevención correspondientes. Elegir una no indicada también cuesta una vida.</li>
          <li>Cada caso resuelto sube un poco más la baranda.</li>
        </ol>
        <label class="ba-etq-campo" for="ba-rol">Tu rol</label>
        <select class="ba-campo" id="ba-rol">${ROLES.map((r) => `<option${r === rol ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select>
        <p class="ba-nota">Tu rol solo ajusta el texto de «cuidados según tu profesión». Tu resultado se guarda en tu perfil.</p>
        <button class="btn btn-acento ba-ancho" type="button" data-ba="comenzar">Comenzar los casos →</button>
      </div>`);
  }

  function comenzar() {
    const sel = $('ba-rol');
    if (sel && TIPOS[sel.value]) rol = sel.value;
    indice = 0;
    mostrarCaso();
  }

  /* ---------- Caso: escala de Downton ---------- */
  function mostrarCaso() {
    const c = datos.casos[indice];
    seleccion = {};
    subida = false;
    pintarMarcador();
    const criterios = datos.criterios.map((cr) => {
      const entrada = cr.tipo === 'select'
        ? `<select class="ba-campo" data-ba-select="${cr.clave}" aria-label="${esc(cr.titulo)}"><option value="" disabled selected>Selecciona...</option>${cr.opciones.map((o, i) => `<option value="${i}">${esc(o.label)}</option>`).join('')}</select>`
        : `<div class="ba-opciones">${cr.opciones.map((o, i) => `<button class="ba-op" type="button" data-ba-crit="${cr.clave}" data-i="${i}" aria-pressed="false">${esc(o.label)}</button>`).join('')}</div>`;
      return `<div class="ba-crit"><div class="ba-crit-titulo">${cr.letra} · ${esc(cr.titulo)}</div>${entrada}</div>`;
    }).join('');
    pintar(`
      <span class="ba-chip">${esc(c.servicio)}</span>
      <div class="ba-tarjeta">
        <div class="ba-vineta">
          ${c.personaje ? `<img class="ba-paciente" src="${RUTA}img/${esc(c.personaje)}.webp" alt="" width="130" height="185">` : ''}
          <div>
            <span class="ba-etiqueta">${esc(c.ficha)}</span>
            <p class="ba-texto-vineta" tabindex="-1" data-foco>${esc(c.vineta)}</p>
          </div>
        </div>
      </div>
      <div class="ba-tarjeta">
        <h3 class="ba-pregunta">Calcula la Escala de Downton</h3>
        <p class="ba-ayuda">Selecciona la opción que corresponde al paciente en cada dimensión.</p>
        ${criterios}
        <div class="ba-contador" id="ba-contador" aria-live="polite"></div>
        <button class="btn btn-acento ba-ancho" id="ba-confirmar" type="button" data-ba="confirmar" disabled>Confirmar puntaje</button>
      </div>`);
    pintarContadorEscala();
  }

  const totalMarcado = () => datos.criterios.reduce((s, cr) => s + (seleccion[cr.clave] !== undefined ? cr.opciones[seleccion[cr.clave]].value : 0), 0);

  function pintarContadorEscala() {
    const n = Object.keys(seleccion).length;
    $('ba-contador').textContent = `${n}/7 dimensiones respondidas${n === 7 ? ' · Puntaje seleccionado: ' + totalMarcado() : ''}`;
    $('ba-confirmar').disabled = n < 7;
  }

  function marcarCriterio(clave, i) {
    seleccion[clave] = i;
    raiz.querySelectorAll(`[data-ba-crit="${clave}"]`).forEach((b) => {
      const on = Number(b.dataset.i) === i;
      b.classList.toggle('is-sel', on);
      b.setAttribute('aria-pressed', String(on));
    });
    pintarContadorEscala();
  }

  function confirmarEscala() {
    if (Object.keys(seleccion).length < 7) return;
    const c = datos.casos[indice];
    const marcado = totalMarcado();
    const dif = Math.abs(c.total - marcado);
    const ok = dif <= 1;
    const ganados = dif === 0 ? PUNTOS_ESCALA_EXACTA : dif === 1 ? PUNTOS_ESCALA_CERCA : 0;
    puntos += ganados;
    if (!ok) vidas--;
    respuestas[`${indice + 1}-escala`] = marcado;
    const detalle = datos.criterios.map((cr) => {
      const mia = cr.opciones[seleccion[cr.clave]];
      const buena = cr.opciones[c.correcta[cr.clave]];
      return { letra: cr.letra, titulo: cr.titulo, mia: mia.label, buena: buena.label, bien: seleccion[cr.clave] === c.correcta[cr.clave] };
    });
    ultimaEscala = { marcado, correcto: c.total, dif, ok, ganados, nivel: c.nivel, detalle };
    registro.push({ escalaOk: ok, medidasOk: false, puntos: ganados, nivel: nivelDeCaso(indice) });
    sonido(ok);
    pintarMarcador();
    mostrarRetroEscala();
  }

  const PILDORA = { alto: ['ba-riesgo-alto', 'Alto'], medio: ['ba-riesgo-medio', 'Medio'], bajo: ['ba-riesgo-bajo', 'Bajo'] };

  function filaSticker(nivel) {
    const activo = nivel === 'alto';
    const nota = activo
      ? '<div class="ba-sticker-nota"><span class="ba-punto"></span><div>Riesgo alto (≥3 puntos u override institucional): coloca el sticker azul en la manilla de identificación y en el tablero de la habitación, según SLV-AS-545-FO1.</div></div>'
      : nivel === 'medio'
        ? '<div class="ba-sticker-nota is-medio"><span class="ba-punto"></span><div>Riesgo medio (2 puntos): <b>no</b> requiere identificación con sticker en la manilla ni el tablero. Reevalúa el riesgo si hay cambios en el estado clínico del paciente.</div></div>'
        : '';
    return `
      <div class="ba-stickers${activo ? '' : ' is-apagado'}">
        <figure><img src="${RUTA}img/manilla.webp" alt="Manilla de identificación" width="420" height="186" loading="lazy"><figcaption>Manilla de identificación</figcaption></figure>
        <figure><img src="${RUTA}img/tablero.webp" alt="Tablero de la habitación" width="480" height="359" loading="lazy"><figcaption>Tablero de la habitación</figcaption></figure>
      </div>${nota}`;
  }

  function mostrarRetroEscala() {
    const r = ultimaEscala;
    const [claseRiesgo, etqRiesgo] = PILDORA[r.nivel];
    const respuestasHtml = r.dif > 0 ? `
      <div class="ba-revela">
        <span class="ba-etiqueta">Así se calculaba este caso</span>
        ${r.detalle.map((d) => `
          <div class="ba-fila${d.bien ? '' : ' is-mala'}">
            <span class="ba-letra">${d.letra}</span>
            <div><div class="ba-fila-titulo">${esc(d.titulo)}</div>
              ${d.bien ? `<div class="ba-fila-bien">✓ ${esc(d.buena)}</div>` : `<div class="ba-fila-tuya">Marcaste: ${esc(d.mia)}</div><div class="ba-fila-bien">Correcto: ${esc(d.buena)}</div>`}
            </div>
          </div>`).join('')}
      </div>` : '';
    const mensaje = r.dif === 0 ? `Calculaste el puntaje correctamente. +${r.ganados} pts.`
      : r.dif === 1 ? `Tu cálculo estuvo cerca. Revisa abajo la dimensión que se te pudo pasar. +${r.ganados} pts.`
        : 'Tu cálculo se aleja del puntaje real. Perdiste una vida: revisa abajo la respuesta correcta de cada dimensión.';
    pintar(`
      <div class="ba-tarjeta">
        <div class="ba-retro${r.ok ? '' : ' is-error'}" aria-live="polite">
          <span class="ba-etiqueta">${r.dif === 0 ? 'Puntaje exacto' : r.dif === 1 ? 'Puntaje aceptable, con margen' : 'Puntaje incorrecto'}</span>
          <div class="ba-comparar">
            <div><small>Tú marcaste</small><strong class="${r.dif > 0 ? 'is-mal' : ''}">${r.marcado} pts</strong></div>
            <span aria-hidden="true">→</span>
            <div><small>Puntaje correcto</small><strong class="is-bien">${r.correcto} pts</strong></div>
          </div>
          <span class="ba-riesgo ${claseRiesgo}">Riesgo ${etqRiesgo}</span>
          <p>${mensaje}</p>
        </div>
        ${respuestasHtml}
        ${filaSticker(r.nivel)}
        <button class="btn btn-acento ba-ancho ba-siguiente" type="button" data-ba="${vidas === 0 ? 'resultado' : 'medidas'}" data-foco>${vidas === 0 ? 'Ver resultado' : 'Definir medidas de prevención →'}</button>
      </div>`);
  }

  /* ---------- Medidas de prevención ---------- */
  // Mismas reglas del original: alto = sticker + 3 de las 5 de nivel alto + 1 universal; medio = 2 universales + reevalúa;
  // bajo = las 3 universales. A eso se suman 4 distractores y todo se baraja. Cada medida conserva su id (lo que se envía).
  function armarMedidas(nivel) {
    const m = datos.medidas;
    const por = (tier) => Object.keys(m.pool).filter((k) => m.pool[k].nivel === tier);
    const item = (id) => ({ id, texto: m.pool[id].texto, correcta: true });
    let buenas;
    if (nivel === 'alto') {
      buenas = [{ id: 'sticker', texto: m.sticker, correcta: true }]
        .concat(barajar(por('alto')).slice(0, 3).map(item), barajar(por('universal')).slice(0, 1).map(item));
    } else if (nivel === 'medio') {
      buenas = barajar(por('universal')).slice(0, 2).map(item).concat([item('reevalua')]);
    } else {
      buenas = por('universal').map(item);
    }
    const malas = barajar(m.distractores.filter((d) => nivel === 'alto' || !d.soloAlto)).slice(0, 4)
      .map((d) => ({ id: d.id, texto: d.texto, correcta: false }));
    return barajar(buenas.concat(malas));
  }

  function mostrarMedidas() {
    const c = datos.casos[indice];
    medidas = armarMedidas(c.nivel);
    elegidas = [];
    const [claseRiesgo, etqRiesgo] = PILDORA[c.nivel];
    const cuidado = datos.cuidado[TIPOS[rol]][c.nivel];
    pintar(`
      <div class="ba-tarjeta">
        <span class="ba-riesgo ${claseRiesgo}">Riesgo ${etqRiesgo}</span>
        <h3 class="ba-pregunta" tabindex="-1" data-foco>¿Qué medidas aplicas para este paciente?</h3>
        <p class="ba-ayuda">Selecciona todas las que correspondan.</p>
        <div class="ba-lista">${medidas.map((o, i) => `
          <button class="ba-medida" type="button" data-ba-medida="${i}" aria-pressed="false"><span class="ba-marca-caja" aria-hidden="true"></span><span>${esc(o.texto)}</span></button>`).join('')}
        </div>
        <button class="btn btn-acento ba-ancho" type="button" data-ba="confirmar-medidas">Confirmar medidas</button>
      </div>
      <div class="ba-tarjeta">
        <span class="ba-riesgo ${claseRiesgo}">Plan del caso</span>
        <h3 class="ba-pregunta">Órdenes médicas simuladas</h3>
        <p class="ba-ayuda">Material educativo: las órdenes son simuladas para este ejercicio y no sustituyen una orden clínica real.</p>
        <ul class="ba-vinetas">${c.ordenes.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>
        <h3 class="ba-pregunta">Nivel de cuidados según tu profesión</h3>
        <ul class="ba-vinetas">${cuidado.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>
      </div>`);
  }

  function alternarMedida(i) {
    const pos = elegidas.indexOf(i);
    if (pos === -1) elegidas.push(i); else elegidas.splice(pos, 1);
    const b = raiz.querySelector(`[data-ba-medida="${i}"]`);
    b.classList.toggle('is-sel', pos === -1);
    b.setAttribute('aria-pressed', String(pos === -1));
  }

  function confirmarMedidas() {
    let buenas = 0, malas = 0, omitidas = 0;
    medidas.forEach((o, i) => {
      const marcada = elegidas.includes(i);
      if (o.correcta && marcada) buenas++;
      if (!o.correcta && marcada) malas++;
      if (o.correcta && !marcada) omitidas++;
    });
    const ganados = Math.max(buenas * PUNTOS_MEDIDA - malas * 4, 0);
    puntos += ganados;
    if (malas > 0) vidas--;
    respuestas[`${indice + 1}-medidas`] = elegidas.map((i) => medidas[i].id);
    const reg = registro[registro.length - 1];
    reg.puntos += ganados;
    reg.medidasOk = malas === 0 && omitidas === 0;
    sonido(malas === 0 && omitidas === 0);
    pintarMarcador();
    mostrarRetroMedidas({ buenas, malas, omitidas, ganados });
  }

  function mostrarRetroMedidas(r) {
    const perfecta = r.malas === 0 && r.omitidas === 0;
    const items = medidas.map((o, i) => {
      const marcada = elegidas.includes(i);
      const [clase, etq] = o.correcta && marcada ? ['is-bien', '✓ Correcta'] : o.correcta ? ['is-omitida', 'Se pasó por alto'] : marcada ? ['is-mala', '✕ No indicada'] : ['', ''];
      return `<div class="ba-medida-retro ${clase}"><span>${esc(o.texto)}</span>${etq ? `<b>${etq}</b>` : ''}</div>`;
    }).join('');
    const mensaje = perfecta ? 'Elegiste exactamente las medidas correctas. Excelente juicio clínico.'
      : r.malas > 0 ? 'Marcaste una o más medidas que no son seguras para este paciente. Perdiste una vida.'
        : 'Bien, aunque se te pasaron algunas medidas importantes para este caso.';
    pintar(`
      <div class="ba-tarjeta">
        <div class="ba-retro${r.malas > 0 ? ' is-error' : ''} ba-retro-mascota" aria-live="polite">
          <img src="${RUTA}img/${r.malas > 0 ? 'mascota-cruzada' : 'mascota-celebra'}.webp" alt="" width="56" height="56">
          <div><span class="ba-etiqueta">Resultado de las medidas</span><p>${mensaje} +${r.ganados} pts.</p></div>
        </div>
        <div class="ba-lista" id="ba-lista-retro">${items}</div>
        <div id="ba-palanca-zona">${vidas === 0 ? '' : `
          <button type="button" class="ba-palanca" data-ba="subir" data-foco aria-label="Subir la baranda">
            <svg viewBox="0 0 320 90" aria-hidden="true" focusable="false"><rect x="10" y="55" width="300" height="10" rx="5" fill="#B9C4C2" stroke="#8B9895" stroke-width="1.5"/>${[30, 90, 150, 210, 270].map((x) => `<rect x="${x}" y="8" width="9" height="55" rx="2" fill="#8B9895"/>`).join('')}<path d="M160 30 L150 42 L170 42 Z" fill="#2D6A4F"/></svg>
            <span>Toca para subir la baranda</span>
          </button>`}
        </div>
        ${vidas === 0 ? '<button class="btn btn-acento ba-ancho ba-siguiente" type="button" data-ba="resultado" data-foco>Ver resultado</button>' : ''}
      </div>`);
  }

  function subirBaranda() {
    if (subida) return;
    subida = true;
    const reg = registro[registro.length - 1];
    barandasSubidas++;
    perfectas.push(reg.escalaOk);
    pintarBaranda();
    sonido(true);
    const ultimo = indice === datos.casos.length - 1;
    const nivelCompleto = finDeNivel(indice) && !ultimo ? `<p class="ba-nivel-listo">🎉 ¡${esc(NIVELES[nivelDeCaso(indice)].nombre)} completado!</p>` : '';
    $('ba-palanca-zona').innerHTML = `
      <div class="ba-asegurada"><span aria-hidden="true">✓</span> Baranda asegurada para este paciente</div>${nivelCompleto}
      <button class="btn btn-acento ba-ancho ba-siguiente" type="button" data-ba="${ultimo ? 'resultado' : 'siguiente'}" data-foco>${ultimo ? 'Ver resultado final →' : 'Siguiente caso →'}</button>`;
    const foco = $('ba-palanca-zona').querySelector('[data-foco]');
    if (foco) foco.focus({ preventScroll: true });
  }

  function siguiente() {
    indice++;
    mostrarCaso();
  }

  /* ---------- Resultado ---------- */
  // Misma cuenta que hace el servidor: por caso, 1 punto si el total de la escala quedó a ≤1 de la correcta y 1 si las medidas
  // marcadas son exactamente las correctas. Los casos que no se alcanzaron a responder cuentan 0.
  function notaLocal() {
    const nota = registro.reduce((s, r) => s + (r.escalaOk ? 1 : 0) + (r.medidasOk ? 1 : 0), 0);
    return { nota, total: datos.casos.length * 2 };
  }

  function mostrarResultado() {
    const r = notaLocal();
    const sinVidas = vidas === 0;
    const niveles = NIVELES.map((n, k) => {
      const pts = registro.filter((x) => x.nivel === k).reduce((s, x) => s + x.puntos, 0);
      const hechos = registro.filter((x) => x.nivel === k).length;
      const max = datos.casos.filter((c, i) => nivelDeCaso(i) === k).reduce((m, c) => m + maxCaso(c), 0);
      return `<div class="ba-nivel-fila"><div><strong>${esc(n.nombre)}</strong><small>${hechos} de ${n.casos} casos</small></div><span><b>${pts}</b> / ${max} pts</span></div>`;
    }).join('');
    pintar(`
      <div class="ba-tarjeta ba-centro">
        <span class="ba-etiqueta">${sinVidas ? 'Intento terminado' : 'Actividad completada'}</span>
        <div class="ba-medalla" aria-hidden="true">${sinVidas ? '📘' : '🏆'}</div>
        <h2 class="ba-titulo" tabindex="-1" data-foco>${sinVidas ? 'Se agotaron las vidas' : '¡Completaste los 5 casos!'}</h2>
        <div class="ba-grande">${r.nota} / ${r.total}</div>
        <p>Puntaje del juego: <strong>${puntos} pts</strong> de ${datos.casos.reduce((m, c) => m + maxCaso(c), 0)}.${sinVidas
          ? ' En un paciente real, estos errores pueden significar una caída evitable. Revisa la Escala de Downton institucional y las medidas de prevención, y vuelve a intentarlo.'
          : ' Actividad educativa de Seguridad del Paciente: no constituye certificación de competencia clínica.'}</p>
        <p class="ba-estado" id="ba-estado" aria-live="polite">📤 Guardando tu resultado…</p>
      </div>
      <div class="ba-tarjeta"><h3 class="ba-pregunta">Puntos por nivel</h3>${niveles}</div>
      <div class="ba-acciones">
        <button class="btn btn-acento" type="button" data-ba="reiniciar">🔄 Nuevo intento</button>
        <button class="btn btn-outline" type="button" data-ba="salir">Volver a Simula</button>
      </div>`);
    pintarMarcador();
    sonido(!sinVidas);
    guardar(r);
  }

  // Un intento por partida: el servidor califica con lo marcado en cada caso y fija el máximo (10).
  function guardar(r) {
    const estado = $('ba-estado');
    if (!window.SusanaProgreso) { estado.textContent = ''; return; }
    window.SusanaProgreso.enviar('simula', 'barandas-arriba', [{
      actividad: 'downton', puntaje: r.nota, max: r.total, respuestas
    }]).then(() => { const e = $('ba-estado'); if (e) { e.textContent = '✅ Resultado registrado en tu perfil'; e.classList.add('is-ok'); } });
  }

  /* ---------- Apertura, cierre e historial ---------- */
  function abrirJuego(boton) {
    ultimoBotonAbrir = boton;
    cargarDatos().then(() => {
      armarMarco();
      catalogo.hidden = true;
      raiz.hidden = false;
      abierto = true;
      mostrarInicio();
      if (location.hash !== HASH_JUEGO) {
        abiertoConEntrada = true;
        location.hash = HASH_JUEGO;
      }
    }).catch(() => {
      armarMarco();
      catalogo.hidden = true;
      raiz.hidden = false;
      abierto = true;
      pantalla().innerHTML = '<p class="ba-error">No se pudieron cargar los casos. Intenta de nuevo más tarde.</p>';
    });
  }

  function salirJuego() {
    if (abierto && abiertoConEntrada) history.back();   // el hashchange resultante cierra el juego
    else {
      if (location.hash === HASH_JUEGO) location.replace('#simula');
      cerrarJuego();
    }
  }

  function cerrarJuego() {
    abiertoConEntrada = false;
    if (!abierto) return;
    abierto = false;
    raiz.hidden = true;
    raiz.replaceChildren();
    catalogo.hidden = false;
    if (ultimoBotonAbrir && vista && !vista.hidden) ultimoBotonAbrir.focus();
  }

  // Atrás desde el juego (a #simula) lo cierra; una entrada vieja a #simula/barandas-arriba sin juego abierto se normaliza.
  window.addEventListener('hashchange', () => {
    if (!abierto) { if (location.hash === HASH_JUEGO) location.replace('#simula'); return; }
    if (location.hash === '#simula') cerrarJuego();
    else if (location.hash.split('/')[0] !== '#simula') cerrarJuego();   // a otra sección: se cierra (no hay partida que reanudar)
  });
  if (location.hash === HASH_JUEGO) location.replace('#simula');

  /* ---------- Eventos ---------- */
  const ACCIONES = {
    comenzar, confirmar: confirmarEscala, medidas: mostrarMedidas, 'confirmar-medidas': confirmarMedidas,
    subir: subirBaranda, siguiente, resultado: mostrarResultado, reiniciar: mostrarInicio, salir: salirJuego,
    sonido: (boton) => {
      sonidoActivo = !sonidoActivo;
      boton.setAttribute('aria-pressed', String(sonidoActivo));
      boton.textContent = sonidoActivo ? '🔊 Sonido' : '🔇 Sonido';
    }
  };

  raiz.addEventListener('click', (ev) => {
    const boton = ev.target.closest('[data-ba]');
    if (boton) { if (!boton.disabled && ACCIONES[boton.dataset.ba]) ACCIONES[boton.dataset.ba](boton); return; }
    const crit = ev.target.closest('[data-ba-crit]');
    if (crit) { marcarCriterio(crit.dataset.baCrit, Number(crit.dataset.i)); return; }
    const medida = ev.target.closest('[data-ba-medida]');
    if (medida) alternarMedida(Number(medida.dataset.baMedida));
  });
  raiz.addEventListener('change', (ev) => {
    const sel = ev.target.closest('[data-ba-select]');
    if (sel && sel.value !== '') marcarCriterio(sel.dataset.baSelect, Number(sel.value));
  });

  botonesAbrir.forEach((boton) => boton.addEventListener('click', () => abrirJuego(boton)));
})();
