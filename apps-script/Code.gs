/**
 * Recibe registros desde el servidor del cuestionario y los escribe en la hoja.
 * Instalar: en la hoja "BASE RECIEN NACIDO" → Extensiones → Apps Script → pegar este código.
 * Luego: Implementar → Nueva implementación → Aplicación web
 *   - Ejecutar como: Yo
 *   - Quién tiene acceso: Cualquier usuario
 * Y en Configuración del proyecto → Propiedades de secuencia de comandos, agregar TOKEN = <clave larga aleatoria>.
 */

const NOMBRE_HOJA = 'Hoja 1';

function doPost(e) {
  const datos = JSON.parse(e.postData.contents);
  const tokenEsperado = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!tokenEsperado || datos.token !== tokenEsperado) {
    return respuesta({ error: 'No autorizado' });
  }
  const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(NOMBRE_HOJA);
  if (!hoja) return respuesta({ error: `No existe la hoja "${NOMBRE_HOJA}"` });

  const valores = [datos.fila];
  if (datos.accion === 'agregar') {
    hoja.appendRow(datos.fila);
    return respuesta({ fila: hoja.getLastRow() });
  }
  if (datos.accion === 'actualizar' && Number.isInteger(datos.numeroFila) && datos.numeroFila >= 2) {
    hoja.getRange(datos.numeroFila, 1, 1, valores[0].length).setValues(valores);
    return respuesta({ fila: datos.numeroFila });
  }
  return respuesta({ error: 'Acción no válida' });
}

function respuesta(objeto) {
  return ContentService.createTextOutput(JSON.stringify(objeto)).setMimeType(ContentService.MimeType.JSON);
}
