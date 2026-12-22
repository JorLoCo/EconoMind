const { app, BrowserWindow, ipcMain, Menu, shell, protocol, net, session, dialog, Notification, clipboard, nativeTheme } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const db = require('./db');
const { reglas, ErrorValidacion } = require('./validar');
const { generarCsv, leerCsv, MAX_FILAS } = require('./csv');
const { hoy } = require('./fechas');
const { crearAsistente, ErrorAsistente } = require('./asistente');

// La interfaz se sirve desde app://economind/ en lugar de file:// (recomendación de seguridad de Electron)
const ESQUEMA = 'app';
const HOST = 'economind';
const ORIGEN = `${ESQUEMA}://${HOST}`;
const CARPETA_UI = path.join(__dirname, 'renderer');

protocol.registerSchemesAsPrivileged([
    { scheme: ESQUEMA, privileges: { standard: true, secure: true } },
]);

app.enableSandbox();

// Solo una instancia: dos ventanas escribiendo el mismo archivo perderían datos
if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    app.on('second-instance', () => {
        const win = BrowserWindow.getAllWindows()[0];
        if (win) {
            if (win.isMinimized()) win.restore();
            win.focus();
        }
    });
    app.whenReady().then(iniciar);
}

function registrarProtocolo() {
    protocol.handle(ESQUEMA, (req) => {
        const url = new URL(req.url);
        const archivo = path.normalize(path.join(CARPETA_UI, decodeURIComponent(url.pathname)));
        // Evita salir de la carpeta de la interfaz (../../etc)
        if (url.host !== HOST || !archivo.startsWith(CARPETA_UI + path.sep) || !fs.existsSync(archivo)) {
            return new Response('No encontrado', { status: 404 });
        }
        return net.fetch(pathToFileURL(archivo).toString());
    });
}

function crearVentana() {
    const win = new BrowserWindow({
        width: 1200,
        height: 780,
        minWidth: 900,
        minHeight: 600,
        title: 'EconoMind',
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#12181E' : '#ECF0F1',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webviewTag: false,
            spellcheck: false,
            devTools: !app.isPackaged,
        },
    });
    manejarZoom(win.webContents);
    win.loadURL(`${ORIGEN}/index.html`);
}

// ---- Apariencia ----
// Clara, oscura o la de Windows. La interfaz solo sigue a prefers-color-scheme; la preferencia se
// guarda aparte de la base de datos y se aplica antes de abrir la ventana.
const TEMAS = { sistema: 'system', claro: 'light', oscuro: 'dark' };
const rutaApariencia = () => path.join(app.getPath('userData'), 'apariencia.json');
let tema = 'sistema';

function cargarTema() {
    try {
        const guardado = JSON.parse(fs.readFileSync(rutaApariencia(), 'utf8')).tema;
        if (Object.hasOwn(TEMAS, guardado)) tema = guardado;
    } catch {
        // Aún no se ha elegido: se sigue a Windows
    }
    nativeTheme.themeSource = TEMAS[tema];
}

function registrarTema() {
    ipcMain.handle('app:tema', (evento) => (remitenteValido(evento)
        ? { ok: true, datos: tema } : { ok: false, error: 'Origen no permitido.' }));
    ipcMain.handle('app:guardarTema', (evento, nuevo) => {
        if (!remitenteValido(evento)) return { ok: false, error: 'Origen no permitido.' };
        if (typeof nuevo !== 'string' || !Object.hasOwn(TEMAS, nuevo)) return { ok: false, error: 'Apariencia no válida.' };
        tema = nuevo;
        nativeTheme.themeSource = TEMAS[tema];
        try {
            fs.writeFileSync(rutaApariencia(), JSON.stringify({ tema }), 'utf8');
        } catch (err) {
            console.error('[apariencia]', err);
            return { ok: false, error: 'No se pudo guardar la apariencia.' };
        }
        return { ok: true, datos: tema };
    });
}

// Zoom con Ctrl y +, − o 0, y con Ctrl + rueda (sin menú, Electron no trae estos atajos)
const ZOOM_MINIMO = 0.75;
const ZOOM_MAXIMO = 2;

function manejarZoom(contenido) {
    const ajustar = (paso) => {
        const factor = paso === 0 ? 1 : contenido.getZoomFactor() + paso;
        contenido.setZoomFactor(Math.min(ZOOM_MAXIMO, Math.max(ZOOM_MINIMO, Math.round(factor * 100) / 100)));
    };
    contenido.on('before-input-event', (e, tecla) => {
        if (tecla.type !== 'keyDown' || !tecla.control || tecla.alt || tecla.meta) return;
        const paso = { '+': 0.1, '=': 0.1, '-': -0.1, 0: 0 }[tecla.key];
        if (paso === undefined) return;
        e.preventDefault();
        ajustar(paso);
    });
    contenido.on('zoom-changed', (_e, direccion) => ajustar(direccion === 'in' ? 0.1 : -0.1));
}

// Solo se aceptan mensajes IPC de nuestra propia interfaz
function remitenteValido(evento) {
    // (URL.origin da "null" para esquemas propios, por eso se compara esquema y host)
    try {
        const url = new URL(evento.senderFrame.url);
        return url.protocol === `${ESQUEMA}:` && url.host === HOST;
    } catch {
        return false;
    }
}

function registrarIpc() {
    for (const [grupo, ops] of Object.entries(db.grupos)) {
        for (const [op, fn] of Object.entries(ops)) {
            const canal = `${grupo}:${op}`;
            const validar = reglas[canal];
            if (!validar) throw new Error(`Falta la regla de validación para ${canal}`);
            ipcMain.handle(canal, (evento, arg) => {
                if (!remitenteValido(evento)) return { ok: false, error: 'Origen no permitido.' };
                try {
                    return { ok: true, datos: fn(validar(arg)) };
                } catch (err) {
                    if (err instanceof ErrorValidacion) return { ok: false, error: err.message };
                    console.error(`[${canal}]`, err);
                    return { ok: false, error: 'No se pudo completar la operación.' };
                }
            });
        }
    }
    ipcMain.handle('app:abrirCarpetaDatos', (evento) => {
        if (remitenteValido(evento)) shell.showItemInFolder(db.ruta());
    });
    manejarGuardado('app:exportarCsv', {
        nombre: `economind-movimientos-${hoy()}.csv`,
        filtros: [{ name: 'CSV (Excel)', extensions: ['csv'] }],
        escribir: (destino) => fs.writeFileSync(destino, generarCsv(db.todosLosMovimientos()), 'utf8'),
    });
    manejarGuardado('app:respaldar', {
        nombre: `economind-respaldo-${hoy()}.sqlite`,
        filtros: [{ name: 'Respaldo de EconoMind', extensions: ['sqlite'] }],
        // El archivo se guarda después de cada cambio, así que copiarlo basta
        escribir: (destino) => fs.copyFileSync(db.ruta(), destino),
    });

    // Pide un CSV del banco y devuelve { nombre, filas } (texto sin interpretar), o null si se canceló.
    // La interfaz decide qué columna es qué; lo que se guarde pasa después por transacciones:importar.
    ipcMain.handle('app:leerCsv', async (evento) => {
        if (!remitenteValido(evento)) return { ok: false, error: 'Origen no permitido.' };
        const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.fromWebContents(evento.sender), {
            properties: ['openFile'],
            filters: [{ name: 'Estado de cuenta (CSV)', extensions: ['csv', 'txt'] }],
        });
        if (canceled || !filePaths.length) return { ok: true, datos: null };
        try {
            if (fs.statSync(filePaths[0]).size > MAX_CSV_BYTES) {
                return { ok: false, error: 'El archivo es demasiado grande (máximo 10 MB).' };
            }
            const filas = leerCsv(fs.readFileSync(filePaths[0]));
            if (filas.length > MAX_FILAS) {
                return { ok: false, error: `El archivo tiene más de ${MAX_FILAS.toLocaleString('es-MX')} filas. Divídelo en partes más pequeñas.` };
            }
            return { ok: true, datos: { nombre: path.basename(filePaths[0]), filas } };
        } catch (err) {
            console.error('[app:leerCsv]', err);
            return { ok: false, error: 'No se pudo leer el archivo.' };
        }
    });
    registrarAsistente();
    registrarTema();

    // Copiar texto al portapapeles (la interfaz no tiene permiso de hacerlo por sí misma)
    ipcMain.handle('app:copiar', (evento, texto) => {
        if (!remitenteValido(evento)) return { ok: false, error: 'Origen no permitido.' };
        if (typeof texto !== 'string' || texto.length > 200000) return { ok: false, error: 'No se pudo copiar.' };
        clipboard.writeText(texto);
        return { ok: true };
    });
}

// ---- Asistente (modelo de IA local en LM Studio; solo lee los datos) ----
// Mientras responde, el texto y lo que está consultando llegan a la interfaz por "asistente:evento".
const MAX_PREGUNTA = 1000;

function registrarAsistente() {
    const asistente = crearAsistente({ db, carpetaDatos: app.getPath('userData') });
    const manejar = (canal, fn) => ipcMain.handle(canal, async (evento, arg) => {
        if (!remitenteValido(evento)) return { ok: false, error: 'Origen no permitido.' };
        try {
            return { ok: true, datos: await fn(arg, evento) };
        } catch (err) {
            if (err instanceof ErrorAsistente) return { ok: false, error: err.message };
            console.error(`[${canal}]`, err);
            return { ok: false, error: 'No se pudo completar la operación.' };
        }
    });
    const avisar = (evento) => (datos) => {
        if (!evento.sender.isDestroyed()) evento.sender.send('asistente:evento', datos);
    };

    manejar('asistente:preguntar', (texto, evento) => {
        if (typeof texto !== 'string' || !texto.trim()) throw new ErrorAsistente('Escribe una pregunta.');
        if (texto.length > MAX_PREGUNTA) throw new ErrorAsistente(`La pregunta no puede tener más de ${MAX_PREGUNTA} caracteres.`);
        return asistente.preguntar(texto.trim(), avisar(evento));
    });
    manejar('asistente:resumen', (mes, evento) => {
        if (typeof mes !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new ErrorAsistente('Mes inválido.');
        return asistente.resumen(mes, avisar(evento));
    });
    manejar('asistente:explicar', (a, evento) => {
        const fecha = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
        if (typeof a !== 'object' || a === null || !fecha(a.desde) || !fecha(a.hasta) || a.hasta < a.desde
            || !(a.id_cuenta === null || (Number.isSafeInteger(a.id_cuenta) && a.id_cuenta > 0))
            || typeof a.etiqueta !== 'string' || !a.etiqueta.trim() || a.etiqueta.length > 200) {
            throw new ErrorAsistente('Periodo inválido.');
        }
        return asistente.explicar({ desde: a.desde, hasta: a.hasta, id_cuenta: a.id_cuenta, etiqueta: a.etiqueta.trim() }, avisar(evento));
    });
    manejar('asistente:conversacion', () => asistente.conversacion());
    manejar('asistente:cancelar', () => asistente.cancelar());
    manejar('asistente:reiniciar', () => asistente.reiniciar());
    manejar('asistente:restaurar', () => asistente.restaurar());
    manejar('asistente:config', () => asistente.config());
    manejar('asistente:guardarConfig', (c) => asistente.guardarConfig(c));
    manejar('asistente:modelos', (url) => {
        if (url !== undefined && typeof url !== 'string') throw new ErrorAsistente('Dirección inválida.');
        return asistente.modelos(url);
    });
}

const MAX_CSV_BYTES = 10 * 1024 * 1024;

// Canal que pide al usuario dónde guardar un archivo y lo escribe.
// Responde la ruta guardada, o null si el usuario canceló.
function manejarGuardado(canal, { nombre, filtros, escribir }) {
    ipcMain.handle(canal, async (evento) => {
        if (!remitenteValido(evento)) return { ok: false, error: 'Origen no permitido.' };
        const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.fromWebContents(evento.sender), {
            defaultPath: path.join(app.getPath('documents'), nombre),
            filters: filtros,
        });
        if (canceled || !filePath) return { ok: true, datos: null };
        try {
            escribir(filePath);
            return { ok: true, datos: filePath };
        } catch (err) {
            console.error(`[${canal}]`, err);
            return { ok: false, error: 'No se pudo guardar el archivo.' };
        }
    });
}

// ---- Movimientos recurrentes y recordatorios ----
// Al abrir la app y luego cada hora: se registran los pagos cuya fecha ya llegó,
// y una vez al día se avisa de los que vienen en los próximos días.
const DIAS_AVISO = 3;
let diaAvisado = null;

function revisarRecurrentes() {
    let creadas;
    try {
        creadas = db.grupos.recurrentes.procesar();
    } catch (err) {
        console.error('[recurrentes]', err);
        return;
    }
    if (creadas.length) {
        const nombres = [...new Set(creadas.map((t) => t.descripcion))].join(', ');
        notificar(creadas.length === 1 ? 'Se registró un movimiento recurrente' :
            `Se registraron ${creadas.length} movimientos recurrentes`, nombres);
        BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('datos:actualizados'));
    }

    if (diaAvisado === hoy()) return;
    diaAvisado = hoy();
    const limite = hoy(DIAS_AVISO);
    const proximos = db.grupos.recurrentes.listar().filter((r) => r.proxima <= limite);
    if (proximos.length) {
        notificar('Próximos movimientos', proximos.map((r) => `${r.descripcion} (${cuando(r.proxima)})`).join(', '));
    }
}

function cuando(fecha) {
    if (fecha === hoy(1)) return 'mañana';
    const [, m, d] = fecha.split('-');
    return `${d}/${m}`;
}

function notificar(titulo, cuerpo) {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: titulo, body: cuerpo });
    n.on('click', () => {
        const win = BrowserWindow.getAllWindows()[0];
        if (win) {
            if (win.isMinimized()) win.restore();
            win.focus();
        }
    });
    n.show();
}

// Bloquea navegación a otros sitios, ventanas nuevas, webviews y permisos (cámara, micrófono, etc.)
function endurecer() {
    session.defaultSession.setPermissionRequestHandler((_wc, _permiso, responder) => responder(false));
    session.defaultSession.setPermissionCheckHandler(() => false);

    app.on('web-contents-created', (_e, contenido) => {
        contenido.on('will-navigate', (e, url) => {
            if (!url.startsWith(ORIGEN + '/')) e.preventDefault();
        });
        contenido.on('will-redirect', (e, url) => {
            if (!url.startsWith(ORIGEN + '/')) e.preventDefault();
        });
        contenido.on('will-attach-webview', (e) => e.preventDefault());
        contenido.setWindowOpenHandler(() => ({ action: 'deny' }));
    });
}

async function iniciar() {
    endurecer();
    registrarProtocolo();
    cargarTema();
    try {
        await db.abrir(app.getPath('userData'));
    } catch (err) {
        dialog.showErrorBox('EconoMind no pudo abrir tus datos', err.message);
        app.quit();
        return;
    }
    registrarIpc();
    Menu.setApplicationMenu(null);
    // Necesario en Windows para que las notificaciones muestren el nombre de la app
    app.setAppUserModelId('com.economind.app');
    crearVentana();
    revisarRecurrentes();
    setInterval(revisarRecurrentes, 60 * 60 * 1000);

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) crearVentana();
    });
}

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
