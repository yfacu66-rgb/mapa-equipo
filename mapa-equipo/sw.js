/* Guarda toda la app en el teléfono para que abra sin señal.

   Dos estrategias, a propósito:

   - El código de la app (html, js, json de configuración) se pide primero a la
     red, con 3 segundos de paciencia, y si no contesta sale de la caché. Así
     las correcciones llegan solas apenas hay señal, sin que nadie tenga que
     reinstalar nada, y sin señal abre igual.
   - Lo pesado que nunca cambia (librerías, íconos, imágenes satelitales) sale
     directo de la caché: instantáneo y sin gastar un byte.

   Las zonas que el usuario baja desde la app no pasan por acá: van a IndexedDB.
*/
const VERSION = 'mapa-equipo-v3';
const ESPERA_RED = 3000;

const ARCHIVOS = [
  './',
  './index.html',
  './app.js',
  './almacen.js',
  './zonas.js',
  './manifest.webmanifest',
  './icono-192.png',
  './icono-512.png',
  './lib/three.min.js',
  './lib/OrbitControls.js',
  './lib/mqtt.min.js',
  './zonas/dique/terreno.json',
  './zonas/dique/textura.jpg',
];

/* lo que conviene refrescar desde la red cuando se puede */
const esCodigo = ruta =>
  ruta.endsWith('.js') || ruta.endsWith('.html') || ruta.endsWith('.webmanifest') || ruta.endsWith('/');

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(VERSION)
      .then(c => c.addAll(ARCHIVOS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function deLaRed(pedido, guardarCopia) {
  const resp = await fetch(pedido);
  if (guardarCopia && resp && resp.ok && resp.type === 'basic') {
    const copia = resp.clone();
    caches.open(VERSION).then(c => c.put(pedido, copia));
  }
  return resp;
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  if (esCodigo(url.pathname)) {
    // red primero, con poca paciencia; si tarda o falla, lo guardado
    e.respondWith((async () => {
      const guardado = await caches.match(e.request, { ignoreSearch: true });
      try {
        const corte = new Promise((_, mal) => setTimeout(() => mal(new Error('lenta')), ESPERA_RED));
        return await Promise.race([deLaRed(e.request, true), corte]);
      } catch (err) {
        return guardado || caches.match('./index.html');
      }
    })());
    return;
  }

  // todo lo demás: lo guardado, y si no está se busca una sola vez
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(guardado =>
      guardado || deLaRed(e.request, true).catch(() => caches.match('./index.html'))
    )
  );
});
