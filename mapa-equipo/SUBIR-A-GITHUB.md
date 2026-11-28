# Subir la app a GitHub Pages

Son unos 10 minutos. No hace falta instalar nada ni saber git: todo por la web.

---

## 1. Crear la cuenta (si no tenés)

1. Entrar a **github.com** → *Sign up*.
2. Correo, contraseña y un nombre de usuario. **El nombre de usuario va a
   aparecer en el link**, así que elegí algo prolijo: si ponés `facuoliva`, el
   link va a ser `https://facuoliva.github.io/...`.
3. Confirmar el correo. No pide tarjeta.

---

## 2. Crear el repositorio

1. Arriba a la derecha, el **+** → *New repository*.
2. **Repository name**: `mapa-equipo`
3. Dejar marcado **Public**.
   En el plan gratuito, Pages sólo funciona con repositorios públicos. Significa
   que se ve el código, no las posiciones de ustedes ni el nombre de la sala
   (eso no está en ningún archivo, lo escribe cada uno en su teléfono).
4. **No** marcar "Add a README file" ni ninguna otra casilla.
5. *Create repository*.

---

## 3. Subir los archivos

1. En la página que queda, el link **"uploading an existing file"**.
   (Si no lo ves: *Add file* → *Upload files*.)
2. Abrí la carpeta `mapa-equipo` en tu computadora, **entrá adentro**,
   seleccioná todo con Ctrl+A y arrastralo a la ventana del navegador.

   > Importante: arrastrá **lo que está adentro** de la carpeta, no la carpeta.
   > Si arrastrás la carpeta entera, el link te queda con un `/mapa-equipo/`
   > de más al final.

   Tienen que aparecer 16 archivos, incluidas las carpetas `lib` y `zonas`.
   Son 1,9 MB, tarda poco.
3. Abajo, en *Commit changes*, escribí cualquier cosa (`primera versión`) y
   tocá **Commit changes**.

---

## 4. Encender el hosting

1. En el repositorio, pestaña **Settings** (arriba a la derecha).
2. En la columna izquierda, **Pages**.
3. En *Source*, elegir **Deploy from a branch**.
4. En *Branch*, elegir **main** y carpeta **/ (root)**. **Save**.
5. Esperar 1 o 2 minutos y recargar esa misma página: arriba va a aparecer el
   link, del estilo:

       https://tuusuario.github.io/mapa-equipo/

> Si al entrar te da error 404, esperá un minuto más y recargá. La primera vez
> siempre tarda.

---

## 5. Probarlo vos primero

1. Abrí el link **en el celular**, no en la computadora (hace falta GPS).
2. Dar permiso de ubicación y esperar que cargue el mapa.
3. Si ves el mapa 3D y el puntito verde de "GPS" arriba, está andando.

Recién ahí pasale el link al grupo, junto con el archivo `COMO-INSTALAR.md`.

---

## Para actualizar la app más adelante

En el repositorio: *Add file* → *Upload files* → arrastrás los archivos
cambiados → *Commit changes*. En un minuto está arriba, y los teléfonos lo
toman solos la próxima vez que abran con señal. Nadie tiene que reinstalar nada.

---

## Si algo sale mal

**El mapa no aparece y la pantalla queda negra.** Faltó subir alguna carpeta.
Fijate en el repositorio que estén `lib/` (3 archivos) y `zonas/dique/`
(2 archivos, uno de 765 KB).

**Dice "sin permiso" en el GPS.** Hay que darle permiso de ubicación al sitio,
en los ajustes del navegador. En Android: Chrome → ⋮ → Información del sitio →
Permisos.

**El link da 404 y ya pasaron varios minutos.** Revisá en Settings → Pages que
diga *main* y */ (root)*, y que el archivo `index.html` esté en la raíz del
repositorio y no dentro de otra carpeta.
