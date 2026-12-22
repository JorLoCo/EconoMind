// Movimientos recurrentes (renta, sueldo, suscripciones) y recordatorios de los que vienen.
// El proceso principal los registra como transacciones cuando llega su fecha (ver main.js).

const DIAS_PROXIMOS = 7;

function cuandoTexto(fecha) {
    const dias = diasHasta(fecha);
    if (dias <= 0) return 'Hoy';
    if (dias === 1) return 'Mañana';
    return `En ${dias} días`;
}

// Número junto a la pestaña con los movimientos de los próximos días
async function actualizarAvisoRecurrentes() {
    const limite = hoy(DIAS_PROXIMOS);
    const n = (await api.recurrentes.listar()).filter((r) => r.proxima <= limite).length;
    $('avisoRecurrentes').textContent = n;
    $('avisoRecurrentes').hidden = n === 0;
    $('avisoRecurrentes').title = `${n} ${n === 1 ? 'movimiento' : 'movimientos'} en los próximos ${DIAS_PROXIMOS} días`;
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
            <span class="num ${r.tipo === 'Gasto' ? 'gasto' : 'ingreso'}">${r.tipo === 'Gasto' ? '−' : '+'}${moneda.format(r.cantidad)}</span>
        </li>`).join('');

    $('sinRecurrentes').hidden = lista.length > 0;
    const tbody = $('tablaRecurrentes');
    tbody.innerHTML = lista.map((r) => `
        <tr data-id="${r.id_recurrente}" class="fila-clic" title="Clic para editar">
            <td>${formatoFecha(r.proxima)}</td>
            <td>${escapar(r.descripcion)}</td>
            <td>${r.principal ? escapar(r.cuenta) : `<span class="sub">${escapar(r.cuenta)} ›</span> ${escapar(r.subcuenta)}`}</td>
            <td>${r.presupuesto ? escapar(r.presupuesto) : '<span class="muted">—</span>'}</td>
            <td class="categoria">${icono(r.categoria)} ${escapar(r.categoria)}</td>
            <td>${escapar(r.frecuencia)}</td>
            <td class="num ${r.tipo === 'Gasto' ? 'gasto' : 'ingreso'}">${r.tipo === 'Gasto' ? '−' : '+'}${moneda.format(r.cantidad)}</td>
            <td class="acciones-fila">
                <button class="icono-btn visible" data-accion="editar" title="Editar" aria-label="Editar ${escapar(r.descripcion)}">${icono('editar')}</button>
                <button class="icono-btn visible" data-accion="eliminar" title="Dejar de registrar" aria-label="Dejar de registrar ${escapar(r.descripcion)}">${icono('cerrar')}</button>
            </td>
        </tr>`).join('');
    // Clic en la fila o en su botón Editar: editar; en ✕: eliminar
    tbody.onclick = (e) => {
        const fila = e.target.closest('tr[data-id]');
        if (!fila) return;
        const r = lista.find((x) => x.id_recurrente === Number(fila.dataset.id));
        if (e.target.closest('[data-accion="eliminar"]')) eliminarRecurrente(r);
        else formularioRecurrente(r);
    };
    actualizarAvisoRecurrentes();
}

async function formularioRecurrente(r) {
    const [subcuentas, presupuestos] = await Promise.all([api.subcuentas.todos(), api.presupuestos.todos()]);
    if (!subcuentas.length) return pedirPrimeraCuenta();
    const opcionesSub = subcuentas.map((s) => ({ value: s.id_subcuenta, label: etiquetaSubcuenta(s), color: s.color }));
    const contexto = contextoActual();
    abrirFormulario(r ? 'Editar recurrente' : 'Nuevo movimiento recurrente', [
        { id: 'descripcion', label: 'Descripción', value: r?.descripcion, ayuda: r ? '' : 'Por ejemplo: Renta, Netflix, Sueldo' },
        { id: 'cantidad', label: 'Monto', type: 'number', min: 0, step: '0.01', value: r?.cantidad ?? '' },
        { id: 'tipo', label: 'Tipo', type: 'select', options: ['Gasto', 'Ingreso'], value: r?.tipo || 'Gasto' },
        { id: 'categoria', label: 'Categoría', type: 'select', options: CATEGORIAS, value: r?.categoria || 'Otros' },
        {
            id: 'id_subcuenta', label: 'Cuenta o subcuenta', type: 'select', options: opcionesSub,
            value: r ? r.id_subcuenta : (contexto.id_subcuenta ?? opcionesSub[0].value),
        },
        {
            id: 'id_presupuesto', label: 'Presupuesto (opcional)', type: 'select', options: [], required: false,
            ayuda: 'Si llega una fecha que este presupuesto no cubre, se usa el de la misma subcuenta que sí la cubra (útil con presupuestos mensuales).',
        },
        { id: 'frecuencia', label: 'Se repite', type: 'select', options: FRECUENCIAS, value: r?.frecuencia || 'Mensual' },
        {
            id: 'proxima', label: 'Próxima fecha', type: 'date', value: r?.proxima || hoy(),
            ayuda: 'Si pones una fecha pasada, se registrarán también los pagos pendientes desde entonces (los ya registrados no se repiten).',
        },
    ], async (v) => {
        if (!v.descripcion) return 'Escribe una descripción.';
        if (isNaN(v.cantidad) || v.cantidad <= 0) return 'El monto debe ser mayor a 0.';
        const datos = {
            ...v,
            id_subcuenta: Number(v.id_subcuenta),
            id_presupuesto: idPresupuesto(v.id_presupuesto),
        };
        let creadas = [];
        if (r) creadas = await api.recurrentes.editar({ ...datos, id_recurrente: r.id_recurrente });
        else await api.recurrentes.agregar(datos);
        creadas = creadas.concat(await api.recurrentes.procesar());
        if (creadas.length) {
            mostrarAviso(`Se registraron ${creadas.length} ${creadas.length === 1 ? 'movimiento pendiente' : 'movimientos pendientes'} de "${v.descripcion}".`);
        }
        await refrescarVista();
    });
    vincularPresupuestos($('f_id_subcuenta'), $('f_id_presupuesto'), presupuestos,
        r ? (r.id_presupuesto ?? NINGUNO) : (contexto.id_presupuesto ?? NINGUNO));
}

async function eliminarRecurrente(r) {
    const ok = await confirmar({
        titulo: `¿Dejar de registrar "${r.descripcion}"?`,
        mensaje: 'Los movimientos que ya se registraron se conservan.',
        aceptar: 'Dejar de registrar',
        peligro: true,
    });
    if (!ok) return;
    await api.recurrentes.eliminar(r.id_recurrente);
    await refrescarVista();
}

$('btnAgregarRecurrente').addEventListener('click', () => formularioRecurrente());

vistas.recurrentes = cargarRecurrentes;
