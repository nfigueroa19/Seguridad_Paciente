/* =====================================================================
   ARRANQUE — una sola petición al abrir la aplicación (/api/inicio) en lugar de tres
   (/api/yo, /api/contenido y /api/progreso). Se carga primero; los demás scripts toman su parte con
   window.SusanaArranque.tomar('yo' | 'contenido' | 'progreso'), que devuelve una promesa con los datos
   o null si no se puede usar (falló, pasaron más de 15 s o ya no es el arranque): en ese caso cada script
   pide lo suyo como antes, así que la app sigue funcionando igual.
   Aislado: IIFE, un solo global.
   ===================================================================== */
(function () {
  'use strict';
  var VIGENCIA_MS = 15000;
  var t0 = Date.now();
  var inicio = fetch('/api/inicio', { credentials: 'same-origin', cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; });

  window.SusanaArranque = {
    tomar: function (clave) {
      if (Date.now() - t0 > VIGENCIA_MS) return Promise.resolve(null);
      return inicio.then(function (d) { return d && d[clave] !== undefined ? d[clave] : null; });
    }
  };
})();
