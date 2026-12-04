# Reproductor de música (PWA personal)

Reproductor de música personal para iPhone, hecho con HTML, CSS y JavaScript nativos.
Sin frameworks, sin dependencias y sin paso de build: los archivos del repo son la app.

Solo reproduce música que te pertenece (archivos que importas tú). En fases siguientes
se añadirá música con licencia libre de Jamendo, siempre en streaming.

## Estado por fases

| Fase | Contenido | Estado |
|------|-----------|--------|
| 1 | Reproductor con biblioteca local | ✅ Esta versión |
| 2 | Estadísticas y Wrapped | Pendiente |
| 3 | Jamendo (streaming legal) | Pendiente |
| 4 | PWA instalable y modo offline | Pendiente |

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

## Estructura

```
index.html        Estructura de la página
css/styles.css    Diseño oscuro pensado para iPhone
js/app.js         Arranque, pantallas y eventos
js/player.js      Reproductor: cola, modos y Media Session
js/library.js     Importación de archivos y espacio
js/tags.js        Lector de metadatos (mp3, m4a, flac)
js/db.js          IndexedDB
js/ui.js          Hojas de acciones, avisos y formato
js/icons.js       Iconos SVG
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
7. Ve a **Espacio** y comprueba el tamaño. Borra una canción desde el menú ⋯.

> Importante: en la Fase 4 instalarás la app en la pantalla de inicio. Safari y la app instalada
> **no comparten datos**, así que lo que importes ahora en Safari no aparecerá en la app instalada.
> Para esta fase, importa solo un par de canciones de prueba.

## Limitaciones conocidas de iOS

- **Borrado de datos**: iOS puede borrar la biblioteca si el iPhone se queda sin espacio o si no usas
  la app en mucho tiempo. `persist()` lo pide, pero Safari decide si lo concede.
  Guarda siempre tus archivos originales en otro sitio.
- **Pantalla de bloqueo**: hay un fallo conocido de WebKit: tras pausar unos 30 s desde la pantalla
  de bloqueo, el botón de play puede dejar de responder hasta abrir la app.
- **Primer play**: iOS exige que el primer play sea un toque tuyo. Por eso, al abrir la app,
  la última canción aparece en pausa.
- **Sin ecualizador ni crossfade**: Web Audio se corta en segundo plano en iOS, así que se usa solo `<audio>`.
- **Formatos**: FLAC y ALAC dependen del soporte de Safari. Si un archivo no se puede reproducir,
  la app lo avisa y no lo guarda.

## Cómo revertir esta fase

Desde el navegador: abre el Pull Request fusionado y pulsa **Revert**. GitHub crea un PR nuevo que deshace los cambios; fusiónalo.

Desde PowerShell:

```powershell
git clone https://github.com/izanhg2411/reproductor-musica.git
cd reproductor-musica
git log --oneline          # copia el identificador del commit "Fase 1"
git revert -m 1 <id-del-merge>   # si fusionaste con "Create a merge commit"
# o bien:  git revert <id-del-commit>   si usaste "Squash and merge"
git push
```

Para borrar los datos del iPhone: pantalla **Espacio → Borrar toda la biblioteca**, o en
**Ajustes → Apps → Safari → Avanzado → Datos de sitios web** busca `github.io` y bórralo.
