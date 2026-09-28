document.getElementById('register-form').addEventListener('submit', function(event) {
    event.preventDefault();
    
    // Validar contraseñas
    const password = document.getElementById('password').value;
    const confirmPassword = document.getElementById('confirm-password').value;
    
    if (password !== confirmPassword) {
        document.getElementById('confirm-password-error').textContent = 'Las contraseñas no coinciden';
        return;
    }
    
    // Si todo está correcto, puedes enviar el formulario
    console.log('Formulario enviado correctamente');
});