/**
 * Backend del cuestionario RN en Google Apps Script. Los datos viven en una carpeta de Google Drive:
 *   usuarios.json          cuentas (clave cifrada, nunca en texto)
 *   registros/<id>.json    un archivo por registro, con su estado e historial
 *   respaldos/             copias de los registros que genera el funcionario
 *
 * Propiedades del script (Configuración del proyecto → Propiedades de la secuencia de comandos):
 *   CARPETA_ID       ID de la carpeta de Drive donde viven los datos.
 *   SECRETO_SESION   cadena aleatoria larga para firmar las sesiones. configurarInicial() la genera.
 *
 * Las peticiones llegan por POST con un JSON: { accion, token, ... }.
 */

const NOMBRE_USUARIOS = 'usuarios.json';
const CARPETA_REGISTROS = 'registros';
const CARPETA_RESPALDOS = 'respaldos';
const ITERACIONES = 1000;
const DURACION_SESION_MS = 8 * 60 * 60 * 1000;
const ROLES = ['prestador', 'administrador', 'superadministrador'];
const ESTADOS_REVISION = ['revisado', 'devuelto'];
const PATRON_IDENTIFICADOR = /^[A-Za-z0-9._-]{1,40}$/;
const PATRON_USUARIO = /^[a-z0-9._-]{4,40}$/;
const PATRON_REPS = /^\d{8,12}$/;
const PATRON_CAMPO = /^p\d{3}$/;
const MAX_TEXTO = 4000;

function doGet() {
  return respuesta({ servicio: 'cuestionario-rn', estado: 'activo' });
}

function doPost(e) {
  const bloqueo = LockService.getScriptLock();
  let conBloqueo = false;
  try {
    const datos = JSON.parse(e.postData.contents);
    // El ingreso no espera turno: solo escribe al migrar iteraciones, y esa escritura usa su propio bloqueo.
    if (datos.accion !== 'ingresar') {
      bloqueo.waitLock(15000);
      conBloqueo = true;
    }
    return respuesta(despachar(datos));
  } catch (error) {
    return respuesta({ error: error.message, codigo: error.codigo || 500 });
  } finally {
    if (conBloqueo) bloqueo.releaseLock();
  }
}

function despachar(datos) {
  switch (datos.accion) {
    case 'ingresar':
      return ingresar(datos);
    case 'sesion':
      return { prestador: sesionDe(datos.token) };
    case 'listarRegistros':
      return listarRegistros(datos.token);
    case 'resumenAdministracion':
      return resumenAdministracion(datos.token);
    case 'obtenerRegistro':
      return obtenerRegistro(datos.token, datos.id);
    case 'crearRegistro':
      return crearRegistro(datos.token, datos.identificador);
    case 'guardarRespuestas':
      return guardarRespuestas(datos.token, datos.id, datos.respuestas);
    case 'enviarRegistro':
      return cambiarEstado(datos.token, datos.id, 'enviar');
    case 'reabrirRegistro':
      return cambiarEstado(datos.token, datos.id, 'reabrir');
    case 'revisarRegistro':
      return revisarRegistro(datos.token, datos.id, datos.decision, datos.motivo);
    case 'crearUsuario':
      return crearUsuario(datos.token, datos);
    case 'respaldar':
      return respaldar(datos.token);
    default:
      throw error(400, 'Acción no válida.');
  }
}

function respuesta(objeto) {
  return ContentService.createTextOutput(JSON.stringify(objeto)).setMimeType(ContentService.MimeType.JSON);
}

function error(codigo, mensaje) {
  const problema = new Error(mensaje);
  problema.codigo = codigo;
  return problema;
}

// ---------- Almacenamiento en Drive ----------

function carpetaPrincipal() {
  const id = PropertiesService.getScriptProperties().getProperty('CARPETA_ID');
  if (!id) throw error(500, 'Falta la propiedad CARPETA_ID en el script.');
  return DriveApp.getFolderById(id);
}

function subcarpeta(nombre) {
  const principal = carpetaPrincipal();
  const existentes = principal.getFoldersByName(nombre);
  return existentes.hasNext() ? existentes.next() : principal.createFolder(nombre);
}

function leerJson(carpeta, nombre, porDefecto) {
  const archivos = carpeta.getFilesByName(nombre);
  if (!archivos.hasNext()) return porDefecto;
  return JSON.parse(archivos.next().getBlob().getDataAsString());
}

function escribirJson(carpeta, nombre, datos) {
  const texto = JSON.stringify(datos, null, 2);
  const archivos = carpeta.getFilesByName(nombre);
  if (archivos.hasNext()) archivos.next().setContent(texto);
  else carpeta.createFile(nombre, texto, 'application/json');
}

// ---------- Usuarios y claves ----------

// Deriva la clave con HMAC-SHA256 repetido (estructura de PBKDF2). Apps Script no ofrece scrypt.
function derivarClave(clave, sal, iteraciones) {
  let bloque = Utilities.computeHmacSha256Signature(`${sal}|1`, clave);
  const resultado = bloque.slice();
  for (let i = 1; i < iteraciones; i++) {
    // El valor debe ser texto: el bloque anterior se codifica en base64 antes de volver a firmarlo.
    bloque = Utilities.computeHmacSha256Signature(Utilities.base64Encode(bloque), clave);
    for (let j = 0; j < resultado.length; j++) resultado[j] ^= bloque[j];
  }
  return Utilities.base64Encode(resultado);
}

function leerUsuarios() {
  return leerJson(carpetaPrincipal(), NOMBRE_USUARIOS, { usuarios: [] }).usuarios;
}

function guardarUsuarios(usuarios) {
  escribirJson(carpetaPrincipal(), NOMBRE_USUARIOS, { usuarios });
}

function buscarUsuario(usuario) {
  return leerUsuarios().find((u) => u.usuario === usuario) || null;
}

function publico(usuario) {
  return {
    usuario: usuario.usuario,
    nombre_ips: usuario.nombre_ips,
    codigo_reps: usuario.codigo_reps,
    rol: usuario.rol,
  };
}

function esFuncionario(sesion) {
  return sesion.rol !== 'prestador';
}

// ---------- Sesiones firmadas (sin almacenamiento) ----------

function secreto() {
  const valor = PropertiesService.getScriptProperties().getProperty('SECRETO_SESION');
  if (!valor) throw error(500, 'Falta la propiedad SECRETO_SESION. Ejecute configurarInicial().');
  return valor;
}

function firmar(texto) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(texto, secreto()));
}

function crearToken(usuario) {
  const carga = Utilities.base64EncodeWebSafe(JSON.stringify({ u: usuario, e: Date.now() + DURACION_SESION_MS }));
  return `${carga}.${firmar(carga)}`;
}

function sesionDe(token) {
  if (typeof token !== 'string' || token.indexOf('.') < 0) throw error(401, 'Sesión no válida.');
  const [carga, firma] = token.split('.');
  if (firma !== firmar(carga)) throw error(401, 'Sesión no válida.');
  const datos = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(carga)).getDataAsString());
  if (datos.e < Date.now()) throw error(401, 'La sesión expiró. Ingrese de nuevo.');
  const usuario = buscarUsuario(datos.u);
  if (!usuario || !usuario.activo) throw error(401, 'Sesión no válida.');
  return publico(usuario);
}

// ---------- Acciones de cuenta ----------

function ingresar(datos) {
  const usuario = String(datos.usuario || '').trim().toLowerCase();
  const clave = String(datos.clave || '');
  if (!usuario || !clave) throw error(400, 'Usuario o clave inválidos.');
  const cuenta = buscarUsuario(usuario);
  // Se calcula también cuando la cuenta no existe, para no revelar cuáles existen por el tiempo de respuesta.
  const hash = cuenta ? derivarClave(clave, cuenta.sal, cuenta.iteraciones) : derivarClave(clave, 'sin-cuenta', ITERACIONES);
  if (!cuenta || !cuenta.activo || hash !== cuenta.hash) throw error(401, 'Usuario o clave incorrectos.');
  if (datos.perfil === 'administrador' && !esFuncionario(cuenta)) {
    throw error(401, 'Esta cuenta no tiene acceso como Funcionario.');
  }
  if (datos.perfil !== 'administrador' && esFuncionario(cuenta)) {
    throw error(401, 'Esta cuenta no tiene acceso como Prestador.');
  }
  if (cuenta.iteraciones !== ITERACIONES) migrarIteraciones(cuenta.usuario, clave);
  return { token: crearToken(cuenta.usuario), prestador: publico(cuenta) };
}

// Vuelve a guardar la clave de una cuenta con el número actual de iteraciones, tras un ingreso correcto.
function migrarIteraciones(usuario, clave) {
  const bloqueo = LockService.getScriptLock();
  bloqueo.waitLock(15000);
  try {
    const usuarios = leerUsuarios();
    const cuenta = usuarios.find((u) => u.usuario === usuario);
    if (!cuenta || cuenta.iteraciones === ITERACIONES) return;
    const sal = Utilities.getUuid().replace(/-/g, '');
    cuenta.sal = sal;
    cuenta.iteraciones = ITERACIONES;
    cuenta.hash = derivarClave(clave, sal, ITERACIONES);
    guardarUsuarios(usuarios);
  } finally {
    bloqueo.releaseLock();
  }
}

function crearUsuario(token, datos) {
  const sesion = sesionDe(token);
  if (sesion.rol !== 'superadministrador') throw error(403, 'Solo el superadministrador puede crear cuentas.');
  const usuario = String(datos.usuario || '').trim().toLowerCase();
  const rol = datos.rol || 'prestador';
  if (!PATRON_USUARIO.test(usuario)) throw error(400, 'Usuario inválido: 4 a 40 caracteres (letras, números, punto, guion).');
  if (!ROLES.includes(rol)) throw error(400, 'Rol inválido.');
  if (rol === 'prestador') {
    if (!String(datos.nombre_ips || '').trim()) throw error(400, 'Indique el nombre de la IPS.');
    if (!PATRON_REPS.test(String(datos.codigo_reps || ''))) throw error(400, 'El código REPS debe tener de 8 a 12 dígitos.');
  }
  const clave = String(datos.clave || '');
  if (clave.length < 8 || clave.length > 200) throw error(400, 'La clave debe tener entre 8 y 200 caracteres.');
  const usuarios = leerUsuarios();
  if (usuarios.some((u) => u.usuario === usuario)) throw error(409, 'Ese usuario ya existe.');
  const sal = Utilities.getUuid().replace(/-/g, '');
  const cuenta = {
    usuario,
    nombre_ips: rol === 'prestador' ? String(datos.nombre_ips).trim() : 'Dusakawi EPSI',
    codigo_reps: rol === 'prestador' ? String(datos.codigo_reps) : 'NA',
    rol,
    activo: true,
    sal,
    iteraciones: ITERACIONES,
    hash: derivarClave(clave, sal, ITERACIONES),
    creado: new Date().toISOString(),
  };
  usuarios.push(cuenta);
  guardarUsuarios(usuarios);
  return { usuario: publico(cuenta) };
}

// ---------- Registros ----------

function carpetaRegistros() {
  return subcarpeta(CARPETA_REGISTROS);
}

function leerRegistro(id) {
  if (!PATRON_IDENTIFICADOR.test(id)) return null;
  return leerJson(carpetaRegistros(), `${id}.json`, null);
}

function guardarRegistro(registro) {
  escribirJson(carpetaRegistros(), `${registro.id}.json`, registro);
}

function puedeVer(sesion, registro) {
  return esFuncionario(sesion) || registro.prestador === sesion.usuario;
}

function resumen(registro) {
  return {
    id: registro.id,
    prestador: registro.prestador,
    identificador: registro.identificador,
    estado: registro.estado,
    creado: registro.creado,
    actualizado: registro.actualizado,
    avance: Object.keys(registro.respuestas).length,
  };
}

function listarRegistros(token) {
  const sesion = sesionDe(token);
  const archivos = carpetaRegistros().getFiles();
  const registros = [];
  while (archivos.hasNext()) {
    const registro = JSON.parse(archivos.next().getBlob().getDataAsString());
    if (puedeVer(sesion, registro)) registros.push(resumen(registro));
  }
  return { registros };
}

// Resumen para el personal del programa: cuentas IPS y cuántos registros tiene cada una por estado.
function resumenAdministracion(token) {
  const sesion = sesionDe(token);
  if (!esFuncionario(sesion)) throw error(403, 'Solo el personal del programa ve el resumen.');
  const porPrestador = new Map();
  const archivos = carpetaRegistros().getFiles();
  while (archivos.hasNext()) {
    const registro = JSON.parse(archivos.next().getBlob().getDataAsString());
    const conteo = porPrestador.get(registro.prestador) || { borrador: 0, enviado: 0, revisado: 0, devuelto: 0 };
    conteo[registro.estado] = (conteo[registro.estado] || 0) + 1;
    porPrestador.set(registro.prestador, conteo);
  }
  const cuentas = leerUsuarios().map((usuario) => {
    const conteo = porPrestador.get(usuario.usuario) || { borrador: 0, enviado: 0, revisado: 0, devuelto: 0 };
    return { ...publico(usuario), activo: usuario.activo, creado: usuario.creado, ...conteo };
  });
  return { cuentas };
}

function obtenerRegistro(token, id) {
  const sesion = sesionDe(token);
  const registro = leerRegistro(id);
  if (!registro || !puedeVer(sesion, registro)) throw error(404, 'Registro no encontrado.');
  return registro;
}

function crearRegistro(token, identificador) {
  const sesion = sesionDe(token);
  if (esFuncionario(sesion)) throw error(403, 'Los funcionarios no crean registros.');
  if (!PATRON_IDENTIFICADOR.test(String(identificador || ''))) {
    throw error(400, 'El identificador debe tener 1 a 40 caracteres: letras, números, punto, guion o guion bajo.');
  }
  const id = `${sesion.usuario}-${identificador}`;
  if (leerRegistro(id)) throw error(409, 'Ya existe un registro con ese identificador.');
  const ahora = new Date().toISOString();
  const registro = {
    id,
    prestador: sesion.usuario,
    identificador,
    estado: 'borrador',
    creado: ahora,
    actualizado: ahora,
    historial: [{ estado: 'borrador', fecha: ahora, usuario: sesion.usuario }],
    respuestas: {},
    revision: null,
  };
  guardarRegistro(registro);
  return registro;
}

function guardarRespuestas(token, id, respuestas) {
  const sesion = sesionDe(token);
  const registro = leerRegistro(id);
  if (!registro || registro.prestador !== sesion.usuario) throw error(404, 'Registro no encontrado.');
  if (registro.estado !== 'borrador') throw error(409, 'El registro no admite cambios en su estado actual.');
  const entradas = Object.entries(respuestas || {});
  for (const [campo, valor] of entradas) {
    if (!PATRON_CAMPO.test(campo)) throw error(400, `Campo no válido: ${campo}`);
    if (valor !== null && (typeof valor !== 'string' || valor.length > MAX_TEXTO)) {
      throw error(400, `Valor no válido en ${campo}.`);
    }
  }
  const ahora = new Date().toISOString();
  const anteriores = { ...registro.respuestas };
  for (const [campo, valor] of entradas) {
    if (valor === null || valor === '') delete registro.respuestas[campo];
    else registro.respuestas[campo] = valor;
  }
  registro.respuestas = aplicarFormulas(registro.respuestas);
  registrarCambios(registro, anteriores, sesion.usuario, ahora);
  registro.actualizado = ahora;
  guardarRegistro(registro);
  return registro;
}

// Campos calculados en el servidor a partir de otros campos. Misma lógica que src/formulas.js (Node).
// Si faltan datos o no son coherentes, el campo calculado se elimina.
const TALLA_MIN_M = 0.5;
const TALLA_MAX_M = 2.5;
const MS_POR_HORA = 60 * 60 * 1000;

function redondear1(numero) {
  return Math.round(numero * 10) / 10;
}

function numeroDe(valor) {
  if (typeof valor === 'number') return isFinite(valor) ? valor : null;
  if (typeof valor !== 'string' || valor.trim() === '') return null;
  const numero = Number(valor.replace(',', '.'));
  return isFinite(numero) ? numero : null;
}

function instanteDe(fecha, hora) {
  if (typeof fecha !== 'string' || typeof hora !== 'string') return null;
  const instante = Date.parse(`${fecha}T${hora}:00Z`);
  return isNaN(instante) ? null : instante;
}

// p083 = toma talón (p081 + p082) − nacimiento (p016 + p068), en horas.
function horasDeVidaToma(r) {
  const nacimiento = instanteDe(r.p016, r.p068);
  const toma = instanteDe(r.p081, r.p082);
  if (nacimiento === null || toma === null) return null;
  const horas = (toma - nacimiento) / MS_POR_HORA;
  return horas >= 0 ? redondear1(horas) : null;
}

// p127 = SatO2 preductal (p125) − SatO2 postductal (p126).
function diferenciaSpo2(r) {
  const pre = numeroDe(r.p125);
  const post = numeroDe(r.p126);
  if (pre === null || post === null) return null;
  return redondear1(pre - post);
}

// p195 = peso kg (p193) / talla m² (p194).
function indiceMasaCorporal(r) {
  const peso = numeroDe(r.p193);
  const talla = numeroDe(r.p194);
  if (peso === null || talla === null || talla < TALLA_MIN_M || talla > TALLA_MAX_M) return null;
  return redondear1(peso / (talla * talla));
}

function aplicarFormulas(respuestas) {
  const salida = { ...respuestas };
  const calculos = { p083: horasDeVidaToma, p127: diferenciaSpo2, p195: indiceMasaCorporal };
  for (const campo of Object.keys(calculos)) {
    const valor = calculos[campo](salida);
    if (valor === null) delete salida[campo];
    else salida[campo] = valor;
  }
  return salida;
}

// Auditoría: cada cambio de respuesta queda registrado con usuario, fecha, valor anterior y nuevo.
function registrarCambios(registro, anteriores, usuario, fecha) {
  const campos = new Set([...Object.keys(anteriores), ...Object.keys(registro.respuestas)]);
  const cambios = [];
  for (const campo of campos) {
    const antes = anteriores[campo] === undefined ? null : anteriores[campo];
    const despues = registro.respuestas[campo] === undefined ? null : registro.respuestas[campo];
    if (antes !== despues) cambios.push({ fecha, usuario, campo, anterior: antes, nuevo: despues });
  }
  if (cambios.length > 0) registro.auditoria = (registro.auditoria || []).concat(cambios);
}

// Transiciones del prestador: borrador → enviado, y devuelto → borrador (reabrir).
function cambiarEstado(token, id, accion) {
  const sesion = sesionDe(token);
  const registro = leerRegistro(id);
  if (!registro || registro.prestador !== sesion.usuario) throw error(404, 'Registro no encontrado.');
  const ahora = new Date().toISOString();
  if (accion === 'enviar') {
    if (registro.estado !== 'borrador') throw error(409, 'Solo se puede enviar un registro en borrador.');
    if (Object.keys(registro.respuestas).length === 0) throw error(422, 'Responda al menos una pregunta antes de enviar.');
    registro.estado = 'enviado';
  } else {
    if (registro.estado !== 'devuelto') throw error(409, 'Solo se puede reabrir un registro devuelto.');
    registro.estado = 'borrador';
  }
  registro.actualizado = ahora;
  registro.historial.push({ estado: registro.estado, fecha: ahora, usuario: sesion.usuario });
  guardarRegistro(registro);
  return registro;
}

// Transiciones del funcionario: enviado → revisado, o enviado → devuelto (con motivo).
function revisarRegistro(token, id, decision, motivo) {
  const sesion = sesionDe(token);
  if (!esFuncionario(sesion)) throw error(403, 'Solo los funcionarios revisan registros.');
  const registro = leerRegistro(id);
  if (!registro) throw error(404, 'Registro no encontrado.');
  if (registro.estado !== 'enviado') throw error(409, 'Solo se revisa un registro enviado.');
  if (!ESTADOS_REVISION.includes(decision)) throw error(400, 'Decisión no válida.');
  const texto = String(motivo || '').trim();
  if (decision === 'devuelto' && (!texto || texto.length > 500)) {
    throw error(400, 'Indique el motivo de la devolución (máximo 500 caracteres).');
  }
  const ahora = new Date().toISOString();
  registro.estado = decision;
  registro.revision = { por: sesion.usuario, fecha: ahora, decision, motivo: texto };
  registro.actualizado = ahora;
  registro.historial.push({ estado: decision, fecha: ahora, usuario: sesion.usuario });
  guardarRegistro(registro);
  return registro;
}

// Copia de todos los registros en la carpeta respaldos/ (solo funcionarios).
function respaldar(token) {
  const sesion = sesionDe(token);
  if (!esFuncionario(sesion)) throw error(403, 'Solo los funcionarios generan respaldos.');
  const archivos = carpetaRegistros().getFiles();
  const registros = [];
  while (archivos.hasNext()) registros.push(JSON.parse(archivos.next().getBlob().getDataAsString()));
  const nombre = `registros-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  const contenido = JSON.stringify({ generado_por: sesion.usuario, total: registros.length, registros }, null, 2);
  subcarpeta(CARPETA_RESPALDOS).createFile(nombre, contenido, 'application/json');
  return { archivo: nombre, total: registros.length };
}

// Ejecutar una sola vez desde el editor. Crea el superadministrador y la clave de sesión.
function configurarInicial() {
  const propiedades = PropertiesService.getScriptProperties();
  if (!propiedades.getProperty('SECRETO_SESION')) {
    propiedades.setProperty('SECRETO_SESION', Utilities.getUuid() + Utilities.getUuid());
  }
  if (leerUsuarios().length > 0) {
    Logger.log('Ya existen cuentas. No se creó ningún superadministrador.');
    return;
  }
  const clave = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  const sal = Utilities.getUuid().replace(/-/g, '');
  guardarUsuarios([
    {
      usuario: 'superadmin',
      nombre_ips: 'Dusakawi EPSI',
      codigo_reps: 'NA',
      rol: 'superadministrador',
      activo: true,
      sal,
      iteraciones: ITERACIONES,
      hash: derivarClave(clave, sal, ITERACIONES),
      creado: new Date().toISOString(),
    },
  ]);
  Logger.log(`Superadministrador creado. Usuario: superadmin · Clave: ${clave} (guárdela ahora; no se mostrará de nuevo).`);
}

