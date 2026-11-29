/* Quitar metadatos de IA — motor de Koptiva (https://koptiva.com/quitar-ia). Licencia MIT.
   Quita C2PA, IPTC, XMP, EXIF/GPS y propiedades de autor de fotos, videos y documentos, sin recomprimir.
   Corre igual en el navegador y en Node. Todo se procesa en memoria: el archivo nunca sale del equipo.
   Uso: await Limpiador.limpiar(bytes, nombre, {JSZip, PDFLib}) → {datos, nombre, tipo, hallazgos, ia, aviso, codigos}
   Códigos estables: además de los textos en español (hallazgos, ia, el mensaje de un error), el resultado trae
   codigos = { hallazgos: [{codigo, ...valores}], ia: [codigo] } en el mismo orden, y cada error trae err.codigo.
   Los códigos no cambian nunca: con ellos se puede decir lo mismo en cualquier idioma. */
(function (root) {
  'use strict';

  // ---------- utilidades ----------
  const be16 = (b, o) => (b[o] << 8) | b[o + 1];
  const be32 = (b, o) => ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
  const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const asc = (b, o, n) => { let s = ''; for (let i = o; i < o + n && i < b.length; i++) s += String.fromCharCode(b[i]); return s; };
  const latin = (b) => { let s = ''; const n = Math.min(b.length, 400000); for (let i = 0; i < n; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, Math.min(i + 8192, n))); return s; };
  function unir(partes) { let n = 0; for (const p of partes) n += p.length; const r = new Uint8Array(n); let o = 0; for (const p of partes) { r.set(p, o); o += p.length; } return r; }
  const w32be = (v) => new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
  const w32le = (v) => new Uint8Array([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]);
  const bytes = (s) => { const r = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) r[i] = s.charCodeAt(i) & 255; return r; };
  /** mt8 · Un error con su código estable (el texto en español queda igual). */
  const fallo = (codigo, texto) => Object.assign(new Error(texto), { codigo });

  // Señales de IA conocidas: lo que buscamos dentro de lo que se va a borrar, para explicarle a la persona.
  const SENALES = [
    [/compositeWithTrainedAlgorithmicMedia/i, 'Marca IPTC "editado con IA"', 'iptc_ia_editado'],
    [/(?<!compositeWith)trainedAlgorithmicMedia/i, 'Marca IPTC "generado con IA"', 'iptc_ia_generado'],
    [/(?<![a-z])algorithmicMedia/i, 'Marca IPTC de contenido algorítmico', 'iptc_algoritmico'],
    [/c2pa/i, 'Credenciales de contenido (C2PA)', 'c2pa'],
    [/Firefly|Generative Fill|Generative Expand|generativeFill/i, 'Adobe Firefly / Relleno generativo', 'firefly'],
    [/Clean ?Up/i, 'Apple "Clean Up"', 'apple_clean_up'],
    [/Edited with Google AI|Made with Google AI|Magic Editor|Magic Eraser/i, 'Google Fotos (edición con IA)', 'google_fotos'],
    [/Galaxy AI|Generative Edit|Samsung.{0,20}AI/i, 'Samsung Galaxy AI', 'galaxy_ai'],
    [/Meta AI|Imagined with AI/i, 'Meta AI', 'meta_ai'],
    [/OpenAI|ChatGPT|DALL.?E|Sora/i, 'OpenAI (ChatGPT / DALL·E / Sora)', 'openai'],
    [/Gemini|Imagen|SynthID/i, 'Google Gemini / Imagen', 'gemini'],
    [/Midjourney/i, 'Midjourney', 'midjourney'],
    [/Stable Diffusion|ComfyUI|Automatic1111|Negative prompt|"sampler/i, 'Stable Diffusion / ComfyUI (parámetros y prompt)', 'stable_diffusion'],
    [/Copilot|Microsoft Designer|Bing Image Creator/i, 'Microsoft Copilot / Designer', 'copilot'],
    [/Canva/i, 'Canva', 'canva'],
    [/Made (with|w\/) AI|AI[- ]generated|Generated (with|by) AI|Created (with|by) AI|Edited with AI|Hecho con IA|Creado con IA/i, 'Etiqueta "hecho con IA"', 'etiqueta_ia'],
    [/python-docx|python-pptx|openpyxl|xlsxwriter|reportlab|Un-named|Steve Canny/i, 'Documento hecho con código (típico de ChatGPT o Claude)', 'python_docx'],
    [/Leonardo\.?ai|Ideogram|Runway|Kling|Pika|Flux|Black Forest Labs|Nano Banana/i, 'Generador de IA (Leonardo, Ideogram, Runway, Flux…)', 'generador_ia']
  ];
  /** mt8 · El código de cada marca de IA, por su nombre. */
  const CODIGO_IA = new Map(SENALES.map(([, n, c]) => [n, c]));
  const codigoIa = (n) => CODIGO_IA.get(n) || 'otra_ia';
  function buscarSenales(texto, ia) { for (const [re, nombre] of SENALES) if (re.test(texto) && !ia.includes(nombre)) ia.push(nombre); }

  // ---------- EXIF mínimo: solo conserva la orientación para que la foto no salga girada ----------
  function leerOrientacion(t) {
    if (t && t.length > 6 && asc(t, 0, 6) === 'Exif\0\0') t = t.subarray(6);
    if (!t || t.length < 8) return 1;
    const le = t[0] === 0x49;
    const r16 = (o) => le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1];
    const r32 = (o) => le ? le32(t, o) : be32(t, o);
    const ifd = r32(4); if (ifd + 2 > t.length) return 1;
    const n = r16(ifd);
    for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (e + 12 > t.length) break; if (r16(e) === 0x0112) { const v = r16(e + 8); return v >= 1 && v <= 8 ? v : 1; } }
    return 1;
  }
  const exifMinimo = (or) => new Uint8Array([0x49, 0x49, 0x2A, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, or, 0, 0, 0, 0, 0, 0, 0]);

  // Decide si un bloque de metadatos se va. Modo normal: se va todo.
  // Modo "conservar" (fotógrafos): solo se van las credenciales C2PA y los bloques que nombran una IA.
  const C2PA = 'Credenciales de contenido (C2PA)';
  const NOMBRES = { iDOT: 'Datos técnicos del iPhone', tIME: 'Fecha en que se guardó', eXIf: 'EXIF (cámara, fechas, GPS, programa)', EXIF: 'EXIF (cámara, fechas, GPS, programa)', 'XMP ': 'XMP (historial de edición, IPTC)', caBX: C2PA, C2PA: C2PA, udta: 'Datos del video (programa, GPS, fechas)', meta: 'Datos del video (programa, GPS, fechas)', uuid: 'Datos internos del programa', 'XMP_': 'XMP (historial de edición, IPTC)' };
  const nombreBloque = (t) => NOMBRES[t] || 'Otros datos internos (' + String(t).trim() + ')';
  function seQuita(r, opc, datos, etiqueta, esC2PA) {
    const ia = []; buscarSenales(latin(datos), ia);
    if (esC2PA && !ia.includes(C2PA)) ia.unshift(C2PA);
    if (opc && opc.conservar && !esC2PA && !ia.length) return false;
    for (const x of ia) if (!r.ia.includes(x)) r.ia.push(x);
    if (!r.hallazgos.includes(etiqueta)) r.hallazgos.push(etiqueta);
    return true;
  }

  // ---------- JPEG: se quitan los segmentos de metadatos sin tocar la imagen (no se recomprime) ----------
  function limpiarJPEG(b, r, opc) {
    if (b[0] !== 0xFF || b[1] !== 0xD8) throw fallo('danado', 'El JPEG está dañado');
    const guardados = []; let o = 2, orient = 1, fin = b.length;
    while (o < b.length) {
      if (b[o] !== 0xFF) throw fallo('danado', 'El JPEG está dañado');
      const m = b[o + 1];
      if (m === 0xFF) { o++; continue; }
      if (m === 0xD9) { fin = o + 2; break; }
      if ((m >= 0xD0 && m <= 0xD7) || m === 0x01) { guardados.push(b.subarray(o, o + 2)); o += 2; continue; }
      const len = be16(b, o + 2), seg = b.subarray(o, o + 2 + len), datos = b.subarray(o + 4, o + 2 + len);
      if (m === 0xDA) { // inicio de la imagen comprimida: se copia tal cual hasta el final (EOI)
        let p = o + 2 + len;
        while (p < b.length - 1) {
          if (b[p] !== 0xFF) { p++; continue; }
          const n = b[p + 1];
          if (n === 0x00 || n === 0xFF || (n >= 0xD0 && n <= 0xD7)) { p += n === 0xFF ? 1 : 2; continue; }
          if (n === 0xD9) { p += 2; break; }
          p += 2 + be16(b, p + 2); // otro segmento entre barridos (JPEG progresivo)
        }
        guardados.push(b.subarray(o, p)); fin = p; o = p; break;
      }
      const firma = asc(datos, 0, 40);
      let guardar = true;
      if (m === 0xE0) guardar = firma.startsWith('JFIF') || firma.startsWith('JFXX');
      else if (m === 0xE1) {
        const exif = firma.startsWith('Exif\0'), xmp = firma.startsWith('http://ns.adobe.com/xap/1.0/') || firma.startsWith('http://ns.adobe.com/xmp/extension/');
        guardar = !seQuita(r, opc, datos, exif ? 'EXIF (cámara, fechas, GPS, programa)' : xmp ? 'XMP (historial de edición, IPTC)' : 'Otros metadatos', false);
        if (exif && !guardar) orient = leerOrientacion(datos.subarray(6));
      }
      else if (m === 0xE2) { guardar = firma.startsWith('ICC_PROFILE'); if (!guardar) seQuita(r, null, datos, 'Datos de varias imágenes (MPF)', false); }
      else if (m === 0xEB) guardar = !seQuita(r, opc, datos, 'Credenciales de contenido (C2PA / JUMBF)', true);
      else if (m === 0xED) guardar = !seQuita(r, opc, datos, 'IPTC / Photoshop', false);
      else if (m === 0xEE) guardar = firma.startsWith('Adobe'); // necesario para los colores en algunos JPEG
      else if (m >= 0xE3 && m <= 0xEF) guardar = !seQuita(r, opc, datos, 'Otros metadatos', /jumb|c2pa/i.test(asc(datos, 0, 64)));
      else if (m === 0xFE) guardar = !seQuita(r, opc, datos, 'Comentario', false);
      if (guardar) guardados.push(seg);
      o += 2 + len;
    }
    if (fin < b.length - 2) seQuita(r, null, b.subarray(fin), 'Datos ocultos después de la imagen', false);
    const partes = [new Uint8Array([0xFF, 0xD8])];
    let i = 0;
    if (guardados[0] && guardados[0][1] === 0xE0) partes.push(guardados[i++]);
    if (orient !== 1 && !(opc && opc.sinOrientacion)) { const t = exifMinimo(orient); const pay = unir([bytes('Exif\0\0'), t]); partes.push(new Uint8Array([0xFF, 0xE1, (pay.length + 2) >> 8, (pay.length + 2) & 255]), pay); }
    for (; i < guardados.length; i++) partes.push(guardados[i]);
    const ult = partes[partes.length - 1];
    if (!(ult[ult.length - 2] === 0xFF && ult[ult.length - 1] === 0xD9)) partes.push(new Uint8Array([0xFF, 0xD9]));
    return unir(partes);
  }

  // ---------- PNG ----------
  const PNG_OK = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'bKGD', 'hIST', 'pHYs', 'sPLT', 'acTL', 'fcTL', 'fdAT', 'cICP', 'mDCV', 'mDCv', 'cLLI', 'cLLi']);
  const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = (d) => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = crcT[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function chunkPNG(tipo, datos) { const td = unir([bytes(tipo), datos]); return unir([w32be(datos.length), td, w32be(crc(td))]); }
  function limpiarPNG(b, r, opc) {
    const partes = [b.subarray(0, 8)]; let o = 8, orient = 1, puesto = false;
    while (o + 12 <= b.length) {
      const len = be32(b, o), tipo = asc(b, o + 4, 4), total = 12 + len;
      const datos = b.subarray(o + 8, o + 8 + len);
      if (tipo === 'IDAT' && !puesto) { puesto = true; if (orient !== 1) partes.push(chunkPNG('eXIf', exifMinimo(orient))); }
      let guardar = PNG_OK.has(tipo);
      if (!guardar) {
        let etq = nombreBloque(tipo), texto = latin(datos);
        if (/^[tz]EXt$|^[tz]TXt$|^iTXt$/.test(tipo)) { const k = asc(datos, 0, 80).split('\0')[0]; etq = 'Texto incrustado: ' + k; if (/^(parameters|prompt|workflow|Dream|sd-metadata|invokeai)$/i.test(k)) texto += ' Stable Diffusion'; }
        guardar = !seQuita(r, opc, bytes(texto), etq, tipo === 'caBX');
        if (!guardar && tipo === 'eXIf') orient = leerOrientacion(datos);
      }
      if (guardar) partes.push(b.subarray(o, o + total));
      o += total; if (tipo === 'IEND') break;
    }
    return unir(partes);
  }

  // ---------- WebP ----------
  function limpiarWebP(b, r, opc) {
    const partes = []; let o = 12, orient = 1, vp8x = -1, conExif = false, conXmp = false;
    while (o + 8 <= b.length) {
      const id = asc(b, o, 4), len = le32(b, o + 4), total = 8 + len + (len & 1);
      const datos = b.subarray(o + 8, o + 8 + len);
      let guardar = ['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP'].includes(id);
      if (!guardar) {
        const etq = nombreBloque(id);
        guardar = !seQuita(r, opc, datos, etq, id === 'C2PA');
        if (!guardar && id === 'EXIF') orient = leerOrientacion(datos);
        if (guardar && id === 'EXIF') conExif = true;
        if (guardar && id === 'XMP ') conXmp = true;
      }
      if (guardar) { if (id === 'VP8X') vp8x = partes.length; partes.push(b.slice(o, o + total)); }
      o += total;
    }
    if (vp8x >= 0) {
      const v = partes[vp8x]; v[8] &= ~0x0C;
      if (conXmp) v[8] |= 0x04;
      if (conExif) v[8] |= 0x08;
      else if (orient !== 1) { v[8] |= 0x08; const t = exifMinimo(orient); partes.push(unir([bytes('EXIF'), w32le(t.length), t])); }
    }
    const cuerpo = unir(partes);
    return unir([bytes('RIFF'), w32le(cuerpo.length + 4), bytes('WEBP'), cuerpo]);
  }

  // ---------- GIF ----------
  function limpiarGIF(b, r, opc) {
    const partes = []; let o = 13;
    const tieneCT = b[10] & 0x80; if (tieneCT) o += 3 * (1 << ((b[10] & 7) + 1));
    partes.push(b.subarray(0, o));
    const saltarSub = (p) => { while (p < b.length && b[p] !== 0) p += b[p] + 1; return p + 1; };
    while (o < b.length) {
      const t = b[o];
      if (t === 0x3B) { partes.push(new Uint8Array([0x3B])); break; }
      if (t === 0x2C) {
        let p = o + 10; if (b[o + 9] & 0x80) p += 3 * (1 << ((b[o + 9] & 7) + 1));
        p = saltarSub(p + 1); partes.push(b.subarray(o, p)); o = p; continue;
      }
      if (t === 0x21) {
        const et = b[o + 1], fin = saltarSub(o + 2); let guardar = true;
        if (et === 0xFE) guardar = !seQuita(r, opc, b.subarray(o, fin), 'Comentario', false);
        if (et === 0xFF) { const app = asc(b, o + 3, 11); if (!/^(NETSCAPE2\.0|ANIMEXTS1\.0|ICCRGBG1012)/.test(app)) guardar = !seQuita(r, opc, b.subarray(o, fin), app.startsWith('XMP') ? 'XMP (historial de edición, IPTC)' : nombreBloque(app.trim()), false); }
        if (guardar) partes.push(b.subarray(o, fin));
        o = fin; continue;
      }
      throw fallo('danado', 'El GIF está dañado');
    }
    return unir(partes);
  }

  // ---------- MP4 / MOV (videos y Reels) ----------
  const CONTENEDORES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'mvex']);
  const FUERA = new Set(['udta', 'meta', 'uuid', 'XMP_']);
  function cajas(b, ini, fin) {
    const lista = []; let o = ini;
    while (o + 8 <= fin) {
      let tam = be32(b, o), cab = 8; const tipo = asc(b, o + 4, 4);
      if (tam === 1) { tam = be32(b, o + 8) * 4294967296 + be32(b, o + 12); cab = 16; }
      else if (tam === 0) tam = fin - o;
      if (tam < cab || o + tam > fin) throw fallo('danado', 'El video está dañado');
      lista.push({ o, tam, cab, tipo }); o += tam;
    }
    return lista;
  }
  function reconstruir(b, caja, r, tablas, base) {
    // devuelve los bytes nuevos de un contenedor; anota dónde quedan las tablas de posiciones (stco/co64)
    const hijos = cajas(b, caja.o + caja.cab, caja.o + caja.tam), partes = []; let pos = 8;
    for (const h of hijos) {
      if (FUERA.has(h.tipo)) { r.hallazgos.push(nombreBloque(h.tipo)); buscarSenales(latin(b.subarray(h.o, h.o + h.tam)), r.ia); continue; }
      let d;
      if (CONTENEDORES.has(h.tipo)) d = reconstruir(b, h, r, tablas, base + pos);
      else { d = b.slice(h.o, h.o + h.tam); if (h.tipo === 'stco' || h.tipo === 'co64') tablas.push({ pos: base + pos + h.cab, tipo: h.tipo }); }
      partes.push(d); pos += d.length;
    }
    const cuerpo = unir(partes);
    return unir([w32be(cuerpo.length + 8), bytes(caja.tipo), cuerpo]);
  }
  // Los videos se leen por partes: solo las cabeceras y el índice (moov). Lo pesado (imagen y sonido)
  // nunca se carga en memoria: se copia directo del archivo original con blob.slice().
  const leer = async (blob, ini, fin) => new Uint8Array(await blob.slice(ini, fin).arrayBuffer());
  async function cajasBlob(blob) {
    const lista = []; let o = 0; const fin = blob.size;
    while (o + 8 <= fin) {
      const h = await leer(blob, o, Math.min(o + 32, fin));
      let tam = be32(h, 0), cab = 8; const tipo = asc(h, 4, 4);
      if (tam === 1) { tam = be32(h, 8) * 4294967296 + be32(h, 12); cab = 16; }
      else if (tam === 0) tam = fin - o;
      if (tam < cab || o + tam > fin) throw fallo('danado', 'El video está dañado');
      lista.push({ o, tam, cab, tipo, cabeza: h }); o += tam;
    }
    return lista;
  }
  async function limpiarVideo(blob, r) {
    const top = await cajasBlob(blob), nuevas = [], tablas = []; let moovIdx = -1;
    for (const c of top) {
      if (FUERA.has(c.tipo)) {
        const d = latin(await leer(blob, c.o, Math.min(c.o + c.tam, c.o + 200000)));
        const esC2PA = /c2pa/i.test(d) || asc(c.cabeza, c.cab, 4) === '\xd8\xfe\xc3\xd6';
        seQuita(r, null, bytes(d), esC2PA ? C2PA : nombreBloque(c.tipo), esC2PA);
        continue;
      }
      if (c.tipo === 'moov') {
        const mb = await leer(blob, c.o, c.o + c.tam);
        moovIdx = nuevas.length;
        nuevas.push({ c, d: reconstruir(mb, { o: 0, tam: c.tam, cab: c.cab, tipo: 'moov' }, r, tablas, 0) });
      } else nuevas.push({ c, ref: true });
    }
    // nueva ubicación de cada caja, para corregir las posiciones de los fotogramas
    let p = 0; for (const n of nuevas) { n.nuevo = p; p += n.ref ? n.c.tam : n.d.length; }
    const mapear = (x) => { for (const n of nuevas) if (n.ref && x >= n.c.o && x < n.c.o + n.c.tam) return n.nuevo + (x - n.c.o); return x; };
    if (moovIdx >= 0) {
      const m = nuevas[moovIdx].d;
      for (const t of tablas) {
        const cnt = be32(m, t.pos + 4);
        for (let i = 0; i < cnt; i++) {
          if (t.tipo === 'stco') { const q = t.pos + 8 + i * 4; m.set(w32be(mapear(be32(m, q))), q); }
          else { const q = t.pos + 8 + i * 8; const v = mapear(be32(m, q) * 4294967296 + be32(m, q + 4)); m.set(w32be(Math.floor(v / 4294967296)), q); m.set(w32be(v >>> 0), q + 4); }
        }
      }
    }
    r.hallazgos = [...new Set(r.hallazgos)];
    return new Blob(nuevas.map((n) => n.ref ? blob.slice(n.c.o, n.c.o + n.c.tam) : n.d), { type: blob.type || 'video/mp4' });
  }

  // ---------- Texto: caracteres invisibles, respetando idiomas que los necesitan ----------
  const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
  function limpiarTexto(s) {
    let n = 0; const cuenta = (m) => { n += [...m].length; return ''; };
    const bom = s.charCodeAt(0) === 0xFEFF; if (bom) s = s.slice(1);
    s = s.replace(/[\u200B\u2060-\u2064\uFEFF\u180E]/g, cuenta);
    s = s.replace(/(\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F})|[\u{E0000}-\u{E007F}]/gu, (m, bandera) => bandera ? bandera : cuenta(m));
    // ZWJ/ZWNJ solo sobran entre letras latinas (en persa, hindi o emojis sí cumplen una función)
    s = s.replace(/(?<=[\p{Script=Latin}\p{N}\s.,;:!?'"()-])[\u200C\u200D]+(?=[\p{Script=Latin}\p{N}\s.,;:!?'"()-])/gu, cuenta);
    if (!RTL.test(s)) s = s.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, cuenta);
    s = s.replace(/(?<!«)\u202F(?![;:!?»%])/g, () => { n++; return ' '; });
    s = s.replace(/[\u2028\u2029]/g, () => { n++; return '\n'; });
    return { texto: (bom ? '\uFEFF' : '') + s, n };
  }
  function limpiarRTF(s, r) {
    const i = s.indexOf('{\\info'); if (i < 0) return s;
    let d = 0, j = i; for (; j < s.length; j++) { if (s[j] === '\\') { j++; continue; } if (s[j] === '{') d++; else if (s[j] === '}' && --d === 0) break; }
    buscarSenales(s.slice(i, j), r.ia); r.hallazgos.push('Propiedades del documento (autor, empresa, fechas)');
    return s.slice(0, i) + s.slice(j + 1);
  }

  // ---------- Office (Word, Excel, PowerPoint) y OpenDocument (LibreOffice) ----------
  const CORE_VACIO = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>';
  const APP_VACIO = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>';
  const leerCampo = (xml, tag) => { const m = xml.match(new RegExp('<(?:\\w+:)?' + tag + '\\b[^>]*>([^<]{1,120})<')); return m ? m[1].trim() : ''; };
  const ES_IMG = /\.(jpe?g|png|webp|gif)$/i;
  async function limpiarImagenesZip(zip, r) {
    let n = 0;
    for (const ruta of Object.keys(zip.files)) {
      if (zip.files[ruta].dir || !ES_IMG.test(ruta)) continue;
      const sub = { hallazgos: [], ia: [] };
      try {
        const d = await zip.file(ruta).async('uint8array'), t = detectar(d);
        const f = { jpg: limpiarJPEG, png: limpiarPNG, webp: limpiarWebP, gif: limpiarGIF }[t];
        if (!f) continue;
        const limpio = f(d, sub);
        if (sub.hallazgos.length) { zip.file(ruta, limpio); n++; for (const x of sub.ia) if (!r.ia.includes(x)) r.ia.push(x); }
      } catch (e) { /* si una imagen interna no se puede leer, se deja igual */ }
    }
    if (n) r.hallazgos.push(n === 1 ? 'Metadatos de 1 imagen dentro del documento' : 'Metadatos de ' + n + ' imágenes dentro del documento');
  }
  async function limpiarOOXML(zip, r) {
    const txt = async (p) => zip.file(p) ? zip.file(p).async('string') : null;
    const core = await txt('docProps/core.xml'), app = await txt('docProps/app.xml'), cust = await txt('docProps/custom.xml');
    if (core) {
      buscarSenales(core, r.ia);
      const a = leerCampo(core, 'creator'), u = leerCampo(core, 'lastModifiedBy');
      r.hallazgos.push('Propiedades: ' + ([a && 'autor "' + a + '"', u && u !== a && 'modificado por "' + u + '"', /created/.test(core) && 'fechas'].filter(Boolean).join(', ') || 'título, autor y fechas'));
      zip.file('docProps/core.xml', CORE_VACIO);
    }
    if (app) {
      buscarSenales(app, r.ia);
      const ap = leerCampo(app, 'Application'), em = leerCampo(app, 'Company');
      r.hallazgos.push('Programa' + (ap ? ' "' + ap + '"' : '') + (em ? ', empresa "' + em + '"' : '') + ', plantilla y tiempo de edición');
      zip.file('docProps/app.xml', APP_VACIO);
    }
    const quitarParte = async (ruta) => {
      zip.remove(ruta);
      const rels = await txt('_rels/.rels'); if (rels) zip.file('_rels/.rels', rels.replace(new RegExp('<Relationship\\b[^>]*Target="/?' + ruta.replace(/\./g, '\\.') + '"[^>]*/>', 'g'), ''));
      const ct = await txt('[Content_Types].xml'); if (ct) zip.file('[Content_Types].xml', ct.replace(new RegExp('<Override\\b[^>]*PartName="/' + ruta.replace(/\./g, '\\.') + '"[^>]*/>', 'g'), ''));
    };
    if (cust) { buscarSenales(cust, r.ia); r.hallazgos.push('Propiedades personalizadas (etiquetas, clasificación)'); await quitarParte('docProps/custom.xml'); }
    for (const p of Object.keys(zip.files)) if (/^docProps\/thumbnail\./i.test(p)) { r.hallazgos.push('Miniatura guardada'); await quitarParte(p); }
    // nombres de quien comentó o hizo cambios
    let nombres = 0;
    for (const p of Object.keys(zip.files)) {
      if (zip.files[p].dir || !/\.xml$/i.test(p)) continue;
      let reglas = null;
      if (/^word\/people\.xml$/.test(p)) reglas = [/(w15:author|w15:userId)="[^"]*"/g];
      else if (/^word\/.+\.xml$/.test(p)) reglas = [/(w:author|w:initials)="[^"]*"/g];
      else if (/^ppt\/commentAuthors\.xml$/.test(p)) reglas = [/\b(name|initials)="[^"]*"/g];
      else if (/^ppt\/authors\.xml$|^xl\/persons\//.test(p)) reglas = [/\b(name|displayName|initials|userId)="[^"]*"/g];
      else if (/^xl\/comments\d*\.xml$/.test(p)) reglas = ['autor'];
      if (!reglas) continue;
      const x = await txt(p); let y = x;
      for (const re of reglas) y = re === 'autor' ? y.replace(/<author>[^<]*<\/author>/g, '<author>Autor</author>') : y.replace(re, (m, k) => k + '="' + (/initials/.test(k) ? 'A' : /userId/.test(k) ? '' : 'Autor') + '"');
      if (y !== x) { zip.file(p, y); nombres++; }
    }
    if (nombres) r.hallazgos.push('Nombres en comentarios y cambios (quedan como "Autor")');
  }
  async function limpiarODF(zip, r) {
    const meta = zip.file('meta.xml') ? await zip.file('meta.xml').async('string') : null;
    if (meta) {
      buscarSenales(meta, r.ia);
      const v = (meta.match(/office:version="([^"]+)"/) || [])[1] || '1.2', g = leerCampo(meta, 'generator'), a = leerCampo(meta, 'initial-creator') || leerCampo(meta, 'creator');
      r.hallazgos.push('Propiedades' + (a ? ': autor "' + a + '"' : '') + (g ? ', programa "' + g.split('/')[0] + '"' : '') + ', fechas y estadísticas');
      zip.file('meta.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="' + v + '"><office:meta/></office:document-meta>');
    }
    if (zip.file('Thumbnails/thumbnail.png')) {
      zip.remove('Thumbnails/thumbnail.png'); zip.remove('Thumbnails'); r.hallazgos.push('Miniatura guardada');
      const man = zip.file('META-INF/manifest.xml') ? await zip.file('META-INF/manifest.xml').async('string') : null;
      if (man) zip.file('META-INF/manifest.xml', man.replace(/<manifest:file-entry\b[^>]*full-path="Thumbnails\/[^"]*"[^>]*\/>/g, ''));
    }
    for (const p of Object.keys(zip.files)) if (/\.xml$/.test(p) && /^(content|styles)\.xml$/.test(p)) {
      const x = await zip.file(p).async('string'); const y = x.replace(/<dc:creator>[^<]*<\/dc:creator>/g, '<dc:creator>Autor</dc:creator>');
      if (y !== x) { zip.file(p, y); r.hallazgos.push('Nombres en comentarios (quedan como "Autor")'); }
    }
  }
  async function limpiarZip(b, r, libs, nombre) {
    const zip = await libs.JSZip.loadAsync(b);
    let tipoMime = null;
    if (zip.file('[Content_Types].xml')) await limpiarOOXML(zip, r);
    else if (zip.file('mimetype')) { tipoMime = (await zip.file('mimetype').async('string')).trim(); if (/opendocument/.test(tipoMime)) await limpiarODF(zip, r); }
    else throw fallo('zip', 'Es un .zip normal: descomprímelo y limpia cada archivo por separado');
    await limpiarImagenesZip(zip, r);
    const fecha = new Date(Date.UTC(1980, 0, 1, 12));
    for (const p of Object.keys(zip.files)) zip.files[p].date = fecha;
    if (tipoMime) zip.file('mimetype', tipoMime, { compression: 'STORE', date: fecha });
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 }, mimeType: tipoMime || undefined });
  }

  // ---------- PDF ----------
  async function limpiarPDF(b, r, libs) {
    const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, PDFRef, PDFString, PDFHexString } = libs.PDFLib;
    let doc;
    try { doc = await PDFDocument.load(b, { updateMetadata: false }); }
    catch (e) { if (/encrypt/i.test(String(e))) throw fallo('pdf_contrasena', 'El PDF tiene contraseña: quítasela primero'); throw fallo('pdf_ilegible', 'No se pudo leer el PDF'); }
    const ctx = doc.context, N = (k) => PDFName.of(k), texto = (v) => v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : '';
    // propiedades del documento
    const info = ctx.trailerInfo.Info && ctx.lookup(ctx.trailerInfo.Info);
    if (info instanceof PDFDict) {
      const vals = []; for (const [k, v] of info.entries()) { const t = texto(v instanceof PDFRef ? ctx.lookup(v) : v); if (t) vals.push(k.asString().slice(1) + ': ' + t); }
      buscarSenales(vals.join('\n'), r.ia);
      const prog = vals.find((x) => /^(Producer|Creator):/.test(x)), aut = vals.find((x) => /^Author:/.test(x));
      r.hallazgos.push('Propiedades' + (aut ? ': autor "' + aut.slice(8) + '"' : '') + (prog ? ', programa "' + prog.replace(/^\w+: /, '') + '"' : '') + ', fechas');
    }
    ctx.trailerInfo.Info = undefined;
    // credenciales C2PA guardadas como archivo adjunto
    const cat = doc.catalog, nombres = cat.lookup(N('Names'));
    const esC2PA = (fs) => { fs = fs instanceof PDFRef ? ctx.lookup(fs) : fs; if (!(fs instanceof PDFDict)) return false; const rel = fs.get(N('AFRelationship')); if (rel && /C2PA/i.test(rel.toString())) return true; const ef = fs.lookup(N('EF')); const f = ef instanceof PDFDict ? ctx.lookup(ef.get(N('F'))) : null; return !!(f && f.dict && /c2pa/i.test(String(f.dict.get(N('Subtype'))))); };
    const podar = (nodo) => {
      if (!(nodo instanceof PDFDict)) return;
      const arr = nodo.lookup(N('Names'));
      if (arr instanceof PDFArray) { const nuevo = []; const a = arr.asArray(); for (let i = 0; i + 1 < a.length; i += 2) { if (esC2PA(a[i + 1])) { r.hallazgos.push('Credenciales de contenido (C2PA)'); if (!r.ia.includes('Credenciales de contenido (C2PA)')) r.ia.push('Credenciales de contenido (C2PA)'); } else nuevo.push(a[i], a[i + 1]); } nodo.set(N('Names'), ctx.obj(nuevo)); }
      const kids = nodo.lookup(N('Kids')); if (kids instanceof PDFArray) for (const k of kids.asArray()) podar(ctx.lookup(k));
    };
    if (nombres instanceof PDFDict) {
      const ef = nombres.lookup(N('EmbeddedFiles')); podar(ef);
      const arr = ef instanceof PDFDict && ef.lookup(N('Names'));
      if (arr instanceof PDFArray && arr.size() === 0 && !ef.has(N('Kids'))) nombres.delete(N('EmbeddedFiles'));
      if (nombres.keys().length === 0) cat.delete(N('Names'));
    }
    // XMP, datos privados de Adobe y archivos asociados, en todo el documento; imágenes JPEG internas
    let xmp = 0, privados = 0, imgs = 0;
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
      const dict = obj instanceof PDFDict ? obj : obj && obj.dict instanceof PDFDict ? obj.dict : null;
      if (!dict) continue;
      if (dict.get(N('Type')) && dict.get(N('Type')).toString() === '/Metadata' && obj instanceof PDFRawStream) { try { buscarSenales(latin(obj.contents), r.ia); } catch (e) {} }
      if (dict.has(N('Metadata'))) { const m = dict.lookup(N('Metadata')); if (m && m.contents) buscarSenales(latin(m.contents), r.ia); dict.delete(N('Metadata')); xmp++; }
      for (const k of ['PieceInfo', 'AF']) if (dict.has(N(k))) { const v = dict.lookup(N(k)); if (k === 'AF' && v instanceof PDFArray && v.asArray().some(esC2PA) && !r.ia.includes('Credenciales de contenido (C2PA)')) r.ia.push('Credenciales de contenido (C2PA)'); dict.delete(N(k)); privados++; }
      if (obj instanceof PDFRawStream) {
        let f = dict.get(N('Filter')); if (f instanceof PDFArray && f.size() === 1) f = f.get(0);
        if (f && f.toString() === '/DCTDecode') {
          const sub = { hallazgos: [], ia: [] };
          try { const nuevo = limpiarJPEG(obj.contents, sub, { sinOrientacion: true }); if (sub.hallazgos.length) { dict.set(N('Length'), ctx.obj(nuevo.length)); ctx.assign(ref, PDFRawStream.of(dict, nuevo)); imgs++; for (const x of sub.ia) if (!r.ia.includes(x)) r.ia.push(x); } } catch (e) {}
        }
      }
    }
    if (xmp) r.hallazgos.push('XMP (historial de edición)' + (xmp > 1 ? ' en ' + xmp + ' lugares' : ''));
    if (privados) r.hallazgos.push('Datos privados del programa y archivos asociados');
    if (imgs) r.hallazgos.push(imgs === 1 ? 'Metadatos de 1 imagen dentro del PDF' : 'Metadatos de ' + imgs + ' imágenes dentro del PDF');
    // borrar lo que quedó suelto, para que no viaje escondido en el archivo
    const vistos = new Set(), pila = [ctx.trailerInfo.Root, ctx.trailerInfo.Encrypt].filter(Boolean);
    while (pila.length) {
      const v = pila.pop();
      if (v instanceof PDFRef) { if (vistos.has(v.tag)) continue; vistos.add(v.tag); pila.push(ctx.lookup(v)); }
      else if (v instanceof PDFDict) for (const [, x] of v.entries()) pila.push(x);
      else if (v instanceof PDFArray) for (const x of v.asArray()) pila.push(x);
      else if (v && v.dict instanceof PDFDict) pila.push(v.dict);
    }
    for (const [ref] of ctx.enumerateIndirectObjects()) if (!vistos.has(ref.tag)) ctx.delete(ref);
    return doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  }

  // ---------- detección y entrada ----------
  function detectar(b) {
    if (b.length < 12) return 'texto';
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
    if (b[0] === 0x89 && asc(b, 1, 3) === 'PNG') return 'png';
    if (asc(b, 0, 4) === 'RIFF' && asc(b, 8, 4) === 'WEBP') return 'webp';
    if (asc(b, 0, 4) === 'GIF8') return 'gif';
    if (asc(b, 0, 2) === 'PK') return 'zip';
    if (latin(b.subarray(0, 1024)).includes('%PDF-')) return 'pdf';
    const caja = asc(b, 4, 4);
    if (caja === 'ftyp') { const marca = asc(b, 8, 4); return /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif|avis)$/.test(marca) ? 'heif' : 'video'; }
    if (['moov', 'mdat', 'wide', 'free', 'skip'].includes(caja)) return 'video';
    if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2A) || (b[0] === 0x4D && b[1] === 0x4D && b[3] === 0x2A)) return 'tiff';
    if (b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0) return 'office-viejo';
    if (asc(b, 0, 5) === '{\\rtf') return 'rtf';
    return 'texto';
  }

  async function limpiar(entrada, nombre, libs, opc) {
    const b = entrada instanceof Uint8Array ? entrada : new Uint8Array(entrada);
    const r = { hallazgos: [], ia: [], aviso: '' };
    const tipo = detectar(b); let datos;
    switch (tipo) {
      case 'jpg': datos = limpiarJPEG(b, r, opc); break;
      case 'png': datos = limpiarPNG(b, r, opc); break;
      case 'webp': datos = limpiarWebP(b, r, opc); break;
      case 'gif': datos = limpiarGIF(b, r, opc); break;
      case 'video': datos = new Uint8Array(await (await limpiarVideo(new Blob([b]), r)).arrayBuffer()); break;
      case 'zip': datos = await limpiarZip(b, r, libs, nombre); break;
      case 'pdf': datos = await limpiarPDF(b, r, libs); break;
      case 'rtf': { let s = new TextDecoder('latin1').decode(b); s = limpiarRTF(s, r); datos = bytes(s); break; }
      case 'texto': {
        const s = new TextDecoder('utf-8', { fatal: false }).decode(b);
        if (/�/.test(s.slice(0, 4000)) && /[\x00-\x08]/.test(s.slice(0, 4000))) throw fallo('no_compatible', 'Este tipo de archivo todavía no es compatible');
        let t = s; const gen = /<meta[^>]+name=["']generator["'][^>]*>/gi;
        if (/\.html?$/i.test(nombre) && gen.test(t)) { buscarSenales((t.match(gen) || []).join(' '), r.ia); t = t.replace(gen, ''); r.hallazgos.push('Etiqueta "generator" del HTML'); }
        const x = limpiarTexto(t); if (x.n) r.hallazgos.push(x.n === 1 ? '1 carácter invisible' : x.n + ' caracteres invisibles');
        datos = new TextEncoder().encode(x.texto); break;
      }
      case 'heif': throw Object.assign(new Error('HEIC'), { heif: true, codigo: 'heif' });
      case 'tiff': throw fallo('tiff', 'Los TIFF todavía no son compatibles: guárdalo como JPG o PNG');
      case 'office-viejo': throw fallo('office_viejo', 'Es un formato viejo de Office (.doc, .xls, .ppt): ábrelo y guárdalo como .docx, .xlsx o .pptx');
    }
    r.hallazgos = [...new Set(r.hallazgos)];
    return { datos, tipo, hallazgos: r.hallazgos, ia: r.ia, aviso: r.aviso, antes: b.length, despues: datos.length, codigos: codigosDe(r) };
  }

  // ---------- mt8 · Los códigos de los hallazgos ----------
  // Cada texto de arriba tiene su código. Los que llevan datos del archivo (un autor, un programa, un número) los
  // devuelven aparte, en el mismo objeto: { codigo: 'autor', autor: 'Ana', modificado: 'Juan' }.
  const H_FIJOS = {
    'EXIF (cámara, fechas, GPS, programa)': 'exif',
    'XMP (historial de edición, IPTC)': 'xmp',
    'Otros metadatos': 'otros_metadatos',
    'Datos de varias imágenes (MPF)': 'mpf',
    'Credenciales de contenido (C2PA / JUMBF)': 'c2pa',
    'Credenciales de contenido (C2PA)': 'c2pa',
    'IPTC / Photoshop': 'iptc',
    'Comentario': 'comentario',
    'Datos ocultos después de la imagen': 'datos_al_final',
    'Datos técnicos del iPhone': 'iphone',
    'Fecha en que se guardó': 'fecha_guardado',
    'Datos del video (programa, GPS, fechas)': 'video',
    'Datos internos del programa': 'programa_interno',
    'Propiedades del documento (autor, empresa, fechas)': 'propiedades',
    'Propiedades personalizadas (etiquetas, clasificación)': 'propiedades_personalizadas',
    'Miniatura guardada': 'miniatura',
    'Nombres en comentarios y cambios (quedan como "Autor")': 'nombres_comentarios',
    'Nombres en comentarios (quedan como "Autor")': 'nombres_comentarios',
    'Datos privados del programa y archivos asociados': 'datos_privados',
    'Etiqueta "generator" del HTML': 'generator_html',
  };
  const comillas = (t) => [...String(t).matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  function codigoHallazgo(h) {
    if (H_FIJOS[h]) return { codigo: H_FIJOS[h] };
    let m;
    if ((m = /^Otros datos internos \((.*)\)$/.exec(h))) return { codigo: 'otros_internos', bloque: m[1] };
    if ((m = /^Texto incrustado: (.*)$/.exec(h))) return { codigo: 'texto_incrustado', clave: m[1] };
    if ((m = /^Metadatos de (1|\d+) im[aá]gen(?:es)? dentro del documento$/.exec(h))) return { codigo: 'imagenes_documento', n: Number(m[1]) };
    if ((m = /^Metadatos de (1|\d+) im[aá]gen(?:es)? dentro del PDF$/.exec(h))) return { codigo: 'imagenes_pdf', n: Number(m[1]) };
    if ((m = /^(1|\d+) caracter(?:es)? invisibles?$/.exec(h.replace('carácter', 'caracter')))) return { codigo: 'caracteres_invisibles', n: Number(m[1]) };
    if ((m = /^XMP \(historial de edición\)(?: en (\d+) lugares)?$/.exec(h))) return { codigo: 'xmp_pdf', n: m[1] ? Number(m[1]) : 1 };
    if (/^Programa/.test(h)) { const v = comillas(h); return { codigo: 'programa', ...(/^Programa "/.test(h) ? { programa: v.shift() } : {}), ...(/empresa "/.test(h) ? { empresa: v.shift() } : {}) }; }
    if (/^Propiedades(: |, )/.test(h) && /fechas y estadísticas$/.test(h)) { const v = comillas(h); return { codigo: 'propiedades_odf', ...(/autor "/.test(h) ? { autor: v.shift() } : {}), ...(/programa "/.test(h) ? { programa: v.shift() } : {}) }; }
    // (Office y PDF escriben igual «Propiedades: autor "…", fechas»: es lo mismo, va como «autor». Con programa, es del PDF.)
    if ((/^Propiedades: /.test(h) && /programa "/.test(h)) || h === 'Propiedades, fechas') { const v = comillas(h); return { codigo: 'propiedades_pdf', ...(/autor "/.test(h) ? { autor: v.shift() } : {}), ...(/programa "/.test(h) ? { programa: v.shift() } : {}) }; }
    if (/^Propiedades: /.test(h)) { const v = comillas(h); return { codigo: 'autor', ...(/autor "/.test(h) ? { autor: v.shift() } : {}), ...(/modificado por "/.test(h) ? { modificado: v.shift() } : {}) }; }
    return { codigo: 'otro', texto: h };
  }
  const codigosDe = (r) => ({ hallazgos: r.hallazgos.map(codigoHallazgo), ia: r.ia.map(codigoIa) });

  // Revisa el archivo ya limpio: vuelve a buscar cualquier bloque que nombre una IA o credenciales C2PA.
  async function verificar(datos, nombre, libs) {
    try { const r = await limpiar(datos.slice(0), nombre, libs, { conservar: true }); return r.ia; }
    catch (e) { return null; }
  }

  // Entrada recomendada para la página: recibe un File/Blob y devuelve un Blob.
  // Los videos no se cargan enteros en memoria; lo demás se lee completo (son archivos chicos).
  async function limpiarArchivo(archivo, nombre, libs, opc) {
    const cabeza = new Uint8Array(await archivo.slice(0, 1024).arrayBuffer());
    if (cabeza.length >= 12 && detectar(cabeza) === 'video') {
      const r = { hallazgos: [], ia: [], aviso: '' };
      const blob = await limpiarVideo(archivo, r);
      return { blob, tipo: 'video', hallazgos: r.hallazgos, ia: r.ia, antes: archivo.size, despues: blob.size, codigos: codigosDe(r) };
    }
    const res = await limpiar(new Uint8Array(await archivo.arrayBuffer()), nombre, libs, opc);
    const blob = new Blob([res.datos]); delete res.datos;
    return Object.assign(res, { blob });
  }
  async function verificarArchivo(blob, nombre, libs) {
    try { const r = await limpiarArchivo(blob, nombre, libs, { conservar: true }); return r.ia; }
    catch (e) { return null; }
  }

  const api = { limpiar, limpiarArchivo, limpiarTexto, detectar, verificar, verificarArchivo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Limpiador = api;
})(typeof self !== 'undefined' ? self : this);
