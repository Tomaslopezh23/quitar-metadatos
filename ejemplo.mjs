// Limpia un archivo desde la terminal: node ejemplo.mjs foto.jpg
// Para Word/Excel/PowerPoint hace falta `jszip`; para PDF, `pdf-lib` (npm i jszip pdf-lib).
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Limpiador = require('./nucleo.js');
const libs = {};
try { libs.JSZip = require('jszip'); } catch {}
try { libs.PDFLib = require('pdf-lib'); } catch {}

const ruta = process.argv[2];
if (!ruta) { console.log('Uso: node ejemplo.mjs <archivo>'); process.exit(1); }
const bytes = new Uint8Array(await readFile(ruta));
const r = await Limpiador.limpiar(bytes, ruta, libs);
const salida = ruta.replace(/(\.[^.]+)$/, '-limpio$1');
await writeFile(salida, r.datos);
console.log('Tipo:', r.tipo);
console.log('Marcas de IA que tenía:', r.ia.length ? r.ia.join(' · ') : 'ninguna');
console.log('Se quitó:', r.hallazgos.length ? r.hallazgos.join(' · ') : 'nada');
console.log('Revisión final:', (await Limpiador.verificar(r.datos, salida, libs)).length ? 'quedan marcas' : '0 marcas de IA');
console.log('Guardado en', salida);
