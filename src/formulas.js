'use strict';

// Campos calculados en el servidor a partir de otros campos del cuestionario.
// Si faltan datos de entrada o no son coherentes, el campo calculado se elimina (no queda un valor obsoleto).
// La misma lógica está en apps-script-json/Code.gs; si cambia aquí, cámbiela también allá.

const MS_POR_HORA = 60 * 60 * 1000;
const TALLA_MIN_M = 0.5;
const TALLA_MAX_M = 2.5;

const redondear = (numero, decimales) => Math.round(numero * 10 ** decimales) / 10 ** decimales;

function numeroDe(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (typeof valor !== 'string' || valor.trim() === '') return null;
  const numero = Number(valor.replace(',', '.'));
  return Number.isFinite(numero) ? numero : null;
}

// Fecha (AAAA-MM-DD) y hora (HH:MM) se interpretan igual (UTC), así que su diferencia es exacta en horas.
function instanteDe(fecha, hora) {
  if (typeof fecha !== 'string' || typeof hora !== 'string') return null;
  const instante = Date.parse(`${fecha}T${hora}:00Z`);
  return Number.isNaN(instante) ? null : instante;
}

// p083 Horas de vida al tomar el talón = toma talón (p081 + p082) − nacimiento (p016 + p068).
function horasDeVidaToma(r) {
  const nacimiento = instanteDe(r.p016, r.p068);
  const toma = instanteDe(r.p081, r.p082);
  if (nacimiento === null || toma === null) return null;
  const horas = (toma - nacimiento) / MS_POR_HORA;
  return horas >= 0 ? redondear(horas, 1) : null;
}

// p127 Diferencia pre-post (%) = SatO2 preductal (p125) − SatO2 postductal (p126).
function diferenciaSpo2(r) {
  const pre = numeroDe(r.p125);
  const post = numeroDe(r.p126);
  if (pre === null || post === null) return null;
  return redondear(pre - post, 1);
}

// p195 IMC = peso kg (p193) / talla m² (p194). Una talla fuera de rango (p. ej. en cm) no se calcula.
function indiceMasaCorporal(r) {
  const peso = numeroDe(r.p193);
  const talla = numeroDe(r.p194);
  if (peso === null || talla === null || talla < TALLA_MIN_M || talla > TALLA_MAX_M) return null;
  return redondear(peso / (talla * talla), 1);
}

const CALCULOS = {
  p083: horasDeVidaToma,
  p127: diferenciaSpo2,
  p195: indiceMasaCorporal,
};

// Devuelve una copia de las respuestas con los campos calculados actualizados.
function aplicarFormulas(respuestas) {
  const salida = { ...respuestas };
  for (const [campo, calcular] of Object.entries(CALCULOS)) {
    const valor = calcular(salida);
    if (valor === null) delete salida[campo];
    else salida[campo] = valor;
  }
  return salida;
}

module.exports = { aplicarFormulas, horasDeVidaToma, diferenciaSpo2, indiceMasaCorporal };
