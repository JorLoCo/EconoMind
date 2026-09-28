<?php
include 'conexion.php';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $data = json_decode(file_get_contents('php://input'), true);

    $id_cuenta = $data['id_cuenta'];
    $nombre = $data['nombre'];
    $cantidad_limite = $data['cantidad_limite'];
    $fecha_inicio = $data['fecha_inicio'];
    $fecha_final = $data['fecha_final'];

    // Insertar el presupuesto
    $sql = "INSERT INTO presupuesto (id_cuenta, nombre, cantidad_limite, fecha_inicio, fecha_final) 
            VALUES ($id_cuenta, '$nombre', $cantidad_limite, '$fecha_inicio', '$fecha_final')";

    if ($conn->query($sql)) {
        echo json_encode(["success" => true]);
    } else {
        echo json_encode(["success" => false, "error" => $conn->error]);
    }
}
?>