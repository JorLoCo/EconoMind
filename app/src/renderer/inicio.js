// Inicio: lo primero que se ve al abrir la app. Cuánto dinero hay, cómo va el mes, qué presupuestos
// se están acabando, qué movimientos recurrentes vienen y los últimos movimientos; cada cosa lleva a su detalle.

const MAX_RECIENTES = 8;

async function cargarInicio() {
    const cuentas = await api.cuentas.listar();
    $('inicioVacio').hidden = cuentas.length > 0;
    $('inicioContenido').hidden = cuentas.length === 0;
    if (!cuentas.length) return;

    const mes = rangoMes(0);
    const mesPasado = rangoMes(-1);
    const [resumen, presupuestos, recurrentes, recientes] = await Promise.all([
        api.reportes.resumen({ id_cuenta: null, desde: mes.desde, hasta: mes.hasta, desdeMeses: mesPasado.desde }),
        api.presupuestos.todos(),
        api.recurrentes.listar(),
        api.movimientos.listar({ limite: MAX_RECIENTES }),
    ]);

    const nombreMesActual = MESES_LARGOS[Number(mes.desde.slice(5, 7)) - 1];
    const nombreMesPasado = MESES_LARGOS[Number(mesPasado.desde.slice(5, 7)) - 1];
    $('inicioTitulo').textContent = `Resumen de ${nombreMesActual}`;

    // ---- Cifras del mes ----
    // El saldo total es el real (el del banco): incluye lo apartado en metas, que se dice a un lado
    const apartado = centavos(cuentas.reduce((s, c) => s + c.apartado, 0));
    const total = centavos(cuentas.reduce((s, c) => s + c.saldo, 0));
    const pasado = resumen.porMes.find((x) => x.mes === mesPasado.desde.slice(0, 7)) ?? { ingresos: 0, gastos: 0 };
    const { ingresos, gastos } = resumen.totales;
    const balance = centavos(ingresos - gastos);
    $('inSaldo').textContent = moneda.format(total);
    $('inSaldo').className = total < 0 ? 'alerta' : '';
    $('inSaldoNota').textContent = `En ${cuentas.length} ${cuentas.length === 1 ? 'cuenta' : 'cuentas'}`
        + (apartado > 0 ? ` · ${notaEnMetas({ apartado })}` : '');
    $('inIngresos').textContent = moneda.format(ingresos);
    $('inIngresosNota').textContent = `En ${nombreMesPasado}: ${moneda.format(pasado.ingresos)}`;
    $('inGastos').textContent = moneda.format(gastos);
    $('inGastosNota').textContent = `En ${nombreMesPasado}: ${moneda.format(pasado.gastos)}`;
    $('inBalance').textContent = (balance > 0 ? '+' : '') + moneda.format(balance);
    $('inBalance').className = balance < 0 ? 'alerta' : balance > 0 ? 'ingreso' : '';
    $('inBalanceNota').textContent = balance < 0 ? 'Gastaste más de lo que entró' : 'Ingresos menos gastos';

    // ---- Cuentas ----
    $('inicioCuentas').innerHTML = cuentas.map((c) => `
        <li data-cuenta="${c.id_cuenta}" tabindex="0" role="button">
            <span class="nombre"><span class="punto-color" data-color="${c.color}"></span><span class="texto-corto" title="${escapar(c.nombre)}">${escapar(c.nombre)}</span></span>
            ${c.apartado > 0 ? desgloseMetas(c) : `<span class="saldo ${c.saldo < 0 ? 'alerta' : ''}">${moneda.format(c.saldo)}</span>`}
        </li>`).join('');
    aplicarColores($('inicioCuentas'));
    alActivar($('inicioCuentas'), 'li[data-cuenta]', (li) => irACuenta(Number(li.dataset.cuenta)));

    // ---- Presupuestos activos (los que cubren hoy), los más apretados primero ----
    const dia = hoy();
    const activos = presupuestos
        .filter((p) => presupuestoCubre(p, dia))
        .map((p) => ({ ...p, pct: p.cantidad_limite > 0 ? (p.gastado / p.cantidad_limite) * 100 : 0 }))
        .sort((a, b) => b.pct - a.pct);
    $('inicioPresupuestosPanel').hidden = !activos.length;
    $('inicioPresupuestos').innerHTML = activos.slice(0, 5).map((p) => {
        const resta = centavos(p.cantidad_limite - p.gastado);
        return `
        <div class="ppto-mini" data-ppto="${p.id_presupuesto}" tabindex="0" role="button">
            <div class="fila">
                <span class="nombre">${escapar(p.nombre)} <span class="sub">${escapar(nombreSubcuenta(p))}</span></span>
                <span class="sub ${resta < 0 ? 'alerta' : ''}">${resta < 0 ? `Excedido ${moneda.format(-resta)}` : `Quedan ${moneda.format(resta)}`}</span>
            </div>
            <div class="mini-barra"><div class="${claseProgreso(p.pct)}" data-ancho="${Math.min(p.pct, 100)}"></div></div>
        </div>`;
    }).join('');
    aplicarAnchos($('inicioPresupuestos'));
    alActivar($('inicioPresupuestos'), '[data-ppto]', (el) => {
        const p = activos.find((x) => x.id_presupuesto === Number(el.dataset.ppto));
        irACuenta(p.id_cuenta, p.id_subcuenta, p.id_presupuesto);
    });

    // ---- Próximos movimientos recurrentes ----
    const proximos = recurrentes.filter((r) => r.proxima <= hoy(DIAS_PROXIMOS));
    $('inicioProximosPanel').hidden = !proximos.length;
    $('inicioProximos').innerHTML = proximos.slice(0, 5).map((r) => `
        <li>
            <span class="nombre"><span class="cuando">${cuandoTexto(r.proxima)}</span> <span class="texto-corto" title="${escapar(r.descripcion)}">${escapar(r.descripcion)}</span></span>
            <span class="saldo ${r.tipo === 'Gasto' ? 'gasto' : 'ingreso'}">${r.tipo === 'Gasto' ? '−' : '+'}${moneda.format(r.cantidad)}</span>
        </li>`).join('');

    // ---- Últimos movimientos ----
    $('inicioSinMovimientos').hidden = recientes.length > 0;
    pintarMovimientos($('inicioMovimientos'), recientes, {}, { agrupar: true });
}

// Clic o Enter sobre los elementos de una lista (son navegables también con el teclado)
function alActivar(contenedor, selector, fn) {
    contenedor.onclick = (e) => {
        const el = e.target.closest(selector);
        if (el) fn(el);
    };
    contenedor.onkeydown = (e) => {
        const el = e.target.closest(selector);
        if (el && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            fn(el);
        }
    };
}

$('btnPrimeraCuenta').addEventListener('click', async () => {
    await mostrarVista('cuentas');
    formularioCuenta();
});

vistas.inicio = cargarInicio;
