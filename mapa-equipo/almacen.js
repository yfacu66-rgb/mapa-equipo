/* ------------------------------------------------------------------
   Guarda las zonas descargadas dentro del teléfono (IndexedDB).
   Cada zona son ~800 KB: la imagen satelital como Blob y las alturas
   como enteros de 16 bits. Una vez guardada, no vuelve a pedir internet.
------------------------------------------------------------------- */
'use strict';

const Almacen = (() => {
  const BD = 'mapaequipo';
  const TIENDA = 'zonas';
  let bd = null;

  function abrir() {
    if (bd) return Promise.resolve(bd);
    return new Promise((ok, mal) => {
      const p = indexedDB.open(BD, 1);
      p.onupgradeneeded = () => {
        const d = p.result;
        if (!d.objectStoreNames.contains(TIENDA)) d.createObjectStore(TIENDA, { keyPath: 'nombre' });
      };
      p.onsuccess = () => { bd = p.result; ok(bd); };
      p.onerror = () => mal(p.error);
    });
  }

  function tx(modo, fn) {
    return abrir().then(d => new Promise((ok, mal) => {
      const t = d.transaction(TIENDA, modo);
      const pedido = fn(t.objectStore(TIENDA));
      t.oncomplete = () => ok(pedido && pedido.result);
      t.onerror = () => mal(t.error);
      t.onabort = () => mal(t.error);
    }));
  }

  return {
    /** guarda o reemplaza una zona */
    guardar: zona => tx('readwrite', s => s.put(zona)),

    /** devuelve una zona completa (con imagen y alturas) */
    traer: nombre => tx('readonly', s => s.get(nombre)),

    /** lista liviana: sin imagen ni alturas, para el menú */
    listar: () => tx('readonly', s => s.getAll()).then(todas =>
      (todas || []).map(z => ({
        nombre: z.nombre, titulo: z.titulo,
        lat0: z.lat0, lon0: z.lon0,
        anchoM: z.anchoM, altoM: z.altoM,
        generado: z.generado,
        pesoKb: Math.round(((z.textura ? z.textura.size : 0) +
          (z.alturasDm ? z.alturasDm.byteLength : 0)) / 1024),
      })).sort((a, b) => a.titulo.localeCompare(b.titulo))),

    borrar: nombre => tx('readwrite', s => s.delete(nombre)),

    /** cuánto espacio hay usado y disponible */
    espacio: async () => {
      if (!navigator.storage || !navigator.storage.estimate) return null;
      const e = await navigator.storage.estimate();
      return { usadoMb: (e.usage || 0) / 1048576, totalMb: (e.quota || 0) / 1048576 };
    },

    /** le pide al navegador que no borre los mapas para hacer lugar */
    fijar: async () => {
      try {
        if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
      } catch (e) {}
      return false;
    },
  };
})();
