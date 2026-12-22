// Vista de análisis: totales del periodo, gasto por categoría y evolución mes a mes.
// Las gráficas se dibujan a mano (HTML y SVG) porque la CSP no permite cargar librerías externas.

const compacto = new Intl.NumberFormat('es-MX', {
    style: 'currency', currency: 'MXN', notation: 'compact', maximumFractionDigits: 1,
});
let ultimoResumen = null;

function rangoPeriodo(periodo) {
    const d = new Date();
    const inicioMes = (desplazamiento) => aIso(new Date(d.getFullYear(), d.getMonth() + desplazamiento, 1));
    switch (periodo) {
        case 'mesPasado':
            return { desde: inicioMes(-1), hasta: aIso(new Date(d.getFullYear(), d.getMonth(), 0)), texto: 'Mes pasado' };
        case '3meses':
            return { desde: inicioMes(-2), hasta: hoy(), texto: 'Últimos 3 meses' };
        case 'anio':
            return { desde: `${d.getFullYear()}-01-01`, hasta: hoy(), texto: `En ${d.getFullYear()}` };
        case 'todo':
            return { desde: '1900-01-01', hasta: '9999-12-31', texto: 'Desde el inicio' };
        default:
            return { ...rangoMes(0), texto: 'Este mes' };
    }
}

// Los 12 meses que terminan en el actual, como "AAAA-MM"
function ultimos12Meses() {
    const d = new Date();
    return Array.from({ length: 12 }, (_, i) => {
        const m = new Date(d.getFullYear(), d.getMonth() - 11 + i, 1);
        return `${m.getFullYear()}-${dosDigitos(m.getMonth() + 1)}`;
    });
}

const nombreMes = (clave, conAnio) => {
    const [a, m] = clave.split('-');
    return `${MESES[Number(m) - 1]}${conAnio ? ` ${a.slice(2)}` : ''}`;
};

async function cargarAnalisis() {
    // Mantener la cuenta elegida aunque se agreguen o borren cuentas
    const cuentas = await api.cuentas.listar();
    const sel = $('analisisCuenta');
    const previa = sel.value;
    sel.innerHTML = '<option value="">Todas las cuentas</option>'
        + cuentas.map((c) => `<option value="${c.id_cuenta}">${escapar(c.nombre)}</option>`).join('');
    if (cuentas.some((c) => String(c.id_cuenta) === previa)) sel.value = previa;

    const rango = rangoPeriodo($('analisisPeriodo').value);
    const meses = ultimos12Meses();
    const r = await api.reportes.resumen({
        id_cuenta: sel.value ? Number(sel.value) : null,
        desde: rango.desde,
        hasta: rango.hasta,
        desdeMeses: `${meses[0]}-01`,
    });
    ultimoResumen = { ...r, meses };

    $('anIngresos').textContent = moneda.format(r.totales.ingresos);
    $('anGastos').textContent = moneda.format(r.totales.gastos);
    const balance = centavos(r.totales.ingresos - r.totales.gastos);
    $('anBalance').textContent = (balance > 0 ? '+' : '') + moneda.format(balance);
    $('anBalance').className = balance < 0 ? 'alerta' : '';
    $('anPeriodoTexto').textContent = rango.texto;

    pintarCategorias(r.porCategoria);
    pintarMeses();
}

// ---- Gasto por categoría: barras horizontales ordenadas de mayor a menor ----
// (con 10 categorías posibles, las barras se comparan mejor que las rebanadas de una dona)
function pintarCategorias(porCategoria) {
    const cont = $('graficaCategorias');
    if (!porCategoria.length) {
        cont.innerHTML = '<p class="muted centro">No hay gastos en este periodo.</p>';
        return;
    }
    const total = porCategoria.reduce((s, c) => s + c.total, 0);
    const maximo = porCategoria[0].total;
    cont.innerHTML = porCategoria.map((c, i) => `
        <div class="barra-h-fila" tabindex="0" data-i="${i}" role="img"
             aria-label="${escapar(c.categoria)}: ${moneda.format(c.total)}, ${Math.round((c.total / total) * 100)}% del gasto, ${c.movimientos} ${c.movimientos === 1 ? 'movimiento' : 'movimientos'}">
            <span class="barra-h-etiqueta">${escapar(c.categoria)}</span>
            <span class="barra-h-pista"><span class="barra-h serie-gastos" data-ancho="${(c.total / maximo) * 100}"></span></span>
            <span class="barra-h-valor">${moneda.format(c.total)} <small>${Math.round((c.total / total) * 100)}%</small></span>
        </div>`).join('');
    aplicarAnchos(cont);
    cont.querySelectorAll('.barra-h-fila').forEach((fila) => {
        const c = porCategoria[Number(fila.dataset.i)];
        const lineas = [
            [moneda.format(c.total), c.categoria],
            [`${((c.total / total) * 100).toFixed(1)}%`, 'del gasto total'],
            [String(c.movimientos), c.movimientos === 1 ? 'movimiento' : 'movimientos'],
        ];
        conTooltip(fila, () => lineas);
    });
}

// ---- Ingresos y gastos por mes: columnas agrupadas en SVG ----
function pintarMeses() {
    if (!ultimoResumen) return;
    const { porMes, meses } = ultimoResumen;
    const datos = meses.map((mes) => {
        const fila = porMes.find((x) => x.mes === mes);
        return { mes, ingresos: fila?.ingresos || 0, gastos: fila?.gastos || 0 };
    });

    // Tabla (la misma información sin depender de la gráfica)
    $('tablaMeses').innerHTML = datos.map((d) => `
        <tr><td>${nombreMes(d.mes, true)}</td>
            <td class="num">${moneda.format(d.ingresos)}</td>
            <td class="num">${moneda.format(d.gastos)}</td>
            <td class="num">${moneda.format(centavos(d.ingresos - d.gastos))}</td></tr>`).join('');

    const cont = $('graficaMeses');
    const ancho = Math.max(cont.clientWidth, 480);
    const alto = 240;
    const m = { arriba: 12, derecha: 8, abajo: 28, izquierda: 64 };
    const areaAncho = ancho - m.izquierda - m.derecha;
    const areaAlto = alto - m.arriba - m.abajo;
    const maximo = Math.max(...datos.flatMap((d) => [d.ingresos, d.gastos]));

    if (!maximo) {
        cont.innerHTML = '<p class="muted centro">No hay movimientos en los últimos 12 meses.</p>';
        return;
    }

    const marcas = marcasEje(maximo);
    const tope = marcas[marcas.length - 1];
    const y = (v) => m.arriba + areaAlto - (v / tope) * areaAlto;
    const banda = areaAncho / datos.length;
    const grosor = Math.min(20, (banda - 12) / 2);

    let svg = `<svg width="${ancho}" height="${alto}" role="group" aria-label="Ingresos y gastos de los últimos 12 meses">`;
    for (const v of marcas) {
        svg += `<line class="rejilla" x1="${m.izquierda}" x2="${ancho - m.derecha}" y1="${y(v)}" y2="${y(v)}"/>`;
        svg += `<text class="eje" x="${m.izquierda - 8}" y="${y(v) + 4}" text-anchor="end">${escapar(compacto.format(v))}</text>`;
    }
    datos.forEach((d, i) => {
        const centro = m.izquierda + banda * i + banda / 2;
        svg += `<rect class="zona" data-i="${i}" tabindex="0" role="img"
            aria-label="${escapar(nombreMes(d.mes, true))}: ingresos ${moneda.format(d.ingresos)}, gastos ${moneda.format(d.gastos)}" x="${m.izquierda + banda * i}" y="${m.arriba}" width="${banda}" height="${areaAlto}"/>`;
        // 2px de separación entre las dos columnas del mes
        svg += columna(centro - grosor - 1, y(d.ingresos), grosor, y(0) - y(d.ingresos), 'serie-ingresos');
        svg += columna(centro + 1, y(d.gastos), grosor, y(0) - y(d.gastos), 'serie-gastos');
        const conAnio = i === 0 || d.mes.endsWith('-01');
        svg += `<text class="eje" x="${centro}" y="${alto - 8}" text-anchor="middle">${escapar(nombreMes(d.mes, conAnio))}</text>`;
    });
    svg += `<line class="base" x1="${m.izquierda}" x2="${ancho - m.derecha}" y1="${y(0)}" y2="${y(0)}"/></svg>`;
    cont.innerHTML = svg;

    cont.querySelectorAll('.zona').forEach((zona) => {
        const d = datos[Number(zona.dataset.i)];
        conTooltip(zona, () => [
            [nombreMes(d.mes, true), ''],
            [moneda.format(d.ingresos), 'Ingresos', 'serie-ingresos'],
            [moneda.format(d.gastos), 'Gastos', 'serie-gastos'],
            [moneda.format(centavos(d.ingresos - d.gastos)), 'Balance'],
        ]);
    });
}

// Columna con la punta redondeada (4px) y la base recta
function columna(x, yTop, w, h, clase) {
    if (h <= 0) return '';
    const r = Math.min(4, h, w / 2);
    return `<path class="${clase}" pointer-events="none" d="M${x},${yTop + h} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} `
        + `H${x + w - r} Q${x + w},${yTop} ${x + w},${yTop + r} V${yTop + h} Z"/>`;
}

// Marcas "redondas" para el eje (0, 2,000, 4,000…)
function marcasEje(maximo, cantidad = 4) {
    const paso0 = maximo / cantidad;
    const potencia = 10 ** Math.floor(Math.log10(paso0));
    const paso = [1, 2, 2.5, 5, 10].map((f) => f * potencia).find((p) => p >= paso0);
    const marcas = [];
    for (let v = 0; v < maximo + paso; v += paso) marcas.push(v);
    return marcas;
}

// ---- Tooltip compartido (mouse y teclado) ----
// lineas: [[valor, etiqueta, claseSerie?]]; el valor va primero y resaltado
function conTooltip(el, lineas) {
    const tip = $('tooltip');
    const mostrar = (x, yPos) => {
        tip.replaceChildren(...lineas().map(([valor, etiqueta, serie]) => {
            const fila = document.createElement('div');
            if (serie) {
                const clave = document.createElement('i');
                clave.className = `clave-linea ${serie}`;
                fila.append(clave);
            }
            const fuerte = document.createElement('strong');
            fuerte.textContent = valor;
            fila.append(fuerte, document.createTextNode(etiqueta ? ` ${etiqueta}` : ''));
            return fila;
        }));
        tip.hidden = false;
        const { width, height } = tip.getBoundingClientRect();
        tip.style.left = `${Math.min(x + 14, window.innerWidth - width - 8)}px`;
        tip.style.top = `${Math.min(yPos + 14, window.innerHeight - height - 8)}px`;
    };
    el.addEventListener('pointermove', (e) => mostrar(e.clientX, e.clientY));
    el.addEventListener('focus', () => {
        const r = el.getBoundingClientRect();
        mostrar(r.left + r.width / 2, r.top + r.height / 2);
    });
    el.addEventListener('pointerleave', () => { tip.hidden = true; });
    el.addEventListener('blur', () => { tip.hidden = true; });
}

$('analisisPeriodo').addEventListener('change', cargarAnalisis);
$('analisisCuenta').addEventListener('change', cargarAnalisis);
window.addEventListener('resize', () => {
    if (vistaActual === 'analisis') pintarMeses();
});

vistas.analisis = cargarAnalisis;
