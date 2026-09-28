# EconoMind — idea original (versión web)

> Este archivo documenta cómo era EconoMind antes de pasar a app de escritorio.
> Los archivos de la versión web se dejaron **tal cual, sin modificar**, como vestigio.
> La app activa ahora vive en la carpeta [`app/`](app/).

## La idea

EconoMind es una herramienta para **llevar un mejor control de los gastos personales**:

- **Control de gastos**: registrar cada gasto (e ingreso) con descripción, monto y fecha.
- **Separación de gastos**: organizar el dinero en *cuentas* (bancaria, efectivo, etc.) y,
  dentro de cada cuenta, en *presupuestos* con un límite y un periodo (fecha de inicio/fin).
- **Metas de ahorro / análisis**: ver cuánto se ha gastado respecto al límite de cada presupuesto.

Jerarquía de datos: **Usuario → Cuentas → Presupuestos → Transacciones**.

## Cómo estaba hecha (web)

| Archivo | Qué era |
|---|---|
| `index.html`, `script.js`, `css/inicio.css` | Landing page: presentación, características, contacto y footer. |
| `inicio_sesion.html`, `login.js`, `css/login.css` | Formulario de inicio de sesión (solo validaba en el navegador, nunca se conectó al servidor). |
| `registro.html`, `registro.js`, `css/registro.css` | Formulario de registro (solo validaba que las contraseñas coincidieran). |
| `economind.html`, `economind.js`, `css/economind.css` | La app en sí: seleccionar cuenta → presupuesto → ver/agregar transacciones. |
| `api/*.php` | API en PHP que hablaba con MySQL (`localhost`, BD `economind`, usuario `root`). Pensada para XAMPP. |
| `tailwind.config.js` | Configuración de Tailwind (no se llegó a usar en las páginas). |

Tablas MySQL que usaba: `usuario`, `cuenta`, `presupuesto`, `transaccion`.
El usuario estaba fijo en el código (`ID_USUARIO = 1`); eliminar y editar transacciones no estaban implementados.

## Si algún día se quiere revivir la parte web / multiusuario

- El login y registro necesitaban conectarse a un endpoint real (no existe `api/login.php` ni `api/registro.php`).
- Las consultas PHP concatenaban valores directamente en el SQL: habría que usar *prepared statements*
  para evitar inyección SQL, y guardar contraseñas con `password_hash()`.
- La app de escritorio usa el mismo modelo de datos (sin la tabla `usuario`), así que la lógica es trasladable.
