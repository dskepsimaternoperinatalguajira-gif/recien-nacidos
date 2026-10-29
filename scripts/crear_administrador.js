'use strict';

// Crea un administrador (solo lectura de todos los registros) y muestra la clave UNA sola vez.
// Uso: node scripts/crear_administrador.js <usuario> "<nombre de la entidad>" [ruta_bd]

const fs = require('node:fs');
const path = require('node:path');
const { abrirBaseDeDatos, crearRepositorio } = require('../src/bd');
const { crearPrestador } = require('./crear_prestador');

function main() {
  const [usuario, nombre, rutaBd] = process.argv.slice(2);
  if (!usuario || !nombre) {
    console.error('Uso: node scripts/crear_administrador.js <usuario> "<nombre de la entidad>" [ruta_bd]');
    process.exit(1);
  }
  const ruta = rutaBd || path.join(__dirname, '..', 'datos', 'cuestionario.db');
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const repositorio = crearRepositorio(abrirBaseDeDatos(ruta));
  try {
    const { usuario: creado, clave } = crearPrestador({ repositorio, usuario, nombreIps: nombre, rol: 'administrador' });
    console.log(`Administrador creado.\n  Usuario: ${creado}\n  Clave:   ${clave}\nGuarde la clave ahora: no se volverá a mostrar.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (require.main === module) main();
