'use strict';

// Sincronización con Google Sheets (API v4) usando una cuenta de servicio.
// Sin dependencias: el JWT se firma con crypto y las llamadas usan fetch.

const crypto = require('node:crypto');
const fs = require('node:fs');

const ALCANCE = 'https://www.googleapis.com/auth/spreadsheets';
const URL_TOKEN = 'https://oauth2.googleapis.com/token';
const URL_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const COLUMNAS_CONTROL = ['id_registro', 'prestador_usuario', 'prestador_ips', 'codigo_reps', 'identificador', 'estado', 'fecha_creacion', 'fecha_envio'];

// Evita que Sheets interprete una celda como fórmula (inyección de fórmulas).
function seguraParaHoja(valor) {
  if (typeof valor !== 'string') return valor ?? '';
  return /^[=+\-@]/.test(valor) ? `'${valor}` : valor;
}

// Fila en el mismo orden que el encabezado de la hoja: columnas de control + preguntas del esquema.
function filaDesde({ esquema, registro, prestador }) {
  const control = {
    id_registro: registro.id,
    prestador_usuario: prestador.usuario,
    prestador_ips: prestador.nombre_ips,
    codigo_reps: prestador.codigo_reps,
    identificador: registro.identificador,
    estado: registro.estado,
    fecha_creacion: registro.creado,
    fecha_envio: registro.enviado_en,
  };
  const valores = COLUMNAS_CONTROL.map((columna) => seguraParaHoja(control[columna]));
  for (const campo of esquema.campos) {
    valores.push(seguraParaHoja(registro.respuestas[campo.id]));
  }
  return valores;
}

// Alternativa sin cuenta de servicio: la hoja tiene un Apps Script publicado como aplicación web
// (ver apps-script/Code.gs). Expone la misma interfaz que crearSincronizador.
function crearSincronizadorAppsScript({ url, token, fetchFn = fetch }) {
  async function enviar(cuerpo) {
    // Apps Script responde con una redirección a googleusercontent; se sigue a mano porque la
    // redirección automática de fetch falla con frecuencia en algunas redes.
    let respuesta = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token, ...cuerpo }),
      redirect: 'manual',
    });
    const destino = respuesta.headers.get('location');
    if (respuesta.status >= 300 && respuesta.status < 400 && destino) {
      respuesta = await fetchFn(destino, { redirect: 'manual' });
    }
    if (!respuesta.ok) throw new Error(`Apps Script respondió HTTP ${respuesta.status}.`);
    const datos = await respuesta.json();
    if (datos.error) throw new Error(datos.error);
    return datos.fila;
  }

  return {
    agregarFila: (fila) => enviar({ accion: 'agregar', fila }),
    actualizarFila: (fila, numeroFila) => enviar({ accion: 'actualizar', fila, numeroFila }),
  };
}

// Extrae el número de fila de un rango como "'Hoja 1'!A5:NY5" (devuelve 5).
function numeroDeFila(rango) {
  const coincidencia = /![A-Z]+(\d+)(?::[A-Z]+\d+)?$/.exec(rango || '');
  if (!coincidencia) throw new Error(`Rango de respuesta inesperado: ${rango}`);
  return Number(coincidencia[1]);
}

function crearJwt(cuenta, ahora = Date.now()) {
  const emision = Math.floor(ahora / 1000);
  const cabecera = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const cuerpo = Buffer.from(
    JSON.stringify({ iss: cuenta.client_email, scope: ALCANCE, aud: URL_TOKEN, iat: emision, exp: emision + 3600 }),
  ).toString('base64url');
  const firma = crypto.sign('RSA-SHA256', Buffer.from(`${cabecera}.${cuerpo}`), cuenta.private_key).toString('base64url');
  return `${cabecera}.${cuerpo}.${firma}`;
}

async function obtenerToken(cuenta, { fetchFn = fetch, ahora } = {}) {
  const respuesta = await fetchFn(URL_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: crearJwt(cuenta, ahora) }),
  });
  if (!respuesta.ok) throw new Error(`Autenticación con Google fallida (HTTP ${respuesta.status}).`);
  const { access_token: token } = await respuesta.json();
  return token;
}

function crearSincronizador({ rutaCredenciales, spreadsheetId, hoja = 'Hoja 1', fetchFn = fetch }) {
  const cuenta = JSON.parse(fs.readFileSync(rutaCredenciales, 'utf8'));
  let tokenCache = null;

  async function tokenVigente() {
    if (!tokenCache || tokenCache.expira < Date.now()) {
      tokenCache = { valor: await obtenerToken(cuenta, { fetchFn }), expira: Date.now() + 50 * 60 * 1000 };
    }
    return tokenCache.valor;
  }

  async function llamar(metodo, url, cuerpo) {
    const token = await tokenVigente();
    const respuesta = await fetchFn(url, {
      method: metodo,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
    if (!respuesta.ok) throw new Error(`Google Sheets respondió HTTP ${respuesta.status}.`);
    return respuesta.json();
  }

  return {
    // Agrega una fila al final de la hoja y devuelve su número de fila.
    async agregarFila(valores) {
      const rango = encodeURIComponent(`${hoja}!A1`);
      const url = `${URL_API}/${spreadsheetId}/values/${rango}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
      const resultado = await llamar('POST', url, { values: [valores] });
      return numeroDeFila(resultado.updates.updatedRange);
    },
    // Sobrescribe una fila existente (número de fila 1-based).
    async actualizarFila(valores, numeroFila) {
      const rango = encodeURIComponent(`${hoja}!A${numeroFila}`);
      const url = `${URL_API}/${spreadsheetId}/values/${rango}?valueInputOption=USER_ENTERED`;
      await llamar('PUT', url, { values: [valores] });
      return numeroFila;
    },
    correoCuenta: cuenta.client_email,
  };
}

module.exports = { filaDesde, crearSincronizador, crearSincronizadorAppsScript, crearJwt, obtenerToken, seguraParaHoja, numeroDeFila, COLUMNAS_CONTROL };
