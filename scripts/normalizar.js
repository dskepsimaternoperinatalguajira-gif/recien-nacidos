'use strict';

// Normaliza un texto para comparaciones: sin tildes, en minúscula y solo letras y dígitos separados por espacio.
function normalizar(texto) {
  return String(texto)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

module.exports = { normalizar };
