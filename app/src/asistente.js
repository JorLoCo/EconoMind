// Asistente: responde preguntas sobre tus finanzas con un modelo de IA que corre en tu computadora
// (LM Studio u otro servidor local compatible con la API de OpenAI).
// Solo lee: sus herramientas consultan la base de datos y nunca la modifican. Las sumas y los
// totales los calcula la app; el modelo solo elige qué consultar y lo explica.
const fs = require('fs');
const path = require('path');
const { hoy, ocurrencia } = require('./fechas');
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
const DIAS_POR_MES = 30.44;
const entero = (v, min, max, porDefecto) => Math.min(Math.max(Number.parseInt(v, 10) || porDefecto, min), max);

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

// Subcuentas (sus id) que corresponden al nombre de una cuenta o subcuenta. Primero se busca el nombre
// exacto, para que "BBVA" no incluya también "BBVA Crédito", y si no hay, uno que lo contenga.
function subcuentasDe(db, cuenta) {
    const q = normalizar(cuenta);
    const todas = db.grupos.subcuentas.todos();
    const buscar = (exacto) => {
        const cumple = (nombre) => (exacto ? normalizar(nombre) === q : normalizar(nombre).includes(q));
        const deCuenta = todas.filter((s) => cumple(s.cuenta));
        return deCuenta.length ? deCuenta : todas.filter((s) => !s.principal && cumple(s.nombre));
    };
    const encontradas = buscar(true).length ? buscar(true) : buscar(false);
    if (!encontradas.length) {
        const nombres = [...new Set(todas.map((s) => s.cuenta))].join(', ');
        throw new ErrorHerramienta(`No hay ninguna cuenta llamada "${limpiar(cuenta, 40)}". Las cuentas son: ${nombres}.`);
    }
    return new Set(encontradas.map((s) => s.id_subcuenta));
}

// Aplica los filtros opcionales y devuelve las filas y una descripción de lo que se filtró
function filtrar(db, filas, { tipo, categoria, texto, cuenta }) {
    const notas = [];
    if (cuenta) {
        const ids = subcuentasDe(db, cuenta);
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
        descripcion: 'Lista gastos, ingresos o transferencias entre dos fechas, con filtros opcionales, y da sus totales.',
        parametros: {
            desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD' },
            hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD (incluida)' },
            ...PROPIEDADES_FILTRO,
            tipo: {
                type: 'string',
                enum: ['Gasto', 'Ingreso', 'Transferencia'],
                description: 'Solo gastos, solo ingresos, o transferencias (dinero movido entre cuentas y subcuentas). Omítelo para gastos e ingresos.',
            },
            orden: { type: 'string', enum: ['recientes', 'mayor_monto'], description: 'Cómo ordenar la lista. Por defecto, recientes.' },
            limite: { type: 'integer', description: 'Cuántos movimientos mostrar (1 a 30). Por defecto, 20.' },
        },
        requeridos: ['desde', 'hasta'],
        estado: (a) => `Buscando movimientos del ${fechaCorta(a.desde)} al ${fechaCorta(a.hasta)}`,
        ejecutar(db, a) {
            const { desde, hasta } = rango(a);
            const limite = entero(a.limite, 1, 30, 20);
            if (a.tipo === 'Transferencia') return buscarTransferencias(db, a, desde, hasta, limite);
            const { filas, filtros } = filtrar(db, db.transaccionesEntre(desde, hasta), a);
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
        estado: (a) => `Revisando los últimos ${entero(a.meses, 1, 24, 6)} meses`,
        ejecutar(db, a) {
            const meses = entero(a.meses, 1, 24, 6);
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

    metas_de_ahorro: {
        descripcion: 'Avance de las metas de ahorro: cuánto llevas, cuánto falta, cuánto apartar al mes para llegar a la fecha límite y cuándo llegarías a tu ritmo actual.',
        parametros: {
            nombre: { type: 'string', description: 'Nombre de la meta. Omítelo para ver todas.' },
        },
        requeridos: [],
        estado: (a) => (a.nombre ? `Revisando la meta "${limpiar(a.nombre, 30)}"` : 'Revisando tus metas'),
        ejecutar(db, a) {
            let metas = db.grupos.metas.listar();
            if (!metas.length) return 'No hay metas de ahorro registradas.';
            if (a.nombre) {
                const q = normalizar(a.nombre);
                const suyas = metas.filter((m) => normalizar(m.nombre).includes(q));
                if (!suyas.length) {
                    throw new ErrorHerramienta(`No hay ninguna meta llamada "${limpiar(a.nombre, 40)}". Las metas son: ${metas.map((m) => limpiar(m.nombre, 40)).join(', ')}.`);
                }
                metas = suyas;
            }
            return [`Hoy es ${hoy()}.`, ...metas.map(describirMeta)].join('\n');
        },
    },

    pagos_y_fin_de_mes: {
        descripcion: 'Próximos pagos y cobros recurrentes (renta, sueldo, suscripciones…) y una estimación de con cuánto dinero terminarás el mes.',
        parametros: {
            dias: { type: 'integer', description: 'Cuántos días hacia adelante listar (1 a 90). Por defecto, 30.' },
        },
        requeridos: [],
        estado: () => 'Revisando tus próximos pagos',
        ejecutar: (db, a) => pagosYFinDeMes(db, entero(a.dias, 1, 90, 30)),
    },

    habitos_de_gasto: {
        descripcion: 'Dónde gastas más (comercios o conceptos, cuántas veces y cuánto por vez) y qué días de la semana gastas más.',
        parametros: {
            desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD. Por defecto, hace 3 meses.' },
            hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD. Por defecto, hoy.' },
            categoria: PROPIEDADES_FILTRO.categoria,
            cuenta: PROPIEDADES_FILTRO.cuenta,
        },
        requeridos: [],
        estado: () => 'Revisando tus hábitos de gasto',
        ejecutar: (db, a) => habitosDeGasto(db, a),
    },

    simular_recorte: {
        descripcion: 'Calcula cuánto ahorrarías al reducir un gasto un porcentaje (p. ej. comida 20%, o dejar Netflix: 100%), según tu promedio de los últimos meses completos.',
        parametros: {
            porcentaje: { type: 'number', description: 'Cuánto reducir, de 1 a 100.' },
            categoria: PROPIEDADES_FILTRO.categoria,
            texto: { type: 'string', description: 'Gasto concreto a reducir, buscado en la descripción (p. ej. "netflix").' },
            meses: { type: 'integer', description: 'Meses completos para sacar el promedio (1 a 12). Por defecto, 3.' },
        },
        requeridos: ['porcentaje'],
        estado: () => 'Calculando cuánto ahorrarías',
        ejecutar: (db, a) => simularRecorte(db, a),
    },

    sugerir_categorias: {
        descripcion: 'Lista los movimientos que quedaron en la categoría "Otros" con una categoría sugerida para cada uno.',
        parametros: {
            desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD. Por defecto, desde el inicio.' },
            hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD. Por defecto, hoy.' },
        },
        requeridos: [],
        estado: () => 'Buscando movimientos sin categoría',
        ejecutar: (db, a) => sugerirCategorias(db, a),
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

// Rango opcional: si no viene alguna fecha, se usa la indicada por defecto
function rangoOpcional(a, desdePorDefecto) {
    const desde = a.desde ? fechaArg(a.desde, 'desde') : desdePorDefecto;
    const hasta = a.hasta ? fechaArg(a.hasta, 'hasta') : hoy();
    return desde <= hasta ? { desde, hasta } : { desde: hasta, hasta: desde };
}

function buscarTransferencias(db, a, desde, hasta, limite) {
    let filas = db.transferenciasEntre(desde, hasta);
    const notas = [];
    let ids = null;
    if (a.cuenta) {
        ids = subcuentasDe(db, a.cuenta);
        filas = filas.filter((t) => ids.has(t.id_subcuenta_origen) || ids.has(t.id_subcuenta_destino));
        notas.push(`cuenta "${limpiar(a.cuenta, 40)}"`);
    }
    if (a.texto) {
        const q = normalizar(a.texto);
        filas = filas.filter((t) => normalizar(t.descripcion).includes(q));
        notas.push(`descripción contiene "${limpiar(a.texto, 40)}"`);
    }
    const total = (lista) => centavos(lista.reduce((s, t) => s + t.cantidad, 0));
    const partes = [
        `Transferencias del ${desde} al ${hasta}. Filtros: ${notas.length ? notas.join('; ') : 'ninguno'}.`,
        `Encontradas: ${filas.length}. Total movido: ${pesos(total(filas))}.`,
    ];
    if (ids) {
        const entran = filas.filter((t) => ids.has(t.id_subcuenta_destino) && !ids.has(t.id_subcuenta_origen));
        const salen = filas.filter((t) => ids.has(t.id_subcuenta_origen) && !ids.has(t.id_subcuenta_destino));
        const internas = filas.filter((t) => ids.has(t.id_subcuenta_origen) && ids.has(t.id_subcuenta_destino));
        partes.push(`Entraron a "${limpiar(a.cuenta, 40)}": ${pesos(total(entran))}. Salieron: ${pesos(total(salen))}.` +
            (internas.length ? ` Entre sus propias subcuentas: ${pesos(total(internas))}.` : ''));
    }
    if (filas.length) {
        partes.push(filas.length > limite ? `Se muestran las ${limite} más recientes de ${filas.length}:` : 'Lista, las más recientes primero:');
        partes.push(...filas.slice(0, limite).map((t) =>
            `- ${t.fecha} | ${limpiar(t.descripcion) || 'Sin descripción'} | ${pesos(t.cantidad)} | de ${limpiar(t.origen, 40)} a ${limpiar(t.destino, 40)}`));
    }
    return partes.join('\n');
}

// Avance de una meta y, con el ritmo de aportes de los últimos 3 meses (o desde el primer aporte, si
// es más reciente), cuándo se llegaría
function describirMeta(m) {
    const hoyIso = hoy();
    const falta = centavos(m.objetivo - m.aportado);
    const pct = m.objetivo > 0 ? Math.round((m.aportado / m.objetivo) * 100) : 0;
    const lugar = m.cuenta ? limpiar(m.principal ? m.cuenta : `${m.cuenta} › ${m.subcuenta}`, 40) : 'general, sin cuenta';
    const lineas = [`- ${limpiar(m.nombre, 40)} (${lugar}): llevas ${pesos(m.aportado)} de ${pesos(m.objetivo)} (${pct}%).`];
    if (falta <= 0) {
        lineas.push('  Ya está cumplida.');
        return lineas.join('\n');
    }
    lineas.push(`  Falta: ${pesos(falta)}.${m.disponible !== null ? ` Disponible para aportar desde su cuenta: ${pesos(m.disponible)}.` : ''}`);

    // Los aportes vienen del más reciente al más antiguo
    const primero = m.aportes.length ? m.aportes[m.aportes.length - 1].fecha : null;
    let ritmo = 0;
    if (primero) {
        const inicioVentana = hoy(-89);
        const desde = primero > inicioVentana ? primero : inicioVentana;
        const dias = Math.max(diasEntre(desde, hoyIso), 30);
        const suma = m.aportes.filter((x) => x.fecha >= desde).reduce((s, x) => s + x.cantidad, 0);
        ritmo = centavos(suma / (dias / DIAS_POR_MES));
        lineas.push(ritmo > 0
            ? `  Ritmo actual: unos ${pesos(ritmo)} al mes (según los aportes desde el ${desde}).`
            : '  No ha recibido aportes en los últimos 3 meses.');
    } else {
        lineas.push('  Todavía no tiene aportes.');
    }

    if (m.fecha_limite) {
        const diasRestantes = diasEntre(hoyIso, m.fecha_limite) - 1;
        if (diasRestantes <= 0) {
            lineas.push(`  La fecha límite (${m.fecha_limite}) ya pasó.`);
        } else if (diasRestantes < DIAS_POR_MES) {
            lineas.push(`  Faltan ${diasRestantes} días para la fecha límite (${m.fecha_limite}): habría que apartar ${pesos(falta)} antes de esa fecha.`);
        } else {
            const meses = diasRestantes / DIAS_POR_MES;
            lineas.push(`  Para llegar a la fecha límite (${m.fecha_limite}, en ${meses.toFixed(1)} meses) hay que apartar ${pesos(falta / meses)} al mes.`);
        }
    }
    if (ritmo > 0) {
        const dias = Math.ceil((falta / ritmo) * DIAS_POR_MES);
        if (dias > 365 * 50) {
            lineas.push('  A este ritmo tardaría más de 50 años.');
        } else {
            const llegada = hoy(dias);
            const [a, mes] = llegada.split('-').map(Number);
            const aTiempo = m.fecha_limite ? (llegada <= m.fecha_limite ? ', a tiempo' : ', después de la fecha límite') : '';
            lineas.push(`  A este ritmo se cumpliría hacia ${nombreMes(a, mes)}${aTiempo}.`);
        }
    }
    return lineas.join('\n');
}

// Pagos recurrentes de los próximos días y estimación del saldo al último día del mes:
// saldo de hoy + recurrentes que faltan del mes − gasto variable diario × días que faltan
function pagosYFinDeMes(db, dias) {
    const hoyIso = hoy();
    const limite = hoy(dias);
    const [anio, mes] = hoyIso.split('-').map(Number);
    const finMes = `${anio}-${dosDigitos(mes)}-${dosDigitos(ultimoDia(anio, mes))}`;
    const hasta = limite > finMes ? limite : finMes;

    const recurrentes = db.grupos.recurrentes.listar();
    const ocurrencias = [];
    for (const r of recurrentes) {
        let n = r.generadas;
        let fecha = r.proxima;
        for (let i = 0; fecha <= hasta && i < 400; i++) {
            ocurrencias.push({ fecha, r });
            n++;
            fecha = ocurrencia(r.fecha_inicio, r.frecuencia, n);
        }
    }
    ocurrencias.sort((x, y) => x.fecha.localeCompare(y.fecha));

    const lineas = [];
    const proximas = ocurrencias.filter((o) => o.fecha <= limite);
    if (proximas.length) {
        const suma = (tipo) => centavos(proximas.filter((o) => o.r.tipo === tipo).reduce((s, o) => s + o.r.cantidad, 0));
        lineas.push(`Pagos y cobros recurrentes de hoy (${hoyIso}) al ${limite}: pagos ${pesos(suma('Gasto'))}, cobros ${pesos(suma('Ingreso'))}.`);
        lineas.push(...proximas.slice(0, 30).map(({ fecha, r }) =>
            `- ${fecha} | ${limpiar(r.descripcion)} | ${r.tipo} ${pesos(r.cantidad)} | ${limpiar(r.principal ? r.cuenta : `${r.cuenta} › ${r.subcuenta}`, 40)} (${r.frecuencia})`));
        if (proximas.length > 30) lineas.push(`(y ${proximas.length - 30} más)`);
    } else {
        lineas.push(`No hay pagos ni cobros recurrentes de hoy al ${limite}.`);
    }

    // Gasto variable: lo gastado en los últimos 90 días sin contar lo que vino de recurrentes
    const deRecurrente = new Set(recurrentes.map((r) => `${r.id_subcuenta}|${normalizar(r.descripcion)}`));
    const inicioVentana = hoy(-89);
    const variables = db.transaccionesEntre(inicioVentana, hoyIso)
        .filter((t) => t.tipo === 'Gasto' && !deRecurrente.has(`${t.id_subcuenta}|${normalizar(t.descripcion)}`));
    const primero = variables.length ? variables[variables.length - 1].fecha : hoyIso;
    const diasVentana = diasEntre(primero > inicioVentana ? primero : inicioVentana, hoyIso);
    const diario = variables.length ? variables.reduce((s, t) => s + t.cantidad, 0) / diasVentana : 0;

    const cuentas = db.grupos.cuentas.listar();
    const saldo = cuentas.reduce((s, c) => s + c.saldo, 0);
    const apartado = cuentas.reduce((s, c) => s + c.apartado, 0);
    const delMes = ocurrencias.filter((o) => o.fecha <= finMes);
    const ingresos = delMes.filter((o) => o.r.tipo === 'Ingreso').reduce((s, o) => s + o.r.cantidad, 0);
    const pagos = delMes.filter((o) => o.r.tipo === 'Gasto').reduce((s, o) => s + o.r.cantidad, 0);
    const restantes = diasEntre(hoyIso, finMes) - 1;
    const variable = diario * restantes;
    lineas.push(
        `Estimación al ${finMes} (faltan ${restantes} días):`,
        `- Saldo de hoy en todas las cuentas: ${pesos(saldo)}${apartado > 0 ? ` (incluye ${pesos(apartado)} apartado en metas)` : ''}`,
        `- Cobros recurrentes que faltan este mes: +${pesos(ingresos)}`,
        `- Pagos recurrentes que faltan este mes: −${pesos(pagos)}`,
        `- Gasto variable estimado: −${pesos(variable)} (${pesos(diario)} al día, promedio de los últimos ${diasVentana} días sin contar recurrentes)`,
        `- Saldo estimado al ${finMes}: ${pesos(saldo + ingresos - pagos - variable)}`,
        'Es una estimación: solo cuenta los ingresos recurrentes, no otros ingresos que puedan llegar.',
    );
    return lineas.join('\n');
}

// Agrupa descripciones parecidas: sin acentos, números ni signos, y solo las 3 primeras palabras
// ("OXXO 1234 MTY" y "Oxxo 987 MTY" quedan juntas)
const claveConcepto = (descripcion) =>
    normalizar(descripcion).replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 3).join(' ');

function habitosDeGasto(db, a) {
    const { desde, hasta } = rangoOpcional(a, hoy(-89));
    const { filas, filtros } = filtrar(db, db.transaccionesEntre(desde, hasta), { tipo: 'Gasto', categoria: a.categoria, cuenta: a.cuenta });
    if (!filas.length) return `No hay gastos del ${desde} al ${hasta} (filtros: ${filtros}).`;

    const grupos = new Map();
    for (const t of filas) {
        const clave = claveConcepto(t.descripcion) || normalizar(t.descripcion);
        const g = grupos.get(clave) || { nombres: new Map(), total: 0, veces: 0 };
        g.total += t.cantidad;
        g.veces++;
        g.nombres.set(t.descripcion, (g.nombres.get(t.descripcion) || 0) + 1);
        grupos.set(clave, g);
    }
    // Se muestra la forma de escribirlo que más se repite
    const lista = [...grupos.values()].map((g) => ({
        ...g, nombre: limpiar([...g.nombres].sort((x, y) => y[1] - x[1])[0][0], 40),
    }));
    const linea = (g) => `- ${g.nombre}: ${pesos(g.total)} en ${g.veces} ${g.veces === 1 ? 'vez' : 'veces'} (promedio ${pesos(g.total / g.veces)} por vez)`;

    const lineas = [
        `Gastos del ${desde} al ${hasta} (filtros: ${filtros}): ${pesos(sumar(filas, 'Gasto'))} en ${filas.length} gastos.`,
        'Dónde más gastas (por monto total):',
        ...[...lista].sort((x, y) => y.total - x.total).slice(0, 10).map(linea),
    ];
    const frecuentes = [...lista].filter((g) => g.veces > 1).sort((x, y) => y.veces - x.veces || y.total - x.total).slice(0, 5);
    if (frecuentes.length) lineas.push('Lo que más se repite:', ...frecuentes.map(linea));

    // Por día de la semana, con el promedio por cada uno de esos días que hubo en el periodo
    const porDia = Array.from({ length: 7 }, () => ({ total: 0, veces: 0 }));
    for (const t of filas) {
        const [y, m, d] = t.fecha.split('-').map(Number);
        const dia = porDia[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
        dia.total += t.cantidad;
        dia.veces++;
    }
    const totalDias = diasEntre(desde, hasta);
    const [y0, m0, d0] = desde.split('-').map(Number);
    const primerDia = new Date(Date.UTC(y0, m0 - 1, d0)).getUTCDay();
    const cuantos = (dia) => Math.floor(totalDias / 7) + (((dia - primerDia + 7) % 7) < totalDias % 7 ? 1 : 0);
    lineas.push('Por día de la semana:');
    for (const dia of [1, 2, 3, 4, 5, 6, 0]) {
        const { total, veces } = porDia[dia];
        lineas.push(`- ${DIAS[dia]}: ${pesos(total)} en ${veces} gastos (promedio ${pesos(total / Math.max(cuantos(dia), 1))} por ${DIAS[dia]})`);
    }
    return lineas.join('\n');
}

function simularRecorte(db, a) {
    const porcentaje = Number(a.porcentaje);
    if (!(porcentaje > 0 && porcentaje <= 100)) throw new ErrorHerramienta('"porcentaje" debe ser un número de 1 a 100.');
    if (!a.categoria && !a.texto) throw new ErrorHerramienta('Indica la categoría o el texto del gasto a reducir.');
    const meses = entero(a.meses, 1, 12, 3);
    // Solo meses completos: del día 1 de hace N meses al último día del mes pasado
    const [anio, mes] = hoy().split('-').map(Number);
    const desde = new Date(Date.UTC(anio, mes - 1 - meses, 1)).toISOString().slice(0, 10);
    const hasta = new Date(Date.UTC(anio, mes - 1, 0)).toISOString().slice(0, 10);
    const { filas, filtros } = filtrar(db, db.transaccionesEntre(desde, hasta), { tipo: 'Gasto', categoria: a.categoria, texto: a.texto });
    const total = sumar(filas, 'Gasto');
    if (!total) return `No hubo gastos del ${desde} al ${hasta} con esos filtros (${filtros}), así que no hay ahorro que calcular.`;
    const promedio = total / meses;
    const ahorro = (promedio * porcentaje) / 100;
    return [
        `Gasto de referencia del ${desde} al ${hasta} (${meses} meses completos; filtros: ${filtros}): ${pesos(total)}, en promedio ${pesos(promedio)} al mes.`,
        `Si lo reduces ${porcentaje}%: gastarías ${pesos(promedio - ahorro)} al mes y ahorrarías ${pesos(ahorro)} al mes, ${pesos(ahorro * 6)} en 6 meses y ${pesos(ahorro * 12)} en un año.`,
    ].join('\n');
}

// Palabras que delatan la categoría de un movimiento. Si coinciden varias, gana la más larga
// ("uber eats" es Comida aunque "uber" sea Transporte).
const PALABRAS_CATEGORIA = Object.entries({
    Comida: ['uber eats', 'rappi', 'didi food', 'restaurante', 'taqueria', 'tacos', 'starbucks', 'cafe', 'cafeteria', 'oxxo',
        '7 eleven', 'super', 'supermercado', 'walmart', 'soriana', 'chedraui', 'bodega aurrera', 'aurrera', 'costco', 'sams',
        'la comer', 'mercado', 'panaderia', 'pizza', 'burger', 'mcdonalds', 'kfc', 'comida'],
    Transporte: ['uber', 'didi', 'cabify', 'oxxo gas', 'gasolina', 'gasolinera', 'pemex', 'estacionamiento', 'caseta', 'peaje', 'metro',
        'autobus', 'taxi', 'transporte'],
    Entretenimiento: ['netflix', 'spotify', 'disney', 'hbo', 'prime video', 'cine', 'cinepolis', 'cinemex', 'steam',
        'playstation', 'xbox', 'nintendo', 'youtube'],
    Servicios: ['cfe', 'luz', 'agua', 'gas', 'telmex', 'izzi', 'totalplay', 'megacable', 'telcel', 'movistar', 'internet',
        'telefono', 'celular'],
    Salud: ['farmacia', 'farmacias', 'doctor', 'medico', 'hospital', 'laboratorio', 'dentista', 'consulta', 'medicinas'],
    Compras: ['amazon', 'mercado libre', 'mercadolibre', 'liverpool', 'coppel', 'shein', 'zara', 'palacio de hierro', 'sears',
        'home depot', 'ropa', 'zapatos'],
    Vivienda: ['renta', 'hipoteca', 'mantenimiento', 'predial'],
    Educación: ['colegiatura', 'escuela', 'universidad', 'curso', 'udemy', 'coursera', 'libreria', 'libro', 'libros'],
    Sueldo: ['nomina', 'sueldo', 'salario', 'quincena'],
}).flatMap(([categoria, palabras]) => palabras.map((p) => ({ categoria, palabra: p, regex: new RegExp(`(^|[^a-z0-9])${p}([^a-z0-9]|$)`) })));

function sugerirCategorias(db, a) {
    const { desde, hasta } = rangoOpcional(a, '0000-01-01');
    const todas = db.transaccionesEntre('0000-01-01', '9999-12-31');
    // La categoría que más se usó para cada concepto (y tipo), sin contar "Otros"
    const usadas = new Map();
    for (const t of todas) {
        if (t.categoria === 'Otros') continue;
        const clave = `${t.tipo}|${claveConcepto(t.descripcion)}`;
        const cuenta = usadas.get(clave) || new Map();
        cuenta.set(t.categoria, (cuenta.get(t.categoria) || 0) + 1);
        usadas.set(clave, cuenta);
    }
    const sugerencia = (t) => {
        const previas = usadas.get(`${t.tipo}|${claveConcepto(t.descripcion)}`);
        if (previas) return `${[...previas].sort((x, y) => y[1] - x[1])[0][0]} (ya usaste esa categoría en movimientos iguales)`;
        const texto = normalizar(t.descripcion);
        const coincidencia = PALABRAS_CATEGORIA
            .filter((p) => (t.tipo === 'Ingreso') === (p.categoria === 'Sueldo') && p.regex.test(texto))
            .sort((x, y) => y.palabra.length - x.palabra.length)[0];
        return coincidencia ? `${coincidencia.categoria} (por el nombre)` : null;
    };

    const otros = todas.filter((t) => t.categoria === 'Otros' && t.fecha >= desde && t.fecha <= hasta);
    if (!otros.length) return 'No hay movimientos en la categoría "Otros" en ese periodo.';
    return [
        `Movimientos en "Otros"${a.desde || a.hasta ? ` del ${desde} al ${hasta}` : ''}: ${otros.length}.` +
        (otros.length > 25 ? ' Se muestran los 25 más recientes:' : ''),
        ...otros.slice(0, 25).map((t) => {
            const s = sugerencia(t);
            return `- ${t.fecha} | ${limpiar(t.descripcion)} | ${t.tipo} ${pesos(t.cantidad)} → ${s ? `sugerida: ${s}` : 'sin sugerencia de la app'}`;
        }),
        'Para cambiar la categoría, el usuario abre el movimiento en la pestaña Movimientos.',
    ].join('\n');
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
- Si sugieres categorías, aclara que el usuario las cambia en la pestaña Movimientos.
Cuentas del usuario: ${cuentas}.
Categorías: ${CATEGORIAS.join(', ')}.`;
}

// Quita el razonamiento que algunos modelos escriben entre <think> y </think>
const sinRazonamiento = (texto) => texto.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trimStart();

// Mensajes del chat que se guardan para verlos al volver a abrir la app
const MAX_MENSAJES_GUARDADOS = 100;
// Lo que se reenvía de cada respuesta anterior, para no llenar la memoria del modelo
const MAX_RESPUESTA_HISTORIAL = 1500;

const esTexto = (v, max = 100000) => typeof v === 'string' && v.length <= max;

// Solo se cargan mensajes con la forma esperada, por si el archivo se dañó o se editó a mano
function mensajeValido(m) {
    if (typeof m !== 'object' || m === null || !['usuario', 'asistente'].includes(m.rol) || !esTexto(m.texto)) return null;
    return {
        rol: m.rol,
        texto: m.texto,
        ...(esTexto(m.nota, 1000) && m.nota ? { nota: m.nota } : {}),
        ...(m.error === true ? { error: true } : {}),
        ...(Array.isArray(m.datos)
            ? { datos: m.datos.filter((d) => esTexto(d?.titulo, 300) && esTexto(d?.resultado)).map((d) => ({ titulo: d.titulo, resultado: d.resultado })) }
            : {}),
    };
}

function crearAsistente({ db, carpetaDatos }) {
    const rutaConfig = path.join(carpetaDatos, 'asistente.json');
    const rutaConversacion = path.join(carpetaDatos, 'asistente-conversacion.json');
    let controlador = null;
    // Cambia con cada "Nueva conversación": una respuesta que termina después ya no se agrega
    let sesion = 0;
    // historial: lo que se reenvía al modelo; mensajes: lo que se ve en el chat
    let { historial, mensajes } = cargarConversacion();
    let anterior = null; // la conversación que borró reiniciar(), por si se deshace

    function cargarConversacion() {
        try {
            const c = JSON.parse(fs.readFileSync(rutaConversacion, 'utf8'));
            return {
                historial: (Array.isArray(c.historial) ? c.historial : [])
                    .filter((m) => ['user', 'assistant'].includes(m?.role) && esTexto(m.content))
                    .map((m) => ({ role: m.role, content: m.content }))
                    .slice(-MAX_HISTORIAL),
                mensajes: (Array.isArray(c.mensajes) ? c.mensajes : []).map(mensajeValido).filter(Boolean).slice(-MAX_MENSAJES_GUARDADOS),
            };
        } catch {
            return { historial: [], mensajes: [] };
        }
    }

    function guardarConversacion() {
        try {
            fs.writeFileSync(rutaConversacion, JSON.stringify({ historial, mensajes }), 'utf8');
        } catch (err) {
            console.error('[asistente] No se pudo guardar la conversación', err);
        }
    }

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
    async function consultarModelo(config, mensajesModelo, { conHerramientas, alTexto, signal }) {
        const r = await pedir(`${config.url}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: config.modelo,
                messages: mensajesModelo,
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

    // Consultas que la app hace por su cuenta, antes de preguntar al modelo (resumen del mes,
    // explicar un periodo de Análisis): se agregan a la conversación como si el modelo las hubiera
    // pedido, y él solo las explica. Devuelve los mensajes y los datos para "Ver datos consultados".
    function consultasPrevias(llamadas) {
        const tool_calls = llamadas.map(([nombre, args], i) => ({
            id: `previa_${i}`, type: 'function', function: { name: nombre, arguments: JSON.stringify(args) },
        }));
        const datos = [];
        const respuestas = tool_calls.map((tc) => {
            const resultado = ejecutarHerramienta(db, tc.function.name, tc.function.arguments);
            datos.push({ titulo: textoDeEstado(tc.function.name, tc.function.arguments).replace(/…$/, ''), resultado });
            return { role: 'tool', tool_call_id: tc.id, content: resultado };
        });
        return { mensajesPrevios: [{ role: 'assistant', content: null, tool_calls }, ...respuestas], datos };
    }

    // Responde una pregunta: el modelo puede pedir herramientas varias veces antes de contestar.
    // etiqueta es lo que se ve en el chat como pregunta; pregunta, lo que recibe el modelo.
    // Resuelve con { texto, datos }, donde datos son las consultas que se hicieron.
    async function conversar({ etiqueta, pregunta, previas = [] }, alEvento) {
        if (controlador) throw new ErrorAsistente('Espera a que termine la respuesta anterior.');
        const config = leerConfig();
        if (!config.modelo) throw new ErrorAsistente('Primero elige qué modelo usar con el botón ⚙ Modelo.');

        controlador = new AbortController();
        const signal = AbortSignal.any([controlador.signal, AbortSignal.timeout(TIEMPO_MAXIMO)]);
        const usuario = { role: 'user', content: pregunta };
        const { mensajesPrevios, datos } = previas.length ? consultasPrevias(previas) : { mensajesPrevios: [], datos: [] };
        const turno = [usuario, ...mensajesPrevios];
        let parcial = '';
        const miSesion = sesion;
        const vigente = () => miSesion === sesion;
        mensajes.push({ rol: 'usuario', texto: etiqueta });
        try {
            for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
                alEvento({ tipo: 'estado', texto: vuelta === 0 && !previas.length ? 'Pensando…' : 'Escribiendo la respuesta…' });
                const { texto, llamadas } = await consultarModelo(config, [
                    { role: 'system', content: instrucciones(db) },
                    ...historial,
                    ...turno,
                ], {
                    // En la última vuelta ya no se ofrecen herramientas, para que conteste con lo que tiene
                    conHerramientas: vuelta < MAX_VUELTAS - 1,
                    alTexto: (t) => {
                        parcial = t;
                        alEvento({ tipo: 'texto', texto: t });
                    },
                    signal,
                });
                if (!llamadas.length) {
                    const respuesta = texto || 'No obtuve una respuesta del modelo. Intenta preguntarlo de otra forma.';
                    if (vigente()) {
                        historial = [...historial, usuario, { role: 'assistant', content: respuesta.slice(0, MAX_RESPUESTA_HISTORIAL) }]
                            .slice(-MAX_HISTORIAL);
                        mensajes.push({ rol: 'asistente', texto: respuesta, datos });
                    }
                    return { texto: respuesta, datos };
                }
                // Lo que haya escrito antes de pedir datos no es la respuesta final
                parcial = '';
                alEvento({ tipo: 'texto', texto: '' });
                const conId = llamadas.map((l, i) => ({ ...l, id: l.id || `llamada_${vuelta}_${i}` }));
                turno.push({
                    role: 'assistant',
                    content: texto || null,
                    tool_calls: conId.map((l) => ({ id: l.id, type: 'function', function: { name: l.nombre, arguments: l.argumentos || '{}' } })),
                });
                for (const l of conId) {
                    const titulo = textoDeEstado(l.nombre, l.argumentos);
                    alEvento({ tipo: 'estado', texto: titulo });
                    const resultado = ejecutarHerramienta(db, l.nombre, l.argumentos);
                    datos.push({ titulo: titulo.replace(/…$/, ''), resultado });
                    turno.push({ role: 'tool', tool_call_id: l.id, content: resultado });
                }
            }
            throw new ErrorAsistente('El modelo no llegó a una respuesta. Intenta preguntarlo de otra forma.');
        } catch (err) {
            // Se guarda lo que alcanzó a escribir (si se detuvo a medias) junto con el motivo
            if (vigente()) mensajes.push(parcial
                ? { rol: 'asistente', texto: parcial, nota: err.message, datos }
                : { rol: 'asistente', texto: err.message, error: true });
            throw err;
        } finally {
            mensajes = mensajes.slice(-MAX_MENSAJES_GUARDADOS);
            guardarConversacion();
            controlador = null;
        }
    }

    return {
        config: leerConfig,
        guardarConfig,
        modelos,
        conversacion: () => mensajes,

        preguntar: (texto, alEvento) => conversar({ etiqueta: texto, pregunta: texto }, alEvento),

        // El resumen de un mes ('AAAA-MM'): los datos se consultan sin esperar a que el modelo los pida
        resumen(mes, alEvento) {
            const [anio, m] = mes.split('-').map(Number);
            return conversar({
                etiqueta: `Resumen de ${nombreMes(anio, m)}`,
                pregunta: `Hazme el resumen de ${nombreMes(anio, m)}: en qué se fue el dinero, qué cambió respecto al mes anterior y cómo van los presupuestos.`,
                previas: [['resumen_del_mes', { mes }]],
            }, alEvento);
        },

        // Explica el periodo y la cuenta que se están viendo en Análisis
        explicar({ desde, hasta, id_cuenta, etiqueta }, alEvento) {
            const cuenta = id_cuenta === null ? null : db.grupos.cuentas.listar().find((c) => c.id_cuenta === id_cuenta)?.nombre;
            if (id_cuenta !== null && !cuenta) throw new ErrorAsistente('Esa cuenta ya no existe.');
            // "Todo" llega como 1900-01-01 a 9999-12-31: se ajusta a los datos que hay de verdad
            if (hasta > hoy()) hasta = hoy();
            const movimientos = db.transaccionesEntre(desde, hasta);
            if (movimientos.length && desde < movimientos[movimientos.length - 1].fecha) desde = movimientos[movimientos.length - 1].fecha;
            if (desde > hasta) desde = hasta;
            const filtro = cuenta ? { cuenta } : {};
            return conversar({
                etiqueta,
                pregunta: `Explícame mis finanzas del ${desde} al ${hasta}${cuenta ? ` en la cuenta ${cuenta}` : ''}: en qué se fue el dinero, qué destaca y un consejo práctico.`,
                previas: [
                    ['buscar_movimientos', { desde, hasta, ...filtro, orden: 'mayor_monto', limite: 5 }],
                    ['totales_por_categoria', { desde, hasta, ...filtro }],
                ],
            }, alEvento);
        },

        cancelar: () => controlador?.abort(),

        reiniciar() {
            anterior = { historial, mensajes };
            sesion++;
            controlador?.abort();
            historial = [];
            mensajes = [];
            guardarConversacion();
        },

        // Deshace el último reiniciar(); lo que se haya preguntado después queda a continuación
        restaurar() {
            if (!anterior) return;
            historial = [...anterior.historial, ...historial].slice(-MAX_HISTORIAL);
            mensajes = [...anterior.mensajes, ...mensajes].slice(-MAX_MENSAJES_GUARDADOS);
            anterior = null;
            guardarConversacion();
        },
    };
}

module.exports = { crearAsistente, ErrorAsistente };
