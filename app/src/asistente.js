// Asistente: responde preguntas sobre tus finanzas con un modelo de IA que corre en tu computadora
// (LM Studio u otro servidor local compatible con la API de OpenAI).
// Solo lee: sus herramientas consultan la base de datos y nunca la modifican. Las sumas y los
// totales los calcula la app; el modelo solo elige qué consultar y lo explica.
const fs = require('fs');
const path = require('path');
const { hoy } = require('./fechas');
const { CATEGORIAS } = require('./validar');

class ErrorAsistente extends Error {}

// ---------------- Configuración ----------------
// Se guarda en asistente.json, junto a la base de datos
const CONFIG_INICIAL = { url: 'http://localhost:1234', modelo: '' };

// Solo servidores en esta misma computadora: así tus datos nunca salen de ella
function urlLocal(texto) {
    let url;
    try {
        url = new URL(texto);
    } catch {
        return null;
    }
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
    return url.origin;
}

// ---------------- Formato ----------------
const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const centavos = (n) => Math.round(n * 100) / 100 || 0;
const pesos = (n) => dinero.format(centavos(n));
// Diferencia con signo: +$120.00 / −$80.00
const diferencia = (n) => `${centavos(n) < 0 ? '−' : '+'}${dinero.format(Math.abs(centavos(n)))}`;

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre',
    'octubre', 'noviembre', 'diciembre'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const dosDigitos = (n) => String(n).padStart(2, '0');
const ultimoDia = (anio, mes) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();
const nombreMes = (anio, mes) => `${MESES[mes - 1]} ${anio}`;
// "3 nov" (con año si no es el actual)
function fechaCorta(iso) {
    const [a, m, d] = iso.split('-').map(Number);
    return `${d} ${MESES[m - 1].slice(0, 3)}${String(a) === hoy().slice(0, 4) ? '' : ` ${a}`}`;
}
const diasEntre = (desde, hasta) => Math.round((Date.parse(hasta) - Date.parse(desde)) / 86400000) + 1;

// Quita acentos y mayúsculas para que "cafe" encuentre "Café"
const normalizar = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Las descripciones vienen del usuario o del banco: una sola línea, corta y sin el separador
const limpiar = (s, max = 60) => String(s).replace(/[\r\n|]+/g, ' ').slice(0, max);

const nombreCuenta = (t) => (t.principal ? t.cuenta : `${t.cuenta} › ${t.subcuenta}`);
const lineaMovimiento = (t) =>
    `- ${t.fecha} | ${limpiar(t.descripcion)} | ${t.categoria} | ${t.tipo} ${pesos(t.cantidad)} | ${limpiar(nombreCuenta(t), 40)}`;

const sumar = (filas, tipo) => centavos(filas.filter((t) => t.tipo === tipo).reduce((s, t) => s + t.cantidad, 0));

function porCategoria(filas) {
    const totales = new Map();
    for (const t of filas) {
        if (t.tipo !== 'Gasto') continue;
        const c = totales.get(t.categoria) || { total: 0, movimientos: 0 };
        c.total += t.cantidad;
        c.movimientos++;
        totales.set(t.categoria, c);
    }
    return totales;
}

// ---------------- Herramientas ----------------
// El modelo recibe errores como texto para que pueda corregir la llamada
class ErrorHerramienta extends Error {}

function fechaArg(v, nombre) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))
        || new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) !== v) {
        throw new ErrorHerramienta(`"${nombre}" debe ser una fecha AAAA-MM-DD válida.`);
    }
    return v;
}

function rango(a, campoDesde = 'desde', campoHasta = 'hasta') {
    const desde = fechaArg(a[campoDesde], campoDesde);
    const hasta = fechaArg(a[campoHasta], campoHasta);
    return desde <= hasta ? { desde, hasta } : { desde: hasta, hasta: desde };
}

// Aplica los filtros opcionales y devuelve las filas y una descripción de lo que se filtró
function filtrar(db, filas, { tipo, categoria, texto, cuenta }) {
    const notas = [];
    if (cuenta) {
        const q = normalizar(cuenta);
        const cuentas = db.grupos.subcuentas.todos();
        const deCuenta = cuentas.filter((s) => normalizar(s.cuenta).includes(q));
        const subcuentas = deCuenta.length ? deCuenta : cuentas.filter((s) => !s.principal && normalizar(s.nombre).includes(q));
        if (!subcuentas.length) {
            const nombres = [...new Set(cuentas.map((s) => s.cuenta))].join(', ');
            throw new ErrorHerramienta(`No hay ninguna cuenta llamada "${limpiar(cuenta, 40)}". Las cuentas son: ${nombres}.`);
        }
        const ids = new Set(subcuentas.map((s) => s.id_subcuenta));
        filas = filas.filter((t) => ids.has(t.id_subcuenta));
        notas.push(`cuenta "${limpiar(cuenta, 40)}"`);
    }
    if (tipo === 'Gasto' || tipo === 'Ingreso') {
        filas = filas.filter((t) => t.tipo === tipo);
        notas.push(`tipo ${tipo}`);
    }
    if (categoria) {
        const cat = CATEGORIAS.find((c) => normalizar(c) === normalizar(categoria));
        if (cat) {
            filas = filas.filter((t) => t.categoria === cat);
            notas.push(`categoría ${cat}`);
        } else if (!texto) {
            // No es una categoría (p. ej. "Uber"): se busca en la descripción
            texto = categoria;
        }
    }
    if (texto) {
        const q = normalizar(texto);
        filas = filas.filter((t) => normalizar(t.descripcion).includes(q));
        notas.push(`descripción contiene "${limpiar(texto, 40)}"`);
    }
    return { filas, filtros: notas.length ? notas.join('; ') : 'ninguno' };
}

const PROPIEDADES_FILTRO = {
    tipo: { type: 'string', enum: ['Gasto', 'Ingreso'], description: 'Solo gastos o solo ingresos. Omítelo para ambos.' },
    categoria: { type: 'string', enum: CATEGORIAS },
    texto: { type: 'string', description: 'Palabra a buscar en la descripción (p. ej. "uber", "netflix").' },
    cuenta: { type: 'string', description: 'Nombre de la cuenta o subcuenta. Omítelo para todas.' },
};

const herramientas = {
    buscar_movimientos: {
        descripcion: 'Lista gastos e ingresos entre dos fechas, con filtros opcionales, y da sus totales.',
        parametros: {
            desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD' },
            hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD (incluida)' },
            ...PROPIEDADES_FILTRO,
            orden: { type: 'string', enum: ['recientes', 'mayor_monto'], description: 'Cómo ordenar la lista. Por defecto, recientes.' },
            limite: { type: 'integer', description: 'Cuántos movimientos mostrar (1 a 30). Por defecto, 20.' },
        },
        requeridos: ['desde', 'hasta'],
        estado: (a) => `Buscando movimientos del ${fechaCorta(a.desde)} al ${fechaCorta(a.hasta)}`,
        ejecutar(db, a) {
            const { desde, hasta } = rango(a);
            const { filas, filtros } = filtrar(db, db.transaccionesEntre(desde, hasta), a);
            const limite = Math.min(Math.max(Number.parseInt(a.limite, 10) || 20, 1), 30);
            const orden = a.orden === 'mayor_monto' ? 'de mayor a menor monto' : 'los más recientes primero';
            const lista = a.orden === 'mayor_monto' ? [...filas].sort((x, y) => y.cantidad - x.cantidad) : filas;
            const partes = [
                `Periodo: ${desde} a ${hasta}. Filtros: ${filtros}.`,
                `Movimientos encontrados: ${filas.length}. Total de gastos: ${pesos(sumar(filas, 'Gasto'))}. Total de ingresos: ${pesos(sumar(filas, 'Ingreso'))}.`,
            ];
            if (filas.length) {
                partes.push(filas.length > limite
                    ? `Se muestran ${limite} de ${filas.length}, ${orden} (los totales sí incluyen todos):`
                    : `Lista, ${orden}:`);
                partes.push(...lista.slice(0, limite).map(lineaMovimiento));
            }
            return partes.join('\n');
        },
    },

    totales_por_categoria: {
        descripcion: 'Suma los gastos de cada categoría entre dos fechas, de mayor a menor.',
        parametros: {
            desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD' },
            hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD (incluida)' },
            cuenta: PROPIEDADES_FILTRO.cuenta,
        },
        requeridos: ['desde', 'hasta'],
        estado: (a) => `Sumando gastos por categoría del ${fechaCorta(a.desde)} al ${fechaCorta(a.hasta)}`,
        ejecutar(db, a) {
            const { desde, hasta } = rango(a);
            const { filas, filtros } = filtrar(db, db.transaccionesEntre(desde, hasta), { cuenta: a.cuenta });
            const total = sumar(filas, 'Gasto');
            const categorias = [...porCategoria(filas)].sort((x, y) => y[1].total - x[1].total);
            if (!categorias.length) return `No hay gastos del ${desde} al ${hasta} (filtros: ${filtros}).`;
            return [
                `Gastos por categoría del ${desde} al ${hasta} (filtros: ${filtros}). Total: ${pesos(total)}.`,
                ...categorias.map(([cat, c]) =>
                    `- ${cat}: ${pesos(c.total)} (${Math.round((c.total / total) * 100)}%, ${c.movimientos} movimientos)`),
            ].join('\n');
        },
    },

    comparar_periodos: {
        descripcion: 'Compara ingresos, gastos y gasto por categoría de un periodo contra otro periodo base.',
        parametros: {
            desde: { type: 'string', description: 'Inicio del periodo a revisar, AAAA-MM-DD' },
            hasta: { type: 'string', description: 'Fin del periodo a revisar, AAAA-MM-DD' },
            base_desde: { type: 'string', description: 'Inicio del periodo con el que se compara, AAAA-MM-DD' },
            base_hasta: { type: 'string', description: 'Fin del periodo con el que se compara, AAAA-MM-DD' },
            cuenta: PROPIEDADES_FILTRO.cuenta,
        },
        requeridos: ['desde', 'hasta', 'base_desde', 'base_hasta'],
        estado: () => 'Comparando periodos',
        ejecutar(db, a) {
            const periodo = rango(a);
            const base = rango(a, 'base_desde', 'base_hasta');
            const filas = (r) => filtrar(db, db.transaccionesEntre(r.desde, r.hasta), { cuenta: a.cuenta }).filas;
            return [
                `Periodo: ${periodo.desde} a ${periodo.hasta} (${diasEntre(periodo.desde, periodo.hasta)} días). ` +
                `Base: ${base.desde} a ${base.hasta} (${diasEntre(base.desde, base.hasta)} días).`,
                ...comparacion(filas(periodo), filas(base), 'periodo', 'base'),
            ].join('\n');
        },
    },

    gastos_por_mes: {
        descripcion: 'Gastos e ingresos de cada mes en los últimos meses (incluido el actual), para ver tendencias.',
        parametros: {
            meses: { type: 'integer', description: 'Cuántos meses revisar (1 a 24). Por defecto, 6.' },
            ...PROPIEDADES_FILTRO,
        },
        requeridos: [],
        estado: (a) => `Revisando los últimos ${Math.min(Math.max(Number.parseInt(a.meses, 10) || 6, 1), 24)} meses`,
        ejecutar(db, a) {
            const meses = Math.min(Math.max(Number.parseInt(a.meses, 10) || 6, 1), 24);
            const [anio, mes] = hoy().split('-').map(Number);
            const inicio = new Date(Date.UTC(anio, mes - meses, 1));
            const desde = inicio.toISOString().slice(0, 10);
            const { filas, filtros } = filtrar(db, db.transaccionesEntre(desde, hoy()), a);
            const lineas = [];
            let sumaGastos = 0;
            for (let i = 0; i < meses; i++) {
                const d = new Date(Date.UTC(anio, mes - meses + i, 1));
                const clave = d.toISOString().slice(0, 7);
                const suyas = filas.filter((t) => t.fecha.startsWith(clave));
                const gastos = sumar(suyas, 'Gasto');
                sumaGastos += gastos;
                const enCurso = i === meses - 1 ? ` (en curso, hasta el día ${Number(hoy().slice(8))})` : '';
                lineas.push(`- ${nombreMes(d.getUTCFullYear(), d.getUTCMonth() + 1)}${enCurso}: gastos ${pesos(gastos)}, ingresos ${pesos(sumar(suyas, 'Ingreso'))}`);
            }
            return [
                `Por mes, últimos ${meses} meses (filtros: ${filtros}):`,
                ...lineas,
                `Promedio mensual de gastos: ${pesos(sumaGastos / meses)}.`,
            ].join('\n');
        },
    },

    saldos: {
        descripcion: 'Saldo actual de cada cuenta y subcuenta, y el total.',
        parametros: {},
        requeridos: [],
        estado: () => 'Revisando tus saldos',
        ejecutar(db) {
            const cuentas = db.grupos.cuentas.listar();
            if (!cuentas.length) return 'No hay cuentas registradas.';
            const subcuentas = db.grupos.subcuentas.todos();
            const lineas = [`Saldo total de todas las cuentas: ${pesos(cuentas.reduce((s, c) => s + c.saldo, 0))}.`];
            for (const c of cuentas) {
                lineas.push(`- ${limpiar(c.nombre, 40)} (${c.tipo}): ${pesos(c.saldo)}${c.apartado > 0 ? `, incluye ${pesos(c.apartado)} apartado en metas` : ''}`);
                const suyas = subcuentas.filter((s) => s.id_cuenta === c.id_cuenta);
                if (suyas.length < 2) continue;
                for (const s of suyas) {
                    const disponible = s.apartado > 0 ? ` (disponible ${pesos(s.saldo - s.apartado)})` : '';
                    lineas.push(`  - ${s.principal ? 'General' : limpiar(s.nombre, 40)}: ${pesos(s.saldo)}${disponible}`);
                }
            }
            return lineas.join('\n');
        },
    },

    resumen_del_mes: {
        descripcion: 'Resumen de un mes: ingresos, gastos, cambios contra el mes anterior, gastos más grandes y presupuestos.',
        parametros: {
            mes: { type: 'string', description: 'Mes en formato AAAA-MM' },
        },
        requeridos: ['mes'],
        estado: (a) => {
            const [anio, mes] = String(a.mes).split('-').map(Number);
            return MESES[mes - 1] ? `Preparando el resumen de ${nombreMes(anio, mes)}` : 'Preparando el resumen';
        },
        ejecutar: (db, a) => resumenDelMes(db, a.mes),
    },
};

// Totales y gasto por categoría de dos grupos de movimientos, uno contra otro
function comparacion(filas, filasBase, etiqueta, etiquetaBase) {
    const lineas = [];
    for (const [nombre, tipo] of [['Ingresos', 'Ingreso'], ['Gastos', 'Gasto']]) {
        const a = sumar(filas, tipo);
        const b = sumar(filasBase, tipo);
        lineas.push(`${nombre}: ${pesos(a)} en ${etiqueta}, ${pesos(b)} en ${etiquetaBase} (diferencia ${diferencia(a - b)}).`);
    }
    const balance = sumar(filas, 'Ingreso') - sumar(filas, 'Gasto');
    const balanceBase = sumar(filasBase, 'Ingreso') - sumar(filasBase, 'Gasto');
    lineas.push(`Balance: ${diferencia(balance)} en ${etiqueta}, ${diferencia(balanceBase)} en ${etiquetaBase}.`);

    const actual = porCategoria(filas);
    const anterior = porCategoria(filasBase);
    const categorias = [...new Set([...actual.keys(), ...anterior.keys()])]
        .map((cat) => ({ cat, a: centavos(actual.get(cat)?.total || 0), b: centavos(anterior.get(cat)?.total || 0) }))
        .sort((x, y) => Math.abs(y.a - y.b) - Math.abs(x.a - x.b));
    if (categorias.length) {
        lineas.push(`Gasto por categoría (${etiqueta} vs ${etiquetaBase}), de mayor a menor cambio:`);
        for (const { cat, a, b } of categorias) {
            const pct = b > 0 ? `, ${a >= b ? '+' : '−'}${Math.round((Math.abs(a - b) / b) * 100)}%` : a > 0 ? ', no hubo en la base' : '';
            lineas.push(`- ${cat}: ${pesos(a)} vs ${pesos(b)} (${diferencia(a - b)}${pct})`);
        }
    }
    return lineas;
}

function resumenDelMes(db, mesArg) {
    if (typeof mesArg !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mesArg)) {
        throw new ErrorHerramienta('"mes" debe tener el formato AAAA-MM.');
    }
    const [anio, mes] = mesArg.split('-').map(Number);
    const hoyIso = hoy();
    const inicio = `${mesArg}-01`;
    if (inicio > hoyIso) throw new ErrorHerramienta('Ese mes todavía no empieza.');
    const finMes = `${mesArg}-${dosDigitos(ultimoDia(anio, mes))}`;
    const enCurso = finMes >= hoyIso;
    const fin = enCurso ? hoyIso : finMes;

    // Un mes en curso se compara con los mismos días del mes anterior, para que sea justo
    const [anioB, mesB] = mes === 1 ? [anio - 1, 12] : [anio, mes - 1];
    const claveB = `${anioB}-${dosDigitos(mesB)}`;
    const diaFinB = enCurso ? Math.min(Number(fin.slice(8)), ultimoDia(anioB, mesB)) : ultimoDia(anioB, mesB);
    const inicioB = `${claveB}-01`;
    const finB = `${claveB}-${dosDigitos(diaFinB)}`;

    const filas = db.transaccionesEntre(inicio, fin);
    const filasB = db.transaccionesEntre(inicioB, finB);
    const etiqueta = nombreMes(anio, mes);
    const etiquetaB = nombreMes(anioB, mesB);

    const lineas = [
        enCurso
            ? `Resumen de ${etiqueta}, mes en curso (del 1 al ${Number(fin.slice(8))}). Se compara con ${etiquetaB} del 1 al ${diaFinB}.`
            : `Resumen de ${etiqueta} (mes completo). Se compara con ${etiquetaB} completo.`,
        `Movimientos en ${etiqueta}: ${filas.length}.`,
        ...comparacion(filas, filasB, etiqueta, etiquetaB),
    ];

    const grandes = filas.filter((t) => t.tipo === 'Gasto').sort((x, y) => y.cantidad - x.cantidad).slice(0, 5);
    if (grandes.length) lineas.push(`Gastos más grandes de ${etiqueta}:`, ...grandes.map(lineaMovimiento));

    const presupuestos = db.grupos.presupuestos.todos()
        .filter((p) => p.fecha_inicio <= finMes && (!p.fecha_final || p.fecha_final >= inicio));
    if (presupuestos.length) {
        lineas.push(`Presupuestos que cubren ${etiqueta}:`);
        for (const p of presupuestos) {
            const pct = p.cantidad_limite > 0 ? Math.round((p.gastado / p.cantidad_limite) * 100) : null;
            const estado = pct === null ? '' : pct > 100 ? ', EXCEDIDO' : pct >= 80 ? ', casi agotado' : '';
            lineas.push(`- ${limpiar(p.nombre, 40)} (${limpiar(p.principal ? p.cuenta : `${p.cuenta} › ${p.subcuenta}`, 40)}): ` +
                `gastado ${pesos(p.gastado)} de ${pesos(p.cantidad_limite)}${pct === null ? '' : ` (${pct}%)`}${estado}`);
        }
    }
    return lineas.join('\n');
}

const DEFINICIONES = Object.entries(herramientas).map(([nombre, h]) => ({
    type: 'function',
    function: {
        name: nombre,
        description: h.descripcion,
        parameters: { type: 'object', properties: h.parametros, required: h.requeridos },
    },
}));

function ejecutarHerramienta(db, nombre, argumentos) {
    const h = herramientas[nombre];
    if (!h) return `Error: no existe la herramienta "${nombre}".`;
    let a;
    try {
        a = argumentos ? JSON.parse(argumentos) : {};
        if (typeof a !== 'object' || a === null || Array.isArray(a)) throw new Error();
    } catch {
        return 'Error: los argumentos no son un JSON válido.';
    }
    try {
        return h.ejecutar(db, a);
    } catch (err) {
        if (err instanceof ErrorHerramienta) return `Error: ${err.message}`;
        console.error(`[asistente:${nombre}]`, err);
        return 'Error: no se pudo hacer la consulta.';
    }
}

function textoDeEstado(nombre, argumentos) {
    try {
        return `${herramientas[nombre]?.estado(JSON.parse(argumentos || '{}')) ?? 'Consultando tus datos'}…`;
    } catch {
        return 'Consultando tus datos…';
    }
}

// ---------------- Conversación con el modelo ----------------
const MAX_VUELTAS = 5;          // llamadas a herramientas por pregunta, como máximo
const MAX_HISTORIAL = 6;        // mensajes anteriores que se reenvían (3 preguntas con su respuesta)
const TIEMPO_MAXIMO = 3 * 60 * 1000;

function instrucciones(db) {
    const fecha = hoy();
    const [a, m, d] = fecha.split('-').map(Number);
    const dia = DIAS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
    const cuentas = db.grupos.cuentas.listar().map((c) => limpiar(c.nombre, 40)).join(', ') || 'ninguna';
    return `Eres el asistente de EconoMind, una app de finanzas personales. Hoy es ${dia} ${fecha}. La moneda es el peso mexicano.
Solo puedes consultar datos: no registras, editas ni borras nada. Si te piden hacerlo, explica que eso se hace en la app.
Reglas:
- Para cualquier dato del usuario usa las herramientas. Nunca inventes movimientos ni cifras; copia los montos tal como vienen.
- Fechas en formato AAAA-MM-DD. "Este mes" va del día 1 a hoy; "el mes pasado" es el mes completo anterior; "este año" va del 1 de enero a hoy. Si no dicen el año, usa el actual (o el anterior si la fecha quedaría en el futuro).
- Responde en español neutro, breve y directo. Usa listas con guiones y **negritas** para lo importante. No uses tablas.
- Si una consulta no encuentra nada, dilo.
Cuentas del usuario: ${cuentas}.
Categorías: ${CATEGORIAS.join(', ')}.`;
}

// Quita el razonamiento que algunos modelos escriben entre <think> y </think>
const sinRazonamiento = (texto) => texto.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trimStart();

function crearAsistente({ db, carpetaDatos }) {
    const rutaConfig = path.join(carpetaDatos, 'asistente.json');
    let historial = [];
    let controlador = null;

    function leerConfig() {
        try {
            const c = JSON.parse(fs.readFileSync(rutaConfig, 'utf8'));
            return {
                url: urlLocal(c.url) ?? CONFIG_INICIAL.url,
                modelo: typeof c.modelo === 'string' ? c.modelo : '',
            };
        } catch {
            return { ...CONFIG_INICIAL };
        }
    }

    function guardarConfig(c) {
        const url = urlLocal(c?.url);
        if (!url) throw new ErrorAsistente('La dirección debe ser un servidor en esta computadora, p. ej. http://localhost:1234');
        if (typeof c.modelo !== 'string' || !c.modelo.trim() || c.modelo.length > 200) throw new ErrorAsistente('Elige un modelo.');
        const config = { url, modelo: c.modelo.trim() };
        fs.writeFileSync(rutaConfig, JSON.stringify(config, null, 2), 'utf8');
        return config;
    }

    async function pedir(url, opciones = {}) {
        try {
            return await fetch(url, opciones);
        } catch (err) {
            if (err.name === 'AbortError') throw new ErrorAsistente('Se detuvo la respuesta.');
            if (err.name === 'TimeoutError') throw new ErrorAsistente('El modelo tardó demasiado en responder.');
            throw new ErrorAsistente(`No se pudo conectar con LM Studio en ${new URL(url).origin}. Abre LM Studio y enciende el servidor local (pestaña Developer → Start server).`);
        }
    }

    // Modelos que ofrece el servidor (sin los de embeddings, que no conversan)
    async function modelos(urlArg) {
        const url = urlLocal(urlArg ?? leerConfig().url);
        if (!url) throw new ErrorAsistente('La dirección debe ser un servidor en esta computadora, p. ej. http://localhost:1234');
        const r = await pedir(`${url}/v1/models`, { signal: AbortSignal.timeout(10000) });
        if (!r.ok) throw new ErrorAsistente(`LM Studio respondió con un error (${r.status}).`);
        const j = await r.json();
        return (j.data || []).map((m) => m.id).filter((id) => typeof id === 'string' && !/embed/i.test(id));
    }

    async function errorDelServidor(r) {
        let mensaje = '';
        try {
            const j = JSON.parse(await r.text());
            mensaje = typeof j.error === 'string' ? j.error : j.error?.message || '';
        } catch { /* respuesta sin JSON */ }
        if (/context|n_ctx|token/i.test(mensaje)) {
            return new ErrorAsistente('La conversación ya no cabe en la memoria del modelo. Empieza una nueva conversación o aumenta la longitud de contexto del modelo en LM Studio.');
        }
        return new ErrorAsistente(`LM Studio respondió con un error${mensaje ? `: ${mensaje}` : ` (${r.status})`}.`);
    }

    // Una vuelta con el modelo, con la respuesta en streaming. Devuelve el texto y las herramientas
    // que pidió usar. alTexto recibe el texto visible acumulado cada vez que llega un pedazo.
    async function consultarModelo(config, mensajes, { conHerramientas, alTexto, signal }) {
        const r = await pedir(`${config.url}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: config.modelo,
                messages: mensajes,
                ...(conHerramientas ? { tools: DEFINICIONES } : {}),
                stream: true,
                temperature: 0.2,
                max_tokens: 1200,
                // Sin razonamiento previo: responde varias veces más rápido y acierta igual
                reasoning_effort: 'none',
            }),
            signal,
        });
        if (!r.ok) throw await errorDelServidor(r);

        const decodificador = new TextDecoder();
        let pendiente = '';
        let texto = '';
        const llamadas = [];
        try {
            for await (const pedazo of r.body) {
                pendiente += decodificador.decode(pedazo, { stream: true });
                let fin;
                while ((fin = pendiente.indexOf('\n')) >= 0) {
                    const linea = pendiente.slice(0, fin).trim();
                    pendiente = pendiente.slice(fin + 1);
                    if (!linea.startsWith('data:')) continue;
                    const dato = linea.slice(5).trim();
                    if (dato === '[DONE]') continue;
                    let j;
                    try {
                        j = JSON.parse(dato);
                    } catch {
                        continue;
                    }
                    if (j.error) throw new ErrorAsistente(`LM Studio respondió con un error: ${j.error.message || j.error}`);
                    const delta = j.choices?.[0]?.delta;
                    if (!delta) continue;
                    if (delta.content) {
                        texto += delta.content;
                        alTexto(sinRazonamiento(texto));
                    }
                    for (const tc of delta.tool_calls || []) {
                        const l = (llamadas[tc.index ?? 0] ??= { id: '', nombre: '', argumentos: '' });
                        if (tc.id) l.id = tc.id;
                        if (tc.function?.name) l.nombre += tc.function.name;
                        if (tc.function?.arguments) l.argumentos += tc.function.arguments;
                    }
                }
            }
        } catch (err) {
            if (err instanceof ErrorAsistente) throw err;
            if (err.name === 'AbortError') throw new ErrorAsistente('Se detuvo la respuesta.');
            if (err.name === 'TimeoutError') throw new ErrorAsistente('El modelo tardó demasiado en responder.');
            throw new ErrorAsistente('Se cortó la conexión con LM Studio.');
        }
        return { texto: sinRazonamiento(texto).trim(), llamadas: llamadas.filter(Boolean) };
    }

    // Responde una pregunta: el modelo puede pedir herramientas varias veces antes de contestar.
    // turno trae los mensajes nuevos (la pregunta y, en el resumen, los datos ya consultados).
    async function conversar(turno, alEvento) {
        if (controlador) throw new ErrorAsistente('Espera a que termine la respuesta anterior.');
        const config = leerConfig();
        if (!config.modelo) throw new ErrorAsistente('Primero elige qué modelo usar con el botón ⚙ Modelo.');

        controlador = new AbortController();
        const signal = AbortSignal.any([controlador.signal, AbortSignal.timeout(TIEMPO_MAXIMO)]);
        const mensajes = [...turno];
        try {
            for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
                alEvento({ tipo: 'estado', texto: vuelta === 0 ? 'Pensando…' : 'Escribiendo la respuesta…' });
                const { texto, llamadas } = await consultarModelo(config, [
                    { role: 'system', content: instrucciones(db) },
                    ...historial,
                    ...mensajes,
                ], {
                    // En la última vuelta ya no se ofrecen herramientas, para que conteste con lo que tiene
                    conHerramientas: vuelta < MAX_VUELTAS - 1,
                    alTexto: (t) => alEvento({ tipo: 'texto', texto: t }),
                    signal,
                });
                if (!llamadas.length) {
                    const respuesta = texto || 'No obtuve una respuesta del modelo. Intenta preguntarlo de otra forma.';
                    historial = [...historial, turno[0], { role: 'assistant', content: respuesta }].slice(-MAX_HISTORIAL);
                    return respuesta;
                }
                // Lo que haya escrito antes de pedir datos no es la respuesta final
                alEvento({ tipo: 'texto', texto: '' });
                const conId = llamadas.map((l, i) => ({ ...l, id: l.id || `llamada_${vuelta}_${i}` }));
                mensajes.push({
                    role: 'assistant',
                    content: texto || null,
                    tool_calls: conId.map((l) => ({ id: l.id, type: 'function', function: { name: l.nombre, arguments: l.argumentos || '{}' } })),
                });
                for (const l of conId) {
                    alEvento({ tipo: 'estado', texto: textoDeEstado(l.nombre, l.argumentos) });
                    mensajes.push({ role: 'tool', tool_call_id: l.id, content: ejecutarHerramienta(db, l.nombre, l.argumentos) });
                }
            }
            throw new ErrorAsistente('El modelo no llegó a una respuesta. Intenta preguntarlo de otra forma.');
        } finally {
            controlador = null;
        }
    }

    return {
        config: leerConfig,
        guardarConfig,
        modelos,

        preguntar: (texto, alEvento) => conversar([{ role: 'user', content: texto }], alEvento),

        // Los datos del mes se consultan directamente (sin esperar a que el modelo pida la
        // herramienta) y el modelo solo los explica
        resumen(mes, alEvento) {
            const [anio, m] = mes.split('-').map(Number);
            const argumentos = JSON.stringify({ mes });
            return conversar([
                {
                    role: 'user',
                    content: `Hazme el resumen de ${nombreMes(anio, m)}: en qué se fue el dinero, qué cambió respecto al mes anterior y cómo van los presupuestos.`,
                },
                {
                    role: 'assistant',
                    content: null,
                    tool_calls: [{ id: 'resumen', type: 'function', function: { name: 'resumen_del_mes', arguments: argumentos } }],
                },
                { role: 'tool', tool_call_id: 'resumen', content: ejecutarHerramienta(db, 'resumen_del_mes', argumentos) },
            ], alEvento);
        },

        cancelar: () => controlador?.abort(),

        reiniciar() {
            controlador?.abort();
            historial = [];
        },
    };
}

module.exports = { crearAsistente, ErrorAsistente };
