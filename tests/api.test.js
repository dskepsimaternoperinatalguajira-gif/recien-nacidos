'use strict';

// Pruebas de integración: servidor real sobre una base SQLite en memoria.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { abrirBaseDeDatos, crearRepositorio } = require('../src/bd');
const { cargarEsquema } = require('../src/esquema');
const { crearApp } = require('../src/app');
const { crearPrestador } = require('../scripts/crear_prestador');

const RAIZ = path.join(__dirname, '..');
const esquema = cargarEsquema(path.join(RAIZ, 'esquema', 'cuestionario.json'));
const repositorio = crearRepositorio(abrirBaseDeDatos(':memory:'));
let servidor;
let base;
let claveA;
let claveB;
let claveAdmin;

before(async () => {
  claveA = crearPrestador({ repositorio, usuario: 'ips.alpha', nombreIps: 'IPS Alfa', codigoReps: '440010000001' }).clave;
  claveB = crearPrestador({ repositorio, usuario: 'ips.beta', nombreIps: 'IPS Beta', codigoReps: '440010000002' }).clave;
  claveAdmin = crearPrestador({ repositorio, usuario: 'admin.demo', nombreIps: 'Dusakawi EPSI', rol: 'administrador' }).clave;
  const manejador = crearApp({ repositorio, esquema, directorioPublico: path.join(RAIZ, 'public') });
  servidor = http.createServer(manejador);
  await new Promise((resolver) => servidor.listen(0, '127.0.0.1', resolver));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(() => new Promise((resolver) => servidor.close(resolver)));

async function peticion(ruta, { metodo = 'GET', cuerpo, cookie, json = true } = {}) {
  const cabeceras = {};
  if (cuerpo !== undefined) cabeceras['Content-Type'] = json ? 'application/json' : 'text/plain';
  if (cookie) cabeceras.Cookie = cookie;
  const respuesta = await fetch(base + ruta, {
    method: metodo,
    headers: cabeceras,
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await respuesta.text();
  return {
    estado: respuesta.status,
    cabeceras: respuesta.headers,
    datos: texto && respuesta.headers.get('content-type')?.includes('json') ? JSON.parse(texto) : texto,
  };
}

async function ingresar(usuario, clave, perfil = 'prestador') {
  const r = await peticion('/api/sesion', { metodo: 'POST', cuerpo: { usuario, clave, perfil } });
  const cookie = r.cabeceras.get('set-cookie');
  return { estado: r.estado, datos: r.datos, cookie: cookie ? cookie.split(';')[0] : null, cabecera: cookie };
}

test('rechaza ingreso con clave incorrecta sin revelar si el usuario existe', async () => {
  const malo = await ingresar('ips.alpha', 'otra-clave');
  const inexistente = await ingresar('no.existe', 'otra-clave');
  assert.equal(malo.estado, 401);
  assert.equal(inexistente.estado, 401);
  assert.equal(malo.datos.error, inexistente.datos.error);
});

test('rechaza ingresar con un perfil distinto al de la cuenta aunque la clave sea correcta', async () => {
  const comoFuncionario = await ingresar('ips.alpha', claveA, 'administrador');
  assert.equal(comoFuncionario.estado, 401);
  assert.match(comoFuncionario.datos.error, /no tiene acceso como Funcionario/);
  const comoAdmin = await ingresar('admin.demo', claveAdmin, 'prestador');
  assert.equal(comoAdmin.estado, 401);
  assert.match(comoAdmin.datos.error, /no tiene acceso como Prestador/);
});

test('rechaza un perfil desconocido', async () => {
  const r = await ingresar('ips.alpha', claveA, 'otro');
  assert.equal(r.estado, 400);
});

test('ingreso correcto entrega cookie HttpOnly y SameSite=Strict', async () => {
  const sesion = await ingresar('IPS.ALPHA', claveA);
  assert.equal(sesion.estado, 200);
  assert.match(sesion.cabecera, /HttpOnly/);
  assert.match(sesion.cabecera, /SameSite=Strict/);
  assert.equal(sesion.datos.prestador.nombre_ips, 'IPS Alfa');
});

test('las rutas de API exigen sesión', async () => {
  const r = await peticion('/api/registros');
  assert.equal(r.estado, 401);
});

test('rechaza peticiones que no son JSON (protección CSRF básica)', async () => {
  const sesion = await ingresar('ips.alpha', claveA);
  const r = await peticion('/api/registros', { metodo: 'POST', cuerpo: 'identificador=x', cookie: sesion.cookie, json: false });
  assert.equal(r.estado, 415);
});

test('flujo completo: crear, guardar con validación, enviar y bloquear edición', async () => {
  const sesion = await ingresar('ips.alpha', claveA);
  const creado = await peticion('/api/registros', {
    metodo: 'POST',
    cuerpo: { identificador: 'RN-0001' },
    cookie: sesion.cookie,
  });
  assert.equal(creado.estado, 201);
  const id = creado.datos.id;

  const primerCampo = esquema.campos.find((c) => c.tipo === 'texto');
  const campoFecha = esquema.campos.find((c) => c.tipo === 'fecha');
  const guardado = await peticion(`/api/registros/${id}`, {
    metodo: 'PUT',
    cuerpo: { respuestas: { [primerCampo.id]: 'Valor de prueba', [campoFecha.id]: '2026-02-30' } },
    cookie: sesion.cookie,
  });
  assert.equal(guardado.estado, 200);
  assert.equal(guardado.datos.respuestas[primerCampo.id], 'Valor de prueba');
  assert.ok(guardado.datos.errores[campoFecha.id], 'la fecha inválida debe reportarse como error de campo');
  assert.equal(guardado.datos.respuestas[campoFecha.id], undefined);

  const enviado = await peticion(`/api/registros/${id}/enviar`, { metodo: 'POST', cuerpo: {}, cookie: sesion.cookie });
  assert.equal(enviado.estado, 200);
  assert.equal(enviado.datos.estado, 'enviado');

  const despues = await peticion(`/api/registros/${id}`, {
    metodo: 'PUT',
    cuerpo: { respuestas: { [primerCampo.id]: 'Cambio tardío' } },
    cookie: sesion.cookie,
  });
  assert.equal(despues.estado, 409);
});

test('un prestador no puede leer ni modificar registros de otro prestador', async () => {
  const sesionA = await ingresar('ips.alpha', claveA);
  const creado = await peticion('/api/registros', { metodo: 'POST', cuerpo: { identificador: 'RN-AJENO' }, cookie: sesionA.cookie });
  const sesionB = await ingresar('ips.beta', claveB);
  const lectura = await peticion(`/api/registros/${creado.datos.id}`, { cookie: sesionB.cookie });
  assert.equal(lectura.estado, 404);
  const listaB = await peticion('/api/registros', { cookie: sesionB.cookie });
  assert.ok(!listaB.datos.registros.some((r) => r.identificador === 'RN-AJENO'));
});

test('no permite identificadores duplicados por prestador ni caracteres inválidos', async () => {
  const sesion = await ingresar('ips.beta', claveB);
  const primero = await peticion('/api/registros', { metodo: 'POST', cuerpo: { identificador: 'RN-DUP' }, cookie: sesion.cookie });
  assert.equal(primero.estado, 201);
  const duplicado = await peticion('/api/registros', { metodo: 'POST', cuerpo: { identificador: 'RN-DUP' }, cookie: sesion.cookie });
  assert.equal(duplicado.estado, 409);
  const invalido = await peticion('/api/registros', { metodo: 'POST', cuerpo: { identificador: '../../x' }, cookie: sesion.cookie });
  assert.equal(invalido.estado, 400);
});

test('cierra sesión y invalida la cookie en el servidor', async () => {
  const sesion = await ingresar('ips.beta', claveB);
  const salida = await peticion('/api/sesion', { metodo: 'DELETE', cuerpo: {}, cookie: sesion.cookie });
  assert.equal(salida.estado, 200);
  const despues = await peticion('/api/sesion', { cookie: sesion.cookie });
  assert.equal(despues.estado, 401);
});

test('el administrador ve todos los registros con el prestador que los diligenció', async () => {
  const sesionA = await ingresar('ips.alpha', claveA);
  const creado = await peticion('/api/registros', { metodo: 'POST', cuerpo: { identificador: 'RN-VISTA-ADMIN' }, cookie: sesionA.cookie });
  const sesionAdmin = await ingresar('admin.demo', claveAdmin, 'administrador');
  assert.equal(sesionAdmin.datos.prestador.rol, 'administrador');

  const lista = await peticion('/api/admin/registros', { cookie: sesionAdmin.cookie });
  assert.equal(lista.estado, 200);
  const encontrado = lista.datos.registros.find((r) => r.identificador === 'RN-VISTA-ADMIN');
  assert.ok(encontrado, 'debe aparecer el registro de IPS Alfa');
  assert.equal(encontrado.prestador.nombre_ips, 'IPS Alfa');

  const detalle = await peticion(`/api/admin/registros/${creado.datos.id}`, { cookie: sesionAdmin.cookie });
  assert.equal(detalle.estado, 200);
  assert.equal(detalle.datos.identificador, 'RN-VISTA-ADMIN');
});

test('el funcionario descarga un Excel y el prestador no puede hacerlo', async () => {
  const sesionAdmin = await ingresar('admin.demo', claveAdmin, 'administrador');
  const excel = await fetch(`${base}/api/admin/exportar.xlsx`, { headers: { Cookie: sesionAdmin.cookie } });
  assert.equal(excel.status, 200);
  assert.match(excel.headers.get('content-type'), /spreadsheetml/);
  assert.match(excel.headers.get('content-disposition'), /attachment; filename="registros-rn-/);
  const bytes = Buffer.from(await excel.arrayBuffer());
  assert.equal(bytes.subarray(0, 2).toString(), 'PK', 'un .xlsx es un archivo ZIP');

  const sesionA = await ingresar('ips.alpha', claveA);
  const prohibido = await fetch(`${base}/api/admin/exportar.xlsx`, { headers: { Cookie: sesionA.cookie } });
  assert.equal(prohibido.status, 403);
});

test('un prestador no puede usar las rutas de administrador', async () => {
  const sesionA = await ingresar('ips.alpha', claveA);
  const lista = await peticion('/api/admin/registros', { cookie: sesionA.cookie });
  assert.equal(lista.estado, 403);
  const detalle = await peticion('/api/admin/registros/1', { cookie: sesionA.cookie });
  assert.equal(detalle.estado, 403);
});

test('el administrador es de solo lectura: no puede modificar ni enviar registros', async () => {
  const sesionAdmin = await ingresar('admin.demo', claveAdmin, 'administrador');
  const lista = await peticion('/api/admin/registros', { cookie: sesionAdmin.cookie });
  const id = lista.datos.registros[0].id;
  const escritura = await peticion(`/api/registros/${id}`, { metodo: 'PUT', cuerpo: { respuestas: { p001: 'x' } }, cookie: sesionAdmin.cookie });
  assert.equal(escritura.estado, 404);
  const envio = await peticion(`/api/registros/${id}/enviar`, { metodo: 'POST', cuerpo: {}, cookie: sesionAdmin.cookie });
  assert.equal(envio.estado, 404);
});

test('el rol de un prestador normal se entrega en la sesión', async () => {
  const sesion = await ingresar('ips.beta', claveB);
  assert.equal(sesion.datos.prestador.rol, 'prestador');
});

test('el registro de prestadores está apagado por defecto', async () => {
  const r = await peticion('/api/registro', {
    metodo: 'POST',
    cuerpo: { usuario: 'ips.intruso', nombreIps: 'IPS Intrusa', codigoReps: '440010000099', clave: 'clave-segura-2026' },
  });
  assert.equal(r.estado, 403);
  assert.equal(repositorio.prestadorPorUsuario('ips.intruso'), null);
});

test('con el registro habilitado crea prestadores y valida los datos', async () => {
  const servidorRegistro = http.createServer(
    crearApp({ repositorio, esquema, directorioPublico: path.join(RAIZ, 'public'), permitirRegistro: true }),
  );
  await new Promise((resolver) => servidorRegistro.listen(0, '127.0.0.1', resolver));
  const origen = `http://127.0.0.1:${servidorRegistro.address().port}`;
  const enviar = (cuerpo) =>
    fetch(`${origen}/api/registro`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
  try {
    const valido = { usuario: 'ips.nuevo', nombreIps: 'IPS Nueva', codigoReps: '440010000077', clave: 'clave-segura-2026' };
    assert.equal((await enviar(valido)).status, 201);
    assert.equal((await enviar(valido)).status, 409);
    assert.equal((await enviar({ ...valido, usuario: 'ips.debil', clave: 'corta' })).status, 400);
    assert.equal((await enviar({ ...valido, usuario: 'ips.reps', codigoReps: '12ab' })).status, 400);
    assert.equal((await enviar({ ...valido, usuario: '../x' })).status, 400);
    const ingreso = await ingresar('ips.nuevo', 'clave-segura-2026');
    assert.equal(ingreso.estado, 200);
  } finally {
    await new Promise((resolver) => servidorRegistro.close(resolver));
  }
});

test('sirve la aplicación y bloquea rutas fuera de public', async () => {
  const inicio = await peticion('/');
  assert.equal(inicio.estado, 200);
  assert.match(inicio.cabeceras.get('content-security-policy'), /default-src 'self'/);
  const traversal = await peticion('/..%2Fpackage.json');
  assert.equal(traversal.estado, 404);
});
