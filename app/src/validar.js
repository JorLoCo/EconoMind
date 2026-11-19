// Validación de todo lo que llega desde la interfaz antes de tocar la base de datos.
// Si algo no cumple, se lanza un error y la operación no se ejecuta.
const { FRECUENCIAS } = require('./fechas');

const TIPOS_CUENTA = ['Bancaria', 'Efectivo', 'Tarjeta de crédito', 'Ahorro', 'Otra'];
const TIPOS_TRANSACCION = ['Gasto', 'Ingreso'];
const CATEGORIAS = [
    'Comida', 'Transporte', 'Vivienda', 'Servicios', 'Salud', 'Entretenimiento',
    'Compras', 'Educación', 'Sueldo', 'Otros',
];
// Paleta fija para identificar cuentas y subcuentas de un vistazo (p. ej. en el selector de
// Transferir, donde antes solo se distinguían por nombre). Validada para daltonismo y contraste.
const COLORES_SUBCUENTA = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7', '#e34948'];
const MONTO_MAXIMO = 1e12;
const MAX_IMPORTAR = 20000;

class ErrorValidacion extends Error {}

function falla(msg) {
    throw new ErrorValidacion(msg);
}

function objeto(v) {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) falla('Datos inválidos.');
    return v;
}

function id(v, campo = 'id') {
    if (!Number.isSafeInteger(v) || v <= 0) falla(`Identificador de ${campo.toLowerCase()} inválido.`);
    return v;
}

// Como id(), pero permite "sin elegir" (null/undefined/''), para relaciones opcionales (p. ej. el
// presupuesto de una transacción o de un recurrente).
function idOpcional(v, campo) {
    if (v === null || v === undefined || v === '') return null;
    return id(v, campo);
}

function textoOpcional(v, campo, max = 100) {
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) return '';
    return texto(v, campo, max);
}

function texto(v, campo, max = 100) {
    if (typeof v !== 'string') falla(`${campo} inválido.`);
    const limpio = v.trim();
    if (!limpio) falla(`${campo} no puede estar vacío.`);
    if (limpio.length > max) falla(`${campo} no puede tener más de ${max} caracteres.`);
    return limpio;
}

// Redondea a centavos igual para positivos y negativos. EPSILON compensa que 1.005 * 100 dé 100.4999…;
// un monto que ya tiene 2 decimales no cambia. "|| 0" evita guardar -0.
const aCentavos = (v) => (Math.sign(v) * Math.round(Math.abs(v) * 100 * (1 + Number.EPSILON))) / 100 || 0;

// conSigno: permite negativos (p. ej. saldo inicial de una tarjeta de crédito, o un retiro de una meta)
function monto(v, campo, { permitirCero = false, conSigno = false } = {}) {
    if (typeof v !== 'number' || !Number.isFinite(v)) falla(`${campo} debe ser un número.`);
    if (!conSigno && v < 0) falla(`${campo} debe ser mayor a 0.`);
    if (Math.abs(v) > MONTO_MAXIMO) falla(`${campo} es demasiado grande.`);
    const redondeado = aCentavos(v);
    if (!permitirCero && redondeado === 0) falla(`${campo} no puede ser 0.`);
    return redondeado;
}

function fecha(v, campo, { opcional = false } = {}) {
    if (opcional && (v === '' || v === null || v === undefined)) return null;
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) falla(`${campo} inválida.`);
    const d = new Date(v + 'T00:00:00Z');
    if (isNaN(d) || d.toISOString().slice(0, 10) !== v) falla(`${campo} inválida.`);
    return v;
}

function opcion(v, campo, opciones) {
    if (!opciones.includes(v)) falla(`${campo}: opción no válida.`);
    return v;
}

const sinArgumento = () => undefined;

// Reglas por canal IPC: reciben lo que manda la interfaz y devuelven el argumento limpio.
// Todo canal expuesto en db.js necesita su regla (main.js no arranca si falta alguna).
const reglas = {
    'cuentas:listar': sinArgumento,
    'cuentas:agregar': (a) => cuenta(a),
    'cuentas:editar': (a) => ({ id_cuenta: id(objeto(a).id_cuenta, 'Cuenta'), ...cuenta(a) }),
    'cuentas:eliminar': (a) => id(a, 'Cuenta'),

    'subcuentas:listar': (a) => id(a, 'Cuenta'),
    'subcuentas:todos': sinArgumento,
    // apartar: cuánto pasar desde la parte general al crearla (0 o sin indicar = nada)
    'subcuentas:agregar': (a) => ({
        id_cuenta: id(objeto(a).id_cuenta, 'Cuenta'),
        ...subcuenta(a),
        apartar: monto(a.apartar ?? 0, 'El monto a apartar', { permitirCero: true }),
    }),
    'subcuentas:editar': (a) => ({ id_subcuenta: id(objeto(a).id_subcuenta, 'Subcuenta'), ...subcuenta(a) }),
    'subcuentas:eliminar': (a) => id(a, 'Subcuenta'),

    'transferencias:listar': (a) => id(a, 'Subcuenta'),
    'transferencias:agregar': (a) => transferencia(a),
    'transferencias:editar': (a) => ({ id_transferencia: id(objeto(a).id_transferencia, 'Transferencia'), ...transferencia(a) }),
    'transferencias:eliminar': (a) => id(a, 'Transferencia'),

    'presupuestos:listar': (a) => id(a, 'Subcuenta'),
    'presupuestos:todos': sinArgumento,
    'presupuestos:agregar': (a) => ({ id_subcuenta: id(objeto(a).id_subcuenta, 'Subcuenta'), ...presupuesto(a) }),
    'presupuestos:editar': (a) => ({ id_presupuesto: id(objeto(a).id_presupuesto, 'Presupuesto'), ...presupuesto(a) }),
    'presupuestos:eliminar': (a) => id(a, 'Presupuesto'),

    'transacciones:listar': (a) => {
        objeto(a);
        return {
            id_subcuenta: id(a.id_subcuenta, 'Subcuenta'),
            id_presupuesto: idOpcional(a.id_presupuesto, 'Presupuesto'),
        };
    },
    'transacciones:agregar': (a) => ({
        id_subcuenta: id(objeto(a).id_subcuenta, 'Subcuenta'),
        id_presupuesto: idOpcional(a.id_presupuesto, 'Presupuesto'),
        ...transaccion(a),
    }),
    'transacciones:editar': (a) => ({
        id_transaccion: id(objeto(a).id_transaccion, 'Transacción'),
        id_subcuenta: id(a.id_subcuenta, 'Subcuenta'),
        id_presupuesto: idOpcional(a.id_presupuesto, 'Presupuesto'),
        ...transaccion(a),
    }),
    'transacciones:eliminar': (a) => id(a, 'Transacción'),
    'transacciones:importar': (a) => {
        objeto(a);
        if (!Array.isArray(a.filas) || !a.filas.length) falla('No hay transacciones para importar.');
        if (a.filas.length > MAX_IMPORTAR) falla(`No se pueden importar más de ${MAX_IMPORTAR} transacciones a la vez.`);
        return {
            id_subcuenta: id(a.id_subcuenta, 'Subcuenta'),
            id_presupuesto: idOpcional(a.id_presupuesto, 'Presupuesto'),
            filas: a.filas.map((f, i) => {
                try {
                    return transaccion(objeto(f));
                } catch (err) {
                    falla(`Fila ${i + 1}: ${err.message}`);
                }
            }),
        };
    },

    // Sin id_cuenta ni id_subcuenta = de todas las cuentas; limite = solo los N más recientes
    'movimientos:listar': (a) => {
        objeto(a);
        const limite = a.limite ?? null;
        if (limite !== null && (!Number.isSafeInteger(limite) || limite <= 0)) falla('Límite inválido.');
        return {
            id_cuenta: idOpcional(a.id_cuenta, 'Cuenta'),
            id_subcuenta: idOpcional(a.id_subcuenta, 'Subcuenta'),
            limite,
        };
    },
    'movimientos:sugerencias': sinArgumento,

    'metas:listar': sinArgumento,
    'metas:agregar': (a) => meta(a),
    'metas:editar': (a) => ({ id_meta: id(objeto(a).id_meta, 'Meta'), ...meta(a) }),
    'metas:eliminar': (a) => id(a, 'Meta'),

    'aportes:agregar': (a) => {
        objeto(a);
        return {
            id_meta: id(a.id_meta, 'Meta'),
            cantidad: monto(a.cantidad, 'El monto', { conSigno: true }),
            fecha: fecha(a.fecha, 'Fecha'),
        };
    },
    'aportes:eliminar': (a) => id(a, 'Aporte'),

    'recurrentes:listar': sinArgumento,
    'recurrentes:agregar': (a) => recurrente(a),
    'recurrentes:editar': (a) => ({ id_recurrente: id(objeto(a).id_recurrente, 'Recurrente'), ...recurrente(a) }),
    'recurrentes:eliminar': (a) => id(a, 'Recurrente'),
    'recurrentes:procesar': sinArgumento,

    'reportes:resumen': (a) => {
        objeto(a);
        const r = {
            id_cuenta: a.id_cuenta === null ? null : id(a.id_cuenta, 'Cuenta'),
            desde: fecha(a.desde, 'Fecha de inicio'),
            hasta: fecha(a.hasta, 'Fecha final'),
            desdeMeses: fecha(a.desdeMeses, 'Fecha de inicio'),
        };
        if (r.hasta < r.desde) falla('La fecha final no puede ser antes que la de inicio.');
        return r;
    },
};

function cuenta(a) {
    objeto(a);
    return {
        nombre: texto(a.nombre, 'Nombre'),
        tipo: opcion(a.tipo, 'Tipo de cuenta', TIPOS_CUENTA),
        saldo_inicial: monto(a.saldo_inicial, 'El saldo inicial', { permitirCero: true, conSigno: true }),
        color: opcion(a.color, 'Color', COLORES_SUBCUENTA),
    };
}

function subcuenta(a) {
    objeto(a);
    return {
        nombre: texto(a.nombre, 'Nombre'),
        tipo: opcion(a.tipo, 'Tipo de cuenta', TIPOS_CUENTA),
        color: opcion(a.color, 'Color', COLORES_SUBCUENTA),
    };
}

function meta(a) {
    objeto(a);
    return {
        nombre: texto(a.nombre, 'Nombre'),
        objetivo: monto(a.objetivo, 'El objetivo'),
        fecha_limite: fecha(a.fecha_limite, 'Fecha límite', { opcional: true }),
        id_subcuenta: idOpcional(a.id_subcuenta, 'Subcuenta'),
    };
}

function recurrente(a) {
    return {
        id_subcuenta: id(objeto(a).id_subcuenta, 'Subcuenta'),
        id_presupuesto: idOpcional(a.id_presupuesto, 'Presupuesto'),
        ...transaccion({ ...a, fecha: a.proxima }),
        frecuencia: opcion(a.frecuencia, 'Frecuencia', FRECUENCIAS),
        proxima: fecha(a.proxima, 'Próxima fecha'),
    };
}

function transferencia(a) {
    objeto(a);
    const t = {
        id_subcuenta_origen: id(a.id_subcuenta_origen, 'Subcuenta de origen'),
        id_subcuenta_destino: id(a.id_subcuenta_destino, 'Subcuenta de destino'),
        cantidad: monto(a.cantidad, 'El monto'),
        fecha: fecha(a.fecha, 'Fecha'),
        descripcion: textoOpcional(a.descripcion, 'Descripción', 200),
    };
    if (t.id_subcuenta_origen === t.id_subcuenta_destino) falla('Elige dos subcuentas distintas.');
    return t;
}

function presupuesto(a) {
    const p = {
        nombre: texto(a.nombre, 'Nombre'),
        cantidad_limite: monto(a.cantidad_limite, 'El límite', { permitirCero: true }),
        fecha_inicio: fecha(a.fecha_inicio, 'Fecha de inicio'),
        fecha_final: fecha(a.fecha_final, 'Fecha final', { opcional: true }),
    };
    if (p.fecha_final && p.fecha_final < p.fecha_inicio) falla('La fecha final no puede ser antes que la de inicio.');
    return p;
}

function transaccion(a) {
    return {
        descripcion: texto(a.descripcion, 'Descripción', 200),
        cantidad: monto(a.cantidad, 'El monto'),
        tipo: opcion(a.tipo, 'Tipo', TIPOS_TRANSACCION),
        categoria: opcion(a.categoria, 'Categoría', CATEGORIAS),
        fecha: fecha(a.fecha, 'Fecha'),
    };
}

module.exports = { reglas, ErrorValidacion, TIPOS_CUENTA, CATEGORIAS, COLORES_SUBCUENTA };
