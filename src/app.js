'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { hashToken, generarTokenSesion, verificarClave, hashClave, LimitadorIntentos } = require('./seguridad');
const { validarRespuestas, esquemaParaCliente, avance } = require('./esquema');
const { aplicarFormulas } = require('./formulas');
const XLSX = require('xlsx');
const { filaDesde, COLUMNAS_CONTROL } = require('./sheets');

const DURACION_SESION_MS = 8 * 60 * 60 * 1000;
const MAX_CUERPO_BYTES = 512 * 1024;
const PATRON_IDENTIFICADOR = /^[A-Za-z0-9._-]{1,40}$/;
const PERFILES = ['prestador', 'administrador'];
const PATRON_USUARIO = /^[a-z0-9._-]{4,40}$/;
const PATRON_REPS = /^\d{8,12}$/;
const TIPOS_ESTATICOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};
const CABECERAS_SEGURIDAD = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

class ErrorHttp extends Error {
  constructor(estado, mensaje, detalle) {
    super(mensaje);
    this.estado = estado;
    this.detalle = detalle;
  }
}

function enviarJson(res, estado, cuerpo, cabeceras = {}) {
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cabeceras });
  res.end(JSON.stringify(cuerpo));
}

function leerCuerpo(req) {
  return new Promise((resolver, rechazar) => {
    const fragmentos = [];
    let tamanio = 0;
    req.on('data', (fragmento) => {
      tamanio += fragmento.length;
      if (tamanio > MAX_CUERPO_BYTES) {
        rechazar(new ErrorHttp(413, 'El cuerpo de la solicitud es demasiado grande.'));
        req.destroy();
        return;
      }
      fragmentos.push(fragmento);
    });
    req.on('end', () => {
      if (fragmentos.length === 0) return resolver({});
      try {
        resolver(JSON.parse(Buffer.concat(fragmentos).toString('utf8')));
      } catch {
        rechazar(new ErrorHttp(400, 'JSON inválido.'));
      }
    });
    req.on('error', rechazar);
  });
}

function leerCookie(req, nombre) {
  const cookies = String(req.headers.cookie || '').split(';');
  for (const cookie of cookies) {
    const [clave, ...valor] = cookie.trim().split('=');
    if (clave === nombre) return valor.join('=');
  }
  return null;
}

// Protección básica contra CSRF: exige JSON y que el origen (si viene) coincida con el host.
function verificarSolicitudSegura(req) {
  const metodosConCuerpo = ['POST', 'PUT', 'DELETE'];
  if (!metodosConCuerpo.includes(req.method)) return;
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
    throw new ErrorHttp(415, 'Se requiere Content-Type application/json.');
  }
  const origen = req.headers.origin;
  if (origen && !mismoOrigen(origen, req.headers.host)) {
    throw new ErrorHttp(403, 'Origen no permitido.');
  }
}

function mismoOrigen(origen, host) {
  try {
    return new URL(origen).host === host;
  } catch {
    return false;
  }
}

function serializarRegistro(registro, esquema) {
  return {
    id: registro.id,
    identificador: registro.identificador,
    estado: registro.estado,
    creado: registro.creado,
    actualizado: registro.actualizado,
    enviado_en: registro.enviado_en,
    fila_hoja: registro.fila_hoja ?? null,
    sincronizado_en: registro.sincronizado_en ?? null,
    respuestas: registro.respuestas,
    avance: avance(esquema, registro.respuestas),
  };
}

// Vista de administrador: el registro más los datos del prestador que lo diligenció.
function serializarRegistroAdmin(registro, esquema) {
  return {
    ...serializarRegistro(registro, esquema),
    prestador: { usuario: registro.usuario, nombre_ips: registro.nombre_ips, codigo_reps: registro.codigo_reps },
  };
}

function crearApp({
  repositorio,
  esquema,
  directorioPublico,
  cookieSegura = false,
  limitador = new LimitadorIntentos(),
  sincronizador = null,
  permitirRegistro = false,
}) {
  const esquemaCliente = esquemaParaCliente(esquema);
  // Clave ficticia para igualar el tiempo de respuesta cuando el usuario no existe.
  const hashFicticio = hashClave('clave-ficticia-no-utilizada');

  function sesionDe(req) {
    const token = leerCookie(req, 'sid');
    if (!token) return null;
    return repositorio.sesionVigente(hashToken(token));
  }

  function exigirSesion(req) {
    const sesion = sesionDe(req);
    if (!sesion || !sesion.activo) throw new ErrorHttp(401, 'Sesión no válida o expirada.');
    return sesion;
  }

  // Excel con todos los registros: mismas columnas que la hoja de Google (controles + preguntas).
  function exportarExcel(req, res) {
    exigirAdministrador(req);
    const encabezados = [...COLUMNAS_CONTROL, ...esquema.campos.map((c) => `${c.etiqueta} [${c.id}]`)];
    const filas = repositorio.listarTodosRegistros().map((registro) => {
      const prestador = { usuario: registro.usuario, nombre_ips: registro.nombre_ips, codigo_reps: registro.codigo_reps };
      return filaDesde({ esquema, registro, prestador });
    });
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet([encabezados, ...filas]), 'Registros');
    const contenido = XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
    const fecha = new Date().toISOString().slice(0, 10);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="registros-rn-${fecha}.xlsx"`,
      'Content-Length': contenido.length,
      'Cache-Control': 'no-store',
    });
    res.end(contenido);
  }

  function exigirAdministrador(req) {
    const sesion = exigirSesion(req);
    if (sesion.rol !== 'administrador') throw new ErrorHttp(403, 'Solo disponible para administradores.');
    return sesion;
  }

  function obtenerRegistroPropio(req, registroId) {
    const sesion = exigirSesion(req);
    const registro = repositorio.registroDePrestador(registroId, sesion.id);
    if (!registro) throw new ErrorHttp(404, 'Registro no encontrado.');
    return { sesion, registro };
  }

  async function iniciarSesion(req, res) {
    const { usuario, clave, perfil = 'prestador' } = await leerCuerpo(req);
    if (typeof usuario !== 'string' || typeof clave !== 'string' || usuario.length > 100 || clave.length > 200) {
      throw new ErrorHttp(400, 'Usuario o clave inválidos.');
    }
    if (!PERFILES.includes(perfil)) throw new ErrorHttp(400, 'Perfil inválido.');
    const usuarioNormal = usuario.trim().toLowerCase();
    const claveLimite = `u:${usuarioNormal}`;
    if (limitador.bloqueado(claveLimite)) {
      throw new ErrorHttp(429, 'Demasiados intentos fallidos. Intente más tarde.');
    }
    const prestador = repositorio.prestadorPorUsuario(usuarioNormal);
    const claveCorrecta = verificarClave(clave, prestador ? prestador.clave_hash : hashFicticio);
    if (!prestador || !prestador.activo || !claveCorrecta) {
      limitador.registrarFallo(claveLimite);
      throw new ErrorHttp(401, 'Usuario o clave incorrectos.');
    }
    // La clave es correcta pero la cuenta no corresponde a la entrada elegida.
    if (prestador.rol !== perfil) {
      throw new ErrorHttp(401, `Esta cuenta no tiene acceso como ${perfil === 'administrador' ? 'Funcionario' : 'Prestador'}.`);
    }
    limitador.limpiar(claveLimite);
    const token = generarTokenSesion();
    repositorio.crearSesion(hashToken(token), prestador.id, new Date(Date.now() + DURACION_SESION_MS).toISOString());
    const atributos = ['HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${DURACION_SESION_MS / 1000}`];
    if (cookieSegura) atributos.push('Secure');
    enviarJson(res, 200, { prestador: resumenPrestador(prestador) }, { 'Set-Cookie': `sid=${token}; ${atributos.join('; ')}` });
  }

  function cerrarSesion(req, res) {
    const token = leerCookie(req, 'sid');
    if (token) repositorio.borrarSesion(hashToken(token));
    enviarJson(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
  }

  // Alta de prestadores desde la pantalla de ingreso. Solo activa si el servidor lo habilita (PERMITIR_REGISTRO=1).
  async function registrarPrestador(req, res) {
    if (!permitirRegistro) throw new ErrorHttp(403, 'El registro de cuentas no está habilitado.');
    const { usuario, nombreIps, codigoReps, clave } = await leerCuerpo(req);
    const usuarioNormal = typeof usuario === 'string' ? usuario.trim().toLowerCase() : '';
    if (!PATRON_USUARIO.test(usuarioNormal)) {
      throw new ErrorHttp(400, 'Usuario inválido: 4 a 40 caracteres (letras, números, punto, guion o guion bajo).');
    }
    if (typeof nombreIps !== 'string' || nombreIps.trim().length < 3 || nombreIps.length > 120) {
      throw new ErrorHttp(400, 'Indique el nombre de la IPS (entre 3 y 120 caracteres).');
    }
    if (typeof codigoReps !== 'string' || !PATRON_REPS.test(codigoReps.trim())) {
      throw new ErrorHttp(400, 'El código REPS debe tener de 8 a 12 dígitos.');
    }
    if (typeof clave !== 'string' || clave.length < 8 || clave.length > 200) {
      throw new ErrorHttp(400, 'La clave debe tener entre 8 y 200 caracteres.');
    }
    if (repositorio.prestadorPorUsuario(usuarioNormal)) throw new ErrorHttp(409, 'Ese usuario ya existe.');
    repositorio.crearPrestador({
      usuario: usuarioNormal,
      nombreIps: nombreIps.trim(),
      codigoReps: codigoReps.trim(),
      claveHash: hashClave(clave),
    });
    enviarJson(res, 201, { usuario: usuarioNormal });
  }

  async function crearRegistro(req, res) {
    const sesion = exigirSesion(req);
    const { identificador } = await leerCuerpo(req);
    if (typeof identificador !== 'string' || !PATRON_IDENTIFICADOR.test(identificador)) {
      throw new ErrorHttp(400, 'El identificador debe tener 1 a 40 caracteres: letras, números, punto, guion o guion bajo.');
    }
    try {
      const id = repositorio.crearRegistro(sesion.id, identificador);
      const registro = repositorio.registroDePrestador(id, sesion.id);
      enviarJson(res, 201, serializarRegistro(registro, esquema));
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) throw new ErrorHttp(409, 'Ya existe un registro con ese identificador.');
      throw error;
    }
  }

  async function guardarRespuestas(req, res, registroId) {
    const { registro } = obtenerRegistroPropio(req, registroId);
    if (registro.estado === 'enviado') throw new ErrorHttp(409, 'El registro ya fue enviado y no admite cambios.');
    const cuerpo = await leerCuerpo(req);
    const { limpias, errores } = validarRespuestas(esquema, cuerpo.respuestas);
    const combinadas = { ...registro.respuestas };
    for (const [id, valor] of Object.entries(limpias)) {
      if (valor === null) delete combinadas[id];
      else combinadas[id] = valor;
    }
    const actualizadas = aplicarFormulas(combinadas);
    repositorio.guardarRespuestas(registroId, actualizadas);
    enviarJson(res, 200, { respuestas: actualizadas, errores, avance: avance(esquema, actualizadas) });
  }

  async function enviarRegistro(req, res, registroId) {
    const { sesion, registro } = obtenerRegistroPropio(req, registroId);
    if (registro.estado === 'enviado') throw new ErrorHttp(409, 'El registro ya fue enviado.');
    if (Object.keys(registro.respuestas).length === 0) {
      throw new ErrorHttp(422, 'Responda al menos una pregunta antes de enviar.');
    }
    repositorio.marcarEnviado(registroId);
    const actualizado = repositorio.registroDePrestador(registroId, registro.prestador_id);
    let error = null;
    if (sincronizador) {
      try {
        await sincronizarConHoja(actualizado, sesion);
      } catch (fallo) {
        error = fallo.message;
        console.error(`[${new Date().toISOString()}] envío ${registroId} sin copia en la hoja: ${fallo.message}`);
      }
    }
    const actual = repositorio.registroDePrestador(registroId, registro.prestador_id);
    enviarJson(res, 200, { ...serializarRegistro(actual, esquema), hoja: { conectada: Boolean(sincronizador), error } });
  }

  // Escribe el registro en la hoja: agrega la fila la primera vez y luego la sobrescribe.
  async function sincronizarConHoja(registro, sesion) {
    const fila = filaDesde({ esquema, registro, prestador: sesion });
    const numeroFila = registro.fila_hoja
      ? await sincronizador.actualizarFila(fila, registro.fila_hoja)
      : await sincronizador.agregarFila(fila);
    repositorio.marcarSincronizado(registro.id, new Date().toISOString(), numeroFila);
    return numeroFila;
  }

  async function guardarEnHoja(req, res, registroId) {
    if (!sincronizador) throw new ErrorHttp(503, 'La hoja de Google no está configurada en el servidor.');
    const { sesion, registro } = obtenerRegistroPropio(req, registroId);
    if (Object.keys(registro.respuestas).length === 0) {
      throw new ErrorHttp(422, 'Responda al menos una pregunta antes de guardar en la hoja.');
    }
    try {
      const numeroFila = await sincronizarConHoja(registro, sesion);
      enviarJson(res, 200, { fila_hoja: numeroFila, sincronizado_en: new Date().toISOString() });
    } catch (fallo) {
      throw new ErrorHttp(502, `No se pudo guardar en la hoja: ${fallo.message}`);
    }
  }

  async function manejarApi(req, res, url) {
    verificarSolicitudSegura(req);
    const metodo = req.method;

    if (url.pathname === '/api/sesion') {
      if (metodo === 'POST') return iniciarSesion(req, res);
      if (metodo === 'DELETE') return cerrarSesion(req, res);
      if (metodo === 'GET') {
        const sesion = exigirSesion(req);
        return enviarJson(res, 200, { prestador: resumenPrestador(sesion) });
      }
    }

    if (url.pathname === '/api/registro' && metodo === 'POST') return registrarPrestador(req, res);

    if (url.pathname === '/api/esquema' && metodo === 'GET') {
      exigirSesion(req);
      return enviarJson(res, 200, { ...esquemaCliente, hojaConectada: Boolean(sincronizador) });
    }

    // Administradores: solo lectura de los registros de todos los prestadores.
    if (url.pathname === '/api/admin/registros' && metodo === 'GET') {
      exigirAdministrador(req);
      const registros = repositorio.listarTodosRegistros().map((r) => serializarRegistroAdmin(r, esquema));
      return enviarJson(res, 200, { registros });
    }
    if (url.pathname === '/api/admin/exportar.xlsx' && metodo === 'GET') return exportarExcel(req, res);
    const porAdmin = /^\/api\/admin\/registros\/(\d+)$/.exec(url.pathname);
    if (porAdmin && metodo === 'GET') {
      exigirAdministrador(req);
      const registro = repositorio.registroPorId(Number(porAdmin[1]));
      if (!registro) throw new ErrorHttp(404, 'Registro no encontrado.');
      return enviarJson(res, 200, serializarRegistroAdmin(registro, esquema));
    }

    if (url.pathname === '/api/registros') {
      if (metodo === 'GET') {
        const sesion = exigirSesion(req);
        return enviarJson(res, 200, { registros: repositorio.listarRegistros(sesion.id) });
      }
      if (metodo === 'POST') return crearRegistro(req, res);
    }

    const coincidencia = /^\/api\/registros\/(\d+)(\/enviar)?$/.exec(url.pathname);
    // "POST /api/registros/:id" (sin /enviar) guarda o sobrescribe la fila en la hoja.
    if (coincidencia) {
      const registroId = Number(coincidencia[1]);
      if (!coincidencia[2] && metodo === 'GET') {
        const { registro } = obtenerRegistroPropio(req, registroId);
        return enviarJson(res, 200, serializarRegistro(registro, esquema));
      }
      if (!coincidencia[2] && metodo === 'PUT') return guardarRespuestas(req, res, registroId);
      if (coincidencia[2] && metodo === 'POST') return enviarRegistro(req, res, registroId);
      if (!coincidencia[2] && metodo === 'POST') return guardarEnHoja(req, res, registroId);
    }

    throw new ErrorHttp(404, 'Ruta no encontrada.');
  }

  function servirEstatico(req, res, url) {
    let relativo;
    try {
      relativo = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    } catch {
      throw new ErrorHttp(400, 'Ruta inválida.');
    }
    const ruta = path.join(directorioPublico, path.normalize(relativo));
    if (!ruta.startsWith(directorioPublico + path.sep) || !fs.existsSync(ruta)) {
      throw new ErrorHttp(404, 'No encontrado.');
    }
    const tipo = TIPOS_ESTATICOS[path.extname(ruta)];
    if (!tipo) throw new ErrorHttp(404, 'No encontrado.');
    res.writeHead(200, { 'Content-Type': tipo, 'Cache-Control': 'no-cache' });
    fs.createReadStream(ruta).pipe(res);
  }

  return async function manejar(req, res) {
    for (const [cabecera, valor] of Object.entries(CABECERAS_SEGURIDAD)) res.setHeader(cabecera, valor);
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) await manejarApi(req, res, url);
      else if (req.method === 'GET') servirEstatico(req, res, url);
      else throw new ErrorHttp(405, 'Método no permitido.');
    } catch (error) {
      if (error instanceof ErrorHttp) {
        if (!res.headersSent) enviarJson(res, error.estado, { error: error.message, ...(error.detalle ? { detalle: error.detalle } : {}) });
        return;
      }
      console.error(`[${new Date().toISOString()}] ${req.method} ${url.pathname} -> error interno`, error.code || error.name);
      if (!res.headersSent) enviarJson(res, 500, { error: 'Error interno del servidor.' });
    }
  };
}

function resumenPrestador(prestador) {
  return { usuario: prestador.usuario, nombre_ips: prestador.nombre_ips, codigo_reps: prestador.codigo_reps, rol: prestador.rol };
}

module.exports = { crearApp, ErrorHttp };
