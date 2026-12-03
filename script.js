// MI NEGOCIO PRO - script.js FINAL (listo para pegar)
var SUPABASE_URL = 'https://mzfepqgzegiebzonrlti.supabase.co';
var SUPABASE_KEY = 'sb_publishable_jTG-oZoriKpP2sqhVpeB1g_sg7MC7mv';
var supabase = null;
var supabaseOK = false;

var carrito = [], inventarioDB = [], tasaBCV = 0, clienteActual = null, modoDemo = false;
var IVA = 0.16;

function dinero(n){ n = Number(n); if(!isFinite(n)) return 0; return Math.round((n+1e-10)*100)/100; }
function conv(p, o, d){ p=Number(p)||0; if(o===d) return dinero(p); if(!tasaBCV) return dinero(p); return o==='USD'? dinero(p*tasaBCV): dinero(p/tasaBCV); }
function esc(s){ if(s==null) return ''; var d=document.createElement('div'); d.appendChild(document.createTextNode(String(s))); return d.innerHTML; }
function $(s){ try{return document.querySelector(s);}catch(e){return null;} }

function toast(msg, tipo){
  try {
    var t=$('#toast'), m=$('#toast-msg'), ic=$('#toast-icon'); if(!t||!m) return;
    m.textContent = msg;
    if(ic) ic.className = (tipo==='error') ? 'fas fa-circle-exclamation text-rose-400 text-xl' : (tipo==='success') ? 'fas fa-circle-check text-emerald-400 text-xl' : 'fas fa-info-circle text-brand-500 text-xl';
    t.classList.remove('hidden'); t.classList.add('flex');
    setTimeout(function(){ t.classList.add('hidden'); t.classList.remove('flex'); }, 3500);
  } catch(e){}
}

function quitarSplash(){ try { var s=$('#splash-screen'); if(s){ s.style.opacity='0'; setTimeout(function(){ try{s.remove();}catch(e){} }, 700); } } catch(e){} }
function mostrarLogin(){ try { var l=$('#screen-login'); if(l){ l.classList.remove('hidden'); l.classList.add('flex'); } } catch(e){} }

function initSupabase(intento){
  intento = intento || 0;
  try {
    if (window.supabase && window.supabase.createClient) {
      supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
      supabaseOK = true;
      console.log('%c[MNP] Supabase: conectado', 'color:#10b981;font-weight:bold');
      return true;
    } else if (intento < 15) {
      setTimeout(function(){ initSupabase(intento+1); }, 400);
      return false;
    } else {
      console.warn('[MNP] Supabase: libreria no cargo o clave invalida');
      return false;
    }
  } catch(e){ console.warn('[MNP] Supabase error:', e); return false; }
}

async function obtenerTasa(){
  try {
    var hoy = new Date().toISOString().split('T')[0];
    if (supabaseOK) {
      try { var r = await supabase.from('tasas_cambio').select('tasa_bcv').eq('fecha', hoy).single(); if (r.data && r.data.tasa_bcv) tasaBCV = Number(r.data.tasa_bcv); } catch(e){}
    }
    if (!tasaBCV) {
      try { var f = await fetch('https://pydolarve.org/api/v1/dollar?page=bcv'); var j = await f.json(); if (j && j.monitors && j.monitors.usd) tasaBCV = parseFloat(j.monitors.usd.price); } catch(e){}
    }
    var bt = $('#badge-tasa');
    if (bt) bt.innerText = tasaBCV > 0 ? ('TASA BCV: 1 USD = ' + tasaBCV.toFixed(2) + ' Bs') : 'SIN TASA BCV';
  } catch(e){ var bt2=$('#badge-tasa'); if(bt2) bt2.innerText='SIN TASA BCV'; }
}

async function cargarInventario(){
  try {
    if (supabaseOK && !modoDemo) {
      var r = await supabase.from('productos').select('*').order('nombre');
      if (r.data) inventarioDB = r.data;
    }
    renderCarrito(); renderInventario();
  } catch(e){ console.warn('inventario', e); }
}

async function cargarDashboard(){
  try {
    if (supabaseOK && !modoDemo) {
      var hoy = new Date().toISOString().split('T')[0];
      var r = await supabase.from('movimientos').select('tipo,cantidad,producto_id,productos(precio_venta,moneda_base)').gte('fecha', hoy+'T00:00:00').lte('fecha', hoy+'T23:59:59');
      var uv=0, iu=0, um=0;
      (r.data||[]).forEach(function(m){ var pUSD = m.productos ? conv(m.productos.precio_venta, m.productos.moneda_base, 'USD') : 0; if(m.tipo==='VENTA'){ uv+=m.cantidad; iu=dinero(iu+pUSD*m.cantidad);} if(m.tipo==='SALIDA_MERMA') um+=m.cantidad; });
      var e1=$('#dash-ventas-hoy'); if(e1) e1.innerText=uv+' uds';
      var e2=$('#dash-ingresos-hoy'); if(e2) e2.innerText='$'+iu.toFixed(2);
      var e3=$('#dash-mermas-hoy'); if(e3) e3.innerText=um;
    }
    var vi=0; inventarioDB.forEach(function(p){ vi=dinero(vi+conv(p.precio_venta,p.moneda_base,'USD')*p.cantidad_total); });
    var e4=$('#dash-valor-inventario'); if(e4) e4.innerText='$'+vi.toFixed(2);
    var e5=$('#dash-total-productos'); if(e5) e5.innerText=inventarioDB.length;
  } catch(e){ console.warn('dashboard', e); }
}

function renderCarrito(){
  try {
    var tb = $('#tabla-carrito'); if(!tb) return;
    var totUSD = 0;
    if (carrito.length === 0){
      tb.innerHTML = '<tr><td colspan="3" style="text-align:center;padding:30px;color:#94a3b8">Carrito vacio. Escribe un codigo y presiona ENTER.</td></tr>';
    } else {
      var html='';
      for(var i=0;i<carrito.length;i++){
        var it=carrito[i]; var sub=dinero(it.precio_venta*it.cantidad); totUSD+=conv(sub,it.moneda_base,'USD');
        var sim=it.moneda_base==='USD'?'$':'Bs.';
        html+='<tr class="border-b border-slate-50 dark:border-slate-800"><td class="p-3 font-bold">'+esc(it.nombre)+'</td>'+
          '<td class="p-3 text-center"><button onclick="cambiar(\''+esc(it.id)+'\',-1)" class="px-3 text-rose-500 font-bold">-</button> <b class="text-brand-600">'+it.cantidad+'</b> <button onclick="cambiar(\''+esc(it.id)+'\',1)" class="px-3 text-emerald-500 font-bold">+</button></td>'+
          '<td class="p-3 text-right font-black text-brand-600">'+sim+sub.toFixed(2)+'</td></tr>';
      }
      tb.innerHTML=html;
    }
    totUSD=dinero(totUSD); var totIVA=dinero(totUSD*(1+IVA));
    var tg=$('#total-general');
    if(tg) tg.innerHTML='<span class="text-emerald-400">$'+totIVA.toFixed(2)+'</span><br><span class="text-amber-400 text-base font-bold">Bs. '+dinero(totIVA*(tasaBCV||1)).toFixed(2)+'</span>';
  } catch(e){ console.warn('carrito', e); }
}

function agregar(id){
  try {
    var p=null; for(var i=0;i<inventarioDB.length;i++){ if(inventarioDB[i].id===id){ p=inventarioDB[i]; break; } }
    if(!p) return toast('Producto no encontrado','error');
    if(p.cantidad_total<=0) return toast('Sin stock','error');
    var it=null; for(var j=0;j<carrito.length;j++){ if(carrito[j].id===id){ it=carrito[j]; break; } }
    if(it){ if(it.cantidad>=p.cantidad_total) return toast('Limite de stock','error'); it.cantidad++; }
    else carrito.push({ id:p.id, nombre:p.nombre, precio_venta:p.precio_venta, moneda_base:p.moneda_base, cantidad:1 });
    renderCarrito(); toast(p.nombre+' agregado','success');
  } catch(e){ toast('Error','error'); }
}
function cambiar(id, d){
  try {
    var it=null,p=null; for(var i=0;i<carrito.length;i++){ if(carrito[i].id===id){ it=carrito[i]; break; } } for(var j=0;j<inventarioDB.length;j++){ if(inventarioDB[j].id===id){ p=inventarioDB[j]; break; } }
    if(!it) return; it.cantidad+=d;
    if(it.cantidad<=0) carrito=carrito.filter(function(x){ return x.id!==id; });
    else if(p && it.cantidad>p.cantidad_total){ it.cantidad=p.cantidad_total; toast('Limite de stock','error'); }
    renderCarrito();
  } catch(e){}
}

function renderInventario(){
  try {
    var l=$('#lista-productos'); if(!l) return;
    if(inventarioDB.length===0){ l.innerHTML='<li style="padding:30px;text-align:center;color:#94a3b8">Sin productos</li>'; return; }
    var html='';
    for(var i=0;i<inventarioDB.length;i++){ var p=inventarioDB[i]; var bajo=p.cantidad_total<=5; var sim=p.moneda_base==='USD'?'$':'Bs.';
      html+='<li class="flex justify-between items-center p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">'+
        '<div><div class="font-bold text-slate-800 dark:text-white">'+esc(p.nombre)+'</div><div class="text-[11px] text-slate-400">'+esc(p.id)+' · '+sim+p.precio_venta+'</div></div>'+
        '<span class="font-black px-3 py-1.5 rounded-xl '+(bajo?'bg-rose-100 text-rose-600':'bg-emerald-100 text-emerald-600')+'">'+p.cantidad_total+'</span></li>';
    }
    l.innerHTML=html;
  } catch(e){}
}

function ir(pantalla){
  try {
    var screens=document.querySelectorAll('.screen'); for(var i=0;i<screens.length;i++) screens[i].classList.add('hidden');
    var s=$('#screen-'+pantalla); if(s) s.classList.remove('hidden');
    var btns=document.querySelectorAll('.nav-btn'); for(var j=0;j<btns.length;j++){ btns[j].classList.remove('text-brand-600'); btns[j].classList.add('text-slate-400'); }
    var b=$('[data-screen="'+pantalla+'"]'); if(b){ b.classList.remove('text-slate-400'); b.classList.add('text-brand-600'); }
    if(pantalla==='dashboard') cargarDashboard();
    if(pantalla==='inventario') renderInventario();
    if(pantalla==='pos') renderCarrito();
  } catch(e){}
}

async function procesarVenta(){
  try {
    if(carrito.length===0) return toast('Carrito vacio','error');
    if(supabaseOK && !modoDemo){
      var items=carrito.map(function(i){ return {id:i.id, cantidad:i.cantidad}; });
      var cliId = clienteActual ? (clienteActual.id||clienteActual.ced) : null;
      var res = await supabase.rpc('procesar_venta_atomica', { p_items:items, p_cliente_id:cliId, p_moneda:'USD' });
      if(res.error || (res.data && res.data.exito===false)) return toast((res.data&&res.data.mensaje)||'Error al vender','error');
    } else {
      for(var k=0;k<carrito.length;k++){ var it=carrito[k]; for(var m=0;m<inventarioDB.length;m++){ if(inventarioDB[m].id===it.id){ inventarioDB[m].cantidad_total-=it.cantidad; } } }
    }
    toast('Venta completada','success');
    carrito=[]; clienteActual=null;
    var ci=$('#pos-cliente-id'); if(ci) ci.value=''; var cn=$('#pos-cliente-nombre-input'); if(cn) cn.value=''; var cnm=$('#pos-cliente-nombre'); if(cnm) cnm.classList.add('hidden');
    renderCarrito(); await cargarInventario(); await cargarDashboard();
  } catch(e){ toast('Error: '+e.message,'error'); console.error(e); }
}

function registrarClienteRapido(){
  try {
    var ced=($('#pos-cliente-id')?$('#pos-cliente-id').value:'').trim();
    var nom=($('#pos-cliente-nombre-input')?$('#pos-cliente-nombre-input').value:'').trim();
    if(!ced||!nom) return toast('Cedula y nombre obligatorios','error');
    clienteActual={ id:ced, ced:ced, nombre:nom };
    var cnm=$('#pos-cliente-nombre'); if(cnm) cnm.classList.remove('hidden');
    var sp=cnm?cnm.querySelector('span'):null; if(sp) sp.textContent=nom;
    toast('Cliente '+nom+' vinculado','success');
  } catch(e){ toast('Error','error'); }
}

function entrarModoDemo(){
  try {
    modoDemo=true;
    inventarioDB=[
      { id:'001', nombre:'Audifonos Bluetooth', cantidad_total:15, precio_venta:10, moneda_base:'USD' },
      { id:'002', nombre:'Cable USB-C', cantidad_total:30, precio_venta:150, moneda_base:'VES' },
      { id:'003', nombre:'Funda Protectora', cantidad_total:3, precio_venta:5, moneda_base:'USD' }
    ];
    tasaBCV=36.50;
    var sl=$('#screen-login'); if(sl){ sl.classList.add('hidden'); sl.classList.remove('flex'); }
    var app=$('#app'); if(app){ app.classList.remove('hidden'); app.classList.add('flex'); }
    var ub=$('#user-badge'); if(ub) ub.textContent='DEMO';
    var bt=$('#badge-tasa'); if(bt) bt.innerText='TASA DEMO: 1 USD = 36.50 Bs';
    ir('dashboard'); renderInventario(); renderCarrito();
    toast('Modo demostracion activo','success');
  } catch(e){ console.error('demo',e); toast('Error en demo','error'); }
}

async function login(email, pass){
  try {
    if(!supabaseOK){ toast('Sin conexion a Supabase. Usa "Ver Demostracion" o verifica la clave.','error'); return; }
    var r = await supabase.auth.signInWithPassword({ email:email, password:pass });
    if(r.error){ var le=$('#login-error'); if(le){ le.textContent='Credenciales incorrectas'; le.classList.remove('hidden'); } return; }
    var rol='cajero';
    try { var perfil = await supabase.from('perfiles').select('rol').eq('id', r.data.session.user.id).single(); if(perfil.data && perfil.data.rol) rol=perfil.data.rol; } catch(e){}
    var ub=$('#user-badge'); if(ub) ub.textContent=rol.toUpperCase();
    if(rol!=='admin'){ var admins=document.querySelectorAll('.admin-only'); for(var i=0;i<admins.length;i++) admins[i].classList.add('hidden'); }
    var sl=$('#screen-login'); if(sl){ sl.classList.add('hidden'); sl.classList.remove('flex'); }
    var app=$('#app'); if(app){ app.classList.remove('hidden'); app.classList.add('flex'); }
    await obtenerTasa(); await cargarInventario();
    ir(rol==='admin'?'dashboard':'pos');
    toast('Bienvenido, sesion iniciada','success');
  } catch(e){ toast('Error al iniciar: '+e.message,'error'); console.error(e); }
}

function cerrarSesion(){
  try { if(supabaseOK) supabase.auth.signOut(); } catch(e){}
  location.reload();
}

window.agregar=agregar; window.cambiar=cambiar; window.ir=ir;
window.entrarModoDemo=entrarModoDemo; window.procesarVenta=procesarVenta;
window.registrarClienteRapido=registrarClienteRapido; window.cerrarSesion=cerrarSesion;

window.addEventListener('DOMContentLoaded', function(){
  initSupabase(0);
  setTimeout(function(){
    quitarSplash(); mostrarLogin();
    setTimeout(function(){ if(!supabaseOK) toast('Sin conexion a Supabase. Verifica la clave o usa Demo.','error'); }, 3000);
  }, 1500);

  var fl=$('#form-login');
  if(fl) fl.addEventListener('submit', function(e){ e.preventDefault(); login(($('#login-email')?$('#login-email').value:'').trim(), $('#login-password')?$('#login-password').value:''); });
  var qa=$('#quickAdmin'); if(qa) qa.onclick=function(){ login('admin@minegocio.com','Admin123456!'); };
  var qc=$('#quickCajero'); if(qc) qc.onclick=function(){ login('cajero@minegocio.com','Cajero123456!'); };

  var nav=$('#bottom-nav');
  if(nav) nav.addEventListener('click', function(e){ var btn=e.target.closest?e.target.closest('.nav-btn'):null; if(!btn) return; var p=btn.getAttribute('data-screen'); var rol=($('#user-badge')?$('#user-badge').textContent:'').toLowerCase(); if((p==='inventario')&&rol!=='admin'&&rol!=='demo') return toast('Acceso denegado','error'); ir(p); });

  var ic=$('#input-codigo');
  if(ic) ic.addEventListener('keypress', function(e){ if(e.key==='Enter'){ var q=this.value.trim(); var m=null; for(var i=0;i<inventarioDB.length;i++){ if(inventarioDB[i].id===q || inventarioDB[i].nombre.toLowerCase().indexOf(q.toLowerCase())>=0){ m=inventarioDB[i]; break; } } if(m){ agregar(m.id); this.value=''; } else toast('No encontrado. Prueba: 001','error'); } });

  console.log('%c[MNP] Script cargado OK', 'color:#10b981;font-weight:bold');
});
