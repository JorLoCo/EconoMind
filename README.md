# EconoMind

App de escritorio para Windows para llevar el control de tus finanzas personales: cuentas, gastos,
presupuestos, metas de ahorro y pagos recurrentes.

Funciona **sin internet y sin servidor**. Todos los datos se guardan en un archivo SQLite en tu
computadora y nunca salen de ella.

```
Cuentas → Subcuentas → Presupuestos → Movimientos
```

![Pantalla de Inicio de EconoMind](docs/capturas/inicio.png)

> Las capturas usan datos de demostración inventados.

## Contenido

- [Funciones](#funciones)
- [Instalación y uso](#instalación-y-uso)
- [Tus datos y respaldos](#tus-datos-y-respaldos)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Seguridad](#seguridad)
- [Historia del proyecto](#historia-del-proyecto)

## Funciones

### Inicio
Lo primero que ves al abrir la app: el saldo total de todas tus cuentas, los ingresos, los gastos y
el balance del mes (comparados con el mes pasado), los presupuestos que se están acabando, los
próximos pagos y los últimos movimientos. Cada elemento lleva a su detalle.

### Cuentas y subcuentas
- Cada cuenta (banco, efectivo, tarjeta…) puede dividirse en **subcuentas** para separar el dinero
  según su uso: renta, viaje, emergencias…
- Cada subcuenta tiene sus propios movimientos y su saldo:
  `saldo inicial + ingresos − gastos ± transferencias`.
- Las subcuentas se ven como tarjetas, junto con **Toda la cuenta**, que muestra en grande el total
  real de la cuenta, el mismo que te dice el banco.
- **Transferencias** entre subcuentas y entre cuentas. Pasar dinero de una subcuenta a otra de la
  misma cuenta no cambia el total de la cuenta.
- **Cuadrar saldo:** si el saldo de la app no coincide con el del banco (por ejemplo, por un gasto
  que no registraste), escribes el total real y la diferencia se registra como un movimiento de
  ajuste.

![Cuenta dividida en subcuentas, con sus presupuestos](docs/capturas/cuentas.png)

### Movimientos
- Gastos, ingresos y transferencias de todas las cuentas en una sola lista agrupada por día.
- Búsqueda y filtros por cuenta o subcuenta, periodo, tipo, categoría y presupuesto.
- **+ Movimiento** (o la tecla **N**) desde cualquier pestaña abre un solo formulario para gasto,
  ingreso o transferencia. Autocompleta la categoría y el monto a partir de descripciones que ya
  usaste.
- Haz clic en un movimiento para editarlo o cambiarlo de subcuenta. Si eliminas uno por error,
  puedes deshacerlo.

![Lista de movimientos agrupada por día](docs/capturas/movimientos.png)

### Presupuestos
Límites de gasto por subcuenta y periodo, con una barra de avance. Haz clic en un presupuesto para
ver solo sus movimientos.

### Metas de ahorro
- Metas con objetivo, fecha límite, aportes y retiros. La app calcula cuánto apartar al mes para
  llegar a tiempo.
- Una meta puede pertenecer a una subcuenta o ser general.
- Lo que aportas a una meta de una subcuenta **no sale de la cuenta**: el dinero sigue ahí, pero deja
  de contar como disponible en esa subcuenta. Así no lo gastas ni lo transfieres por accidente.
- Las subcuentas con metas muestran el desglose:

  ```
  Total         $2,000.00   ← lo que hay en la subcuenta
  En metas       −$500.00   ← lo guardado en sus metas
  Disponible    $1,500.00   ← lo que puedes usar
  ```

- Los saldos de las cuentas enteras y los totales siempre muestran el dinero real, que incluye lo
  de las metas, para que coincidan con el banco.

![Metas de ahorro agrupadas por subcuenta](docs/capturas/metas.png)

### Recurrentes
Renta, sueldo, suscripciones… Se registran solos cuando llega su fecha, incluso los atrasados si la
app estuvo cerrada. Windows te avisa de los pagos de los próximos 3 días.

![Movimientos recurrentes y próximos pagos](docs/capturas/recurrentes.png)

### Análisis
Gasto por categoría, e ingresos contra gastos de los últimos 12 meses, filtrados por periodo y
cuenta.

![Gasto por categoría e ingresos y gastos por mes](docs/capturas/analisis.png)

### Asistente
Responde preguntas sobre tus finanzas con un modelo de IA que corre en tu computadora, por medio de
[LM Studio](https://lmstudio.ai). Es opcional: el resto de la app funciona sin él.

- Busca movimientos, compara periodos, resume el mes, revisa saldos y metas, estima con cuánto
  terminarás el mes, simula recortes de gasto y sugiere categorías.
- Solo consulta tus datos, nunca los cambia. Debajo de cada respuesta puedes ver los datos que
  consultó.
- El botón **Explícame esto** de Análisis le pide explicar el periodo y la cuenta que estás viendo.
- Solo acepta servidores en tu misma computadora.

**Para usarlo:**
1. Instala LM Studio y descarga un modelo que sepa usar herramientas, como Qwen 3.5.
2. En LM Studio, enciende el servidor local (pestaña **Developer → Start server**).
3. En la pestaña **Asistente** de EconoMind, pulsa **Modelo** y elige el que descargaste.

### Importar y exportar
- **Importar CSV** del banco: eliges qué columna corresponde a cada dato, la app sugiere la
  categoría y omite los movimientos que ya estaban registrados.
- **Exportar CSV** con todos los movimientos, listo para abrir en Excel. Cada transferencia ocupa dos
  filas: lo que sale de una cuenta y lo que entra en la otra.

### Apariencia
Clara, oscura o la de Windows, desde el menú de ajustes. El zoom se cambia con Ctrl y +, − o 0.

Iconos de [Phosphor Icons](https://phosphoricons.com) (licencia MIT).

## Instalación y uso

**Requisitos:** Windows y [Node.js](https://nodejs.org/) 22.12 o superior. Para el asistente,
también LM Studio (opcional).

```bash
cd app
npm install     # solo la primera vez: instala Electron y las dependencias
npm start       # abre la app
npm run dist    # genera el instalador .exe en app/dist/
```

> Usa `npm start` y no `electron .` directamente: el script de arranque limpia la variable
> `ELECTRON_RUN_AS_NODE`, que la terminal de VS Code activa y que impide abrir la app.

## Tus datos y respaldos

- La base de datos está en `%APPDATA%\economind\economind.sqlite`, **fuera de la carpeta del
  proyecto**, así que nunca se sube al repositorio. El menú **⚙ → Abrir carpeta de datos** abre esa
  carpeta.
- **Respaldar** (menú ⚙) guarda una copia de la base de datos donde elijas.
- La conversación con el asistente se guarda en esa misma carpeta, en `asistente-conversacion.json`.
  **Respaldar** no la incluye.
- **Para restaurar un respaldo:** cierra la app y copia el archivo en la carpeta de datos con el
  nombre `economind.sqlite`.
- Cada vez que se abre, la app revisa la integridad de la base de datos y guarda una copia de la
  última versión buena en `economind.sqlite.bak`.
- El [.gitignore](.gitignore) excluye bases de datos, respaldos, archivos de bancos (`.csv`,
  `.xlsx`, `.pdf`…) y credenciales, para que no se suban por accidente.

## Estructura del proyecto

```
EconoMind/
├── app/                      ← la app de escritorio (Electron)
│   ├── scripts/start.js      arranque de Electron con el entorno limpio
│   ├── src/
│   │   ├── main.js           proceso principal: ventana, menú, avisos y canales IPC
│   │   ├── preload.js        expone window.api a la interfaz de forma segura
│   │   ├── db.js             base de datos SQLite (sql.js) y toda la lógica de saldos
│   │   ├── validar.js        valida todo lo que llega de la interfaz
│   │   ├── fechas.js         cálculo de fechas de los recurrentes
│   │   ├── asistente.js      consultas del asistente y conexión con LM Studio
│   │   ├── csv.js            leer y generar CSV
│   │   └── renderer/         interfaz
│   │       ├── index.html, styles.css
│   │       ├── comun.js      utilidades, ventanas modales, avisos y pestañas
│   │       ├── iconos.js     iconos de Phosphor
│   │       ├── asistente.js  chat del asistente
│   │       ├── app.js        cuentas, subcuentas, presupuestos y cuadrar saldo; arranca la app
│   │       ├── inicio.js, movimientos.js, analisis.js
│   │       └── metas.js, recurrentes.js, importar.js
│   └── package.json
├── docs/capturas/            capturas de pantalla del README (con datos de demostración)
├── IDEA_ORIGINAL.md          cómo era la versión web original
└── index.html, api/, css/…   versión web original (sin uso, se conserva como referencia)
```

**Tablas de la base de datos:** `cuenta`, `subcuenta`, `presupuesto`, `transaccion`,
`transferencia`, `meta`, `aporte` y `recurrente`. Cuando una versión nueva agrega columnas o tablas,
las bases de datos antiguas se actualizan solas al abrirlas, sin perder datos.

## Seguridad

- La interfaz corre aislada: sandbox, sin acceso a Node y con `contextIsolation`. Se sirve desde
  `app://economind/`, no desde `file://`.
- Política de seguridad de contenido (CSP) estricta: la app no carga nada externo ni se conecta a
  internet. La navegación, las ventanas nuevas y los permisos (cámara, micrófono…) están bloqueados.
- El proceso principal solo acepta mensajes de la propia interfaz y valida cada dato: tipos,
  fechas, montos y longitudes.
- Guardado seguro: transacción SQL → archivo `.tmp` → renombrar, para no dejar la base a medias si
  algo falla.
- Solo puede haber una ventana de la app abierta a la vez, para que dos ventanas no se pisen los
  datos.
- El `.exe` se genera con los *fuses* de Electron endurecidos (sin `RunAsNode`, con verificación
  de integridad del asar, etc.).
- Conviene revisar de vez en cuando las dependencias con `npm outdated` y `npm audit`.

## Historia del proyecto

EconoMind empezó como una página web con PHP y MySQL pensada para XAMPP. Después se rehízo como app
de escritorio local, que es la versión activa, en [`app/`](app/). Los archivos de la versión web
siguen en la raíz como referencia; en [IDEA_ORIGINAL.md](IDEA_ORIGINAL.md) se
explica cómo funcionaban.
