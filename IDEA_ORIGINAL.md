# EconoMind — idea original (versión web)

> Este archivo documenta cómo era EconoMind antes de pasar a app de escritorio.
> Los archivos de la versión web se conservan como referencia.
> La app activa ahora vive en la carpeta [`app/`](app/).
> La versión web nació como proyecto escolar en equipo: el código y el diseño fueron míos, y la parte documental se trabajó en conjunto.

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

Tablas MySQL que usaba: `usuario`, `cuenta`, `presupuesto`, `transaccion`.
El usuario estaba fijo en el código (`ID_USUARIO = 1`); eliminar y editar transacciones no estaban implementados.

## Limitaciones de la versión web

- El inicio de sesión y el registro no se conectaban a un servidor: no existían `api/login.php` ni
  `api/registro.php`.
- Las consultas PHP concatenaban valores directamente en el SQL, lo que permite inyección SQL. No es
  segura para publicarla en un servidor.
