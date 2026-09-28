// Utilidades compartidas por todas las vistas de EconoMind.
// Los datos se guardan localmente a través de window.api (ver preload.js).

// Deben coincidir con las de src/validar.js y src/fechas.js
const CATEGORIAS = [
    'Comida', 'Transporte', 'Vivienda', 'Servicios', 'Salud', 'Entretenimiento',
    'Compras', 'Educación', 'Sueldo', 'Otros',
];
const TIPOS_CUENTA = ['Bancaria', 'Efectivo', 'Tarjeta de crédito', 'Ahorro', 'Otra'];
const FRECUENCIAS = ['Semanal', 'Quincenal', 'Mensual', 'Bimestral', 'Anual'];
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

const dosDigitos = (n) => String(n).padStart(2, '0');
const aIso = (d) => `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())}`;

// Fecha local (toISOString usa UTC y en la tarde/noche daría el día siguiente)
const hoy = (desplazamientoDias = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + desplazamientoDias);
    return aIso(d);
};

// Días entre hoy y una fecha AAAA-MM-DD (negativo si ya pasó)
function diasHasta(iso) {
    const [a, m, d] = iso.split('-').map(Number);
    const [ha, hm, hd] = hoy().split('-').map(Number);
    return Math.round((Date.UTC(a, m - 1, d) - Date.UTC(ha, hm - 1, hd)) / 86400000);
}

// La subcuenta principal es la propia cuenta: se nombra solo con la cuenta
const nombreSubcuenta = (s) => (s.principal ? s.cuenta : `${s.cuenta} › ${s.subcuenta ?? s.nombre}`);

function escapar(texto) {
    const div = document.createElement('div');
    div.textContent = texto ?? '';
    return div.innerHTML;
}

function formatoFecha(iso) {
    if (!iso) return '';
    const [a, m, d] = iso.split('-');
    return `${d}/${m}/${a}`;
}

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
// transferir) van a un tinte suave para no afectar la legibilidad del texto.
function aplicarColores(contenedor) {
    contenedor.querySelectorAll('[data-color]').forEach((el) => { el.style.backgroundColor = el.dataset.color; });
    contenedor.querySelectorAll('[data-tinte]').forEach((el) => { el.style.backgroundColor = `${el.dataset.tinte}26`; });
}

// ---------------- Modal genérico ----------------
// campos: [{ id, label, type, value, options, required, min, step, ayuda }]
// options puede ser una lista de textos o de { value, label }.
// opciones: { intro, textoGuardar }
function abrirFormulario(titulo, campos, alGuardar, { intro = '', textoGuardar = 'Guardar' } = {}) {
    $('modalTitulo').textContent = titulo;
    $('modalIntro').textContent = intro;
    $('modalIntro').hidden = !intro;
    $('modalGuardar').textContent = textoGuardar;
    $('modalError').textContent = '';
    $('modalCampos').innerHTML = campos.map((c) => {
        const req = c.required === false ? '' : 'required';
        let control;
        if (c.type === 'select') {
            const opciones = c.options.map((o) => (typeof o === 'object' ? o : { value: o, label: o }));
            control = `<select id="f_${c.id}" ${req}>${opciones.map((o) =>
                `<option value="${escapar(String(o.value))}" ${o.disabled ? 'disabled' : ''}
                    ${o.color ? `data-tinte="${escapar(o.color)}"` : ''}
                    ${String(o.value) === String(c.value) ? 'selected' : ''}>${escapar(o.label)}</option>`).join('')}</select>`;
        } else if (c.type === 'color') {
            control = `<div class="paleta-colores" data-paleta="${c.id}">${c.options.map((color) =>
                `<button type="button" class="color-op ${color === c.value ? 'seleccionado' : ''}"
                    data-color="${escapar(color)}" aria-label="${escapar(color)}"></button>`).join('')}
                </div><input type="hidden" id="f_${c.id}" value="${escapar(c.value ?? c.options[0])}">`;
        } else {
            control = `<input id="f_${c.id}" type="${c.type || 'text'}" value="${escapar(String(c.value ?? ''))}"
                ${c.min !== undefined ? `min="${c.min}"` : ''} ${c.step ? `step="${c.step}"` : ''} ${req}>`;
        }
        const ayuda = c.ayuda ? `<small>${escapar(c.ayuda)}</small>` : '';
        return `<div class="campo"><label for="f_${c.id}">${escapar(c.label)}</label>${control}${ayuda}</div>`;
    }).join('');
    aplicarColores($('modalCampos'));
    // La paleta de colores no es un <select>: los clics en cada círculo eligen el valor a mano.
    campos.filter((c) => c.type === 'color').forEach((c) => {
        const contenedor = document.querySelector(`[data-paleta="${c.id}"]`);
        const entrada = $(`f_${c.id}`);
        contenedor.querySelectorAll('.color-op').forEach((boton) => {
            boton.addEventListener('click', () => {
                entrada.value = boton.dataset.color;
                contenedor.querySelectorAll('.color-op').forEach((b) => b.classList.toggle('seleccionado', b === boton));
            });
        });
    });

    $('modalForm').onsubmit = async (e) => {
        e.preventDefault();
        const valores = {};
        for (const c of campos) {
            const v = $(`f_${c.id}`).value.trim();
            valores[c.id] = c.type === 'number' ? parseFloat(v) : v;
        }
        try {
            const error = await alGuardar(valores);
            if (error) {
                $('modalError').textContent = error;
                return;
            }
            cerrarFormulario();
        } catch (err) {
            $('modalError').textContent = err.message;
        }
    };

    $('modalFondo').hidden = false;
    $(`f_${campos[0].id}`).focus();
}

function cerrarFormulario() {
    $('modalFondo').hidden = true;
}

$('modalCancelar').addEventListener('click', cerrarFormulario);
$('modalFondo').addEventListener('mousedown', (e) => {
    if (e.target === $('modalFondo')) cerrarFormulario();
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') cerrarFormulario();
});

// ---------------- Pestañas ----------------
// Cada vista registra aquí la función que la recarga (ver app.js, analisis.js, metas.js, recurrentes.js)
const vistas = {};
let vistaActual = 'presupuestos';

function mostrarVista(nombre) {
    vistaActual = nombre;
    document.querySelectorAll('.pestana').forEach((b) => b.classList.toggle('activa', b.dataset.vista === nombre));
    document.querySelectorAll('.vista').forEach((v) => { v.hidden = v.id !== `vista-${nombre}`; });
    // La barra de cuentas y presupuestos solo tiene sentido en su vista
    $('sidebar').hidden = nombre !== 'presupuestos';
    vistas[nombre]?.();
}

document.querySelectorAll('.pestana').forEach((b) => b.addEventListener('click', () => mostrarVista(b.dataset.vista)));
