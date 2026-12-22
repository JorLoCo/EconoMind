// Base de datos local (SQLite en un archivo) usando sql.js.
// Cuenta → Subcuenta (aquí vive el dinero) → Presupuesto (opcional) → Transacción,
// más transferencias entre subcuentas, metas de ahorro y movimientos recurrentes.
// Cada cuenta tiene una subcuenta "principal" oculta que es la propia cuenta: sus movimientos,
// su saldo inicial y sus presupuestos. Las demás subcuentas son apartados opcionales.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { hoy, ocurrencia } = require('./fechas');
const { ErrorValidacion, COLORES_SUBCUENTA } = require('./validar');

let db = null;
let dbPath = null;

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS cuenta (
    id_cuenta     INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre        TEXT NOT NULL,
    tipo          TEXT NOT NULL DEFAULT 'Bancaria'
);
CREATE TABLE IF NOT EXISTS subcuenta (
    id_subcuenta  INTEGER PRIMARY KEY AUTOINCREMENT,
    id_cuenta     INTEGER NOT NULL REFERENCES cuenta(id_cuenta) ON DELETE CASCADE,
    nombre        TEXT NOT NULL,
    tipo          TEXT NOT NULL DEFAULT 'Bancaria',
    saldo_inicial REAL NOT NULL DEFAULT 0,
    principal     INTEGER NOT NULL DEFAULT 0,
    color         TEXT NOT NULL DEFAULT '#2a78d6'
);
CREATE TABLE IF NOT EXISTS presupuesto (
    id_presupuesto  INTEGER PRIMARY KEY AUTOINCREMENT,
    id_subcuenta    INTEGER NOT NULL REFERENCES subcuenta(id_subcuenta) ON DELETE CASCADE,
    nombre          TEXT NOT NULL,
    cantidad_limite REAL NOT NULL DEFAULT 0,
    fecha_inicio    TEXT,
    fecha_final     TEXT
);
CREATE TABLE IF NOT EXISTS transaccion (
    id_transaccion INTEGER PRIMARY KEY AUTOINCREMENT,
    id_subcuenta   INTEGER NOT NULL REFERENCES subcuenta(id_subcuenta) ON DELETE CASCADE,
    id_presupuesto INTEGER REFERENCES presupuesto(id_presupuesto) ON DELETE SET NULL,
    descripcion    TEXT NOT NULL,
    cantidad       REAL NOT NULL,
    tipo           TEXT NOT NULL DEFAULT 'Gasto',
    categoria      TEXT NOT NULL DEFAULT 'Otros',
    fecha          TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transferencia (
    id_transferencia     INTEGER PRIMARY KEY AUTOINCREMENT,
    id_subcuenta_origen  INTEGER NOT NULL REFERENCES subcuenta(id_subcuenta) ON DELETE CASCADE,
    id_subcuenta_destino INTEGER NOT NULL REFERENCES subcuenta(id_subcuenta) ON DELETE CASCADE,
    cantidad             REAL NOT NULL,
    fecha                TEXT NOT NULL,
    descripcion          TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS meta (
    id_meta      INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre       TEXT NOT NULL,
    objetivo     REAL NOT NULL,
    fecha_limite TEXT,
    id_subcuenta INTEGER REFERENCES subcuenta(id_subcuenta) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS aporte (
    id_aporte INTEGER PRIMARY KEY AUTOINCREMENT,
    id_meta   INTEGER NOT NULL REFERENCES meta(id_meta) ON DELETE CASCADE,
    cantidad  REAL NOT NULL,
    fecha     TEXT NOT NULL
);
-- fecha_inicio es la primera fecha programada; proxima se calcula con fecha_inicio + generadas
CREATE TABLE IF NOT EXISTS recurrente (
    id_recurrente  INTEGER PRIMARY KEY AUTOINCREMENT,
    id_subcuenta   INTEGER NOT NULL REFERENCES subcuenta(id_subcuenta) ON DELETE CASCADE,
    id_presupuesto INTEGER REFERENCES presupuesto(id_presupuesto) ON DELETE SET NULL,
    descripcion    TEXT NOT NULL,
    cantidad       REAL NOT NULL,
    tipo           TEXT NOT NULL,
    categoria      TEXT NOT NULL DEFAULT 'Otros',
    frecuencia     TEXT NOT NULL,
    fecha_inicio   TEXT NOT NULL,
    generadas      INTEGER NOT NULL DEFAULT 0,
    proxima        TEXT NOT NULL
);
`;

async function abrir(carpetaDatos) {
    const SQL = await initSqlJs();
    fs.mkdirSync(carpetaDatos, { recursive: true });
    dbPath = path.join(carpetaDatos, 'economind.sqlite');

    if (fs.existsSync(dbPath)) {
        const contenido = fs.readFileSync(dbPath);
        db = new SQL.Database(contenido);
        verificarIntegridad();
        // Respaldo de la última versión que abrió bien, por si algo sale mal en esta sesión
        fs.writeFileSync(dbPath + '.bak', contenido);
    } else {
        db = new SQL.Database();
    }
    db.run('PRAGMA foreign_keys = ON;');
    db.run(ESQUEMA);
    migrar();
    guardar();
}

// Agrega columnas nuevas a bases de datos creadas con versiones anteriores
function migrar() {
    const columnas = (tabla) => consultar(`PRAGMA table_info(${tabla})`).map((c) => c.name);
    const tieneColumna = (tabla, col) => columnas(tabla).includes(col);
    const agregarColumna = (tabla, columna, definicion) => {
        if (!tieneColumna(tabla, columna)) db.run(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${definicion}`);
    };
    agregarColumna('transaccion', 'categoria', "TEXT NOT NULL DEFAULT 'Otros'");

    if (!tieneColumna('presupuesto', 'id_subcuenta')) migrarASubcuentas(agregarColumna, tieneColumna);

    agregarColumna('subcuenta', 'principal', 'INTEGER NOT NULL DEFAULT 0');
    asegurarPrincipales(tieneColumna('cuenta', 'saldo_inicial'));

    if (!tieneColumna('subcuenta', 'color')) {
        agregarColumna('subcuenta', 'color', "TEXT NOT NULL DEFAULT '#2a78d6'");
        asignarColoresPorDefecto();
    }

    // Las metas que ya existían se quedan sin subcuenta (generales). Si la base pasó por la versión
    // que las ligaba a una cuenta (id_cuenta), pasan a la subcuenta principal de esa cuenta.
    if (!tieneColumna('meta', 'id_subcuenta')) {
        agregarColumna('meta', 'id_subcuenta', 'INTEGER REFERENCES subcuenta(id_subcuenta) ON DELETE SET NULL');
        if (tieneColumna('meta', 'id_cuenta')) {
            db.run(`UPDATE meta SET id_subcuenta = (SELECT s.id_subcuenta FROM subcuenta s
                                                    WHERE s.id_cuenta = meta.id_cuenta AND s.principal = 1)
                    WHERE id_cuenta IS NOT NULL`);
        }
    }
}

// Le da a cada subcuenta ya existente un color distinto de sus hermanas (dentro de la misma cuenta),
// ciclando la paleta. Solo corre una vez, justo al agregar la columna.
function asignarColoresPorDefecto() {
    for (const c of consultar('SELECT id_cuenta FROM cuenta')) {
        const subs = consultar(
            'SELECT id_subcuenta FROM subcuenta WHERE id_cuenta = ? ORDER BY principal DESC, id_subcuenta', [c.id_cuenta]);
        subs.forEach((s, i) => {
            db.run('UPDATE subcuenta SET color = ? WHERE id_subcuenta = ?',
                [COLORES_SUBCUENTA[i % COLORES_SUBCUENTA.length], s.id_subcuenta]);
        });
    }
}

// Toda cuenta necesita su subcuenta principal. En bases de datos anteriores, la "General" que creó
// la migración a subcuentas pasa a ser la principal. Si ya no existe y la cuenta se quedó sin
// subcuentas, se recupera el saldo inicial que la cuenta guardaba antes de esa migración.
function asegurarPrincipales(hayColumnaSaldo) {
    const sinPrincipal = consultar(`
        SELECT c.id_cuenta, c.tipo, ${hayColumnaSaldo ? 'c.saldo_inicial' : '0 AS saldo_inicial'},
               (SELECT MIN(s.id_subcuenta) FROM subcuenta s WHERE s.id_cuenta = c.id_cuenta AND s.nombre = 'General') AS id_general,
               (SELECT COUNT(*) FROM subcuenta s WHERE s.id_cuenta = c.id_cuenta) AS subcuentas
        FROM cuenta c
        WHERE NOT EXISTS (SELECT 1 FROM subcuenta s WHERE s.id_cuenta = c.id_cuenta AND s.principal = 1)`);
    for (const c of sinPrincipal) {
        if (c.id_general) {
            db.run('UPDATE subcuenta SET principal = 1 WHERE id_subcuenta = ?', [c.id_general]);
        } else {
            db.run(`INSERT INTO subcuenta (id_cuenta, nombre, tipo, saldo_inicial, principal) VALUES (?, 'General', ?, ?, 1)`,
                [c.id_cuenta, c.tipo, c.subcuentas ? 0 : c.saldo_inicial]);
        }
    }
}

// Introduce el nivel "subcuenta" entre cuenta y presupuesto: por cada cuenta existente se crea una
// subcuenta "General" que hereda su tipo y saldo inicial, y todo lo demás se reengancha a ella.
// transaccion y recurrente se reconstruyen porque su columna id_presupuesto deja de ser obligatoria
// (SQLite no permite relajar un NOT NULL existente sin recrear la tabla).
function migrarASubcuentas(agregarColumna, tieneColumna) {
    // Compatibilidad con bases de datos muy antiguas que ni siquiera tenían saldo_inicial en cuenta
    agregarColumna('cuenta', 'saldo_inicial', 'REAL NOT NULL DEFAULT 0');

    db.run('PRAGMA foreign_keys = OFF;');
    try {
        db.run('BEGIN');
        try {
            db.run(`INSERT INTO subcuenta (id_cuenta, nombre, tipo, saldo_inicial)
                    SELECT id_cuenta, 'General', tipo, saldo_inicial FROM cuenta`);

            // presupuesto tenía id_cuenta NOT NULL: no basta con agregar id_subcuenta, hay que
            // reconstruir la tabla para que id_cuenta deje de exigirse en los presupuestos nuevos
            db.run(`CREATE TABLE presupuesto_nueva (
                        id_presupuesto  INTEGER PRIMARY KEY AUTOINCREMENT,
                        id_subcuenta    INTEGER NOT NULL REFERENCES subcuenta(id_subcuenta) ON DELETE CASCADE,
                        nombre          TEXT NOT NULL,
                        cantidad_limite REAL NOT NULL DEFAULT 0,
                        fecha_inicio    TEXT,
                        fecha_final     TEXT
                    )`);
            db.run(`INSERT INTO presupuesto_nueva
                        (id_presupuesto, id_subcuenta, nombre, cantidad_limite, fecha_inicio, fecha_final)
                    SELECT p.id_presupuesto, s.id_subcuenta, p.nombre, p.cantidad_limite, p.fecha_inicio, p.fecha_final
                    FROM presupuesto p JOIN subcuenta s ON s.id_cuenta = p.id_cuenta`);
            db.run('DROP TABLE presupuesto');
            db.run('ALTER TABLE presupuesto_nueva RENAME TO presupuesto');

            db.run(`CREATE TABLE transaccion_nueva (
                        id_transaccion INTEGER PRIMARY KEY AUTOINCREMENT,
                        id_subcuenta   INTEGER NOT NULL REFERENCES subcuenta(id_subcuenta) ON DELETE CASCADE,
                        id_presupuesto INTEGER REFERENCES presupuesto(id_presupuesto) ON DELETE SET NULL,
                        descripcion    TEXT NOT NULL,
                        cantidad       REAL NOT NULL,
                        tipo           TEXT NOT NULL DEFAULT 'Gasto',
                        categoria      TEXT NOT NULL DEFAULT 'Otros',
                        fecha          TEXT NOT NULL
                    )`);
            db.run(`INSERT INTO transaccion_nueva
                        (id_transaccion, id_subcuenta, id_presupuesto, descripcion, cantidad, tipo, categoria, fecha)
                    SELECT t.id_transaccion, p.id_subcuenta, t.id_presupuesto, t.descripcion, t.cantidad, t.tipo, t.categoria, t.fecha
                    FROM transaccion t JOIN presupuesto p ON p.id_presupuesto = t.id_presupuesto`);
            db.run('DROP TABLE transaccion');
            db.run('ALTER TABLE transaccion_nueva RENAME TO transaccion');

            // Si la versión anterior no tenía transferencias, ESQUEMA ya creó la tabla con su forma actual
            if (tieneColumna('transferencia', 'id_cuenta_origen')) {
                db.run(`CREATE TABLE transferencia_nueva (
                            id_transferencia     INTEGER PRIMARY KEY AUTOINCREMENT,
                            id_subcuenta_origen  INTEGER NOT NULL REFERENCES subcuenta(id_subcuenta) ON DELETE CASCADE,
                            id_subcuenta_destino INTEGER NOT NULL REFERENCES subcuenta(id_subcuenta) ON DELETE CASCADE,
                            cantidad             REAL NOT NULL,
                            fecha                TEXT NOT NULL,
                            descripcion          TEXT NOT NULL DEFAULT ''
                        )`);
                db.run(`INSERT INTO transferencia_nueva
                            (id_transferencia, id_subcuenta_origen, id_subcuenta_destino, cantidad, fecha, descripcion)
                        SELECT t.id_transferencia, so.id_subcuenta, sd.id_subcuenta, t.cantidad, t.fecha, t.descripcion
                        FROM transferencia t
                        JOIN subcuenta so ON so.id_cuenta = t.id_cuenta_origen
                        JOIN subcuenta sd ON sd.id_cuenta = t.id_cuenta_destino`);
                db.run('DROP TABLE transferencia');
                db.run('ALTER TABLE transferencia_nueva RENAME TO transferencia');
            }

            db.run(`CREATE TABLE recurrente_nueva (
                        id_recurrente  INTEGER PRIMARY KEY AUTOINCREMENT,
                        id_subcuenta   INTEGER NOT NULL REFERENCES subcuenta(id_subcuenta) ON DELETE CASCADE,
                        id_presupuesto INTEGER REFERENCES presupuesto(id_presupuesto) ON DELETE SET NULL,
                        descripcion    TEXT NOT NULL,
                        cantidad       REAL NOT NULL,
                        tipo           TEXT NOT NULL,
                        categoria      TEXT NOT NULL DEFAULT 'Otros',
                        frecuencia     TEXT NOT NULL,
                        fecha_inicio   TEXT NOT NULL,
                        generadas      INTEGER NOT NULL DEFAULT 0,
                        proxima        TEXT NOT NULL
                    )`);
            db.run(`INSERT INTO recurrente_nueva
                        (id_recurrente, id_subcuenta, id_presupuesto, descripcion, cantidad, tipo, categoria, frecuencia, fecha_inicio, generadas, proxima)
                    SELECT r.id_recurrente, p.id_subcuenta, r.id_presupuesto, r.descripcion, r.cantidad, r.tipo, r.categoria, r.frecuencia, r.fecha_inicio, r.generadas, r.proxima
                    FROM recurrente r JOIN presupuesto p ON p.id_presupuesto = r.id_presupuesto`);
            db.run('DROP TABLE recurrente');
            db.run('ALTER TABLE recurrente_nueva RENAME TO recurrente');

            db.run('COMMIT');
        } catch (err) {
            db.run('ROLLBACK');
            throw err;
        }
    } finally {
        db.run('PRAGMA foreign_keys = ON;');
    }

    if (consultar('PRAGMA foreign_key_check').length) {
        throw new Error('La migración a subcuentas dejó referencias inválidas.');
    }
}

function verificarIntegridad() {
    const r = db.exec('PRAGMA integrity_check')[0].values[0][0];
    if (r !== 'ok') {
        throw new Error(`La base de datos está dañada (${r}). Hay un respaldo en ${dbPath}.bak`);
    }
}

// sql.js trabaja en memoria: después de cada cambio se escribe el archivo.
// Se escribe a un .tmp, se fuerza al disco y luego se renombra, así un corte de luz no deja el
// archivo a medias.
function guardar() {
    const tmp = dbPath + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try {
        fs.writeFileSync(fd, Buffer.from(db.export()));
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }
    // export() desactiva foreign_keys en sql.js, se vuelve a activar
    db.run('PRAGMA foreign_keys = ON;');
    renombrarConReintentos(tmp, dbPath);
}

// En Windows el antivirus o la indexación pueden bloquear el archivo un instante
function renombrarConReintentos(origen, destino, intentos = 5) {
    for (let i = 1; ; i++) {
        try {
            fs.renameSync(origen, destino);
            return;
        } catch (err) {
            if (i >= intentos || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * i);
        }
    }
}

function consultar(sql, params = []) {
    const stmt = db.prepare(sql);
    stmt.bind(params);
    const filas = [];
    while (stmt.step()) filas.push(stmt.getAsObject());
    stmt.free();
    return filas;
}

// Ejecuta varios cambios dentro de una transacción SQL: si algo falla, no queda nada a medias
function enTransaccion(fn) {
    db.run('BEGIN');
    let resultado;
    try {
        resultado = fn();
        db.run('COMMIT');
    } catch (err) {
        db.run('ROLLBACK');
        throw err;
    }
    guardar();
    return resultado;
}

const insertar = (sql, params) => {
    db.run(sql, params);
    return db.exec('SELECT last_insert_rowid()')[0].values[0][0];
};

const ejecutar = (sql, params = []) => enTransaccion(() => insertar(sql, params));

const centavos = (n) => Math.round(n * 100) / 100;

function falla(msg) {
    throw new ErrorValidacion(msg);
}

// Saldo real de una subcuenta ahora mismo (mismo cálculo que subcuentas.listar, pero para una sola).
function saldoActualDeSubcuenta(id_subcuenta) {
    const [s] = consultar(`
        SELECT s.saldo_inicial,
               COALESCE((SELECT SUM(t.cantidad) FROM transaccion t WHERE t.id_subcuenta = s.id_subcuenta AND t.tipo = 'Ingreso'), 0) AS ingresos,
               COALESCE((SELECT SUM(t.cantidad) FROM transaccion t WHERE t.id_subcuenta = s.id_subcuenta AND t.tipo = 'Gasto'), 0) AS gastos,
               COALESCE((SELECT SUM(cantidad) FROM transferencia WHERE id_subcuenta_destino = s.id_subcuenta), 0) AS entradas,
               COALESCE((SELECT SUM(cantidad) FROM transferencia WHERE id_subcuenta_origen = s.id_subcuenta), 0) AS salidas
        FROM subcuenta s WHERE s.id_subcuenta = ?`, [id_subcuenta]);
    return s ? centavos(s.saldo_inicial + s.ingresos - s.gastos + s.entradas - s.salidas) : null;
}

// Lo apartado en metas de una subcuenta (alias s): la suma de los aportes y retiros de sus metas.
// Ese dinero sigue en la cuenta (el saldo no cambia), pero ya no cuenta como disponible.
const SQL_APARTADO = `COALESCE((SELECT SUM(a.cantidad) FROM aporte a JOIN meta m ON m.id_meta = a.id_meta
                                WHERE m.id_subcuenta = s.id_subcuenta), 0)`;

// Lo que se puede gastar, transferir o apartar de una subcuenta: su saldo menos lo apartado en metas
function disponibleDeSubcuenta(id_subcuenta) {
    const saldo = saldoActualDeSubcuenta(id_subcuenta);
    if (saldo === null) return null;
    const [{ apartado }] = consultar(`SELECT ${SQL_APARTADO} AS apartado FROM subcuenta s WHERE s.id_subcuenta = ?`, [id_subcuenta]);
    return centavos(saldo - apartado);
}

// Al borrar subcuentas, sus transferencias se borran en cascada y eso cambia el saldo del otro lado.
// Devuelve las subcuentas que sobreviven y cuyo saldo cambiaría.
function subcuentasAfectadas(ids) {
    const lugares = ids.map(() => '?').join(', ');
    const transferidas = consultar(`
        SELECT id_subcuenta_origen AS origen, id_subcuenta_destino AS destino, cantidad FROM transferencia
        WHERE id_subcuenta_origen IN (${lugares}) OR id_subcuenta_destino IN (${lugares})`, [...ids, ...ids]);
    const cambios = new Map();
    const sumar = (id, cantidad) => {
        if (!ids.includes(id)) cambios.set(id, (cambios.get(id) || 0) + cantidad);
    };
    for (const t of transferidas) {
        sumar(t.origen, t.cantidad);
        sumar(t.destino, -t.cantidad);
    }
    const afectadas = [...cambios].filter(([, cambio]) => Math.abs(cambio) > 0.001).map(([id]) => id);
    if (!afectadas.length) return [];
    return consultar(`SELECT id_subcuenta, id_cuenta FROM subcuenta
                      WHERE id_subcuenta IN (${afectadas.map(() => '?').join(', ')})`, afectadas);
}

// ---- Cuentas (agrupan subcuentas; su saldo es la suma de las de sus subcuentas) ----
const cuentas = {
    listar: () => consultar(`
        SELECT c.id_cuenta, c.nombre, c.tipo,
               (SELECT color FROM subcuenta s WHERE s.id_cuenta = c.id_cuenta AND s.principal = 1) AS color,
               COALESCE((SELECT SUM(s.saldo_inicial) FROM subcuenta s WHERE s.id_cuenta = c.id_cuenta), 0) AS saldo_inicial,
               COALESCE((SELECT SUM(t.cantidad) FROM transaccion t JOIN subcuenta s ON s.id_subcuenta = t.id_subcuenta
                         WHERE s.id_cuenta = c.id_cuenta AND t.tipo = 'Ingreso'), 0) AS ingresos,
               COALESCE((SELECT SUM(t.cantidad) FROM transaccion t JOIN subcuenta s ON s.id_subcuenta = t.id_subcuenta
                         WHERE s.id_cuenta = c.id_cuenta AND t.tipo = 'Gasto'), 0) AS gastos,
               COALESCE((SELECT SUM(tr.cantidad) FROM transferencia tr JOIN subcuenta s ON s.id_subcuenta = tr.id_subcuenta_destino
                         WHERE s.id_cuenta = c.id_cuenta), 0) AS entradas,
               COALESCE((SELECT SUM(tr.cantidad) FROM transferencia tr JOIN subcuenta s ON s.id_subcuenta = tr.id_subcuenta_origen
                         WHERE s.id_cuenta = c.id_cuenta), 0) AS salidas,
               COALESCE((SELECT SUM(a.cantidad) FROM aporte a JOIN meta m ON m.id_meta = a.id_meta
                         JOIN subcuenta s ON s.id_subcuenta = m.id_subcuenta
                         WHERE s.id_cuenta = c.id_cuenta), 0) AS apartado
        FROM cuenta c
        ORDER BY c.nombre`).map((c) => ({
        ...c,
        apartado: centavos(c.apartado),
        saldo: centavos(c.saldo_inicial + c.ingresos - c.gastos + c.entradas - c.salidas),
    })),
    // La cuenta nace con su subcuenta principal, que guarda el saldo inicial
    agregar: ({ nombre, tipo, saldo_inicial, color }) => enTransaccion(() => {
        const id = insertar('INSERT INTO cuenta (nombre, tipo) VALUES (?, ?)', [nombre, tipo]);
        insertar(`INSERT INTO subcuenta (id_cuenta, nombre, tipo, saldo_inicial, principal, color) VALUES (?, 'General', ?, ?, 1, ?)`,
            [id, tipo, saldo_inicial, color]);
        return id;
    }),
    editar: ({ id_cuenta, nombre, tipo, saldo_inicial, color }) => enTransaccion(() => {
        insertar('UPDATE cuenta SET nombre = ?, tipo = ? WHERE id_cuenta = ?', [nombre, tipo, id_cuenta]);
        insertar('UPDATE subcuenta SET tipo = ?, saldo_inicial = ?, color = ? WHERE id_cuenta = ? AND principal = 1',
            [tipo, saldo_inicial, color, id_cuenta]);
    }),
    eliminar: (id_cuenta) => {
        const ids = consultar('SELECT id_subcuenta FROM subcuenta WHERE id_cuenta = ?', [id_cuenta]).map((s) => s.id_subcuenta);
        if (ids.length && subcuentasAfectadas(ids).length) {
            falla('No se puede eliminar: tiene transferencias con otras cuentas y sus saldos cambiarían. Elimina esas transferencias o cámbialas de cuenta primero.');
        }
        return ejecutar('DELETE FROM cuenta WHERE id_cuenta = ?', [id_cuenta]);
    },
};

// ---- Subcuentas (con su saldo calculado): aquí vive el dinero de verdad ----
const subcuentas = {
    listar: (id_cuenta) => consultar(`
        SELECT s.*,
               COALESCE((SELECT SUM(t.cantidad) FROM transaccion t WHERE t.id_subcuenta = s.id_subcuenta AND t.tipo = 'Ingreso'), 0) AS ingresos,
               COALESCE((SELECT SUM(t.cantidad) FROM transaccion t WHERE t.id_subcuenta = s.id_subcuenta AND t.tipo = 'Gasto'), 0) AS gastos,
               COALESCE((SELECT SUM(cantidad) FROM transferencia WHERE id_subcuenta_destino = s.id_subcuenta), 0) AS entradas,
               COALESCE((SELECT SUM(cantidad) FROM transferencia WHERE id_subcuenta_origen = s.id_subcuenta), 0) AS salidas,
               ${SQL_APARTADO} AS apartado
        FROM subcuenta s
        WHERE s.id_cuenta = ?
        ORDER BY s.principal DESC, s.nombre`, [id_cuenta]).map((s) => ({
        ...s,
        apartado: centavos(s.apartado),
        saldo: centavos(s.saldo_inicial + s.ingresos - s.gastos + s.entradas - s.salidas),
    })),
    // Todas las subcuentas de todas las cuentas, con su saldo (para elegir origen/destino al
    // transferir, y para recurrentes)
    todos: () => consultar(`
        SELECT s.id_subcuenta, s.id_cuenta, s.nombre, s.principal, s.color, c.nombre AS cuenta,
               s.saldo_inicial
               + COALESCE((SELECT SUM(t.cantidad) FROM transaccion t WHERE t.id_subcuenta = s.id_subcuenta AND t.tipo = 'Ingreso'), 0)
               - COALESCE((SELECT SUM(t.cantidad) FROM transaccion t WHERE t.id_subcuenta = s.id_subcuenta AND t.tipo = 'Gasto'), 0)
               + COALESCE((SELECT SUM(cantidad) FROM transferencia WHERE id_subcuenta_destino = s.id_subcuenta), 0)
               - COALESCE((SELECT SUM(cantidad) FROM transferencia WHERE id_subcuenta_origen = s.id_subcuenta), 0) AS saldo,
               ${SQL_APARTADO} AS apartado
        FROM subcuenta s JOIN cuenta c ON c.id_cuenta = s.id_cuenta
        ORDER BY c.nombre, s.principal DESC, s.nombre`).map((s) => ({ ...s, saldo: centavos(s.saldo), apartado: centavos(s.apartado) })),
    // Un apartado nace vacío: su dinero sale de la parte general de la cuenta. Si se pide apartar
    // algo al crearlo, se registra como una transferencia desde la principal, así el total de la
    // cuenta no cambia. Si no alcanza el saldo general, no se crea nada.
    agregar: ({ id_cuenta, nombre, tipo, color, apartar }) => enTransaccion(() => {
        const [principal] = consultar('SELECT id_subcuenta FROM subcuenta WHERE id_cuenta = ? AND principal = 1', [id_cuenta]);
        if (!principal) falla('La cuenta no existe.');
        const id = insertar('INSERT INTO subcuenta (id_cuenta, nombre, tipo, saldo_inicial, color) VALUES (?, ?, ?, 0, ?)',
            [id_cuenta, nombre, tipo, color]);
        if (apartar > 0) {
            const disponible = disponibleDeSubcuenta(principal.id_subcuenta);
            if (apartar > disponible + 0.001) {
                falla(`No alcanza el saldo general de la cuenta: hay ${disponible.toFixed(2)} disponible y se quiere apartar ${apartar.toFixed(2)}.`);
            }
            insertar(
                `INSERT INTO transferencia (id_subcuenta_origen, id_subcuenta_destino, cantidad, fecha, descripcion)
                 VALUES (?, ?, ?, ?, 'Apartado inicial')`,
                [principal.id_subcuenta, id, apartar, hoy()]);
        }
        return id;
    }),
    // La principal se edita y se elimina junto con su cuenta, nunca por separado. El saldo inicial
    // de un apartado no se edita: su dinero entra y sale con transferencias y movimientos.
    editar: ({ id_subcuenta, nombre, tipo, color }) => {
        const [actual] = consultar('SELECT id_cuenta FROM subcuenta WHERE id_subcuenta = ? AND principal = 0', [id_subcuenta]);
        if (!actual) falla('Subcuenta no encontrada.');
        return ejecutar('UPDATE subcuenta SET nombre = ?, tipo = ?, color = ? WHERE id_subcuenta = ? AND principal = 0',
            [nombre, tipo, color, id_subcuenta]);
    },
    // Un apartado que solo recibió transferencias de su cuenta se puede borrar: el dinero vuelve a su
    // origen. Si ya tiene movimientos, ese dinero se gastó y volvería como si nunca hubiera salido.
    eliminar: (id_subcuenta) => {
        const [sub] = consultar('SELECT id_cuenta FROM subcuenta WHERE id_subcuenta = ? AND principal = 0', [id_subcuenta]);
        if (!sub) return null;
        const afectadas = subcuentasAfectadas([id_subcuenta]);
        if (afectadas.some((s) => s.id_cuenta !== sub.id_cuenta)) {
            falla('No se puede eliminar: tiene transferencias con otras cuentas y sus saldos cambiarían. Elimina esas transferencias o cámbialas de subcuenta primero.');
        }
        const [{ movimientos }] = consultar('SELECT COUNT(*) AS movimientos FROM transaccion WHERE id_subcuenta = ?', [id_subcuenta]);
        if (afectadas.length && movimientos) {
            falla('No se puede eliminar: tiene movimientos pagados con dinero transferido, y ese dinero volvería a su origen como si no se hubiera gastado. Pasa sus movimientos a otra subcuenta primero.');
        }
        return ejecutar('DELETE FROM subcuenta WHERE id_subcuenta = ? AND principal = 0', [id_subcuenta]);
    },
};

// ---- Transferencias entre subcuentas ----
const transferencias = {
    listar: (id_subcuenta) => consultar(`
        SELECT t.*,
               CASE WHEN o.principal = 1 THEN co.nombre ELSE co.nombre || ' › ' || o.nombre END AS subcuenta_origen,
               CASE WHEN d.principal = 1 THEN cd.nombre ELSE cd.nombre || ' › ' || d.nombre END AS subcuenta_destino
        FROM transferencia t
        JOIN subcuenta o ON o.id_subcuenta = t.id_subcuenta_origen
        JOIN subcuenta d ON d.id_subcuenta = t.id_subcuenta_destino
        JOIN cuenta co ON co.id_cuenta = o.id_cuenta
        JOIN cuenta cd ON cd.id_cuenta = d.id_cuenta
        WHERE t.id_subcuenta_origen = ? OR t.id_subcuenta_destino = ?
        ORDER BY t.fecha DESC, t.id_transferencia DESC`, [id_subcuenta, id_subcuenta]),
    // Solo se puede transferir lo disponible: lo apartado en metas del origen no se mueve
    agregar: (t) => {
        const saldoOrigen = disponibleDeSubcuenta(t.id_subcuenta_origen);
        if (saldoOrigen === null) falla('La subcuenta de origen no existe.');
        if (t.cantidad > saldoOrigen + 0.001) {
            falla(`No hay suficiente saldo en el origen: tiene ${saldoOrigen.toFixed(2)} disponible y se quiere transferir ${t.cantidad.toFixed(2)}.`);
        }
        return ejecutar(
            `INSERT INTO transferencia (id_subcuenta_origen, id_subcuenta_destino, cantidad, fecha, descripcion)
             VALUES (?, ?, ?, ?, ?)`,
            [t.id_subcuenta_origen, t.id_subcuenta_destino, t.cantidad, t.fecha, t.descripcion]);
    },
    // Misma regla de saldo que al agregar, pero sin contar la propia transferencia que se está editando
    editar: (t) => enTransaccion(() => {
        const [actual] = consultar('SELECT * FROM transferencia WHERE id_transferencia = ?', [t.id_transferencia]);
        if (!actual) falla('Transferencia no encontrada.');
        const saldoOrigen = disponibleDeSubcuenta(t.id_subcuenta_origen);
        if (saldoOrigen === null) falla('La subcuenta de origen no existe.');
        const disponible = centavos(saldoOrigen
            + (actual.id_subcuenta_origen === t.id_subcuenta_origen ? actual.cantidad : 0)
            - (actual.id_subcuenta_destino === t.id_subcuenta_origen ? actual.cantidad : 0));
        if (t.cantidad > disponible + 0.001) {
            falla(`No hay suficiente saldo en el origen: tiene ${disponible.toFixed(2)} disponible y se quiere transferir ${t.cantidad.toFixed(2)}.`);
        }
        return insertar(
            `UPDATE transferencia SET id_subcuenta_origen = ?, id_subcuenta_destino = ?, cantidad = ?, fecha = ?, descripcion = ?
             WHERE id_transferencia = ?`,
            [t.id_subcuenta_origen, t.id_subcuenta_destino, t.cantidad, t.fecha, t.descripcion, t.id_transferencia]);
    }),
    eliminar: (id) => ejecutar('DELETE FROM transferencia WHERE id_transferencia = ?', [id]),
};

// ---- Movimientos: transacciones y transferencias juntas, en una sola lista (solo lectura) ----
// Sin id_cuenta ni id_subcuenta = de todas las cuentas. Una transferencia entra si su origen o su
// destino están dentro de lo pedido.
const movimientos = {
    listar: ({ id_cuenta, id_subcuenta, limite }) => {
        const dentro = (alias) => `(? IS NULL OR ${alias}.id_cuenta = ?) AND (? IS NULL OR ${alias}.id_subcuenta = ?)`;
        const params = [id_cuenta, id_cuenta, id_subcuenta, id_subcuenta];
        const lista = consultar(`
            SELECT 'transaccion' AS clase, t.id_transaccion AS id, t.fecha, t.descripcion, t.cantidad, t.tipo, t.categoria,
                   t.id_subcuenta, t.id_presupuesto, p.nombre AS presupuesto,
                   s.nombre AS subcuenta, s.principal, s.color, s.id_cuenta, c.nombre AS cuenta
            FROM transaccion t
            JOIN subcuenta s ON s.id_subcuenta = t.id_subcuenta
            JOIN cuenta c ON c.id_cuenta = s.id_cuenta
            LEFT JOIN presupuesto p ON p.id_presupuesto = t.id_presupuesto
            WHERE ${dentro('s')}`, params)
            .concat(consultar(`
            SELECT 'transferencia' AS clase, tr.id_transferencia AS id, tr.fecha, tr.descripcion, tr.cantidad,
                   'Transferencia' AS tipo,
                   tr.id_subcuenta_origen, o.nombre AS subcuenta_origen, o.principal AS principal_origen,
                   o.color AS color_origen, o.id_cuenta AS id_cuenta_origen, co.nombre AS cuenta_origen,
                   tr.id_subcuenta_destino, d.nombre AS subcuenta_destino, d.principal AS principal_destino,
                   d.color AS color_destino, d.id_cuenta AS id_cuenta_destino, cd.nombre AS cuenta_destino
            FROM transferencia tr
            JOIN subcuenta o ON o.id_subcuenta = tr.id_subcuenta_origen
            JOIN subcuenta d ON d.id_subcuenta = tr.id_subcuenta_destino
            JOIN cuenta co ON co.id_cuenta = o.id_cuenta
            JOIN cuenta cd ON cd.id_cuenta = d.id_cuenta
            WHERE (${dentro('o')}) OR (${dentro('d')})`, [...params, ...params]))
            // Más recientes primero; el mismo día, lo último que se registró arriba
            .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id);
        return limite ? lista.slice(0, limite) : lista;
    },
    // La última vez que se usó cada descripción, para autocompletar al registrar (Netflix → Entretenimiento)
    sugerencias: () => consultar(`
        SELECT t.descripcion, t.categoria, t.tipo, t.cantidad, t.id_subcuenta
        FROM transaccion t
        WHERE t.id_transaccion IN (SELECT MAX(id_transaccion) FROM transaccion GROUP BY lower(descripcion))
        ORDER BY t.fecha DESC
        LIMIT 500`),
};

// ---- Presupuestos (opcionales, hijos de una subcuenta; con lo gastado/ingresado calculado) ----
const presupuestos = {
    listar: (id_subcuenta) => consultar(`
        SELECT p.*,
               COALESCE(SUM(CASE WHEN t.tipo = 'Gasto'   THEN t.cantidad END), 0) AS gastado,
               COALESCE(SUM(CASE WHEN t.tipo = 'Ingreso' THEN t.cantidad END), 0) AS ingresado
        FROM presupuesto p
        LEFT JOIN transaccion t ON t.id_presupuesto = p.id_presupuesto
        WHERE p.id_subcuenta = ?
        GROUP BY p.id_presupuesto
        ORDER BY p.fecha_inicio DESC, p.nombre`, [id_subcuenta]),
    // Todos los presupuestos de todas las subcuentas, con lo gastado (para los formularios de
    // movimientos y recurrentes, y para los presupuestos activos de Inicio)
    todos: () => consultar(`
        SELECT p.*, s.nombre AS subcuenta, s.principal, s.id_cuenta, c.nombre AS cuenta,
               COALESCE((SELECT SUM(t.cantidad) FROM transaccion t
                         WHERE t.id_presupuesto = p.id_presupuesto AND t.tipo = 'Gasto'), 0) AS gastado
        FROM presupuesto p
        JOIN subcuenta s ON s.id_subcuenta = p.id_subcuenta
        JOIN cuenta c ON c.id_cuenta = s.id_cuenta
        ORDER BY c.nombre, s.principal DESC, s.nombre, p.fecha_inicio DESC, p.nombre`),
    agregar: (p) => ejecutar(
        `INSERT INTO presupuesto (id_subcuenta, nombre, cantidad_limite, fecha_inicio, fecha_final)
         VALUES (?, ?, ?, ?, ?)`,
        [p.id_subcuenta, p.nombre, p.cantidad_limite, p.fecha_inicio, p.fecha_final]),
    editar: (p) => ejecutar(
        `UPDATE presupuesto SET nombre = ?, cantidad_limite = ?, fecha_inicio = ?, fecha_final = ?
         WHERE id_presupuesto = ?`,
        [p.nombre, p.cantidad_limite, p.fecha_inicio, p.fecha_final, p.id_presupuesto]),
    // Al eliminar un presupuesto sus transacciones y recurrentes no se pierden: se desligan (id_presupuesto = NULL)
    eliminar: (id) => ejecutar('DELETE FROM presupuesto WHERE id_presupuesto = ?', [id]),
};

// ---- Transacciones (siempre de una subcuenta; el presupuesto es opcional) ----
const INSERTAR_TRANSACCION = `
    INSERT INTO transaccion (id_subcuenta, id_presupuesto, descripcion, cantidad, tipo, categoria, fecha)
    VALUES (?, ?, ?, ?, ?, ?, ?)`;

// Un presupuesto siempre es de una subcuenta: una transacción (o recurrente) de otra subcuenta no
// puede quedar etiquetada con él, o contaría en el límite de un dinero que no es el suyo.
function verificarPresupuesto(id_subcuenta, id_presupuesto) {
    if (id_presupuesto == null) return;
    const [p] = consultar('SELECT id_subcuenta FROM presupuesto WHERE id_presupuesto = ?', [id_presupuesto]);
    if (!p) falla('El presupuesto no existe.');
    if (p.id_subcuenta !== id_subcuenta) falla('Ese presupuesto es de otra subcuenta.');
}

const transacciones = {
    // id_presupuesto null = solo las que no están asignadas a ningún presupuesto de esa subcuenta
    listar: ({ id_subcuenta, id_presupuesto }) => consultar(
        id_presupuesto == null
            ? 'SELECT * FROM transaccion WHERE id_subcuenta = ? AND id_presupuesto IS NULL ORDER BY fecha DESC, id_transaccion DESC'
            : 'SELECT * FROM transaccion WHERE id_subcuenta = ? AND id_presupuesto = ? ORDER BY fecha DESC, id_transaccion DESC',
        id_presupuesto == null ? [id_subcuenta] : [id_subcuenta, id_presupuesto]),
    agregar: (t) => enTransaccion(() => {
        verificarPresupuesto(t.id_subcuenta, t.id_presupuesto);
        return insertar(INSERTAR_TRANSACCION,
            [t.id_subcuenta, t.id_presupuesto, t.descripcion, t.cantidad, t.tipo, t.categoria, t.fecha]);
    }),
    // También puede cambiar de subcuenta o de presupuesto (si se registró en el lugar equivocado)
    editar: (t) => enTransaccion(() => {
        verificarPresupuesto(t.id_subcuenta, t.id_presupuesto);
        return insertar(
            `UPDATE transaccion SET id_subcuenta = ?, id_presupuesto = ?, descripcion = ?, cantidad = ?, tipo = ?,
                    categoria = ?, fecha = ?
             WHERE id_transaccion = ?`,
            [t.id_subcuenta, t.id_presupuesto, t.descripcion, t.cantidad, t.tipo, t.categoria, t.fecha, t.id_transaccion]);
    }),
    eliminar: (id) => ejecutar('DELETE FROM transaccion WHERE id_transaccion = ?', [id]),

    // Importa varias de una vez. Se saltan las que ya existen en la subcuenta (misma fecha, descripción,
    // tipo y monto, tengan o no presupuesto), así importar dos veces el mismo estado de cuenta no
    // duplica nada. Se cuentan las repeticiones para no perder dos compras iguales el mismo día.
    importar: ({ id_subcuenta, id_presupuesto, filas }) => enTransaccion(() => {
        verificarPresupuesto(id_subcuenta, id_presupuesto);
        const clave = (t) => [t.fecha, t.descripcion, t.tipo, t.cantidad.toFixed(2)].join('|');
        const existentes = new Map();
        for (const t of consultar('SELECT fecha, descripcion, tipo, cantidad FROM transaccion WHERE id_subcuenta = ?', [id_subcuenta])) {
            existentes.set(clave(t), (existentes.get(clave(t)) || 0) + 1);
        }
        let importadas = 0;
        for (const t of filas) {
            const k = clave(t);
            if (existentes.get(k) > 0) {
                existentes.set(k, existentes.get(k) - 1);
                continue;
            }
            insertar(INSERTAR_TRANSACCION, [id_subcuenta, id_presupuesto, t.descripcion, t.cantidad, t.tipo, t.categoria, t.fecha]);
            importadas++;
        }
        return { importadas, duplicadas: filas.length - importadas };
    }),
};

// ---- Metas de ahorro y sus aportes ----
// Una meta puede ser de una subcuenta (id_subcuenta; la principal es la propia cuenta) o general
// (sin subcuenta). Los aportes no mueven dinero ni cambian el saldo de la subcuenta (el dinero sigue
// en la cuenta), pero lo aportado queda apartado: se descuenta de lo disponible de esa subcuenta y
// por eso no se puede aportar más de lo que hay disponible. Las metas generales no apartan de ninguna
// cuenta. Si la subcuenta se elimina, sus metas se conservan como generales.
function verificarSubcuentaDeMeta(id_subcuenta) {
    if (id_subcuenta !== null && !consultar('SELECT 1 FROM subcuenta WHERE id_subcuenta = ?', [id_subcuenta]).length) {
        falla('La cuenta o subcuenta elegida ya no existe.');
    }
}

// Apartar `cantidad` más en una subcuenta solo se puede si le alcanza lo disponible
function verificarDisponibleParaMeta(id_subcuenta, cantidad) {
    const disponible = disponibleDeSubcuenta(id_subcuenta);
    if (disponible !== null && cantidad > disponible + 0.001) {
        falla(`No alcanza lo disponible en la cuenta de esta meta: hay ${disponible.toFixed(2)} y se quiere apartar ${cantidad.toFixed(2)}.`);
    }
}

const metas = {
    listar: () => {
        const aportes = consultar('SELECT * FROM aporte ORDER BY fecha DESC, id_aporte DESC');
        return consultar(`
            SELECT m.id_meta, m.nombre, m.objetivo, m.fecha_limite, m.id_subcuenta,
                   s.nombre AS subcuenta, s.principal, s.color, c.nombre AS cuenta
            FROM meta m
            LEFT JOIN subcuenta s ON s.id_subcuenta = m.id_subcuenta
            LEFT JOIN cuenta c ON c.id_cuenta = s.id_cuenta
            ORDER BY m.fecha_limite IS NULL, m.fecha_limite, m.nombre`).map((m) => {
            const suyos = aportes.filter((a) => a.id_meta === m.id_meta);
            return {
                ...m,
                aportes: suyos,
                aportado: centavos(suyos.reduce((s, a) => s + a.cantidad, 0)),
                // Lo que aún se puede aportar desde su subcuenta (null en las metas generales)
                disponible: m.id_subcuenta === null ? null : disponibleDeSubcuenta(m.id_subcuenta),
            };
        });
    },
    agregar: (m) => {
        verificarSubcuentaDeMeta(m.id_subcuenta);
        return ejecutar('INSERT INTO meta (nombre, objetivo, fecha_limite, id_subcuenta) VALUES (?, ?, ?, ?)',
            [m.nombre, m.objetivo, m.fecha_limite, m.id_subcuenta]);
    },
    // Al pasar la meta a otra subcuenta, lo ya aportado se aparta allí: tiene que alcanzarle
    editar: (m) => {
        verificarSubcuentaDeMeta(m.id_subcuenta);
        const [actual] = consultar('SELECT id_subcuenta FROM meta WHERE id_meta = ?', [m.id_meta]);
        if (actual && m.id_subcuenta !== null && actual.id_subcuenta !== m.id_subcuenta) {
            const [{ aportado }] = consultar('SELECT COALESCE(SUM(cantidad), 0) AS aportado FROM aporte WHERE id_meta = ?', [m.id_meta]);
            verificarDisponibleParaMeta(m.id_subcuenta, centavos(aportado));
        }
        return ejecutar('UPDATE meta SET nombre = ?, objetivo = ?, fecha_limite = ?, id_subcuenta = ? WHERE id_meta = ?',
            [m.nombre, m.objetivo, m.fecha_limite, m.id_subcuenta, m.id_meta]);
    },
    eliminar: (id) => ejecutar('DELETE FROM meta WHERE id_meta = ?', [id]),
};

// Lo ahorrado en una meta nunca puede quedar negativo
function verificarAportado(id_meta, cambio, mensaje) {
    const [{ total }] = consultar('SELECT COALESCE(SUM(cantidad), 0) AS total FROM aporte WHERE id_meta = ?', [id_meta]);
    if (centavos(total + cambio) < 0) falla(mensaje(centavos(total)));
}

const aportes = {
    // cantidad negativa = retiro
    agregar: (a) => enTransaccion(() => {
        if (a.cantidad < 0) {
            verificarAportado(a.id_meta, a.cantidad, (total) => `Solo hay ${total.toFixed(2)} ahorrados en esta meta.`);
        } else {
            const [meta] = consultar('SELECT id_subcuenta FROM meta WHERE id_meta = ?', [a.id_meta]);
            if (meta && meta.id_subcuenta !== null) verificarDisponibleParaMeta(meta.id_subcuenta, a.cantidad);
        }
        return insertar('INSERT INTO aporte (id_meta, cantidad, fecha) VALUES (?, ?, ?)', [a.id_meta, a.cantidad, a.fecha]);
    }),
    eliminar: (id) => enTransaccion(() => {
        const [aporte] = consultar('SELECT id_meta, cantidad FROM aporte WHERE id_aporte = ?', [id]);
        if (aporte?.cantidad > 0) {
            verificarAportado(aporte.id_meta, -aporte.cantidad,
                () => 'No se puede eliminar este aporte: la meta quedaría en negativo por sus retiros. Elimina primero los retiros.');
        }
        return insertar('DELETE FROM aporte WHERE id_aporte = ?', [id]);
    }),
};

// ---- Movimientos recurrentes (renta, sueldo, suscripciones…): de una subcuenta, presupuesto opcional ----
// Máximo de pagos atrasados por recurrente en cada pasada; lo que falte se registra en la siguiente
const MAX_POR_PASADA = 800;

function registrarOcurrencia(r, fecha) {
    const destino = presupuestoPara(r.id_subcuenta, r.id_presupuesto, fecha);
    insertar(INSERTAR_TRANSACCION, [r.id_subcuenta, destino, r.descripcion, r.cantidad, r.tipo, r.categoria, fecha]);
    return { descripcion: r.descripcion, cantidad: r.cantidad, tipo: r.tipo, fecha };
}

const recurrentes = {
    listar: () => consultar(`
        SELECT r.*, s.nombre AS subcuenta, s.principal, c.nombre AS cuenta, p.nombre AS presupuesto
        FROM recurrente r
        JOIN subcuenta s ON s.id_subcuenta = r.id_subcuenta
        JOIN cuenta c ON c.id_cuenta = s.id_cuenta
        LEFT JOIN presupuesto p ON p.id_presupuesto = r.id_presupuesto
        ORDER BY r.proxima, r.descripcion`),
    // Al crear se cuenta desde la fecha elegida: fecha_inicio = próxima fecha
    agregar: (r) => enTransaccion(() => {
        verificarPresupuesto(r.id_subcuenta, r.id_presupuesto);
        return insertar(
            `INSERT INTO recurrente (id_subcuenta, id_presupuesto, descripcion, cantidad, tipo, categoria, frecuencia, fecha_inicio, generadas, proxima)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
            [r.id_subcuenta, r.id_presupuesto, r.descripcion, r.cantidad, r.tipo, r.categoria, r.frecuencia, r.proxima, r.proxima]);
    }),
    // Si no cambian la fecha ni la frecuencia se conserva la serie, para que un pago del día 31 siga
    // cayendo en 31; si cambian, se cuenta desde la fecha elegida. Al mover la fecha hacia atrás se
    // registran aquí los pagos anteriores a la fecha que tenía, saltando los que ya estaban registrados.
    // Devuelve las transacciones creadas.
    editar: (r) => enTransaccion(() => {
        verificarPresupuesto(r.id_subcuenta, r.id_presupuesto);
        const [actual] = consultar('SELECT * FROM recurrente WHERE id_recurrente = ?', [r.id_recurrente]);
        if (!actual) falla('Recurrente no encontrado.');
        const mismaSerie = r.proxima === actual.proxima && r.frecuencia === actual.frecuencia;
        const fecha_inicio = mismaSerie ? actual.fecha_inicio : r.proxima;
        let generadas = mismaSerie ? actual.generadas : 0;
        let { proxima } = r;

        const dia = hoy();
        const creadas = [];
        for (let i = 0; proxima < actual.proxima && proxima <= dia && i < MAX_POR_PASADA; i++) {
            // Basta con que coincida la descripción o el monto: el recurrente pudo editarse después
            // de registrar ese pago
            const [yaRegistrada] = consultar(
                `SELECT 1 FROM transaccion
                 WHERE id_subcuenta = ? AND tipo = ? AND fecha = ? AND (descripcion = ? OR cantidad = ?) LIMIT 1`,
                [actual.id_subcuenta, actual.tipo, proxima, actual.descripcion, actual.cantidad]);
            if (!yaRegistrada) creadas.push(registrarOcurrencia(r, proxima));
            generadas++;
            proxima = ocurrencia(fecha_inicio, r.frecuencia, generadas);
        }
        db.run(
            `UPDATE recurrente SET id_subcuenta = ?, id_presupuesto = ?, descripcion = ?, cantidad = ?, tipo = ?, categoria = ?,
                    frecuencia = ?, fecha_inicio = ?, generadas = ?, proxima = ?
             WHERE id_recurrente = ?`,
            [r.id_subcuenta, r.id_presupuesto, r.descripcion, r.cantidad, r.tipo, r.categoria, r.frecuencia, fecha_inicio, generadas, proxima,
                r.id_recurrente]);
        return creadas;
    }),
    eliminar: (id) => ejecutar('DELETE FROM recurrente WHERE id_recurrente = ?', [id]),

    // Registra como transacciones todos los recurrentes cuya fecha ya llegó (incluye los atrasados,
    // p. ej. si la app estuvo cerrada varios días). Devuelve las transacciones creadas.
    procesar: () => {
        const dia = hoy();
        const pendientes = consultar('SELECT * FROM recurrente WHERE proxima <= ?', [dia]);
        if (!pendientes.length) return [];
        return enTransaccion(() => {
            const creadas = [];
            for (const r of pendientes) {
                let { generadas, proxima } = r;
                for (let i = 0; proxima <= dia && i < MAX_POR_PASADA; i++) {
                    creadas.push(registrarOcurrencia(r, proxima));
                    generadas++;
                    proxima = ocurrencia(r.fecha_inicio, r.frecuencia, generadas);
                }
                db.run('UPDATE recurrente SET generadas = ?, proxima = ? WHERE id_recurrente = ?',
                    [generadas, proxima, r.id_recurrente]);
            }
            return creadas;
        });
    },
};

// Si el recurrente no tiene presupuesto, nunca se etiqueta uno. Si lo tiene pero no cubre esa fecha
// (p. ej. presupuestos mensuales), se usa el de la misma subcuenta que sí la cubra; si ninguno la
// cubre, se queda en el original.
function presupuestoPara(id_subcuenta, id_presupuesto, fecha) {
    if (id_presupuesto == null) return null;
    const [r] = consultar(`
        SELECT p.id_presupuesto FROM presupuesto p
        WHERE p.id_subcuenta = ?
          AND p.fecha_inicio <= ? AND (p.fecha_final IS NULL OR p.fecha_final >= ?)
        ORDER BY p.id_presupuesto = ? DESC, p.fecha_inicio DESC
        LIMIT 1`, [id_subcuenta, fecha, fecha, id_presupuesto]);
    return r ? r.id_presupuesto : id_presupuesto;
}

// ---- Reportes para las gráficas ----
const reportes = {
    // id_cuenta null = todas las cuentas. Categorías y totales usan desde..hasta;
    // la serie mensual va desde desdeMeses en adelante, sin importar el periodo elegido.
    resumen: ({ id_cuenta, desde, hasta, desdeMeses }) => {
        const filtroCuenta = '(? IS NULL OR s.id_cuenta = ?)';
        const base = 'FROM transaccion t JOIN subcuenta s ON s.id_subcuenta = t.id_subcuenta';
        const [totales] = consultar(`
            SELECT COALESCE(SUM(CASE WHEN t.tipo = 'Ingreso' THEN t.cantidad END), 0) AS ingresos,
                   COALESCE(SUM(CASE WHEN t.tipo = 'Gasto'   THEN t.cantidad END), 0) AS gastos
            ${base} WHERE t.fecha BETWEEN ? AND ? AND ${filtroCuenta}`, [desde, hasta, id_cuenta, id_cuenta]);
        const porCategoria = consultar(`
            SELECT t.categoria, SUM(t.cantidad) AS total, COUNT(*) AS movimientos
            ${base} WHERE t.tipo = 'Gasto' AND t.fecha BETWEEN ? AND ? AND ${filtroCuenta}
            GROUP BY t.categoria ORDER BY total DESC`, [desde, hasta, id_cuenta, id_cuenta]);
        const porMes = consultar(`
            SELECT substr(t.fecha, 1, 7) AS mes,
                   COALESCE(SUM(CASE WHEN t.tipo = 'Ingreso' THEN t.cantidad END), 0) AS ingresos,
                   COALESCE(SUM(CASE WHEN t.tipo = 'Gasto'   THEN t.cantidad END), 0) AS gastos
            ${base} WHERE t.fecha >= ? AND ${filtroCuenta}
            GROUP BY mes ORDER BY mes`, [desdeMeses, id_cuenta, id_cuenta]);
        return { totales, porCategoria, porMes };
    },
};

// Todos los movimientos con su cuenta, subcuenta y presupuesto, para exportar. Cada transferencia
// ocupa dos filas (lo que sale de una cuenta, en negativo, y lo que entra en la otra), así que la
// suma por cuenta coincide con lo que se movió en ella.
const todosLosMovimientos = () => {
    const transferencia = (propia, otra, signo, texto) => `
        SELECT c.nombre, CASE WHEN s.principal = 1 THEN '' ELSE s.nombre END, NULL, tr.fecha,
               CASE WHEN tr.descripcion = '' THEN '' ELSE tr.descripcion || ' · ' END || '${texto} ' || co.nombre
                   || CASE WHEN o.principal = 1 THEN '' ELSE ' › ' || o.nombre END,
               '', 'Transferencia', ${signo} * tr.cantidad, 1, tr.id_transferencia
        FROM transferencia tr
        JOIN subcuenta s ON s.id_subcuenta = tr.${propia}
        JOIN cuenta c ON c.id_cuenta = s.id_cuenta
        JOIN subcuenta o ON o.id_subcuenta = tr.${otra}
        JOIN cuenta co ON co.id_cuenta = o.id_cuenta`;
    return consultar(`
    SELECT c.nombre AS cuenta, CASE WHEN s.principal = 1 THEN '' ELSE s.nombre END AS subcuenta, p.nombre AS presupuesto,
           t.fecha AS fecha, t.descripcion AS descripcion, t.categoria AS categoria, t.tipo AS tipo, t.cantidad AS cantidad,
           0 AS orden, t.id_transaccion AS id
    FROM transaccion t
    JOIN subcuenta s ON s.id_subcuenta = t.id_subcuenta
    JOIN cuenta c ON c.id_cuenta = s.id_cuenta
    LEFT JOIN presupuesto p ON p.id_presupuesto = t.id_presupuesto
    UNION ALL ${transferencia('id_subcuenta_origen', 'id_subcuenta_destino', -1, 'Transferencia a')}
    UNION ALL ${transferencia('id_subcuenta_destino', 'id_subcuenta_origen', 1, 'Transferencia desde')}
    ORDER BY fecha, orden, id, cantidad`);
};

// Transacciones (sin transferencias) entre dos fechas incluidas, con su cuenta y subcuenta; las más
// recientes primero. Solo lectura, para el asistente (no se expone como canal IPC).
const transaccionesEntre = (desde, hasta) => consultar(`
    SELECT t.fecha, t.descripcion, t.cantidad, t.tipo, t.categoria, t.id_subcuenta,
           s.id_cuenta, s.nombre AS subcuenta, s.principal, c.nombre AS cuenta
    FROM transaccion t
    JOIN subcuenta s ON s.id_subcuenta = t.id_subcuenta
    JOIN cuenta c ON c.id_cuenta = s.id_cuenta
    WHERE t.fecha BETWEEN ? AND ?
    ORDER BY t.fecha DESC, t.id_transaccion DESC`, [desde, hasta]);

// Transferencias entre dos fechas incluidas, con el nombre de su origen y su destino. Solo lectura,
// para el asistente.
const transferenciasEntre = (desde, hasta) => consultar(`
    SELECT tr.fecha, tr.descripcion, tr.cantidad, tr.id_subcuenta_origen, tr.id_subcuenta_destino,
           CASE WHEN o.principal = 1 THEN co.nombre ELSE co.nombre || ' › ' || o.nombre END AS origen,
           CASE WHEN d.principal = 1 THEN cd.nombre ELSE cd.nombre || ' › ' || d.nombre END AS destino
    FROM transferencia tr
    JOIN subcuenta o ON o.id_subcuenta = tr.id_subcuenta_origen
    JOIN subcuenta d ON d.id_subcuenta = tr.id_subcuenta_destino
    JOIN cuenta co ON co.id_cuenta = o.id_cuenta
    JOIN cuenta cd ON cd.id_cuenta = d.id_cuenta
    WHERE tr.fecha BETWEEN ? AND ?
    ORDER BY tr.fecha DESC, tr.id_transferencia DESC`, [desde, hasta]);

module.exports = {
    abrir,
    // Cada grupo se expone a la interfaz como canales IPC "grupo:operación" (ver main.js)
    grupos: { cuentas, subcuentas, transferencias, presupuestos, transacciones, movimientos, metas, aportes, recurrentes, reportes },
    todosLosMovimientos,
    transaccionesEntre,
    transferenciasEntre,
    ruta: () => dbPath,
};
