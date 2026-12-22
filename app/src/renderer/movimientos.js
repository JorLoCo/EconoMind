// Movimientos: transacciones (gastos e ingresos) y transferencias en una sola lista agrupada por día,
// y el formulario único para registrarlos. La misma lista se usa en la pestaña Movimientos (todas las
// cuentas), dentro de cada cuenta/subcuenta (Cuentas) y en Inicio (los más recientes).

// ---------------- Cómo se ve cada movimiento ----------------
// alcance: { id_cuenta, id_subcuenta } de lo que se está viendo (vacío = todas las cuentas). Decide el
// signo de una transferencia: si sale de lo que se ve es −, si entra es +, y si ocurre por completo
// dentro (p. ej. entre dos subcuentas de la cuenta abierta) es neutra: el dinero no cambió de total.
function dentroDelAlcance(alcance, id_cuenta, id_subcuenta) {
    if (alcance.id_subcuenta) return id_subcuenta === alcance.id_subcuenta;
    if (alcance.id_cuenta) return id_cuenta === alcance.id_cuenta;
    return true;
}

function signoMovimiento(m, alcance) {
    if (m.clase === 'transaccion') return m.tipo === 'Gasto' ? -1 : 1;
    const sale = dentroDelAlcance(alcance, m.id_cuenta_origen, m.id_subcuenta_origen);
    const entra = dentroDelAlcance(alcance, m.id_cuenta_destino, m.id_subcuenta_destino);
    if (sale && !entra) return -1;
    if (entra && !sale) return 1;
    return 0;
}

const nombreOrigen = (m) => (m.principal_origen ? m.cuenta_origen : `${m.cuenta_origen} › ${m.subcuenta_origen}`);
const nombreDestino = (m) => (m.principal_destino ? m.cuenta_destino : `${m.cuenta_destino} › ${m.subcuenta_destino}`);

function montoConSigno(cantidad, signo) {
    return `${signo < 0 ? '−' : signo > 0 ? '+' : ''}${moneda.format(cantidad)}`;
}

// conSubcuenta: mostrar en qué cuenta/subcuenta está (sobra cuando ya se está viendo una sola)
function filaMovimiento(m, i, alcance, { conSubcuenta = true, conFecha = false } = {}) {
    const signo = signoMovimiento(m, alcance);
    const clase = signo < 0 ? 'gasto' : signo > 0 ? 'ingreso' : 'neutro';
    let dibujo;
    let titulo;
    const detalle = [];
    if (conFecha) detalle.push(escapar(formatoFecha(m.fecha)));
    if (m.clase === 'transferencia') {
        dibujo = icono('transferir');
        titulo = m.descripcion || 'Transferencia';
        detalle.push(`<span class="punto-color" data-color="${m.color_origen}"></span>${escapar(nombreOrigen(m))}`
            + ` → <span class="punto-color" data-color="${m.color_destino}"></span>${escapar(nombreDestino(m))}`);
    } else {
        dibujo = icono(m.categoria);
        titulo = m.descripcion;
        if (conSubcuenta) {
            detalle.push(`<span class="punto-color" data-color="${m.color}"></span>${escapar(nombreSubcuenta(m))}`);
        }
        detalle.push(escapar(m.categoria));
        if (m.presupuesto) detalle.push(`<span class="chip-ppto" title="Presupuesto">${escapar(m.presupuesto)}</span>`);
    }
    return `
        <div class="mov ${m.clase}" data-i="${i}" tabindex="0" role="button"
             title="Clic para editar${m.clase === 'transferencia' ? ' la transferencia' : ''}">
            <span class="mov-icono ${m.clase === 'transferencia' ? 'es-transferencia' : m.tipo}">${dibujo}</span>
            <span class="mov-texto">
                <span class="mov-desc">${escapar(titulo)}</span>
                <span class="mov-detalle">${detalle.join('<span class="sep">·</span>')}</span>
            </span>
            <span class="mov-monto ${clase}">${montoConSigno(m.cantidad, signo)}</span>
            <button class="mov-borrar" data-accion="eliminar" title="Eliminar" aria-label="Eliminar ${escapar(titulo)}">${icono('cerrar')}</button>
        </div>`;
}

// Pinta la lista (agrupada por día, con el neto de los días que tienen varios) y conecta clic/teclado para editar o
// eliminar. Devuelve cuántos se pintaron.
function pintarMovimientos(contenedor, lista, alcance, { agrupar = true, conSubcuenta = true, maximo = Infinity } = {}) {
    const visibles = lista.slice(0, maximo);
    let html = '';
    if (agrupar) {
        let i = 0;
        while (i < visibles.length) {
            const fecha = visibles[i].fecha;
            const inicio = i;
            let neto = 0;
            while (i < visibles.length && visibles[i].fecha === fecha) {
                neto += signoMovimiento(visibles[i], alcance) * visibles[i].cantidad;
                i++;
            }
            neto = centavos(neto);
            html += `<div class="dia"><span>${escapar(fechaLarga(fecha))}</span>`
                + `<span class="dia-neto ${neto < 0 ? 'gasto' : neto > 0 ? 'ingreso' : ''}">${neto && i - inicio > 1 ? montoConSigno(Math.abs(neto), Math.sign(neto)) : ''}</span></div>`
                + visibles.slice(inicio, i).map((m, j) => filaMovimiento(m, inicio + j, alcance, { conSubcuenta })).join('');
        }
    } else {
        html = visibles.map((m, i) => filaMovimiento(m, i, alcance, { conSubcuenta, conFecha: true })).join('');
    }
    contenedor.innerHTML = html;
    aplicarColores(contenedor);

    const movimiento = (el) => visibles[Number(el.closest('.mov').dataset.i)];
    contenedor.onclick = (e) => {
        const fila = e.target.closest('.mov');
        if (!fila) return;
        if (e.target.closest('[data-accion="eliminar"]')) eliminarMovimiento(movimiento(fila));
        else editarMovimiento(movimiento(fila));
    };
    // Enter edita, Supr elimina (con opción de deshacer)
    contenedor.onkeydown = (e) => {
        const fila = e.target.closest('.mov');
        if (!fila || e.target !== fila) return;
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            editarMovimiento(movimiento(fila));
        } else if (e.key === 'Delete') {
            eliminarMovimiento(movimiento(fila));
        }
    };
    return visibles.length;
}

// ---------------- Lista con filtros ----------------
// Se crea una por lugar donde se muestra. opciones:
//   periodo: el periodo con el que arranca ('todo', 'mes', 'mesPasado')
//   selectorCuenta: mostrar el selector de cuenta/subcuenta (en la pestaña Movimientos)
//   alCambiarFiltros: se llama cuando cambian los filtros (p. ej. para resaltar el presupuesto elegido)
//   alAgregar: qué hace el botón del estado vacío
const PASO_PAGINA = 300;
const PERIODOS = [['todo', 'Todo'], ['mes', 'Este mes'], ['mesPasado', 'Mes pasado'], ['fechas', 'Elegir fechas']];
const TIPOS_FILTRO = [['', 'Todos'], ['Gasto', 'Gastos'], ['Ingreso', 'Ingresos'], ['Transferencia', 'Transferencias']];

function crearListaMovimientos(raiz, { periodo = 'todo', selectorCuenta = false, alCambiarFiltros = () => {}, alAgregar = nuevoMovimiento } = {}) {
    const chips = (grupo, lista) => `<div class="chips" role="group" data-grupo="${grupo}">${lista.map(([valor, texto]) =>
        `<button type="button" class="chip" data-valor="${valor}">${texto}</button>`).join('')}</div>`;
    raiz.innerHTML = `
        <div class="filtros">
            <input type="search" data-f="texto" placeholder="Buscar…" aria-label="Buscar por descripción">
            ${selectorCuenta ? '<select data-f="cuenta" aria-label="Cuenta"></select>' : ''}
            ${chips('periodo', PERIODOS)}
            <span class="rango-fechas" hidden>
                <label>Desde <input type="date" data-f="desde"></label>
                <label>Hasta <input type="date" data-f="hasta"></label>
            </span>
        </div>
        <div class="filtros">
            ${chips('tipo', TIPOS_FILTRO)}
            <select data-f="categoria" aria-label="Categoría">
                <option value="">Todas las categorías</option>
                ${CATEGORIAS.map((c) => `<option value="${escapar(c)}">${escapar(c)}</option>`).join('')}
            </select>
            <select data-f="presupuesto" aria-label="Presupuesto" hidden></select>
            <button type="button" class="btn-link" data-accion="limpiar" hidden>Limpiar filtros</button>
        </div>
        <div class="movs-resumen"></div>
        <div class="movs"></div>
        <div class="movs-vacio" hidden><p class="muted"></p><button type="button" class="btn btn-small" data-accion="agregar">+ Registrar movimiento</button></div>
        <button type="button" class="btn btn-ghost movs-mas" data-accion="mas" hidden></button>`;

    const f = (nombre) => raiz.querySelector(`[data-f="${nombre}"]`);
    const grupo = (nombre) => raiz.querySelector(`[data-grupo="${nombre}"]`);
    const estado = { periodo, tipo: '', alcance: {}, todos: [], presupuestos: null, maximo: PASO_PAGINA };
    const periodoInicial = periodo;

    const marcarChips = () => {
        for (const [nombre, valor] of [['periodo', estado.periodo], ['tipo', estado.tipo]]) {
            grupo(nombre).querySelectorAll('.chip').forEach((c) => {
                c.classList.toggle('activo', c.dataset.valor === valor);
                c.setAttribute('aria-pressed', String(c.dataset.valor === valor));
            });
        }
        raiz.querySelector('.rango-fechas').hidden = estado.periodo !== 'fechas';
    };

    function rangoElegido() {
        if (estado.periodo === 'mes') return rangoMes(0);
        if (estado.periodo === 'mesPasado') return rangoMes(-1);
        if (estado.periodo === 'fechas') return { desde: f('desde').value, hasta: f('hasta').value };
        return {};
    }

    function filtrados() {
        const texto = normalizar(f('texto').value.trim());
        const categoria = f('categoria').value;
        const presupuesto = f('presupuesto').hidden ? '' : f('presupuesto').value;
        const { desde, hasta } = rangoElegido();
        return estado.todos.filter((m) => {
            const esTransferencia = m.clase === 'transferencia';
            if (desde && m.fecha < desde) return false;
            if (hasta && m.fecha > hasta) return false;
            if (estado.tipo && m.tipo !== estado.tipo) return false;
            if (categoria && (esTransferencia || m.categoria !== categoria)) return false;
            if (presupuesto === 'sin' && (esTransferencia || m.id_presupuesto != null)) return false;
            if (presupuesto && presupuesto !== 'sin' && m.id_presupuesto !== Number(presupuesto)) return false;
            if (texto) {
                const donde = esTransferencia
                    ? `${m.descripcion} transferencia ${nombreOrigen(m)} ${nombreDestino(m)}`
                    : `${m.descripcion} ${m.categoria} ${m.presupuesto ?? ''}`;
                if (!normalizar(donde).includes(texto)) return false;
            }
            return true;
        });
    }

    const hayFiltros = () => !!(f('texto').value || estado.tipo || f('categoria').value
        || (!f('presupuesto').hidden && f('presupuesto').value) || estado.periodo !== periodoInicial);

    function pintar() {
        marcarChips();
        const lista = filtrados();
        const ingresos = lista.filter((m) => m.tipo === 'Ingreso').reduce((s, m) => s + m.cantidad, 0);
        const gastos = lista.filter((m) => m.tipo === 'Gasto').reduce((s, m) => s + m.cantidad, 0);
        const netoTransferencias = centavos(lista.filter((m) => m.clase === 'transferencia')
            .reduce((s, m) => s + signoMovimiento(m, estado.alcance) * m.cantidad, 0));

        const partes = [`<strong>${lista.length}</strong> ${lista.length === 1 ? 'movimiento' : 'movimientos'}`];
        if (ingresos) partes.push(`Ingresos <strong class="ingreso">+${moneda.format(ingresos)}</strong>`);
        if (gastos) partes.push(`Gastos <strong class="gasto">−${moneda.format(gastos)}</strong>`);
        if (netoTransferencias) partes.push(`Transferencias <strong>${montoConSigno(Math.abs(netoTransferencias), Math.sign(netoTransferencias))}</strong>`);
        raiz.querySelector('.movs-resumen').innerHTML = lista.length ? partes.join('<span class="sep">·</span>') : '';
        raiz.querySelector('[data-accion="limpiar"]').hidden = !hayFiltros();

        const pintados = pintarMovimientos(raiz.querySelector('.movs'), lista, estado.alcance, {
            conSubcuenta: !estado.alcance.id_subcuenta,
            maximo: estado.maximo,
        });
        const mas = raiz.querySelector('[data-accion="mas"]');
        mas.hidden = pintados >= lista.length;
        mas.textContent = `Mostrar más (${lista.length - pintados} restantes)`;

        const vacio = raiz.querySelector('.movs-vacio');
        vacio.hidden = lista.length > 0;
        vacio.querySelector('p').textContent = estado.todos.length
            ? (hayFiltros() ? 'Ningún movimiento coincide con los filtros.' : 'Aún no hay movimientos este mes.')
            : 'Aún no hay movimientos aquí.';
        vacio.querySelector('[data-accion="agregar"]').hidden = estado.todos.length > 0 && hayFiltros();
        alCambiarFiltros();
    }

    function limpiar() {
        f('texto').value = '';
        f('categoria').value = '';
        f('presupuesto').value = '';
        f('desde').value = '';
        f('hasta').value = '';
        estado.tipo = '';
        estado.periodo = periodoInicial;
        estado.maximo = PASO_PAGINA;
    }

    // Selector de cuenta (solo en la pestaña Movimientos): "c:ID" = toda la cuenta, "s:ID" = una subcuenta
    async function llenarSelectorCuenta() {
        const sel = f('cuenta');
        const [cuentas, subcuentas] = await Promise.all([api.cuentas.listar(), api.subcuentas.todos()]);
        const previo = sel.value;
        const opciones = [{ value: '', label: 'Todas las cuentas' }];
        for (const c of cuentas) {
            const suyas = subcuentas.filter((s) => s.id_cuenta === c.id_cuenta);
            const conApartados = suyas.length > 1;
            opciones.push({ value: `c:${c.id_cuenta}`, label: conApartados ? `${c.nombre} (toda la cuenta)` : c.nombre });
            if (conApartados) {
                suyas.forEach((s) => opciones.push({
                    value: `s:${s.id_subcuenta}`,
                    label: `      ${s.principal ? `${c.nombre} › General` : nombreSubcuenta(s)}`,
                }));
            }
        }
        sel.innerHTML = opcionesHtml(opciones, previo);
        if (sel.value !== previo) sel.value = '';
    }

    const alcanceDelSelector = () => {
        const [clase, id] = f('cuenta').value.split(':');
        return clase === 'c' ? { id_cuenta: Number(id) } : clase === 's' ? { id_subcuenta: Number(id) } : {};
    };

    async function recargar() {
        estado.todos = await api.movimientos.listar({
            id_cuenta: estado.alcance.id_cuenta ?? null,
            id_subcuenta: estado.alcance.id_subcuenta ?? null,
        });
        pintar();
    }

    // Eventos de los filtros
    raiz.addEventListener('click', (e) => {
        const chip = e.target.closest('.chip');
        if (chip) {
            estado[chip.parentElement.dataset.grupo] = chip.dataset.valor;
            estado.maximo = PASO_PAGINA;
            if (estado.periodo === 'fechas' && !f('desde').value) f('desde').focus();
            return pintar();
        }
        const accion = e.target.closest('[data-accion]')?.dataset.accion;
        if (accion === 'limpiar') {
            limpiar();
            pintar();
        } else if (accion === 'mas') {
            estado.maximo += PASO_PAGINA;
            pintar();
        } else if (accion === 'agregar') {
            alAgregar();
        }
    });
    // La búsqueda espera a que se deje de escribir un momento, para no redibujar la lista en cada letra
    let esperaBusqueda;
    f('texto').addEventListener('input', () => {
        clearTimeout(esperaBusqueda);
        esperaBusqueda = setTimeout(() => {
            estado.maximo = PASO_PAGINA;
            pintar();
        }, 120);
    });
    ['categoria', 'presupuesto', 'desde', 'hasta'].forEach((nombre) => f(nombre).addEventListener('input', () => {
        estado.maximo = PASO_PAGINA;
        pintar();
    }));
    f('cuenta')?.addEventListener('change', () => {
        estado.alcance = alcanceDelSelector();
        recargar();
    });

    return {
        // alcance: qué cuenta/subcuenta mostrar (se ignora si hay selector de cuenta).
        // presupuestos: los de la subcuenta, para filtrar por ellos (null = sin ese filtro).
        // limpiarFiltros: al cambiar de cuenta/subcuenta los filtros anteriores ya no aplican.
        async cargar({ alcance = {}, presupuestos = null, limpiarFiltros = false } = {}) {
            if (limpiarFiltros) limpiar();
            if (selectorCuenta) {
                await llenarSelectorCuenta();
                estado.alcance = alcanceDelSelector();
            } else {
                estado.alcance = alcance;
            }
            const sel = f('presupuesto');
            sel.hidden = !presupuestos?.length;
            if (presupuestos?.length) {
                sel.innerHTML = opcionesHtml([
                    { value: '', label: 'Todos los presupuestos' },
                    { value: 'sin', label: 'Sin presupuesto' },
                    ...presupuestos.map((p) => ({ value: p.id_presupuesto, label: p.nombre })),
                ], sel.value);
            }
            await recargar();
        },
        // Presupuesto elegido en el filtro: su id, 'sin' o '' (todos)
        presupuesto: () => (f('presupuesto').hidden ? '' : f('presupuesto').value),
        fijarPresupuesto(valor) {
            f('presupuesto').value = valor;
            estado.maximo = PASO_PAGINA;
            pintar();
        },
    };
}

// ---------------- Registrar / editar ----------------
// Última subcuenta usada, para proponerla al registrar desde Inicio o Movimientos
let ultimaSubcuenta = null;

// Un solo formulario para gastos, ingresos y transferencias.
// opciones: { movimiento (para editar), tipo, id_subcuenta, id_presupuesto, origen, destino }
async function formularioMovimiento(opciones = {}) {
    const [subcuentas, presupuestos, sugerencias] = await Promise.all([
        api.subcuentas.todos(), api.presupuestos.todos(), api.movimientos.sugerencias(),
    ]);
    if (!subcuentas.length) return pedirPrimeraCuenta();

    const m = opciones.movimiento;
    const editando = !!m;
    let tipo = m ? m.tipo : (opciones.tipo ?? 'Gasto');
    // Si el tipo ya se decidió (al editar, al pedirlo o eligiéndolo), el autocompletado no lo cambia
    let tipoElegido = editando || !!opciones.tipo;
    const existe = (id) => subcuentas.some((s) => s.id_subcuenta === id);
    const subcuentaInicial = [m?.id_subcuenta, opciones.id_subcuenta, ultimaSubcuenta].find(existe) ?? subcuentas[0].id_subcuenta;
    const { origen, destino } = m?.clase === 'transferencia'
        ? { origen: m.id_subcuenta_origen, destino: m.id_subcuenta_destino }
        : sugerirOrigenDestino(subcuentas, opciones.origen ?? opciones.id_subcuenta ?? subcuentaInicial, opciones.destino);

    const opcionesSub = subcuentas.map((s) => ({ value: s.id_subcuenta, label: etiquetaSubcuenta(s), color: s.color }));
    // Al editar no se puede convertir un gasto en transferencia (son registros distintos), pero sí
    // un gasto en ingreso
    const tipos = editando
        ? (m.clase === 'transferencia' ? ['Transferencia'] : ['Gasto', 'Ingreso'])
        : ['Gasto', 'Ingreso', 'Transferencia'];
    const puedeTransferir = subcuentas.length > 1;

    const html = `
        <div class="segmentado" role="group" aria-label="Tipo de movimiento" ${tipos.length === 1 ? 'hidden' : ''}>
            ${tipos.map((t) => `<button type="button" data-tipo="${t}"
                ${t === 'Transferencia' && !puedeTransferir ? 'disabled title="Necesitas al menos dos cuentas o subcuentas"' : ''}>${t}</button>`).join('')}
        </div>
        <div class="campo campo-monto">
            <label for="f_cantidad">Monto</label>
            <div class="monto-entrada"><span>$</span>
                <input id="f_cantidad" type="number" min="0" step="0.01" placeholder="0.00" required
                       value="${m ? m.cantidad : ''}">
            </div>
        </div>
        <div class="campo" data-solo="transaccion">
            <label for="f_descripcion">Descripción</label>
            <input id="f_descripcion" list="listaSugerencias" autocomplete="off" maxlength="200"
                   placeholder="¿En qué fue? Ej. Súper, Uber, Sueldo" value="${escapar(m?.clase === 'transaccion' ? m.descripcion : '')}">
            <datalist id="listaSugerencias">${sugerencias.map((s) => `<option value="${escapar(s.descripcion)}">`).join('')}</datalist>
        </div>
        <div class="campo" data-solo="transaccion">
            <label>Categoría</label>
            <div class="categorias" role="group" aria-label="Categoría">
                ${CATEGORIAS.map((c) => `<button type="button" class="categoria-op" data-categoria="${escapar(c)}" title="${escapar(c)}">
                    <span class="categoria-icono">${icono(c)}</span><span class="categoria-nombre">${escapar(c)}</span></button>`).join('')}
            </div>
        </div>
        <div class="campo" data-solo="transaccion">
            <label for="f_id_subcuenta">Cuenta o subcuenta</label>
            <select id="f_id_subcuenta">${opcionesHtml(opcionesSub, subcuentaInicial)}</select>
        </div>
        <div class="campo" data-solo="transaccion">
            <label for="f_id_presupuesto">Presupuesto (opcional)</label>
            <select id="f_id_presupuesto"></select>
        </div>
        <div class="transferir" data-solo="transferencia">
            <div class="campo">
                <label for="f_origen">Desde (de dónde sale)</label>
                <select id="f_origen">${opcionesHtml(opcionesSub, origen)}</select>
            </div>
            <button type="button" class="btn-icono" id="btnIntercambiar" title="Intercambiar origen y destino" aria-label="Intercambiar origen y destino">${icono('intercambiar')}</button>
            <div class="campo">
                <label for="f_destino">Hacia (a dónde llega)</label>
                <select id="f_destino">${opcionesHtml(opcionesSub, destino)}</select>
            </div>
            <small>Mover dinero entre tus cuentas y subcuentas no cuenta como gasto ni como ingreso.</small>
        </div>
        <div class="campo" data-solo="transferencia">
            <label for="f_desc_transferencia">Descripción (opcional)</label>
            <input id="f_desc_transferencia" maxlength="200" placeholder="Ej. Apartar para la renta"
                   value="${escapar(m?.clase === 'transferencia' ? m.descripcion : '')}">
        </div>
        <div class="campo">
            <label for="f_fecha">Fecha</label>
            <div class="fecha-rapida">
                <input id="f_fecha" type="date" required value="${m ? m.fecha : hoy()}">
                <button type="button" class="chip" data-dias="0">Hoy</button>
                <button type="button" class="chip" data-dias="-1">Ayer</button>
            </div>
        </div>`;

    const titulo = editando
        ? `Editar ${m.clase === 'transferencia' ? 'transferencia' : 'movimiento'}`
        : 'Nuevo movimiento';

    abrirModal(titulo, html, guardar, {
        textoGuardar: editando ? 'Guardar cambios' : 'Guardar',
        conOtro: !editando,
        alEliminar: editando ? () => eliminarMovimiento(m) : null,
    });

    const cont = $('modalCampos');
    const selSub = $('f_id_subcuenta');
    const selPres = $('f_id_presupuesto');
    const selOrigen = $('f_origen');
    const selDestino = $('f_destino');
    const descripcion = $('f_descripcion');
    let categoria = m?.categoria ?? 'Otros';
    let categoriaElegida = editando; // si el usuario ya eligió, no se le cambia sola
    let subcuentaElegida = editando || !!opciones.id_subcuenta;

    const llenarPresupuestos = vincularPresupuestos(selSub, selPres, presupuestos,
        m ? (m.id_presupuesto ?? NINGUNO) : (opciones.id_presupuesto ?? NINGUNO));

    function marcarTipo() {
        cont.querySelectorAll('[data-tipo]').forEach((b) => {
            b.classList.toggle('activo', b.dataset.tipo === tipo);
            b.setAttribute('aria-pressed', String(b.dataset.tipo === tipo));
        });
        const esTransferencia = tipo === 'Transferencia';
        cont.querySelectorAll('[data-solo="transaccion"]').forEach((el) => { el.hidden = esTransferencia; });
        cont.querySelectorAll('[data-solo="transferencia"]').forEach((el) => { el.hidden = !esTransferencia; });
        if (!esTransferencia) llenarPresupuestos(selPres.value);
        cont.querySelector('.monto-entrada').className = `monto-entrada ${tipo}`;
    }

    function marcarCategoria() {
        cont.querySelectorAll('[data-categoria]').forEach((b) => {
            b.classList.toggle('activo', b.dataset.categoria === categoria);
            b.setAttribute('aria-pressed', String(b.dataset.categoria === categoria));
        });
    }

    // Ya no se puede elegir la misma subcuenta en Desde y en Hacia
    function sincronizarTransferencia() {
        [...selOrigen.options].forEach((o) => { o.hidden = o.value === selDestino.value; });
        [...selDestino.options].forEach((o) => { o.hidden = o.value === selOrigen.value; });
    }

    const buscarPrevia = () => {
        const texto = normalizar(descripcion.value.trim());
        return texto && sugerencias.find((s) => normalizar(s.descripcion) === texto);
    };

    // Mientras se escribe solo se propone la categoría: la que tuvo esa descripción la última vez o,
    // si es nueva, la que se adivine por palabras clave (Uber → Transporte)
    function sugerir() {
        if (categoriaElegida) return;
        categoria = buscarPrevia()?.categoria ?? sugerirCategoria(descripcion.value, 'Otros');
        marcarCategoria();
    }

    // Al terminar de escribir la descripción, si ya se usó antes, se proponen también su monto (si no
    // se escribió uno), su tipo y su subcuenta. Un monto propuesto se quita si la descripción cambia.
    let montoPropuesto = null;
    function completar() {
        if (editando) return;
        const previa = buscarPrevia();
        const monto = $('f_cantidad');
        if (montoPropuesto !== null && monto.value === montoPropuesto) monto.value = '';
        montoPropuesto = null;
        if (previa) {
            if (!monto.value) {
                monto.value = previa.cantidad;
                montoPropuesto = monto.value;
            }
            // Sin una subcuenta a la vista (p. ej. desde Inicio), se propone donde se registró la última vez
            if (!subcuentaElegida && subcuentas.some((s) => s.id_subcuenta === previa.id_subcuenta)) {
                selSub.value = previa.id_subcuenta;
                llenarPresupuestos(selPres.value);
            }
            if (!tipoElegido && previa.tipo !== tipo && tipo !== 'Transferencia') {
                tipo = previa.tipo;
                marcarTipo();
            }
        }
    }

    cont.querySelectorAll('[data-tipo]').forEach((b) => b.addEventListener('click', () => {
        tipo = b.dataset.tipo;
        tipoElegido = true;
        marcarTipo();
        $('f_cantidad').focus();
    }));
    cont.querySelectorAll('[data-categoria]').forEach((b) => b.addEventListener('click', () => {
        categoria = b.dataset.categoria;
        categoriaElegida = true;
        marcarCategoria();
    }));
    cont.querySelectorAll('[data-dias]').forEach((b) => b.addEventListener('click', () => {
        $('f_fecha').value = hoy(Number(b.dataset.dias));
    }));
    descripcion.addEventListener('input', sugerir);
    descripcion.addEventListener('change', completar);
    // Enter sin monto: se propone el de la última vez y se deja a la vista antes de guardar
    descripcion.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || $('f_cantidad').value) return;
        e.preventDefault();
        completar();
        $('f_cantidad').focus();
        $('f_cantidad').select();
    });
    $('f_cantidad').addEventListener('input', () => { montoPropuesto = null; });
    selSub.addEventListener('change', () => { subcuentaElegida = true; });
    selOrigen.addEventListener('change', sincronizarTransferencia);
    selDestino.addEventListener('change', sincronizarTransferencia);
    $('btnIntercambiar').addEventListener('click', () => {
        [selOrigen.value, selDestino.value] = [selDestino.value, selOrigen.value];
        sincronizarTransferencia();
    });
    marcarTipo();
    marcarCategoria();
    sincronizarTransferencia();
    $('f_cantidad').focus();

    // Tras guardar y seguir en el formulario: saldos y sugerencias al día
    async function actualizarDatos() {
        const [nuevas, usadas] = await Promise.all([api.subcuentas.todos(), api.movimientos.sugerencias()]);
        subcuentas.splice(0, subcuentas.length, ...nuevas);
        sugerencias.splice(0, sugerencias.length, ...usadas);
        for (const opcion of [selSub, selOrigen, selDestino].flatMap((sel) => [...sel.options])) {
            const s = subcuentas.find((x) => String(x.id_subcuenta) === opcion.value);
            if (s) opcion.textContent = etiquetaSubcuenta(s);
        }
        $('listaSugerencias').innerHTML = sugerencias.map((s) => `<option value="${escapar(s.descripcion)}">`).join('');
    }

    async function guardar(otro) {
        const cantidad = parseFloat($('f_cantidad').value);
        const fecha = $('f_fecha').value;
        if (isNaN(cantidad) || cantidad <= 0) return 'El monto debe ser mayor a 0.';
        if (!fecha) return 'Elige una fecha.';

        let aviso;
        if (tipo === 'Transferencia') {
            const t = {
                id_subcuenta_origen: Number(selOrigen.value),
                id_subcuenta_destino: Number(selDestino.value),
                cantidad, fecha,
                descripcion: $('f_desc_transferencia').value.trim(),
            };
            if (t.id_subcuenta_origen === t.id_subcuenta_destino) return 'Elige dos subcuentas distintas.';
            if (editando) await api.transferencias.editar({ ...t, id_transferencia: m.id });
            else await api.transferencias.agregar(t);
            const nombre = (id) => nombreSubcuenta(subcuentas.find((s) => s.id_subcuenta === id));
            aviso = `Transferencia de ${moneda.format(cantidad)}: ${nombre(t.id_subcuenta_origen)} → ${nombre(t.id_subcuenta_destino)}`;
        } else {
            const t = {
                id_subcuenta: Number(selSub.value),
                id_presupuesto: idPresupuesto(selPres.value),
                descripcion: descripcion.value.trim(),
                cantidad, tipo, categoria, fecha,
            };
            if (!t.descripcion) return 'Escribe una descripción.';
            if (editando) await api.transacciones.editar({ ...t, id_transaccion: m.id });
            else await api.transacciones.agregar(t);
            ultimaSubcuenta = t.id_subcuenta;
            const donde = nombreSubcuenta(subcuentas.find((s) => s.id_subcuenta === t.id_subcuenta));
            aviso = `${tipo === 'Gasto' ? 'Gasto' : 'Ingreso'} de ${moneda.format(cantidad)} en ${donde}`;
        }
        mostrarAviso(editando ? 'Cambios guardados.' : `Registrado: ${aviso}.`);
        await refrescarVista();

        // "Guardar y agregar otro": se conserva tipo, cuenta y fecha (lo normal al capturar varios
        // tickets seguidos) y se limpia lo demás
        if (otro) {
            $('f_cantidad').value = '';
            descripcion.value = '';
            $('f_desc_transferencia').value = '';
            montoPropuesto = null;
            categoriaElegida = false;
            categoria = 'Otros';
            marcarCategoria();
            await actualizarDatos();
            $('f_cantidad').focus();
        }
    }
}

// Origen/destino propuestos al transferir: desde el general de una cuenta se reparte a sus apartados
// (por defecto sale de ahí); a un apartado se le llena desde el general de su misma cuenta.
function sugerirOrigenDestino(todas, idActual, idDestino) {
    const actual = todas.find((s) => s.id_subcuenta === idActual) ?? todas[0];
    const distinta = (id) => todas.find((s) => s.id_subcuenta !== id) ?? todas[0];
    if (idDestino) return { origen: actual.id_subcuenta, destino: idDestino };
    const hermana = (principal) => todas.find((s) => s.id_cuenta === actual.id_cuenta && !!s.principal === principal);
    if (actual.principal) {
        return { origen: actual.id_subcuenta, destino: (hermana(false) ?? distinta(actual.id_subcuenta)).id_subcuenta };
    }
    return { origen: (hermana(true) ?? distinta(actual.id_subcuenta)).id_subcuenta, destino: actual.id_subcuenta };
}

function editarMovimiento(m) {
    return formularioMovimiento({ movimiento: m });
}

// Botón "+ Movimiento" y tecla N: se propone la subcuenta (y el presupuesto) que se está viendo
function nuevoMovimiento(opciones = {}) {
    return formularioMovimiento({ ...contextoActual(), ...opciones });
}

async function pedirPrimeraCuenta() {
    const crear = await confirmar({
        titulo: 'Primero crea una cuenta',
        mensaje: 'Los movimientos se guardan en una cuenta (tu banco, tu efectivo, una tarjeta…). Crea una y luego registra tus gastos e ingresos.',
        aceptar: 'Crear cuenta',
    });
    if (crear) {
        await mostrarVista('cuentas');
        formularioCuenta();
    }
}

// Se elimina de inmediato y el aviso permite deshacerlo (se vuelve a registrar igual)
async function eliminarMovimiento(m) {
    let restaurar;
    if (m.clase === 'transferencia') {
        await api.transferencias.eliminar(m.id);
        restaurar = () => api.transferencias.agregar({
            id_subcuenta_origen: m.id_subcuenta_origen, id_subcuenta_destino: m.id_subcuenta_destino,
            cantidad: m.cantidad, fecha: m.fecha, descripcion: m.descripcion,
        });
    } else {
        await api.transacciones.eliminar(m.id);
        restaurar = () => api.transacciones.agregar({
            id_subcuenta: m.id_subcuenta, id_presupuesto: m.id_presupuesto, descripcion: m.descripcion,
            cantidad: m.cantidad, tipo: m.tipo, categoria: m.categoria, fecha: m.fecha,
        });
    }
    await refrescarVista();
    const nombre = m.clase === 'transferencia' ? 'la transferencia' : `"${m.descripcion}"`;
    mostrarAviso(`Se eliminó ${nombre} (${moneda.format(m.cantidad)}).`, {
        deshacer: async () => {
            await restaurar();
            await refrescarVista();
        },
    });
}

// ---------------- Pestaña Movimientos (todas las cuentas) ----------------
const listaTodos = crearListaMovimientos($('movimientosTodos'), { periodo: 'mes', selectorCuenta: true });

vistas.movimientos = () => listaTodos.cargar();
