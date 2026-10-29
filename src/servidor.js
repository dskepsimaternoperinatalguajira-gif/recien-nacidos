'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { abrirBaseDeDatos, crearRepositorio } = require('./bd');
const { cargarEsquema } = require('./esquema');
const { crearApp } = require('./app');
const { crearSincronizador, crearSincronizadorAppsScript } = require('./sheets');

const RAIZ = path.join(__dirname, '..');

// Configuración por variables de entorno. Por defecto escucha solo en localhost:
// en producción debe ir detrás de un proxy HTTPS institucional (COOKIE_SEGURA=1).
const configuracion = {
  puerto: Number(process.env.PUERTO || 3000),
  host: process.env.HOST || '127.0.0.1',
  baseDeDatos: process.env.BASE_DATOS || path.join(RAIZ, 'datos', 'cuestionario.db'),
  esquema: process.env.ESQUEMA || path.join(RAIZ, 'esquema', 'cuestionario.json'),
  cookieSegura: process.env.COOKIE_SEGURA === '1',
  // Sincronización opcional con Google Sheets: cuenta de servicio (JSON) e ID de la hoja.
  hojaCredenciales: process.env.SHEETS_CREDENCIALES || null,
  hojaId: process.env.SHEETS_ID || null,
  // Alternativa recomendada si no hay cuenta de servicio: Apps Script de apps-script/Code.gs.
  appsScriptUrl: process.env.APPS_SCRIPT_URL || null,
  appsScriptToken: process.env.APPS_SCRIPT_TOKEN || null,
  // Registro de prestadores desde la pantalla de ingreso. Apagado salvo que se active explícitamente.
  permitirRegistro: process.env.PERMITIR_REGISTRO === '1',
};

function iniciar(config = configuracion) {
  fs.mkdirSync(path.dirname(config.baseDeDatos), { recursive: true });
  const repositorio = crearRepositorio(abrirBaseDeDatos(config.baseDeDatos));
  const esquema = cargarEsquema(config.esquema);
  let sincronizador = null;
  if (config.appsScriptUrl && config.appsScriptToken) {
    sincronizador = crearSincronizadorAppsScript({ url: config.appsScriptUrl, token: config.appsScriptToken });
  } else if (config.hojaCredenciales && config.hojaId) {
    sincronizador = crearSincronizador({ rutaCredenciales: config.hojaCredenciales, spreadsheetId: config.hojaId });
  }
  const manejador = crearApp({
    repositorio,
    esquema,
    directorioPublico: path.join(RAIZ, 'public'),
    cookieSegura: config.cookieSegura,
    sincronizador,
    permitirRegistro: config.permitirRegistro,
  });
  const servidor = http.createServer(manejador);
  servidor.listen(config.puerto, config.host, () => {
    console.log(`Cuestionario RN escuchando en http://${config.host}:${config.puerto}`);
  });
  return servidor;
}

if (require.main === module) iniciar();

module.exports = { iniciar };
