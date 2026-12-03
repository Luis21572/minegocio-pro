// MI NEGOCIO PRO - script.js (version limpia v3 - con demo y espera de supabase)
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
    var t=$('#toast'), m=$('#toast-msg'); if(!t||!m) return;
    m.textContent = msg;
    t.classList.remove('hidden'); t.classList.add('flex');
    setTimeout(function(){ t.classList.add('hidden'); t.classList.remove('flex'); }, 3500);
  } catch(e){}
}

function quitarSplash(){
  try { var s=$('#splash-screen'); if(s){ s.style.opacity='0'; setTimeout(function(){ try{s.remove();}catch(e){} }, 700); } } catch(e){}
}
function mostrarLogin(){ try { var l=$('#screen-login'); if(l) l.classList.remove('hidden'); } catch(e){} }

// Inicializa Supabase CON REINTENTO (espera a que la librería cargue)
function initSupabase(intento){
  intento = intento || 0;
  try {
    if (window.supabase && window.supabase.createClient) {
      supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
      supabaseOK = true;
      console.log('[MNP] Supabase: conectado');
      return true;
    } else if (intento < 10) {
      setTimeout(function(){ initSupabase(intento+1); }, 300);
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
      try {
        var r = await supabase.from('tasas_cambio').select('tasa_bcv').eq('fecha', hoy).single();
        if (r.data && r.data.tasa_bcv) tasaBCV = Number(r.data.tasa_bcv);
      } catch(e){}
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
    if (supabaseOK) {
      var r = await supabase.from('productos').select('*').order('nombre');
      if (r.data) inventarioDB = r.data;
    }
    renderCarrito(); renderInventario();
  } catch(e){ console.warn('inventario', e); }
}

function renderCarrito(){
  try {
    var tb = $('#tabla-carrito'); if(!tb) return;
    var totUSD = 0;
    if (carrito.length === 0){
      tb.innerHTML = '<tr><td colspan="3" style="text-align:center;padding:30px;color:#94a3b8">Carrito vacio</td></tr>';
    } else {
      tb.innerHTML = carrito.map(function(i){
        var sub = dinero(i.precio_venta * i.cantidad);
        totUSD += conv(sub, i.moneda_base, 'USD');
        var sim = i.moneda_base==='USD'?'$':'Bs.';
        return '<tr><td style="padding:10px;font-weight:700">'+esc(i.nombre)+'</td>'+
          '<td style="text-align:center"><button onclick="cambiar(\''+esc(i.id)+'\',-1)" style="padding:4px 10px">-</button> <b>'+i.cantidad+'</b> <button onclick="cambiar(\''+esc(i.id)+'\',1)" style="padding:4px 10px">+</button></td>'+
          '<td style="text-align:right;font-weight:700;color:#4f46e5">'+sim+sub.toFixed(2)+'</td></tr>';
      }).join('');
    }
    totUSD = dinero(totUSD);
    var totIVA = dinero(totUSD * (1+IVA));
    var tg = $('#total-general');
    if (tg) tg.innerHTML = '<span style="color:#34d399;font-size:24px;font-weight:900">$'+totIVA.toFixed(2)+'</span><br><span style="color:#fbbf24;font-weight:700">Bs. '+dinero(totIVA*(tasaBCV||1)).toFixed(2)+'</span><br><span style="font-size:9px;color:#94a3b8">IVA 16% incluido</span>';
  } catch(e){ console.warn('carrito', e); }
}

function agregar(id){
  try {
    var p = null;
    for (var i=0;i<inventarioDB.length;i++){ if(inventarioDB[i].id===id){ p=inventarioDB[i]; break; } }
    if (!p) return toast('Producto no encontrado','error');
    if (p.cantidad_total <= 0) return toast('Sin stock','error');
    var it = null;
    for (var j=0;j<carrito.length;j++){ if(carrito[j].id===id){ it=carrito[j]; break; } }
    if (it){ if(it.cantidad >= p.cantidad_total) return toast('Limite de stock','error'); it.cantidad++; }
    else carrito.push({ id:p.id, nombre:p.nombre, precio_venta:p.precio_venta, moneda_base:p.moneda_base, cantidad:1 });
    renderCarrito();
  } catch(e){ toast('Error','error'); }
}
function cambiar(id, d){
  try {
    var it=null, p=null;
    for(var i=0;i<carrito.length;i++){ if(carrito[i].id===id){ it=carrito[i]; break; } }
    for(var j=0;j<inventarioDB.length;j++){ if(inventarioDB[j].id===id){ p=inventarioDB[j]; break; } }
    if (!it) return;
    it.cantidad += d;
    if (it.cantidad <= 0) carrito = carrito.filter(function(x){ return x.id!==id; });
    else if (p && it.cantidad > p.cantidad_total){ it.cantidad = p.cantidad_total; toast('Limite de stock','error'); }
    renderCarrito();
  } catch(e){}
}

function renderInventario(){
  try {
    var l = $('#lista-productos'); if(!l) return;
    if (inventarioDB.length === 0){ l.innerHTML = '<li style="padding:30px;text-align:center;color:#94a3b8">Sin productos</li>'; return; }
    var html = '';
    for (var i=0;i<inventarioDB.length;i++){
      var p = inventarioDB[i];
      var bajo = p.cantidad_total <= 5;
      var sim = p.moneda_base==='USD'?'$':'Bs.';
      html += '<li style="display:flex;justify-content:space-between;align-items:center;padding:14px;background:#fff;border:1px solid #e2e8f0;border-radius:14px;margin-bottom:8px">'+
        '<div><div style="font-weight:700;color:#1e293b">'+esc(p.nombre)+'</div><div style="font-size:11px;color:#94a3b8">'+esc(p.id)+' · '+sim+p.precio_venta+'</div></div>'+
        '<span style="font-weight:900;padding:6px 12px;border-radius:10px;'+(bajo?'background:#fee2e2;color:#dc2626':'background:#dcfce7;color:#16a34a')+'">'+p.cantidad_total+'</span></li>';
    }
    l.innerHTML = html;
  } catch(e){}
}

function ir(pantalla){
  try {
    var screens = document.querySelectorAll('.screen');
    for (var i=0;i<screens.length;i++) screens[i].classList.add('hidden');
    var s = $('#screen-'+pantalla); if(s) s.classList.remove('hidden');
    var btns = document.querySelectorAll('.nav-btn');
    for (var j=0;j<btns.length;j++){ btns[j].classList.remove('text-brand-600'); btns[j].classList.add('text-slate-400'); }
    var b = $('[data-screen="'+pantalla+'"]'); if(b){ b.classList.remove('text-slate-400'); b.classList.add('text-brand-600'); }
    if (pantalla==='inventario') renderInventario();
    if (pantalla==='pos') renderCarrito();
  } catch(e){}
}

// MODO DEMO (arregla el error "entrarModoDemo is not defined")
function entrarModoDemo(){
  try {
    modoDemo = true;
    inventarioDB = [
      { id:'001', nombre:'Audifonos Bluetooth', cantidad_total:15, precio_venta:10, moneda_base:'USD' },
      { id:'002', nombre:'Cable USB-C', cantidad_total:30, precio_venta:150, moneda_base:'VES' },
      { id:'003', nombre:'Funda Protectora', cantidad_total:3, precio_venta:5, moneda_base:'USD' }
    ];
    tasaBCV = 36.50;
    var sl = $('#screen-login'); if(sl) sl.classList.add('hidden');
    var app = $('#app'); if(app) app.classList.add('open');
    var ub = $('#user-badge'); if(ub) ub.textContent = 'DEMO';
    var bt = $('#badge-tasa'); if(bt) bt.innerText = 'TASA DEMO: 1 USD = 36.50 Bs';
    ir('dashboard');
    renderInventario(); renderCarrito();
    toast('Modo demostracion activo (sin base de datos)', 'success');
  } catch(e){ console.error('demo', e); toast('Error en modo demo','error'); }
}

async function login(email, pass){
  try {
    if (!supabaseOK){ toast('Sin conexion a Supabase. Usa "Ver Demostracion" o verifica la clave.','error'); return; }
    var r = await supabase.auth.signInWithPassword({ email: email, password: pass });
    if (r.error){ var le=$('#login-error'); if(le){ le.textContent='Credenciales incorrectas'; le.classList.remove('hidden'); } return; }
    try {
      var perfil = await supabase.from('perfiles').select('rol').eq('id', r.data.session.user.id).single();
      var rol = (perfil.data && perfil.data.rol) ? perfil.data.rol : 'cajero';
    } catch(e){ var rol = 'cajero'; }
    var ub = $('#user-badge'); if(ub) ub.textContent = rol.toUpperCase();
    if (rol !== 'admin'){
      var admins = document.querySelectorAll('.admin-only');
      for (var i=0;i<admins.length;i++) admins[i].classList.add('hidden');
    }
    var sl = $('#screen-login'); if(sl) sl.classList.add('hidden');
    var app = $('#app'); if(app) app.classList.add('open');
    await obtenerTasa(); await cargarInventario();
    ir(rol==='admin'?'dashboard':'pos');
    toast('Bienvenido, sesion iniciada', 'success');
  } catch(e){ toast('Error al iniciar: '+e.message, 'error'); console.error(e); }
}

// Exponer funciones globales para los onclick del HTML
window.agregar = agregar;
window.cambiar = cambiar;
window.ir = ir;
window.entrarModoDemo = entrarModoDemo;

window.addEventListener('DOMContentLoaded', function(){
  // Intenta conectar Supabase (con reintentos si la libreria aun no carga)
  initSupabase(0);

  setTimeout(function(){
    quitarSplash();
    mostrarLogin();
    // Mostrar estado de conexion
    setTimeout(function(){
      if (!supabaseOK) toast('Sin conexion a Supabase. Verifica la clave o usa Demo.', 'error');
    }, 2500);
  }, 1500);

  var fl = $('#form-login');
  if (fl) fl.addEventListener('submit', function(e){
    e.preventDefault();
    login(($('#login-email')?$('#login-email').value:'').trim(), $('#login-password')?$('#login-password').value:'');
  });
  var qa = $('#quickAdmin'); if(qa) qa.onclick = function(){ login('admin@minegocio.com','Admin123456!'); };
  var qc = $('#quickCajero'); if(qc) qc.onclick = function(){ login('cajero@minegocio.com','Cajero123456!'); };

  var nav = $('#bottom-nav');
  if (nav) nav.addEventListener('click', function(e){
    var btn = e.target.closest ? e.target.closest('.nav-btn') : null;
    if(!btn) return;
    var p = btn.getAttribute('data-screen');
    var rol = ($('#user-badge')?$('#user-badge').textContent:'').toLowerCase();
    if ((p==='inventario'||p==='reportes') && rol!=='admin' && rol!=='demo') return toast('Acceso denegado','error');
    ir(p);
  });

  var ic = $('#input-codigo');
  if (ic) ic.addEventListener('keypress', function(e){
    if (e.key==='Enter'){
      var q = this.value.trim();
      var m = null;
      for(var i=0;i<inventarioDB.length;i++){ if(inventarioDB[i].id===q || inventarioDB[i].nombre.toLowerCase().indexOf(q.toLowerCase())>=0){ m=inventarioDB[i]; break; } }
      if (m){ agregar(m.id); this.value=''; } else toast('No encontrado','error');
    }
  });

  console.log('%c[MNP] Script cargado OK', 'color:#10b981;font-weight:bold');
});
