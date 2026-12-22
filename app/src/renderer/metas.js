// Metas de ahorro: un objetivo (p. ej. "Viaje: $10,000 para diciembre") con aportes y retiros.
// Cada meta puede ser de una subcuenta (o de la cuenta misma) o general; en la lista se agrupan así.

let metasCache = [];

// Meses de calendario que quedan hasta la fecha límite (mínimo 1 si aún no llega)
function mesesRestantes(fechaLimite) {
    const [a, m] = fechaLimite.split('-').map(Number);
    const [ha, hm] = hoy().split('-').map(Number);
    return Math.max(1, (a - ha) * 12 + (m - hm));
}

function textoAvance(meta) {
    const falta = meta.objetivo - meta.aportado;
    if (falta <= 0) return '¡Meta cumplida!';
    if (!meta.fecha_limite) return `Faltan ${moneda.format(falta)}`;
    const dias = diasHasta(meta.fecha_limite);
    if (dias < 0) return `Faltan ${moneda.format(falta)} · la fecha límite ya pasó`;
    const meses = mesesRestantes(meta.fecha_limite);
    return `Faltan ${moneda.format(falta)} · unos ${moneda.format(falta / meses)} al mes`
        + ` durante ${meses} ${meses === 1 ? 'mes' : 'meses'}`;
}

// Agrupa las metas por subcuenta, en el orden de siempre (cuenta, su parte general y luego sus
// apartados); al final van las metas generales (sin subcuenta)
function gruposDeMetas(metas) {
    const grupos = new Map();
    for (const meta of metas) {
        const clave = meta.id_subcuenta ?? 0;
        if (!grupos.has(clave)) {
            grupos.set(clave, {
                nombre: meta.id_subcuenta === null ? null : nombreSubcuenta(meta),
                cuenta: meta.cuenta ?? '', principal: meta.principal ?? 0, color: meta.color, metas: [],
            });
        }
        grupos.get(clave).metas.push(meta);
    }
    return [...grupos.values()].sort((a, b) =>
        (a.nombre === null) - (b.nombre === null) || a.cuenta.localeCompare(b.cuenta)
        || b.principal - a.principal || (a.nombre ?? '').localeCompare(b.nombre ?? ''));
}

function encabezadoGrupo(grupo) {
    const aportado = grupo.metas.reduce((s, m) => s + m.aportado, 0);
    const objetivo = grupo.metas.reduce((s, m) => s + m.objetivo, 0);
    return `
        <div class="metas-grupo">
            ${grupo.color ? `<span class="punto-color grande" data-color="${escapar(grupo.color)}"></span>` : ''}
            <h2>${escapar(grupo.nombre ?? 'Generales (sin subcuenta)')}</h2>
            <span class="muted">${moneda.format(aportado)} de ${moneda.format(objetivo)}</span>
        </div>`;
}

async function cargarMetas() {
    metasCache = await api.metas.listar();
    const cont = $('listaMetas');
    $('sinMetas').hidden = metasCache.length > 0;
    // Los encabezados solo aparecen cuando alguna meta tiene subcuenta
    const conCuentas = metasCache.some((m) => m.id_subcuenta !== null);
    cont.innerHTML = conCuentas
        ? gruposDeMetas(metasCache).map((g) => encabezadoGrupo(g) + g.metas.map(tarjetaMeta).join('')).join('')
        : metasCache.map(tarjetaMeta).join('');
    aplicarAnchos(cont);
    aplicarColores(cont);

    cont.querySelectorAll('button[data-accion]').forEach((btn) => {
        const meta = metasCache.find((x) => x.id_meta === Number(btn.closest('.meta-card').dataset.id));
        btn.addEventListener('click', () => {
            switch (btn.dataset.accion) {
                case 'aportar': return formularioAporte(meta, 1);
                case 'retirar': return formularioAporte(meta, -1);
                case 'editar': return formularioMeta(meta);
                case 'eliminar': return eliminarMeta(meta);
                case 'borrarAporte': return eliminarAporte(Number(btn.closest('li').dataset.aporte));
            }
        });
    });
}

function tarjetaMeta(meta) {
        const pct = Math.max(0, (meta.aportado / meta.objetivo) * 100);
        const cumplida = pct >= 100;
        return `
            <div class="meta-card ${cumplida ? 'cumplida' : ''}" data-id="${meta.id_meta}">
                <div class="meta-head">
                    <div>
                        <h3>${escapar(meta.nombre)}</h3>
                        <p class="muted">${meta.fecha_limite ? `Para el ${formatoFecha(meta.fecha_limite)}` : 'Sin fecha límite'}</p>
                    </div>
                    <span class="meta-pct">${Math.floor(pct)}%</span>
                </div>
                <div class="barra meta-barra"><div data-ancho="${Math.min(pct, 100)}"></div></div>
                <p class="meta-cifras"><strong>${moneda.format(meta.aportado)}</strong> de ${moneda.format(meta.objetivo)}</p>
                <p class="muted">${escapar(textoAvance(meta))}</p>
                <div class="acciones">
                    <button class="btn btn-small" data-accion="aportar">+ Aportar</button>
                    <button class="btn btn-small btn-ghost" data-accion="retirar" ${meta.aportado > 0 ? '' : 'disabled'}>Retirar</button>
                    <span class="espacio"></span>
                    <button class="btn-link" data-accion="editar">Editar</button>
                    <button class="btn-link peligro" data-accion="eliminar">Eliminar</button>
                </div>
                ${meta.aportes.length ? `
                <details>
                    <summary>Movimientos (${meta.aportes.length})</summary>
                    <ul class="aportes">
                        ${meta.aportes.map((a) => `
                            <li data-aporte="${a.id_aporte}">
                                <span>${formatoFecha(a.fecha)}</span>
                                <span class="${a.cantidad < 0 ? 'gasto' : 'ingreso'}">${a.cantidad > 0 ? '+' : ''}${moneda.format(a.cantidad)}</span>
                                <button class="icono-btn visible" data-accion="borrarAporte" title="Eliminar" aria-label="Eliminar el movimiento del ${formatoFecha(a.fecha)}">${icono('cerrar')}</button>
                            </li>`).join('')}
                    </ul>
                </details>` : ''}
            </div>`;
}

async function formularioMeta(meta) {
    const subcuentas = await api.subcuentas.todos();
    const campos = [
        { id: 'nombre', label: 'Nombre', value: meta?.nombre, ayuda: meta ? '' : 'Por ejemplo: Viaje, Fondo de emergencia, Computadora nueva' },
        { id: 'objetivo', label: 'Cantidad a juntar', type: 'number', min: 0, step: '0.01', value: meta?.objetivo ?? '' },
        { id: 'fecha_limite', label: 'Fecha límite (opcional)', type: 'date', value: meta?.fecha_limite || '', required: false },
    ];
    if (subcuentas.length) {
        campos.push({
            id: 'id_subcuenta', label: 'Cuenta o subcuenta (opcional)', type: 'select', required: false,
            options: [
                { value: '', label: 'Sin subcuenta (meta general)' },
                ...subcuentas.map((s) => ({
                    value: s.id_subcuenta, label: `${nombreSubcuenta(s)}${s.principal ? ' (general)' : ''}`, color: s.color,
                })),
            ],
            value: meta?.id_subcuenta ?? '',
            ayuda: 'Lo que aportes queda apartado en esa cuenta: el dinero sigue ahí, pero deja de contar como disponible. Una meta general no aparta de ninguna cuenta.',
        });
    }
    abrirFormulario(meta ? 'Editar meta' : 'Nueva meta de ahorro', campos, async (v) => {
        if (!v.nombre) return 'Escribe un nombre.';
        if (isNaN(v.objetivo) || v.objetivo <= 0) return 'La cantidad debe ser mayor a 0.';
        const datos = { ...v, id_subcuenta: v.id_subcuenta ? Number(v.id_subcuenta) : null };
        if (meta) await api.metas.editar({ ...datos, id_meta: meta.id_meta });
        else await api.metas.agregar(datos);
        await refrescarVista();
    });
}

// signo 1 = aporte, -1 = retiro
function formularioAporte(meta, signo) {
    const retiro = signo < 0;
    // Un aporte se aparta de la cuenta de la meta, así que no puede pasar de lo que tiene disponible
    const conCuenta = meta.id_subcuenta !== null;
    const ayuda = !conCuenta ? ''
        : retiro ? `Vuelve a estar disponible en ${nombreSubcuenta(meta)}.`
            : `Se aparta de ${nombreSubcuenta(meta)}: hay ${moneda.format(meta.disponible)} disponibles.`;
    abrirFormulario(`${retiro ? 'Retirar de' : 'Aportar a'} "${meta.nombre}"`, [
        { id: 'cantidad', label: 'Monto', type: 'number', min: 0, step: '0.01', ayuda },
        { id: 'fecha', label: 'Fecha', type: 'date', value: hoy() },
    ], async (v) => {
        if (isNaN(v.cantidad) || v.cantidad <= 0) return 'El monto debe ser mayor a 0.';
        if (retiro && v.cantidad > meta.aportado) return `Solo hay ${moneda.format(meta.aportado)} ahorrados en esta meta.`;
        if (!retiro && conCuenta && v.cantidad > meta.disponible) {
            return `Solo hay ${moneda.format(meta.disponible)} disponibles en ${nombreSubcuenta(meta)}.`;
        }
        await api.aportes.agregar({ id_meta: meta.id_meta, cantidad: v.cantidad * signo, fecha: v.fecha });
        await refrescarVista();
        mostrarAviso(`${retiro ? 'Retiraste' : 'Aportaste'} ${moneda.format(v.cantidad)} ${retiro ? 'de' : 'a'} "${meta.nombre}".`);
    }, { textoGuardar: retiro ? 'Retirar' : 'Aportar' });
}

async function eliminarMeta(meta) {
    const ok = await confirmar({
        titulo: `¿Eliminar la meta "${meta.nombre}"?`,
        mensaje: 'Se borrarán también todos sus aportes y retiros. Esto no se puede deshacer.',
        aceptar: 'Eliminar meta',
        peligro: true,
    });
    if (!ok) return;
    await api.metas.eliminar(meta.id_meta);
    await refrescarVista();
    mostrarAviso(`Se eliminó la meta "${meta.nombre}".`);
}

// Se elimina de inmediato y el aviso permite deshacerlo
async function eliminarAporte(id) {
    const meta = metasCache.find((m) => m.aportes.some((a) => a.id_aporte === id));
    const aporte = meta.aportes.find((a) => a.id_aporte === id);
    await api.aportes.eliminar(id);
    await refrescarVista();
    mostrarAviso(`Se eliminó un ${aporte.cantidad < 0 ? 'retiro' : 'aporte'} de ${moneda.format(Math.abs(aporte.cantidad))}.`, {
        deshacer: async () => {
            await api.aportes.agregar({ id_meta: meta.id_meta, cantidad: aporte.cantidad, fecha: aporte.fecha });
            await refrescarVista();
        },
    });
}

$('btnAgregarMeta').addEventListener('click', () => formularioMeta());

vistas.metas = cargarMetas;
