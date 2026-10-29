'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { filaDesde, crearJwt, obtenerToken, crearSincronizador, seguraParaHoja, numeroDeFila, COLUMNAS_CONTROL } = require('../src/sheets');

const esquema = { campos: [{ id: 'p001' }, { id: 'p002' }, { id: 'p003' }] };
const prestador = { usuario: 'ips.demo', nombre_ips: 'IPS Demo', codigo_reps: '440010000009' };
const registro = {
  id: 7,
  identificador: 'RN-1',
  estado: 'enviado',
  creado: '2026-10-26T10:00:00.000Z',
  enviado_en: '2026-10-26T11:00:00.000Z',
  respuestas: { p001: 'Maicao', p003: 'M' },
};

test('filaDesde respeta el orden: columnas de control y luego preguntas, con vacíos en blanco', () => {
  const fila = filaDesde({ esquema, registro, prestador });
  assert.equal(fila.length, COLUMNAS_CONTROL.length + esquema.campos.length);
  assert.deepEqual(fila.slice(0, 8), [7, 'ips.demo', 'IPS Demo', '440010000009', 'RN-1', 'enviado', registro.creado, registro.enviado_en]);
  assert.deepEqual(fila.slice(8), ['Maicao', '', 'M']);
});

test('seguraParaHoja neutraliza valores que Sheets interpretaría como fórmula', () => {
  assert.equal(seguraParaHoja('=IMPORTRANGE("x")'), "'=IMPORTRANGE(\"x\")");
  assert.equal(seguraParaHoja('+1'), "'+1");
  assert.equal(seguraParaHoja('Texto normal'), 'Texto normal');
  assert.equal(seguraParaHoja(12), 12);
  assert.equal(seguraParaHoja(null), '');
});

test('crearJwt produce un token RS256 verificable con la clave pública', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const token = crearJwt({ client_email: 'bot@proyecto.iam', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }, 1_700_000_000_000);
  const [cabecera, cuerpo, firma] = token.split('.');
  const valido = crypto.verify('RSA-SHA256', Buffer.from(`${cabecera}.${cuerpo}`), publicKey, Buffer.from(firma, 'base64url'));
  assert.equal(valido, true);
  const payload = JSON.parse(Buffer.from(cuerpo, 'base64url').toString());
  assert.equal(payload.iss, 'bot@proyecto.iam');
  assert.match(payload.scope, /spreadsheets/);
});

test('obtenerToken falla de forma controlada cuando Google rechaza la autenticación', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const cuenta = { client_email: 'bot@x', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const fetchFn = async () => ({ ok: false, status: 401 });
  await assert.rejects(obtenerToken(cuenta, { fetchFn }), /HTTP 401/);
});

test('agregarFila envía la fila con el token y la URL de append', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ruta = path.join(os.tmpdir(), `cred-test-${process.pid}.json`);
  fs.writeFileSync(ruta, JSON.stringify({ client_email: 'bot@x', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  const llamadas = [];
  const fetchFn = async (url, opciones) => {
    llamadas.push({ url, opciones });
    if (url.startsWith('https://oauth2')) return { ok: true, json: async () => ({ access_token: 'tok' }) };
    return { ok: true, json: async () => ({ updates: { updatedRange: "'Hoja 1'!A9:NY9" } }) };
  };
  try {
    const sincronizador = crearSincronizador({ rutaCredenciales: ruta, spreadsheetId: 'HOJA123', fetchFn });
    await sincronizador.agregarFila(['a', 'b']);
  } finally {
    fs.unlinkSync(ruta);
  }
  const append = llamadas[1];
  assert.match(append.url, /spreadsheets\/HOJA123\/values\/Hoja%201!A1:append/);
  assert.equal(append.opciones.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(append.opciones.body), { values: [['a', 'b']] });
});

test('numeroDeFila lee el número de fila del rango que devuelve Google', () => {
  assert.equal(numeroDeFila("'Hoja 1'!A5:NY5"), 5);
  assert.equal(numeroDeFila('Hoja 1!A12'), 12);
  assert.throws(() => numeroDeFila('sin-rango'), /inesperado/);
});

test('actualizarFila sobrescribe la fila indicada con PUT', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ruta = path.join(os.tmpdir(), `cred-upd-${process.pid}.json`);
  fs.writeFileSync(ruta, JSON.stringify({ client_email: 'bot@x', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  const llamadas = [];
  const fetchFn = async (url, opciones) => {
    llamadas.push({ url, opciones });
    if (url.startsWith('https://oauth2')) return { ok: true, json: async () => ({ access_token: 'tok' }) };
    return { ok: true, json: async () => ({}) };
  };
  try {
    const sincronizador = crearSincronizador({ rutaCredenciales: ruta, spreadsheetId: 'HOJA123', fetchFn });
    assert.equal(await sincronizador.actualizarFila(['x'], 7), 7);
  } finally {
    fs.unlinkSync(ruta);
  }
  const put = llamadas[1];
  assert.equal(put.opciones.method, 'PUT');
  assert.match(put.url, /values\/Hoja%201!A7\?valueInputOption=USER_ENTERED$/);
});

test('crearSincronizadorAppsScript sigue la redirección de Apps Script con GET', async () => {
  const { crearSincronizadorAppsScript } = require('../src/sheets');
  const llamadas = [];
  const fetchFn = async (url, opciones) => {
    llamadas.push({ url, opciones });
    if (llamadas.length === 1) {
      return { status: 302, ok: false, headers: new Map([['location', 'https://script.googleusercontent.com/eco']]) };
    }
    return { status: 200, ok: true, headers: new Map(), json: async () => ({ fila: 4 }) };
  };
  const sincronizador = crearSincronizadorAppsScript({ url: 'https://script.google.com/exec', token: 't', fetchFn });
  assert.equal(await sincronizador.agregarFila(['a']), 4);
  assert.equal(llamadas[0].opciones.method, 'POST');
  assert.equal(llamadas[1].url, 'https://script.googleusercontent.com/eco');
});
