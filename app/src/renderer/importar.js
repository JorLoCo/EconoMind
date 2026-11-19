// Importar transacciones desde el CSV (estado de cuenta) de un banco.
// El proceso principal lee el archivo; aquí se eligen las columnas y se convierten fechas y montos.

const NINGUNA = '-1';

// Palabras que suelen traer los encabezados de los bancos, para preseleccionar columnas
const PISTAS = {
    fecha: ['fecha', 'date', 'dia'],
    descripcion: ['descrip', 'concepto', 'detalle', 'referencia', 'movimiento', 'description'],
    cargo: ['cargo', 'retiro', 'debito', 'debe', 'egreso'],
    abono: ['abono', 'deposito', 'credito', 'haber', 'ingreso'],
    monto: ['monto', 'importe', 'cantidad', 'amount'],
};

// Categoría sugerida según la descripción (si no coincide nada, se usa la elegida en el formulario)
const PALABRAS_CATEGORIA = {
    Comida: ['restaurante', 'rest ', 'starbucks', 'cafe', 'oxxo', 'seven', '7-eleven', 'super ', 'superama', 'supermercado', 'soriana', 'chedraui', 'mcdonald', 'burger', 'pizza', 'rappi', 'didi food', 'uber eats'],
    Transporte: ['uber', 'didi', 'gasolina', 'gas ', 'pemex', 'caseta', 'estacionamiento', 'metro ', 'cabify'],
    Servicios: ['cfe', 'telmex', 'izzi', 'totalplay', 'telcel', 'at&t', 'megacable', 'agua ', 'luz '],
    Entretenimiento: ['netflix', 'spotify', 'disney', 'hbo', 'max ', 'prime video', 'cinepolis', 'cinemex', 'steam', 'xbox', 'playstation'],
    Salud: ['farmacia', 'hospital', 'doctor', 'medic', 'laboratorio', 'dental'],
    Compras: ['amazon', 'mercado libre', 'mercadolibre', 'liverpool', 'walmart', 'costco', 'coppel', 'shein'],
    Sueldo: ['nomina', 'sueldo', 'salario'],
    Vivienda: ['renta', 'hipoteca', 'mantenimiento'],
    Educación: ['colegiatura', 'escuela', 'universidad', 'curso', 'udemy'],
};

// Las pistas se buscan al inicio de una palabra (para que "agua" no coincida con "Paraguay"); las que
// llevan espacio al final deben ser la palabra completa ("super", pero no "supervisor")
function sugerirCategoria(descripcion, porDefecto) {
    const d = ` ${normalizar(descripcion).replace(/[^a-z0-9&-]+/g, ' ')} `;
    for (const [categoria, palabras] of Object.entries(PALABRAS_CATEGORIA)) {
        if (palabras.some((p) => d.includes(` ${p}`))) return categoria;
    }
    return porDefecto;
}

// Fila de encabezados: la primera que tiene tantas columnas como la mayoría de las filas
// (los bancos suelen poner antes el nombre del cliente, número de cuenta, etc.)
function filaEncabezados(filas) {
    const frecuencia = new Map();
    filas.forEach((f) => frecuencia.set(f.length, (frecuencia.get(f.length) || 0) + 1));
    const columnas = [...frecuencia.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return Math.max(0, filas.findIndex((f) => f.length === columnas));
}

function adivinarColumna(encabezados, clave, excluir = []) {
    const i = encabezados.findIndex((h, idx) =>
        !excluir.includes(idx) && PISTAS[clave].some((p) => normalizar(h).includes(p)));
    return i;
}

// "$1,234.56", "-1,234.56", "−1,234.56", "1.234,56", "1.234", "(500.00)", "500.00-" → número (o NaN)
function leerMonto(texto) {
    let s = String(texto).replace(/\s|\$|MXN|USD/gi, '').replace(/[−–]/g, '-');
    if (!s) return NaN;
    let negativo = false;
    if (/^\(.*\)$/.test(s)) {
        negativo = true;
        s = s.slice(1, -1);
    }
    if (s.endsWith('-')) {
        negativo = true;
        s = s.slice(0, -1);
    }
    if (s.startsWith('-')) {
        negativo = !negativo;
        s = s.slice(1);
    }
    s = s.replace(/^\+/, '');
    const coma = s.lastIndexOf(',');
    const punto = s.lastIndexOf('.');
    if (coma > punto && /,\d{1,2}$/.test(s)) {
        s = s.replace(/\./g, '').replace(',', '.'); // 1.234,56
    } else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(s)) {
        s = s.replace(/\./g, ''); // 1.234 o 1.234.567 (los montos no llevan 3 decimales)
    } else {
        s = s.replace(/,/g, ''); // 1,234.56
    }
    if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
    const n = parseFloat(s);
    return negativo ? -n : n;
}

const MESES_TEXTO = {
    ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8,
    sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12,
};

// Devuelve AAAA-MM-DD o null. formato: 'dma' (día/mes/año) o 'mda'; AAAA-MM-DD se reconoce solo
function leerFecha(texto, formato) {
    const s = normalizar(String(texto).trim()).split(/[ t]\d{1,2}:\d{2}/)[0]; // sin la hora
    let a;
    let m;
    let d;
    let partes = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (partes) {
        [, a, m, d] = partes;
    } else if ((partes = s.match(/^(\d{1,2})[-/. ]([a-z]{3})[a-z]*\.?[-/. ](\d{2,4})$/))) {
        [, d, m, a] = partes; // 05/ene/2026
        m = MESES_TEXTO[m];
    } else if ((partes = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) {
        if (formato === 'mda') [, m, d, a] = partes;
        else [, d, m, a] = partes;
    } else {
        return null;
    }
    a = Number(a);
    if (a < 100) a += 2000;
    m = Number(m);
    d = Number(d);
    const f = new Date(Date.UTC(a, m - 1, d));
    if (!m || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return null;
    return `${a}-${dosDigitos(m)}-${dosDigitos(d)}`;
}

async function importarCsv(id_subcuenta, id_presupuesto) {
    const archivo = await api.leerCsv();
    if (!archivo) return;
    if (archivo.filas.length < 2) {
        mostrarAviso('El archivo no tiene suficientes filas para importar.', { error: true });
        return;
    }
    const [subcuentas, presupuestos] = await Promise.all([api.subcuentas.todos(), api.presupuestos.todos()]);
    const iEnc = filaEncabezados(archivo.filas);
    const encabezados = archivo.filas[iEnc];
    const datos = archivo.filas.slice(iEnc + 1);
    const columnas = encabezados.map((h, i) => ({ value: i, label: `${i + 1}. ${h || '(sin nombre)'} — ej. "${(datos[0]?.[i] ?? '').slice(0, 25)}"` }));
    const conNinguna = [{ value: NINGUNA, label: '(ninguna)' }, ...columnas];

    const fecha = Math.max(0, adivinarColumna(encabezados, 'fecha'));
    const descripcion = Math.max(0, adivinarColumna(encabezados, 'descripcion', [fecha]));
    const cargo = adivinarColumna(encabezados, 'cargo');
    const abono = adivinarColumna(encabezados, 'abono');
    const monto = cargo >= 0 ? cargo : adivinarColumna(encabezados, 'monto');

    abrirFormulario('Importar CSV', [
        {
            id: 'id_subcuenta', label: 'Guardar en', type: 'select', value: id_subcuenta,
            options: subcuentas.map((s) => ({ value: s.id_subcuenta, label: etiquetaSubcuenta(s), color: s.color })),
        },
        { id: 'id_presupuesto', label: 'Presupuesto (opcional)', type: 'select', options: [], required: false },
        { id: 'fecha', label: 'Columna de fecha', type: 'select', options: columnas, value: fecha },
        {
            id: 'formato', label: 'Formato de la fecha', type: 'select', value: 'dma',
            options: [{ value: 'dma', label: 'Día/mes/año (31/12/2026)' }, { value: 'mda', label: 'Mes/día/año (12/31/2026)' }],
            ayuda: 'Las fechas tipo 2026-12-31 o 31/dic/2026 se reconocen solas.',
        },
        { id: 'descripcion', label: 'Columna de descripción', type: 'select', options: columnas, value: descripcion },
        { id: 'monto', label: 'Columna de monto o de cargos', type: 'select', options: columnas, value: Math.max(0, monto) },
        {
            id: 'abono', label: 'Columna de abonos (si el banco los separa)', type: 'select', options: conNinguna,
            value: abono >= 0 && abono !== monto ? abono : NINGUNA,
            ayuda: 'Si eliges columna de abonos, la primera se toma como cargos (gastos).',
        },
        {
            id: 'signo', label: 'Si hay una sola columna de monto, los gastos son', type: 'select', value: 'negativos',
            options: [{ value: 'negativos', label: 'Números negativos' }, { value: 'positivos', label: 'Números positivos' }],
        },
        {
            id: 'categoria', label: 'Categoría si no se puede adivinar', type: 'select', options: CATEGORIAS, value: 'Otros',
            ayuda: 'Se sugiere una categoría según la descripción (Uber → Transporte, Netflix → Entretenimiento…).',
        },
    ], async (v) => {
        const col = (k) => Number(v[k]);
        const filas = [];
        let malas = 0;
        for (const f of datos) {
            const fechaIso = leerFecha(f[col('fecha')] ?? '', v.formato);
            const desc = (f[col('descripcion')] ?? '').trim().slice(0, 200);
            let cantidad;
            let tipo;
            if (v.abono !== NINGUNA) {
                const c = leerMonto(f[col('monto')] ?? '');
                const a = leerMonto(f[col('abono')] ?? '');
                if (Math.abs(c) > 0) {
                    cantidad = Math.abs(c);
                    tipo = 'Gasto';
                } else if (Math.abs(a) > 0) {
                    cantidad = Math.abs(a);
                    tipo = 'Ingreso';
                }
            } else {
                const n = leerMonto(f[col('monto')] ?? '');
                if (n) {
                    const esGasto = v.signo === 'negativos' ? n < 0 : n > 0;
                    cantidad = Math.abs(n);
                    tipo = esGasto ? 'Gasto' : 'Ingreso';
                }
            }
            cantidad = Math.round(cantidad * 100) / 100;
            if (!fechaIso || !desc || !cantidad) {
                malas++;
                continue;
            }
            filas.push({ fecha: fechaIso, descripcion: desc, cantidad, tipo, categoria: sugerirCategoria(desc, v.categoria) });
        }
        if (!filas.length) return 'Ninguna fila tiene fecha, descripción y monto válidos con esas columnas.';

        const gastos = filas.filter((f) => f.tipo === 'Gasto');
        const destino = subcuentas.find((s) => s.id_subcuenta === Number(v.id_subcuenta));
        const resumen = [
            `En "${archivo.nombre}" hay:`,
            `• ${gastos.length} gastos por ${moneda.format(gastos.reduce((s, f) => s + f.cantidad, 0))}`,
            `• ${filas.length - gastos.length} ingresos por ${moneda.format(filas.filter((f) => f.tipo === 'Ingreso').reduce((s, f) => s + f.cantidad, 0))}`,
            malas ? `• ${malas} filas se ignorarán (sin fecha, descripción o monto; p. ej. totales o saldos)` : null,
            '',
            `Se guardarán en ${nombreSubcuenta(destino)}.`,
        ].filter((l) => l !== null).join('\n');
        const ok = await confirmar({ titulo: `¿Importar ${filas.length} movimientos?`, mensaje: resumen, aceptar: 'Importar' });
        if (!ok) return 'Importación cancelada. Puedes cambiar las columnas y volver a intentar.';

        const r = await api.transacciones.importar({
            id_subcuenta: destino.id_subcuenta, id_presupuesto: idPresupuesto(v.id_presupuesto), filas,
        });
        cerrarFormulario();
        mostrarAviso(`Se importaron ${r.importadas} movimientos.`
            + (r.duplicadas ? ` ${r.duplicadas} ya estaban registrados y se omitieron.` : ''), { duracion: 8000 });
        await refrescarVista();
    }, { intro: `Archivo: ${archivo.nombre} (${datos.length} filas). Indica qué columna es cada dato.`, textoGuardar: 'Importar' });
    vincularPresupuestos($('f_id_subcuenta'), $('f_id_presupuesto'), presupuestos, id_presupuesto ?? NINGUNO);
}
