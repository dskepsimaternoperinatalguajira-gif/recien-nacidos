'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { cargarEsquema, esquemaParaCliente, validarRespuestas, validarValor, avance } = require('../src/esquema');

const RUTA_ESQUEMA = path.join(__dirname, '..', 'esquema', 'cuestionario.json');
const esquema = cargarEsquema(RUTA_ESQUEMA);

const campo = (tipo, opciones) => ({ id: 'x', tipo, opciones, etiqueta: 'x', seccion: 's', subseccion: 'b' });

test('el esquema cargado contiene preguntas únicas y todas las secciones usadas', () => {
  assert.ok(esquema.campos.length > 300, `se esperaban más de 300 preguntas y hay ${esquema.campos.length}`);
  const ids = new Set(esquema.campos.map((c) => c.id));
  assert.equal(ids.size, esquema.campos.length, 'los identificadores de campo deben ser únicos');
  const seccionesValidas = new Set(esquema.secciones.map((s) => s.id));
  for (const c of esquema.campos) assert.ok(seccionesValidas.has(c.seccion), `sección desconocida: ${c.seccion}`);
});

test('esquemaParaCliente no expone las referencias a columnas de los Excel', () => {
  const cliente = esquemaParaCliente(esquema);
  assert.equal(cliente.campos.length, esquema.campos.length);
  assert.ok(cliente.campos.every((c) => !('origen' in c)));
});

test('validarValor acepta fechas reales y rechaza fechas inexistentes', () => {
  assert.deepEqual(validarValor(campo('fecha'), '2026-02-28'), { valor: '2026-02-28' });
  assert.ok(validarValor(campo('fecha'), '2026-02-30').error);
  assert.ok(validarValor(campo('fecha'), '28/02/2026').error);
});

test('validarValor normaliza números con coma decimal', () => {
  assert.deepEqual(validarValor(campo('numero'), '3,5'), { valor: 3.5 });
  assert.ok(validarValor(campo('numero'), 'abc').error);
});

test('validarValor valida horas en formato HH:MM', () => {
  assert.deepEqual(validarValor(campo('hora'), '23:59'), { valor: '23:59' });
  assert.ok(validarValor(campo('hora'), '24:00').error);
});

test('validarValor solo acepta opciones de la lista cerrada', () => {
  const sexo = campo('seleccion', ['F', 'M', 'I']);
  assert.deepEqual(validarValor(sexo, 'F'), { valor: 'F' });
  assert.ok(validarValor(sexo, 'X').error);
  assert.ok(validarValor(campo('si_no', ['SI', 'NO']), 'TAL VEZ').error);
});

test('validarValor convierte vacíos en null y limita la longitud del texto', () => {
  assert.deepEqual(validarValor(campo('texto'), '   '), { valor: null });
  assert.deepEqual(validarValor(campo('texto'), null), { valor: null });
  assert.ok(validarValor(campo('texto'), 'a'.repeat(501)).error);
});

test('validarRespuestas separa valores válidos, errores y campos inexistentes', () => {
  const primero = esquema.campos[0];
  const { limpias, errores } = validarRespuestas(esquema, { [primero.id]: 'Texto', 'no-existe': 'x' });
  assert.equal(limpias[primero.id], 'Texto');
  assert.equal(errores['no-existe'], 'Campo inexistente en el cuestionario.');
});

test('validarRespuestas rechaza un cuerpo que no es un objeto', () => {
  assert.ok(validarRespuestas(esquema, ['x']).errores._general);
});

test('avance calcula el porcentaje de preguntas contestadas', () => {
  const mitad = Object.fromEntries(esquema.campos.slice(0, Math.floor(esquema.campos.length / 2)).map((c) => [c.id, 'x']));
  assert.equal(avance(esquema, {}), 0);
  assert.equal(avance(esquema, mitad), Math.round((Object.keys(mitad).length / esquema.campos.length) * 1000) / 10);
});
