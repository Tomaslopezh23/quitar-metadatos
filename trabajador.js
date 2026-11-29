/* Limpia los archivos fuera de la página para que la pantalla nunca se congele.
   Un archivo a la vez. Carga cada librería solo cuando llega su formato. */
importScripts('nucleo.js');
const CDN = {
  JSZip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  PDFLib: 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js'
};
const necesita = (nombre) => { if (!self[nombre]) importScripts(CDN[nombre]); return self[nombre]; };

self.onmessage = async (e) => {
  if (e.data.precargar) { try { necesita('JSZip'); necesita('PDFLib'); } catch (err) {} return; }
  const { id, archivo, nombre, opc } = e.data;
  try {
    const cabeza = new Uint8Array(await archivo.slice(0, 1024).arrayBuffer());
    const tipo = Limpiador.detectar(cabeza);
    const libs = {};
    if (tipo === 'zip') libs.JSZip = necesita('JSZip');
    if (tipo === 'pdf') libs.PDFLib = necesita('PDFLib');
    const r = await Limpiador.limpiarArchivo(archivo, nombre, libs, opc);
    const quedan = await Limpiador.verificarArchivo(r.blob, nombre, libs);
    self.postMessage({ id, ok: true, blob: r.blob, tipo: r.tipo, hallazgos: r.hallazgos, ia: r.ia, antes: r.antes, despues: r.despues, quedan, codigos: r.codigos });
  } catch (err) {
    self.postMessage({ id, ok: false, heif: !!err.heif, mensaje: err.message || 'No se pudo limpiar este archivo', codigo: err.codigo });
  }
};
