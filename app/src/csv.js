// Lectura y escritura de archivos CSV (exportar transacciones e importar estados de cuenta).

const MAX_FILAS = 20000;

// ---- Exportar ----
function generarCsv(filas) {
    const columnas = ['Fecha', 'Cuenta', 'Subcuenta', 'Presupuesto', 'Descripción', 'Categoría', 'Tipo', 'Monto'];
    const celda = (v) => {
        let s = String(v ?? '');
        // Evita que Excel interprete el texto como fórmula (inyección CSV)
        if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lineas = filas.map((t) => [
        t.fecha, celda(t.cuenta), celda(t.subcuenta), celda(t.presupuesto), celda(t.descripcion), celda(t.categoria), t.tipo,
        // Las filas de una transferencia ya traen su signo: sale de una cuenta y entra en otra
        (t.tipo === 'Gasto' ? -t.cantidad : t.cantidad).toFixed(2),
    ].join(','));
    // El BOM hace que Excel reconozca los acentos (UTF-8)
    return '﻿' + [columnas.join(','), ...lineas].join('\r\n') + '\r\n';
}

// ---- Importar ----
// Los bancos exportan en UTF-8 o en Latin-1 (Windows-1252); se prueba UTF-8 primero.
function decodificar(buffer) {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^﻿/, '');
    } catch {
        return new TextDecoder('windows-1252').decode(buffer);
    }
}

// Separador más probable: el que aparece el mismo número de veces (y más de cero) en más líneas
function detectarSeparador(texto) {
    const lineas = texto.split(/\r?\n/).filter((l) => l.trim()).slice(0, 30);
    let mejor = ',';
    let mejorPuntaje = -1;
    for (const sep of [',', ';', '\t', '|']) {
        const cuentas = lineas.map((l) => parsear(l, sep)[0]?.length || 0).filter((n) => n > 1);
        const frecuencia = new Map();
        cuentas.forEach((n) => frecuencia.set(n, (frecuencia.get(n) || 0) + 1));
        const puntaje = Math.max(0, ...frecuencia.values());
        if (puntaje > mejorPuntaje) {
            mejor = sep;
            mejorPuntaje = puntaje;
        }
    }
    return mejor;
}

// Parser CSV con comillas ("a, b" y "" como comilla escapada)
function parsear(texto, sep) {
    const filas = [];
    let fila = [];
    let celda = '';
    let enComillas = false;
    for (let i = 0; i < texto.length; i++) {
        const c = texto[i];
        if (enComillas) {
            if (c === '"' && texto[i + 1] === '"') {
                celda += '"';
                i++;
            } else if (c === '"') {
                enComillas = false;
            } else {
                celda += c;
            }
        } else if (c === '"') {
            enComillas = true;
        } else if (c === sep) {
            fila.push(celda);
            celda = '';
        } else if (c === '\n' || c === '\r') {
            if (c === '\r' && texto[i + 1] === '\n') i++;
            fila.push(celda);
            filas.push(fila);
            fila = [];
            celda = '';
            if (filas.length > MAX_FILAS) break;
        } else {
            celda += c;
        }
    }
    if (celda || fila.length) {
        fila.push(celda);
        filas.push(fila);
    }
    return filas;
}

// Devuelve las filas no vacías como arreglos de texto. Un archivo que pasa de MAX_FILAS trae una fila
// de más, para que quien llama lo rechace en vez de importar solo una parte.
function leerCsv(buffer) {
    const texto = decodificar(buffer);
    return parsear(texto, detectarSeparador(texto))
        .map((f) => f.map((c) => c.trim()))
        .filter((f) => f.some((c) => c));
}

module.exports = { generarCsv, leerCsv, MAX_FILAS };
