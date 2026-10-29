'use strict';

// Crea un prestador y muestra la clave generada UNA sola vez.
// Uso: node scripts/crear_prestador.js <usuario> "<nombre de la IPS>" <código REPS> [ruta_bd]

const fs = require('node:fs');
const path = require('node:path');
const { abrirBaseDeDatos, crearRepositorio } = require('../src/bd');
const { generarClave, hashClave } = require('../src/seguridad');

const PATRON_USUARIO = /^[a-z0-9._-]{4,40}$/;
const PATRON_REPS = /^\d{8,12}$/;

const ROLES = ['prestador', 'administrador'];

// Los administradores no tienen código REPS: se guarda un marcador fijo.
function crearPrestador({ repositorio, usuario, nombreIps, codigoReps, rol = 'prestador' }) {
  const usuarioNormal = usuario.trim().toLowerCase();
  const esAdministrador = rol === 'administrador';
  if (!ROLES.includes(rol)) {
    throw new Error(`Rol inválido: use ${ROLES.join(' o ')}.`);
  }
  if (!PATRON_USUARIO.test(usuarioNormal)) {
    throw new Error('Usuario inválido: use 4 a 40 caracteres (a-z, 0-9, punto, guion o guion bajo).');
  }
  if (!nombreIps || (!esAdministrador && !PATRON_REPS.test(codigoReps))) {
    throw new Error('Indique el nombre de la IPS y un código REPS de 8 a 12 dígitos.');
  }
  if (repositorio.prestadorPorUsuario(usuarioNormal)) {
    throw new Error(`El usuario "${usuarioNormal}" ya existe.`);
  }
  const clave = generarClave();
  repositorio.crearPrestador({
    usuario: usuarioNormal,
    nombreIps: nombreIps.trim(),
    codigoReps: esAdministrador ? 'NA' : codigoReps,
    claveHash: hashClave(clave),
    rol,
  });
  return { usuario: usuarioNormal, clave };
}

function main() {
  const [usuario, nombreIps, codigoReps, rutaBd] = process.argv.slice(2);
  if (!usuario || !nombreIps || !codigoReps) {
    console.error('Uso: node scripts/crear_prestador.js <usuario> "<nombre de la IPS>" <código REPS> [ruta_bd]');
    process.exit(1);
  }
  const ruta = rutaBd || path.join(__dirname, '..', 'datos', 'cuestionario.db');
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const repositorio = crearRepositorio(abrirBaseDeDatos(ruta));
  try {
    const { usuario: creado, clave } = crearPrestador({ repositorio, usuario, nombreIps, codigoReps });
    console.log(`Prestador creado.\n  Usuario: ${creado}\n  Clave:   ${clave}\nGuarde la clave ahora: no se volverá a mostrar.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { crearPrestador };
