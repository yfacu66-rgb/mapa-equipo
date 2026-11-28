#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
Hornea el terreno de una zona en datos que la app usa SIN internet:

  zona/textura.jpg  -> imagen satelital recortada exactamente al area
  zona/terreno.js   -> grilla de alturas + georreferencia + caminos/agua

Se corre una sola vez por zona, con internet. Despues la app no pide nada mas.

Uso:
  python hornear_terreno.py --nombre dique --lat -28.3687 --lon -64.8188 --radio 1100
"""
import argparse, base64, io, json, math, os, sys, time

import numpy as np
import requests
from PIL import Image

UA = {"User-Agent": "mapa-equipo/1.0 (recon offline)"}
TEX_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
OVERPASS = "https://overpass-api.de/api/interpreter"

# ---------------------------------------------------------------- proyeccion

M_POR_GRADO_LAT = 110574.0


def m_por_grado_lon(lat):
    return 111320.0 * math.cos(math.radians(lat))


def lonlat_a_tile(lon, lat, z):
    """Devuelve coordenadas de tile fraccionarias (Web Mercator)."""
    n = 2.0 ** z
    x = (lon + 180.0) / 360.0 * n
    s = math.sin(math.radians(lat))
    y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n
    return x, y


# ---------------------------------------------------------------- descarga

def bajar_tile(url, intentos=4):
    for i in range(intentos):
        try:
            r = requests.get(url, headers=UA, timeout=30)
            if r.status_code == 200 and r.content:
                return Image.open(io.BytesIO(r.content))
            if r.status_code == 404:
                return None
        except Exception:
            pass
        time.sleep(1.5 * (i + 1))
    return None


def mosaico(plantilla, z, lon_o, lat_n, lon_e, lat_s, modo, etiqueta):
    """Baja los tiles que cubren el area y recorta al rectangulo exacto."""
    x0f, y0f = lonlat_a_tile(lon_o, lat_n, z)
    x1f, y1f = lonlat_a_tile(lon_e, lat_s, z)
    tx0, ty0 = int(math.floor(x0f)), int(math.floor(y0f))
    tx1, ty1 = int(math.floor(x1f)), int(math.floor(y1f))
    cols, filas = tx1 - tx0 + 1, ty1 - ty0 + 1
    total = cols * filas
    print("  %s z%d: %d tiles (%dx%d)" % (etiqueta, z, total, cols, filas))

    lienzo = Image.new(modo, (cols * 256, filas * 256))
    faltan = 0
    for j in range(filas):
        for i in range(cols):
            im = bajar_tile(plantilla.format(z=z, x=tx0 + i, y=ty0 + j))
            if im is None:
                faltan += 1
                continue
            lienzo.paste(im.convert(modo), (i * 256, j * 256))
        sys.stdout.write("\r    fila %d/%d" % (j + 1, filas))
        sys.stdout.flush()
    print("")
    if faltan:
        print("    ojo: %d tiles no bajaron" % faltan)

    # recorte sub-pixel al rectangulo pedido
    izq = (x0f - tx0) * 256
    arr = (y0f - ty0) * 256
    der = (x1f - tx0) * 256
    aba = (y1f - ty0) * 256
    return lienzo.crop((int(round(izq)), int(round(arr)),
                        int(round(der)), int(round(aba))))


# ---------------------------------------------------------------- caminos OSM

def bajar_osm(lat_s, lon_o, lat_n, lon_e):
    consulta = """[out:json][timeout:90];
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|track|path|footway)$"](%f,%f,%f,%f);
  way["waterway"~"^(river|stream|dam|canal)$"](%f,%f,%f,%f);
  way["natural"="water"](%f,%f,%f,%f);
  way["landuse"="reservoir"](%f,%f,%f,%f);
  way["building"](%f,%f,%f,%f);
);
out geom;""" % ((lat_s, lon_o, lat_n, lon_e) * 5)
    try:
        r = requests.post(OVERPASS, data=consulta.encode("utf-8"),
                          headers=UA, timeout=120)
        if r.status_code != 200:
            print("  OSM: HTTP %d, sigo sin caminos" % r.status_code)
            return []
        datos = r.json()
    except Exception as e:
        print("  OSM falló (%s), sigo sin caminos" % type(e).__name__)
        return []

    salida = []
    for e in datos.get("elements", []):
        geo = e.get("geometry") or []
        if len(geo) < 2:
            continue
        t = e.get("tags", {})
        if t.get("building"):
            tipo = "edificio"
        elif t.get("natural") == "water" or t.get("landuse") == "reservoir":
            tipo = "agua"
        elif t.get("waterway") == "dam":
            tipo = "presa"
        elif t.get("waterway"):
            tipo = "arroyo"
        elif t.get("highway") in ("track", "path", "footway"):
            tipo = "huella"
        else:
            tipo = "camino"
        pts = [[round(p["lon"], 6), round(p["lat"], 6)] for p in geo]
        salida.append({"t": tipo, "p": pts, "n": t.get("name", "")})
    print("  OSM: %d trazas" % len(salida))
    return salida


# ---------------------------------------------------------------- principal

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nombre", required=True, help="carpeta de salida, ej: dique")
    ap.add_argument("--titulo", default=None)
    ap.add_argument("--lat", type=float, required=True)
    ap.add_argument("--lon", type=float, required=True)
    ap.add_argument("--radio", type=float, default=1100.0,
                    help="medio lado del cuadrado, en metros")
    ap.add_argument("--zoom-tex", type=int, default=17)
    ap.add_argument("--zoom-dem", type=int, default=14)
    ap.add_argument("--px-tex", type=int, default=2048,
                    help="lado final de la textura en pixeles")
    ap.add_argument("--grilla", type=int, default=193,
                    help="lado de la grilla de alturas")
    ap.add_argument("--calidad", type=int, default=82)
    ap.add_argument("--sin-osm", action="store_true")
    a = ap.parse_args()

    lat0, lon0, R = a.lat, a.lon, a.radio
    dlat = R / M_POR_GRADO_LAT
    dlon = R / m_por_grado_lon(lat0)
    lat_n, lat_s = lat0 + dlat, lat0 - dlat
    lon_o, lon_e = lon0 - dlon, lon0 + dlon

    salida = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                          "zonas", a.nombre)
    os.makedirs(salida, exist_ok=True)

    print("Zona '%s'  centro %.5f, %.5f  lado %.0f m" % (a.nombre, lat0, lon0, 2 * R))
    print("  recuadro  N %.5f  S %.5f  O %.5f  E %.5f" % (lat_n, lat_s, lon_o, lon_e))

    # --- textura satelital
    tex = mosaico(TEX_URL, a.zoom_tex, lon_o, lat_n, lon_e, lat_s, "RGB", "textura")
    tex = tex.resize((a.px_tex, a.px_tex), Image.LANCZOS)
    ruta_tex = os.path.join(salida, "textura.jpg")
    tex.save(ruta_tex, "JPEG", quality=a.calidad, optimize=True, progressive=True)
    kb_tex = os.path.getsize(ruta_tex) / 1024.0
    print("  textura.jpg  %dx%d  %.0f KB" % (a.px_tex, a.px_tex, kb_tex))

    # --- alturas
    dem = mosaico(DEM_URL, a.zoom_dem, lon_o, lat_n, lon_e, lat_s, "RGB", "alturas")
    d = np.asarray(dem, dtype=np.float64)
    alt = d[:, :, 0] * 256.0 + d[:, :, 1] + d[:, :, 2] / 256.0 - 32768.0
    # remuestreo bilineal a la grilla pedida
    n = a.grilla
    fy = np.linspace(0, alt.shape[0] - 1, n)
    fx = np.linspace(0, alt.shape[1] - 1, n)
    y0 = np.clip(np.floor(fy).astype(int), 0, alt.shape[0] - 2)
    x0 = np.clip(np.floor(fx).astype(int), 0, alt.shape[1] - 2)
    ty = (fy - y0)[:, None]
    tx = (fx - x0)[None, :]
    a00 = alt[np.ix_(y0, x0)]
    a01 = alt[np.ix_(y0, x0 + 1)]
    a10 = alt[np.ix_(y0 + 1, x0)]
    a11 = alt[np.ix_(y0 + 1, x0 + 1)]
    g = (a00 * (1 - tx) + a01 * tx) * (1 - ty) + (a10 * (1 - tx) + a11 * tx) * ty

    # int16 en decimetros: 0,1 m de precision, mitad de bytes
    dm = np.clip(np.round(g * 10.0), -32768, 32767).astype("<i2")
    b64 = base64.b64encode(dm.tobytes()).decode("ascii")
    print("  alturas      %dx%d  min %.1f m  max %.1f m  (%.0f KB en base64)"
          % (n, n, g.min(), g.max(), len(b64) / 1024.0))

    # --- caminos y agua
    osm = [] if a.sin_osm else bajar_osm(lat_s, lon_o, lat_n, lon_e)

    zona = {
        "nombre": a.nombre,
        "titulo": a.titulo or a.nombre,
        "lat0": lat0, "lon0": lon0,
        "latN": lat_n, "latS": lat_s, "lonO": lon_o, "lonE": lon_e,
        "anchoM": round(2 * R * 1.0, 1),      # este-oeste, metros
        "altoM": round(2 * R * 1.0, 1),       # norte-sur, metros
        "n": n,
        "zBase": round(float(g.min()), 1),
        "zMax": round(float(g.max()), 1),
        "alturasDm": b64,
        "textura": "textura.jpg",
        "osm": osm,
        "generado": time.strftime("%Y-%m-%d"),
    }

    ruta_js = os.path.join(salida, "terreno.json")
    with open(ruta_js, "w", encoding="utf-8") as f:
        json.dump(zona, f, ensure_ascii=False, separators=(",", ":"))
    print("  terreno.json %.0f KB" % (os.path.getsize(ruta_js) / 1024.0))
    print("Listo: %s" % salida)


if __name__ == "__main__":
    main()
