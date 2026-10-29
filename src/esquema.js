'use strict';

const fs = require('node:fs');

const LIMITE_TEXTO = 500;
const LIMITE_AREA = 4000;
const PATRON_FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
const PATRON_HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;

function cargarEsquema(ruta) {
  const contenido = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  const porId = new Map(contenido.campos.map((campo) => [campo.id, campo]));
  return { ...contenido, porId };
}

// Versión que se entrega al navegador: sin referencias a columnas de los Excel de origen.
function esquemaParaCliente(esquema) {
  return {
    secciones: esquema.secciones,
    campos: esquema.campos.map(({ origen, ...campo }) => campo),
  };
}

function fechaValida(texto) {
  const coincidencia = PATRON_FECHA.exec(texto);
  if (!coincidencia) return false;
  const [anio, mes, dia] = coincidencia.slice(1).map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return anio >= 1900 && fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

// Valida un valor según el tipo del campo. Devuelve { valor } o { error }.
function validarValor(campo, crudo) {
  if (crudo === null || crudo === undefined || (typeof crudo === 'string' && crudo.trim() === '')) {
    return { valor: null };
  }
  switch (campo.tipo) {
    case 'texto':
    case 'area': {
      if (typeof crudo !== 'string') return { error: 'Debe ser texto.' };
      const limite = campo.tipo === 'area' ? LIMITE_AREA : LIMITE_TEXTO;
      const valor = crudo.trim();
      return valor.length > limite ? { error: `Máximo ${limite} caracteres.` } : { valor };
    }
    case 'numero': {
      const numero = typeof crudo === 'number' ? crudo : Number(String(crudo).replace(',', '.'));
      return Number.isFinite(numero) ? { valor: numero } : { error: 'Debe ser un número.' };
    }
    case 'fecha':
      return typeof crudo === 'string' && fechaValida(crudo) ? { valor: crudo } : { error: 'Fecha inválida (AAAA-MM-DD).' };
    case 'hora':
      return typeof crudo === 'string' && PATRON_HORA.test(crudo) ? { valor: crudo } : { error: 'Hora inválida (HH:MM).' };
    case 'si_no':
    case 'seleccion':
      return campo.opciones.includes(crudo) ? { valor: crudo } : { error: 'Seleccione una opción de la lista.' };
    default:
      return { error: 'Tipo de campo desconocido.' };
  }
}

// Valida solo los campos enviados (guardado parcial). Campos desconocidos se rechazan.
function validarRespuestas(esquema, entrada) {
  const limpias = {};
  const errores = {};
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    return { limpias, errores: { _general: 'Formato de respuestas inválido.' } };
  }
  for (const [id, crudo] of Object.entries(entrada)) {
    const campo = esquema.porId.get(id);
    if (!campo) {
      errores[id] = 'Campo inexistente en el cuestionario.';
      continue;
    }
    const resultado = validarValor(campo, crudo);
    if (resultado.error) errores[id] = resultado.error;
    else limpias[id] = resultado.valor;
  }
  return { limpias, errores };
}

// Porcentaje (con un decimal) de campos con respuesta sobre el total del cuestionario.
function avance(esquema, respuestas) {
  const contestados = esquema.campos.filter((campo) => respuestas[campo.id] !== undefined && respuestas[campo.id] !== null).length;
  return Math.round((contestados / esquema.campos.length) * 1000) / 10;
}

module.exports = { cargarEsquema, esquemaParaCliente, validarRespuestas, validarValor, avance };
