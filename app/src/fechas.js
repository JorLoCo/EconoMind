// Fechas en formato AAAA-MM-DD (texto), como se guardan en la base de datos.

const dosDigitos = (n) => String(n).padStart(2, '0');

// Fecha local (toISOString usa UTC y en la tarde/noche daría el día siguiente)
function hoy(desplazamientoDias = 0) {
    const d = new Date();
    d.setDate(d.getDate() + desplazamientoDias);
    return `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())}`;
}

const FRECUENCIAS = ['Semanal', 'Quincenal', 'Mensual', 'Bimestral', 'Anual'];

// Fecha de la n-ésima repetición contando desde fechaInicio (n = 0 es fechaInicio).
// Se calcula siempre desde el inicio para que un pago el día 31 vuelva a caer en 31
// después de pasar por febrero (31 ene → 28 feb → 31 mar).
function ocurrencia(fechaInicio, frecuencia, n) {
    const [a, m, d] = fechaInicio.split('-').map(Number);
    const dias = { Semanal: 7, Quincenal: 14 }[frecuencia];
    if (dias) {
        const f = new Date(Date.UTC(a, m - 1, d + dias * n));
        return f.toISOString().slice(0, 10);
    }
    const meses = { Mensual: 1, Bimestral: 2, Anual: 12 }[frecuencia];
    if (!meses) throw new Error(`Frecuencia desconocida: ${frecuencia}`);
    const total = (m - 1) + meses * n;
    const anio = a + Math.floor(total / 12);
    const mes = total % 12;
    const ultimoDia = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
    return `${anio}-${dosDigitos(mes + 1)}-${dosDigitos(Math.min(d, ultimoDia))}`;
}

module.exports = { hoy, ocurrencia, FRECUENCIAS };
