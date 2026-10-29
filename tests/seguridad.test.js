'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generarClave, hashClave, verificarClave, LimitadorIntentos, hashToken } = require('../src/seguridad');

test('generarClave produce 16 caracteres sin ambigüedades visuales', () => {
  const clave = generarClave();
  assert.equal(clave.length, 16);
  assert.match(clave, /^[A-HJ-NP-Za-km-z2-9]+$/);
});

test('hashClave y verificarClave aceptan la clave correcta y rechazan otra', () => {
  const almacenado = hashClave('Clave-Segura-1');
  assert.equal(verificarClave('Clave-Segura-1', almacenado), true);
  assert.equal(verificarClave('Clave-Incorrecta', almacenado), false);
  assert.ok(!almacenado.includes('Clave-Segura-1'), 'el hash no debe contener la clave en claro');
});

test('verificarClave rechaza formatos de hash no reconocidos', () => {
  assert.equal(verificarClave('x', 'texto-plano'), false);
});

test('LimitadorIntentos bloquea tras el máximo de fallos y se reinicia al expirar la ventana', () => {
  let ahora = 0;
  const limitador = new LimitadorIntentos({ maximo: 3, ventanaMs: 1000, ahora: () => ahora });
  limitador.registrarFallo('u:ana');
  limitador.registrarFallo('u:ana');
  assert.equal(limitador.bloqueado('u:ana'), false);
  limitador.registrarFallo('u:ana');
  assert.equal(limitador.bloqueado('u:ana'), true);
  ahora = 1001;
  assert.equal(limitador.bloqueado('u:ana'), false);
});

test('LimitadorIntentos.limpiar elimina el contador tras un ingreso exitoso', () => {
  const limitador = new LimitadorIntentos({ maximo: 1 });
  limitador.registrarFallo('u:luis');
  assert.equal(limitador.bloqueado('u:luis'), true);
  limitador.limpiar('u:luis');
  assert.equal(limitador.bloqueado('u:luis'), false);
});

test('hashToken es determinista y no revela el token', () => {
  assert.equal(hashToken('abc'), hashToken('abc'));
  assert.notEqual(hashToken('abc'), 'abc');
});
