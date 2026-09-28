<?php
include 'conexion.php';

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $id_usuario = $_GET['id_usuario'];

    // Obtener cuentas del usuario
    $sql = "SELECT * FROM cuenta WHERE id_usuario = $id_usuario";
    $result = $conn->query($sql);

    $cuentas = array();
    while ($row = $result->fetch_assoc()) {
        $cuentas[] = $row;
    }

    echo json_encode($cuentas);
}
?>