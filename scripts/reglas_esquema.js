'use strict';

// Reglas de clasificación del cuestionario unificado.
// Se aplican sobre el encabezado normalizado (sin tildes, en minúscula).
// Las reglas se evalúan en orden: la primera que coincide gana.
// Los patrones son heurísticos y deben validarse con el equipo de PyMS antes de producción.

const SECCIONES = [
  { id: 'identificacion', titulo: 'Identificación del reporte y del prestador' },
  { id: 'madre', titulo: 'Datos de la madre y contacto' },
  { id: 'consentimiento', titulo: 'Consentimiento' },
  { id: 'rn', titulo: 'Datos del recién nacido' },
  { id: 'tamizajes', titulo: 'Tamizajes neonatales (cuatro líneas)' },
  { id: 'atencion', titulo: 'Atención neonatal, vacunación y seguimiento' },
  { id: 'gestacion', titulo: 'Gestación y control prenatal' },
  { id: 'parto', titulo: 'Parto, aborto y puerperio' },
  { id: 'morbilidad', titulo: 'Morbilidad materna extrema y defunción' },
  { id: 'cierre', titulo: 'Gestión del riesgo y cierre del caso' },
];

const H_SEGUIMIENTO = 'seguim_1°_infanc';
const H_NOMINAL = 'Base_Nominal';
const H_BD = 'BD';
const H_PUERPERIO = 'BASE DE PUERPERIO';

const REGLAS_SECCION = [
  // Base de seguimiento de primera infancia
  { hoja: H_SEGUIMIENTO, etiqueta: /^(pais|departamento|municipio|nombre ips)$/, seccion: 'identificacion', subseccion: 'Ubicación del prestador' },
  { hoja: H_SEGUIMIENTO, etiqueta: /clinica o ese/, seccion: 'parto', subseccion: 'Lugar del parto' },
  { hoja: H_SEGUIMIENTO, etiqueta: /madre/, seccion: 'madre', subseccion: 'Datos de la madre' },
  { hoja: H_SEGUIMIENTO, etiqueta: /comportamiento|proxima consulta/, seccion: 'cierre', subseccion: 'Seguimiento en el programa' },
  { hoja: H_SEGUIMIENTO, grupo: /^datos de la madre/, seccion: 'madre', subseccion: 'Datos de la madre' },
  { hoja: H_SEGUIMIENTO, grupo: /^datos generales/, seccion: 'rn', subseccion: 'Datos generales del recién nacido' },
  { hoja: H_SEGUIMIENTO, grupo: /^atencion neonatal/, etiqueta: /tsh|tamizaje|oximetria|resultado/, seccion: 'tamizajes', subseccion: 'Tamizajes neonatales (seguimiento)' },
  { hoja: H_SEGUIMIENTO, grupo: /^atencion neonatal/, seccion: 'rn', subseccion: 'Atención al nacer' },
  { hoja: H_SEGUIMIENTO, grupo: /^consultas de valoracion/, seccion: 'atencion', subseccion: 'Consultas de valoración integral' },
  { hoja: H_SEGUIMIENTO, grupo: /^valoracion/, seccion: 'atencion', subseccion: 'Valoración en salud' },
  { hoja: H_SEGUIMIENTO, grupo: /^antecedentes personales/, seccion: 'atencion', subseccion: 'Antecedentes personales' },
  { hoja: H_SEGUIMIENTO, grupo: /^$/, etiqueta: /^peso$/, seccion: 'atencion', subseccion: 'Valoración en salud' },

  // Registro nominal de tamizaje neonatal (PMS193)
  { hoja: H_NOMINAL, grupo: /^identificacion del reporte/, seccion: 'identificacion', subseccion: 'Identificación del reporte' },
  { hoja: H_NOMINAL, grupo: /^recien nacido/, seccion: 'rn', subseccion: 'Datos del recién nacido' },
  { hoja: H_NOMINAL, grupo: /^madre contacto/, seccion: 'madre', subseccion: 'Madre o contacto' },
  { hoja: H_NOMINAL, grupo: /^consentimiento/, seccion: 'consentimiento', subseccion: 'Consentimiento del sustituto' },
  { hoja: H_NOMINAL, grupo: /^linea 1/, seccion: 'tamizajes', subseccion: 'Línea 1 – Endocrino-metabólico básico' },
  { hoja: H_NOMINAL, grupo: /^linea 2/, seccion: 'tamizajes', subseccion: 'Línea 2 – Auditivo' },
  { hoja: H_NOMINAL, grupo: /^linea 3/, seccion: 'tamizajes', subseccion: 'Línea 3 – Visual' },
  { hoja: H_NOMINAL, grupo: /^linea 4/, seccion: 'tamizajes', subseccion: 'Línea 4 – Cardiopatía congénita compleja' },
  { hoja: H_NOMINAL, grupo: /^cierre/, seccion: 'cierre', subseccion: 'Cierre del registro' },

  // Formato DGR-PMS-FT-79 (hojas BD y BASE DE PUERPERIO)
  { hoja: H_BD, grupo: /^1 datos personales/, seccion: 'madre', subseccion: 'Datos personales de la madre' },
  { hoja: H_BD, grupo: /^2 adecuacion sociocultural/, seccion: 'madre', subseccion: 'Adecuación sociocultural' },
  { hoja: H_BD, grupo: /^3 valoracion inicial/, seccion: 'gestacion', subseccion: 'Valoración inicial del riesgo' },
  { hoja: H_BD, grupo: /^4 actividades basicas/, seccion: 'gestacion', subseccion: 'Actividades básicas de control prenatal' },
  { hoja: H_BD, grupo: /^5 patologias/, seccion: 'gestacion', subseccion: 'Patologías durante la gestación' },
  { hoja: H_BD, grupo: /^6 gestion del riesgo/, seccion: 'cierre', subseccion: 'Gestión del riesgo (equipo departamental)' },
  { hoja: H_BD, grupo: /^7 criterios de morbilidad/, seccion: 'morbilidad', subseccion: 'Criterios de morbilidad materna extrema' },
  { hoja: H_BD, grupo: /^8 aborto/, seccion: 'parto', subseccion: 'Aborto' },
  { hoja: H_BD, grupo: /^9 parto/, seccion: 'parto', subseccion: 'Parto' },
  { hoja: H_BD, grupo: /^10 defuncion/, seccion: 'morbilidad', subseccion: 'Defunción' },
  { hoja: H_BD, grupo: /^12 planificacion/, seccion: 'parto', subseccion: 'Planificación familiar' },

  { hoja: H_PUERPERIO, grupo: /^1 datos personales/, seccion: 'madre', subseccion: 'Datos personales de la madre' },
  { hoja: H_PUERPERIO, grupo: /^2 prestador/, seccion: 'identificacion', subseccion: 'Prestador' },
  { hoja: H_PUERPERIO, grupo: /^3 aborto/, seccion: 'parto', subseccion: 'Aborto' },
  { hoja: H_PUERPERIO, grupo: /^4 parto/, seccion: 'parto', subseccion: 'Parto' },
  { hoja: H_PUERPERIO, grupo: /^planificacion/, seccion: 'parto', subseccion: 'Planificación familiar' },
  { hoja: H_PUERPERIO, grupo: /^post evento obstetrico/, seccion: 'parto', subseccion: 'Post evento obstétrico' },
  { hoja: H_PUERPERIO, grupo: /^6 egreso seguro/, seccion: 'cierre', subseccion: 'Egreso seguro' },

  // Recién nacido dentro del formato DGR (ambas hojas)
  { grupo: /^(11|5) recien nacido/, etiqueta: /tsh|hemoclasificacion|hipotiroidismo|tiempo de lectura|tamizaje|fenilcetonuria|galactosemia|fibrosis|hiperplasia|biotinidasa|hemoglobina|cardiaco|auditivo|visual|hemoclasific/, seccion: 'tamizajes', subseccion: 'Tamizajes del puerperio' },
  { grupo: /^(11|5) recien nacido/, etiqueta: /bcg|hepatitis|uci neonatal/, seccion: 'atencion', subseccion: 'Vacunación y atención al nacer' },
  { grupo: /^(11|5) recien nacido/, seccion: 'rn', subseccion: 'Datos del recién nacido (puerperio)' },
];

// Sustituciones de nombre para unificar preguntas equivalentes de distintos archivos.
const ALIAS_REGLAS = [
  { seccion: 'madre', patron: /^(no de identificacion de la madre|nro identificacion madre|numero documento madre|numero de identificacion madre)$/, nombre: 'Número de identificación de la madre' },
  { seccion: 'madre', patron: /^(tipo documento madre|tipo de documento de identidad de la madre|tipo documento)$/, nombre: 'Tipo de documento de la madre' },
  { seccion: 'rn', patron: /^(tipo documento rn|tipo documento)$/, nombre: 'Tipo de documento del recién nacido' },
  { seccion: 'rn', patron: /^(numero documento rn|nro identificacion)$/, nombre: 'Número de documento del recién nacido' },
  { seccion: 'rn', patron: /^(peso al nacer g|peso al nacer grs|peso al nacer)$/, nombre: 'Peso al nacer (g)' },
  { seccion: 'rn', patron: /^(edad gestacional al nacer|edad gestacional sem)$/, nombre: 'Edad gestacional al nacer (semanas)' },
  { seccion: 'rn', patron: /^(sexo)$/, nombre: 'Sexo del recién nacido' },
];

// Listas de valores cerradas, tomadas de la hoja "Listas" del registro nominal (PMS193).
const LISTAS_POR_ETIQUETA = [
  { patron: /^sexo/, lista: 'SEXO' },
  { patron: /tipo documento/, lista: 'TIPO_DOC' },
  { patron: /lugar de nacimiento/, lista: 'LUGAR_NAC' },
  { patron: /pueblo indigena|pertenencia etnica|pertenecia etnica/, lista: 'PUEBLO' },
  { patron: /tipo de muestra/, lista: 'TIPO_MUESTRA' },
  { patron: /alimentacion al momento/, lista: 'ALIMENTACION' },
  { patron: /resultado.*tsh|resultado tamizaje endocr|^resultado tamizaje$|resultado retamizaje$/, sub: /linea 2|auditivo/, lista: 'RES_AUD' },
  { patron: /^resultado$|resultado retamizaje/, sub: /auditivo/, lista: 'RES_AUD' },
  { patron: /^resultado$|resultado retamizaje/, sub: /visual/, lista: 'RES_VIS' },
  { patron: /resultado tamizaje auditivo/, lista: 'RES_AUD' },
  { patron: /resultado tamizaje visual/, lista: 'RES_VIS' },
  { patron: /resultado.*tsh|^resultado tamizaje$|resultado retamizaje$|resultado tamizaje endocr/, lista: 'RES_TAMIZ' },
  { patron: /patologia con resultado/, lista: 'PATOLOGIA' },
  { patron: /retamizaje indicado/, lista: 'MOTIVO_RETAM' },
  { patron: /resultado confirmatorio/, lista: 'RES_CONF' },
  { patron: /tecnologia/, lista: 'TEC_AUD' },
  { patron: /hallazgo/, lista: 'HALLAZGO_VIS' },
  { patron: /resultado final|tamizaje cardiaco|resultado.*cardiac/, lista: 'RES_CARD' },
  { patron: /^estado (linea|global)/, lista: 'ESTADO' },
  { patron: /barrera/, lista: 'BARRERA' },
];

// Tipo de campo según el texto del encabezado. El orden importa: área de texto primero.
const TIPOS = [
  ['area', /observ|describ|descripcion|otras patologias/],
  ['fecha', /\bfecha\b/],
  ['hora', /^hora\b/],
  ['si_no', /^(ha sido|se identifican|remitid|otras condiciones|embarazo deseado|notificado sivigila|priorizada|mujer cabeza|gestante renuente|inasistente|control tradicional|multiplicidad|uci |cambio a registro civil|informacion en salud|consentimiento sustituto|remision|visita domiciliara|casa de paso|apoyo para transporte|acompanamiento|activacion de red|coordinacion de estrategias|notificacion a la ips|asesoria|apoyo familiar|se concerto)/],
  ['numero', /peso|talla|\bedad\b|semanas|\bsem\b|\bhoras\b|z score|sat ?o2|saturacion|diferencia|repeticiones|\bimc\b|indice de masa|\bdias\b|gestacion|\bgrs\b|\bgramos\b|\(g\)|\(metros\)|centimetros|kilogramos|\bcm\b|%/],
];

// Campos cuyo valor se calcula en el servidor a partir de otros campos.
const FORMULAS = [
  { patron: /^indice de masa corporal|^imc$/, formula: 'imc' },
  { patron: /^horas de vida al tomar/, formula: 'horas_vida_toma' },
  { patron: /^diferencia pre post/, formula: 'diferencia_spo2' },
];

const ALIAS = {
  canonizar(etiqueta, seccion) {
    const { normalizar } = require('./normalizar');
    const n = normalizar(etiqueta);
    const regla = ALIAS_REGLAS.find((r) => r.patron.test(n) && (!r.seccion || r.seccion === seccion));
    return regla ? regla.nombre : etiqueta;
  },
};

module.exports = { SECCIONES, REGLAS_SECCION, LISTAS_POR_ETIQUETA, ALIAS, TIPOS, FORMULAS };
