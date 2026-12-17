'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { aplicarFormulas, horasDeVidaToma, diferenciaSpo2, indiceMasaCorporal } = require('../src/formulas');

test('horas de vida al tomar el talón: diferencia entre toma y nacimiento', () => {
  const r = { p016: '2026-04-27', p068: '14:30', p081: '2026-04-28', p082: '08:00' };
  assert.equal(horasDeVidaToma(r), 17.5);
});

test('horas de vida: sin hora o toma anterior al nacimiento no se calcula', () => {
  assert.equal(horasDeVidaToma({ p016: '2026-04-27', p081: '2026-04-28', p082: '08:00' }), null);
  assert.equal(horasDeVidaToma({ p016: '2026-04-28', p068: '10:00', p081: '2026-04-27', p082: '08:00' }), null);
});

test('diferencia pre-post: pre menos post con un decimal, acepta coma decimal', () => {
  assert.equal(diferenciaSpo2({ p125: '98', p126: '96,5' }), 1.5);
  assert.equal(diferenciaSpo2({ p125: 97, p126: 97 }), 0);
  assert.equal(diferenciaSpo2({ p125: 97 }), null);
});

test('IMC: peso en kg sobre talla en metros al cuadrado', () => {
  assert.equal(indiceMasaCorporal({ p193: 60, p194: '1,6' }), 23.4);
});

test('IMC: talla fuera de rango (p. ej. en centímetros) no se calcula', () => {
  assert.equal(indiceMasaCorporal({ p193: 60, p194: 160 }), null);
  assert.equal(indiceMasaCorporal({ p193: 60, p194: 0 }), null);
});

test('aplicarFormulas agrega los calculados y elimina los que ya no tienen datos', () => {
  const conDatos = aplicarFormulas({ p193: 60, p194: 1.6, p125: 98, p126: 96 });
  assert.equal(conDatos.p195, 23.4);
  assert.equal(conDatos.p127, 2);

  const sinDatos = aplicarFormulas({ ...conDatos, p194: undefined, p126: undefined, p083: 5 });
  assert.equal('p195' in sinDatos, false);
  assert.equal('p127' in sinDatos, false);
  assert.equal('p083' in sinDatos, false);
});

test('aplicarFormulas no modifica el objeto original', () => {
  const original = { p193: 60, p194: 1.6 };
  aplicarFormulas(original);
  assert.deepEqual(original, { p193: 60, p194: 1.6 });
});
