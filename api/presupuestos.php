<?php
include 'conexion.php';

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $id_cuenta = $_GET['id_cuenta'];

    // Obtener presupuestos de la cuenta
    $sql = "SELECT * FROM presupuesto WHERE id_cuenta = $id_cuenta";
    $result = $conn->query($sql);

    $presupuestos = array();
    while ($row = $result->fetch_assoc()) {
        $presupuestos[] = $row;
    }

    echo json_encode($presupuestos);
}
?>