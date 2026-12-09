(function(){
  var sp=document.getElementById('splash'); sp.classList.add('show');
  var t0=Date.now(), listo=false;
  function ocultar(){ if(listo) return; listo=true; sp.classList.remove('show'); setTimeout(function(){ sp.remove(); },500); }
  function alCargar(){ setTimeout(ocultar, Math.max(0,1200-(Date.now()-t0))); }
  if(document.readyState==='complete') alCargar(); else window.addEventListener('load',alCargar);
  setTimeout(ocultar,8000);
})();
