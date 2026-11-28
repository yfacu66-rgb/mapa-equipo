/* ------------------------------------------------------------------
   MAPA DE EQUIPO — posiciones compartidas sobre terreno 3D offline
   El mapa vive en el teléfono. Por la red sólo viajan 7 bytes por
   posición, así que anda con señal mínima (2G alcanza).
------------------------------------------------------------------- */
'use strict';

/* ---------- equipos y tipos de marca ---------- */
const EQUIPOS = [
  { id: 'azul',   nom: 'Azul',     color: 0x2f7dff, css: '#2f7dff' },
  { id: 'rojo',   nom: 'Rojo',     color: 0xe74c3c, css: '#e74c3c' },
  { id: 'verde',  nom: 'Verde',    color: 0x27ae60, css: '#27ae60' },
  { id: 'amaril', nom: 'Amarillo', color: 0xf1c40f, css: '#f1c40f' },
];
const TIPOS = [
  { id: 'enemigo',  nom: 'Enemigo',  color: 0xe74c3c, css: '#e74c3c', ic: '✖' },
  { id: 'aliado',   nom: 'Aliado',   color: 0x2f7dff, css: '#2f7dff', ic: '●' },
  { id: 'objetivo', nom: 'Objetivo', color: 0xffd400, css: '#ffd400', ic: '◆' },
  { id: 'peligro',  nom: 'Peligro',  color: 0xe67e22, css: '#e67e22', ic: '⚠' },
];
const eq = id => EQUIPOS.find(e => e.id === id) || EQUIPOS[0];
const tipoDe = id => TIPOS.find(t => t.id === id) || TIPOS[0];

/* ---------- ajustes guardados ---------- */
const LS = 'mapaequipo.v1.';
const guardar = (k, v) => { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) {} };
const leer = (k, pordef) => {
  try { const v = localStorage.getItem(LS + k); return v === null ? pordef : JSON.parse(v); }
  catch (e) { return pordef; }
};

const cfg = {
  id:        leer('id', null) || Math.random().toString(36).slice(2, 8),
  nombre:    leer('nombre', ''),
  equipo:    leer('equipo', 'azul'),
  sala:      leer('sala', ''),
  ex:        leer('ex', 1.8),
  intervalo: leer('intervalo', 6),
  zona:      leer('zona', null),
};
guardar('id', cfg.id);

/* ---------- estado vivo ---------- */
const jugadores = new Map();
const marcas    = new Map();
let yo = { lat: null, lon: null, prec: null, rumbo: null, t: 0 };
let pendientes = leer('pendientes', []);
let seguirme = false, modoMarcar = null, marcarTocando = true;
let cliente = null, conectado = false;

/* ---------- zona activa ---------- */
const M_LAT = 110574;
let Z = null, alturas = null, M_LON = 1;
let N = 0, ANCHO = 0, ALTO = 0, ZBASE = 0;

const aLonLat = (x, y) => [Z.lon0 + x / M_LON, Z.lat0 + y / M_LAT];
const aXY = (lon, lat) => [(lon - Z.lon0) * M_LON, (lat - Z.lat0) * M_LAT];
const dentro = (x, y) => Math.abs(x) <= ANCHO / 2 && Math.abs(y) <= ALTO / 2;

function hEn(x, y) {
  const u = (x / ANCHO + 0.5) * (N - 1);
  const v = (0.5 - y / ALTO) * (N - 1);
  const j = Math.max(0, Math.min(N - 2, Math.floor(u)));
  const i = Math.max(0, Math.min(N - 2, Math.floor(v)));
  const fu = Math.max(0, Math.min(1, u - j)), fv = Math.max(0, Math.min(1, v - i));
  const a = alturas[i * N + j],       b = alturas[i * N + j + 1];
  const c = alturas[(i + 1) * N + j], d = alturas[(i + 1) * N + j + 1];
  return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv - ZBASE;
}

/* distancia y rumbo entre dos lat/lon (planos: alcanza para pocos km) */
function distancia(la1, lo1, la2, lo2) {
  return Math.hypot((lo2 - lo1) * M_LON, (la2 - la1) * M_LAT);
}
function rumboA(la1, lo1, la2, lo2) {
  return (Math.atan2((lo2 - lo1) * M_LON, (la2 - la1) * M_LAT) * 180 / Math.PI + 360) % 360;
}
const ROSA = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const cardinal = g => ROSA[Math.round(g / 45) % 8];

/* ================================================================
   1. ESCENA 3D
================================================================= */
const lienzo = document.getElementById('lienzo');
const rend = new THREE.WebGLRenderer({ canvas: lienzo, antialias: true });
rend.setPixelRatio(Math.min(devicePixelRatio, 2));

const escena = new THREE.Scene();
escena.background = new THREE.Color(0x0b1118);
escena.fog = new THREE.Fog(0x0b1118, 2200, 6000);

const cam = new THREE.PerspectiveCamera(50, 1, 1, 20000);
cam.position.set(0, 950, 1250);

const orbita = new THREE.OrbitControls(cam, lienzo);
orbita.enableDamping = true;
orbita.dampingFactor = 0.08;
orbita.maxPolarAngle = Math.PI * 0.492;
orbita.minDistance = 50;
orbita.maxDistance = 7000;

escena.add(new THREE.HemisphereLight(0xffffff, 0x2d3f52, 0.95));
const sol = new THREE.DirectionalLight(0xffffff, 0.55);
sol.position.set(-1, 2, 1.2);
escena.add(sol);

const capaMarcadores = new THREE.Group();
escena.add(capaMarcadores);

let grupoTerreno = null, terreno = null, urlTextura = null;

/* ================================================================
   2. MONTAR UNA ZONA (se puede cambiar en cualquier momento)
================================================================= */
const COLOR_OSM = {
  camino: 0xd98841, huella: 0xb8732f, arroyo: 0x3aa0ff,
  agua: 0x1e90ff, presa: 0x000000, edificio: 0xffffff,
};

function tirarZonaAnterior() {
  if (!grupoTerreno) return;
  grupoTerreno.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      if (o.material.map) o.material.map.dispose();
      o.material.dispose();
    }
  });
  escena.remove(grupoTerreno);
  grupoTerreno = terreno = null;
  if (urlTextura) { URL.revokeObjectURL(urlTextura); urlTextura = null; }
}

function montarZona(z) {
  tirarZonaAnterior();

  Z = z;
  M_LON = 111320 * Math.cos(z.lat0 * Math.PI / 180);
  N = z.n; ANCHO = z.anchoM; ALTO = z.altoM; ZBASE = z.zBase;

  const i16 = z.alturasDm instanceof Int16Array
    ? z.alturasDm : new Int16Array(z.alturasDm);
  alturas = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) alturas[i] = i16[i] / 10;

  grupoTerreno = new THREE.Group();
  escena.add(grupoTerreno);

  /* --- malla --- */
  const geo = new THREE.PlaneGeometry(ANCHO, ALTO, N - 1, N - 1);
  const p = geo.attributes.position;
  for (let k = 0; k < p.count; k++) p.setZ(k, alturas[k] - ZBASE);
  geo.computeVertexNormals();

  const mat = new THREE.MeshLambertMaterial({ color: 0x8a9480 });
  terreno = new THREE.Mesh(geo, mat);
  terreno.rotation.x = -Math.PI / 2;
  grupoTerreno.add(terreno);

  if (z.textura) {
    urlTextura = URL.createObjectURL(z.textura);
    new THREE.TextureLoader().load(urlTextura, t => {
      t.anisotropy = rend.capabilities.getMaxAnisotropy();
      mat.map = t; mat.color.set(0xffffff); mat.needsUpdate = true;
    });
  }

  /* --- faldón lateral --- */
  const hf = Math.max(260, (z.zMax - z.zBase) * 2);
  const faldon = new THREE.Mesh(
    new THREE.BoxGeometry(ANCHO, hf, ALTO),
    new THREE.MeshLambertMaterial({ color: 0x1b2836 })
  );
  faldon.position.y = -hf / 2 - 2;
  grupoTerreno.add(faldon);

  /* --- caminos, agua y presas --- */
  for (const f of (z.osm || [])) {
    const pts = [];
    for (const [lon, lat] of f.p) {
      const [x, y] = aXY(lon, lat);
      if (!dentro(x, y)) continue;
      pts.push(new THREE.Vector3(x, hEn(x, y) + 2.5, -y));
    }
    if (pts.length < 2) continue;
    grupoTerreno.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: COLOR_OSM[f.t] || 0x888888 })
    ));
  }

  /* --- borde de la zona cubierta --- */
  {
    const w = ANCHO / 2, h = ALTO / 2, pts = [];
    const esq = [[-w, -h], [w, -h], [w, h], [-w, h], [-w, -h]];
    for (let i = 0; i < esq.length - 1; i++) {
      const [ax, ay] = esq[i], [bx, by] = esq[i + 1];
      for (let k = 0; k <= 40; k++) {
        const x = ax + (bx - ax) * k / 40, y = ay + (by - ay) * k / 40;
        pts.push(new THREE.Vector3(x, hEn(x, y) + 4, -y));
      }
    }
    grupoTerreno.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x4a6076 })
    ));
  }

  escena.fog.near = Math.max(1200, ANCHO * 0.9);
  escena.fog.far = ANCHO * 2.6;
  orbita.maxDistance = Math.max(3000, ANCHO * 2);

  aplicarRelieve();
  $('zona').textContent = z.titulo;
  $('avisoDatos').textContent =
    Math.round(z.anchoM) + ' × ' + Math.round(z.altoM) + ' m · alturas de ' +
    Math.round(z.zBase) + ' a ' + Math.round(z.zMax) + ' m · bajada el ' + (z.generado || '—') +
    '. Imagen Esri, alturas Mapzen, caminos OpenStreetMap. Guardada en el teléfono: ' +
    'por la red sólo viajan 7 bytes por posición.';
  mirarA(z.lat0, z.lon0, false);
}

function aplicarRelieve() {
  if (!grupoTerreno) return;
  grupoTerreno.scale.y = cfg.ex;
  for (const j of jugadores.values()) colocar(j.obj, j.lat, j.lon, 14);
  for (const m of marcas.values()) colocar(m.obj, m.lat, m.lon, 10);
  if (objYo && yo.lat != null) {
    colocar(objYo, yo.lat, yo.lon, 14);
    colocar(anilloPrec, yo.lat, yo.lon, 1.5);
  }
}

function colocar(obj, lat, lon, alto) {
  if (!obj || !Z) return;
  const [x, y] = aXY(lon, lat);
  obj.position.set(x, hEn(x, y) * cfg.ex + alto, -y);
  obj.visible = dentro(x, y);
}

/* ================================================================
   3. MARCADORES 3D
================================================================= */
function hacerPin(color, grande) {
  const g = new THREE.Group();
  const r = grande ? 9 : 7, alto = grande ? 22 : 17;
  const cono = new THREE.Mesh(new THREE.ConeGeometry(r, alto, 8),
    new THREE.MeshLambertMaterial({ color }));
  cono.rotation.x = Math.PI;
  cono.position.y = alto / 2;
  g.add(cono);
  const tallo = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 200, 4),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45 }));
  tallo.position.y = -100;
  g.add(tallo);
  return g;
}

/* el anillo de precisión va suelto para que mida metros de verdad
   y no lo afecte el escalado de los pines con la distancia */
let objYo = hacerPin(0xffd400, true);
objYo.visible = false;
capaMarcadores.add(objYo);

let anilloPrec = new THREE.Mesh(
  new THREE.RingGeometry(0.97, 1, 48),
  new THREE.MeshBasicMaterial({ color: 0xffd400, transparent: true, opacity: 0.5, side: THREE.DoubleSide })
);
anilloPrec.rotation.x = -Math.PI / 2;
anilloPrec.visible = false;
escena.add(anilloPrec);

function escalarMarcadores() {
  const ajusta = obj => {
    if (!obj || !obj.visible) return;
    const d = cam.position.distanceTo(obj.position);
    obj.scale.setScalar(Math.max(0.55, Math.min(4.5, d / 430)));
  };
  for (const j of jugadores.values()) ajusta(j.obj);
  for (const m of marcas.values()) ajusta(m.obj);
  ajusta(objYo);
}

/* ================================================================
   4. ETIQUETAS SOBRE EL 3D
================================================================= */
const capaEti = document.getElementById('etiquetas');
const etiquetas = new Map();

function etiqueta(clave, texto, css, sub) {
  let d = etiquetas.get(clave);
  if (!d) {
    d = document.createElement('div');
    d.className = 'eti';
    capaEti.appendChild(d);
    etiquetas.set(clave, d);
  }
  d.style.background = css;
  d.style.color = (css === '#ffd400' || css === '#f1c40f') ? '#111' : '#fff';
  d.innerHTML = '';
  d.appendChild(document.createTextNode(texto));
  if (sub) { const s = document.createElement('small'); s.textContent = ' ' + sub; d.appendChild(s); }
  return d;
}
function borrarEtiqueta(clave) {
  const d = etiquetas.get(clave);
  if (d) { d.remove(); etiquetas.delete(clave); }
}

const _v = new THREE.Vector3();
function ubicarEtiquetas() {
  const an = lienzo.clientWidth, al = lienzo.clientHeight;
  const pintar = (clave, obj, dy) => {
    const d = etiquetas.get(clave);
    if (!d) return;
    if (!obj || !obj.visible) { d.style.display = 'none'; return; }
    obj.getWorldPosition(_v);
    _v.y += dy;
    _v.project(cam);
    if (_v.z > 1) { d.style.display = 'none'; return; }
    d.style.display = 'block';
    const w = d.offsetWidth || 60;
    d.style.left = Math.max(w / 2 + 4, Math.min(an - w / 2 - 4, (_v.x * 0.5 + 0.5) * an)) + 'px';
    d.style.top = Math.max(36, Math.min(al - 72, (-_v.y * 0.5 + 0.5) * al)) + 'px';
  };
  for (const j of jugadores.values()) pintar('j' + j.id, j.obj, 26);
  for (const m of marcas.values()) pintar('m' + m.mid, m.obj, 22);
  pintar('yo', objYo, 30);
}

/* ================================================================
   5. JUGADORES Y MARCAS
================================================================= */
function verJugador(id, datos) {
  let j = jugadores.get(id);
  if (!j) {
    j = { id, nombre: '', equipo: 'azul', lat: null, lon: null, prec: null, visto: 0, obj: null };
    jugadores.set(id, j);
  }
  Object.assign(j, datos);
  if (j.lat == null) return;
  const color = eq(j.equipo).color;
  if (!j.obj) { j.obj = hacerPin(color, false); capaMarcadores.add(j.obj); }
  else { j.obj.children[0].material.color.setHex(color); j.obj.children[1].material.color.setHex(color); }
  colocar(j.obj, j.lat, j.lon, 14);
  etiqueta('j' + id, j.nombre || '¿?', eq(j.equipo).css);
  refrescarPaneles();
}
function sacarJugador(id) {
  const j = jugadores.get(id);
  if (!j) return;
  if (j.obj) capaMarcadores.remove(j.obj);
  borrarEtiqueta('j' + id);
  jugadores.delete(id);
  refrescarPaneles();
}

function verMarca(mid, m) {
  let x = marcas.get(mid);
  const t = tipoDe(m.tipo);
  if (!x) {
    x = { mid, obj: hacerPin(t.color, false) };
    capaMarcadores.add(x.obj);
    marcas.set(mid, x);
  }
  Object.assign(x, m);
  x.obj.children[0].material.color.setHex(t.color);
  x.obj.children[1].material.color.setHex(t.color);
  colocar(x.obj, x.lat, x.lon, 10);
  etiqueta('m' + mid, t.ic + ' ' + t.nom.toUpperCase(), t.css, x.nota || '');
  refrescarPaneles();
}
function sacarMarca(mid) {
  const x = marcas.get(mid);
  if (!x) return;
  capaMarcadores.remove(x.obj);
  borrarEtiqueta('m' + mid);
  marcas.delete(mid);
  guardarMarcasLocales();
  refrescarPaneles();
}

function guardarMarcasLocales() {
  const lista = [];
  for (const m of marcas.values())
    lista.push({ mid: m.mid, tipo: m.tipo, lat: m.lat, lon: m.lon, por: m.por, nota: m.nota, t: m.t });
  guardar('marcas', lista.slice(-200));
}
function cargarMarcasLocales() {
  for (const m of leer('marcas', [])) verMarca(m.mid, m);
}

/* ================================================================
   6. GPS
================================================================= */
const pGps = document.getElementById('pGps'), txtGps = document.getElementById('txtGps');
let vigilanciaGps = null;

function arrancarGps() {
  if (!navigator.geolocation) { estadoGps('mal', 'sin GPS'); return; }
  if (vigilanciaGps !== null) navigator.geolocation.clearWatch(vigilanciaGps);
  estadoGps('medio', 'buscando');
  vigilanciaGps = navigator.geolocation.watchPosition(pos => {
    const c = pos.coords;
    yo = {
      lat: c.latitude, lon: c.longitude,
      prec: c.accuracy != null ? Math.round(c.accuracy) : null,
      rumbo: (c.heading != null && !isNaN(c.heading)) ? c.heading : yo.rumbo,
      t: Date.now(),
    };
    if (!Z) return;
    const [x, y] = aXY(yo.lon, yo.lat);
    if (!dentro(x, y)) {
      estadoGps('medio', 'fuera de zona');
      objYo.visible = false;
      anilloPrec.visible = false;
    } else {
      estadoGps(yo.prec != null && yo.prec <= 25 ? 'ok' : 'medio', '±' + (yo.prec ?? '?') + ' m');
      objYo.visible = true;
      colocar(objYo, yo.lat, yo.lon, 14);
      colocar(anilloPrec, yo.lat, yo.lon, 1.5);
      const r = Math.max(6, yo.prec || 10);
      anilloPrec.scale.set(r, r, r);
      etiqueta('yo', cfg.nombre || 'Yo', '#ffd400');
      if (seguirme) mirarA(yo.lat, yo.lon, true);
    }
    refrescarPaneles();
  }, err => {
    estadoGps('mal', err.code === 1 ? 'sin permiso' : 'sin señal GPS');
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}
function estadoGps(clase, txt) {
  pGps.className = 'punto ' + clase;
  txtGps.textContent = txt;
}

/* ================================================================
   7. SINCRONIZACIÓN (MQTT sobre WebSocket — paquetes de 7 bytes)
================================================================= */
const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];
let brokerIdx = 0;
const pRed = document.getElementById('pRed'), txtRed = document.getElementById('txtRed');
const base = () => 'pcero1/' + cfg.sala + '/';
function estadoRed(clase, txt) { pRed.className = 'punto ' + clase; txtRed.textContent = txt; }

function conectar() {
  if (!cfg.sala) { estadoRed('mal', 'sin sala'); return; }
  if (cliente) { try { cliente.end(true); } catch (e) {} cliente = null; }
  estadoRed('medio', 'conectando');
  try {
    cliente = mqtt.connect(BROKERS[brokerIdx], {
      clientId: 'pc_' + cfg.id + '_' + Math.random().toString(36).slice(2, 6),
      keepalive: 45, reconnectPeriod: 5000, connectTimeout: 15000, clean: true,
    });
  } catch (e) { estadoRed('mal', 'sin red'); return; }

  cliente.on('connect', () => {
    conectado = true;
    estadoRed('ok', 'en línea');
    cliente.subscribe(base() + '#', { qos: 0 });
    anunciarme();
    vaciarPendientes();
  });
  cliente.on('reconnect', () => estadoRed('medio', 'reconectando'));
  cliente.on('close', () => { conectado = false; estadoRed('mal', 'sin red'); });
  cliente.on('error', () => {
    conectado = false;
    estadoRed('mal', 'sin red');
    brokerIdx = (brokerIdx + 1) % BROKERS.length;
  });
  cliente.on('message', recibir);
}

/* las posiciones se mandan en metros desde el centro de la zona:
   así entran en 7 bytes en vez de los ~60 que ocuparían en texto */
function empaquetar(lat, lon, prec, rumbo) {
  const b = new DataView(new ArrayBuffer(7));
  const [x, y] = aXY(lon, lat);
  b.setUint8(0, 1 | (EQUIPOS.findIndex(e => e.id === cfg.equipo) << 4));
  b.setInt16(1, Math.max(-32000, Math.min(32000, Math.round(x * 10))), true);
  b.setInt16(3, Math.max(-32000, Math.min(32000, Math.round(y * 10))), true);
  b.setUint8(5, Math.min(255, Math.round(prec ?? 255)));
  b.setUint8(6, rumbo == null ? 255 : Math.round(((rumbo % 360) + 360) % 360 / 2));
  return new Uint8Array(b.buffer);
}
function desempaquetar(u8) {
  if (!u8 || u8.length < 7) return null;
  const b = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const f = b.getUint8(0);
  if ((f & 1) !== 1) return null;
  const [lon, lat] = aLonLat(b.getInt16(1, true) / 10, b.getInt16(3, true) / 10);
  const pr = b.getUint8(5), ru = b.getUint8(6);
  return {
    lat, lon,
    prec: pr === 255 ? null : pr,
    rumbo: ru === 255 ? null : ru * 2,
    equipo: (EQUIPOS[(f >> 4) & 15] || EQUIPOS[0]).id,
  };
}

function recibir(topico, carga) {
  const resto = topico.slice(base().length);
  const barra = resto.indexOf('/');
  if (barra < 0) return;
  const clase = resto.slice(0, barra), quien = resto.slice(barra + 1);

  if (clase === 'p') {
    if (quien === cfg.id || !Z) return;
    const d = desempaquetar(new Uint8Array(carga));
    if (!d) return;
    verJugador(quien, { lat: d.lat, lon: d.lon, prec: d.prec, rumbo: d.rumbo, equipo: d.equipo, visto: Date.now() });

  } else if (clase === 'u') {
    if (quien === cfg.id) return;
    if (!carga || !carga.length) { sacarJugador(quien); return; }
    try {
      const u = JSON.parse(new TextDecoder().decode(carga));
      const j = jugadores.get(quien) || {};
      verJugador(quien, { nombre: u.n || '', equipo: u.e || j.equipo || 'azul', visto: j.visto || 0 });
    } catch (e) {}

  } else if (clase === 'm') {
    if (!carga || !carga.length) { sacarMarca(quien); return; }
    try {
      const m = JSON.parse(new TextDecoder().decode(carga));
      verMarca(quien, { tipo: m.k, lat: m.la, lon: m.lo, por: m.p || '', nota: m.x || '', t: m.t || Date.now() });
      guardarMarcasLocales();
    } catch (e) {}
  }
}

function anunciarme() {
  if (!conectado) return;
  cliente.publish(base() + 'u/' + cfg.id, JSON.stringify({ n: cfg.nombre, e: cfg.equipo }),
    { qos: 0, retain: true });
}

let ultimoEnvio = 0, ultimaPos = null;
function mandarPosicion(forzar) {
  if (!conectado || yo.lat == null || !Z) return;
  const ahora = Date.now();
  const movido = !ultimaPos || distancia(ultimaPos.lat, ultimaPos.lon, yo.lat, yo.lon) > 3;
  if (!forzar && !movido && ahora - ultimoEnvio < 30000) return;
  if (!forzar && ahora - ultimoEnvio < cfg.intervalo * 1000) return;
  cliente.publish(base() + 'p/' + cfg.id, empaquetar(yo.lat, yo.lon, yo.prec, yo.rumbo),
    { qos: 0, retain: false });
  ultimoEnvio = ahora;
  ultimaPos = { lat: yo.lat, lon: yo.lon };
}
setInterval(() => mandarPosicion(false), 1000);
setInterval(anunciarme, 90000);

function publicarMarca(m) {
  const carga = JSON.stringify({
    k: m.tipo, la: +m.lat.toFixed(6), lo: +m.lon.toFixed(6), p: m.por, x: m.nota, t: m.t });
  if (conectado) {
    cliente.publish(base() + 'm/' + m.mid, carga, { qos: 1, retain: true });
  } else {
    pendientes.push({ mid: m.mid, carga });
    guardar('pendientes', pendientes);
    avisar('Sin red: la marca se manda apenas vuelva la señal');
  }
}
function vaciarPendientes() {
  if (!conectado || !pendientes.length) return;
  for (const p of pendientes) cliente.publish(base() + 'm/' + p.mid, p.carga, { qos: 1, retain: true });
  avisar(pendientes.length + ' marca(s) enviadas');
  pendientes = [];
  guardar('pendientes', pendientes);
}
function borrarMarcaRemota(mid) {
  if (conectado) cliente.publish(base() + 'm/' + mid, '', { qos: 1, retain: true });
  sacarMarca(mid);
}

/* jugadores que dejaron de aparecer */
setInterval(() => {
  const ahora = Date.now();
  for (const j of [...jugadores.values()]) {
    if (!j.visto) continue;
    const seg = (ahora - j.visto) / 1000;
    if (seg > 900) { sacarJugador(j.id); continue; }
    const d = etiquetas.get('j' + j.id);
    if (d) d.style.opacity = seg > 60 ? 0.45 : 1;
  }
  refrescarPaneles();
}, 5000);

/* ================================================================
   8. CÁMARA
================================================================= */
function mirarA(lat, lon, suave) {
  if (!Z) return;
  const [x, y] = aXY(lon, lat);
  const destino = new THREE.Vector3(x, hEn(x, y) * cfg.ex, -y);
  const d = cam.position.clone().sub(orbita.target);
  orbita.target.copy(destino);
  cam.position.copy(destino).add(suave ? d : new THREE.Vector3(0, ANCHO * 0.35, ANCHO * 0.45));
  orbita.update();
}
function vistaCenital() {
  const t = orbita.target.clone();
  cam.position.set(t.x, t.y + ANCHO * 0.8, t.z - 0.001);
  orbita.update();
}
function norteArriba() {
  const t = orbita.target.clone();
  const d = cam.position.distanceTo(t);
  cam.position.set(t.x, t.y + d * 0.62, t.z + d * 0.78);
  orbita.update();
}

/* ================================================================
   9. TOCAR EL MAPA PARA MARCAR
================================================================= */
const rayo = new THREE.Raycaster();
const pan = new THREE.Vector2();
let tocoEn = null;

lienzo.addEventListener('pointerdown', e => { tocoEn = { x: e.clientX, y: e.clientY, t: Date.now() }; });
lienzo.addEventListener('pointerup', e => {
  if (!tocoEn) return;
  const movido = Math.hypot(e.clientX - tocoEn.x, e.clientY - tocoEn.y);
  const rapido = Date.now() - tocoEn.t < 500;
  tocoEn = null;
  if (!modoMarcar || !marcarTocando || movido > 12 || !rapido || !terreno) return;

  pan.x = (e.clientX / lienzo.clientWidth) * 2 - 1;
  pan.y = -(e.clientY / lienzo.clientHeight) * 2 + 1;
  rayo.setFromCamera(pan, cam);
  const golpe = rayo.intersectObject(terreno, false)[0];
  if (!golpe) { avisar('Tocá sobre el terreno'); return; }
  const [lon, lat] = aLonLat(golpe.point.x, -golpe.point.z);
  nuevaMarca(lat, lon);
});

function nuevaMarca(lat, lon) {
  const mid = cfg.id + '-' + Date.now().toString(36);
  const m = {
    mid, tipo: modoMarcar, lat, lon,
    por: cfg.nombre || '¿?',
    nota: $('notaMarca').value.trim(),
    t: Date.now(),
  };
  verMarca(mid, m);
  guardarMarcasLocales();
  publicarMarca(m);
  avisar(tipoDe(m.tipo).nom + ' marcado');
  $('notaMarca').value = '';
  salirDeMarcar();
}
function salirDeMarcar() {
  modoMarcar = null;
  $('btMarcar').classList.remove('on');
  cerrar('panelMarcar');
}

/* ================================================================
   10. INTERFAZ
================================================================= */
function $(id) { return document.getElementById(id); }
const abrir = id => { cerrarTodo(); $(id).classList.add('abierto'); };
const cerrar = id => $(id).classList.remove('abierto');
const cerrarTodo = () => document.querySelectorAll('.panel').forEach(p => p.classList.remove('abierto'));
document.querySelectorAll('[data-cierra]').forEach(b =>
  b.addEventListener('click', () => cerrar(b.dataset.cierra)));

let tiempoTostada = null;
function avisar(txt) {
  const t = $('tostada');
  t.textContent = txt;
  t.style.display = 'block';
  clearTimeout(tiempoTostada);
  tiempoTostada = setTimeout(() => { t.style.display = 'none'; }, 2800);
}

$('btYo').addEventListener('click', () => {
  if (yo.lat == null) { avisar('Todavía no hay posición GPS'); return; }
  mirarA(yo.lat, yo.lon, false);
});
$('btMarcar').addEventListener('click', () => {
  if ($('panelMarcar').classList.contains('abierto')) { salirDeMarcar(); return; }
  abrir('panelMarcar');
});
$('btEquipo').addEventListener('click', () => { abrir('panelEquipo'); pintarEquipo(); });
$('btMarcas').addEventListener('click', () => { abrir('panelMarcas'); pintarMarcas(); });
$('btAjustes').addEventListener('click', () => abrir('panelAjustes'));
$('zona').addEventListener('click', () => { abrir('panelZonas'); pintarZonas(); });

/* --- tipos de marca --- */
{
  const cont = $('tipos');
  for (const t of TIPOS) {
    const b = document.createElement('button');
    b.className = 'tipo';
    b.style.background = t.css;
    if (t.id === 'objetivo') b.style.color = '#111';
    b.innerHTML = '<span style="font-size:19px">' + t.ic + '</span>' + t.nom;
    b.addEventListener('click', () => {
      modoMarcar = t.id;
      cont.querySelectorAll('.tipo').forEach(x => x.classList.remove('sel'));
      b.classList.add('sel');
      $('btMarcar').classList.add('on');
      $('avisoMarca').textContent = marcarTocando
        ? 'Tocá el punto en el terreno para poner "' + t.nom + '".'
        : 'Tocá "Acá donde estoy" para poner "' + t.nom + '" en tu posición.';
    });
    cont.appendChild(b);
  }
}
$('btMarcaTocar').addEventListener('click', () => {
  marcarTocando = true;
  $('btMarcaTocar').classList.add('on'); $('btMarcaAca').classList.remove('on');
  $('avisoMarca').textContent = 'Tocá el punto en el terreno.';
});
$('btMarcaAca').addEventListener('click', () => {
  if (!modoMarcar) { avisar('Elegí primero qué querés marcar'); return; }
  if (yo.lat == null) { avisar('Todavía no hay posición GPS'); return; }
  nuevaMarca(yo.lat, yo.lon);
});

/* --- listas --- */
const haceCuanto = t => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'hace ' + s + ' s';
  if (s < 3600) return 'hace ' + Math.round(s / 60) + ' min';
  return 'hace ' + Math.round(s / 3600) + ' h';
};
function refrescarPaneles() {
  if ($('panelEquipo').classList.contains('abierto')) pintarEquipo();
  if ($('panelMarcas').classList.contains('abierto')) pintarMarcas();
}
function filaLista(colorCss, nombre, sub) {
  const d = document.createElement('div');
  d.className = 'item';
  d.innerHTML = '<span class="bolita"></span><span class="txt"><span class="nom"></span><span class="sub"></span></span>';
  d.querySelector('.bolita').style.background = colorCss;
  d.querySelector('.nom').textContent = nombre;
  d.querySelector('.sub').textContent = sub;
  return d;
}
function boton(txt, fn) {
  const b = document.createElement('button');
  b.className = 'acc'; b.textContent = txt;
  b.addEventListener('click', fn);
  return b;
}

function pintarEquipo() {
  const c = $('listaEquipo');
  c.innerHTML = '';
  const filas = [];
  if (yo.lat != null) filas.push({ yo: true, nombre: cfg.nombre || 'Yo', equipo: cfg.equipo, lat: yo.lat, lon: yo.lon, visto: yo.t, prec: yo.prec });
  for (const j of jugadores.values()) if (j.lat != null) filas.push(j);
  if (!filas.length) { c.innerHTML = '<div class="vacio">Nadie más en la sala todavía.</div>'; return; }
  for (const j of filas) {
    let sub = j.visto ? haceCuanto(j.visto) : 'sin posición';
    if (!j.yo && yo.lat != null) {
      sub = Math.round(distancia(yo.lat, yo.lon, j.lat, j.lon)) + ' m al ' +
        cardinal(rumboA(yo.lat, yo.lon, j.lat, j.lon)) + ' · ' + sub;
    }
    if (j.prec) sub += ' · ±' + j.prec + ' m';
    const d = filaLista(eq(j.equipo).css, (j.nombre || '¿?') + (j.yo ? ' (vos)' : ''), sub);
    d.appendChild(boton('Ver', () => { mirarA(j.lat, j.lon, false); cerrarTodo(); }));
    c.appendChild(d);
  }
}

function pintarMarcas() {
  const c = $('listaMarcas');
  c.innerHTML = '';
  const lista = [...marcas.values()].sort((a, b) => b.t - a.t);
  if (!lista.length) { c.innerHTML = '<div class="vacio">No hay marcas todavía.</div>'; return; }
  for (const m of lista) {
    const t = tipoDe(m.tipo);
    let sub = (m.por ? m.por + ' · ' : '') + haceCuanto(m.t);
    if (yo.lat != null) sub = Math.round(distancia(yo.lat, yo.lon, m.lat, m.lon)) + ' m al ' +
      cardinal(rumboA(yo.lat, yo.lon, m.lat, m.lon)) + ' · ' + sub;
    const d = filaLista(t.css, t.nom + (m.nota ? ' — ' + m.nota : ''), sub);
    d.appendChild(boton('Ver', () => { mirarA(m.lat, m.lon, false); cerrarTodo(); }));
    d.appendChild(boton('🗑', () => { borrarMarcaRemota(m.mid); pintarMarcas(); }));
    c.appendChild(d);
  }
}

/* ================================================================
   11. ZONAS
================================================================= */
async function pintarZonas() {
  const c = $('listaZonas');
  c.innerHTML = '<div class="vacio">Leyendo…</div>';
  const lista = await Almacen.listar();
  c.innerHTML = '';
  if (!lista.length) { c.innerHTML = '<div class="vacio">No hay zonas guardadas.</div>'; }
  for (const z of lista) {
    const activa = Z && z.nombre === Z.nombre;
    const d = filaLista(activa ? '#ffd400' : '#33506e', z.titulo + (activa ? ' (en uso)' : ''),
      Math.round(z.anchoM) + ' × ' + Math.round(z.altoM) + ' m · ' + z.pesoKb + ' KB · ' + z.generado);
    if (!activa) d.appendChild(boton('Usar', () => { cerrarTodo(); usarZona(z.nombre); }));
    d.appendChild(boton('🗑', async () => {
      if (activa) { avisar('No podés borrar la zona en uso'); return; }
      await Almacen.borrar(z.nombre);
      pintarZonas();
    }));
    c.appendChild(d);
  }
  const e = await Almacen.espacio();
  $('avisoEspacio').textContent = e
    ? 'Usado en el teléfono: ' + e.usadoMb.toFixed(1) + ' MB de ' + Math.round(e.totalMb) + ' MB disponibles.'
    : 'Cada zona de 2,2 km ocupa unos 850 KB.';
}

async function usarZona(nombre) {
  $('txtCarga').textContent = 'Armando el terreno…';
  $('carga').style.display = 'flex';
  try {
    const z = await Almacen.traer(nombre);
    if (!z) { avisar('Esa zona no está guardada'); return; }
    montarZona(z);
    cfg.zona = nombre;
    guardar('zona', nombre);
  } catch (e) {
    avisar('No se pudo abrir la zona');
  } finally {
    $('carga').style.display = 'none';
  }
}

/* --- bajar una zona nueva --- */
let lugarElegido = null;

function refrescarPeso() {
  const radio = +$('nzRadio').value;
  $('vRadio').textContent = (2 * radio / 1000).toFixed(1).replace('.', ',') + ' km';
  const lat = lugarElegido ? lugarElegido.lat : (Z ? Z.lat0 : 0);
  const p = Zonas.planificar(lat, radio);
  $('avisoPeso').textContent =
    'Baja unos ' + (p.bajarKb / 1024).toFixed(1) + ' MB por internet (' +
    (p.tilesTex + p.tilesDem) + ' pedacitos) y después ocupa ' +
    (p.guardarKb / 1024).toFixed(1) + ' MB en el teléfono.';
}
$('nzRadio').addEventListener('input', refrescarPeso);

$('btNuevaZona').addEventListener('click', () => {
  abrir('panelNuevaZona');
  lugarElegido = null;
  $('resultadosBusqueda').innerHTML = '';
  refrescarPeso();
});

$('btLugarBuscar').addEventListener('click', () => {
  $('btLugarBuscar').classList.add('on'); $('btLugarGps').classList.remove('on');
  $('cajaBuscar').style.display = 'block';
});
$('btLugarGps').addEventListener('click', () => {
  if (yo.lat == null) { avisar('Todavía no hay posición GPS'); return; }
  $('btLugarGps').classList.add('on'); $('btLugarBuscar').classList.remove('on');
  $('cajaBuscar').style.display = 'none';
  lugarElegido = { lat: yo.lat, lon: yo.lon, nombre: 'Tu posición' };
  $('nzCoords').value = yo.lat.toFixed(5) + ', ' + yo.lon.toFixed(5);
  if (!$('nzTitulo').value) $('nzTitulo').value = 'Zona nueva';
  refrescarPeso();
  avisar('Centrada donde estás parado');
});

$('btBuscarLugar').addEventListener('click', async () => {
  const q = $('nzBuscar').value.trim();
  if (!q) { avisar('Escribí el nombre del lugar'); return; }
  const c = $('resultadosBusqueda');
  c.innerHTML = '<div class="vacio">Buscando…</div>';
  try {
    const r = await Zonas.buscar(q);
    c.innerHTML = '';
    if (!r.length) { c.innerHTML = '<div class="vacio">No se encontró. Probá con la ciudad o provincia.</div>'; return; }
    for (const l of r) {
      const d = filaLista('#33506e', l.nombre.split(',')[0],
        l.nombre.split(',').slice(1, 4).join(',').trim() + ' · ' + l.lat.toFixed(4) + ', ' + l.lon.toFixed(4));
      d.appendChild(boton('Elegir', () => {
        lugarElegido = l;
        $('nzCoords').value = l.lat.toFixed(5) + ', ' + l.lon.toFixed(5);
        if (!$('nzTitulo').value) $('nzTitulo').value = l.nombre.split(',')[0].slice(0, 28);
        c.innerHTML = '';
        refrescarPeso();
        avisar('Centro elegido');
      }));
      c.appendChild(d);
    }
  } catch (e) {
    c.innerHTML = '<div class="vacio">No se pudo buscar. ¿Tenés internet?</div>';
  }
});

$('nzCoords').addEventListener('change', e => {
  const m = e.target.value.split(/[,\s]+/).filter(Boolean).map(parseFloat);
  if (m.length >= 2 && isFinite(m[0]) && isFinite(m[1]) &&
      Math.abs(m[0]) <= 90 && Math.abs(m[1]) <= 180) {
    lugarElegido = { lat: m[0], lon: m[1], nombre: 'Coordenadas' };
    refrescarPeso();
    avisar('Centro fijado en esas coordenadas');
  } else {
    avisar('Coordenadas no válidas. Ejemplo: -28.3687, -64.8188');
  }
});

$('btBajarZona').addEventListener('click', async () => {
  if (!lugarElegido) { avisar('Primero elegí el lugar'); return; }
  const titulo = ($('nzTitulo').value.trim() || lugarElegido.nombre).slice(0, 28);
  const radio = +$('nzRadio').value;
  const nombre = 'z' + Date.now().toString(36);

  const bt = $('btBajarZona');
  bt.disabled = true; bt.textContent = 'Bajando…';
  $('barraCaja').style.display = 'block';

  const FASES = { imagen: 'Imagen satelital', alturas: 'Alturas del terreno', caminos: 'Caminos y agua' };
  const avanzar = (fase, hecho, total) => {
    const peso = fase === 'imagen' ? [0, 0.72] : fase === 'alturas' ? [0.72, 0.22] : [0.94, 0.06];
    const frac = peso[0] + peso[1] * (total ? hecho / total : 1);
    $('barra').style.width = Math.round(frac * 100) + '%';
    $('txtProgreso').textContent = FASES[fase] + ' — ' + hecho + '/' + total;
  };

  try {
    const z = await Zonas.descargar({ nombre, titulo, lat: lugarElegido.lat, lon: lugarElegido.lon, radio }, avanzar);
    $('txtProgreso').textContent = 'Guardando en el teléfono…';
    await Almacen.guardar(z);
    $('barra').style.width = '100%';
    cerrarTodo();
    await usarZona(nombre);
    avisar('Zona "' + titulo + '" lista. Ya funciona sin señal.');
  } catch (e) {
    avisar('No se pudo bajar: ' + (e.message || 'error de red'));
    $('txtProgreso').textContent = 'Falló. Probá con wifi o una zona más chica.';
  } finally {
    bt.disabled = false; bt.textContent = 'Bajar esta zona';
  }
});

/* ================================================================
   12. AJUSTES
================================================================= */
function pintarEquiposEn(cont, actual, alElegir) {
  cont.innerHTML = '';
  for (const e of EQUIPOS) {
    const b = document.createElement('button');
    b.className = 'eq' + (e.id === actual ? ' sel' : '');
    b.style.borderLeft = '7px solid ' + e.css;
    b.textContent = e.nom;
    b.addEventListener('click', () => {
      cont.querySelectorAll('.eq').forEach(x => x.classList.remove('sel'));
      b.classList.add('sel');
      alElegir(e.id);
    });
    cont.appendChild(b);
  }
}
pintarEquiposEn($('ajEquipos'), cfg.equipo, id => { cfg.equipo = id; guardar('equipo', id); anunciarme(); });
$('ajNombre').value = cfg.nombre;
$('ajSala').value = cfg.sala;
$('ajEx').value = cfg.ex; $('vEx').textContent = cfg.ex.toFixed(1) + '×';
$('ajInt').value = cfg.intervalo; $('vInt').textContent = cfg.intervalo + ' s';

$('ajNombre').addEventListener('change', e => {
  cfg.nombre = e.target.value.trim(); guardar('nombre', cfg.nombre); anunciarme();
});
$('ajSala').addEventListener('change', e => {
  const s = e.target.value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  e.target.value = s;
  if (!s || s === cfg.sala) return;
  cfg.sala = s; guardar('sala', s);
  for (const id of [...jugadores.keys()]) sacarJugador(id);
  conectar();
});
$('ajEx').addEventListener('input', e => {
  cfg.ex = parseFloat(e.target.value);
  $('vEx').textContent = cfg.ex.toFixed(1) + '×';
  guardar('ex', cfg.ex); aplicarRelieve();
});
$('ajInt').addEventListener('input', e => {
  cfg.intervalo = parseInt(e.target.value, 10);
  $('vInt').textContent = cfg.intervalo + ' s';
  guardar('intervalo', cfg.intervalo);
});
$('btNorte').addEventListener('click', norteArriba);
$('btCenital').addEventListener('click', vistaCenital);
$('btSeguir').addEventListener('click', () => {
  seguirme = !seguirme;
  $('btSeguir').classList.toggle('on', seguirme);
  if (seguirme && yo.lat != null) mirarA(yo.lat, yo.lon, true);
  avisar(seguirme ? 'La cámara te sigue' : 'Cámara libre');
});
$('btBorrarMias').addEventListener('click', () => {
  const mias = [...marcas.values()].filter(m => m.mid.startsWith(cfg.id + '-'));
  if (!mias.length) { avisar('No tenés marcas propias'); return; }
  mias.forEach(m => borrarMarcaRemota(m.mid));
  avisar(mias.length + ' marca(s) borradas');
});

let eventoInstalar = null;
addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); eventoInstalar = e;
  $('avisoInstalar').style.display = 'block';
});
$('btInstalar').addEventListener('click', async () => {
  if (!eventoInstalar) { avisar('Usá el menú del navegador → "Agregar a pantalla de inicio"'); return; }
  eventoInstalar.prompt(); await eventoInstalar.userChoice;
  eventoInstalar = null; $('avisoInstalar').style.display = 'none';
});

/* ================================================================
   13. PRIMERA VEZ
================================================================= */
let equipoElegido = cfg.equipo;
pintarEquiposEn($('bvEquipos'), equipoElegido, id => { equipoElegido = id; });
$('bvNombre').value = cfg.nombre;
$('bvSala').value = cfg.sala || ('sala-' + Math.random().toString(36).slice(2, 6));
$('bvEntrar').addEventListener('click', () => {
  const n = $('bvNombre').value.trim();
  const s = $('bvSala').value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!n) { avisar('Poné tu nombre'); return; }
  if (!s) { avisar('Poné un nombre de sala'); return; }
  cfg.nombre = n; cfg.sala = s; cfg.equipo = equipoElegido;
  guardar('nombre', n); guardar('sala', s); guardar('equipo', equipoElegido);
  $('ajNombre').value = n; $('ajSala').value = s;
  pintarEquiposEn($('ajEquipos'), cfg.equipo, id => { cfg.equipo = id; guardar('equipo', id); anunciarme(); });
  $('bienvenida').classList.remove('abierto');
  arrancarGps();
  conectar();
});

/* ================================================================
   14. ARRANQUE
================================================================= */
function ajustarTamanio() {
  const a = lienzo.clientWidth || innerWidth, l = lienzo.clientHeight || innerHeight;
  rend.setSize(a, l, false);
  cam.aspect = a / l;
  cam.updateProjectionMatrix();
}
addEventListener('resize', ajustarTamanio);

function bucle() {
  requestAnimationFrame(bucle);
  orbita.update();
  escalarMarcadores();
  rend.render(escena, cam);
  ubicarEtiquetas();
}

/* la zona que viene con la app se copia al almacén la primera vez */
async function importarZonaIncluida() {
  const r = await fetch('zonas/dique/terreno.json');
  if (!r.ok) throw new Error('falta la zona incluida');
  const j = await r.json();
  const bin = atob(j.alturasDm);
  const buf = new ArrayBuffer(bin.length);
  const u8 = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  j.alturasDm = new Int16Array(buf);
  j.textura = await (await fetch('zonas/dique/' + j.textura)).blob();
  await Almacen.guardar(j);
  return j.nombre;
}

(async function arrancar() {
  ajustarTamanio();
  bucle();
  try {
    Almacen.fijar();
    let lista = await Almacen.listar();
    if (!lista.length) {
      $('txtCarga').textContent = 'Preparando el mapa…';
      await importarZonaIncluida();
      lista = await Almacen.listar();
    }
    const nombre = (cfg.zona && lista.some(z => z.nombre === cfg.zona)) ? cfg.zona : lista[0].nombre;
    const z = await Almacen.traer(nombre);
    montarZona(z);
    cfg.zona = nombre; guardar('zona', nombre);
  } catch (e) {
    $('txtCarga').textContent = 'No se pudo cargar el mapa: ' + e.message;
    return;
  }
  cargarMarcasLocales();
  $('carga').style.display = 'none';

  if (!cfg.nombre || !cfg.sala) {
    $('bienvenida').classList.add('abierto');
  } else {
    arrancarGps();
    conectar();
  }
})();

/* ---------- volver a la app después de salir a otra ----------
   Mientras la app está en segundo plano el sistema congela el javascript y
   suele cortar la conexión, así que los demás te ven clavado en tu última
   posición. Al volver hay que reconectar y avisar enseguida, sin esperar al
   próximo turno del reloj. */
let bloqueoPantalla = null;
async function pedirPantallaEncendida() {
  try {
    if ('wakeLock' in navigator) bloqueoPantalla = await navigator.wakeLock.request('screen');
  } catch (e) {}
}
pedirPantallaEncendida();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  pedirPantallaEncendida();
  if (!cfg.sala) return;                    // todavía no entró a ninguna sala
  if (!conectado) conectar();               // la conexión suele morir afuera
  else { anunciarme(); mandarPosicion(true); }
  if (vigilanciaGps !== null) arrancarGps();  // el GPS también se suspende
});

if ('serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
