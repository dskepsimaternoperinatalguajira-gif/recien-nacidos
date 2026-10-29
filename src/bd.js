'use strict';

const { DatabaseSync } = require('node:sqlite');

const ESQUEMA_SQL = `
  CREATE TABLE IF NOT EXISTS prestadores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario TEXT NOT NULL UNIQUE,
    nombre_ips TEXT NOT NULL,
    codigo_reps TEXT NOT NULL,
    clave_hash TEXT NOT NULL,
    activo INTEGER NOT NULL DEFAULT 1,
    rol TEXT NOT NULL DEFAULT 'prestador',
    creado TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS registros (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prestador_id INTEGER NOT NULL REFERENCES prestadores(id),
    identificador TEXT NOT NULL,
    respuestas TEXT NOT NULL DEFAULT '{}',
    estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'enviado')),
    creado TEXT NOT NULL,
    actualizado TEXT NOT NULL,
    enviado_en TEXT,
    UNIQUE (prestador_id, identificador)
  );

  CREATE TABLE IF NOT EXISTS sesiones (
    token_hash TEXT PRIMARY KEY,
    prestador_id INTEGER NOT NULL REFERENCES prestadores(id),
    expira TEXT NOT NULL
  );
`;

function abrirBaseDeDatos(ruta) {
  const db = new DatabaseSync(ruta);
  db.exec('PRAGMA foreign_keys = ON;');
  if (ruta !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(ESQUEMA_SQL);
  // Migración: bases creadas antes de la sincronización con Google Sheets.
  const columnas = db.prepare('PRAGMA table_info(registros)').all().map((c) => c.name);
  if (!columnas.includes('sincronizado_en')) db.exec('ALTER TABLE registros ADD COLUMN sincronizado_en TEXT');
  if (!columnas.includes('fila_hoja')) db.exec('ALTER TABLE registros ADD COLUMN fila_hoja INTEGER');
  // Migración: bases creadas antes de los perfiles de administrador.
  const columnasPrestadores = db.prepare('PRAGMA table_info(prestadores)').all().map((c) => c.name);
  if (!columnasPrestadores.includes('rol')) db.exec("ALTER TABLE prestadores ADD COLUMN rol TEXT NOT NULL DEFAULT 'prestador'");
  return db;
}

// Repositorio: todas las consultas parametrizadas para evitar inyección SQL.
function crearRepositorio(db) {
  const ahora = () => new Date().toISOString();

  const sentencias = {
    prestadorPorUsuario: db.prepare('SELECT * FROM prestadores WHERE usuario = ?'),
    insertarPrestador: db.prepare(
      'INSERT INTO prestadores (usuario, nombre_ips, codigo_reps, clave_hash, creado, rol) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    insertarSesion: db.prepare('INSERT INTO sesiones (token_hash, prestador_id, expira) VALUES (?, ?, ?)'),
    sesionVigente: db.prepare(
      `SELECT p.id, p.usuario, p.nombre_ips, p.codigo_reps, p.activo, p.rol, s.expira
       FROM sesiones s JOIN prestadores p ON p.id = s.prestador_id
       WHERE s.token_hash = ?`,
    ),
    borrarSesion: db.prepare('DELETE FROM sesiones WHERE token_hash = ?'),
    borrarSesionesExpiradas: db.prepare('DELETE FROM sesiones WHERE expira < ?'),
    listarRegistros: db.prepare(
      'SELECT id, identificador, estado, creado, actualizado, enviado_en FROM registros WHERE prestador_id = ? ORDER BY actualizado DESC',
    ),
    insertarRegistro: db.prepare(
      'INSERT INTO registros (prestador_id, identificador, creado, actualizado) VALUES (?, ?, ?, ?)',
    ),
    registroDePrestador: db.prepare('SELECT * FROM registros WHERE id = ? AND prestador_id = ?'),
    actualizarRespuestas: db.prepare('UPDATE registros SET respuestas = ?, actualizado = ? WHERE id = ?'),
    marcarEnviado: db.prepare(
      "UPDATE registros SET estado = 'enviado', enviado_en = ?, actualizado = ? WHERE id = ?",
    ),
    marcarSincronizado: db.prepare('UPDATE registros SET sincronizado_en = ?, fila_hoja = ? WHERE id = ?'),
    listarTodosRegistros: db.prepare(
      `SELECT r.*, p.usuario, p.nombre_ips, p.codigo_reps
       FROM registros r JOIN prestadores p ON p.id = r.prestador_id
       ORDER BY r.actualizado DESC`,
    ),
    registroPorId: db.prepare(
      `SELECT r.*, p.usuario, p.nombre_ips, p.codigo_reps
       FROM registros r JOIN prestadores p ON p.id = r.prestador_id
       WHERE r.id = ?`,
    ),
  };

  const conRespuestas = (fila) => ({ ...fila, respuestas: JSON.parse(fila.respuestas) });

  return {
    prestadorPorUsuario: (usuario) => sentencias.prestadorPorUsuario.get(usuario) ?? null,

    crearPrestador({ usuario, nombreIps, codigoReps, claveHash, rol = 'prestador' }) {
      const info = sentencias.insertarPrestador.run(usuario, nombreIps, codigoReps, claveHash, ahora(), rol);
      return Number(info.lastInsertRowid);
    },

    // Solo para administradores: todos los registros de todos los prestadores (lectura).
    listarTodosRegistros: () => sentencias.listarTodosRegistros.all().map(conRespuestas),

    registroPorId(registroId) {
      const fila = sentencias.registroPorId.get(registroId);
      return fila ? conRespuestas(fila) : null;
    },

    crearSesion(tokenHash, prestadorId, expira) {
      sentencias.borrarSesionesExpiradas.run(ahora());
      sentencias.insertarSesion.run(tokenHash, prestadorId, expira);
    },

    sesionVigente(tokenHash) {
      const sesion = sentencias.sesionVigente.get(tokenHash);
      if (!sesion || sesion.expira < ahora()) return null;
      return sesion;
    },

    borrarSesion: (tokenHash) => sentencias.borrarSesion.run(tokenHash),

    listarRegistros: (prestadorId) => sentencias.listarRegistros.all(prestadorId),

    crearRegistro(prestadorId, identificador) {
      const marca = ahora();
      const info = sentencias.insertarRegistro.run(prestadorId, identificador, marca, marca);
      return Number(info.lastInsertRowid);
    },

    registroDePrestador(registroId, prestadorId) {
      const fila = sentencias.registroDePrestador.get(registroId, prestadorId);
      if (!fila) return null;
      return { ...fila, respuestas: JSON.parse(fila.respuestas) };
    },

    guardarRespuestas(registroId, respuestas) {
      sentencias.actualizarRespuestas.run(JSON.stringify(respuestas), ahora(), registroId);
    },

    marcarEnviado(registroId) {
      const marca = ahora();
      sentencias.marcarEnviado.run(marca, marca, registroId);
    },

    marcarSincronizado(registroId, marca, numeroFila) {
      sentencias.marcarSincronizado.run(marca, numeroFila, registroId);
    },
  };
}

module.exports = { abrirBaseDeDatos, crearRepositorio };
