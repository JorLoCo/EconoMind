<?php
include 'conexion.php';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $data = json_decode(file_get_contents('php://input'), true);

    $id_usuario = $data['id_usuario'];
    $nombre = $data['nombre'];
    $tipo = $data['tipo'];

    // Insertar la cuenta
    $sql = "INSERT INTO cuenta (id_usuario, nombre, tipo) 
            VALUES ($id_usuario, '$nombre', '$tipo')";

    if ($conn->query($sql)) {
        echo json_encode(["success" => true]);
    } else {
        echo json_encode(["success" => false, "error" => $conn->error]);
    }
}
?>