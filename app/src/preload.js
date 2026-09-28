// Puente seguro entre la interfaz y la base de datos local
const { contextBridge, ipcRenderer } = require('electron');

// El proceso principal responde { ok, datos } o { ok: false, error }
async function invocar(canal, arg) {
    const r = await ipcRenderer.invoke(canal, arg);
    if (!r.ok) throw new Error(r.error);
    return r.datos;
}

const CRUD = ['listar', 'agregar', 'editar', 'eliminar'];

// Cada operación se vuelve una función: api.cuentas.listar() → canal "cuentas:listar"
const grupo = (nombre, ops = CRUD) =>
    Object.freeze(Object.fromEntries(ops.map((op) => [op, (arg) => invocar(`${nombre}:${op}`, arg)])));

contextBridge.exposeInMainWorld('api', Object.freeze({
    cuentas: grupo('cuentas'),
    subcuentas: grupo('subcuentas', [...CRUD, 'todos']),
    transferencias: grupo('transferencias'),
    presupuestos: grupo('presupuestos', [...CRUD, 'todos']),
    transacciones: grupo('transacciones', [...CRUD, 'importar']),
    movimientos: grupo('movimientos', ['listar', 'sugerencias']),
    metas: grupo('metas'),
    aportes: grupo('aportes', ['agregar', 'eliminar']),
    recurrentes: grupo('recurrentes', [...CRUD, 'procesar']),
    reportes: grupo('reportes', ['resumen']),
    abrirCarpetaDatos: () => ipcRenderer.invoke('app:abrirCarpetaDatos'),
    // Devuelven la ruta donde se guardó, o null si el usuario canceló
    exportarCsv: () => invocar('app:exportarCsv'),
    respaldar: () => invocar('app:respaldar'),
    // Devuelve { nombre, filas } o null si el usuario canceló
    leerCsv: () => invocar('app:leerCsv'),
    // El proceso principal avisa cuando cambia algo por su cuenta (p. ej. se registró un recurrente)
    alActualizarDatos: (fn) => ipcRenderer.on('datos:actualizados', () => fn()),
}));
