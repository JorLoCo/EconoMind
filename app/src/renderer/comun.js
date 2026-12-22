// Utilidades compartidas por todas las vistas de EconoMind.
// Los datos se guardan localmente a través de window.api (ver preload.js).

// Deben coincidir con las de src/validar.js y src/fechas.js
const CATEGORIAS = [
    'Comida', 'Transporte', 'Vivienda', 'Servicios', 'Salud', 'Entretenimiento',
    'Compras', 'Educación', 'Sueldo', 'Otros',
];
const TIPOS_CUENTA = ['Bancaria', 'Efectivo', 'Tarjeta de crédito', 'Ahorro', 'Otra'];
const FRECUENCIAS = ['Semanal', 'Quincenal', 'Mensual', 'Bimestral', 'Anual'];
const NOMBRES_COLOR = {
    '#2a78d6': 'Azul', '#eb6834': 'Naranja', '#1baf7a': 'Verde agua', '#eda100': 'Amarillo',
    '#e87ba4': 'Rosa', '#008300': 'Verde', '#4a3aa7': 'Morado', '#e34948': 'Rojo',
};
const COLORES_SUBCUENTA = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7', '#e34948'];

// El primer color de la paleta que ninguna subcuenta de esa lista esté usando todavía (para
// sugerir uno distinto al crear una cuenta o un apartado). Si ya se usaron todos, se repiten.
function colorSugerido(subcuentas) {
    const usados = new Set(subcuentas.map((s) => s.color));
    return COLORES_SUBCUENTA.find((c) => !usados.has(c)) ?? COLORES_SUBCUENTA[subcuentas.length % COLORES_SUBCUENTA.length];
}

const $ = (id) => document.getElementById(id);
const moneda = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre',
    'octubre', 'noviembre', 'diciembre'];

// Quita el residuo de sumar decimales (0.1 + 0.2 − 0.3 no da 0 exacto y se vería como "+$0.00")
const centavos = (n) => Math.round(n * 100) / 100 || 0;

const dosDigitos = (n) => String(n).padStart(2, '0');
const aIso = (d) => `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())}`;

// Fecha local (toISOString usa UTC y en la tarde/noche daría el día siguiente)
const hoy = (desplazamientoDias = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + desplazamientoDias);
    return aIso(d);
};

// Primer y último día de un mes relativo al actual (0 = este mes, -1 = el pasado)
function rangoMes(desplazamiento = 0) {
    const d = new Date();
    return {
        desde: aIso(new Date(d.getFullYear(), d.getMonth() + desplazamiento, 1)),
        hasta: aIso(new Date(d.getFullYear(), d.getMonth() + desplazamiento + 1, 0)),
    };
}

// Días entre hoy y una fecha AAAA-MM-DD (negativo si ya pasó)
function diasHasta(iso) {
    const [a, m, d] = iso.split('-').map(Number);
    const [ha, hm, hd] = hoy().split('-').map(Number);
    return Math.round((Date.UTC(a, m - 1, d) - Date.UTC(ha, hm - 1, hd)) / 86400000);
}

// La subcuenta principal es la propia cuenta: se nombra solo con la cuenta
const nombreSubcuenta = (s) => (s.principal ? s.cuenta : `${s.cuenta} › ${s.subcuenta ?? s.nombre}`);

// Etiqueta de una subcuenta en los selectores: aclara cuál es el dinero "general" de la cuenta (la
// principal) y muestra el saldo disponible, para no registrar ni transferir a ciegas.
const etiquetaSubcuenta = (s) =>
    `${nombreSubcuenta(s)}${s.principal ? ' (general)' : ''} — ${moneda.format(saldoDisponible(s))}`;

// Lo aportado a metas de una cuenta o subcuenta sigue en ella (su saldo no cambia), pero está
// apartado: en pantalla se muestra lo disponible (saldo − apartado) y, a un lado, cuánto hay apartado.
const saldoDisponible = (x) => centavos(x.saldo - (x.apartado || 0));
const notaApartado = (x, texto = 'apartado en metas') => (x.apartado > 0 ? `${moneda.format(x.apartado)} ${texto}` : '');
// Para saldos reales (cuentas enteras, totales), que ya incluyen lo apartado en metas
const notaEnMetas = (x) => (x.apartado > 0 ? `incluye ${moneda.format(x.apartado)} en metas` : '');
// Desglose de un saldo con metas: el total real (el del banco), lo apartado en metas y lo que queda
// disponible. Solo con spans, para poder usarlo también dentro de botones.
function desgloseMetas(x) {
    const disponible = saldoDisponible(x);
    return `<span class="desglose-metas">
        <span>Total</span><span>${moneda.format(x.saldo)}</span>
        <span>En metas</span><span>−${moneda.format(x.apartado)}</span>
        <span class="libre">Disponible</span><span class="libre ${disponible < 0 ? 'alerta' : ''}">${moneda.format(disponible)}</span>
    </span>`;
}

function escapar(texto) {
    const div = document.createElement('div');
    div.textContent = texto ?? '';
    // innerHTML no escapa las comillas, y este texto también va dentro de atributos (value="…"):
    // sin esto, una descripción con comillas se cortaba al abrirla para editar
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function formatoFecha(iso) {
    if (!iso) return '';
    const [a, m, d] = iso.split('-');
    return `${d}/${m}/${a}`;
}

// "Hoy", "Ayer" o "lunes 21 de septiembre" (con año si no es el actual), para agrupar por día
const diaSemana = new Intl.DateTimeFormat('es-MX', { weekday: 'long', timeZone: 'UTC' });
function fechaLarga(iso) {
    const [a, m, d] = iso.split('-').map(Number);
    const dias = diasHasta(iso);
    const texto = `${diaSemana.format(new Date(Date.UTC(a, m - 1, d)))} ${d} de ${MESES_LARGOS[m - 1]}`
        + (String(a) === hoy().slice(0, 4) ? '' : ` de ${a}`);
    if (dias === 0) return `Hoy · ${texto}`;
    if (dias === -1) return `Ayer · ${texto}`;
    return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function periodoPresupuesto(p) {
    return p.fecha_final
        ? `${formatoFecha(p.fecha_inicio)} – ${formatoFecha(p.fecha_final)}`
        : `Desde el ${formatoFecha(p.fecha_inicio)}`;
}

const presupuestoCubre = (p, fecha) => p.fecha_inicio <= fecha && (!p.fecha_final || p.fecha_final >= fecha);

function claseProgreso(porcentaje) {
    if (porcentaje >= 100) return 'excedido';
    if (porcentaje >= 80) return 'medio';
    return '';
}

// Quita acentos y mayúsculas para que "cafe" encuentre "Café"
const normalizar = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Los anchos se asignan por JS porque la CSP no permite atributos style en el HTML
function aplicarAnchos(contenedor) {
    contenedor.querySelectorAll('[data-ancho]').forEach((el) => { el.style.width = `${el.dataset.ancho}%`; });
}

// Igual que aplicarAnchos, pero para los colores de cuentas/subcuentas: el puntito de las listas y
// la paleta de selección van a color sólido; las opciones de un <select> (p. ej. "Desde"/"Hacia" al
// transferir) van a un tinte suave para no afectar la legibilidad del texto; data-borde colorea el
// borde (la tarjeta de la subcuenta elegida).
function aplicarColores(contenedor) {
    contenedor.querySelectorAll('[data-color]').forEach((el) => { el.style.backgroundColor = el.dataset.color; });
    contenedor.querySelectorAll('[data-tinte]').forEach((el) => { el.style.backgroundColor = `${el.dataset.tinte}26`; });
    contenedor.querySelectorAll('[data-borde]').forEach((el) => { el.style.borderColor = el.dataset.borde; });
}

// Opciones de un <select>: lista de textos o de { value, label, color, disabled }
function opcionesHtml(opciones, valor) {
    return opciones.map((o) => (typeof o === 'object' ? o : { value: o, label: o })).map((o) =>
        `<option value="${escapar(String(o.value))}" ${o.disabled ? 'disabled' : ''}
            ${o.color ? `data-tinte="${escapar(o.color)}"` : ''}
            ${String(o.value) === String(valor) ? 'selected' : ''}>${escapar(o.label)}</option>`).join('');
}

// El selector de presupuesto solo ofrece los de la subcuenta elegida (un presupuesto es de una sola
// subcuenta); se vuelve a llenar cada vez que cambia la subcuenta. Si ya no hay ninguno, se oculta
// su campo completo. Devuelve la función que lo rellena, por si hay que forzarlo.
function vincularPresupuestos(selSubcuenta, selPresupuesto, presupuestos, valorInicial) {
    const campo = selPresupuesto.closest('.campo');
    const llenar = (valor) => {
        const suyos = presupuestos.filter((p) => String(p.id_subcuenta) === selSubcuenta.value);
        selPresupuesto.innerHTML = opcionesHtml([
            { value: NINGUNO, label: 'Sin presupuesto' },
            ...suyos.map((p) => ({ value: p.id_presupuesto, label: `${p.nombre} (${periodoPresupuesto(p)})` })),
        ], suyos.some((p) => String(p.id_presupuesto) === String(valor)) ? valor : NINGUNO);
        if (campo) campo.hidden = suyos.length === 0;
    };
    llenar(valorInicial ?? NINGUNO);
    selSubcuenta.addEventListener('change', () => llenar(selPresupuesto.value));
    return llenar;
}

// Valor de "ninguno" en los <select> de presupuesto (los id reales siempre son positivos)
const NINGUNO = '-1';
const idPresupuesto = (valor) => (valor === NINGUNO || valor === '' ? null : Number(valor));

// ---------------- Foco ----------------
// Las listas se vuelven a dibujar tras cada cambio y el elemento enfocado desaparece. Esto recuerda
// su lugar dentro de la lista y devuelve la función que enfoca lo que haya quedado ahí.
const ENFOCABLES = 'button:not([disabled]), input:not([type="hidden"]), select, textarea, summary, [tabindex="0"]';
const seVe = (el) => el.isConnected && el.getClientRects().length > 0;

function recordarFoco() {
    const el = document.activeElement;
    if (!el || el === document.body) return () => {};
    const lista = el.parentElement.closest('[id]');
    const lugar = lista ? [...lista.querySelectorAll(ENFOCABLES)].indexOf(el) : -1;
    return () => {
        if (seVe(el)) return el.focus();
        const quedan = lista ? [...lista.querySelectorAll(ENFOCABLES)].filter(seVe) : [];
        (quedan[Math.min(Math.max(lugar, 0), quedan.length - 1)] ?? document.querySelector('.pestana.activa')).focus();
    };
}

// Ejecuta algo que redibuja la pantalla y, si con eso se perdió el foco, lo devuelve a su lugar
async function conservandoFoco(fn) {
    const devolver = recordarFoco();
    await fn();
    if (document.activeElement === document.body) devolver();
}

// Con una ventana abierta, lo de atrás no recibe foco ni clics
function bloquearFondo() {
    const dialogo = !$('dialogoFondo').hidden;
    document.querySelectorAll('.topbar, .layout').forEach((el) => { el.inert = modalAbierto(); });
    $('modalFondo').inert = dialogo;
}

// ---------------- Modal ----------------
let devolverFocoModal = () => {};
let modalTocado = false; // si ya se escribió o eligió algo que se perdería al cerrar

// Muestra el modal con el contenido ya armado. alGuardar(otro) devuelve un texto de error, o nada si
// salió bien; otro = true cuando se pulsó "Guardar y agregar otro" (el modal se queda abierto).
// opciones: { intro, textoGuardar, alEliminar, conOtro }
function abrirModal(titulo, html, alGuardar, { intro = '', textoGuardar = 'Guardar', alEliminar = null, conOtro = false } = {}) {
    $('modalTitulo').textContent = titulo;
    $('modalIntro').textContent = intro;
    $('modalIntro').hidden = !intro;
    $('modalGuardar').textContent = textoGuardar;
    $('modalOtro').hidden = !conOtro;
    $('modalEliminar').hidden = !alEliminar;
    $('modalEliminar').onclick = alEliminar && (() => {
        cerrarFormulario();
        alEliminar();
    });
    $('modalError').textContent = '';
    $('modalCampos').innerHTML = html;
    aplicarColores($('modalCampos'));

    // Mientras se guarda se ignoran los envíos repetidos (doble clic o Enter sostenido), que
    // registrarían lo mismo dos veces
    let guardando = false;
    $('modalForm').onsubmit = async (e) => {
        e.preventDefault();
        if (guardando) return;
        guardando = true;
        const otro = e.submitter?.id === 'modalOtro';
        try {
            const error = await alGuardar(otro);
            if (error) {
                $('modalError').textContent = error;
                return;
            }
            $('modalError').textContent = '';
            modalTocado = false;
            if (!otro) cerrarFormulario();
        } catch (err) {
            $('modalError').textContent = err.message;
        } finally {
            guardando = false;
        }
    };

    if ($('modalFondo').hidden) devolverFocoModal = recordarFoco();
    modalTocado = false;
    $('modalFondo').hidden = false;
    bloquearFondo();
    $('modalCampos').querySelector('input:not([type="hidden"]), select')?.focus();
}

// Formulario sencillo a partir de una lista de campos:
// [{ id, label, type, value, options, required, min, step, ayuda }]
// options puede ser una lista de textos o de { value, label }.
// alGuardar recibe los valores ({ id: valor }) y devuelve un texto de error o nada.
function abrirFormulario(titulo, campos, alGuardar, opciones = {}) {
    const html = campos.map((c) => {
        const req = c.required === false ? '' : 'required';
        let control;
        if (c.type === 'select') {
            control = `<select id="f_${c.id}" ${req}>${opcionesHtml(c.options, c.value)}</select>`;
        } else if (c.type === 'color') {
            control = `<div class="paleta-colores" role="group" aria-label="${escapar(c.label)}" data-paleta="${c.id}">${c.options.map((color) =>
                `<button type="button" class="color-op ${color === c.value ? 'seleccionado' : ''}"
                    data-color="${escapar(color)}" aria-label="${NOMBRES_COLOR[color] ?? color}" title="${NOMBRES_COLOR[color] ?? color}"
                    aria-pressed="${color === c.value}"></button>`).join('')}
                </div><input type="hidden" id="f_${c.id}" value="${escapar(c.value ?? c.options[0])}">`;
        } else {
            control = `<input id="f_${c.id}" type="${c.type || 'text'}" value="${escapar(String(c.value ?? ''))}"
                ${c.min !== undefined ? `min="${c.min}"` : ''} ${c.step ? `step="${c.step}"` : ''}
                ${c.placeholder ? `placeholder="${escapar(c.placeholder)}"` : ''} ${req}>`;
        }
        const ayuda = c.ayuda ? `<small>${escapar(c.ayuda)}</small>` : '';
        return `<div class="campo"><label for="f_${c.id}">${escapar(c.label)}</label>${control}${ayuda}</div>`;
    }).join('');

    abrirModal(titulo, html, () => {
        const valores = {};
        for (const c of campos) {
            const v = $(`f_${c.id}`).value.trim();
            valores[c.id] = c.type === 'number' ? parseFloat(v) : v;
        }
        return alGuardar(valores);
    }, opciones);

    // La paleta de colores no es un <select>: los clics en cada círculo eligen el valor a mano.
    campos.filter((c) => c.type === 'color').forEach((c) => {
        const contenedor = document.querySelector(`[data-paleta="${c.id}"]`);
        const entrada = $(`f_${c.id}`);
        contenedor.querySelectorAll('.color-op').forEach((boton) => {
            boton.addEventListener('click', () => {
                entrada.value = boton.dataset.color;
                contenedor.querySelectorAll('.color-op').forEach((b) => {
                    b.classList.toggle('seleccionado', b === boton);
                    b.setAttribute('aria-pressed', String(b === boton));
                });
            });
        });
    });
}

function cerrarFormulario() {
    if ($('modalFondo').hidden) return;
    $('modalFondo').hidden = true;
    bloquearFondo();
    devolverFocoModal();
}

// Esc o clic fuera: si hay algo escrito, se pregunta antes de perderlo
async function intentarCerrarFormulario() {
    if (modalTocado) {
        const ok = await confirmar({
            titulo: '¿Descartar lo que escribiste?',
            mensaje: 'Los datos de este formulario no se han guardado.',
            aceptar: 'Descartar',
            cancelar: 'Seguir editando',
            peligro: true,
        });
        if (!ok) return;
    }
    cerrarFormulario();
}

$('modalCampos').addEventListener('input', () => { modalTocado = true; });
$('modalCampos').addEventListener('click', (e) => {
    if (e.target.closest('.categoria-op, .color-op, [data-dias], #btnIntercambiar')) modalTocado = true;
});

const modalAbierto = () => !$('modalFondo').hidden || !$('dialogoFondo').hidden;

$('modalCancelar').addEventListener('click', cerrarFormulario);
$('modalFondo').addEventListener('mousedown', (e) => {
    if (e.target === $('modalFondo')) intentarCerrarFormulario();
});

// ---------------- Confirmación ----------------
// Reemplaza a confirm(): mismo estilo que la app, botón de peligro en rojo y el texto del botón dice
// lo que va a pasar ("Eliminar", "Importar"). Resuelve true/false.
let resolverDialogo = null;
let devolverFocoDialogo = () => {};

function confirmar({ titulo, mensaje = '', aceptar = 'Aceptar', cancelar = 'Cancelar', peligro = false }) {
    resolverDialogo?.(false);
    $('dialogoTitulo').textContent = titulo;
    $('dialogoMensaje').textContent = mensaje;
    $('dialogoMensaje').hidden = !mensaje;
    $('dialogoAceptar').textContent = aceptar;
    $('dialogoCancelar').textContent = cancelar;
    $('dialogoAceptar').className = peligro ? 'btn btn-peligro' : 'btn';
    if ($('dialogoFondo').hidden) devolverFocoDialogo = recordarFoco();
    $('dialogoFondo').hidden = false;
    bloquearFondo();
    $('dialogoCancelar').focus();
    return new Promise((resolver) => { resolverDialogo = resolver; });
}

function cerrarDialogo(respuesta) {
    $('dialogoFondo').hidden = true;
    bloquearFondo();
    devolverFocoDialogo();
    const resolver = resolverDialogo;
    resolverDialogo = null;
    resolver?.(respuesta);
}

$('dialogoAceptar').addEventListener('click', () => cerrarDialogo(true));
$('dialogoCancelar').addEventListener('click', () => cerrarDialogo(false));
$('dialogoFondo').addEventListener('mousedown', (e) => {
    if (e.target === $('dialogoFondo')) cerrarDialogo(false);
});

// ---------------- Avisos ----------------
// Mensajes breves abajo a la derecha (reemplazan a alert()). Con deshacer, el aviso ofrece revertir
// lo que se acaba de hacer (p. ej. eliminar un movimiento) en lugar de preguntar antes.
function mostrarAviso(texto, { deshacer = null, error = false, duracion } = {}) {
    const aviso = document.createElement('div');
    aviso.className = `aviso${error ? ' aviso-error' : ''}`;
    aviso.setAttribute('role', error ? 'alert' : 'status');
    const span = document.createElement('span');
    span.textContent = texto;
    aviso.append(span);

    const quitar = () => aviso.remove();
    if (deshacer) {
        const boton = document.createElement('button');
        boton.className = 'aviso-boton';
        boton.textContent = 'Deshacer';
        boton.addEventListener('click', async () => {
            quitar();
            try {
                await deshacer();
            } catch (err) {
                mostrarAviso(err.message, { error: true });
            }
        });
        aviso.append(boton);
    }
    const cerrar = document.createElement('button');
    cerrar.className = 'aviso-cerrar';
    cerrar.title = 'Cerrar';
    cerrar.setAttribute('aria-label', 'Cerrar');
    cerrar.innerHTML = icono('cerrar');
    cerrar.addEventListener('click', quitar);
    aviso.append(cerrar);

    $('avisos').append(aviso);
    setTimeout(quitar, duracion ?? (deshacer || error ? 8000 : 4000));
}

// ---------------- Pestañas ----------------
// Cada vista registra aquí la función que la recarga (ver inicio.js, app.js, movimientos.js…)
const vistas = {};
// Lo que se desplaza: el contenido o, en ventanas muy angostas, la lista de cuentas y el contenido juntos
const zonaDesplazable = () => (getComputedStyle($('contenido')).overflowY === 'visible' ? document.querySelector('.layout') : $('contenido'));
let vistaActual = 'inicio';

function mostrarVista(nombre) {
    vistaActual = nombre;
    document.querySelectorAll('.pestana').forEach((b) => {
        b.classList.toggle('activa', b.dataset.vista === nombre);
        if (b.dataset.vista === nombre) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
    });
    document.querySelectorAll('.vista').forEach((v) => { v.hidden = v.id !== `vista-${nombre}`; });
    // La lista de cuentas solo tiene sentido en su vista
    $('sidebar').hidden = nombre !== 'cuentas';
    zonaDesplazable().scrollTop = 0;
    return vistas[nombre]?.();
}

// Tras cualquier cambio: se recarga lo que se está viendo y el aviso de pagos próximos
async function refrescarVista() {
    await conservandoFoco(() => vistas[vistaActual]?.());
    actualizarAvisoRecurrentes();
}

document.querySelectorAll('.pestana').forEach((b) => b.addEventListener('click', () => mostrarVista(b.dataset.vista)));
// Cualquier botón con data-ir lleva a esa pestaña ("Ver todos →")
document.addEventListener('click', (e) => {
    const destino = e.target.closest('[data-ir]');
    if (destino) mostrarVista(destino.dataset.ir);
});

// ---------------- Teclado ----------------
// Esc cierra lo que esté encima (confirmación, luego el modal, luego el menú); N registra un movimiento.
const escribiendo = (el) => el.closest('input, textarea, select, [contenteditable="true"]');

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (!$('dialogoFondo').hidden) return cerrarDialogo(false);
        if (!$('modalFondo').hidden) return intentarCerrarFormulario();
        return cerrarMenuDatos();
    }
    if ((e.key === 'n' || e.key === 'N') && !e.ctrlKey && !e.metaKey && !e.altKey
        && !modalAbierto() && !escribiendo(e.target)) {
        e.preventDefault();
        nuevoMovimiento();
    }
});

// ---------------- Menú de datos (⚙) ----------------
function cerrarMenuDatos() {
    if ($('menuDatos').contains(document.activeElement)) $('btnMenuDatos').focus();
    $('menuDatos').hidden = true;
    $('btnMenuDatos').setAttribute('aria-expanded', 'false');
}

$('btnMenuDatos').addEventListener('click', (e) => {
    e.stopPropagation();
    const abrir = $('menuDatos').hidden;
    $('menuDatos').hidden = !abrir;
    $('btnMenuDatos').setAttribute('aria-expanded', String(abrir));
});
document.addEventListener('click', (e) => {
    if (!e.target.closest('#menuDatos')) cerrarMenuDatos();
});

function marcarTema(tema) {
    $('selectorTema').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('activo', b.dataset.tema === tema);
        b.setAttribute('aria-pressed', String(b.dataset.tema === tema));
    });
}

$('selectorTema').addEventListener('click', async (e) => {
    const elegido = e.target.closest('[data-tema]')?.dataset.tema;
    if (elegido) marcarTema(await api.guardarTema(elegido));
});
api.tema().then(marcarTema);
