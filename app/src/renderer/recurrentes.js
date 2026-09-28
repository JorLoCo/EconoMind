// Movimientos recurrentes (renta, sueldo, suscripciones) y recordatorios de pagos próximos.
// El proceso principal los registra como transacciones cuando llega su fecha (ver main.js).

const DIAS_PROXIMOS = 7;

function cuandoTexto(fecha) {
    const dias = diasHasta(fecha);
    if (dias <= 0) return 'Hoy';
    if (dias === 1) return 'Mañana';
    return `En ${dias} días`;
}

// Número junto a la pestaña con los pagos de los próximos días
async function actualizarAvisoRecurrentes() {
    const limite = hoy(DIAS_PROXIMOS);
    const n = (await api.recurrentes.listar()).filter((r) => r.proxima <= limite).length;
    $('avisoRecurrentes').textContent = n;
    $('avisoRecurrentes').hidden = n === 0;
    $('avisoRecurrentes').title = `${n} ${n === 1 ? 'pago' : 'pagos'} en los próximos ${DIAS_PROXIMOS} días`;
}

async function cargarRecurrentes() {
    const lista = await api.recurrentes.listar();
    const limite = hoy(DIAS_PROXIMOS);
    const proximos = lista.filter((r) => r.proxima <= limite);

    $('proximosPagos').hidden = !proximos.length;
    $('listaProximos').innerHTML = proximos.map((r) => `
        <li>
            <span class="cuando">${cuandoTexto(r.proxima)}</span>
            <span>${escapar(r.descripcion)}</span>
            <span class="num ${r.tipo === 'Gasto' ? 'gasto' : 'ingreso'}">${r.tipo === 'Gasto' ? '-' : '+'}${moneda.format(r.cantidad)}</span>
        </li>`).join('');

    $('sinRecurrentes').hidden = lista.length > 0;
    const tbody = $('tablaRecurrentes');
    tbody.innerHTML = lista.map((r) => `
        <tr data-id="${r.id_recurrente}">
            <td>${formatoFecha(r.proxima)}</td>
            <td>${escapar(r.descripcion)}</td>
            <td>${r.principal ? escapar(r.cuenta) : `<span class="sub">${escapar(r.cuenta)} ›</span> ${escapar(r.subcuenta)}`}</td>
            <td>${r.presupuesto ? escapar(r.presupuesto) : '<span class="muted">—</span>'}</td>
            <td class="categoria">${escapar(r.categoria)}</td>
            <td>${escapar(r.frecuencia)}</td>
            <td class="num ${r.tipo === 'Gasto' ? 'gasto' : 'ingreso'}">${r.tipo === 'Gasto' ? '-' : '+'}${moneda.format(r.cantidad)}</td>
            <td class="acciones-fila">
                <button class="btn-link" data-accion="editar">Editar</button>
                <button class="btn-link peligro" data-accion="eliminar">Eliminar</button>
            </td>
        </tr>`).join('');
    tbody.querySelectorAll('button[data-accion]').forEach((btn) => {
        const r = lista.find((x) => x.id_recurrente === Number(btn.closest('tr').dataset.id));
        btn.addEventListener('click', () =>
            btn.dataset.accion === 'editar' ? formularioRecurrente(r) : eliminarRecurrente(r));
    });
    actualizarAvisoRecurrentes();
}

async function formularioRecurrente(r) {
    const subcuentas = await api.subcuentas.todos();
    if (!subcuentas.length) {
        alert('Primero crea una cuenta en la pestaña Presupuestos.');
        return;
    }
    const opcionesSub = subcuentas.map((s) => ({ value: s.id_subcuenta, label: nombreSubcuenta(s) }));
    const presupuestos = await api.presupuestos.todos();
    const opcionesPres = [
        { value: NINGUNA, label: '(ninguno)' },
        ...presupuestos.map((p) => ({ value: p.id_presupuesto, label: `${nombreSubcuenta(p)} › ${p.nombre}` })),
    ];
    abrirFormulario(r ? 'Editar recurrente' : 'Nuevo movimiento recurrente', [
        { id: 'descripcion', label: 'Descripción', value: r?.descripcion, ayuda: r ? '' : 'Por ejemplo: Renta, Netflix, Sueldo' },
        { id: 'cantidad', label: 'Monto', type: 'number', min: 0, step: '0.01', value: r?.cantidad ?? '' },
        { id: 'tipo', label: 'Tipo', type: 'select', options: ['Gasto', 'Ingreso'], value: r?.tipo || 'Gasto' },
        { id: 'categoria', label: 'Categoría', type: 'select', options: CATEGORIAS, value: r?.categoria || 'Otros' },
        {
            id: 'id_subcuenta', label: 'Cuenta', type: 'select', options: opcionesSub,
            value: r ? r.id_subcuenta : (subcuentaSeleccionada ?? opcionesSub[0].value),
        },
        {
            id: 'id_presupuesto', label: 'Presupuesto (opcional)', type: 'select', options: opcionesPres,
            value: r ? (r.id_presupuesto ?? NINGUNA) : (presupuestoSeleccionado ?? NINGUNA),
            ayuda: 'Si llega una fecha que este presupuesto no cubre, se usa el de la misma subcuenta que sí la cubra (útil con presupuestos mensuales).',
        },
        { id: 'frecuencia', label: 'Se repite', type: 'select', options: FRECUENCIAS, value: r?.frecuencia || 'Mensual' },
        {
            id: 'proxima', label: 'Próxima fecha', type: 'date', value: r?.proxima || hoy(),
            ayuda: 'Si pones una fecha pasada, se registrarán también los pagos pendientes desde entonces.',
        },
    ], async (v) => {
        if (!v.descripcion) return 'Escribe una descripción.';
        if (isNaN(v.cantidad) || v.cantidad <= 0) return 'El monto debe ser mayor a 0.';
        const datos = {
            ...v,
            id_subcuenta: Number(v.id_subcuenta),
            id_presupuesto: v.id_presupuesto === NINGUNA ? null : Number(v.id_presupuesto),
        };
        if (r) await api.recurrentes.editar({ ...datos, id_recurrente: r.id_recurrente });
        else await api.recurrentes.agregar(datos);
        const creadas = await api.recurrentes.procesar();
        if (creadas.length) {
            alert(`Se registraron ${creadas.length} ${creadas.length === 1 ? 'transacción pendiente' : 'transacciones pendientes'} de "${v.descripcion}".`);
        }
        await cargarRecurrentes();
    });
}

async function eliminarRecurrente(r) {
    if (!confirm(`¿Dejar de registrar "${r.descripcion}"? Las transacciones que ya se crearon se conservan.`)) return;
    await api.recurrentes.eliminar(r.id_recurrente);
    await cargarRecurrentes();
}

$('btnAgregarRecurrente').addEventListener('click', () => formularioRecurrente());

vistas.recurrentes = cargarRecurrentes;
