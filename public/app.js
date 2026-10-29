'use strict';

// Cliente del cuestionario. Todo el contenido proveniente del servidor se inserta con textContent (sin innerHTML).

const RETRASO_GUARDADO_MS = 700;

const estado = {
  prestador: null,
  esquema: null,
  registro: null,
  pendientes: {},
  temporizador: null,
};

const $ = (id) => document.getElementById(id);

function mostrarVista(nombre) {
  for (const vista of ['vista-login', 'vista-lista', 'vista-admin', 'vista-registro']) {
    $(vista).hidden = vista !== nombre;
  }
  $('boton-salir').hidden = !estado.prestador;
}

async function api(metodo, ruta, cuerpo) {
  const opciones = { method: metodo, credentials: 'same-origin', headers: {} };
  // El servidor exige JSON en toda petición que no sea GET, incluso sin datos.
  if (metodo !== 'GET') {
    opciones.headers['Content-Type'] = 'application/json';
    opciones.body = JSON.stringify(cuerpo ?? {});
  }
  const respuesta = await fetch(ruta, opciones);
  const datos = await respuesta.json().catch(() => ({}));
  if (respuesta.status === 401 && ruta !== '/api/sesion') {
    estado.prestador = null;
    mostrarLogin('Su sesión expiró. Ingrese de nuevo.');
    throw new Error('sesion-expirada');
  }
  if (!respuesta.ok) {
    const error = new Error(datos.error || 'Error de comunicación con el servidor.');
    error.estado = respuesta.status;
    error.detalle = datos.detalle;
    throw error;
  }
  return datos;
}

function mostrarLogin(mensaje = '') {
  $('login-error').textContent = mensaje;
  $('info-prestador').textContent = '';
  mostrarVista('vista-login');
  $('login-usuario').focus();
}

async function mostrarLista() {
  if (estado.prestador.rol === 'administrador') return mostrarListaAdmin();
  mostrarVista('vista-lista');
  $('info-prestador').textContent = `· ${estado.prestador.nombre_ips} (REPS ${estado.prestador.codigo_reps})`;
  $('lista-error').textContent = '';
  const { registros } = await api('GET', '/api/registros');
  const lista = $('lista-registros');
  lista.replaceChildren();
  $('lista-vacia').hidden = registros.length > 0;
  for (const registro of registros) {
    const elemento = document.createElement('li');
    const texto = document.createElement('span');
    const nombre = document.createElement('strong');
    nombre.textContent = registro.identificador;
    const detalle = document.createElement('span');
    detalle.className = 'sutil';
    detalle.textContent = ` · ${registro.estado === 'enviado' ? 'Enviado' : 'Borrador'} · actualizado ${formatearFecha(registro.actualizado)}`;
    texto.append(nombre, detalle);
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'secundario';
    boton.textContent = 'Abrir';
    boton.addEventListener('click', () => abrirRegistro(registro.id));
    elemento.append(texto, boton);
    lista.append(elemento);
  }
}

// Vista de administrador: todos los registros de todos los prestadores, solo lectura.
async function mostrarListaAdmin() {
  mostrarVista('vista-admin');
  $('info-prestador').textContent = '· Administrador';
  $('admin-error').textContent = '';
  try {
    const { registros } = await api('GET', '/api/admin/registros');
    const lista = $('lista-admin');
    lista.replaceChildren();
    $('admin-vacia').hidden = registros.length > 0;
    const enviados = registros.filter((r) => r.estado === 'enviado').length;
    const prestadores = new Set(registros.map((r) => r.prestador.usuario)).size;
    $('resumen-admin').textContent = `${registros.length} registros · ${enviados} enviados · ${registros.length - enviados} en borrador · ${prestadores} prestadores`;
    for (const registro of registros) {
      const elemento = document.createElement('li');
      const texto = document.createElement('span');
      const nombre = document.createElement('strong');
      nombre.textContent = registro.identificador;
      const detalle = document.createElement('span');
      detalle.className = 'sutil';
      detalle.textContent = ` · ${registro.prestador.nombre_ips} · ${registro.estado === 'enviado' ? 'Enviado' : 'Borrador'} · avance ${registro.avance}% · actualizado ${formatearFecha(registro.actualizado)}`;
      texto.append(nombre, detalle);
      const boton = document.createElement('button');
      boton.type = 'button';
      boton.className = 'secundario';
      boton.textContent = 'Ver';
      boton.addEventListener('click', () => abrirRegistroAdmin(registro.id));
      elemento.append(texto, boton);
      lista.append(elemento);
    }
  } catch (error) {
    if (error.message !== 'sesion-expirada') $('admin-error').textContent = error.message;
  }
}

async function abrirRegistroAdmin(id) {
  $('admin-error').textContent = '';
  try {
    const [esquema, registro] = await Promise.all([
      estado.esquema ? Promise.resolve(estado.esquema) : api('GET', '/api/esquema'),
      api('GET', `/api/admin/registros/${id}`),
    ]);
    estado.esquema = esquema;
    estado.registro = registro;
    estado.pendientes = {};
    pintarCabecera();
    renderizarRegistro(true);
    mostrarVista('vista-registro');
    $('estado-guardado').textContent = 'Solo lectura';
    $('buscador').value = '';
  } catch (error) {
    if (error.message !== 'sesion-expirada') $('admin-error').textContent = error.message;
  }
}

function formatearFecha(iso) {
  return new Date(iso).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
}

function crearControl(campo, valor) {
  let control;
  if (campo.tipo === 'seleccion' || campo.tipo === 'si_no') {
    control = document.createElement('select');
    const vacio = new Option('— Seleccione —', '');
    control.append(vacio);
    for (const opcion of campo.opciones) control.append(new Option(opcion, opcion));
  } else if (campo.tipo === 'area') {
    control = document.createElement('textarea');
    control.maxLength = 4000;
  } else {
    control = document.createElement('input');
    const tipos = { numero: 'number', fecha: 'date', hora: 'time' };
    control.type = tipos[campo.tipo] || 'text';
    if (campo.tipo === 'numero') control.step = 'any';
    if (campo.tipo === 'texto') control.maxLength = 500;
  }
  control.id = campo.id;
  control.name = campo.id;
  if (valor !== undefined && valor !== null) control.value = valor;
  return control;
}

function crearCampo(campo, valor, solo) {
  const contenedor = document.createElement('div');
  contenedor.className = 'campo';
  contenedor.dataset.buscar = `${campo.etiqueta} ${campo.subseccion}`.toLowerCase();
  const etiqueta = document.createElement('label');
  etiqueta.htmlFor = campo.id;
  etiqueta.textContent = campo.etiqueta;
  const control = crearControl(campo, valor);
  control.disabled = solo;
  etiqueta.append(control);
  const error = document.createElement('span');
  error.className = 'mensaje-error';
  error.id = `error-${campo.id}`;
  contenedor.append(etiqueta, error);
  if (solo) contenedor.classList.add('solo-lectura');
  const evento = campo.tipo === 'texto' || campo.tipo === 'area' || campo.tipo === 'numero' ? 'input' : 'change';
  control.addEventListener(evento, () => registrarCambio(campo, control));
  return contenedor;
}

function renderizarRegistro(solo) {
  const contenedor = $('contenedor-secciones');
  contenedor.replaceChildren();
  const porSeccion = new Map(estado.esquema.secciones.map((s) => [s.id, new Map()]));
  for (const campo of estado.esquema.campos) {
    const subsecciones = porSeccion.get(campo.seccion);
    if (!subsecciones.has(campo.subseccion)) subsecciones.set(campo.subseccion, []);
    subsecciones.get(campo.subseccion).push(campo);
  }
  for (const seccion of estado.esquema.secciones) {
    const detalles = document.createElement('details');
    detalles.className = 'seccion';
    detalles.dataset.seccion = seccion.id;
    const resumen = document.createElement('summary');
    resumen.textContent = seccion.titulo;
    detalles.append(resumen);
    for (const [subseccion, campos] of porSeccion.get(seccion.id)) {
      const bloque = document.createElement('div');
      bloque.className = 'subseccion';
      const titulo = document.createElement('h3');
      titulo.textContent = subseccion;
      const cuadricula = document.createElement('div');
      cuadricula.className = 'cuadricula';
      for (const campo of campos) {
        cuadricula.append(crearCampo(campo, estado.registro.respuestas[campo.id], solo));
      }
      bloque.append(titulo, cuadricula);
      detalles.append(bloque);
    }
    contenedor.append(detalles);
  }
}

async function abrirRegistro(id) {
  $('registro-error').textContent = '';
  try {
    const [esquema, registro] = await Promise.all([
      estado.esquema ? Promise.resolve(estado.esquema) : api('GET', '/api/esquema'),
      api('GET', `/api/registros/${id}`),
    ]);
    estado.esquema = esquema;
    estado.registro = registro;
    estado.pendientes = {};
    pintarCabecera();
    renderizarRegistro(registro.estado === 'enviado');
    mostrarVista('vista-registro');
    $('estado-guardado').textContent = '';
    $('buscador').value = '';
  } catch (error) {
    if (error.message !== 'sesion-expirada') $('lista-error').textContent = error.message;
  }
}

function pintarCabecera() {
  const { registro } = estado;
  const esAdministrador = estado.prestador.rol === 'administrador';
  $('titulo-registro').textContent = esAdministrador
    ? `Registro ${registro.identificador} · ${registro.prestador.nombre_ips}`
    : `Registro ${registro.identificador}`;
  $('estado-registro').textContent = registro.estado === 'enviado' ? 'Enviado' : 'Borrador';
  $('avance-registro').textContent = String(registro.avance);
  const enviado = registro.estado === 'enviado';
  // El administrador solo consulta: no ve acciones de edición ni de envío.
  $('boton-enviar').hidden = esAdministrador || enviado;
  $('boton-guardar').hidden = esAdministrador || enviado;
  $('boton-prueba').hidden = esAdministrador || enviado;
  $('boton-hoja').hidden = esAdministrador || !estado.esquema.hojaConectada;
}

// Escribe el registro en la hoja de Google: la primera vez agrega la fila y después la sobrescribe.
async function guardarEnHoja() {
  await guardarPendientes();
  $('registro-error').textContent = '';
  $('boton-hoja').disabled = true;
  try {
    const resultado = await api('POST', `/api/registros/${estado.registro.id}`);
    estado.registro.fila_hoja = resultado.fila_hoja;
    estado.registro.sincronizado_en = resultado.sincronizado_en;
    $('estado-guardado').textContent = `Guardado en la hoja (fila ${resultado.fila_hoja})`;
  } catch (error) {
    if (error.message !== 'sesion-expirada') $('registro-error').textContent = error.message;
  } finally {
    $('boton-hoja').disabled = false;
  }
}

function registrarCambio(campo, control) {
  const valor = control.value === '' ? null : control.value;
  estado.pendientes[campo.id] = valor;
  $(`error-${campo.id}`).textContent = '';
  control.closest('.campo').classList.remove('con-error');
  $('estado-guardado').textContent = 'Cambios sin guardar…';
  clearTimeout(estado.temporizador);
  estado.temporizador = setTimeout(guardarPendientes, RETRASO_GUARDADO_MS);
}

async function guardarPendientes() {
  clearTimeout(estado.temporizador);
  const cambios = estado.pendientes;
  if (Object.keys(cambios).length === 0) return;
  estado.pendientes = {};
  $('estado-guardado').textContent = 'Guardando…';
  try {
    const resultado = await api('PUT', `/api/registros/${estado.registro.id}`, { respuestas: cambios });
    estado.registro.respuestas = resultado.respuestas;
    estado.registro.avance = resultado.avance;
    $('avance-registro').textContent = String(resultado.avance);
    marcarErrores(resultado.errores);
    const hora = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
    $('estado-guardado').textContent = Object.keys(resultado.errores).length
      ? 'Guardado con campos por corregir'
      : `Guardado ${hora}`;
  } catch (error) {
    if (error.message === 'sesion-expirada') return;
    estado.pendientes = { ...cambios, ...estado.pendientes };
    $('estado-guardado').textContent = 'No se pudo guardar. Reintentando al editar o con «Guardar ahora».';
    $('registro-error').textContent = error.message;
  }
}

function marcarErrores(errores) {
  for (const campo of estado.esquema.campos) {
    const mensaje = errores[campo.id];
    const contenedor = $(campo.id)?.closest('.campo');
    if (!contenedor) continue;
    $(`error-${campo.id}`).textContent = mensaje || '';
    contenedor.classList.toggle('con-error', Boolean(mensaje));
  }
}

function filtrarPreguntas(texto) {
  const termino = texto.trim().toLowerCase();
  for (const detalles of document.querySelectorAll('#contenedor-secciones .seccion')) {
    let visibles = 0;
    for (const bloque of detalles.querySelectorAll('.subseccion')) {
      let visiblesBloque = 0;
      for (const campo of bloque.querySelectorAll('.campo')) {
        const coincide = !termino || campo.dataset.buscar.includes(termino);
        campo.classList.toggle('oculto', !coincide);
        if (coincide) visiblesBloque += 1;
      }
      bloque.classList.toggle('oculto', visiblesBloque === 0);
      visibles += visiblesBloque;
    }
    detalles.classList.toggle('oculto', visibles === 0);
    if (termino) detalles.open = visibles > 0;
  }
}

async function enviarRegistro() {
  if (!confirm('Al enviar, el registro quedará bloqueado para edición. ¿Desea continuar?')) return;
  await guardarPendientes();
  $('registro-error').textContent = '';
  try {
    const actualizado = await api('POST', `/api/registros/${estado.registro.id}/enviar`);
    estado.registro = { ...estado.registro, ...actualizado };
    pintarCabecera();
    renderizarRegistro(true);
    $('estado-guardado').textContent = 'Registro enviado';
    if (actualizado.hoja?.error) {
      $('registro-error').textContent = `Enviado, pero no se copió a la hoja: ${actualizado.hoja.error}. Use «Guardar en la hoja» para reintentar.`;
    }
  } catch (error) {
    if (error.message !== 'sesion-expirada') $('registro-error').textContent = error.message;
  }
}

// Valor de prueba según el tipo de pregunta. Solo para probar el flujo: no usar con datos reales.
function valorDePrueba(campo) {
  if (/sexo/i.test(campo.etiqueta)) {
    if (campo.opciones) return campo.opciones.includes('F') ? 'F' : campo.opciones[0];
    return 'Femenino';
  }
  if (campo.tipo === 'seleccion' || campo.tipo === 'si_no') return campo.opciones?.find(Boolean) ?? '';
  if (campo.tipo === 'fecha') return new Date().toISOString().slice(0, 10);
  if (campo.tipo === 'hora') return '12:00';
  if (campo.tipo === 'numero') return '1';
  return 'PRUEBA';
}

function llenarDatosDePrueba() {
  if (!confirm('Esto reemplazará las respuestas actuales con datos de prueba. ¿Continuar?')) return;
  for (const campo of estado.esquema.campos) {
    const control = $(campo.id);
    if (!control) continue;
    control.value = valorDePrueba(campo);
    registrarCambio(campo, control);
  }
}

async function iniciarSesion(evento) {
  evento.preventDefault();
  $('login-error').textContent = '';
  try {
    const { prestador } = await api('POST', '/api/sesion', {
      perfil: $('login-perfil').value,
      usuario: $('login-usuario').value.trim(),
      clave: $('login-clave').value,
    });
    estado.prestador = prestador;
    $('login-clave').value = '';
    await mostrarLista();
  } catch (error) {
    $('login-error').textContent = error.message;
  }
}

async function cerrarSesion() {
  await guardarPendientes();
  await api('DELETE', '/api/sesion').catch(() => {});
  estado.prestador = null;
  estado.registro = null;
  mostrarLogin('Sesión cerrada.');
}

const DESCRIPCIONES_PERFIL = {
  prestador: 'Diligencie los registros de sus recién nacidos y envíelos al programa.',
  administrador: 'Consulte los registros de todos los prestadores (solo lectura).',
};

// Pestañas Prestadores / Funcionarios: cambian el perfil que se envía al ingresar.
function elegirPerfil(perfil) {
  $('login-perfil').value = perfil;
  for (const pestana of document.querySelectorAll('.pestana')) {
    const activa = pestana.dataset.perfil === perfil;
    pestana.classList.toggle('activa', activa);
    pestana.setAttribute('aria-selected', String(activa));
  }
  $('descripcion-perfil').textContent = DESCRIPCIONES_PERFIL[perfil];
  $('login-error').textContent = '';
}

// Alterna entre el ingreso y el formulario de alta de prestadores.
function mostrarRegistro(mostrar) {
  $('pestanas-acceso').hidden = mostrar;
  $('formulario-login').hidden = mostrar;
  $('zona-registro-enlace').hidden = mostrar;
  $('formulario-registro').hidden = !mostrar;
  $('registro-error').textContent = '';
}

async function crearCuenta(evento) {
  evento.preventDefault();
  $('registro-error').textContent = '';
  try {
    const { usuario } = await api('POST', '/api/registro', {
      usuario: $('registro-usuario').value.trim(),
      nombreIps: $('registro-ips').value.trim(),
      codigoReps: $('registro-reps').value.trim(),
      clave: $('registro-clave').value,
    });
    $('formulario-registro').reset();
    mostrarRegistro(false);
    elegirPerfil('prestador');
    $('login-usuario').value = usuario;
    $('login-error').textContent = `Cuenta ${usuario} creada. Ingrese con su clave.`;
    $('login-clave').focus();
  } catch (error) {
    if (error.message !== 'sesion-expirada') $('registro-error').textContent = error.message;
  }
}

async function iniciar() {
  for (const pestana of document.querySelectorAll('.pestana')) {
    pestana.addEventListener('click', () => elegirPerfil(pestana.dataset.perfil));
  }
  $('boton-mostrar-registro').addEventListener('click', () => mostrarRegistro(true));
  $('boton-volver-ingreso').addEventListener('click', () => mostrarRegistro(false));
  $('formulario-registro').addEventListener('submit', crearCuenta);
  $('formulario-login').addEventListener('submit', iniciarSesion);
  $('boton-salir').addEventListener('click', cerrarSesion);
  $('boton-guardar').addEventListener('click', guardarPendientes);
  $('boton-hoja').addEventListener('click', guardarEnHoja);
  $('boton-prueba').addEventListener('click', llenarDatosDePrueba);
  $('boton-enviar').addEventListener('click', enviarRegistro);
  $('boton-volver').addEventListener('click', async () => {
    await guardarPendientes();
    if (estado.prestador.rol === 'administrador') return mostrarListaAdmin();
    mostrarLista();
  });
  $('buscador').addEventListener('input', (evento) => filtrarPreguntas(evento.target.value));
  $('formulario-nuevo').addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const identificador = $('nuevo-identificador').value.trim();
    try {
      const registro = await api('POST', '/api/registros', { identificador });
      $('nuevo-identificador').value = '';
      await abrirRegistro(registro.id);
    } catch (error) {
      if (error.message !== 'sesion-expirada') $('lista-error').textContent = error.message;
    }
  });
  window.addEventListener('beforeunload', (evento) => {
    if (Object.keys(estado.pendientes).length > 0) evento.preventDefault();
  });

  try {
    const { prestador } = await api('GET', '/api/sesion');
    estado.prestador = prestador;
    await mostrarLista();
  } catch {
    mostrarLogin();
  }
}

iniciar();
