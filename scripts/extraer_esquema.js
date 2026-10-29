'use strict';

// Genera esquema/cuestionario.json a partir de los encabezados de los Excel fuente.
// Uso: node scripts/extraer_esquema.js <carpeta_con_los_xlsx> [salida.json]
// Solo lee encabezados y listas de valores: no incorpora datos de pacientes.

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const { normalizar } = require('./normalizar');
const { SECCIONES, REGLAS_SECCION, LISTAS_POR_ETIQUETA, ALIAS, TIPOS, FORMULAS } = require('./reglas_esquema');

const ARCHIVO_NOMINAL = 'BASE_NOMINAL_TAMIZAJE_NEONATAL_PMS193.xlsx';
const ARCHIVO_DGR = 'DGR-PMS-FT-79 BASE DE RECIEN NACIDO Y PUERPERIO.xlsx';
const ARCHIVO_SEGUIMIENTO = 'BASE SEGUIMIENTO PRIMERA INFANCIA 2026 semana 38 .xlsx';

const FUENTES = [
  { archivo: ARCHIVO_SEGUIMIENTO, hoja: 'seguim_1°_infanc', filasEncabezado: [1, 2, 3] },
  { archivo: ARCHIVO_NOMINAL, hoja: 'Base_Nominal', filasEncabezado: [2, 3] },
  { archivo: ARCHIVO_DGR, hoja: 'BD', filasEncabezado: [1, 2, 3] },
  { archivo: ARCHIVO_DGR, hoja: 'BASE DE PUERPERIO', filasEncabezado: [5, 8, 9] },
];

const limpiarTexto = (texto) =>
  String(texto)
    .replace(/\s+/g, ' ')
    .replace(/\s*[,:]\s*$/, '')
    .trim();

// Rellena cada celda de una combinación con el valor de su esquina superior izquierda.
function matrizConCombinadas(ws) {
  const rango = XLSX.utils.decode_range(ws['!ref']);
  const matriz = [];
  for (let r = rango.s.r; r <= rango.e.r; r++) {
    const fila = [];
    for (let c = rango.s.c; c <= rango.e.c; c++) {
      const celda = ws[XLSX.utils.encode_cell({ r, c })];
      fila.push(celda && celda.v !== undefined ? celda.v : null);
    }
    matriz.push(fila);
  }
  for (const m of ws['!merges'] || []) {
    const valor = matriz[m.s.r - rango.s.r][m.s.c - rango.s.c];
    for (let r = m.s.r; r <= m.e.r; r++) {
      for (let c = m.s.c; c <= m.e.c; c++) {
        const fila = matriz[r - rango.s.r];
        if (fila && fila[c - rango.s.c] === null) fila[c - rango.s.c] = valor;
      }
    }
  }
  return { matriz, colInicial: rango.s.c, filaInicial: rango.s.r };
}

// Devuelve, por columna, el grupo (nivel superior) y la etiqueta (niveles inferiores).
function encabezadosDeHoja(libro, fuente) {
  const ws = libro.Sheets[fuente.hoja];
  if (!ws || !ws['!ref']) throw new Error(`Hoja no encontrada: ${fuente.hoja}`);
  const { matriz, colInicial, filaInicial } = matrizConCombinadas(ws);
  const columnas = [];
  for (let c = 0; c < matriz[0].length; c++) {
    const partes = [];
    for (const fila of fuente.filasEncabezado) {
      const valor = matriz[fila - 1 - filaInicial]?.[c];
      if (valor === null || valor === undefined || String(valor).trim() === '') continue;
      const texto = limpiarTexto(valor);
      if (texto !== partes[partes.length - 1]) partes.push(texto);
    }
    if (partes.length === 0) continue;
    const grupo = partes.length > 1 ? partes[0] : '';
    const etiqueta = limpiarTexto(partes.slice(partes.length > 1 ? 1 : 0).join(' – '));
    const letra = XLSX.utils.encode_col(colInicial + c);
    columnas.push({ grupo, etiqueta, origen: `${fuente.archivo} / ${fuente.hoja} / columna ${letra}` });
  }
  return columnas;
}

// Columnas que el formato DGR documenta solo en la hoja INSTRUCTIVO (fila 5).
function columnasComplementarias(libro) {
  const filas = XLSX.utils.sheet_to_json(libro.Sheets['INSTRUCTIVO'], { header: 1, defval: null });
  return filas[4]
    .filter((v) => v !== null && String(v).trim() !== '')
    .map((v) => ({
      grupo: '5. RECIÉN NACIDO',
      etiqueta: `Tamizajes complementarios – ${limpiarTexto(v)}`,
      origen: `${ARCHIVO_DGR} / INSTRUCTIVO / fila 5`,
    }));
}

function seccionDe(columna, hoja) {
  const grupoN = normalizar(columna.grupo);
  const etiquetaN = normalizar(columna.etiqueta);
  for (const regla of REGLAS_SECCION) {
    const ok =
      (!regla.hoja || regla.hoja === hoja) &&
      (!regla.grupo || regla.grupo.test(grupoN)) &&
      (!regla.etiqueta || regla.etiqueta.test(etiquetaN));
    if (ok) {
      return { seccion: regla.seccion, subseccion: regla.subseccion || limpiarTexto(columna.grupo) || 'General' };
    }
  }
  return { seccion: 'cierre', subseccion: limpiarTexto(columna.grupo) || 'General' };
}

function tipoDe(etiqueta) {
  const n = normalizar(etiqueta);
  const encontrado = TIPOS.find(([, patron]) => patron.test(n));
  return encontrado ? encontrado[0] : 'texto';
}

function listaDe(etiqueta, subseccion) {
  const n = normalizar(etiqueta);
  const regla = LISTAS_POR_ETIQUETA.find(
    (r) => r.patron.test(n) && (!r.sub || r.sub.test(normalizar(subseccion))),
  );
  return regla ? regla.lista : null;
}

function formulaDe(etiqueta) {
  const n = normalizar(etiqueta);
  const regla = FORMULAS.find((f) => f.patron.test(n));
  return regla ? regla.formula : undefined;
}

function construirEsquema(carpeta) {
  const cargar = (archivo) => XLSX.readFile(path.join(carpeta, archivo));
  const libros = { [ARCHIVO_NOMINAL]: cargar(ARCHIVO_NOMINAL), [ARCHIVO_DGR]: cargar(ARCHIVO_DGR), [ARCHIVO_SEGUIMIENTO]: cargar(ARCHIVO_SEGUIMIENTO) };
  const listas = listasDelRegistroNominal(libros[ARCHIVO_NOMINAL]);

  const columnasPorFuente = FUENTES.map((fuente) => ({
    hoja: fuente.hoja,
    columnas: encabezadosDeHoja(libros[fuente.archivo], fuente),
  }));
  columnasPorFuente.push({ hoja: 'BASE DE PUERPERIO', columnas: columnasComplementarias(libros[ARCHIVO_DGR]) });

  const campos = new Map();
  for (const { hoja, columnas } of columnasPorFuente) {
    for (const columna of columnas) {
      const { seccion, subseccion } = seccionDe(columna, hoja);
      const etiqueta = ALIAS.canonizar(columna.etiqueta, seccion);
      const clave = `${seccion}|${normalizar(etiqueta)}`;
      if (campos.has(clave)) {
        campos.get(clave).origen.push(columna.origen);
        continue;
      }
      const lista = listaDe(etiqueta, subseccion);
      const tipo = lista ? 'seleccion' : tipoDe(etiqueta);
      const campo = { seccion, subseccion, etiqueta, tipo, origen: [columna.origen] };
      if (lista) campo.opciones = listas[lista];
      if (tipo === 'si_no') campo.opciones = listas.SI_NO;
      const formula = formulaDe(etiqueta);
      if (formula) campo.formula = formula;
      campos.set(clave, campo);
    }
  }

  const lista = [...campos.values()].map((campo, indice) => ({
    id: `p${String(indice + 1).padStart(3, '0')}`,
    ...campo,
  }));
  return {
    generado: new Date().toISOString(),
    fuentes: [...new Set(FUENTES.map((f) => `${f.archivo} · hoja "${f.hoja}"`))],
    secciones: SECCIONES,
    campos: lista,
  };
}

// CSV con BOM para abrir en Excel: sirve para que el equipo valide preguntas, tipos y listas.
function aCsv(esquema) {
  const celda = (valor) => `"${String(valor ?? '').replace(/"/g, '""')}"`;
  const cabecera = ['id', 'seccion', 'subseccion', 'pregunta', 'tipo', 'opciones', 'origen'];
  const filas = esquema.campos.map((c) =>
    [c.id, c.seccion, c.subseccion, c.etiqueta, c.tipo, (c.opciones || []).join(' | '), c.origen.join(' ; ')].map(celda).join(','),
  );
  return `﻿${cabecera.join(',')}\n${filas.join('\n')}\n`;
}

function listasDelRegistroNominal(libro) {
  const filas = XLSX.utils.sheet_to_json(libro.Sheets['Listas'], { header: 1, defval: null });
  const encabezados = filas[1];
  const listas = {};
  encabezados.forEach((nombre, c) => {
    if (!nombre) return;
    listas[nombre] = filas
      .slice(2)
      .map((f) => f[c])
      .filter((v) => v !== null && String(v).trim() !== '')
      .map((v) => String(v).trim());
  });
  return listas;
}

function main() {
  const [, , carpeta, salidaArg] = process.argv;
  if (!carpeta) {
    console.error('Uso: node scripts/extraer_esquema.js <carpeta_con_los_xlsx> [salida.json]');
    process.exit(1);
  }
  const salida = salidaArg || path.join(__dirname, '..', 'esquema', 'cuestionario.json');
  const esquema = construirEsquema(carpeta);
  fs.mkdirSync(path.dirname(salida), { recursive: true });
  fs.writeFileSync(salida, JSON.stringify(esquema, null, 2), 'utf8');
  fs.writeFileSync(salida.replace(/\.json$/, '.csv'), aCsv(esquema), 'utf8');

  const porSeccion = {};
  for (const campo of esquema.campos) porSeccion[campo.seccion] = (porSeccion[campo.seccion] || 0) + 1;
  console.log(`Campos únicos: ${esquema.campos.length}`);
  console.log(JSON.stringify(porSeccion, null, 2));
  console.log(`Escrito: ${salida}`);
}

if (require.main === module) main();

module.exports = { construirEsquema, encabezadosDeHoja, seccionDe, tipoDe, listaDe };
