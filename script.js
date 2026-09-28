document.addEventListener("DOMContentLoaded", () => {
    const form = document.getElementById("login-form")
    const emailInput = document.getElementById("email")
    const emailError = document.getElementById("email-error")
  
    form.addEventListener("submit", (e) => {
      e.preventDefault()
      if (validateEmail(emailInput.value)) {
        emailError.textContent = ""
        console.log("Formulario enviado")
        // Aquí iría la lógica para enviar el formulario
      } else {
        emailError.textContent = "Por favor, ingrese un correo electrónico válido"
      }
    })
  
    function validateEmail(email) {
      const re = /\S+@\S+\.\S+/
      return re.test(email)
    }
  })
  
  document.addEventListener("DOMContentLoaded", () => {
    // Navegación móvil
    const navToggle = document.getElementById("navToggle")
    const navLinks = document.getElementById("navLinks")
  
    navToggle.addEventListener("click", () => {
      navLinks.classList.toggle("active")
    })
  
    // Cerrar menú al hacer clic en un enlace
    const links = document.querySelectorAll(".nav-links a")
    links.forEach((link) => {
      link.addEventListener("click", () => {
        navLinks.classList.remove("active")
      })
    })
  
    // Scroll suave para los enlaces de navegación
    document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
      anchor.addEventListener("click", function (e) {
        e.preventDefault()
        const targetId = this.getAttribute("href")
        if (targetId === "#") return
  
        const target = document.querySelector(targetId)
        if (target) {
          const navbarHeight = document.querySelector(".navbar").offsetHeight
          const targetPosition = target.getBoundingClientRect().top + window.pageYOffset
          window.scrollTo({
            top: targetPosition - navbarHeight,
            behavior: "smooth",
          })
        }
      })
    })
  })
  
    