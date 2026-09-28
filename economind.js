// URL base de la API (ajusta según tu configuración)
const API_URL = 'http://localhost/economind/api';

// Variables globales
let cuentaSeleccionada = null;
let presupuestoSeleccionado = null;
const ID_USUARIO = 1; // Definimos el ID del usuario que queremos mostrar

// Cargar datos al iniciar
document.addEventListener("DOMContentLoaded", () => {
    cargarCuentas();
});

// Función para cargar las cuentas del usuario
function cargarCuentas() {
    fetch(`${API_URL}/cuentas.php?id_usuario=${ID_USUARIO}`)
        .then(response => response.json())
        .then(data => {
            const select = document.getElementById("cuentasSelect");
            select.innerHTML = '<option value="">-- Selecciona una cuenta --</option>';
            data.forEach(cuenta => {
                const option = document.createElement("option");
                option.value = cuenta.id_cuenta;
                option.textContent = cuenta.nombre;
                select.appendChild(option);
            });
        });
}

// Función para agregar una cuenta
function agregarCuenta() {
    const nombre = prompt("Nombre de la nueva cuenta:");
    if (nombre) {
        fetch(`${API_URL}/agregar_cuenta.php`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                id_usuario: ID_USUARIO,
                nombre: nombre,
                tipo: 'Bancaria' // Puedes cambiar el tipo según sea necesario
            })
        })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                cargarCuentas();
            } else {
                alert("Error al agregar la cuenta.");
            }
        });
    }
}

// Función para seleccionar una cuenta
document.getElementById("cuentasSelect").addEventListener("change", (e) => {
    cuentaSeleccionada = e.target.value;
    if (cuentaSeleccionada) {
        cargarPresupuestos(cuentaSeleccionada);
    }
});

// Función para cargar los presupuestos de una cuenta
function cargarPresupuestos(id_cuenta) {
    fetch(`${API_URL}/presupuestos.php?id_cuenta=${id_cuenta}`)
        .then(response => response.json())
        .then(data => {
            const select = document.getElementById("presupuestosSelect");
            select.innerHTML = '<option value="">-- Selecciona un presupuesto --</option>';
            data.forEach(presupuesto => {
                const option = document.createElement("option");
                option.value = presupuesto.id_presupuesto;
                option.textContent = presupuesto.nombre;
                select.appendChild(option);
            });
        });
}

// Función para agregar un presupuesto
function agregarPresupuesto() {
    if (!cuentaSeleccionada) {
        alert("Primero selecciona una cuenta.");
        return;
    }
    const nombre = prompt("Nombre del nuevo presupuesto:");
    if (nombre) {
        fetch(`${API_URL}/agregar_presupuesto.php`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                id_cuenta: cuentaSeleccionada,
                nombre: nombre,
                cantidad_limite: 1000, // Puedes cambiar este valor según sea necesario
                fecha_inicio: '2023-01-01', // Cambia la fecha según sea necesario
                fecha_final: '2023-12-31' // Cambia la fecha según sea necesario
            })
        })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                cargarPresupuestos(cuentaSeleccionada);
            } else {
                alert("Error al agregar el presupuesto.");
            }
        });
    }
}

// Función para seleccionar un presupuesto
document.getElementById("presupuestosSelect").addEventListener("change", (e) => {
    presupuestoSeleccionado = e.target.value;
    if (presupuestoSeleccionado) {
        cargarTransacciones(presupuestoSeleccionado);
    }
});

// Función para cargar las transacciones de un presupuesto
function cargarTransacciones(id_presupuesto) {
    fetch(`${API_URL}/transacciones.php?id_presupuesto=${id_presupuesto}`)
        .then(response => response.json())
        .then(data => {
            const tbody = document.getElementById("tablaTransacciones");
            tbody.innerHTML = "";
            data.forEach(transaccion => {
                const row = document.createElement("tr");
                row.innerHTML = `
                    <td>${transaccion.descripcion}</td>
                    <td>${transaccion.cantidad}</td>
                    <td>${transaccion.fecha}</td>
                `;
                tbody.appendChild(row);
            });
        });
}

// Función para mostrar el modal de agregar transacción
function mostrarModal(id) {
    document.getElementById(id).style.display = "block";
}

// Función para cerrar el modal
function cerrarModal(id) {
    document.getElementById(id).style.display = "none";
}

// Función para guardar una transacción
function guardarTransaccion() {
    const descripcion = document.getElementById("descripcion").value.trim();
    const monto = parseFloat(document.getElementById("monto").value);
    const fecha = document.getElementById("fecha").value;

    if (presupuestoSeleccionado && descripcion && !isNaN(monto) && fecha) {
        fetch(`${API_URL}/agregar_transaccion.php`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                id_presupuesto: presupuestoSeleccionado,
                descripcion: descripcion,
                cantidad: monto,
                tipo: 'Gasto', // Puedes cambiar el tipo según sea necesario
                fecha: fecha
            })
        })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                cargarTransacciones(presupuestoSeleccionado);
                cerrarModal("modalAgregar");
            } else {
                alert("Error al guardar la transacción.");
            }
        });
    } else {
        alert("Por favor, completa todos los campos.");
    }
}

// Función para eliminar una transacción
function eliminarTransaccion() {
    alert("Funcionalidad de eliminar transacción no implementada.");
}

// Función para editar una transacción
function editarTransaccion() {
    alert("Funcionalidad de editar transacción no implementada.");
}