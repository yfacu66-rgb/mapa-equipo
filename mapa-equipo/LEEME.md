# Mapa de equipo

Mapa 3D donde cada uno se ve a sí mismo y a los demás en tiempo real, y
cualquiera puede marcar posiciones enemigas o aliadas. Funciona **sin señal o
con muy poca**, y sirve para **cualquier lugar del mundo**: desde la misma app
se baja la zona que quieras y queda guardada en el teléfono.

Viene con el Dique Villa La Punta ya cargado.

---

## Por qué casi no gasta datos

El mapa **no se baja nunca durante el juego**: el terreno (una grilla de alturas)
y la imagen satelital quedan guardados en el teléfono. Después, por la red sólo
viaja esto:

| Qué | Cuánto | Cada cuánto |
|---|---|---|
| Tu posición | **7 bytes** | cada 6 s (configurable, hasta 60 s) |
| Tu nombre y equipo | ~30 bytes | sólo al entrar y cada 90 s |
| Una marca en el mapa | ~90 bytes | sólo cuando alguien marca algo |

Con 8 personas y avisos cada 6 segundos son unos **60 KB por hora** por teléfono.
Una hora de juego gasta menos que abrir una sola foto de WhatsApp. Anda con 2G.

La posición no viaja como texto sino como la distancia en metros al centro de la
zona, en dos enteros de 16 bits. Por eso entra en 7 bytes en vez de los ~60 que
ocuparía en formato normal.

Si te quedás sin señal:

- El mapa sigue funcionando entero, con tu GPS (el GPS no usa internet).
- Seguís viendo a los demás en su **última posición conocida**, con la etiqueta
  atenuada y el "hace cuánto" en el panel Equipo.
- Las marcas que pongas quedan en cola y **se mandan solas** cuando vuelve la señal.

---

## Qué hace

- Terreno 3D real con imagen satelital, caminos, arroyos y construcciones.
- Tu posición con un pin amarillo y un círculo que muestra la precisión del GPS.
- Los demás con pines del color de su equipo, nombre, distancia y rumbo a cada uno.
- Marcas compartidas de **enemigo, aliado, objetivo y peligro**, con nota y autor,
  puestas tocando el mapa o en tu propia posición.
- Varias zonas guardadas a la vez, y se cambia de una a otra desde el título de arriba.
- Pantalla que no se apaga sola mientras la usás.

---

## Bajar una zona nueva (cualquier lugar del mundo)

Tocá el **nombre de la zona arriba a la izquierda** → *Bajar una zona nueva*.
Elegís el centro de tres maneras:

- **Acá donde estoy** — usa tu GPS. Ideal si ya estás en la cancha.
- **Buscar por nombre** — "Dique Los Quiroga, Santiago del Estero".
- **Pegando las coordenadas** — las sacás de Google Maps tocando y manteniendo
  apretado un punto; copiás los dos números y los pegás.

Elegís el tamaño del cuadrado (de 600 m a 6 km de lado) y la app te dice antes
de empezar cuánto va a bajar y cuánto va a ocupar. Una zona de 2,2 km baja unos
2 MB y ocupa menos de 1 MB.

**Hacelo con wifi.** Tarda entre medio minuto y un par de minutos. Después esa
zona anda sin señal para siempre.

Dos cosas que la app resuelve sola:

- No todos los lugares tienen imagen satelital al máximo detalle. Antes de bajar,
  le pregunta al servidor hasta qué nivel hay imagen ahí y usa el mejor que
  exista, en vez de traer cuadros en blanco.
- Si el servidor de caminos (OpenStreetMap) está demorado, espera 30 segundos y
  termina la zona igual, nada más que sin los caminos dibujados encima.

De dónde salen los datos: imagen **Esri World Imagery**, alturas
**Mapzen / AWS Terrain Tiles**, caminos y agua **OpenStreetMap**. Todos gratis y
sin cuenta.

---

## Ponerla a andar

### 1. Subir la carpeta a un hosting con HTTPS

El GPS **sólo funciona en https** (los navegadores lo bloquean en http), así que
la carpeta tiene que estar en un hosting. Cualquiera de estos es gratis:

- **GitHub Pages** — subís la carpeta a un repositorio y la activás en Settings → Pages.
- **Netlify Drop** (app.netlify.com/drop) — arrastrás la carpeta y listo.
- **Cloudflare Pages** — lo mismo.

Para probar en la computadora alcanza con:

    python -m http.server 8077

y entrar a http://localhost:8077 (localhost sí permite GPS).

### 2. Instalarla en cada teléfono, **con wifi, antes de ir al campo**

1. Abrir el link en Chrome (Android) o Safari (iPhone).
2. Menú del navegador → **Agregar a pantalla de inicio**.
3. Abrirla una vez desde el ícono y esperar a que cargue el mapa completo.

Ese paso es el que deja la app y el mapa guardados. Desde ahí funciona sin señal.

### 3. Entrar todos a la misma sala

Cada uno pone su nombre, su equipo y **la misma palabra de sala**. Los que
comparten sala se ven entre sí.

Si uno baja una zona nueva, los demás **no la reciben**: cada uno se la baja en
su teléfono (es la parte pesada). Lo que sí se comparte son las posiciones y las
marcas, que funcionan en cualquier zona porque van en coordenadas reales.

---

## Sobre la privacidad

Las posiciones viajan por un **broker MQTT público y gratuito**
(`broker.emqx.io`), sin cuentas ni contraseñas. Eso significa que cualquiera que
adivine el nombre de tu sala podría ver las posiciones. Para un juego no tiene
mayor importancia; alcanza con usar una sala que no sea obvia.

Si alguna vez lo querés cerrado, se pasa a un broker con usuario y contraseña
(HiveMQ Cloud tiene plan gratis) cambiando la lista `BROKERS` en `app.js`.

---

## Actualizar la app

El código (`index.html`, `app.js`, `zonas.js`, `almacen.js`) se pide **primero a
la red** cada vez que se abre, con 3 segundos de paciencia. Así, si cambiás algo
y lo subís, los teléfonos lo toman solos la próxima vez que abran con señal, sin
reinstalar nada. Sin señal abren con la última versión que tengan guardada.

Lo pesado que no cambia (librerías, íconos, mapas) sale siempre de la caché, así
que eso no gasta datos nunca.

Si cambiás la **lista de archivos** de `sw.js`, subile el número a `VERSION`.

---

## Pre-hornear una zona desde la computadora

Además de bajarlas desde el celular, se pueden dejar listas desde la PC:

    python hornear_terreno.py --nombre lagranja --titulo "La Granja" \
        --lat -31.1234 --lon -64.5678 --radio 1100

Crea `zonas/lagranja/` con la imagen y las alturas. Para que venga incluida en la
app hay que agregar esos dos archivos a la lista de `sw.js`. (La zona del dique
viene así.)

---

## Archivos

    index.html            pantallas y estilos
    app.js                terreno 3D, GPS, marcas y sincronización
    zonas.js              baja una zona nueva desde el teléfono
    almacen.js            guarda las zonas en el teléfono (IndexedDB)
    sw.js                 hace que la app abra sin señal
    manifest.webmanifest  para instalarla como app
    hornear_terreno.py    genera una zona desde la computadora
    zonas/dique/          zona que viene incluida
    lib/                  three.js y mqtt.js, guardados acá para no depender de internet
