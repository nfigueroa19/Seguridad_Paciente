/* Pantalla de ingreso en dos pasos. El Worker ya redirige al aplicativo si hay sesión válida.
   Paso 1: se escribe la cédula o el usuario (no tiene que ser numérico: admin y editor siguen entrando igual)
           y /api/verificar responde si ya tiene cuenta o si está en la lista del personal sin cuenta.
   Paso 2: con cuenta → pide la clave (/api/login). Sin cuenta → pide el grupo y una clave nueva (/api/registro). */
(() => {
  'use strict';
  const f = document.getElementById('f-login');
  const errorEl = document.getElementById('error');
  const entrar = document.getElementById('entrar');
  const usuarioEl = document.getElementById('usuario');
  const clave = document.getElementById('clave');
  const verClave = document.getElementById('ver-clave');
  const persona = document.getElementById('persona');
  const campoGrupo = document.getElementById('campo-grupo');
  const campoClave = document.getElementById('campo-clave');
  const grupoEl = document.getElementById('grupo');
  const subtitulo = document.getElementById('subtitulo');
  const notaClave = document.getElementById('nota-clave');

  let paso = 'usuario';      // 'usuario' | 'clave' | 'registro'
  let claveMin = 10;

  function mostrarError(texto, campo) {
    errorEl.textContent = texto;
    errorEl.hidden = false;
    f.querySelectorAll('.entrada').forEach((e) => e.classList.remove('invalida'));
    if (campo) campo.closest('.entrada').classList.add('invalida');
  }

  function ocultarVerClave() {
    clave.type = 'password';
    verClave.textContent = 'Ver';
    verClave.setAttribute('aria-pressed', 'false');
    verClave.setAttribute('aria-label', 'Mostrar la clave');
  }

  verClave.addEventListener('click', () => {
    const visible = clave.type === 'text';
    clave.type = visible ? 'password' : 'text';
    verClave.textContent = visible ? 'Ver' : 'Ocultar';
    verClave.setAttribute('aria-pressed', String(!visible));
    verClave.setAttribute('aria-label', visible ? 'Mostrar la clave' : 'Ocultar la clave');
  });

  function volverAlUsuario() {
    paso = 'usuario';
    usuarioEl.readOnly = false;
    persona.hidden = campoGrupo.hidden = campoClave.hidden = notaClave.hidden = true;
    clave.value = '';
    ocultarVerClave();
    errorEl.hidden = true;
    subtitulo.textContent = 'Escribe tu usuario para continuar.';
    entrar.textContent = 'Continuar';
    usuarioEl.focus();
    usuarioEl.select();
  }
  document.getElementById('cambiar').addEventListener('click', volverAlUsuario);

  function pasoClave(d) {
    paso = d.estado === 'nuevo' ? 'registro' : 'clave';
    usuarioEl.readOnly = true;
    document.getElementById('persona-nombre').textContent = d.nombre || 'Usuario ' + usuarioEl.value.trim();
    document.getElementById('persona-proceso').textContent = d.proceso || '';
    document.getElementById('persona-proceso').hidden = !d.proceso;
    persona.hidden = false;
    campoClave.hidden = false;
    if (paso === 'registro') {
      claveMin = d.clave_min || claveMin;
      grupoEl.replaceChildren(new Option('Elige tu perfil…', ''), ...d.grupos.map((g) => new Option(g.nombre, String(g.id))));
      campoGrupo.hidden = false;
      document.getElementById('etiqueta-clave').textContent = 'Crea tu clave';
      clave.autocomplete = 'new-password';
      notaClave.textContent = 'Mínimo ' + claveMin + ' caracteres. La usarás cada vez que ingreses.';
      notaClave.hidden = false;
      subtitulo.textContent = 'Es tu primera vez: elige tu perfil y crea una clave.';
      entrar.textContent = 'Crear cuenta y entrar';
      grupoEl.focus();
    } else {
      campoGrupo.hidden = true;
      document.getElementById('etiqueta-clave').textContent = 'Clave';
      clave.autocomplete = 'current-password';
      notaClave.hidden = true;
      subtitulo.textContent = 'Escribe tu clave para ingresar.';
      entrar.textContent = 'Entrar';
      clave.focus();
    }
  }

  async function pedir(ruta, cuerpo) {
    const r = await fetch(ruta, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(cuerpo),
      credentials: 'same-origin',
    });
    let d = null;
    try { d = await r.json(); } catch { /* sin cuerpo */ }
    if (!r.ok) throw new Error((d && d.error) || 'No se pudo completar la solicitud (error ' + r.status + ').');
    return d;
  }

  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorEl.hidden = true;
    const usuario = usuarioEl.value.trim();
    if (!usuario) return mostrarError('Escribe tu usuario.', usuarioEl);

    if (paso === 'registro') {
      if (!grupoEl.value) return mostrarError('Elige tu perfil.', grupoEl);
      if (clave.value.length < claveMin) return mostrarError('La clave debe tener al menos ' + claveMin + ' caracteres.', clave);
    } else if (paso === 'clave' && !clave.value) {
      return mostrarError('Escribe tu clave.', clave);
    }

    const textoBoton = entrar.textContent;
    entrar.disabled = true;
    entrar.textContent = 'Verificando…';
    try {
      if (paso === 'usuario') {
        pasoClave(await pedir('/api/verificar', { usuario }));
        entrar.disabled = false;
        return;
      }
      if (paso === 'registro') await pedir('/api/registro', { cedula: usuario, clave: clave.value, grupo_id: Number(grupoEl.value) });
      else await pedir('/api/login', { usuario, clave: clave.value });
      location.replace('/');
    } catch (e) {
      if (paso === 'usuario') {
        mostrarError(e.message, usuarioEl);
        usuarioEl.focus();
      } else {
        clave.value = '';
        mostrarError(e.message, clave);
        clave.focus();
      }
      entrar.disabled = false;
      entrar.textContent = textoBoton;
      return;
    }
  });
})();
