<?php
include 'conexion.php';

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $id_presupuesto = $_GET['id_presupuesto'];

    // Obtener transacciones del presupuesto
    $sql = "SELECT * FROM transaccion WHERE id_presupuesto = $id_presupuesto";
    $result = $conn->query($sql);

    $transacciones = array();
    while ($row = $result->fetch_assoc()) {
        $transacciones[] = $row;
    }

    echo json_encode($transacciones);
}
?>