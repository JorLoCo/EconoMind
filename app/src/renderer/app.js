// Vista Cuentas: la lista de cuentas a la izquierda y, de la cuenta abierta, sus subcuentas (en
// tarjetas, para ver de un vistazo cómo está repartido el dinero), los presupuestos de la subcuenta
// elegida y sus movimientos. Se carga al final (ver index.html) y arranca la app.

// En subcuentaSeleccionada, "toda la cuenta" (todas sus subcuentas juntas); los id reales son positivos
const TODA_LA_CUENTA = 0;

let cuentaSeleccionada = null;
let subcuentaSeleccionada = null;
let cuentasCache = [];
let subcuentasCache = [];
let presupuestosCache = [];
let claveLista = null;

const listaCuenta = crearListaMovimientos($('movimientosCuenta'), {
    periodo: 'todo',
    alCambiarFiltros: resaltarPresupuesto,
});

const cuentaAbierta = () => cuentasCache.find((c) => c.id_cuenta === cuentaSeleccionada);
const subcuentaAbierta = () => subcuentasCache.find((s) => s.id_subcuenta === subcuentaSeleccionada);

// La parte general se llama "General" solo cuando hay apartados de los cuales distinguirla; si la
// cuenta no está dividida, es simplemente la cuenta
function nombreParte(s) {
    if (!s.principal) return s.nombre;
    return subcuentasCache.length > 1 ? 'General' : cuentaAbierta()?.nombre ?? 'General';
}

async function refrescarCuentas() {
    await cargarCuentas();
    await mostrarCuenta();
}

// ---------------- Lista de cuentas (izquierda) ----------------
async function cargarCuentas() {
    cuentasCache = await api.cuentas.listar();
    if (!cuentasCache.some((c) => c.id_cuenta === cuentaSeleccionada)) {
        cuentaSeleccionada = cuentasCache[0]?.id_cuenta ?? null;
        subcuentaSeleccionada = null;
    }
    const ul = $('listaCuentas');
    ul.innerHTML = cuentasCache.length
        ? cuentasCache.map((c) => `
            <li data-id="${c.id_cuenta}" class="${c.id_cuenta === cuentaSeleccionada ? 'activo' : ''}" tabindex="0" role="button">
                <div class="fila">
                    <span class="nombre"><span class="punto-color" data-color="${c.color}"></span><span class="texto-corto" title="${escapar(c.nombre)}">${escapar(c.nombre)}</span></span>
                    <span class="saldo ${c.saldo < 0 ? 'alerta' : ''}">${moneda.format(c.saldo)}</span>
                </div>
                <span class="sub">${escapar(c.tipo)}</span>
            </li>`).join('')
        : '<li class="vacia">Aún no tienes cuentas.</li>';
    aplicarColores(ul);
    alActivar(ul, 'li[data-id]', (li) => seleccionarCuenta(Number(li.dataset.id)));

    // A nivel de cuenta se muestra el saldo real (el del banco): las metas solo restan de lo
    // disponible dentro de su subcuenta
    const total = centavos(cuentasCache.reduce((s, c) => s + c.saldo, 0));
    $('totalCuentas').textContent = moneda.format(total);
    $('totalCuentas').className = total < 0 ? 'alerta' : '';
    $('pieCuentas').hidden = cuentasCache.length < 2;
}

function seleccionarCuenta(id) {
    cuentaSeleccionada = id;
    subcuentaSeleccionada = null;
    return conservandoFoco(refrescarCuentas);
}

function seleccionarSubcuenta(id) {
    subcuentaSeleccionada = id;
    return conservandoFoco(mostrarCuenta);
}

// Desde Inicio (o cualquier otro lado): abrir una cuenta, y opcionalmente una subcuenta y un presupuesto
async function irACuenta(id_cuenta, id_subcuenta = null, id_presupuesto = null) {
    cuentaSeleccionada = id_cuenta;
    subcuentaSeleccionada = id_subcuenta;
    await mostrarVista('cuentas');
    if (id_presupuesto) listaCuenta.fijarPresupuesto(String(id_presupuesto));
}

// Qué se está viendo, para proponerlo al registrar un movimiento, importar o crear un recurrente
function contextoActual() {
    if (vistaActual !== 'cuentas' || !cuentaSeleccionada) return {};
    const id_subcuenta = subcuentaSeleccionada === TODA_LA_CUENTA || subcuentaSeleccionada === null
        ? subcuentasCache.find((s) => s.principal)?.id_subcuenta
        : subcuentaSeleccionada;
    const p = listaCuenta.presupuesto();
    return { id_subcuenta, id_presupuesto: p && p !== 'sin' ? Number(p) : null };
}

// ---------------- Cuenta abierta ----------------
async function mostrarCuenta() {
    const cuenta = cuentasCache.find((c) => c.id_cuenta === cuentaSeleccionada);
    $('cuentasVacio').hidden = !!cuenta;
    $('cuentaDetalle').hidden = !cuenta;
    if (!cuenta) return;

    subcuentasCache = await api.subcuentas.listar(cuenta.id_cuenta);
    const principal = subcuentasCache.find((s) => s.principal);
    const conApartados = subcuentasCache.length > 1;
    // Al abrir una cuenta se ve su parte general; "toda la cuenta" solo existe si hay apartados
    const valida = subcuentaSeleccionada === TODA_LA_CUENTA
        ? conApartados
        : subcuentasCache.some((s) => s.id_subcuenta === subcuentaSeleccionada);
    if (!valida) subcuentaSeleccionada = principal.id_subcuenta;
    const toda = subcuentaSeleccionada === TODA_LA_CUENTA;
    const sub = subcuentasCache.find((s) => s.id_subcuenta === subcuentaSeleccionada);
    presupuestosCache = sub ? await api.presupuestos.listar(sub.id_subcuenta) : [];

    // Encabezado
    $('cuentaTitulo').innerHTML = `<span class="punto-color grande" data-color="${cuenta.color}"></span>${escapar(cuenta.nombre)}`;
    aplicarColores($('cuentaTitulo'));
    $('cuentaSubtitulo').textContent = `${cuenta.tipo} · Saldo total ${moneda.format(cuenta.saldo)}`
        + (conApartados ? ` repartido en ${subcuentasCache.length} partes` : '')
        + (cuenta.apartado > 0 ? ` · ${notaEnMetas(cuenta)}` : '');

    pintarSubcuentas(cuenta, conApartados);
    pintarPanelSubcuenta(cuenta, sub);
    pintarPresupuestos(sub);

    $('btnImportar').hidden = toda;
    const clave = `${cuenta.id_cuenta}:${subcuentaSeleccionada}`;
    await listaCuenta.cargar({
        alcance: toda ? { id_cuenta: cuenta.id_cuenta } : { id_subcuenta: sub.id_subcuenta },
        presupuestos: toda ? null : presupuestosCache,
        limpiarFiltros: clave !== claveLista,
    });
    claveLista = clave;
}

// Tarjetas de subcuentas: la parte General (el dinero sin apartar), cada apartado y, si hay
// apartados, "Toda la cuenta" para ver todo junto
function pintarSubcuentas(cuenta, conApartados) {
    // Cada subcuenta muestra su saldo; si tiene metas, el desglose Total / En metas / Disponible.
    // "Toda la cuenta" muestra en grande el total real (el que se ve en el banco).
    const tarjeta = (id, nombre, datos, nota, color) => {
        const activa = id === subcuentaSeleccionada;
        const toda = id === TODA_LA_CUENTA;
        if (toda && datos.apartado > 0) nota += ` · ${notaEnMetas(datos)}`;
        const cifra = datos.apartado > 0 && !toda ? desgloseMetas(datos)
            : `<strong class="${datos.saldo < 0 ? 'alerta' : ''}">${moneda.format(datos.saldo)}</strong>`;
        return `
            <button type="button" class="sub-card ${activa ? 'activa' : ''}" data-sub="${id}" ${activa && color ? `data-borde="${color}"` : ''}
                    aria-pressed="${activa}">
                <span class="sub-card-nombre">${color ? `<span class="punto-color" data-color="${color}"></span>` : ''}${escapar(nombre)}</span>
                ${cifra}
                <span class="sub">${escapar(nota)}</span>
            </button>`;
    };
    const principal = subcuentasCache.find((s) => s.principal);
    const apartados = subcuentasCache.filter((s) => !s.principal);
    $('tiraSubcuentas').innerHTML = [
        conApartados ? tarjeta(TODA_LA_CUENTA, 'Toda la cuenta', cuenta, 'Todas juntas', null) : '',
        tarjeta(principal.id_subcuenta, nombreParte(principal), principal, conApartados ? 'Dinero sin apartar' : 'Todo el dinero de la cuenta', principal.color),
        ...apartados.map((s) => tarjeta(s.id_subcuenta, s.nombre, s, s.tipo, s.color)),
        `<button type="button" class="sub-card nueva" data-accion="nueva-subcuenta">
            <span class="sub-card-nombre">+ Nueva subcuenta</span>
            <span class="sub">Aparta dinero para algo (renta, viaje…)</span>
        </button>`,
    ].join('');
    aplicarColores($('tiraSubcuentas'));
    $('tiraSubcuentas').onclick = (e) => {
        if (e.target.closest('[data-accion="nueva-subcuenta"]')) return formularioSubcuenta();
        const card = e.target.closest('[data-sub]');
        if (card) seleccionarSubcuenta(Number(card.dataset.sub));
    };
}

// Saldo de lo elegido y de dónde sale: saldo inicial + ingresos − gastos ± transferencias
function pintarPanelSubcuenta(cuenta, sub) {
    const datos = sub ?? cuenta;
    const neto = centavos(datos.entradas - datos.salidas);
    $('panelNombre').textContent = sub ? nombreParte(sub) : 'Toda la cuenta';
    // En una subcuenta se muestra lo disponible y, a un lado, lo apartado en metas junto con el total
    // real. En "toda la cuenta" se muestra el saldo real, que incluye lo de las metas.
    const mostrado = sub ? saldoDisponible(datos) : datos.saldo;
    $('subSaldo').textContent = moneda.format(mostrado);
    $('subSaldo').className = mostrado < 0 ? 'alerta' : '';
    $('subApartado').hidden = !(datos.apartado > 0);
    $('subApartado').textContent = datos.apartado <= 0 ? ''
        : sub ? `Hay ${notaApartado(datos)} (con eso, ${moneda.format(datos.saldo)} en total)`
            : `Incluye ${moneda.format(datos.apartado)} apartados en metas`;
    $('subInicial').textContent = moneda.format(datos.saldo_inicial);
    $('subIngresos').textContent = `${datos.ingresos ? '+' : ''}${moneda.format(datos.ingresos)}`;
    $('subGastos').textContent = `${datos.gastos ? '−' : ''}${moneda.format(datos.gastos)}`;
    $('subTransferencias').textContent = (neto > 0 ? '+' : neto < 0 ? '−' : '') + moneda.format(Math.abs(neto));
    // La parte General se edita con la cuenta (su saldo inicial es el de la cuenta)
    const esApartado = sub && !sub.principal;
    $('btnEditarSubcuenta').hidden = !esApartado;
    $('btnEliminarSubcuenta').hidden = !esApartado;
    $('btnTransferirSubcuenta').innerHTML = `${icono('transferir')} ${esApartado ? 'Pasar dinero aquí' : 'Transferir'}`;
    // Se cuadra desde una parte concreta (a ella va el ajuste); desde "toda la cuenta" no
    $('btnCuadrar').hidden = !sub;
}

// ---------------- Cuadrar saldo ----------------
// Si el saldo real de la cuenta no coincide con lo que dice la app (casi siempre por gastos que no se
// registraron), se escribe el total real (lo que dice el banco o lo que hay en la cartera: las
// subcuentas solo existen en la app) y la diferencia se registra en la subcuenta desde la que se pidió
// cuadrar, como un movimiento de ajuste (un gasto o un ingreso normal, sin presupuesto, que se puede
// editar o eliminar como cualquier otro).
function formularioCuadrar(sub) {
    const cuenta = cuentaAbierta();
    const nombre = nombreParte(sub);
    const dividida = subcuentasCache.length > 1;
    const html = `
        <div class="cuadrar-cifras"><span>Según EconoMind, ${escapar(cuenta.nombre)} tiene en total</span><strong>${moneda.format(cuenta.saldo)}</strong></div>
        <div class="campo campo-monto">
            <label for="f_real">¿Cuánto hay de verdad en ${escapar(cuenta.nombre)}?</label>
            <div class="monto-entrada"><span>$</span><input id="f_real" type="number" step="0.01" required placeholder="0.00"></div>
            <small>El total que te dice el banco o lo que cuentas en tu cartera${dividida ? ', sin separar por subcuentas' : ''}.${cuenta.apartado > 0 ? ` Incluye lo apartado en metas (${moneda.format(cuenta.apartado)}): ese dinero sigue en la cuenta.` : ''}</small>
        </div>
        <p class="cuadrar-diferencia" id="cuadrarDiferencia"></p>
        <div class="campo">
            <label for="f_desc_ajuste">Descripción</label>
            <input id="f_desc_ajuste" maxlength="200">
        </div>
        <div class="campo">
            <label for="f_fecha_ajuste">Fecha</label>
            <input id="f_fecha_ajuste" type="date" required value="${hoy()}">
        </div>`;

    const diferencia = () => Math.round((parseFloat($('f_real').value) - cuenta.saldo) * 100) / 100;
    let descripcionTocada = false;

    abrirModal(`Cuadrar ${cuenta.nombre}`, html, async () => {
        const dif = diferencia();
        if (isNaN(dif)) return 'Escribe cuánto hay de verdad.';
        if (!$('f_fecha_ajuste').value) return 'Elige una fecha.';
        if (dif === 0) {
            mostrarAviso(`${cuenta.nombre} ya cuadra: no se registró nada.`);
            return;
        }
        const t = {
            id_subcuenta: sub.id_subcuenta,
            id_presupuesto: null,
            descripcion: $('f_desc_ajuste').value.trim() || 'Ajuste de saldo',
            cantidad: Math.abs(dif),
            tipo: dif < 0 ? 'Gasto' : 'Ingreso',
            categoria: 'Otros',
            fecha: $('f_fecha_ajuste').value,
        };
        const id = await api.transacciones.agregar(t);
        await refrescarVista();
        mostrarAviso(`${cuenta.nombre} cuadrada: se registró ${dif < 0 ? 'un gasto' : 'un ingreso'} de ajuste por ${moneda.format(t.cantidad)}${dividida ? ` en ${nombre}` : ''}.`, {
            deshacer: async () => {
                await api.transacciones.eliminar(id);
                await refrescarVista();
            },
        });
    }, {
        intro: `Útil si se te pasó registrar algo: escribe el saldo real y la diferencia se registra como un ajuste${dividida ? ` en ${nombre}` : ''}.`,
        textoGuardar: 'Cuadrar',
    });

    // Se ve la diferencia mientras se escribe, y la descripción propuesta cambia según sea gasto o ingreso
    $('f_real').addEventListener('input', () => {
        const dif = diferencia();
        const texto = $('cuadrarDiferencia');
        if (isNaN(dif)) {
            texto.textContent = '';
        } else if (dif === 0) {
            texto.textContent = 'Ya cuadra, no hay diferencia.';
        } else {
            const donde = dividida ? ` en ${escapar(nombre)}` : '';
            texto.innerHTML = dif < 0
                ? `Faltan <strong class="gasto">${moneda.format(-dif)}</strong>: se registrará como gasto${donde}.`
                : `Sobran <strong class="ingreso">${moneda.format(dif)}</strong>: se registrará como ingreso${donde}.`;
        }
        if (!descripcionTocada) {
            $('f_desc_ajuste').value = !isNaN(dif) && dif < 0 ? 'Ajuste de saldo (gastos no registrados)' : 'Ajuste de saldo';
        }
    });
    $('f_desc_ajuste').addEventListener('input', () => { descripcionTocada = true; });
    $('f_real').focus();
}

// ---------------- Presupuestos de la subcuenta elegida ----------------
function pintarPresupuestos(sub) {
    $('bloquePresupuestos').hidden = !sub;
    if (!sub) return;
    $('presupuestosDe').textContent = nombreParte(sub);
    $('sinPresupuestos').hidden = presupuestosCache.length > 0;
    const dia = hoy();
    $('listaPresupuestos').innerHTML = presupuestosCache.map((p) => {
        const pct = p.cantidad_limite > 0 ? (p.gastado / p.cantidad_limite) * 100 : 0;
        const resta = centavos(p.cantidad_limite - p.gastado);
        const terminado = p.fecha_final && p.fecha_final < dia;
        const pendiente = p.fecha_inicio > dia;
        let cuando = periodoPresupuesto(p);
        if (terminado) cuando += ' · terminó';
        else if (pendiente) cuando += ' · aún no empieza';
        else if (p.fecha_final) {
            const dias = diasHasta(p.fecha_final);
            cuando += dias === 0 ? ' · termina hoy' : ` · quedan ${dias} ${dias === 1 ? 'día' : 'días'}`;
        }
        return `
            <div class="ppto-card ${terminado ? 'terminado' : ''}" data-id="${p.id_presupuesto}" tabindex="0" role="button"
                 title="Clic para ver solo sus movimientos">
                <div class="ppto-head">
                    <strong>${escapar(p.nombre)}</strong>
                    <span class="ppto-acciones">
                        <button type="button" class="icono-btn" data-accion="editar" title="Editar presupuesto" aria-label="Editar presupuesto ${escapar(p.nombre)}">${icono('editar')}</button>
                        <button type="button" class="icono-btn" data-accion="eliminar" title="Eliminar presupuesto" aria-label="Eliminar presupuesto ${escapar(p.nombre)}">${icono('cerrar')}</button>
                    </span>
                </div>
                <span class="sub">${escapar(cuando)}</span>
                <div class="mini-barra"><div class="${claseProgreso(pct)}" data-ancho="${Math.min(pct, 100)}"></div></div>
                <div class="ppto-cifras">
                    <span>${moneda.format(p.gastado)} <span class="sub">de ${moneda.format(p.cantidad_limite)}</span></span>
                    <span class="${resta < 0 ? 'alerta' : 'ingreso'}">${resta < 0 ? `Excedido ${moneda.format(-resta)}` : `Quedan ${moneda.format(resta)}`}</span>
                </div>
            </div>`;
    }).join('');
    aplicarAnchos($('listaPresupuestos'));

    // Clic en la tarjeta: ver solo sus movimientos (otro clic quita el filtro)
    const activar = (e) => {
        const card = e.target.closest('.ppto-card');
        if (!card) return;
        const p = presupuestosCache.find((x) => x.id_presupuesto === Number(card.dataset.id));
        const accion = e.target.closest('[data-accion]')?.dataset.accion;
        if (accion === 'editar') return formularioPresupuesto(p);
        if (accion === 'eliminar') return eliminarPresupuesto(p);
        listaCuenta.fijarPresupuesto(listaCuenta.presupuesto() === card.dataset.id ? '' : card.dataset.id);
    };
    $('listaPresupuestos').onclick = activar;
    $('listaPresupuestos').onkeydown = (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('ppto-card')) {
            e.preventDefault();
            activar(e);
        }
    };
}

// La tarjeta del presupuesto por el que se está filtrando la lista queda resaltada, y el título de
// la lista lo dice
function resaltarPresupuesto() {
    const elegido = listaCuenta.presupuesto();
    $('listaPresupuestos').querySelectorAll('.ppto-card').forEach((c) => {
        c.classList.toggle('activo', c.dataset.id === elegido);
        c.setAttribute('aria-pressed', String(c.dataset.id === elegido));
    });
    const sub = subcuentasCache.find((s) => s.id_subcuenta === subcuentaSeleccionada);
    const p = presupuestosCache.find((x) => String(x.id_presupuesto) === elegido);
    let titulo = sub ? `Movimientos de ${nombreParte(sub)}` : 'Movimientos de toda la cuenta';
    if (p) titulo += ` · presupuesto ${p.nombre}`;
    else if (elegido === 'sin') titulo += ' · sin presupuesto';
    $('tituloMovimientos').textContent = titulo;
}

function formularioPresupuesto(p) {
    const sub = subcuentasCache.find((s) => s.id_subcuenta === (p?.id_subcuenta ?? subcuentaSeleccionada));
    const { desde, hasta } = rangoMes(0);
    abrirFormulario(p ? 'Editar presupuesto' : `Nuevo presupuesto en ${nombreParte(sub)}`, [
        { id: 'nombre', label: 'Nombre', value: p?.nombre, placeholder: 'Ej. Septiembre, Súper, Vacaciones' },
        { id: 'cantidad_limite', label: 'Límite de gasto', type: 'number', min: 0, step: '0.01', value: p?.cantidad_limite ?? '' },
        { id: 'fecha_inicio', label: 'Desde', type: 'date', value: p?.fecha_inicio || desde },
        {
            id: 'fecha_final', label: 'Hasta (opcional)', type: 'date', value: p ? (p.fecha_final || '') : hasta, required: false,
            ayuda: 'Por defecto, el mes actual. Déjalo vacío para un presupuesto sin fecha de fin.',
        },
    ], async (v) => {
        if (!v.nombre) return 'Escribe un nombre.';
        if (isNaN(v.cantidad_limite) || v.cantidad_limite < 0) return 'El límite debe ser un número positivo.';
        if (v.fecha_final && v.fecha_final < v.fecha_inicio) return 'La fecha final no puede ser antes que la de inicio.';
        if (p) {
            await api.presupuestos.editar({ ...v, id_presupuesto: p.id_presupuesto });
        } else {
            await api.presupuestos.agregar({ ...v, id_subcuenta: sub.id_subcuenta });
        }
        await refrescarVista();
    }, {
        intro: p ? '' : 'Un límite de gasto para esta subcuenta durante un periodo. Al registrar un gasto eliges si cuenta dentro de él.',
    });
}

async function eliminarPresupuesto(p) {
    const ok = await confirmar({
        titulo: `¿Eliminar el presupuesto "${p.nombre}"?`,
        mensaje: 'Sus movimientos y recurrentes no se borran: se quedan en la subcuenta, sin presupuesto.',
        aceptar: 'Eliminar presupuesto',
        peligro: true,
    });
    if (!ok) return;
    await api.presupuestos.eliminar(p.id_presupuesto);
    if (listaCuenta.presupuesto() === String(p.id_presupuesto)) listaCuenta.fijarPresupuesto('');
    await refrescarVista();
    mostrarAviso(`Se eliminó el presupuesto "${p.nombre}".`);
}

// ---------------- Cuentas y subcuentas: crear, editar, eliminar ----------------
async function formularioCuenta(cuenta) {
    const principal = cuenta ? (await api.subcuentas.listar(cuenta.id_cuenta)).find((s) => s.principal) : null;
    const todas = await api.subcuentas.todos();
    abrirFormulario(cuenta ? 'Editar cuenta' : 'Nueva cuenta', [
        { id: 'nombre', label: 'Nombre', value: cuenta?.nombre, placeholder: 'Ej. BBVA, Efectivo, Tarjeta Nu' },
        { id: 'tipo', label: 'Tipo', type: 'select', options: TIPOS_CUENTA, value: cuenta?.tipo || 'Bancaria' },
        {
            id: 'saldo_inicial', label: 'Saldo inicial', type: 'number', step: '0.01', value: principal?.saldo_inicial ?? 0,
            ayuda: 'Lo que tenía la cuenta antes de empezar a registrar movimientos (sin contar sus subcuentas). En una tarjeta de crédito, lo que debes va en negativo.',
        },
        {
            id: 'color', label: 'Color', type: 'color', options: COLORES_SUBCUENTA, value: principal?.color ?? colorSugerido(todas),
            ayuda: 'Para reconocerla de un vistazo en las listas y al transferir.',
        },
    ], async ({ nombre, tipo, saldo_inicial, color }) => {
        if (!nombre) return 'Escribe un nombre.';
        if (isNaN(saldo_inicial)) return 'El saldo inicial debe ser un número.';
        if (cuenta) {
            await api.cuentas.editar({ id_cuenta: cuenta.id_cuenta, nombre, tipo, saldo_inicial, color });
            await refrescarVista();
        } else {
            const id = await api.cuentas.agregar({ nombre, tipo, saldo_inicial, color });
            await irACuenta(id);
            mostrarAviso(`Cuenta "${nombre}" creada. Ya puedes registrar movimientos o dividirla en subcuentas.`);
        }
    }, { textoGuardar: cuenta ? 'Guardar' : 'Crear cuenta' });
}

async function eliminarCuenta(cuenta) {
    const ok = await confirmar({
        titulo: `¿Eliminar la cuenta "${cuenta.nombre}"?`,
        mensaje: 'Se borrarán también sus subcuentas, presupuestos, movimientos, transferencias y recurrentes. Esto no se puede deshacer.',
        aceptar: 'Eliminar cuenta',
        peligro: true,
    });
    if (!ok) return;
    await api.cuentas.eliminar(cuenta.id_cuenta);
    await refrescarVista();
    mostrarAviso(`Se eliminó la cuenta "${cuenta.nombre}".`);
}

function formularioSubcuenta(subcuenta) {
    const cuenta = cuentasCache.find((c) => c.id_cuenta === cuentaSeleccionada);
    const principal = subcuentasCache.find((s) => s.principal);
    abrirFormulario(subcuenta ? 'Editar subcuenta' : `Nueva subcuenta en ${cuenta.nombre}`, [
        { id: 'nombre', label: 'Nombre', value: subcuenta?.nombre, placeholder: 'Ej. Renta, Viaje, Fondo de emergencia' },
        { id: 'tipo', label: 'Tipo', type: 'select', options: TIPOS_CUENTA, value: subcuenta?.tipo || cuenta.tipo },
        // Solo al crearla: el dinero se pasa desde la parte general con una transferencia, así el
        // total de la cuenta no cambia. Después se aparta con "Transferir".
        ...(subcuenta ? [] : [{
            id: 'apartar', label: '¿Cuánto apartar ahora? (opcional)', type: 'number', min: 0, step: '0.01', value: '', required: false,
            ayuda: `Se pasa desde el dinero general de la cuenta (hay ${moneda.format(saldoDisponible(principal))}) como una transferencia: el total de la cuenta no cambia. Déjalo vacío para apartar después con "Transferir".`,
        }]),
        {
            id: 'color', label: 'Color', type: 'color', options: COLORES_SUBCUENTA, value: subcuenta?.color ?? colorSugerido(subcuentasCache),
            ayuda: 'Para reconocerla de un vistazo en las listas y al transferir.',
        },
    ], async ({ nombre, tipo, apartar, color }) => {
        if (!nombre) return 'Escribe un nombre.';
        if (subcuenta) {
            await api.subcuentas.editar({ id_subcuenta: subcuenta.id_subcuenta, nombre, tipo, color });
            await refrescarVista();
        } else {
            // Vacío = no apartar nada por ahora
            const monto = isNaN(apartar) ? 0 : apartar;
            if (monto < 0) return 'El monto a apartar no puede ser negativo.';
            const id = await api.subcuentas.agregar({ id_cuenta: cuentaSeleccionada, nombre, tipo, color, apartar: monto });
            subcuentaSeleccionada = id;
            await refrescarVista();
            mostrarAviso(`Subcuenta "${nombre}" creada.`
                + (monto > 0 ? ` Se apartaron ${moneda.format(monto)} del dinero general.` : ' Sus movimientos y su saldo se llevan por separado.'));
        }
    }, {
        intro: subcuenta ? '' : 'Una parte del dinero de la cuenta con sus propios movimientos y saldo. Lo que no apartes se queda en General.',
        textoGuardar: subcuenta ? 'Guardar' : 'Crear subcuenta',
    });
}

async function eliminarSubcuenta(subcuenta) {
    const ok = await confirmar({
        titulo: `¿Eliminar la subcuenta "${subcuenta.nombre}"?`,
        mensaje: 'Se borrarán también sus presupuestos, movimientos, transferencias y recurrentes. Esto no se puede deshacer.',
        aceptar: 'Eliminar subcuenta',
        peligro: true,
    });
    if (!ok) return;
    await api.subcuentas.eliminar(subcuenta.id_subcuenta);
    subcuentaSeleccionada = null;
    await refrescarVista();
    mostrarAviso(`Se eliminó la subcuenta "${subcuenta.nombre}".`);
}


$('btnAgregarCuenta').addEventListener('click', () => formularioCuenta());
$('btnCrearCuentaVacio').addEventListener('click', () => formularioCuenta());
$('btnEditarCuenta').addEventListener('click', () => formularioCuenta(cuentaAbierta()));
$('btnEliminarCuenta').addEventListener('click', () => eliminarCuenta(cuentaAbierta()));
$('btnEditarSubcuenta').addEventListener('click', () => formularioSubcuenta(subcuentaAbierta()));
$('btnEliminarSubcuenta').addEventListener('click', () => eliminarSubcuenta(subcuentaAbierta()));
$('btnAgregarPresupuesto').addEventListener('click', () => formularioPresupuesto());
$('btnAgregarMovimientoCuenta').addEventListener('click', () => nuevoMovimiento());
$('btnTransferirSubcuenta').addEventListener('click', () => nuevoMovimiento({ tipo: 'Transferencia' }));
$('btnCuadrar').addEventListener('click', () => formularioCuadrar(subcuentaAbierta()));
$('btnImportar').addEventListener('click', () => {
    const { id_subcuenta, id_presupuesto } = contextoActual();
    importarCsv(id_subcuenta, id_presupuesto);
});

vistas.cuentas = refrescarCuentas;

// ---------------- Inicio de la app ----------------
// Cualquier error que no se atrapó (p. ej. al eliminar) se muestra en vez de perderse en silencio
window.addEventListener('unhandledrejection', (e) => {
    mostrarAviso(e.reason?.message || 'Ocurrió un error inesperado.', { error: true });
});

$('btnNuevoMovimiento').addEventListener('click', () => nuevoMovimiento());
$('menuDatos').addEventListener('click', async (e) => {
    const accion = e.target.closest('[data-accion]')?.dataset.accion;
    if (!accion) return;
    cerrarMenuDatos();
    if (accion === 'carpeta') return api.abrirCarpetaDatos();
    if (accion === 'exportar') {
        const ruta = await api.exportarCsv();
        if (ruta) mostrarAviso(`Movimientos exportados a:\n${ruta}`, { duracion: 8000 });
    } else if (accion === 'respaldar') {
        const ruta = await api.respaldar();
        if (ruta) {
            mostrarAviso(`Respaldo guardado en:\n${ruta}\n\nPara restaurarlo, cierra EconoMind y copia ese archivo como economind.sqlite en la carpeta de datos.`,
                { duracion: 15000 });
        }
    }
});

// El proceso principal registró algo por su cuenta (un recurrente): recargar lo que se ve
api.alActualizarDatos(() => refrescarVista());

mostrarVista('inicio');
actualizarAvisoRecurrentes();
