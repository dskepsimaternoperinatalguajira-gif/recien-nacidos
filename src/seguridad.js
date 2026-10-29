'use strict';

const crypto = require('node:crypto');

const PARAMETROS_SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const VENTANA_INTENTOS_MS = 15 * 60 * 1000;
const MAX_INTENTOS = 5;

// Genera una contraseña aleatoria legible de 16 caracteres (sin ambigüedades visuales).
function generarClave() {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(16);
  return Array.from(bytes, (b) => alfabeto[b % alfabeto.length]).join('');
}

function hashClave(clave) {
  const sal = crypto.randomBytes(16);
  const { N, r, p, keylen } = PARAMETROS_SCRYPT;
  const derivada = crypto.scryptSync(clave, sal, keylen, { N, r, p });
  return ['scrypt', N, r, p, sal.toString('base64'), derivada.toString('base64')].join('$');
}

function verificarClave(clave, almacenado) {
  const partes = String(almacenado).split('$');
  if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
  const [, N, r, p, salB64, hashB64] = partes;
  const esperado = Buffer.from(hashB64, 'base64');
  const calculado = crypto.scryptSync(clave, Buffer.from(salB64, 'base64'), esperado.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  return crypto.timingSafeEqual(calculado, esperado);
}

function generarTokenSesion() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Limita los intentos fallidos de inicio de sesión por clave (usuario o IP).
class LimitadorIntentos {
  constructor({ maximo = MAX_INTENTOS, ventanaMs = VENTANA_INTENTOS_MS, ahora = () => Date.now() } = {}) {
    this.maximo = maximo;
    this.ventanaMs = ventanaMs;
    this.ahora = ahora;
    this.registros = new Map();
  }

  bloqueado(clave) {
    const registro = this.#vigente(clave);
    return Boolean(registro && registro.fallos >= this.maximo);
  }

  registrarFallo(clave) {
    const registro = this.#vigente(clave) || { fallos: 0, inicio: this.ahora() };
    registro.fallos += 1;
    this.registros.set(clave, registro);
  }

  limpiar(clave) {
    this.registros.delete(clave);
  }

  #vigente(clave) {
    const registro = this.registros.get(clave);
    if (!registro) return null;
    if (this.ahora() - registro.inicio > this.ventanaMs) {
      this.registros.delete(clave);
      return null;
    }
    return registro;
  }
}

module.exports = {
  generarClave,
  hashClave,
  verificarClave,
  generarTokenSesion,
  hashToken,
  LimitadorIntentos,
};
