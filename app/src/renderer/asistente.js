// Pestaña Asistente: preguntas sobre tus finanzas a un modelo de IA local (LM Studio).
// La conversación y las consultas a la base de datos ocurren en el proceso principal (src/asistente.js);
// aquí solo se muestra el chat. Mientras el modelo responde llegan eventos con lo que está
// consultando y el texto que lleva escrito.

let configAsistente = null;
let conversacionCargada = false;
let respondiendo = false;
// Burbuja de la respuesta en curso: { el, estado, inicio }
let enCurso = null;

// ---------------- Texto con formato ----------------
// El modelo responde en Markdown sencillo. Primero se escapa todo el HTML y luego se interpretan
// solo listas, negritas, cursivas y títulos, así que su texto nunca puede inyectar etiquetas.
const enLinea = (s) => s
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1<em>$2</em>');

function markdownSeguro(texto) {
    let html = '';
    let lista = null;
    const cerrarLista = () => {
        if (lista) html += `</${lista}>`;
        lista = null;
    };
    for (const linea of escapar(texto).split('\n')) {
        const vineta = linea.match(/^\s*[-*•]\s+(.*)/);
        const numero = linea.match(/^\s*\d+[.)]\s+(.*)/);
        if (vineta || numero) {
            const tipo = vineta ? 'ul' : 'ol';
            if (lista !== tipo) {
                cerrarLista();
                html += `<${tipo}>`;
                lista = tipo;
            }
            html += `<li>${enLinea((vineta || numero)[1])}</li>`;
            continue;
        }
        cerrarLista();
        if (!linea.trim() || /^\s*(-{3,}|\|[\s|:-]*\|)\s*$/.test(linea)) continue;
        const titulo = linea.match(/^\s*#{1,6}\s+(.*)/);
        html += titulo ? `<p class="msg-titulo">${enLinea(titulo[1])}</p>` : `<p>${enLinea(linea)}</p>`;
    }
    cerrarLista();
    return html;
}

// ---------------- Mensajes ----------------
// Solo se baja al final si ya se estaba viendo el final (para no interrumpir si se sube a leer)
function alFinal(forzar = false) {
    const c = zonaDesplazable();
    if (forzar || c.scrollHeight - c.scrollTop - c.clientHeight < 120) c.scrollTop = c.scrollHeight;
}

function agregarMensaje(clase, html) {
    const el = document.createElement('div');
    el.className = `msg ${clase}`;
    el.innerHTML = html;
    $('chatMensajes').append(el);
    $('chatVacio').hidden = true;
    return el;
}

// Debajo de cada respuesta: copiarla y ver las consultas que se le pasaron al modelo, para poder
// comprobar que no inventó nada
function pintarRespuesta(el, { texto, datos = [], nota = '', error = false }) {
    el.classList.toggle('msg-error', error);
    const contenido = el.querySelector('.msg-texto');
    if (error) contenido.textContent = texto;
    else contenido.innerHTML = markdownSeguro(texto);
    if (nota) el.insertAdjacentHTML('beforeend', `<p class="msg-nota">${escapar(nota)}</p>`);
    if (error) return;
    const pie = document.createElement('div');
    pie.className = 'msg-pie';
    if (datos.length) {
        pie.insertAdjacentHTML('beforeend', `<details class="msg-datos">
            <summary>Ver datos consultados (${datos.length})</summary>
            ${datos.map((d) => `<p class="msg-datos-titulo">${escapar(d.titulo)}</p><pre>${escapar(d.resultado)}</pre>`).join('')}
        </details>`);
    }
    const copiar = document.createElement('button');
    copiar.type = 'button';
    copiar.className = 'btn-link msg-copiar';
    copiar.textContent = 'Copiar';
    copiar.addEventListener('click', async () => {
        try {
            await api.copiar(texto);
            mostrarAviso('Respuesta copiada.');
        } catch (err) {
            mostrarAviso(err.message, { error: true });
        }
    });
    pie.prepend(copiar);
    el.append(pie);
}

// Un mensaje guardado de una sesión anterior
function pintarGuardado(m) {
    if (m.rol === 'usuario') return agregarMensaje('msg-usuario', escapar(m.texto));
    pintarRespuesta(agregarMensaje('msg-asistente', '<div class="msg-texto"></div>'), m);
}

function mostrarEstado(texto) {
    if (!enCurso) return;
    enCurso.estado = texto;
    const segundos = Math.round((Date.now() - enCurso.inicio) / 1000);
    enCurso.el.querySelector('.msg-estado').textContent = segundos >= 3 ? `${texto} · ${segundos} s` : texto;
}

api.asistente.alEvento((e) => {
    if (!enCurso) return;
    if (e.tipo === 'estado') mostrarEstado(e.texto);
    if (e.tipo === 'texto') {
        enCurso.texto = e.texto;
        enCurso.el.querySelector('.msg-texto').innerHTML = markdownSeguro(e.texto);
        alFinal();
    }
});

function ponerOcupado(ocupado) {
    respondiendo = ocupado;
    $('chatEnviar').hidden = ocupado;
    $('chatDetener').hidden = !ocupado;
    document.querySelectorAll('.chip-rapido').forEach((b) => { b.disabled = ocupado; });
}

// textoUsuario es lo que se muestra como pregunta; pedir() hace la llamada y resuelve con la respuesta
async function conversar(textoUsuario, pedir) {
    if (respondiendo) return;
    if (!configAsistente?.modelo) {
        await elegirModelo();
        if (!configAsistente?.modelo) return;
    }
    agregarMensaje('msg-usuario', escapar(textoUsuario));
    const el = agregarMensaje('msg-asistente', '<div class="msg-texto"></div><div class="msg-estado"></div>');
    enCurso = { el, estado: '', texto: '', inicio: Date.now() };
    mostrarEstado('Pensando…');
    const reloj = setInterval(() => mostrarEstado(enCurso.estado), 1000);
    ponerOcupado(true);
    alFinal(true);
    try {
        const { texto, datos } = await pedir();
        el.querySelector('.msg-estado').remove();
        pintarRespuesta(el, { texto, datos });
    } catch (err) {
        el.querySelector('.msg-estado')?.remove();
        // Si ya había escrito algo (p. ej. se detuvo a medias), se conserva y se avisa debajo
        pintarRespuesta(el, enCurso.texto
            ? { texto: enCurso.texto, nota: err.message }
            : { texto: err.message, error: true });
    } finally {
        clearInterval(reloj);
        enCurso = null;
        ponerOcupado(false);
        alFinal();
        $('chatTexto').focus();
    }
}

function preguntar(texto) {
    texto = texto.trim();
    if (!texto) return;
    return conversar(texto, () => api.asistente.preguntar(texto));
}

function pedirResumen(desplazamiento) {
    const { desde } = rangoMes(desplazamiento);
    const [anio, mes] = desde.split('-').map(Number);
    return conversar(`Resumen de ${MESES_LARGOS[mes - 1]} ${anio}`, () => api.asistente.resumen(desde.slice(0, 7)));
}

// Botón de Análisis: abre el asistente y le pide explicar el periodo y la cuenta elegidos allí
async function explicarAnalisis() {
    const rango = rangoPeriodo($('analisisPeriodo').value);
    const sel = $('analisisCuenta');
    const periodo = {
        desde: rango.desde,
        hasta: rango.hasta,
        id_cuenta: sel.value ? Number(sel.value) : null,
        etiqueta: `Explícame: ${rango.texto.toLowerCase()} · ${sel.selectedOptions[0]?.textContent || 'Todas las cuentas'}`,
    };
    await mostrarVista('asistente');
    if (respondiendo) return mostrarAviso('Espera a que el asistente termine de responder.');
    return conversar(periodo.etiqueta, () => api.asistente.explicar(periodo));
}

// ---------------- Modelo ----------------
function pintarModelo() {
    $('chatModeloActual').textContent = configAsistente?.modelo
        ? `Modelo: ${configAsistente.modelo} · ${configAsistente.url}`
        : 'Aún no eliges un modelo: usa el botón Modelo.';
}

// Ofrece los modelos que tiene LM Studio. Si no responde (cerrado o con el servidor apagado), se
// puede escribir el nombre a mano.
async function elegirModelo() {
    const actual = configAsistente ?? await api.asistente.config();
    let modelos = [];
    let intro = 'Elige el modelo de LM Studio que responderá. Conviene uno que sepa usar herramientas, como Qwen 3.5.';
    try {
        modelos = await api.asistente.modelos(actual.url);
        if (!modelos.length) intro = 'LM Studio no tiene modelos descargados. Descarga uno y vuelve a intentarlo, o escribe su nombre.';
    } catch (err) {
        intro = `${err.message} También puedes escribir el nombre del modelo a mano.`;
    }
    const campoModelo = modelos.length
        ? { id: 'modelo', label: 'Modelo', type: 'select', options: modelos, value: modelos.includes(actual.modelo) ? actual.modelo : modelos[0] }
        : { id: 'modelo', label: 'Nombre del modelo', value: actual.modelo, placeholder: 'p. ej. qwen3.5-4b' };
    return new Promise((resolver) => {
        abrirFormulario('Modelo del asistente', [
            { id: 'url', label: 'Dirección del servidor de LM Studio', value: actual.url, ayuda: 'Solo se aceptan servidores en esta computadora.' },
            campoModelo,
        ], async (v) => {
            configAsistente = await api.asistente.guardarConfig({ url: v.url, modelo: v.modelo });
            pintarModelo();
            mostrarAviso(`El asistente usará ${configAsistente.modelo}.`);
            resolver();
        }, { intro });
        // Si se cierra sin guardar, la promesa también termina
        const fondo = $('modalFondo');
        const vigilar = new MutationObserver(() => {
            if (fondo.hidden) {
                vigilar.disconnect();
                resolver();
            }
        });
        vigilar.observe(fondo, { attributes: true, attributeFilter: ['hidden'] });
    });
}

// ---------------- Eventos ----------------
$('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const texto = $('chatTexto').value;
    if (!texto.trim() || respondiendo) return;
    $('chatTexto').value = '';
    ajustarAltura();
    preguntar(texto);
});

// Enter envía; Mayús + Enter hace un salto de línea
$('chatTexto').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        $('chatForm').requestSubmit();
    }
});

function ajustarAltura() {
    const t = $('chatTexto');
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight + 2}px`;
}
$('chatTexto').addEventListener('input', ajustarAltura);

$('chatDetener').addEventListener('click', () => api.asistente.cancelar());

$('chatRapidos').addEventListener('click', (e) => {
    const boton = e.target.closest('.chip-rapido');
    if (!boton || respondiendo) return;
    if (boton.dataset.resumen !== undefined) return pedirResumen(Number(boton.dataset.resumen));
    preguntar(boton.dataset.pregunta);
});

$('btnChatNuevo').addEventListener('click', async () => {
    const mensajes = [...$('chatMensajes').childNodes];
    await api.asistente.reiniciar();
    $('chatMensajes').replaceChildren();
    $('chatVacio').hidden = false;
    $('chatTexto').focus();
    if (!mensajes.length) return;
    mostrarAviso('Se borró la conversación anterior.', {
        deshacer: async () => {
            await api.asistente.restaurar();
            $('chatMensajes').prepend(...mensajes);
            $('chatVacio').hidden = true;
        },
    });
});

$('btnChatModelo').addEventListener('click', () => elegirModelo());
$('btnExplicarAnalisis').addEventListener('click', () => explicarAnalisis());

vistas.asistente = async () => {
    configAsistente = await api.asistente.config();
    pintarModelo();
    // La conversación de la sesión anterior se muestra una sola vez, al abrir la pestaña
    if (!conversacionCargada) {
        conversacionCargada = true;
        try {
            (await api.asistente.conversacion()).forEach(pintarGuardado);
            alFinal(true);
        } catch (err) {
            mostrarAviso(err.message, { error: true });
        }
    }
    $('chatTexto').focus();
};
