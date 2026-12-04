# Reproductor de música (PWA personal)

Reproductor de música personal para iPhone, hecho con HTML, CSS y JavaScript nativos.
Sin frameworks, sin dependencias y sin paso de build: los archivos del repo son la app.

Solo reproduce música que te pertenece (archivos que importas tú) o música gratuita y legal de
[Audius](https://audius.co) y [Jamendo](https://www.jamendo.com), siempre en streaming.

## Estado por fases

| Fase | Contenido | Estado |
|------|-----------|--------|
| 1 | Reproductor con biblioteca local | ✅ Hecha |
| 2 | Buscar y escuchar en Jamendo (streaming legal) | ✅ Hecha |
| 2b | Audius como segunda fuente gratuita | ✅ Esta versión |
| 3 | PWA instalable y modo offline | ✅ Esta versión |
| 4 | Estadísticas y Wrapped | Pendiente |

> El orden cambió: Jamendo se adelantó para poder buscar y escuchar sin importar archivos.

## Qué hace la Fase 1

- **Importar** archivos mp3, m4a y flac desde la app Archivos del iPhone.
- **Guardarlos** en IndexedDB (dentro del navegador, en tu iPhone).
- **Leer metadatos**: título, artista, álbum, género y carátula.
  Lector propio, sin librerías: ID3v2.2/2.3/2.4 e ID3v1 (mp3), átomos MP4 (m4a) y Vorbis comments (flac).
- **Reproductor**: cola, play/pausa, anterior/siguiente, barra de progreso con seek libre,
  aleatorio, repetir (todo / una), velocidad (0,75× a 2×).
- **Playlists**, **favoritos** y **búsqueda** (sin importar tildes).
- **Media Session**: título, artista, carátula y botones en la pantalla de bloqueo y en los auriculares.
- **Espacio**: cuánto ocupa la biblioteca, canciones que más ocupan, borrado de una, varias o todas.
- Pide **almacenamiento persistente** (`navigator.storage.persist()`) al importar la primera canción.

## Qué hace la Fase 2 (Jamendo)

- Pestaña **Buscar**: busca por canción, artista, álbum o etiqueta. Sin búsqueda, muestra lo más popular de la semana.
- Toca una canción para escucharla en **streaming**. Entra en la cola, favoritos y playlists como cualquier otra.
- **No guarda el audio** de Jamendo: sus condiciones prohíben el acceso offline. Solo guarda el título, el artista
  y los enlaces de las canciones que marcas como favoritas o añades a una playlist.
- **Atribución**: cada canción muestra el artista con enlace a su página de Jamendo y a su licencia
  (en el reproductor y en el menú ⋯), como exigen sus condiciones.
- Tu `client_id` se guarda solo en tu iPhone (`localStorage`), nunca en el repo.

Qué es Jamendo: música de artistas independientes con licencias Creative Commons.
**No** tiene los éxitos comerciales; esos solo se pueden escuchar en sus apps oficiales.

### Conseguir tu client_id (gratis)

1. Crea una cuenta en [devportal.jamendo.com](https://devportal.jamendo.com).
2. Crea una aplicación (nombre: "Reproductor personal"; web: `https://izanhg2411.github.io/reproductor-musica/`).
3. Acepta las [condiciones de uso de la API](https://devportal.jamendo.com/api_terms_of_use): gratis para uso no comercial.
4. Copia el **Client ID** y pégalo en la app: pestaña **Buscar**, o **Ajustes → Jamendo**.
5. Pulsa **Probar conexión** en Ajustes.

### Endpoints usados (documentación oficial)

- `GET https://api.jamendo.com/v3.0/tracks/` con `search`, `boost`, `order=popularity_week`, `include=musicinfo`,
  `audioformat=mp32`, `imagesize=300`, `limit` y `offset`. ([docs](https://developer.jamendo.com/v3.0/tracks))
- Campo `audio` de cada resultado para el streaming. Si faltara, `GET /v3.0/tracks/file/?id=…&action=stream`.
  ([docs](https://developer.jamendo.com/v3.0/tracks/file))

## Audius (segunda fuente)

- En **Buscar** eliges la fuente: **Audius** (por defecto) o **Jamendo**.
- Audius es una plataforma gratuita donde los artistas suben su música. Puedes buscar reggaetón,
  trap o cualquier estilo; lo que encuentres depende de lo que suban los artistas. No hace falta cuenta ni clave.
- Atajos de búsqueda: Reggaetón, Trap latino, Dembow, Perreo, Latin hip hop.
- Sin búsqueda, muestra las tendencias de la semana.
- **Solo canciones gratuitas**: se ocultan las de acceso restringido o de pago.
- **Solo streaming**: sus condiciones de API solo permiten caché durante la sesión, así que no se guarda audio.
- Cada canción enlaza a su página de Audius desde el menú ⋯ y el reproductor.
- Tampoco están aquí los éxitos de grandes discográficas (por ejemplo, Bad Bunny): eso solo está en las apps oficiales.

### Endpoints usados

- Host `https://api.audius.co/v1` y parámetro `app_name` (guía «Log in with Audius» en [docs.audius.co](https://docs.audius.co)).
- `GET /tracks/search?query=…`, `GET /tracks/trending?time=week` y `GET /tracks/{track_id}/stream`
  (referencia [audiusproject.github.io/api-docs](https://audiusproject.github.io/api-docs); la referencia nueva no se pudo leer como texto).
- Condiciones: [API Terms de Audius](https://audius.co/documents/ApiTerms.pdf) (2 de julio de 2025).

## PWA: instalar la app (Fase 3)

- `manifest.webmanifest` con nombre, colores e iconos, y `apple-touch-icon` para iOS.
- `sw.js` (service worker) guarda la **interfaz** para que la app abra sin conexión.
  Tus canciones importadas ya están en IndexedDB, así que suenan sin internet.
- **Nunca** guarda nada de Jamendo ni de Audius: sus peticiones van directas a la red.
- Cuando publico una versión nueva, la app muestra **«Nueva versión disponible» → Actualizar**.

### Instalar en el iPhone

1. Abre `https://izanhg2411.github.io/reproductor-musica/` en **Safari**.
2. Toca **Compartir** (el cuadrado con la flecha) → **Añadir a pantalla de inicio**.
   Si aparece **Abrir como app web**, déjalo activado. Pulsa **Añadir**.
3. Abre la app desde su icono. Se abre a pantalla completa, sin la barra de Safari.
4. La app instalada **no comparte datos con Safari**: vuelve a pegar el Client ID de Jamendo
   e importa tus canciones desde la app instalada.
5. En **Ajustes**, pulsa **Pedir almacenamiento persistente**.

### Probar el modo sin conexión

1. Abre la app instalada una vez con internet.
2. Activa el **modo avión** y vuelve a abrirla: debe cargar y reproducir tus canciones importadas.
3. Buscar en Audius o Jamendo mostrará un error de conexión (es lo esperado).

## Estructura

```
index.html        Estructura de la página
css/styles.css    Diseño oscuro pensado para iPhone
js/app.js         Arranque, pantallas y eventos
js/player.js      Reproductor: cola, modos y Media Session
js/library.js     Importación de archivos y espacio
js/tags.js        Lector de metadatos (mp3, m4a, flac)
js/jamendo.js     Cliente de la API de Jamendo (búsqueda y streaming)
js/audius.js      Cliente de la API de Audius (búsqueda, tendencias y streaming)
js/db.js          IndexedDB
js/ui.js          Hojas de acciones, avisos y formato
js/icons.js       Iconos SVG
manifest.webmanifest  Datos de la app instalable
sw.js             Service worker (interfaz sin conexión y avisos de actualización)
icons/            Iconos de la app
.nojekyll         Evita que GitHub Pages procese el sitio con Jekyll
```

## Probarlo en el ordenador (Windows)

Los módulos de JavaScript no funcionan abriendo `index.html` con doble clic: hace falta un servidor local.
Elige una opción en PowerShell, dentro de la carpeta del repo:

```powershell
# Opción A: si tienes Python
python -m http.server 8000

# Opción B: si tienes Node.js
npx serve .
```

Abre `http://localhost:8000` (o la dirección que muestre `npx serve`).
También vale la extensión **Live Server** de VS Code.

## Publicar en GitHub Pages (una sola vez)

1. En GitHub, abre el repo y ve a **Settings → Pages**.
2. En **Source**, elige **Deploy from a branch**.
3. En **Branch**, elige `main` y la carpeta `/ (root)`. Pulsa **Save**.
4. Espera 1 o 2 minutos. La dirección será `https://izanhg2411.github.io/reproductor-musica/`.

## Probarlo en el iPhone

1. Abre en Safari `https://izanhg2411.github.io/reproductor-musica/`.
2. Pulsa **Importar** y elige una o dos canciones desde **Archivos**.
3. Comprueba que salen título, artista y carátula.
4. Toca una canción. Prueba pausa, siguiente, anterior y arrastrar la barra de progreso.
5. Bloquea el iPhone: deberían aparecer la carátula y los controles en la pantalla de bloqueo.
6. Prueba los botones de los auriculares (pausa / siguiente).
7. Ve a **Ajustes** y comprueba el tamaño. Borra una canción desde el menú ⋯.
8. En **Ajustes → Jamendo**, pega tu Client ID y pulsa **Probar conexión**.
9. Ve a **Buscar**, busca algo (por ejemplo `chill` o `rock`) y toca una canción.
10. Bloquea el iPhone con una canción de Jamendo sonando y prueba los controles.

> Importante: Safari y la app instalada **no comparten datos**. Usa la app instalada (ver «PWA»).

## Limitaciones conocidas de iOS

- **Borrado de datos**: iOS puede borrar la biblioteca si el iPhone se queda sin espacio o si no usas
  la app en mucho tiempo. `persist()` lo pide, pero Safari decide si lo concede.
  Guarda siempre tus archivos originales en otro sitio.
- **Pantalla de bloqueo**: hay un fallo conocido de WebKit: tras pausar unos 30 s desde la pantalla
  de bloqueo, el botón de play puede dejar de responder hasta abrir la app.
- **Primer play**: iOS exige que el primer play sea un toque tuyo. Por eso, al abrir la app,
  la última canción aparece en pausa.
- **Sin ecualizador ni crossfade**: Web Audio se corta en segundo plano en iOS, así que se usa solo `<audio>`.
- **Jamendo sin conexión**: el streaming necesita internet. Sin red, la búsqueda muestra un error
  y solo suenan tus archivos importados.
- **Formatos**: FLAC y ALAC dependen del soporte de Safari. Si un archivo no se puede reproducir,
  la app lo avisa y no lo guarda.

## Lo que no se ha podido comprobar

- Si la API de Jamendo permite llamadas desde una web (CORS). Las pruebas se hicieron con respuestas
  simuladas que imitan la documentación. **Probar conexión** lo confirma en tu iPhone.
- El límite exacto de peticiones de Jamendo: sus condiciones no dan una cifra.
- La API real de Audius: se probó con respuestas simuladas. La referencia de rutas es antigua.
  **Ajustes → Audius → Probar conexión** lo confirma en tu iPhone.

## Cómo revertir una fase

Desde el navegador: abre el Pull Request fusionado y pulsa **Revert**. GitHub crea un PR nuevo que deshace los cambios; fusiónalo.

Desde PowerShell:

```powershell
git clone https://github.com/izanhg2411/reproductor-musica.git
cd reproductor-musica
git log --oneline          # copia el identificador del commit de la fase
git revert -m 1 <id-del-merge>   # si fusionaste con "Create a merge commit"
# o bien:  git revert <id-del-commit>   si usaste "Squash and merge"
git push
```

Para borrar los datos del iPhone: pantalla **Ajustes → Borrar toda la biblioteca**, o en
**Ajustes → Apps → Safari → Avanzado → Datos de sitios web** busca `github.io` y bórralo.
