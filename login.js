document.getElementById('login-form').addEventListener('submit', function(event) {
    event.preventDefault();
    
    let isValid = true;
    const email = document.getElementById('email');
    const password = document.getElementById('password');
    const emailError = document.getElementById('email-error');
    const passwordError = document.getElementById('password-error');
    
    // Validar email (debe contener @)
    if (!email.value.includes('@')) {
        emailError.style.display = 'block';
        email.style.borderColor = 'var(--error-color)';
        isValid = false;
    } else {
        emailError.style.display = 'none';
        email.style.borderColor = 'var(--primary-neon)';
    }
    
    // Validar contraseña (no debe estar vacía)
    if (password.value.trim() === '') {
        passwordError.style.display = 'block';
        password.style.borderColor = 'var(--error-color)';
        isValid = false;
    } else {
        passwordError.style.display = 'none';
        password.style.borderColor = 'var(--primary-neon)';
    }
    
    // Si todo es válido, se podría enviar el formulario
    if (isValid) {
        console.log('Formulario enviado correctamente');
        // Aquí iría el código para enviar los datos al servidor
    }
});