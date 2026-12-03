"use strict";
/* ============================================================
   MI NEGOCIO PRO — script.js (versión endurecida v2)
   - Sin declaraciones duplicadas
   - Inicialización blindada (nunca se congela)
   - Manejo de errores global
   - Modo offline graceful
   - Reintentos automáticos en fallos de red
   ============================================================ */

// ==========================================
// 1. CONFIGURACIÓN (EDITA ESTAS 2 LÍNEAS)
// ==========================================
const SUPABASE_URL = 'https://mzfepqgzegiebzonrlti.supabase.co';
const SUPABASE_KEY = 'sb_publishable_jTG-oZoriKpP2sqhVpeB1g_sg7MC7mv'; // ⚠️ PEGA TU ANON KEY AQUÍ (una sola vez)

// ==========================================
// 2. CLIENTE SUPABASE (declarado UNA sola vez, con protección)
// ==========================================
let supabase = null;
let supabaseDisponible = false;
try {
  if (window.supabase && typeof window.supabase.createClient === 'function' && SUPABASE_KEY && !SUPABASE_KEY.includes('REEMPLAZA')) {
    supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    supabaseDisponible = true;
  } else {
    console.warn('[MNP] Supabase no configurado o clave inválida. Operando en modo local.');
  }
} catch (err) {
  console.error('[MNP] Error creando cliente Supabase:', err);
  supabaseDisponible = false;
}

// ==========================================
// 3. ESTADO GLOBAL
// ==========================================
let carrito = [], totalGeneralUSD = 0, totalGeneralVES = 0, inventarioDB = [], tasaBCV = 0;
let sesionUsuario = null, scannerInstance = null, chartStockInstance = null;
let isOnline = navigator.onLine, ultimoReporteData = [], clienteActual = null;
let dispositivoBT = null, caracteristicaBT = null, ventaPendiente = null, modoDemo = false;
let debounceTimer = null, tecladoCallback = null, tecladoValor = '', confirmacionCallback = null;

if (window.localforage) {
  try { localforage.config({ name: 'MiNegocioDB', storeName: 'core' }); } catch(e){ console.warn('[MNP] localforage config falló', e); }
}
const ALICUOTA_IVA = 0.16;

// ==========================================
// 4. UTILIDADES DEFENSIVAS
// ==========================================
const $ = (s) => { try { return document.querySelector(s); } catch(e){ return null; } };
const $$ = (s) => { try { return Array.from(document.querySelectorAll(s)); } catch(e){ return []; } };
function dineroSeguro(n){ n = Number(n); if(!isFinite(n)) return 0; return Math.round((n + Number.EPSILON) * 100) / 100; }
function sanearNumero(v, d=false, min=0, max=9999999){
  if (v === null || v === undefined || v === '') return min;
  let n = d ? parseFloat(v) : parseInt(v, 10);
  if (!isFinite(n) || isNaN(n)) return min;
  return Math.max(min, Math.min(max, n));
}
function escaparHTML(s){
  if (s === null || s === undefined) return '';
  const d = document.createElement('div');
  d.appendChild(document.createTextNode(String(s)));
  return d.innerHTML;
}
function convertirPrecio(p, o, d){
  p = Number(p) || 0;
  if (o === d) return dineroSeguro(p);
  if (!tasaBCV || tasaBCV <= 0) return dineroSeguro(p);
  return o === 'USD' ? dineroSeguro(p * tasaBCV) : dineroSeguro(p / tasaBCV);
}

// ==========================================
// 5. COLA DE EVENTOS (serializa escrituras)
// ==========================================
class ColaEscritura {
  constructor(){ this.cola = []; this.procesando = false; }
  async agregar(tarea){
    return new Promise((resolve, reject) => {
      this.cola.push({ tarea, resolve, reject });
      this.ejecutar();
    });
  }
  async ejecutar(){
    if (this.procesando || this.cola.length === 0) return;
    this.procesando = true;
    while (this.cola.length > 0) {
      const { tarea, resolve, reject } = this.cola.shift();
      try { resolve(await tarea()); } catch (err) { reject(err); }
    }
    this.procesando = false;
  }
}
const dbQueue = new ColaEscritura();

// Helper seguro para llamadas a Supabase con reintento
async function sbCall(fn, reintentos = 2) {
  if (!supabaseDisponible || !supabase) throw new Error('Supabase no disponible');
  let ultimoError;
  for (let i = 0; i <= reintentos; i++) {
    try { return await fn(); }
    catch (err) {
      ultimoError = err;
      if (i < reintentos) await new Promise(r => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw ultimoError;
}

// ==========================================
// 6. AUDIO (protegido)
// ==========================================
let audioCtx = null;
function initAudio(){
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  } catch(e){ /* audio no soportado, silencioso */ }
}
function reproducirSonido(tipo){
  try {
    if (!audioCtx || audioCtx.state !== 'running') return;
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.connect(g); g.connect(audioCtx.destination);
    const a = audioCtx.currentTime;
    if (tipo === 'scan'){ o.type='sine'; o.frequency.setValueAtTime(1200,a); g.gain.setValueAtTime(.05,a); g.gain.exponentialRampToValueAtTime(.001,a+.1); o.start(a); o.stop(a+.1); }
    else if (tipo === 'success'){ o.type='sine'; o.frequency.setValueAtTime(800,a); o.frequency.setValueAtTime(1200,a+.1); g.gain.setValueAtTime(.05,a); g.gain.exponentialRampToValueAtTime(.001,a+.3); o.start(a); o.stop(a+.3); }
    else if (tipo === 'error'){ o.type='sawtooth'; o.frequency.setValueAtTime(150,a); g.gain.setValueAtTime(.05,a); g.gain.exponentialRampToValueAtTime(.001,a+.4); o.start(a); o.stop(a+.4); }
  } catch(e){}
}
document.body.addEventListener('touchstart', initAudio, { once: true, passive: true });
document.body.addEventListener('click', initAudio, { once: true });

// ==========================================
// 7. TOAST / CONFIRMACIÓN / MODALES
// ==========================================
function mostrarToast(msg, tipo='info'){
  try {
    const t = $('#toast'), i = $('#toast-icon'), m = $('#toast-msg');
    if (!t || !m) return;
    m.textContent = msg;
    if (i) {
      if (tipo === 'error'){ i.className='fas fa-circle-exclamation text-rose-400 text-xl'; reproducirSonido('error'); }
      else if (tipo === 'success'){ i.className='fas fa-circle-check text-emerald-400 text-xl'; reproducirSonido('success'); }
      else i.className='fas fa-info-circle text-brand-500 text-xl';
    }
    t.classList.remove('hidden'); t.classList.add('flex');
    setTimeout(()=>{ t.classList.add('hidden'); t.classList.remove('flex'); }, 3500);
  } catch(e){ console.warn('[MNP] toast falló', e); }
}
function mostrarConfirmacion(t, m, c, tipo='peligro'){
  try {
    confirmacionCallback = c;
    const ct = $('#confirm-titulo'), cm = $('#confirm-mensaje'), ic = $('#confirm-icono'), btn = $('#btn-confirmar-accion');
    if (ct) ct.textContent = t;
    if (cm) cm.textContent = m;
    if (tipo === 'peligro'){
      if (ic){ ic.className="w-16 h-16 mx-auto rounded-full bg-rose-100 flex items-center justify-center"; ic.innerHTML='<i class="fas fa-triangle-exclamation text-2xl text-rose-500"></i>'; }
      if (btn){ btn.className="bg-rose-500 text-white font-bold py-3 rounded-xl text-sm active:scale-[0.98] transition"; btn.textContent="Confirmar"; }
    } else {
      if (ic){ ic.className="w-16 h-16 mx-auto rounded-full bg-blue-100 flex items-center justify-center"; ic.innerHTML='<i class="fas fa-circle-question text-2xl text-blue-500"></i>'; }
      if (btn){ btn.className="bg-brand-600 text-white font-bold py-3 rounded-xl text-sm active:scale-[0.98] transition"; btn.textContent="Confirmar"; }
    }
    const modal = $('#modal-confirmacion'); if (modal){ modal.classList.remove('hidden'); modal.classList.add('flex'); }
  } catch(e){ if (confirm(m)) c(true); }
}
function confirmarRespuesta(r){
  try {
    const modal = $('#modal-confirmacion'); if (modal){ modal.classList.add('hidden'); modal.classList.remove('flex'); }
    if (confirmacionCallback){ const cb = confirmacionCallback; confirmacionCallback = null; cb(r); }
  } catch(e){}
}
function abrirModal(id){ const m=$('#'+id); if(m){ m.classList.remove('hidden'); m.classList.add('flex'); } }
function cerrarModal(id){ const m=$('#'+id); if(m){ m.classList.add('hidden'); m.classList.remove('flex'); } }

// ==========================================
// 8. TEMA Y RED
// ==========================================
async function toggleDarkMode(){
  try {
    const d = document.documentElement.classList.toggle('dark');
    if (window.localforage) await localforage.setItem('theme', d ? 'dark' : 'light');
    const it = $('#icon-theme'); if (it) it.className = d ? 'fas fa-sun text-amber-400' : 'fas fa-moon';
  } catch(e){}
}
async function cargarTema(){
  try {
    const t = (window.localforage ? await localforage.getItem('theme') : null) || 'light';
    if (t === 'dark'){ document.documentElement.classList.add('dark'); const it=$('#icon-theme'); if(it) it.className='fas fa-sun text-amber-400'; }
  } catch(e){}
}
function actualizarEstadoRed(){
  try {
    isOnline = navigator.onLine;
    const b = $('#status-conexion'), bn = $('#offline-banner');
    if (isOnline){
      if (b){ b.innerHTML='<i class="fas fa-circle text-[6px] mr-1"></i>Online'; b.className="text-[10px] font-bold text-emerald-500 mt-1 uppercase tracking-wider"; }
      if (bn) bn.classList.add('hidden');
      sincronizarOffline();
    } else {
      if (b){ b.innerHTML='<i class="fas fa-circle text-[6px] mr-1"></i>Offline'; b.className="text-[10px] font-bold text-amber-500 mt-1 uppercase tracking-wider"; }
      if (bn) bn.classList.remove('hidden');
    }
  } catch(e){}
}
window.addEventListener('online', actualizarEstadoRed);
window.addEventListener('offline', actualizarEstadoRed);
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(()=>{ /* SW opcional */ });
  });
}

// ==========================================
// 9. INVENTARIO (con fallback offline)
// ==========================================
async function cargarInventario(){
  try {
    const l = (window.localforage ? await localforage.getItem('productos') : null) || [];
    const lista = $('#lista-productos');
    if (lista && lista.children.length === 0 && isOnline) {
      lista.innerHTML = Array(3).fill('<li class="p-4 bg-white dark:bg-slate-900 rounded-2xl border animate-pulse"><div class="h-3 bg-slate-200 rounded w-2/3 mb-2"></div><div class="h-2 bg-slate-100 rounded w-1/2"></div></li>').join('');
    }
    if (isOnline && supabaseDisponible) {
      try {
        const { data } = await sbCall(() => supabase.from('productos').select('*').order('nombre'));
        if (data && data.length >= 0) {
          const pend = (window.localforage ? await localforage.getItem('ventas_pendientes') : null) || [];
          let invF = JSON.parse(JSON.stringify(data));
          for (const v of pend) { for (const i of (v.items||[])) { const p = invF.find(x => x.id === i.id); if (p) p.cantidad_total -= (i.cantidad||0); } }
          inventarioDB = invF;
          if (window.localforage) await localforage.setItem('productos', inventarioDB);
        } else { inventarioDB = l; }
      } catch(e){ console.warn('[MNP] cargarInventario online falló, usando local', e); inventarioDB = l; }
    } else { inventarioDB = l; }
    renderizarListaInventario(); actualizarSelectProductos(); generarAlertas();
  } catch(e){ console.error('[MNP] cargarInventario error fatal', e); inventarioDB = inventarioDB || []; }
}

async function sincronizarOffline(){
  try {
    if (!isOnline || !supabaseDisponible) return;
    const pend = (window.localforage ? await localforage.getItem('ventas_pendientes') : null) || [];
    if (pend.length === 0) return;
    mostrarToast(`Sincronizando ${pend.length} transacciones...`, "info");
    let ex = 0, fa = 0; const rest = [];
    for (const v of pend) {
      try {
        const res = await dbQueue.agregar(() => sbCall(() => supabase.rpc('procesar_venta_atomica', { p_items: v.items, p_cliente_id: v.cliente_id, p_moneda: v.moneda })));
        if (res.error || res.data?.exito === false){ rest.push(v); fa++; } else ex++;
      } catch(e){ rest.push(v); fa++; }
    }
    if (window.localforage) await localforage.setItem('ventas_pendientes', rest);
    if (fa > 0) mostrarToast(`Sync: ${ex} ok, ${fa} fallaron`, "error");
    else mostrarToast("Sincronización completada", "success");
    await cargarInventario();
  } catch(e){ console.warn('[MNP] sync falló', e); }
}

function inicializarTiempoReal(){
  try {
    if (!supabaseDisponible || !supabase.channel) return;
    supabase.channel('cambios-inventario')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'productos' }, (p) => {
        try {
          if (p.eventType === 'INSERT') inventarioDB.push(p.new);
          else if (p.eventType === 'UPDATE'){ const i = inventarioDB.findIndex(x => x.id === p.new.id); if (i !== -1) inventarioDB[i] = p.new; }
          else if (p.eventType === 'DELETE') inventarioDB = inventarioDB.filter(x => x.id !== p.old.id);
          if (window.localforage) localforage.setItem('productos', inventarioDB);
          renderizarListaInventario(); actualizarSelectProductos(); generarAlertas();
        } catch(e){}
      }).subscribe();
  } catch(e){ console.warn('[MNP] realtime no disponible', e); }
}

// ==========================================
// 10. TASA BCV
// ==========================================
async function obtenerTasaBCV(){
  try {
    const hoy = new Date().toISOString().split('T')[0];
    if (isOnline) {
      let obtenida = false;
      if (supabaseDisponible) {
        try {
          const { data } = await sbCall(() => supabase.from('tasas_cambio').select('tasa_bcv').eq('fecha', hoy).single(), 1);
          if (data && data.tasa_bcv){ tasaBCV = Number(data.tasa_bcv); obtenida = true; }
        } catch(e){}
      }
      if (!obtenida) {
        try {
          const r = await fetch('https://pydolarve.org/api/v1/dollar?page=bcv', { cache: 'no-store' });
          const j = await r.json();
          if (j?.monitors?.usd?.price){
            tasaBCV = parseFloat(j.monitors.usd.price);
            if (supabaseDisponible) { try { await supabase.from('tasas_cambio').upsert([{ fecha: hoy, tasa_bcv: tasaBCV }], { onConflict: 'fecha' }); } catch(e){} }
          }
        } catch(e){ tasaBCV = (window.localforage ? await localforage.getItem('ultima_tasa') : 0) || 0; }
      }
      if (tasaBCV && window.localforage) await localforage.setItem('ultima_tasa', tasaBCV);
    } else {
      tasaBCV = (window.localforage ? await localforage.getItem('ultima_tasa') : 0) || 0;
    }
    const bt = $('#badge-tasa');
    if (bt) bt.innerText = tasaBCV > 0 ? `⚡ TASA BCV HOY: 1 USD = ${tasaBCV.toFixed(2)} BS.` : "⚠ SIN TASA — configurar manualmente";
  } catch(e){ console.warn('[MNP] tasa BCV falló', e); const bt=$('#badge-tasa'); if(bt) bt.innerText="⚠ TASA NO DISPONIBLE"; }
}

// ==========================================
// 11. ESCÁNER
// ==========================================
async function iniciarScanner(id){
  try {
    await detenerScanner();
    const ms = $('#modal-scanner'); if (ms){ ms.classList.remove('hidden'); ms.classList.add('flex'); }
    if (typeof Html5Qrcode === 'undefined'){ mostrarToast("Escáner no disponible", "error"); return; }
    scannerInstance = new Html5Qrcode("reader");
    await scannerInstance.start({ facingMode: "environment" }, { fps: 10, qrbox: { width: 250, height: 150 } },
      (t) => { const inp = $('#'+id); if (inp) inp.value = t; detenerScanner(); reproducirSonido('scan'); if (id === 'input-codigo') agregarAlCarrito(t); },
      () => {});
  } catch(e){ mostrarToast("Error de cámara: " + (e.message || e), "error"); detenerScanner(); }
}
async function detenerScanner(){
  try {
    if (scannerInstance) {
      const s = scannerInstance.getState();
      if (s === 2 || s === 3) await scannerInstance.stop();
      scannerInstance.clear();
    }
  } catch(e){}
  scannerInstance = null;
  const ms = $('#modal-scanner'); if (ms){ ms.classList.add('hidden'); ms.classList.remove('flex'); }
}

// ==========================================
// 12. DASHBOARD
// ==========================================
async function cargarDashboard(){
  try {
    if (!isOnline || modoDemo || !supabaseDisponible) return;
    const hoy = new Date().toISOString().split('T')[0];
    const { data: movHoy } = await sbCall(() => supabase.from('movimientos').select('tipo,cantidad,producto_id,productos(precio_venta,moneda_base)').gte('fecha', `${hoy}T00:00:00`).lte('fecha', `${hoy}T23:59:59`), 1);
    let uv=0, iu=0, um=0, pu=0;
    (movHoy||[]).forEach(m => {
      const pUSD = m.productos ? convertirPrecio(m.productos.precio_venta, m.productos.moneda_base, 'USD') : 0;
      if (m.tipo === 'VENTA'){ uv += m.cantidad; iu = dineroSeguro(iu + (pUSD * m.cantidad)); }
      if (m.tipo === 'SALIDA_MERMA'){ um += m.cantidad; pu = dineroSeguro(pu + (pUSD * m.cantidad)); }
    });
    const el = (id,v)=>{ const n=$('#'+id); if(n) n.innerText=v; };
    el('dash-ventas-hoy', `${uv} uds`); el('dash-ingresos-hoy', `$${iu.toFixed(2)}`);
    el('dash-mermas-hoy', um); el('dash-perdidas-hoy', `$${pu.toFixed(2)}`);
    let vi = 0; inventarioDB.forEach(p => { vi = dineroSeguro(vi + (convertirPrecio(p.precio_venta, p.moneda_base, 'USD') * p.cantidad_total)); });
    el('dash-valor-inventario', `$${vi.toFixed(2)}`); el('dash-total-productos', inventarioDB.length);
    const top5 = [...inventarioDB].sort((a,b)=>a.cantidad_total-b.cantidad_total).slice(0,5);
    if (typeof Chart !== 'undefined') {
      if (chartStockInstance) { try { chartStockInstance.destroy(); } catch(e){} }
      const isD = document.documentElement.classList.contains('dark');
      const cv = $('#chartStock');
      if (cv) chartStockInstance = new Chart(cv, { type:'bar', data:{ labels: top5.map(p=>escaparHTML(p.nombre)), datasets:[{ data: top5.map(p=>p.cantidad_total), backgroundColor: top5.map(p=>p.cantidad_total<=5?'#f43f5e':'#6366f1'), borderRadius:6 }] }, options:{ responsive:true, plugins:{ legend:{ display:false } }, scales:{ y:{ display:false }, x:{ ticks:{ color: isD?'#94a3b8':'#64748b', font:{ size:9 } } } } } });
    }
  } catch(e){ console.warn('[MNP] dashboard falló', e); }
}
async function cargarComparativa(){
  try {
    if (!isOnline || modoDemo || !supabaseDisponible) return;
    const fc = $('#filtro-comparativa'); const periodo = fc ? fc.value : 'semanal';
    const { data, error } = await sbCall(() => supabase.rpc('reporte_comparativo', { p_periodo: periodo }), 1);
    if (error || !data) return;
    const el=(id,v)=>{const n=$('#'+id);if(n)n.innerText=v;};
    el('comp-anterior', `$${parseFloat(data.ingresos_anterior||0).toFixed(2)}`);
    el('comp-actual', `$${parseFloat(data.ingresos_actual||0).toFixed(2)}`);
    const crecimiento = parseFloat(data.porcentaje_crecimiento||0);
    const compEl = $('#comp-crecimiento');
    if (compEl){ compEl.innerText = `${crecimiento>0?'+':''}${crecimiento}%`; compEl.className = `font-black ${crecimiento>=0?'text-emerald-500':'text-rose-500'}`; }
  } catch(e){ console.warn('[MNP] comparativa falló', e); }
}

// ==========================================
// 13. CARRITO Y POS
// ==========================================
function agregarAlCarrito(c){
  try {
    const p = inventarioDB.find(x => x.id === c);
    if (!p) return mostrarToast("No encontrado", "error");
    if (p.cantidad_total <= 0) return mostrarToast("Sin existencia", "error");
    const i = carrito.find(x => x.id === c);
    if (i){ if (i.cantidad >= p.cantidad_total) return mostrarToast("Límite alcanzado", "error"); i.cantidad++; }
    else carrito.push({ ...p, cantidad: 1 });
    reproducirSonido('scan'); renderizarCarrito();
  } catch(e){ mostrarToast("Error al agregar", "error"); }
}
function renderizarCarrito(){
  try {
    const t = $('#tabla-carrito'); if (!t) return;
    t.innerHTML = ''; totalGeneralUSD = 0; totalGeneralVES = 0;
    if (carrito.length === 0){
      t.innerHTML = '<tr><td colspan="3" class="p-8 text-center text-slate-300 dark:text-slate-600 font-medium text-sm">Vacío</td></tr>';
      const tu=$('#total-general'); if(tu) tu.innerHTML='$0.00<br><span class="text-amber-400 text-base font-bold">Bs. 0.00</span>';
      return;
    }
    carrito.forEach(i => {
      const sb = dineroSeguro(i.precio_venta * i.cantidad);
      const subUSD = convertirPrecio(sb, i.moneda_base, 'USD');
      const subVES = convertirPrecio(sb, i.moneda_base, 'VES');
      totalGeneralUSD = dineroSeguro(totalGeneralUSD + subUSD);
      totalGeneralVES = dineroSeguro(totalGeneralVES + subVES);
      const s = i.moneda_base === 'USD' ? '$' : 'Bs.';
      const tr = document.createElement('tr'); tr.className = "border-b border-slate-50 dark:border-slate-800";
      tr.innerHTML = `<td class="p-3 font-bold text-slate-700 dark:text-slate-200">${escaparHTML(i.nombre)}</td><td class="p-3 text-center"><div class="inline-flex bg-slate-100 dark:bg-slate-800 rounded-lg"><button onclick="cambiarCant('${escaparHTML(i.id)}',-1)" class="px-3 text-rose-500 font-bold">-</button><button onclick="editarCantidadTeclado('${escaparHTML(i.id)}')" class="px-3 font-black text-brand-600 dark:text-brand-400 underline decoration-dotted">${i.cantidad}</button><button onclick="cambiarCant('${escaparHTML(i.id)}',1)" class="px-3 text-emerald-500 font-bold">+</button></div></td><td class="p-3 text-right font-black text-brand-600 dark:text-brand-500">${s}${sb.toFixed(2)}</td>`;
      t.appendChild(tr);
    });
    const totalConIVA_USD = dineroSeguro(totalGeneralUSD * (1 + ALICUOTA_IVA));
    const totalConIVA_VES = dineroSeguro(totalGeneralVES * (1 + ALICUOTA_IVA));
    const tg = $('#total-general');
    if (tg) tg.innerHTML = `<span class="text-emerald-400 text-2xl font-black">$${totalConIVA_USD.toFixed(2)}</span><br><span class="text-amber-400 text-lg font-bold">Bs. ${totalConIVA_VES.toFixed(2)}</span><span class="text-[9px] text-slate-400 block">Incluye IVA (16%)</span>`;
  } catch(e){ console.warn('[MNP] renderCarrito', e); }
}
function cambiarCant(id, c){
  try {
    const i = carrito.find(x => x.id === id), p = inventarioDB.find(x => x.id === id);
    if (!i || !p) return;
    if (c > 0 && i.cantidad >= p.cantidad_total) return mostrarToast("Límite alcanzado", "error");
    i.cantidad += c;
    if (i.cantidad <= 0) carrito = carrito.filter(x => x.id !== id);
    renderizarCarrito();
  } catch(e){}
}
function editarCantidadTeclado(id){
  const item = carrito.find(i => i.id === id); if (!item) return;
  abrirTeclado('Cantidad', (v) => {
    const nc = sanearNumero(v, false, 1, 1000);
    const p = inventarioDB.find(x => x.id === id);
    if (p && nc > p.cantidad_total) mostrarToast("Stock insuficiente", "error");
    else { item.cantidad = nc; renderizarCarrito(); }
  }, item.cantidad.toString());
}

// ==========================================
// 14. TECLADO NUMÉRICO
// ==========================================
function abrirTeclado(titulo, callback, valorInicial=''){
  tecladoValor = valorInicial || ''; tecladoCallback = callback;
  const tt=$('#teclado-titulo'), td=$('#teclado-display');
  if (tt) tt.textContent = titulo; if (td) td.value = tecladoValor || '0';
  abrirModal('teclado-numerico');
}
function cerrarTeclado(){ cerrarModal('teclado-numerico'); tecladoCallback = null; }
function teclaNumero(n){
  if (n === undefined) return;
  if (tecladoValor.length < 8){ tecladoValor += n; const td=$('#teclado-display'); if(td) td.value = tecladoValor; }
}
function teclaBorrar(){ tecladoValor = tecladoValor.slice(0,-1); const td=$('#teclado-display'); if(td) td.value = tecladoValor || '0'; }
function teclaConfirmar(){ if (tecladoCallback && tecladoValor) { const cb = tecladoCallback; const val = tecladoValor; tecladoCallback = null; cerrarModal('teclado-numerico'); try { cb(val); } catch(e){ console.warn(e); } } else cerrarModal('teclado-numerico'); }

// ==========================================
// 15. VENTA / FACTURA / DEVOLUCIÓN
// ==========================================
async function procesarVenta(imprimir){
  if (carrito.length === 0) return mostrarToast("Carrito vacío", "error");
  if (modoDemo) return mostrarToast("Modo Demo: sin conexión a base de datos", "info");
  ventaPendiente = { imprimir }; mostrarPreview();
}
function mostrarPreview(){
  try {
    const c = $('#preview-contenido'); if (!c) return;
    const totalIVA_USD = dineroSeguro(totalGeneralUSD * (1 + ALICUOTA_IVA));
    const totalIVA_VES = dineroSeguro(totalGeneralVES * (1 + ALICUOTA_IVA));
    let h = `<div class="text-center mb-3"><p class="font-bold text-lg">MI NEGOCIO</p><p class="text-xs text-slate-400">${new Date().toLocaleString()}</p></div><div class="border-t border-dashed border-slate-300 dark:border-slate-600 my-2"></div>`;
    carrito.forEach(i => { const sb = dineroSeguro(i.precio_venta * i.cantidad); const s = i.moneda_base === 'USD' ? '$' : 'Bs.'; h += `<div class="flex justify-between py-1 text-sm"><span>${escaparHTML(i.nombre)} x${i.cantidad}</span><span class="font-bold">${s}${sb.toFixed(2)}</span></div>`; });
    h += `<div class="border-t border-dashed border-slate-300 dark:border-slate-600 my-2"></div><div class="flex justify-between text-xs text-slate-500"><span>Subtotal:</span><span>$${totalGeneralUSD.toFixed(2)}</span></div><div class="flex justify-between text-xs text-slate-500"><span>IVA (16%):</span><span>$${dineroSeguro(totalGeneralUSD*ALICUOTA_IVA).toFixed(2)}</span></div><div class="flex justify-between font-black text-lg mt-2"><span>TOTAL USD:</span><span class="text-emerald-600">$${totalIVA_USD.toFixed(2)}</span></div><div class="flex justify-between font-bold text-amber-500"><span>TOTAL VES:</span><span>Bs. ${totalIVA_VES.toFixed(2)}</span></div>`;
    c.innerHTML = h; abrirModal('modal-preview');
  } catch(e){ mostrarToast("Error al previsualizar", "error"); }
}
function cerrarPreview(){ cerrarModal('modal-preview'); ventaPendiente = null; }
async function confirmarVentaDesdePreview(){
  cerrarModal('modal-preview');
  const imprimir = ventaPendiente ? ventaPendiente.imprimir : false;
  const mon = confirm("¿Paga en USD?\n\n(Aceptar = USD, Cancelar = VES)") ? 'USD' : 'VES';
  const cliId = clienteActual ? (clienteActual.ced || clienteActual.id) : null;
  const botones = $$('#screen-pos button'); botones.forEach(b => b.disabled = true);
  try {
    if (isOnline && supabaseDisponible) {
      const itemsVenta = carrito.map(i => ({ id: i.id, cantidad: i.cantidad }));
      const resultado = await dbQueue.agregar(() => sbCall(() => supabase.rpc('procesar_venta_atomica', { p_items: itemsVenta, p_cliente_id: cliId, p_moneda: mon })));
      if (resultado.error) throw new Error("Error de red.");
      if (resultado.data?.exito === false) throw new Error(resultado.data.mensaje || "La venta fue rechazada.");
    } else {
      const invTemp = JSON.parse(JSON.stringify(inventarioDB));
      for (const item of carrito){ const p = invTemp.find(x => x.id === item.id); if (!p || p.cantidad_total < item.cantidad) throw new Error(`Stock insuficiente de "${p?.nombre||item.id}"`); p.cantidad_total -= item.cantidad; }
      inventarioDB = invTemp;
      if (window.localforage) await localforage.setItem('productos', inventarioDB);
      const pend = (window.localforage ? await localforage.getItem('ventas_pendientes') : null) || [];
      pend.push({ items: carrito.map(i => ({ id: i.id, cantidad: i.cantidad })), moneda: mon, cliente_id: cliId, fecha: new Date().toISOString() });
      if (window.localforage) await localforage.setItem('ventas_pendientes', pend);
      mostrarToast("Sin conexión. Venta guardada localmente.", "info");
    }
    if (imprimir) await imprimirTicket(mon);
    mostrarToast("Venta completada", "success");
    carrito = []; clienteActual = null;
    const ci=$('#pos-cliente-id'), cn=$('#pos-cliente-nombre-input'), cnm=$('#pos-cliente-nombre');
    if (ci) ci.value=''; if (cn) cn.value=''; if (cnm) cnm.classList.add('hidden');
    renderizarCarrito(); await cargarInventario();
  } catch(err){ mostrarToast(err.message || "Error al procesar la venta", "error"); }
  finally { botones.forEach(b => b.disabled = false); }
}
async function emitirFacturaElectronica(){
  try {
    if (carrito.length === 0) return mostrarToast("Carrito vacío", "error");
    const rif = ($('#factura-rif')?.value || '').trim();
    const razon = ($('#factura-razon')?.value || '').trim();
    if (!rif || !razon) return mostrarToast("RIF y Razón Social obligatorios", "error");
    const subtotal = dineroSeguro(totalGeneralUSD);
    const montoIVA = dineroSeguro(subtotal * ALICUOTA_IVA);
    const total = dineroSeguro(subtotal + montoIVA);
    const equivalenteVES = dineroSeguro(total * (tasaBCV || 0));
    const items = carrito.map(i => ({ id: i.id, cantidad: i.cantidad, precio: convertirPrecio(i.precio_venta, i.moneda_base, 'USD'), subtotal: dineroSeguro(convertirPrecio(i.precio_venta, i.moneda_base, 'USD') * i.cantidad) }));
    mostrarToast("Emitiendo factura...", "info");
    const { data, error } = await dbQueue.agregar(() => sbCall(() => supabase.rpc('registrar_factura_electronica', { p_cliente_id: (clienteActual?.ced)||rif, p_items: items, p_subtotal: subtotal, p_base_imponible: subtotal, p_monto_iva: montoIVA, p_total: total, p_moneda: 'USD', p_tasa_bcv: tasaBCV, p_equivalente_ves: equivalenteVES })));
    if (error || data?.exito === false) return mostrarToast(data?.mensaje || "Error emitiendo factura", "error");
    mostrarToast(`Factura ${data.numero_control} emitida`, "success");
    cerrarModal('modal-factura');
    imprimirFacturaLegal(data.numero_control, rif, razon, subtotal, montoIVA, total, equivalenteVES);
    await confirmarVentaDesdePreview();
  } catch(e){ mostrarToast("Error: " + (e.message || e), "error"); }
}
function imprimirFacturaLegal(numControl, rifCli, razonCli, subtotal, iva, total, eqVES){
  try {
    const w = window.open('', '_blank', 'width=400,height=700');
    if (!w) return mostrarToast("El navegador bloqueó la ventana de impresión", "error");
    const filas = carrito.map(i => `<tr><td>${escaparHTML(i.nombre)} x${i.cantidad}</td><td style="text-align:right">$${dineroSeguro(convertirPrecio(i.precio_venta,i.moneda_base,'USD')*i.cantidad).toFixed(2)}</td></tr>`).join('');
    w.document.write(`<html><head><title>Factura ${numControl}</title></head><body style="font-family:'Courier New',monospace;width:300px;margin:0 auto;padding:10px;font-size:12px;"><h2 style="text-align:center;margin:0;">MI NEGOCIO C.A.</h2><p style="text-align:center;font-size:10px;">RIF: J-12345678-9</p><hr style="border-top:1px dashed #000;"><p style="margin:2px 0;"><strong>FACTURA</strong></p><p style="margin:2px 0;">N° Control: <strong>${numControl}</strong></p><p style="margin:2px 0;">Fecha: ${new Date().toLocaleString()}</p><p style="margin:2px 0;">Cliente: ${escaparHTML(razonCli)}</p><p style="margin:2px 0;">RIF: ${escaparHTML(rifCli)}</p><hr style="border-top:1px dashed #000;"><table style="width:100%;font-size:11px;">${filas}</table><hr style="border-top:1px dashed #000;"><p style="text-align:right;">Subtotal: $${subtotal.toFixed(2)}</p><p style="text-align:right;">IVA (16%): $${iva.toFixed(2)}</p><p style="text-align:right;font-size:16px;font-weight:bold;">TOTAL: $${total.toFixed(2)}</p><p style="text-align:right;font-size:10px;">Equiv Bs.: ${eqVES.toFixed(2)} (Tasa: ${tasaBCV})</p><hr style="border-top:1px dashed #000;"><p style="text-align:center;font-size:9px;">Providencia SENIAT SNAT/2011/0071</p></body></html>`);
    w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch(e){} }, 500);
  } catch(e){ mostrarToast("Error al imprimir", "error"); }
}
async function procesarDevolucion(){
  try {
    const facturaId = sanearNumero($('#dev-factura-id')?.value, false, 1, 999999999);
    const motivo = ($('#dev-motivo')?.value || '').trim();
    const restituir = $('#dev-restituir')?.checked ?? true;
    if (!facturaId || !motivo) return mostrarToast("ID y motivo obligatorios", "error");
    mostrarConfirmacion("Nota de Crédito", `¿Procesar devolución de Factura #${facturaId}?`, async (c) => {
      if (!c) return;
      try {
        const { data, error } = await sbCall(() => supabase.rpc('procesar_devolucion', { p_factura_id: facturaId, p_motivo: motivo, p_monto: 0, p_restituir_stock: restituir }));
        if (error || data?.exito === false) return mostrarToast(data?.mensaje || "Error", "error");
        mostrarToast(data.mensaje, "success"); cerrarModal('modal-devolucion'); await cargarInventario();
      } catch(e){ mostrarToast("Error: " + (e.message || e), "error"); }
    }, 'info');
  } catch(e){ mostrarToast("Error", "error"); }
}

// ==========================================
// 16. IMPRESIÓN BLUETOOTH / WEB
// ==========================================
const ESC=0x1B, GS=0x1D, LF=0x0A;
const CMD={ INIT:new Uint8Array([ESC,0x40]), CENTER:new Uint8Array([ESC,0x61,0x01]), LEFT:new Uint8Array([ESC,0x61,0x00]), BOLD_ON:new Uint8Array([ESC,0x45,0x01]), BOLD_OFF:new Uint8Array([ESC,0x45,0x00]), BIG_TEXT:new Uint8Array([ESC,0x21,0x30]), NORMAL_TEXT:new Uint8Array([ESC,0x21,0x00]), FEED:new Uint8Array([LF,LF,LF,LF]) };
async function conectarImpresoraBluetooth(){
  if (!navigator.bluetooth) return mostrarToast("Bluetooth Web no soportado en este navegador", "error");
  try {
    mostrarToast("Buscando impresoras...", "info");
    dispositivoBT = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: ['000018f0-0000-1000-8000-00805f9b34fb','e7810a71-73ae-499d-8c15-faa9aef0c3f2'] });
    const servidor = await dispositivoBT.gatt.connect();
    const servicios = await servidor.getPrimaryServices();
    for (const servicio of servicios){ const cars = await servicio.getCharacteristics(); for (const car of cars){ if (car.properties.write || car.properties.writeWithoutResponse){ caracteristicaBT = car; const bs=$('#bt-status'); if(bs) bs.textContent=`✓ ${dispositivoBT.name}`; return mostrarToast("Impresora conectada", "success"); } } }
    mostrarToast("Impresora no compatible", "error");
  } catch(err){ if (err.name !== 'NotFoundError') mostrarToast("No se pudo conectar", "error"); }
}
async function enviarAImpresora(d){
  if (!caracteristicaBT) return false;
  try { for (let i=0;i<d.length;i+=100){ const c=d.slice(i,i+100); if (caracteristicaBT.properties.writeWithoutResponse) await caracteristicaBT.writeValueWithoutResponse(c); else await caracteristicaBT.writeValue(c); await new Promise(r=>setTimeout(r,30)); } return true; } catch(e){ return false; }
}
async function imprimirTicket(mon){
  if (caracteristicaBT && dispositivoBT?.gatt?.connected){
    try {
      const s = mon==='USD'?'$':'Bs.', tot = mon==='USD'?dineroSeguro(totalGeneralUSD*(1+ALICUOTA_IVA)):dineroSeguro(totalGeneralVES*(1+ALICUOTA_IVA));
      await enviarAImpresora(CMD.INIT); await enviarAImpresora(CMD.CENTER); await enviarAImpresora(CMD.BIG_TEXT); await enviarAImpresora(CMD.BOLD_ON);
      await enviarAImpresora(new TextEncoder().encode('MI NEGOCIO\n'));
      await enviarAImpresora(CMD.NORMAL_TEXT); await enviarAImpresora(CMD.BOLD_OFF); await enviarAImpresora(CMD.LEFT);
      await enviarAImpresora(new TextEncoder().encode('--------------------------------\n'));
      await enviarAImpresora(new TextEncoder().encode(`Fecha: ${new Date().toLocaleString()}\n`));
      for (const item of carrito){ const precio = convertirPrecio(item.precio_venta, item.moneda_base, mon); await enviarAImpresora(new TextEncoder().encode(`${item.nombre}\n`)); await enviarAImpresora(new TextEncoder().encode(`  ${item.cantidad} x ${s}${precio.toFixed(2)}   = ${s}${(precio*item.cantidad).toFixed(2)}\n`)); }
      await enviarAImpresora(new TextEncoder().encode('--------------------------------\n'));
      await enviarAImpresora(CMD.BOLD_ON); await enviarAImpresora(CMD.BIG_TEXT);
      await enviarAImpresora(new TextEncoder().encode(`TOTAL: ${s}${tot.toFixed(2)}\n`));
      await enviarAImpresora(CMD.NORMAL_TEXT); await enviarAImpresora(CMD.BOLD_OFF); await enviarAImpresora(CMD.CENTER);
      await enviarAImpresora(new TextEncoder().encode('GRACIAS\n')); await enviarAImpresora(CMD.FEED);
      return mostrarToast("Ticket impreso", "success");
    } catch(err){ mostrarToast("Fallo BT, usando impresión web", "error"); }
  }
  imprimirTicketWeb(mon);
}
function imprimirTicketWeb(mon){
  try {
    const s = mon==='USD'?'$':'Bs.', tot = mon==='USD'?dineroSeguro(totalGeneralUSD*(1+ALICUOTA_IVA)):dineroSeguro(totalGeneralVES*(1+ALICUOTA_IVA));
    const filas = carrito.map(i => `<tr><td style="text-align:left;font-size:12px;">${escaparHTML(i.nombre)} x${i.cantidad}</td><td style="text-align:right;font-size:12px;">${s}${(convertirPrecio(i.precio_venta,i.moneda_base,mon)*i.cantidad).toFixed(2)}</td></tr>`).join('');
    const w = window.open('', '_blank', 'width=350,height=600');
    if (!w) return mostrarToast("Ventana de impresión bloqueada", "error");
    w.document.write(`<html><head><title>Ticket</title></head><body><div style="font-family:'Courier New',monospace;width:300px;margin:0 auto;padding:10px;"><h2 style="text-align:center;margin:0;">MI NEGOCIO</h2><hr style="border-top:1px dashed #000;"><p style="font-size:11px;">Fecha: ${new Date().toLocaleString()}</p><p style="font-size:11px;">Cliente: ${clienteActual?escaparHTML(clienteActual.nombre||clienteActual.ced):'Consumidor Final'}</p><hr style="border-top:1px dashed #000;"><table style="width:100%;">${filas}</table><hr style="border-top:1px dashed #000;"><h3 style="text-align:right;">TOTAL: ${s}${tot.toFixed(2)}</h3><p style="text-align:center;font-weight:bold;">¡GRACIAS!</p></div></body></html>`);
    w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch(e){} }, 500);
  } catch(e){ mostrarToast("Error al imprimir", "error"); }
}

// ==========================================
// 17. INVENTARIO CRUD
// ==========================================
function actualizarSelectProductos(){
  try {
    const s = $('#mov-producto'); if (!s) return; s.innerHTML = '';
    const o = document.createElement('option'); o.value = ""; o.textContent = "Seleccionar..."; s.appendChild(o);
    inventarioDB.forEach(p => { const opt = document.createElement('option'); opt.value = p.id; opt.textContent = `${p.nombre} (${p.cantidad_total})`; s.appendChild(opt); });
  } catch(e){}
}
function abrirModalProducto(){ abrirModal('modal-producto'); }
function cerrarModalProducto(){ cerrarModal('modal-producto'); const f=$('#form-nuevo-producto'); if(f) f.reset(); }
function crearNodoProducto(p){ const li = document.createElement('li'); li.id = `prod-row-${p.id}`; li.className = "p-4 bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-800 flex justify-between items-center"; actualizarContenidoNodo(li, p); return li; }
function actualizarContenidoNodo(li, p){
  try {
    const c = p.cantidad_total <= 5 ? "text-rose-500 bg-rose-50 dark:bg-rose-900/20" : "text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20";
    const s = p.moneda_base === 'USD' ? '$' : 'Bs.';
    li.innerHTML = `<div onclick="verHistorialProducto('${escaparHTML(p.id)}')" class="flex-1 cursor-pointer active:opacity-60 transition"><p class="font-bold text-slate-800 dark:text-white text-sm">${escaparHTML(p.nombre)}</p><p class="text-[10px] text-slate-400 font-bold mt-1 uppercase tracking-wider">Cód: ${escaparHTML(p.id)} | ${s}${dineroSeguro(p.precio_venta).toFixed(2)} <i class="fas fa-clock-rotate-left ml-1 opacity-50"></i></p></div><div class="flex items-center gap-2"><div class="${c} px-3 py-1.5 rounded-xl text-center"><span class="font-black text-sm block">${p.cantidad_total}</span></div><button onclick="abrirConteoFisico('${escaparHTML(p.id)}')" class="text-slate-300 hover:text-blue-500 transition p-2" title="Conteo"><i class="fas fa-clipboard-check"></i></button><button onclick="eliminarProducto('${escaparHTML(p.id)}')" class="text-slate-300 hover:text-rose-500 transition p-2"><i class="fas fa-trash-can"></i></button></div>`;
  } catch(e){}
}
function renderizarListaInventario(){
  try {
    const l = $('#lista-productos'); if (!l) return;
    const q = (($('#buscador-inventario')?.value) || '').trim().toLowerCase();
    const f = q.length > 0 ? inventarioDB.filter(p => p.nombre.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)) : inventarioDB;
    if (f.length === 0){ l.innerHTML = q.length > 0 ? `<li class="p-8 text-center text-slate-400">Sin resultados</li>` : '<li class="p-8 text-center text-slate-400">No hay productos</li>'; return; }
    const ids = new Set(f.map(p => p.id));
    Array.from(l.children).forEach(c => { if (c.id && !ids.has(c.id.replace('prod-row-',''))) c.remove(); });
    f.forEach(p => { let li = $(`#prod-row-${CSS.escape(p.id)}`); if (!li) l.appendChild(crearNodoProducto(p)); else actualizarContenidoNodo(li, p); });
  } catch(e){ console.warn('[MNP] renderLista', e); }
}
async function eliminarProducto(id){
  if (modoDemo) return mostrarToast("Modo Demo", "info");
  const p = inventarioDB.find(x => x.id === id);
  mostrarConfirmacion("Eliminar", `"${p?.nombre}" será eliminado.`, async (c) => {
    if (!c) return;
    try {
      if (isOnline && supabaseDisponible) await dbQueue.agregar(() => sbCall(() => supabase.from('productos').delete().eq('id', id)));
      inventarioDB = inventarioDB.filter(x => x.id !== id);
      if (window.localforage) await localforage.setItem('productos', inventarioDB);
      renderizarListaInventario(); mostrarToast("Eliminado", "success");
    } catch(e){ mostrarToast("Error al eliminar", "error"); }
  }, 'peligro');
}
async function abrirConteoFisico(idProducto){
  if (modoDemo) return mostrarToast("Modo Demo", "info");
  const prod = inventarioDB.find(p => p.id === idProducto); if (!prod) return;
  abrirTeclado(`Conteo: ${prod.nombre}`, async (v) => {
    const cant = sanearNumero(v, false, 0, 1000000);
    const obs = prompt("Observación:") || "Conteo físico";
    try {
      if (isOnline && supabaseDisponible){
        const { data, error } = await sbCall(() => supabase.rpc('ajuste_conteo_fisico', { p_producto_id: idProducto, p_cantidad_real: cant, p_observacion: obs.substring(0,100) }));
        if (error || data?.exito === false) return mostrarToast(data?.mensaje || "Error", "error");
        mostrarToast(data.mensaje, "success");
      } else { prod.cantidad_total = cant; if (window.localforage) await localforage.setItem('productos', inventarioDB); mostrarToast("Ajuste offline", "info"); }
      await cargarInventario();
    } catch(e){ mostrarToast("Error: " + (e.message||e), "error"); }
  }, prod.cantidad_total.toString());
}
async function verHistorialProducto(idProducto){
  try {
    const prod = inventarioDB.find(p => p.id === idProducto); if (!prod) return;
    const kn=$('#kardex-producto-nombre'), kl=$('#kardex-lista');
    if (kn) kn.textContent = `${prod.nombre} | Stock: ${prod.cantidad_total}`;
    if (kl) kl.innerHTML = '<p class="text-center text-slate-400 text-sm py-8"><i class="fas fa-spinner fa-spin mr-2"></i>Cargando...</p>';
    abrirModal('modal-kardex');
    if (!isOnline || modoDemo || !supabaseDisponible){ if (kl) kl.innerHTML = '<p class="text-center text-slate-400 text-sm py-8">Requiere conexión</p>'; return; }
    const { data } = await sbCall(() => supabase.from('movimientos').select('*').eq('producto_id', idProducto).order('fecha', { ascending: false }).limit(50), 1);
    if (!kl) return;
    if (!data || data.length === 0){ kl.innerHTML = '<p class="text-center text-slate-400 text-sm py-8">Sin movimientos</p>'; return; }
    kl.innerHTML = data.map(m => {
      const c = m.tipo==='ENTRADA_MANUAL'?'bg-blue-50 dark:bg-blue-900/20 border-blue-100 dark:border-blue-800':m.tipo==='VENTA'?'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-100 dark:border-emerald-800':'bg-rose-50 dark:bg-rose-900/20 border-rose-100 dark:border-rose-800';
      const ic = m.tipo==='ENTRADA_MANUAL'?'fa-arrow-down text-blue-500':m.tipo==='VENTA'?'fa-shopping-cart text-emerald-500':'fa-arrow-up text-rose-500';
      const sg = m.tipo==='ENTRADA_MANUAL'?'+':'-';
      const f = new Date(m.fecha).toLocaleString('es-VE', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
      return `<div class="flex items-center gap-3 p-3 rounded-xl border ${c}"><div class="w-8 h-8 rounded-full bg-white dark:bg-slate-800 flex items-center justify-center flex-shrink-0 shadow-sm"><i class="fas ${ic} text-xs"></i></div><div class="flex-1 min-w-0"><p class="text-xs font-bold text-slate-700 dark:text-white truncate">${m.tipo.replace('_',' ')}</p><p class="text-[10px] text-slate-400 truncate">${f} | ${escaparHTML(m.motivo||'')}</p></div><span class="font-black text-sm ${m.tipo==='ENTRADA_MANUAL'?'text-blue-600':'text-rose-500'}">${sg}${m.cantidad}</span></div>`;
    }).join('');
  } catch(e){ const kl=$('#kardex-lista'); if(kl) kl.innerHTML='<p class="text-center text-slate-400 text-sm py-8">Error al cargar historial</p>'; }
}

// ==========================================
// 18. MOVIMIENTOS
// ==========================================
function abrirModalMovimiento(tipo){
  try {
    actualizarSelectProductos();
    const mt=$('#mov-tipo'); if(mt) mt.value = tipo;
    const h=$('#mov-header'), b=$('#btn-guardar-mov');
    if (tipo === 'ENTRADA_MANUAL'){ if(h) h.className="p-5 flex justify-between items-center text-white bg-blue-600"; if(b) b.className="w-full bg-blue-600 text-white font-bold py-4 rounded-xl active:scale-[0.98] uppercase text-xs"; }
    else { if(h) h.className="p-5 flex justify-between items-center text-white bg-rose-600"; if(b) b.className="w-full bg-rose-600 text-white font-bold py-4 rounded-xl active:scale-[0.98] uppercase text-xs"; }
    abrirModal('modal-movimiento');
  } catch(e){}
}
function cerrarModalMovimiento(){ cerrarModal('modal-movimiento'); const f=$('#form-movimiento'); if(f) f.reset(); }

// ==========================================
// 19. REPORTES
// ==========================================
async function cargarReportes(){
  try {
    if (!isOnline || modoDemo || !supabaseDisponible) return mostrarToast("Requiere conexión", "error");
    const ini = $('#filtro-fecha-inicio')?.value, fin = $('#filtro-fecha-fin')?.value;
    if (!ini || !fin) return mostrarToast("Selecciona ambas fechas", "error");
    const { data } = await sbCall(() => supabase.from('movimientos').select(`*, productos(nombre)`).gte('fecha', `${ini}T00:00:00`).lte('fecha', `${fin}T23:59:59`).order('fecha', { ascending: false }));
    const tb = $('#tabla-reportes'); if (tb) tb.innerHTML = '';
    ultimoReporteData = data || []; let e=0,s=0,v=0;
    ultimoReporteData.forEach(m => {
      if (m.tipo==='ENTRADA_MANUAL') e+=m.cantidad; if (m.tipo==='SALIDA_MERMA') s+=m.cantidad; if (m.tipo==='VENTA') v+=m.cantidad;
      const c = m.tipo==='ENTRADA_MANUAL'?'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400':m.tipo==='SALIDA_MERMA'?'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400':'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400';
      const tr = document.createElement('tr'); tr.className = "border-b border-slate-50 dark:border-slate-800";
      tr.innerHTML = `<td class="p-3 text-slate-500 font-medium">${new Date(m.fecha).toLocaleDateString()}</td><td class="p-3 font-bold text-slate-700 dark:text-slate-200">${escaparHTML(m.productos?.nombre||m.producto_id)}</td><td class="p-3"><span class="px-2 py-1 rounded-lg text-[9px] font-black uppercase ${c}">${m.tipo.replace('_',' ')}</span></td><td class="p-3 text-center font-black text-slate-800 dark:text-white">${m.cantidad}</td><td class="p-3 text-slate-400 italic truncate max-w-[80px]">${escaparHTML(m.motivo||'-')}</td>`;
      if (tb) tb.appendChild(tr);
    });
    const el=(id,val)=>{const n=$('#'+id);if(n)n.innerText=val;};
    el('resumen-entradas', e); el('resumen-salidas', s); el('resumen-ventas', v);
    mostrarToast("Reporte generado", "success");
  } catch(e){ mostrarToast("Error al generar reporte", "error"); }
}
function exportarCSV(){
  try {
    if (ultimoReporteData.length === 0) return mostrarToast("Genera un reporte primero", "error");
    let csv = "data:text/csv;charset=utf-8,\uFEFFFecha,Producto,Tipo,Cantidad,Motivo\n";
    ultimoReporteData.forEach(m => { csv += `${new Date(m.fecha).toLocaleString()},${m.productos?.nombre||m.producto_id},${m.tipo},${m.cantidad},"${(m.motivo||'').replace(/"/g,'""')}"\n`; });
    const link = document.createElement("a"); link.setAttribute("href", encodeURI(csv)); link.setAttribute("download", `Reporte_${new Date().toISOString().split('T')[0]}.csv`); document.body.appendChild(link); link.click(); document.body.removeChild(link);
    mostrarToast("Excel descargado", "success");
  } catch(e){ mostrarToast("Error al exportar", "error"); }
}
async function descargarRespaldo(){
  try {
    if (!isOnline || modoDemo || !supabaseDisponible) return mostrarToast("Requiere conexión", "error");
    mostrarToast("Generando...", "info");
    const { data, error } = await sbCall(() => supabase.rpc('generar_respaldo_completo'));
    if (error || data?.error) return mostrarToast(data?.error || "Error en respaldo", "error");
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `RESPALDO_${new Date().toISOString().split('T')[0]}.json`; link.click(); URL.revokeObjectURL(url);
    if (window.localforage) await localforage.setItem('ultimo_respaldado', Date.now());
    mostrarToast("Respaldo descargado", "success"); generarAlertas();
  } catch(e){ mostrarToast("Error: " + (e.message||e), "error"); }
}

// ==========================================
// 20. ALERTAS
// ==========================================
async function generarAlertas(){
  try {
    const a = [];
    const pc = inventarioDB.filter(p => p.cantidad_total <= 3);
    if (pc.length > 0) a.push({ icono:'fa-box-exclamation', color:'text-rose-500', mensaje:`${pc.length} producto(s) con stock crítico` });
    if (!tasaBCV || tasaBCV <= 0) a.push({ icono:'fa-dollar-sign', color:'text-amber-500', mensaje:'Tasa BCV no disponible' });
    const pend = (window.localforage ? await localforage.getItem('ventas_pendientes') : null) || [];
    if (pend.length > 0) a.push({ icono:'fa-cloud-arrow-up', color:'text-blue-500', mensaje:`${pend.length} venta(s) sin sincronizar` });
    const ur = (window.localforage ? await localforage.getItem('ultimo_respaldado') : null) || 0;
    const d = ur ? (Date.now() - ur) / (1000*60*60*24) : 999;
    if (d > 7) a.push({ icono:'fa-database', color:'text-indigo-500', mensaje:`Respaldo pendiente (${Math.floor(d)} días)` });
    const badge = $('#badge-alertas'), lista = $('#lista-alertas');
    if (a.length === 0){ if(badge){ badge.classList.add('hidden'); badge.classList.remove('flex'); } if(lista) lista.innerHTML='<p class="p-4 text-sm text-slate-400 text-center">Todo en orden ✓</p>'; return; }
    if (badge){ badge.textContent = a.length; badge.classList.remove('hidden'); badge.classList.add('flex'); }
    if (lista) lista.innerHTML = a.map(x => `<div class="flex items-start gap-3 p-3 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition"><i class="fas ${x.icono} ${x.color} mt-1"></i><p class="text-xs text-slate-600 dark:text-slate-300 flex-1">${x.mensaje}</p></div>`).join('');
  } catch(e){}
}
function toggleCentroAlertas(){ const p=$('#centro-alertas'); if(p){ p.classList.toggle('hidden'); generarAlertas(); } }

// ==========================================
// 21. CLIENTES
// ==========================================
function abrirModalCliente(){ abrirModal('modal-cliente'); }
function cerrarModalCliente(){ cerrarModal('modal-cliente'); const f=$('#form-cliente'); if(f) f.reset(); }
async function registrarClienteRapido(){
  try {
    const ced = ($('#pos-cliente-id')?.value || '').trim();
    const nom = ($('#pos-cliente-nombre-input')?.value || '').trim();
    if (!ced || !nom) return mostrarToast('Cédula y nombre obligatorios', 'error');
    if (isOnline && !modoDemo && supabaseDisponible){
      try { await supabase.from('clientes').upsert([{ id: ced, nombre: nom }]); } catch(e){}
    }
    clienteActual = { ced, nom, id: ced, nombre: nom };
    const cn=$('#pos-cliente-nombre'), cnt=$('#pos-cliente-nombre span');
    if (cn) cn.classList.remove('hidden');
    const span = $('#pos-cliente-nombre')?.querySelector('span'); if (span) span.textContent = nom;
    mostrarToast(`Cliente ${nom} registrado`, 'success');
  } catch(e){ mostrarToast("Error al registrar cliente", "error"); }
}

// ==========================================
// 22. NAVEGACIÓN Y SESIÓN
// ==========================================
function cambiarPantallaDirecta(p){
  try {
    $$('.screen').forEach(el => el.classList.add('hidden'));
    const scr = $(`#screen-${p}`); if (scr) scr.classList.remove('hidden');
    $$('.nav-btn').forEach(b => { b.classList.remove('text-brand-600'); b.classList.add('text-slate-400'); });
    const btn = $(`[data-screen="${p}"]`); if (btn){ btn.classList.remove('text-slate-400'); btn.classList.add('text-brand-600'); }
    if (p === 'dashboard'){ cargarDashboard(); cargarComparativa(); }
    if (p === 'inventario') renderizarListaInventario();
  } catch(e){ console.warn('[MNP] nav', e); }
}
async function cerrarSesion(){
  mostrarConfirmacion("Cerrar sesión", "¿Deseas salir del sistema?", async (c) => {
    if (!c) return;
    try { if (supabaseDisponible) await supabase.auth.signOut(); } catch(e){}
    location.reload();
  }, 'info');
}
function entrarModoDemo(){
  try {
    modoDemo = true;
    const sl=$('#screen-login'); if(sl) sl.classList.add('hidden');
    const ub=$('#user-badge'); if(ub) ub.textContent='DEMO';
    $$('.admin-only').forEach(el => el.classList.remove('hidden'));
    inventarioDB = [{ id:'001', nombre:'Audífonos Bluetooth', cantidad_total:15, precio_compra:4, precio_venta:10, moneda_base:'USD' }, { id:'002', nombre:'Cable USB-C', cantidad_total:30, precio_compra:50, precio_venta:150, moneda_base:'VES' }];
    tasaBCV = 36.50;
    const bt=$('#badge-tasa'); if(bt) bt.innerText = `⚡ TASA DEMO: 1 USD = ${tasaBCV.toFixed(2)} BS.`;
    mostrarToast("Modo demo activo (sin base de datos)", "info");
    renderizarListaInventario(); actualizarSelectProductos(); cambiarPantallaDirecta('dashboard'); generarAlertas();
  } catch(e){}
}

async function inicializarApp(session){
  try {
    sesionUsuario = session;
    const sl=$('#screen-login'); if(sl) sl.classList.add('hidden');
    let rol = 'cajero';
    if (supabaseDisponible) {
      try { const { data: perfil } = await sbCall(() => supabase.from('perfiles').select('rol').eq('id', session.user.id).single(), 1); rol = perfil?.rol || 'cajero'; } catch(e){}
    }
    const ub=$('#user-badge'); if(ub) ub.textContent = rol.toUpperCase();
    if (rol !== 'admin'){ $$('.admin-only').forEach(el => el.classList.add('hidden')); cambiarPantallaDirecta('pos'); }
    else cambiarPantallaDirecta('dashboard');
    await obtenerTasaBCV(); await cargarInventario(); inicializarTiempoReal(); generarAlertas();
  } catch(e){ console.error('[MNP] inicializarApp', e); mostrarToast("Error al iniciar: " + (e.message||e), "error"); }
}

// ==========================================
// 23. INICIALIZACIÓN BLINDADA (NUNCA SE CONGELA)
// ==========================================
function quitarSplash(){
  try {
    const s = $('#splash-screen');
    if (s){ s.classList.add('opacity-0','pointer-events-none'); setTimeout(()=>{ try{s.remove();}catch(e){} }, 700); }
  } catch(e){}
}
function mostrarLogin(){ const sl=$('#screen-login'); if(sl) sl.classList.remove('hidden'); }

window.addEventListener('DOMContentLoaded', async () => {
  // Fallback absoluto: si algo falla, a los 4s mostramos login sí o sí
  const fallback = setTimeout(() => {
    quitarSplash(); mostrarLogin();
    mostrarToast('Cargando en modo limitado. Verifica tu conexión o clave de Supabase.', 'error');
  }, 4000);

  try {
    await cargarTema();
    actualizarEstadoRed();

    let session = null;
    if (supabaseDisponible) {
      try { const r = await supabase.auth.getSession(); session = r.data?.session || null; } catch(e){ console.warn('[MNP] getSession falló', e); }
    }

    clearTimeout(fallback);
    quitarSplash();

    if (session) { await inicializarApp(session); }
    else { mostrarLogin(); }

    // Cargar inventario local como respaldo inmediato
    try {
      const l = (window.localforage ? await localforage.getItem('productos') : null);
      if (l && l.length && inventarioDB.length === 0){ inventarioDB = l; renderizarListaInventario(); }
    } catch(e){}
  } catch(err) {
    clearTimeout(fallback);
    quitarSplash(); mostrarLogin();
    console.error('[MNP] Error fatal de inicialización:', err);
    mostrarToast('Error de inicio. Revisa F12 → Console.', 'error');
  }
});

// ==========================================
// 24. WIRING DE EVENTOS (defensivo, verifica existencia)
// ==========================================
window.addEventListener('load', () => {
  try {
    const fl = $('#form-login'); if (fl) fl.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        if (!supabaseDisponible) return mostrarToast("Sin conexión a Supabase. Verifica la clave.", "error");
        const email = ($('#login-email')?.value || '').trim();
        const pass = $('#login-password')?.value || '';
        const { data, error } = await supabase.auth.signInWithPassword({ email, password: pass });
        if (error) { const le=$('#login-error'); if(le){ le.textContent = "Credenciales incorrectas."; le.classList.remove('hidden'); } reproducirSonido('error'); }
        else await inicializarApp(data.session);
      } catch(err){ const le=$('#login-error'); if(le){ le.textContent = "Error: " + (err.message||err); le.classList.remove('hidden'); } }
    });

    const bn = $('#bottom-nav'); if (bn) bn.addEventListener('click', async (e) => {
      const btn = e.target.closest('.nav-btn'); if (!btn) return;
      const p = btn.dataset.screen;
      const r = ($('#user-badge')?.textContent || '').toLowerCase();
      if ((p === 'inventario' || p === 'reportes') && r !== 'admin') return mostrarToast("Acceso denegado.", "error");
      cambiarPantallaDirecta(p);
    });

    // Búsqueda POS con debounce
    const ic = $('#input-codigo');
    if (ic) {
      ic.addEventListener('input', function(e){
        const q = this.value.trim().toLowerCase(); const c = $('#sugerencias-busqueda'); if (!c) return;
        clearTimeout(debounceTimer);
        if (q.length < 2){ c.classList.add('hidden'); return; }
        debounceTimer = setTimeout(() => {
          const r = inventarioDB.filter(p => p.nombre.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)).slice(0, 8);
          c.innerHTML = r.length === 0 ? '<p class="p-3 text-sm text-slate-400 text-center">Sin coincidencias</p>' : r.map(p => `<button onclick="seleccionarSugerencia('${escaparHTML(p.id)}')" class="w-full text-left p-3 hover:bg-slate-50 dark:hover:bg-slate-700 border-b border-slate-100 dark:border-slate-700 transition"><p class="text-sm font-bold text-slate-700 dark:text-white">${escaparHTML(p.nombre)}</p><p class="text-xs text-slate-400">Cód: ${escaparHTML(p.id)} | Stock: ${p.cantidad_total}</p></button>`).join('');
          c.classList.remove('hidden');
        }, 250);
      });
      ic.addEventListener('keypress', function(e){
        if (e.key === 'Enter'){ const q = this.value.trim(); const m = inventarioDB.find(p => p.id === q || p.nombre.toLowerCase().includes(q.toLowerCase())); if (m){ agregarAlCarrito(m.id); this.value = ''; const c=$('#sugerencias-busqueda'); if(c) c.classList.add('hidden'); } else mostrarToast("No encontrado", "error"); }
      });
    }
    document.addEventListener('click', (e) => { if (!e.target.closest('#input-codigo') && !e.target.closest('#sugerencias-busqueda')){ const c=$('#sugerencias-busqueda'); if(c) c.classList.add('hidden'); } });

    // Buscador inventario
    const bi = $('#buscador-inventario'); if (bi) bi.addEventListener('input', function(){ clearTimeout(debounceTimer); debounceTimer = setTimeout(() => renderizarListaInventario(), 200); });

    // Comparativa
    const fc = $('#filtro-comparativa'); if (fc) fc.addEventListener('change', cargarComparativa);

    // Botones varios (delegación segura por id)
    const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
    bind('#btn-alertas', toggleCentroAlertas);
    bind('#alertsClose', () => { const p=$('#centro-alertas'); if(p) p.classList.add('hidden'); });
    bind('#btnTheme', toggleDarkMode);
    bind('#btnLogout', cerrarSesion);
    bind('#btnCobrar', () => procesarVenta(false));
    bind('#btnFacturar', () => abrirModal('modal-factura'));
    bind('#btnReturn', () => abrirModal('modal-devolucion'));
    bind('#btnBluetooth', conectarImpresoraBluetooth);
    bind('#btnNewProd', abrirModalProducto);
    bind('#btnEntrada', () => abrirModalMovimiento('ENTRADA_MANUAL'));
    bind('#btnMerma', () => abrirModalMovimiento('SALIDA_MERMA'));
    bind('#btnCsv', exportarCSV);
    bind('#btnBackup', descargarRespaldo);
    bind('#btnClient', registrarClienteRapido);
    bind('#btnScan', () => iniciarScanner('input-codigo'));

    // Cierres genéricos
    $$('[data-close]').forEach(b => b.addEventListener('click', () => cerrarModal(b.dataset.close)));
    $$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m && m.id !== 'modal-confirmacion') cerrarModal(m.id); }));
    document.addEventListener('keydown', e => { if (e.key === 'Escape'){ $$('.modal:not(.hidden)').forEach(m => { if (m.id !== 'modal-confirmacion') cerrarModal(m.id); }); const dr=$('#drawer'); if(dr) dr.classList.remove('open'); const al=$('#centro-alertas'); if(al) al.classList.add('hidden'); } });

    // Confirm
    const cn=$('#confNo'); if(cn) cn.onclick = () => cerrarModal('modal-confirmacion');
    const cy=$('#confYes'); if(cy) cy.onclick = () => confirmarRespuesta(true);

    // Preview
    bind('#prevConfirm', confirmarVentaDesdePreview);

    // Teclado numérico
    $$('#teclado-numerico [data-k]').forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.k;
      if (k === 'del') teclaBorrar();
      else if (k === 'ok') teclaConfirmar();
      else teclaNumero(k);
    }));

    // Form nuevo producto
    const fnp = $('#form-nuevo-producto'); if (fnp) fnp.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        if (modoDemo) return mostrarToast("Modo Demo", "info");
        const p = { id:($('#nuevo-codigo')?.value||'').trim().substring(0,50), nombre:($('#nuevo-nombre')?.value||'').trim().substring(0,100), cantidad_total:sanearNumero($('#nuevo-stock')?.value,false,0,1000000), precio_compra:sanearNumero($('#nuevo-precio-compra')?.value,true,0,9999999), precio_venta:sanearNumero($('#nuevo-precio-venta')?.value,true,0.01,9999999), moneda_base:['USD','VES'].includes($('#nuevo-moneda')?.value)?$('#nuevo-moneda').value:'USD' };
        if (!p.id || !p.nombre || !p.precio_venta) return mostrarToast("Completa los campos obligatorios", "error");
        if (inventarioDB.find(x => x.id === p.id)) return mostrarToast("Código duplicado", "error");
        if (isOnline && supabaseDisponible){ const res = await dbQueue.agregar(() => sbCall(() => supabase.from('productos').insert([p]))); if (res.error) return mostrarToast("Error al guardar", "error"); }
        inventarioDB.push(p); if (window.localforage) await localforage.setItem('productos', inventarioDB);
        mostrarToast("Guardado", "success"); cerrarModalProducto(); renderizarListaInventario();
      } catch(err){ mostrarToast("Error: " + (err.message||err), "error"); }
    });

    // Form movimiento
    const fm = $('#form-movimiento'); if (fm) fm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        if (modoDemo) return mostrarToast("Modo Demo", "info");
        const t=$('#mov-tipo')?.value, id=$('#mov-producto')?.value, c=sanearNumero($('#mov-cantidad')?.value,false,1,1000000), m=($('#mov-motivo')?.value||'').trim().substring(0,100);
        if (!id || !c) return mostrarToast("Completa los campos", "error");
        if (isOnline && supabaseDisponible){ const res = await dbQueue.agregar(() => sbCall(() => supabase.rpc('registrar_movimiento_atomico', { p_producto_id:id, p_tipo:t, p_cantidad:c, p_motivo:m }))); if (res.error || res.data?.exito===false) return mostrarToast(res.data?.mensaje||"Error","error"); }
        else { const inv=JSON.parse(JSON.stringify(inventarioDB)); const p=inv.find(x=>x.id===id); if(p){ let n=t==='ENTRADA_MANUAL'?p.cantidad_total+c:p.cantidad_total-c; if(n<0)return mostrarToast("Stock insuficiente","error"); p.cantidad_total=n; inventarioDB=inv; if(window.localforage) await localforage.setItem('productos',inventarioDB);} }
        mostrarToast("Registrado","success"); cerrarModalMovimiento(); await cargarInventario();
      } catch(err){ mostrarToast("Error: "+(err.message||err),"error"); }
    });

    // Form cliente modal
    const fcl = $('#form-cliente'); if (fcl) fcl.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const c = { id:($('#cli-id')?.value||'').trim(), nombre:($('#cli-nombre')?.value||'').trim(), telefono:($('#cli-telefono')?.value||'').trim() };
        if (!c.id || !c.nombre) return mostrarToast("Cédula y nombre obligatorios", "error");
        if (isOnline && !modoDemo && supabaseDisponible){ try { await supabase.from('clientes').upsert([c]); } catch(e){} }
        clienteActual = c; const ci=$('#pos-cliente-id'); if(ci) ci.value=c.id;
        const cn=$('#pos-cliente-nombre'); if(cn) cn.classList.remove('hidden');
        const span = cn?.querySelector('span'); if(span) span.textContent = c.nombre;
        cerrarModalCliente(); mostrarToast("Cliente registrado","success");
      } catch(err){ mostrarToast("Error","error"); }
    });

    // Form factura
    const ff = $('#form-factura') || document.querySelector('#modal-factura form'); 
    const btnFact = document.querySelector('#modal-factura button[onclick*="emitirFacturaElectronica"]');
    // El botón de factura ya tiene onclick inline; aseguramos que existir la función
    // Form devolución
    const fr = document.querySelector('#modal-devolucion button[onclick*="procesarDevolucion"]');

    // Reportes
    bind('#btnReportes', cargarReportes);
    const btnGen = document.querySelector('#screen-reportes button[onclick*="cargarReportes"]');

    console.log('%c[MNP] Sistema inicializado correctamente', 'color:#10b981;font-weight:bold');
    console.log('[MNP] Supabase:', supabaseDisponible ? 'conectado' : 'NO disponible (modo local)');
  } catch(e){ console.error('[MNP] Error en wiring de eventos:', e); }
});

// Funciones globales expuestas (para onclick inline del HTML)
window.seleccionarSugerencia = function(id){ agregarAlCarrito(id); const ic=$('#input-codigo'); if(ic) ic.value=''; const c=$('#sugerencias-busqueda'); if(c) c.classList.add('hidden'); };
window.cambiarCant = cambiarCant;
window.editarCantidadTeclado = editarCantidadTeclado;
window.abrirConteoFisico = abrirConteoFisico;
window.verHistorialProducto = verHistorialProducto;
window.eliminarProducto = eliminarProducto;
window.abrirModal = abrirModal;
window.cerrarModal = cerrarModal;
window.teclaNumero = teclaNumero;
window.teclaBorrar = teclaBorrar;
window.teclaConfirmar = teclaConfirmar;
window.confirmarRespuesta = confirmarRespuesta;
window.procesarVenta = procesarVenta;
window.cerrarPreview = cerrarPreview;
window.confirmarVentaDesdePreview = confirmarVentaDesdePreview;
window.emitirFacturaElectronica = emitirFacturaElectronica;
window.procesarDevolucion = procesarDevolucion;
window.conectarImpresoraBluetooth = conectarImpresoraBluetooth;
window.iniciarScanner = iniciarScanner;
window.detenerScanner = detenerScanner;
window.abrirModalProducto = abrirModalProducto;
window.cerrarModalProducto = cerrarModalProducto;
window.abrirModalMovimiento = abrirModalMovimiento;
window.cerrarModalMovimiento = cerrarModalMovimiento;
window.abrirModalCliente = abrirModalCliente;
window.cerrarModalCliente = cerrarModalCliente;
window.registrarClienteRapido = registrarClienteRapido;
window.exportarCSV = exportarCSV;
window.descargarRespaldo = descargarRespaldo;
window.cargarReportes = cargarReportes;
window.cargarComparativa = cargarComparativa;
window.toggleCentroAlertas = toggleCentroAlertas;
window.toggleDarkMode = toggleDarkMode;
window.cerrarSesion = cerrarSesion;
window.entrarModoDemo = entrarModoDemo;
window.renderizarListaInventario = renderizarListaInventario;

// Manejo global de errores no capturados (evita que la app muera en silencio)
window.addEventListener('error', (e) => { console.error('[MNP] Error global:', e.error || e.message); });
window.addEventListener('unhandledrejection', (e) => { console.warn('[MNP] Promesa rechazada:', e.reason); try { e.preventDefault(); } catch(_){} });
