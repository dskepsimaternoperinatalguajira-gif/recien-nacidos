'use strict';

// Ejecuta apps-script-json/Code.gs real dentro de un entorno simulado de Apps Script (Drive, propiedades, etc.).

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODIGO = fs.readFileSync(path.join(__dirname, '..', 'apps-script-json', 'Code.gs'), 'utf8');

function iterador(lista) {
  let posicion = 0;
  return { hasNext: () => posicion < lista.length, next: () => lista[posicion++] };
}

class Archivo {
  constructor(nombre, texto) {
    this.nombre = nombre;
    this.texto = texto;
  }
  getBlob() {
    return { getDataAsString: () => this.texto };
  }
  setContent(texto) {
    this.texto = texto;
  }
}

class Carpeta {
  constructor(nombre) {
    this.nombre = nombre;
    this.archivos = new Map();
    this.subcarpetas = new Map();
  }
  getFilesByName(nombre) {
    return iterador(this.archivos.has(nombre) ? [this.archivos.get(nombre)] : []);
  }
  getFiles() {
    return iterador([...this.archivos.values()]);
  }
  getFoldersByName(nombre) {
    return iterador(this.subcarpetas.has(nombre) ? [this.subcarpetas.get(nombre)] : []);
  }
  createFolder(nombre) {
    const carpeta = new Carpeta(nombre);
    this.subcarpetas.set(nombre, carpeta);
    return carpeta;
  }
  createFile(nombre, texto) {
    const archivo = new Archivo(nombre, texto);
    this.archivos.set(nombre, archivo);
    return archivo;
  }
}

const bytesDe = (valor) => (typeof valor === 'string' ? Buffer.from(valor, 'utf8') : Buffer.from(valor.map((b) => b & 0xff)));
const conSigno = (buffer) => Array.from(buffer, (b) => (b > 127 ? b - 256 : b));

function crearEntorno() {
  const raiz = new Carpeta('raiz');
  const propiedades = { CARPETA_ID: 'raiz' };
  const registros = [];
  const sandbox = {
    Logger: { log: (mensaje) => registros.push(mensaje) },
    DriveApp: { getFolderById: (id) => (id === 'raiz' ? raiz : null) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (clave) => propiedades[clave] ?? null,
        setProperty: (clave, valor) => {
          propiedades[clave] = valor;
        },
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      // Como en Apps Script real, el valor a firmar debe ser texto (no un arreglo de bytes).
      computeHmacSha256Signature: (valor, clave) => {
        if (typeof valor !== 'string') throw new Error('Los parámetros no coinciden con la firma de computeHmacSha256Signature');
        return conSigno(crypto.createHmac('sha256', bytesDe(clave)).update(bytesDe(valor)).digest());
      },
      base64Encode: (bytes) => bytesDe(bytes).toString('base64'),
      base64EncodeWebSafe: (datos) => bytesDe(datos).toString('base64url'),
      base64DecodeWebSafe: (texto) => conSigno(Buffer.from(texto, 'base64url')),
      newBlob: (bytes) => ({ getDataAsString: () => bytesDe(bytes).toString('utf8') }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (texto) => ({ setMimeType: () => ({ getContent: () => texto }) }),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(CODIGO, sandbox);
  return { ctx: sandbox, raiz, registros };
}

function llamar(ctx, datos) {
  const respuesta = ctx.doPost({ postData: { contents: JSON.stringify(datos) } });
  return JSON.parse(respuesta.getContent());
}

let entorno;
let claveSuperadmin;

before(() => {
  entorno = crearEntorno();
  entorno.ctx.configurarInicial();
  const linea = entorno.registros.find((m) => m.includes('Clave:'));
  claveSuperadmin = /Clave: (\w+)/.exec(linea)[1];
});

function ingresarComo(usuario, clave, perfil) {
  const datos = llamar(entorno.ctx, { accion: 'ingresar', usuario, clave, perfil });
  return datos.token;
}

test('configurarInicial crea un único superadministrador', () => {
  const usuarios = JSON.parse(entorno.raiz.getFilesByName('usuarios.json').next().getBlob().getDataAsString()).usuarios;
  assert.equal(usuarios.length, 1);
  assert.equal(usuarios[0].rol, 'superadministrador');
  entorno.ctx.configurarInicial();
  const despues = JSON.parse(entorno.raiz.getFilesByName('usuarios.json').next().getBlob().getDataAsString()).usuarios;
  assert.equal(despues.length, 1);
});

test('la clave se guarda cifrada, nunca en texto', () => {
  const contenido = entorno.raiz.getFilesByName('usuarios.json').next().getBlob().getDataAsString();
  assert.equal(contenido.includes(claveSuperadmin), false);
});

test('ingreso: clave incorrecta y perfil que no corresponde se rechazan', () => {
  const mala = llamar(entorno.ctx, { accion: 'ingresar', usuario: 'superadmin', clave: 'otra-clave-1', perfil: 'administrador' });
  assert.equal(mala.codigo, 401);
  const noFuncionario = llamar(entorno.ctx, { accion: 'ingresar', usuario: 'superadmin', clave: claveSuperadmin, perfil: 'prestador' });
  assert.equal(noFuncionario.codigo, 401);
  assert.match(noFuncionario.error, /no tiene acceso como Prestador/);
});

test('flujo del prestador: crear, guardar, enviar y bloquear edición', () => {
  const tokenSuper = ingresarComo('superadmin', claveSuperadmin, 'administrador');
  const cuenta = llamar(entorno.ctx, {
    accion: 'crearUsuario',
    token: tokenSuper,
    usuario: 'ips.nuevo',
    nombre_ips: 'IPS Nueva',
    codigo_reps: '440010000077',
    rol: 'prestador',
    clave: 'clave-segura-2026',
  });
  assert.equal(cuenta.usuario.rol, 'prestador');

  const token = ingresarComo('ips.nuevo', 'clave-segura-2026', 'prestador');
  const creado = llamar(entorno.ctx, { accion: 'crearRegistro', token, identificador: 'RN-1' });
  assert.equal(creado.id, 'ips.nuevo-RN-1');
  assert.equal(creado.estado, 'borrador');

  const guardado = llamar(entorno.ctx, { accion: 'guardarRespuestas', token, id: creado.id, respuestas: { p001: 'Colombia' } });
  assert.equal(guardado.respuestas.p001, 'Colombia');

  const enviado = llamar(entorno.ctx, { accion: 'enviarRegistro', token, id: creado.id });
  assert.equal(enviado.estado, 'enviado');
  assert.equal(enviado.historial.length, 2);

  const tardio = llamar(entorno.ctx, { accion: 'guardarRespuestas', token, id: creado.id, respuestas: { p002: 'x' } });
  assert.equal(tardio.codigo, 409);
});

test('el funcionario revisa: devolver exige motivo y el prestador puede reabrir', () => {
  const tokenSuper = ingresarComo('superadmin', claveSuperadmin, 'administrador');
  const token = ingresarComo('ips.nuevo', 'clave-segura-2026', 'prestador');
  const id = 'ips.nuevo-RN-1';

  const sinMotivo = llamar(entorno.ctx, { accion: 'revisarRegistro', token: tokenSuper, id, decision: 'devuelto', motivo: '' });
  assert.equal(sinMotivo.codigo, 400);

  const devuelto = llamar(entorno.ctx, { accion: 'revisarRegistro', token: tokenSuper, id, decision: 'devuelto', motivo: 'Falta el peso' });
  assert.equal(devuelto.estado, 'devuelto');
  assert.equal(devuelto.revision.motivo, 'Falta el peso');

  const reabierto = llamar(entorno.ctx, { accion: 'reabrirRegistro', token, id });
  assert.equal(reabierto.estado, 'borrador');

  llamar(entorno.ctx, { accion: 'guardarRespuestas', token, id, respuestas: { p002: 'Corregido' } });
  llamar(entorno.ctx, { accion: 'enviarRegistro', token, id });
  const revisado = llamar(entorno.ctx, { accion: 'revisarRegistro', token: tokenSuper, id, decision: 'revisado' });
  assert.equal(revisado.estado, 'revisado');
  assert.equal(revisado.historial.length, 6);
});

test('permisos: el prestador no revisa, no ve registros ajenos y no recibe respaldos', () => {
  const tokenSuper = ingresarComo('superadmin', claveSuperadmin, 'administrador');
  const llegan = llamar(entorno.ctx, {
    accion: 'crearUsuario', token: tokenSuper, usuario: 'ips.otra', nombre_ips: 'IPS Otra', codigo_reps: '440010000088', rol: 'prestador', clave: 'otra-clave-2026',
  });
  assert.equal(llegan.usuario.usuario, 'ips.otra');

  const tokenNuevo = ingresarComo('ips.nuevo', 'clave-segura-2026', 'prestador');
  const tokenOtra = ingresarComo('ips.otra', 'otra-clave-2026', 'prestador');

  const revisar = llamar(entorno.ctx, { accion: 'revisarRegistro', token: tokenNuevo, id: 'ips.nuevo-RN-1', decision: 'revisado' });
  assert.equal(revisar.codigo, 403);

  const ajeno = llamar(entorno.ctx, { accion: 'obtenerRegistro', token: tokenOtra, id: 'ips.nuevo-RN-1' });
  assert.equal(ajeno.codigo, 404);

  const listaOtra = llamar(entorno.ctx, { accion: 'listarRegistros', token: tokenOtra });
  assert.equal(listaOtra.registros.length, 0);

  const listaSuper = llamar(entorno.ctx, { accion: 'listarRegistros', token: tokenSuper });
  assert.ok(listaSuper.registros.some((r) => r.id === 'ips.nuevo-RN-1'));

  const respaldoPrestador = llamar(entorno.ctx, { accion: 'respaldar', token: tokenNuevo });
  assert.equal(respaldoPrestador.codigo, 403);
});

test('token alterado y campos fuera del esquema se rechazan', () => {
  const token = ingresarComo('ips.nuevo', 'clave-segura-2026', 'prestador');
  const alterado = token.slice(0, -2) + 'AA';
  const rechazo = llamar(entorno.ctx, { accion: 'listarRegistros', token: alterado });
  assert.equal(rechazo.codigo, 401);

  const nuevo = llamar(entorno.ctx, { accion: 'crearRegistro', token, identificador: 'RN-2' });
  const invalido = llamar(entorno.ctx, { accion: 'guardarRespuestas', token, id: nuevo.id, respuestas: { x1: 'a' } });
  assert.equal(invalido.codigo, 400);
  assert.match(invalido.error, /Campo no válido/);
});

test('el funcionario genera un respaldo en la carpeta respaldos', () => {
  const tokenSuper = ingresarComo('superadmin', claveSuperadmin, 'administrador');
  const respaldo = llamar(entorno.ctx, { accion: 'respaldar', token: tokenSuper });
  assert.ok(respaldo.total >= 1);
  const carpeta = entorno.raiz.subcarpetas.get('respaldos');
  assert.ok(carpeta.getFiles().hasNext(), 'debe existir el archivo de respaldo');
});

test('formulas: el servidor calcula horas de vida, pre-post e IMC al guardar', () => {
  const tokenSuper = ingresarComo('superadmin', claveSuperadmin, 'administrador');
  llamar(entorno.ctx, {
    accion: 'crearUsuario',
    token: tokenSuper,
    usuario: 'ips.formulas',
    nombre_ips: 'IPS Fórmulas',
    codigo_reps: '440010000088',
    rol: 'prestador',
    clave: 'clave-formulas-2026',
  });
  const token = ingresarComo('ips.formulas', 'clave-formulas-2026', 'prestador');
  const creado = llamar(entorno.ctx, { accion: 'crearRegistro', token, identificador: 'RN-F1' });

  const guardado = llamar(entorno.ctx, {
    accion: 'guardarRespuestas',
    token,
    id: creado.id,
    respuestas: {
      p016: '2026-04-27', p068: '14:30', p081: '2026-04-28', p082: '08:00',
      p125: '98', p126: '96,5', p193: '60', p194: '1.6',
    },
  });
  assert.equal(guardado.respuestas.p083, 17.5);
  assert.equal(guardado.respuestas.p127, 1.5);
  assert.equal(guardado.respuestas.p195, 23.4);
});

test('auditoría: cada cambio registra usuario, campo, valor anterior y nuevo', () => {
  const token = ingresarComo('ips.formulas', 'clave-formulas-2026', 'prestador');
  const creado = llamar(entorno.ctx, { accion: 'crearRegistro', token, identificador: 'RN-F2' });
  llamar(entorno.ctx, { accion: 'guardarRespuestas', token, id: creado.id, respuestas: { p001: 'Colombia' } });
  const cambiado = llamar(entorno.ctx, { accion: 'guardarRespuestas', token, id: creado.id, respuestas: { p001: 'Venezuela' } });

  const cambios = cambiado.auditoria.filter((c) => c.campo === 'p001');
  assert.equal(cambios.length, 2);
  assert.deepEqual(
    { usuario: cambios[1].usuario, anterior: cambios[1].anterior, nuevo: cambios[1].nuevo },
    { usuario: 'ips.formulas', anterior: 'Colombia', nuevo: 'Venezuela' },
  );
});

test('resumen: el personal ve cuentas IPS con sus registros por estado, sin claves', () => {
  const tokenSuper = ingresarComo('superadmin', claveSuperadmin, 'administrador');
  const tokenNuevo = ingresarComo('ips.nuevo', 'clave-segura-2026', 'prestador');
  const resumen = llamar(entorno.ctx, { accion: 'resumenAdministracion', token: tokenSuper });
  assert.ok(Array.isArray(resumen.cuentas));
  const ips = resumen.cuentas.find((c) => c.usuario === 'ips.nuevo');
  assert.ok(ips, 'debe aparecer la cuenta IPS');
  assert.equal(ips.nombre_ips !== undefined, true);
  assert.equal(ips.hash, undefined);
  assert.equal(ips.sal, undefined);
  assert.ok(ips.borrador + ips.enviado + ips.revisado + ips.devuelto >= 1);
  const denegado = llamar(entorno.ctx, { accion: 'resumenAdministracion', token: tokenNuevo });
  assert.equal(denegado.codigo, 403);
});

test('ingreso: una cuenta con iteraciones antiguas se migra al número actual', () => {
  const archivo = entorno.raiz.archivos.get('usuarios.json');
  const datos = JSON.parse(archivo.texto);
  const cuenta = datos.usuarios.find((u) => u.usuario === 'superadmin');
  const sal = 'sal-antigua-de-prueba';
  cuenta.sal = sal;
  cuenta.iteraciones = 10000;
  cuenta.hash = entorno.ctx.derivarClave(claveSuperadmin, sal, 10000);
  archivo.setContent(JSON.stringify(datos));

  ingresarComo('superadmin', claveSuperadmin, 'administrador');

  const migrado = JSON.parse(archivo.texto).usuarios.find((u) => u.usuario === 'superadmin');
  assert.equal(migrado.iteraciones, 1000);
  assert.notEqual(migrado.sal, sal);
  ingresarComo('superadmin', claveSuperadmin, 'administrador');
});
