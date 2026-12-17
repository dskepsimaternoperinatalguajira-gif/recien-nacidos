// Generador mínimo de archivos .xlsx (Excel) sin dependencias.
// Un libro con una hoja, texto en línea y encabezado en negrita con el panel congelado.

const TABLA_CRC = (() => {
  const tabla = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabla[n] = c >>> 0;
  }
  return tabla;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLA_CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const codificador = new TextEncoder();

// Empaqueta archivos en un zip sin compresión (método 0), que Excel acepta.
function empaquetarZip(archivos) {
  const locales = [];
  const centrales = [];
  let desplazamiento = 0;
  for (const { nombre, datos } of archivos) {
    const nombreBytes = codificador.encode(nombre);
    const crc = crc32(datos);
    const tamano = datos.length;

    const cabecera = new DataView(new ArrayBuffer(30));
    cabecera.setUint32(0, 0x04034b50, true);
    cabecera.setUint16(4, 20, true);
    cabecera.setUint16(12, 0x21, true); // fecha 01/01/1980
    cabecera.setUint32(14, crc, true);
    cabecera.setUint32(18, tamano, true);
    cabecera.setUint32(22, tamano, true);
    cabecera.setUint16(26, nombreBytes.length, true);
    locales.push(new Uint8Array(cabecera.buffer), nombreBytes, datos);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(14, 0x21, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, tamano, true);
    central.setUint32(24, tamano, true);
    central.setUint16(28, nombreBytes.length, true);
    central.setUint32(42, desplazamiento, true);
    centrales.push(new Uint8Array(central.buffer), nombreBytes);

    desplazamiento += 30 + nombreBytes.length + tamano;
  }
  const tamanoCentral = centrales.reduce((suma, parte) => suma + parte.length, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, archivos.length, true);
  fin.setUint16(10, archivos.length, true);
  fin.setUint32(12, tamanoCentral, true);
  fin.setUint32(16, desplazamiento, true);

  const partes = [...locales, ...centrales, new Uint8Array(fin.buffer)];
  const total = partes.reduce((suma, parte) => suma + parte.length, 0);
  const salida = new Uint8Array(total);
  let posicion = 0;
  for (const parte of partes) {
    salida.set(parte, posicion);
    posicion += parte.length;
  }
  return salida;
}

function escaparXml(texto) {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

// Columna 0 -> A, 25 -> Z, 26 -> AA.
function nombreColumna(indice) {
  let nombre = '';
  let numero = indice + 1;
  while (numero > 0) {
    const resto = (numero - 1) % 26;
    nombre = String.fromCharCode(65 + resto) + nombre;
    numero = Math.floor((numero - 1) / 26);
  }
  return nombre;
}

function celdaXml(valor, referencia, estilo) {
  if (valor === null || valor === undefined || valor === '') return '';
  const atributoEstilo = estilo ? ` s="${estilo}"` : '';
  if (typeof valor === 'number' && Number.isFinite(valor)) {
    return `<c r="${referencia}"${atributoEstilo}><v>${valor}</v></c>`;
  }
  // Como texto en línea, Excel nunca interpreta el contenido como fórmula.
  return `<c r="${referencia}" t="inlineStr"${atributoEstilo}><is><t xml:space="preserve">${escaparXml(valor)}</t></is></c>`;
}

function hojaXml(matriz) {
  const columnas = Math.max(1, ...matriz.map((fila) => fila.length));
  const filas = matriz
    .map((fila, i) => `<row r="${i + 1}">${fila.map((valor, j) => celdaXml(valor, `${nombreColumna(j)}${i + 1}`, i === 0 ? 1 : 0)).join('')}</row>`)
    .join('');
  const referenciaFinal = `${nombreColumna(columnas - 1)}${Math.max(1, matriz.length)}`;
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<dimension ref="A1:${referenciaFinal}"/>`
    + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    + '<sheetFormatPr defaultRowHeight="15"/>'
    + `<cols><col min="1" max="${columnas}" width="18" customWidth="1"/></cols>`
    + `<sheetData>${filas}</sheetData>`
    + '</worksheet>';
}

const XML_CONTENIDO = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
  + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
  + '<Default Extension="xml" ContentType="application/xml"/>'
  + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
  + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
  + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
  + '</Types>';

const XML_RAIZ = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
  + '</Relationships>';

const XML_LIBRO = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
  + '<sheets><sheet name="Registros" sheetId="1" r:id="rId1"/></sheets>'
  + '</workbook>';

const XML_RELACIONES_LIBRO = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
  + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
  + '</Relationships>';

const XML_ESTILOS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
  + '</styleSheet>';

// Recibe una matriz (primera fila = encabezados) y devuelve los bytes de un .xlsx.
function construirXlsx(matriz) {
  return empaquetarZip([
    { nombre: '[Content_Types].xml', datos: codificador.encode(XML_CONTENIDO) },
    { nombre: '_rels/.rels', datos: codificador.encode(XML_RAIZ) },
    { nombre: 'xl/workbook.xml', datos: codificador.encode(XML_LIBRO) },
    { nombre: 'xl/_rels/workbook.xml.rels', datos: codificador.encode(XML_RELACIONES_LIBRO) },
    { nombre: 'xl/worksheets/sheet1.xml', datos: codificador.encode(hojaXml(matriz)) },
    { nombre: 'xl/styles.xml', datos: codificador.encode(XML_ESTILOS) },
  ]);
}
