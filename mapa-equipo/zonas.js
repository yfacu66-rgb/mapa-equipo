/* ------------------------------------------------------------------
   Baja una zona cualquiera del mundo desde el propio teléfono:
   imagen satelital (Esri), alturas del terreno (Mapzen/AWS) y
   caminos y agua (OpenStreetMap). Se hace una sola vez por zona,
   con wifi; después esa zona funciona sin internet para siempre.
------------------------------------------------------------------- */
'use strict';

const Zonas = (() => {

  const URL_TEX = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  const URL_MAPA_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tilemap/';
  const URL_DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
  const URL_OSM = 'https://overpass-api.de/api/interpreter';
  const URL_BUSCAR = 'https://nominatim.openstreetmap.org/search';

  const M_LAT = 110574;
  const mLon = lat => 111320 * Math.cos(lat * Math.PI / 180);
  const sujetar = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------------- proyección Web Mercator ---------------- */
  function aTile(lon, lat, z) {
    const n = Math.pow(2, z);
    const s = Math.sin(lat * Math.PI / 180);
    return [
      (lon + 180) / 360 * n,
      (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n,
    ];
  }

  /* ---------------- qué resolución conviene ---------------- */
  function planificar(lat, radio) {
    const objetivoPx = radio <= 1500 ? 2048 : 3072;
    const mPorPx = (2 * radio) / objetivoPx;
    const zoomTex = sujetar(
      Math.round(Math.log2(156543.03392 * Math.cos(lat * Math.PI / 180) / mPorPx)), 12, 18);
    const zoomDem = sujetar(zoomTex - 3, 10, 14);
    const grilla = sujetar(Math.round(2 * radio / 12) + 1, 65, 257);

    const dlat = radio / M_LAT, dlon = radio / mLon(lat);
    const rec = { latN: lat + dlat, latS: lat - dlat, lonO: -dlon, lonE: dlon };
    const tiles = (z, dl, dla) => {
      const [x0, y0] = aTile(-dl, lat + dla, z), [x1, y1] = aTile(dl, lat - dla, z);
      return (Math.floor(x1) - Math.floor(x0) + 1) * (Math.floor(y1) - Math.floor(y0) + 1);
    };
    const nTex = tiles(zoomTex, dlon, dlat), nDem = tiles(zoomDem, dlon, dlat);
    return {
      zoomTex, zoomDem, grilla, pxTex: objetivoPx,
      tilesTex: nTex, tilesDem: nDem,
      bajarKb: Math.round((nTex * 20 + nDem * 25)),
      guardarKb: Math.round(objetivoPx * objetivoPx * 0.18 / 1024 + grilla * grilla * 2 / 1024),
      rec,
    };
  }

  /* ---------------- hasta qué zoom hay imagen en este lugar ----------------
     No todo el mundo tiene imagen al máximo detalle. Si se piden tiles que no
     existen, Esri responde 200 con un cuadro en blanco, así que primero hay que
     preguntarle cuáles tiene de verdad. */
  async function cobertura(lat, lon, radio, z) {
    const dlat = radio / M_LAT, dlon = radio / mLon(lat);
    const [x0, y0] = aTile(lon - dlon, lat + dlat, z);
    const [x1, y1] = aTile(lon + dlon, lat - dlat, z);
    const an = Math.min(8, Math.floor(x1) - Math.floor(x0) + 1);
    const al = Math.min(8, Math.floor(y1) - Math.floor(y0) + 1);
    try {
      const r = await fetch(URL_MAPA_TILES + z + '/' + Math.floor(y0) + '/' + Math.floor(x0) + '/' + al + '/' + an);
      if (!r.ok) return 1;                       // si no contesta, seguimos igual
      const j = await r.json();
      if (!Array.isArray(j.data)) return 1;
      return j.data.filter(Boolean).length / j.data.length;
    } catch (e) { return 1; }
  }

  async function mejorZoom(lat, lon, radio, ideal) {
    for (let z = ideal; z >= 14; z--) {
      if (await cobertura(lat, lon, radio, z) >= 0.6) return z;
    }
    return 14;
  }

  /* ---------------- descarga de un tile, con reintentos ---------------- */
  async function tile(url, intentos = 3) {
    for (let i = 0; i < intentos; i++) {
      try {
        const r = await fetch(url, { cache: 'force-cache' });
        if (r.ok) return await createImageBitmap(await r.blob());
        if (r.status === 404) return null;
      } catch (e) { /* se reintenta */ }
      await new Promise(s => setTimeout(s, 600 * (i + 1)));
    }
    return null;
  }

  /* ---------------- mosaico de tiles recortado al rectángulo ---------------- */
  async function mosaico(plantilla, z, lonO, latN, lonE, latS, avisar, etiqueta) {
    const [x0f, y0f] = aTile(lonO, latN, z), [x1f, y1f] = aTile(lonE, latS, z);
    const tx0 = Math.floor(x0f), ty0 = Math.floor(y0f);
    const cols = Math.floor(x1f) - tx0 + 1, filas = Math.floor(y1f) - ty0 + 1;
    const total = cols * filas;

    const cv = document.createElement('canvas');
    cv.width = cols * 256; cv.height = filas * 256;
    const cx = cv.getContext('2d', { willReadFrequently: true });

    let hechos = 0, fallados = 0;
    const trabajos = [];
    for (let j = 0; j < filas; j++) {
      for (let i = 0; i < cols; i++) {
        trabajos.push({ i, j, url: plantilla.replace('{z}', z).replace('{x}', tx0 + i).replace('{y}', ty0 + j) });
      }
    }
    // de a 6 en paralelo: rápido en wifi y no satura una conexión mala
    const EN_PARALELO = 6;
    let siguiente = 0;
    async function obrero() {
      while (siguiente < trabajos.length) {
        const t = trabajos[siguiente++];
        const im = await tile(t.url);
        if (im) cx.drawImage(im, t.i * 256, t.j * 256);
        else fallados++;
        hechos++;
        avisar(etiqueta, hechos, total);
      }
    }
    await Promise.all(Array.from({ length: Math.min(EN_PARALELO, trabajos.length) }, obrero));
    if (fallados > total * 0.25) throw new Error('No se pudieron bajar los mapas de esta zona');

    return {
      cv,
      recorte: [(x0f - tx0) * 256, (y0f - ty0) * 256, (x1f - x0f) * 256, (y1f - y0f) * 256],
      fallados,
    };
  }

  /* ---------------- caminos y agua ---------------- */
  async function bajarOsm(latS, lonO, latN, lonE) {
    const caja = `(${latS},${lonO},${latN},${lonE})`;
    const consulta = `[out:json][timeout:25];
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|track|path|footway|service)$"]${caja};
  way["waterway"~"^(river|stream|dam|canal)$"]${caja};
  way["natural"="water"]${caja};
  way["landuse"="reservoir"]${caja};
  way["building"]${caja};
);
out geom;`;
    try {
      // Overpass a veces encola los pedidos varios minutos: si tarda, la zona
      // se termina igual, nada más que sin los caminos dibujados encima.
      const corte = new AbortController();
      const reloj = setTimeout(() => corte.abort(), 30000);
      const r = await fetch(URL_OSM, { method: 'POST', body: consulta, signal: corte.signal })
        .finally(() => clearTimeout(reloj));
      if (!r.ok) return [];
      const d = await r.json();
      const fuera = [];
      for (const e of d.elements || []) {
        const g = e.geometry || [];
        if (g.length < 2) continue;
        const t = e.tags || {};
        let tipo;
        if (t.building) tipo = 'edificio';
        else if (t.natural === 'water' || t.landuse === 'reservoir') tipo = 'agua';
        else if (t.waterway === 'dam') tipo = 'presa';
        else if (t.waterway) tipo = 'arroyo';
        else if (['track', 'path', 'footway', 'service'].includes(t.highway)) tipo = 'huella';
        else tipo = 'camino';
        fuera.push({ t: tipo, p: g.map(p => [+p.lon.toFixed(6), +p.lat.toFixed(6)]) });
      }
      return fuera;
    } catch (e) { return []; }   // sin caminos la zona sigue sirviendo
  }

  /* ---------------- buscar un lugar por nombre ---------------- */
  async function buscar(texto) {
    const u = URL_BUSCAR + '?format=json&limit=6&q=' + encodeURIComponent(texto);
    const r = await fetch(u);
    if (!r.ok) throw new Error('No se pudo buscar');
    return (await r.json()).map(x => ({
      nombre: x.display_name,
      lat: parseFloat(x.lat),
      lon: parseFloat(x.lon),
    }));
  }

  /* ---------------- descarga completa de una zona ---------------- */
  async function descargar({ nombre, titulo, lat, lon, radio }, avisar) {
    avisar = avisar || (() => {});
    const plan = planificar(lat, radio);
    const dlat = radio / M_LAT, dlon = radio / mLon(lat);
    const latN = lat + dlat, latS = lat - dlat, lonO = lon - dlon, lonE = lon + dlon;

    /* --- imagen satelital, al mayor detalle que exista acá --- */
    avisar('imagen', 0, 1);
    const zoomTex = await mejorZoom(lat, lon, radio, plan.zoomTex);
    const mPorPx = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoomTex);
    const px = sujetar(Math.round(2 * radio / mPorPx), 512, plan.pxTex);

    const mt = await mosaico(URL_TEX, zoomTex, lonO, latN, lonE, latS, avisar, 'imagen');
    const cvTex = document.createElement('canvas');
    cvTex.width = px; cvTex.height = px;
    const ctx = cvTex.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(mt.cv, mt.recorte[0], mt.recorte[1], mt.recorte[2], mt.recorte[3], 0, 0, px, px);

    /* red de seguridad: si la imagen salió casi lisa, no hay foto de este lugar */
    {
      const m = ctx.getImageData(0, 0, px, Math.min(px, 64)).data;
      let min = 255, max = 0;
      for (let i = 0; i < m.length; i += 40) {
        const v = m[i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (max - min < 12) throw new Error('No hay imagen satelital de este lugar');
    }

    const textura = await new Promise(ok => cvTex.toBlob(ok, 'image/jpeg', 0.82));
    mt.cv.width = mt.cv.height = 0;          // libera memoria enseguida

    /* --- alturas --- */
    avisar('alturas', 0, plan.tilesDem);
    const md = await mosaico(URL_DEM, plan.zoomDem, lonO, latN, lonE, latS, avisar, 'alturas');
    const [sx, sy, sw, sh] = md.recorte;
    const ix = Math.max(0, Math.round(sx)), iy = Math.max(0, Math.round(sy));
    const iw = Math.max(2, Math.round(sw)), ih = Math.max(2, Math.round(sh));
    const img = md.cv.getContext('2d', { willReadFrequently: true }).getImageData(ix, iy, iw, ih).data;
    md.cv.width = md.cv.height = 0;

    const alto = new Float32Array(iw * ih);
    for (let k = 0; k < iw * ih; k++) {
      const o = k * 4;
      alto[k] = img[o] * 256 + img[o + 1] + img[o + 2] / 256 - 32768;
    }

    const n = plan.grilla;
    const dm = new Int16Array(n * n);
    let zMin = Infinity, zMax = -Infinity;
    for (let r = 0; r < n; r++) {
      const fy = r * (ih - 1) / (n - 1);
      const y0 = Math.min(ih - 2, Math.floor(fy)), ty = fy - y0;
      for (let c = 0; c < n; c++) {
        const fx = c * (iw - 1) / (n - 1);
        const x0 = Math.min(iw - 2, Math.floor(fx)), tx = fx - x0;
        const a = alto[y0 * iw + x0], b = alto[y0 * iw + x0 + 1];
        const d = alto[(y0 + 1) * iw + x0], e = alto[(y0 + 1) * iw + x0 + 1];
        const v = (a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty;
        if (v < zMin) zMin = v;
        if (v > zMax) zMax = v;
        dm[r * n + c] = Math.max(-32768, Math.min(32767, Math.round(v * 10)));
      }
    }

    /* --- caminos y agua --- */
    avisar('caminos', 0, 1);
    const osm = await bajarOsm(latS, lonO, latN, lonE);
    avisar('caminos', 1, 1);

    return {
      nombre, titulo,
      lat0: lat, lon0: lon,
      latN, latS, lonO, lonE,
      anchoM: 2 * radio, altoM: 2 * radio,
      n, zBase: +zMin.toFixed(1), zMax: +zMax.toFixed(1),
      alturasDm: dm,
      textura,
      osm,
      generado: new Date().toISOString().slice(0, 10),
    };
  }

  return { planificar, descargar, buscar };
})();
