/* Pantalla de carga: se muestra desde el primer momento y se retira cuando se cumplen las tres condiciones:
   1) la página terminó de cargar (evento load),
   2) llegaron los datos de arranque (/api/inicio, que pide arranque.js; se da por terminada si falla, para no esperar de más),
   3) pasaron al menos MIN_MS desde que apareció (para que se alcance a leer).
   Tope de MAX_MS por si algo se cuelga: así nunca deja la app bloqueada. */
(function(){
  var MIN_MS=2000, MAX_MS=8000;
  var sp=document.getElementById('splash'); sp.classList.add('show');
  var t0=Date.now(), listo=false;
  function ocultar(){ if(listo) return; listo=true; document.dispatchEvent(new Event('splash:ocultando')); sp.classList.remove('show'); setTimeout(function(){ sp.remove(); },500); }
  function hayDatos(){
    var a=window.SusanaArranque;
    if(!a||typeof a.tomar!=='function') return Promise.resolve();
    return a.tomar('yo').then(function(){},function(){}).then(function(){
      // Si hay que mostrar el video introductorio, se espera a saberlo (máx. 2,5 s) para abrirlo justo al retirarse el splash.
      var ay=window.SusanaAyuda;
      return ay&&ay.listo ? Promise.race([ay.listo,new Promise(function(r){ setTimeout(r,2500); })]) : undefined;
    });
  }
  function alCargar(){
    hayDatos().then(function(){ setTimeout(ocultar, Math.max(0,MIN_MS-(Date.now()-t0))); });
  }
  if(document.readyState==='complete') alCargar(); else window.addEventListener('load',alCargar);
  setTimeout(ocultar,MAX_MS);
})();
