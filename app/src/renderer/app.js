// Vista principal: cuentas, subcuentas, presupuestos y transacciones. Se carga al final (ver index.html).

let cuentaSeleccionada = null;
let subcuentaSeleccionada = null;
let presupuestoSeleccionado = null;
let cuentasCache = [];
let subcuentasCache = [];
let presupuestosCache = [];
let transaccionesCache = [];
let claveTransacciones = null;

// Recarga las tres listas del sidebar en orden "de adentro hacia afuera": así, cuando cada una se
// dibuja, ya sabe si su elemento seleccionado tiene hijos o no (para mostrar el "+" en la tarjeta
// o la sección completa, según corresponda).
async function refrescarSidebar() {
    await cargarPresupuestos();
    await cargarSubcuentas();
    await cargarCuentas();
}

// ---------------- Cuentas (agrupadoras; el dinero vive en sus subcuentas) ----------------
async function cargarCuentas() {
    cuentasCache = await api.cuentas.listar();
    const ul = $('listaCuentas');
    if (!cuentasCache.length) {
        ul.innerHTML = '<li class="vacia">Aún no tienes cuentas.</li>';
    } else {
        ul.innerHTML = cuentasCache.map((c) => {
            const activa = c.id_cuenta === cuentaSeleccionada;
            // Resaltada solo mientras se ve la cuenta en sí, no una de sus subcuentas
            const enCuenta = activa && subcuentaEsPrincipal();
            const agregarSubcuenta = activa && !subcuentasCache.some((s) => !s.principal)
                ? '<button class="btn-icono" data-accion="agregar-subcuenta" title="Agregar subcuenta">+</button>' : '';
            return `
            <li data-id="${c.id_cuenta}" class="${enCuenta ? 'activo' : ''}">
                <div class="fila">
                    <span class="nombre"><span class="punto-color" data-color="${c.color}"></span>${escapar(c.nombre)}</span>
                    <span>
                        ${agregarSubcuenta}
                        <button class="icono-btn" data-accion="editar" title="Editar">Editar</button>
                        <button class="icono-btn" data-accion="eliminar" title="Eliminar">✕</button>
                    </span>
                </div>
                <div class="fila">
                    <span class="sub">${escapar(c.tipo)}</span>
                    <span class="saldo ${c.saldo < 0 ? 'alerta' : ''}">${moneda.format(c.saldo)}</span>
                </div>
            </li>`;
        }).join('');
    }
    aplicarColores(ul);
    ul.querySelectorAll('li[data-id]').forEach((li) => {
        const cuenta = cuentasCache.find((c) => c.id_cuenta === Number(li.dataset.id));
        li.addEventListener('click', (e) => {
            const accion = e.target.dataset.accion;
            if (accion === 'editar') return formularioCuenta(cuenta);
            if (accion === 'eliminar') return eliminarCuenta(cuenta);
            if (accion === 'agregar-subcuenta') return formularioSubcuenta();
            seleccionarCuenta(cuenta.id_cuenta);
        });
    });
}

// Al elegir una cuenta se abre su parte general (la subcuenta principal)
async function seleccionarCuenta(id) {
    const subcuentas = await api.subcuentas.listar(id);
    cuentaSeleccionada = id;
    subcuentaSeleccionada = subcuentas.find((s) => s.principal)?.id_subcuenta ?? null;
    presupuestoSeleccionado = null;
    await refrescarSidebar();
    mostrarDetalle();
}

function subcuentaEsPrincipal() {
    return !!subcuentasCache.find((s) => s.id_subcuenta === subcuentaSeleccionada)?.principal;
}

async function formularioCuenta(cuenta) {
    const principal = cuenta ? (await api.subcuentas.listar(cuenta.id_cuenta)).find((s) => s.principal) : null;
    abrirFormulario(cuenta ? 'Editar cuenta' : 'Nueva cuenta', [
        { id: 'nombre', label: 'Nombre', value: cuenta?.nombre },
        { id: 'tipo', label: 'Tipo', type: 'select', options: TIPOS_CUENTA, value: cuenta?.tipo || 'Bancaria' },
        {
            id: 'saldo_inicial', label: 'Saldo inicial', type: 'number', step: '0.01', value: principal?.saldo_inicial ?? 0,
            ayuda: 'Lo que tenía la cuenta antes de empezar a registrar movimientos (sin contar sus subcuentas). En una tarjeta de crédito, lo que debes va en negativo.',
        },
        {
            id: 'color', label: 'Color', type: 'color', options: COLORES_SUBCUENTA, value: principal?.color ?? colorSugerido([]),
            ayuda: 'Para reconocerla de un vistazo, sobre todo al elegir origen o destino en una transferencia.',
        },
    ], async ({ nombre, tipo, saldo_inicial, color }) => {
        if (!nombre) return 'Escribe un nombre.';
        if (isNaN(saldo_inicial)) return 'El saldo inicial debe ser un número.';
        if (cuenta) {
            await api.cuentas.editar({ id_cuenta: cuenta.id_cuenta, nombre, tipo, saldo_inicial, color });
            await refrescarSidebar();
            mostrarDetalle();
        } else {
            const id = await api.cuentas.agregar({ nombre, tipo, saldo_inicial, color });
            seleccionarCuenta(id);
        }
    });
}

async function eliminarCuenta(cuenta) {
    if (!confirm(`¿Eliminar la cuenta "${cuenta.nombre}" junto con todas sus subcuentas, presupuestos, transacciones y transferencias?`)) return;
    await api.cuentas.eliminar(cuenta.id_cuenta);
    if (cuentaSeleccionada === cuenta.id_cuenta) {
        cuentaSeleccionada = null;
        subcuentaSeleccionada = null;
        presupuestoSeleccionado = null;
    }
    await refrescarSidebar();
    mostrarDetalle();
}

// ---------------- Subcuentas (aquí vive el dinero) ----------------
async function cargarSubcuentas() {
    const ul = $('listaSubcuentas');
    if (!cuentaSeleccionada) {
        subcuentasCache = [];
        ul.innerHTML = '';
        $('seccionSubcuentas').hidden = true;
        await actualizarBotonTransferir();
        return;
    }
    subcuentasCache = await api.subcuentas.listar(cuentaSeleccionada);
    // La principal es la propia cuenta y no se lista. Si no hay más, no se muestra la sección:
    // el "+" para crear la primera vive en la tarjeta de la cuenta (ver cargarCuentas).
    const extras = subcuentasCache.filter((s) => !s.principal);
    $('seccionSubcuentas').hidden = extras.length === 0;
    if (!extras.length) {
        ul.innerHTML = '';
        await actualizarBotonTransferir();
        return;
    }
    const cuenta = cuentasCache.find((c) => c.id_cuenta === cuentaSeleccionada);
    $('tituloSeccionSubcuentas').textContent = `Subcuentas · ${cuenta?.nombre ?? ''}`;
    ul.innerHTML = extras.map((s) => {
        const activa = s.id_subcuenta === subcuentaSeleccionada;
        const agregarPresupuesto = activa && presupuestosCache.length === 0
            ? '<button class="btn-icono" data-accion="agregar-presupuesto" title="Agregar presupuesto">+</button>' : '';
        return `
            <li data-id="${s.id_subcuenta}" class="${activa ? 'activo' : ''}">
                <div class="fila">
                    <span class="nombre"><span class="punto-color" data-color="${s.color}"></span>${escapar(s.nombre)}</span>
                    <span>
                        ${agregarPresupuesto}
                        <button class="icono-btn" data-accion="editar" title="Editar">Editar</button>
                        <button class="icono-btn" data-accion="eliminar" title="Eliminar">✕</button>
                    </span>
                </div>
                <div class="fila">
                    <span class="sub">${escapar(s.tipo)}</span>
                    <span class="saldo ${s.saldo < 0 ? 'alerta' : ''}">${moneda.format(s.saldo)}</span>
                </div>
            </li>`;
    }).join('');
    aplicarColores(ul);
    ul.querySelectorAll('li[data-id]').forEach((li) => {
        const subcuenta = subcuentasCache.find((s) => s.id_subcuenta === Number(li.dataset.id));
        li.addEventListener('click', (e) => {
            const accion = e.target.dataset.accion;
            if (accion === 'editar') return formularioSubcuenta(subcuenta);
            if (accion === 'eliminar') return eliminarSubcuenta(subcuenta);
            if (accion === 'agregar-presupuesto') return formularioPresupuesto();
            seleccionarSubcuenta(subcuenta.id_subcuenta);
        });
    });
    await actualizarBotonTransferir();
}

// El botón de transferir depende de cuántas subcuentas hay en total, no solo en la cuenta abierta
async function actualizarBotonTransferir() {
    const todas = await api.subcuentas.todos();
    $('btnTransferir').disabled = todas.length < 2;
}

async function seleccionarSubcuenta(id) {
    subcuentaSeleccionada = id;
    presupuestoSeleccionado = null;
    await refrescarSidebar();
    mostrarDetalle();
}

function formularioSubcuenta(subcuenta) {
    abrirFormulario(subcuenta ? 'Editar subcuenta' : 'Nueva subcuenta', [
        { id: 'nombre', label: 'Nombre', value: subcuenta?.nombre },
        { id: 'tipo', label: 'Tipo', type: 'select', options: TIPOS_CUENTA, value: subcuenta?.tipo || 'Bancaria' },
        {
            id: 'saldo_inicial', label: 'Saldo inicial', type: 'number', step: '0.01', value: subcuenta?.saldo_inicial ?? 0,
            ayuda: 'Lo que tenía la subcuenta antes de empezar a registrar movimientos. En una tarjeta de crédito, lo que debes va en negativo.',
        },
        {
            id: 'color', label: 'Color', type: 'color', options: COLORES_SUBCUENTA, value: subcuenta?.color ?? colorSugerido(subcuentasCache),
            ayuda: 'Para reconocerla de un vistazo, sobre todo al elegir origen o destino en una transferencia.',
        },
    ], async ({ nombre, tipo, saldo_inicial, color }) => {
        if (!nombre) return 'Escribe un nombre.';
        if (isNaN(saldo_inicial)) return 'El saldo inicial debe ser un número.';
        if (subcuenta) {
            await api.subcuentas.editar({ id_subcuenta: subcuenta.id_subcuenta, nombre, tipo, saldo_inicial, color });
            await refrescarSidebar();
            mostrarDetalle();
        } else {
            const id = await api.subcuentas.agregar({ id_cuenta: cuentaSeleccionada, nombre, tipo, saldo_inicial, color });
            seleccionarSubcuenta(id);
        }
    });
}

async function eliminarSubcuenta(subcuenta) {
    if (!confirm(`¿Eliminar la subcuenta "${subcuenta.nombre}" junto con sus presupuestos, transacciones y transferencias?`)) return;
    await api.subcuentas.eliminar(subcuenta.id_subcuenta);
    // Si era la abierta, se vuelve a la parte general de la cuenta
    if (subcuentaSeleccionada === subcuenta.id_subcuenta) return seleccionarCuenta(cuentaSeleccionada);
    await refrescarSidebar();
    mostrarDetalle();
}

// ---------------- Transferencias (entre subcuentas) ----------------
// Etiqueta de una subcuenta para los selectores de "Desde"/"Hacia": aclara cuál es el dinero
// "general" de la cuenta (la principal) y muestra el saldo disponible, para no transferir a ciegas.
const etiquetaTransferencia = (s) =>
    `${nombreSubcuenta(s)}${s.principal ? ' (general)' : ''} — ${moneda.format(s.saldo)}`;

// Sugiere origen/destino según qué se estaba viendo al pedir la transferencia: el general reparte
// (por defecto sale de ahí), un apartado se llena (por defecto le entra, desde el general de su
// misma cuenta). Sin nada seleccionado, simplemente toma las dos primeras subcuentas que haya.
function sugerirOrigenDestino(todas) {
    const actual = todas.find((s) => s.id_subcuenta === subcuentaSeleccionada);
    const otraDeLaCuenta = (esPrincipal) => todas.find((s) => s.cuenta === actual.cuenta && s.principal === esPrincipal);
    if (actual?.principal) {
        const destino = otraDeLaCuenta(false) ?? todas.find((s) => s.id_subcuenta !== actual.id_subcuenta) ?? todas[0];
        return { origen: actual.id_subcuenta, destino: destino.id_subcuenta };
    }
    if (actual) {
        const origen = otraDeLaCuenta(true) ?? todas.find((s) => s.id_subcuenta !== actual.id_subcuenta) ?? todas[0];
        return { origen: origen.id_subcuenta, destino: actual.id_subcuenta };
    }
    const origen = todas[0].id_subcuenta;
    const destino = (todas.find((s) => s.id_subcuenta !== origen) ?? todas[0]).id_subcuenta;
    return { origen, destino };
}

async function formularioTransferencia() {
    const todas = await api.subcuentas.todos();
    const opciones = todas.map((s) => ({ value: s.id_subcuenta, label: etiquetaTransferencia(s), color: s.color }));
    const { origen, destino } = sugerirOrigenDestino(todas);
    abrirFormulario('Transferir', [
        { id: 'id_subcuenta_origen', label: 'Origen (de dónde sale el dinero)', type: 'select', options: opciones, value: origen },
        { id: 'id_subcuenta_destino', label: 'Destino (a dónde llega el dinero)', type: 'select', options: opciones, value: destino },
        { id: 'cantidad', label: 'Monto', type: 'number', min: 0, step: '0.01' },
        { id: 'fecha', label: 'Fecha', type: 'date', value: hoy() },
        { id: 'descripcion', label: 'Descripción (opcional)', required: false, value: '' },
    ], async (v) => {
        const t = { ...v, id_subcuenta_origen: Number(v.id_subcuenta_origen), id_subcuenta_destino: Number(v.id_subcuenta_destino) };
        if (t.id_subcuenta_origen === t.id_subcuenta_destino) return 'Elige dos subcuentas distintas.';
        if (isNaN(t.cantidad) || t.cantidad <= 0) return 'El monto debe ser mayor a 0.';
        await api.transferencias.agregar(t);
        await refrescarSidebar();
        mostrarDetalle();
    }, { intro: 'Mover dinero entre tus cuentas y subcuentas no cuenta como gasto ni como ingreso.', textoGuardar: 'Transferir' });

    // Ya no se puede elegir la misma subcuenta en Origen y en Destino: en cuanto se elige una en un
    // selector, desaparece como opción disponible en el otro (antes el error solo salía al guardar).
    const selOrigen = $('f_id_subcuenta_origen');
    const selDestino = $('f_id_subcuenta_destino');
    const sincronizarOpciones = () => {
        [...selOrigen.options].forEach((o) => { o.hidden = o.value === selDestino.value; });
        [...selDestino.options].forEach((o) => { o.hidden = o.value === selOrigen.value; });
    };
    selOrigen.addEventListener('change', sincronizarOpciones);
    selDestino.addEventListener('change', sincronizarOpciones);
    sincronizarOpciones();
}

async function pintarTransferencias(subcuenta) {
    const lista = await api.transferencias.listar(subcuenta.id_subcuenta);
    $('sinTransferencias').hidden = lista.length > 0;
    const tbody = $('tablaTransferencias');
    tbody.innerHTML = lista.map((t) => {
        const sale = t.id_subcuenta_origen === subcuenta.id_subcuenta;
        return `
            <tr data-id="${t.id_transferencia}">
                <td>${formatoFecha(t.fecha)}</td>
                <td>${sale ? `Hacia <strong>${escapar(t.subcuenta_destino)}</strong>` : `Desde <strong>${escapar(t.subcuenta_origen)}</strong>`}</td>
                <td>${escapar(t.descripcion)}</td>
                <td class="num ${sale ? 'gasto' : 'ingreso'}">${sale ? '-' : '+'}${moneda.format(t.cantidad)}</td>
                <td class="acciones-fila"><button class="btn-link peligro" data-accion="eliminar">Eliminar</button></td>
            </tr>`;
    }).join('');
    tbody.querySelectorAll('button[data-accion="eliminar"]').forEach((btn) => {
        const t = lista.find((x) => x.id_transferencia === Number(btn.closest('tr').dataset.id));
        btn.addEventListener('click', async () => {
            if (!confirm(`¿Eliminar la transferencia de ${moneda.format(t.cantidad)} del ${formatoFecha(t.fecha)}?`)) return;
            await api.transferencias.eliminar(t.id_transferencia);
            await refrescarSidebar();
            mostrarDetalle();
        });
    });
}

// ---------------- Presupuestos (opcionales, hijos de una subcuenta) ----------------
async function cargarPresupuestos() {
    const ul = $('listaPresupuestos');
    if (!subcuentaSeleccionada) {
        presupuestosCache = [];
        ul.innerHTML = '';
        $('seccionPresupuestos').hidden = true;
        return;
    }
    presupuestosCache = await api.presupuestos.listar(subcuentaSeleccionada);
    // Si la subcuenta todavía no tiene ningún presupuesto, no se muestra la sección: el "+" para
    // crear el primero vive en la propia tarjeta de la subcuenta (ver cargarSubcuentas).
    $('seccionPresupuestos').hidden = presupuestosCache.length === 0;
    if (!presupuestosCache.length) {
        ul.innerHTML = '';
        return;
    }
    const subcuenta = subcuentasCache.find((s) => s.id_subcuenta === subcuentaSeleccionada);
    const cuenta = cuentasCache.find((c) => c.id_cuenta === cuentaSeleccionada);
    $('tituloSeccionPresupuestos').textContent = `Presupuestos · ${(subcuenta?.principal ? cuenta?.nombre : subcuenta?.nombre) ?? ''}`;
    ul.innerHTML = presupuestosCache.map((p) => {
        const pct = p.cantidad_limite > 0 ? (p.gastado / p.cantidad_limite) * 100 : 0;
        return `
            <li data-id="${p.id_presupuesto}" class="${p.id_presupuesto === presupuestoSeleccionado ? 'activo' : ''}">
                <div class="fila">
                    <span class="nombre">${escapar(p.nombre)}</span>
                    <span class="sub">${moneda.format(p.gastado)} / ${moneda.format(p.cantidad_limite)}</span>
                </div>
                <div class="mini-barra"><div class="${claseProgreso(pct)}" data-ancho="${Math.min(pct, 100)}"></div></div>
            </li>`;
    }).join('');
    aplicarAnchos(ul);
    ul.querySelectorAll('li[data-id]').forEach((li) => {
        li.addEventListener('click', () => {
            presupuestoSeleccionado = Number(li.dataset.id);
            cargarPresupuestos();
            mostrarDetalle();
        });
    });
}

function formularioPresupuesto(p) {
    const inicioMes = hoy().slice(0, 8) + '01';
    abrirFormulario(p ? 'Editar presupuesto' : 'Nuevo presupuesto', [
        { id: 'nombre', label: 'Nombre', value: p?.nombre },
        { id: 'cantidad_limite', label: 'Límite de gasto', type: 'number', min: 0, step: '0.01', value: p?.cantidad_limite ?? '' },
        { id: 'fecha_inicio', label: 'Fecha de inicio', type: 'date', value: p?.fecha_inicio || inicioMes },
        { id: 'fecha_final', label: 'Fecha final', type: 'date', value: p?.fecha_final || '', required: false },
    ], async (v) => {
        if (!v.nombre) return 'Escribe un nombre.';
        if (isNaN(v.cantidad_limite) || v.cantidad_limite < 0) return 'El límite debe ser un número positivo.';
        if (v.fecha_final && v.fecha_final < v.fecha_inicio) return 'La fecha final no puede ser antes que la de inicio.';
        if (p) {
            await api.presupuestos.editar({ ...v, id_presupuesto: p.id_presupuesto });
        } else {
            presupuestoSeleccionado = await api.presupuestos.agregar({ ...v, id_subcuenta: subcuentaSeleccionada });
        }
        await refrescarSidebar();
        mostrarDetalle();
    });
}

async function eliminarPresupuesto() {
    const p = presupuestosCache.find((x) => x.id_presupuesto === presupuestoSeleccionado);
    if (!p || !confirm(`¿Eliminar el presupuesto "${p.nombre}"? Sus transacciones y movimientos recurrentes se conservan, sin presupuesto asignado.`)) return;
    await api.presupuestos.eliminar(p.id_presupuesto);
    presupuestoSeleccionado = null;
    await refrescarPresupuestos();
}

// Tras cualquier cambio: sidebar (saldos, barras) y detalle
async function refrescarPresupuestos() {
    await refrescarSidebar();
    await mostrarDetalle();
}

// ---------------- Detalle: presupuesto, cuenta/subcuenta o bienvenida ----------------
async function mostrarDetalle() {
    const subcuenta = subcuentasCache.find((s) => s.id_subcuenta === subcuentaSeleccionada);
    const p = presupuestosCache.find((x) => x.id_presupuesto === presupuestoSeleccionado);
    $('detalle').hidden = !subcuenta;
    $('vacio').hidden = !!subcuenta;
    if (subcuenta) return mostrarSubcuenta(subcuenta, p);
}

// Si p viene, se muestra el detalle de ese presupuesto (límite/gastado/disponible + sus transacciones).
// Si no, se muestra el resumen financiero de la subcuenta (o de la cuenta, si es la principal) + sus
// transferencias + las transacciones que no están asignadas a ningún presupuesto.
async function mostrarSubcuenta(s, p) {
    const cuenta = cuentasCache.find((c) => c.id_cuenta === s.id_cuenta);
    let subtitulo = `${s.tipo} · Transacciones sin presupuesto asignado`;
    // Con subcuentas, el saldo de la cuenta en la barra lateral es la suma de todo: se aclara aquí
    if (s.principal && subcuentasCache.length > 1) subtitulo += ` · Saldo total con subcuentas: ${moneda.format(cuenta.saldo)}`;
    $('tituloPresupuesto').textContent = p ? p.nombre : (s.principal ? cuenta.nombre : s.nombre);
    $('periodoPresupuesto').textContent = p
        ? (p.fecha_final ? `Del ${formatoFecha(p.fecha_inicio)} al ${formatoFecha(p.fecha_final)}` : `Desde el ${formatoFecha(p.fecha_inicio)}`)
        : subtitulo;

    $('accionesSubcuenta').hidden = !!p;
    $('accionesPresupuesto').hidden = !p;
    $('tarjetasPresupuesto').hidden = !p;
    $('barraProgresoWrap').hidden = !p;
    $('tarjetasSubcuenta').hidden = !!p;
    $('bloqueTransferenciasSubcuenta').hidden = !!p;

    if (p) {
        const disponible = p.cantidad_limite - p.gastado;
        const pct = p.cantidad_limite > 0 ? (p.gastado / p.cantidad_limite) * 100 : 0;
        $('resLimite').textContent = moneda.format(p.cantidad_limite);
        $('resGastado').textContent = moneda.format(p.gastado);
        $('resIngresos').textContent = moneda.format(p.ingresado);
        $('resDisponible').textContent = moneda.format(disponible);
        $('resDisponible').className = disponible < 0 ? 'alerta' : '';
        const barra = $('barraProgreso');
        barra.style.width = `${Math.min(pct, 100)}%`;
        barra.className = claseProgreso(pct);
    } else {
        $('subInicial').textContent = moneda.format(s.saldo_inicial);
        $('subIngresos').textContent = moneda.format(s.ingresos);
        $('subGastos').textContent = moneda.format(s.gastos);
        const neto = s.entradas - s.salidas;
        $('subTransferencias').textContent = (neto > 0 ? '+' : '') + moneda.format(neto);
        $('subSaldo').textContent = moneda.format(s.saldo);
        $('subSaldo').className = s.saldo < 0 ? 'alerta' : '';
        await pintarTransferencias(s);
    }

    // Al cambiar de subcuenta o de presupuesto dentro de ella se limpian los filtros
    const clave = `${s.id_subcuenta}:${p ? p.id_presupuesto : 'sin'}`;
    if (claveTransacciones !== clave) limpiarFiltros();
    claveTransacciones = clave;
    transaccionesCache = await api.transacciones.listar({ id_subcuenta: s.id_subcuenta, id_presupuesto: p ? p.id_presupuesto : null });
    pintarTransacciones();
}

// ---------------- Filtros ----------------
const FILTROS = ['filtroTexto', 'filtroTipo', 'filtroCategoria', 'filtroDesde', 'filtroHasta'];

$('filtroCategoria').innerHTML = '<option value="">Todas las categorías</option>'
    + CATEGORIAS.map((c) => `<option>${escapar(c)}</option>`).join('');

function limpiarFiltros() {
    FILTROS.forEach((id) => { $(id).value = ''; });
}

function transaccionesFiltradas() {
    const texto = normalizar($('filtroTexto').value.trim());
    const tipo = $('filtroTipo').value;
    const categoria = $('filtroCategoria').value;
    const desde = $('filtroDesde').value;
    const hasta = $('filtroHasta').value;
    return transaccionesCache.filter((t) =>
        (!texto || normalizar(t.descripcion).includes(texto))
        && (!tipo || t.tipo === tipo)
        && (!categoria || t.categoria === categoria)
        && (!desde || t.fecha >= desde)
        && (!hasta || t.fecha <= hasta));
}

FILTROS.forEach((id) => $(id).addEventListener('input', pintarTransacciones));
$('btnLimpiarFiltros').addEventListener('click', () => {
    limpiarFiltros();
    pintarTransacciones();
});

// ---------------- Transacciones ----------------
function pintarTransacciones() {
    const hayFiltros = FILTROS.some((id) => $(id).value);
    const transacciones = transaccionesFiltradas();
    $('btnLimpiarFiltros').hidden = !hayFiltros;
    $('sinTransacciones').hidden = transacciones.length > 0;
    $('sinTransacciones').textContent = transaccionesCache.length
        ? 'Ninguna transacción coincide con los filtros.'
        : (presupuestoSeleccionado ? 'Aún no hay transacciones en este presupuesto.' : 'Aún no hay transacciones sin presupuesto.');
    const tbody = $('tablaTransacciones');
    tbody.innerHTML = transacciones.map((t) => `
        <tr data-id="${t.id_transaccion}">
            <td>${formatoFecha(t.fecha)}</td>
            <td>${escapar(t.descripcion)}</td>
            <td class="categoria">${escapar(t.categoria)}</td>
            <td><span class="etiqueta ${t.tipo}">${escapar(t.tipo)}</span></td>
            <td class="num ${t.tipo === 'Gasto' ? 'gasto' : 'ingreso'}">
                ${t.tipo === 'Gasto' ? '-' : '+'}${moneda.format(t.cantidad)}
            </td>
            <td class="acciones-fila">
                <button class="btn-link" data-accion="editar">Editar</button>
                <button class="btn-link peligro" data-accion="eliminar">Eliminar</button>
            </td>
        </tr>`).join('');
    tbody.querySelectorAll('button[data-accion]').forEach((btn) => {
        const id = Number(btn.closest('tr').dataset.id);
        const t = transacciones.find((x) => x.id_transaccion === id);
        btn.addEventListener('click', () =>
            btn.dataset.accion === 'editar' ? formularioTransaccion(t) : eliminarTransaccion(t));
    });
}

function formularioTransaccion(t) {
    abrirFormulario(t ? 'Editar transacción' : 'Agregar transacción', [
        { id: 'descripcion', label: 'Descripción', value: t?.descripcion },
        { id: 'cantidad', label: 'Monto', type: 'number', min: 0, step: '0.01', value: t?.cantidad ?? '' },
        { id: 'tipo', label: 'Tipo', type: 'select', options: ['Gasto', 'Ingreso'], value: t?.tipo || 'Gasto' },
        { id: 'categoria', label: 'Categoría', type: 'select', options: CATEGORIAS, value: t?.categoria || 'Otros' },
        { id: 'fecha', label: 'Fecha', type: 'date', value: t?.fecha || hoy() },
    ], async (v) => {
        if (!v.descripcion) return 'Escribe una descripción.';
        if (isNaN(v.cantidad) || v.cantidad <= 0) return 'El monto debe ser mayor a 0.';
        if (!v.fecha) return 'Elige una fecha.';
        if (t) {
            await api.transacciones.editar({ ...v, id_transaccion: t.id_transaccion });
        } else {
            await api.transacciones.agregar({ ...v, id_subcuenta: subcuentaSeleccionada, id_presupuesto: presupuestoSeleccionado });
        }
        await refrescarPresupuestos();
    });
}

async function eliminarTransaccion(t) {
    if (!confirm(`¿Eliminar la transacción "${t.descripcion}"?`)) return;
    await api.transacciones.eliminar(t.id_transaccion);
    await refrescarPresupuestos();
}

// ---------------- Inicio ----------------
// Cualquier error que no se atrapó (p. ej. al eliminar) se muestra en vez de perderse en silencio
window.addEventListener('unhandledrejection', (e) => {
    alert(e.reason?.message || 'Ocurrió un error inesperado.');
});

$('btnAgregarCuenta').addEventListener('click', () => formularioCuenta());
$('btnTransferir').addEventListener('click', formularioTransferencia);
$('btnTransferirSubcuenta').addEventListener('click', formularioTransferencia);
$('btnAgregarSubcuenta').addEventListener('click', () => formularioSubcuenta());
$('btnAgregarPresupuesto').addEventListener('click', () => formularioPresupuesto());
$('btnNuevoPresupuesto').addEventListener('click', () => formularioPresupuesto());
$('btnEditarPresupuesto').addEventListener('click', () =>
    formularioPresupuesto(presupuestosCache.find((x) => x.id_presupuesto === presupuestoSeleccionado)));
$('btnEliminarPresupuesto').addEventListener('click', eliminarPresupuesto);
$('btnAgregarTransaccion').addEventListener('click', () => formularioTransaccion());
$('btnImportar').addEventListener('click', () => importarCsv(subcuentaSeleccionada, presupuestoSeleccionado));
$('btnCarpetaDatos').addEventListener('click', () => api.abrirCarpetaDatos());
$('btnExportar').addEventListener('click', async () => {
    const ruta = await api.exportarCsv();
    if (ruta) alert(`Transacciones exportadas a:\n${ruta}`);
});
$('btnRespaldar').addEventListener('click', async () => {
    const ruta = await api.respaldar();
    if (ruta) alert(`Respaldo guardado en:\n${ruta}\n\nPara restaurarlo, cierra EconoMind y copia ese archivo como economind.sqlite en la carpeta de "Mis datos".`);
});

vistas.presupuestos = refrescarPresupuestos;

// El proceso principal registró algo por su cuenta (un recurrente): recargar lo que se ve
api.alActualizarDatos(() => {
    vistas[vistaActual]?.();
    actualizarAvisoRecurrentes();
});

refrescarPresupuestos();
actualizarAvisoRecurrentes();
