<?php
include 'conexion.php';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $data = json_decode(file_get_contents('php://input'), true);

    $id_presupuesto = $data['id_presupuesto'];
    $descripcion = $data['descripcion'];
    $cantidad = $data['cantidad'];
    $tipo = $data['tipo'];
    $fecha = $data['fecha'];

    // Insertar la transacción
    $sql = "INSERT INTO transaccion (id_presupuesto, descripcion, cantidad, tipo, fecha) 
            VALUES ($id_presupuesto, '$descripcion', $cantidad, '$tipo', '$fecha')";

    if ($conn->query($sql)) {
        echo json_encode(["success" => true]);
    } else {
        echo json_encode(["success" => false, "error" => $conn->error]);
    }
}
?>