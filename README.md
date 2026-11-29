# Quitar metadatos de IA

**Koptiva: herramienta gratuita que quita metadatos de fotos, videos y documentos en tu navegador.**

Es el motor de código abierto de **[koptiva.com/quitar-ia](https://koptiva.com/quitar-ia)** y **[koptiva.com/quitar-metadatos](https://koptiva.com/quitar-metadatos)**: es gratis e ilimitado, no pide cuenta y no tiene anuncios. Todo se procesa en el dispositivo de la persona, **los archivos nunca se suben a ningún servidor**, y este código lo demuestra: `nucleo.js` no hace ninguna petición de red. (La única que hace `trabajador.js` es descargar JSZip o pdf-lib de cdnjs cuando llega un Office o un PDF; el archivo no viaja.)

*English: open-source engine behind koptiva.com/quitar-ia. It removes AI provenance metadata (C2PA Content Credentials, IPTC DigitalSourceType) and hidden data (EXIF, GPS, XMP, author properties) from photos, videos and documents, entirely in the browser, without re-encoding.*

---

## Qué quita y qué deja igual

| Archivo | Lo que quita | Lo que queda igual |
|---|---|---|
| Fotos (JPG, PNG, WebP, GIF) | Credenciales de contenido **C2PA**, marca **IPTC** «generado/editado con IA», XMP con el historial de edición, **EXIF** (cámara, fechas, **GPS**, programa), prompts de Stable Diffusion/ComfyUI | Cada píxel (**no recomprime**), el perfil de color y la orientación |
| Videos (MP4, MOV) | C2PA, programa, ubicación, fechas | Cada fotograma y el sonido (no carga el video entero en memoria) |
| Word, Excel, PowerPoint, LibreOffice | Autor, quién lo modificó, empresa, programa, plantilla, tiempo de edición, propiedades personalizadas, miniatura, nombres en comentarios, metadatos de las imágenes de adentro, huellas de archivos generados con código (python-docx, openpyxl…) | Todo el contenido y el formato |
| PDF | Autor, programa, fechas, XMP, credenciales C2PA adjuntas, datos privados de Adobe, metadatos de las imágenes | Páginas, texto, enlaces y formularios |

## Lo que no quita (a propósito)

- **Marcas de agua dentro de los píxeles**, como SynthID de Google. No son metadatos, y quitarlas exigiría alterar la imagen. Este proyecto no edita contenido.
- La etiqueta de IA que la persona activa al publicar.

## Instagram y la etiqueta «AI content»

Meta dice que etiqueta el contenido cuando detecta los indicadores estándar de IA dentro del archivo (C2PA e IPTC). En nuestra prueba del 26 de noviembre de 2026, la misma foto editada con ChatGPT salió en Instagram con «AI content» tal como la entrega ChatGPT, y **sin etiqueta** después de limpiarla con este motor, con los píxeles idénticos. Instagram puede usar otros métodos, así que no se garantiza.

**Úsalo para tu privacidad y para fotos reales que solo retocaste. Si un contenido fue generado con IA, decláralo.**

## Uso

### En el navegador
```html
<script src="nucleo.js"></script>
<script>
  const archivo = /* un File de un <input type="file"> */;
  const r = await Limpiador.limpiarArchivo(archivo, archivo.name, { JSZip, PDFLib });
  // r.blob = el archivo limpio · r.ia = marcas de IA que tenía · r.hallazgos = lo que se quitó
  const quedan = await Limpiador.verificarArchivo(r.blob, archivo.name, { JSZip, PDFLib }); // [] = limpio
</script>
```
- `trabajador.js` es un Web Worker listo para limpiar fuera de la página, un archivo a la vez.
- JSZip (Office) y pdf-lib (PDF) solo hacen falta para esos formatos.

### En Node
```bash
npm i jszip pdf-lib   # opcional: para Office y PDF
node ejemplo.mjs foto.jpg
```

### API
- `limpiar(bytes, nombre, libs, opc)` → `{ datos, tipo, hallazgos, ia, codigos }`
- `limpiarArchivo(file, nombre, libs, opc)` → `{ blob, tipo, hallazgos, ia, antes, despues, codigos }`
- `codigos`: lo mismo que `hallazgos` e `ia`, en el mismo orden, como códigos estables que no cambian nunca (`{ hallazgos: [{ codigo: "exif" }, { codigo: "autor", autor: "Ana" }], ia: ["c2pa", "openai"] }`), para mostrarlo en cualquier idioma. Cada error trae `err.codigo` (`danado`, `zip`, `pdf_contrasena`, `pdf_ilegible`, `no_compatible`, `tiff`, `office_viejo`, `heif`). Los textos en español siguen iguales.
- `verificar(bytes, nombre, libs)` / `verificarArchivo(blob, nombre, libs)` → lista de marcas de IA que quedan (vacía = limpio)
- `detectar(cabecera)` → tipo de archivo
- `opc.conservar = true` → solo quita C2PA y lo que nombra una IA, y conserva cámara y copyright

## Cómo funciona

- **JPEG:** quita los segmentos APP1 (EXIF/XMP), APP11 (JUMBF/C2PA), APP13 (IPTC), comentarios y datos después del final de la imagen. Conserva JFIF, ICC y Adobe, y deja un EXIF mínimo solo con la orientación.
- **PNG y WebP:** quita los chunks de texto, `eXIf`, `iTXt` XMP, `caBX` y `C2PA`.
- **MP4/MOV:** lee solo las cabeceras y el índice (`moov`), quita `uuid` de C2PA, `udta` y `meta`, y corrige las posiciones (`stco`/`co64`). Los fotogramas se copian tal cual.
- **Office/ODF:** reescribe las propiedades (core, app, custom) y limpia las imágenes internas.
- **PDF:** borra Info, XMP, PieceInfo y los C2PA adjuntos, y limpia las imágenes JPEG internas.
- **Al terminar, vuelve a revisar el archivo limpio.**

## Licencia

MIT © 2026 [Koptiva](https://koptiva.com), una empresa de software de Pereira, Colombia. Úsalo libremente; mantén el aviso de licencia.
