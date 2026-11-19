# EconoMind (app de escritorio)

App local para controlar gastos: **Cuentas → Subcuentas → Presupuestos → Transacciones**.
No necesita internet, XAMPP ni MySQL: los datos se guardan en un archivo SQLite en tu PC.

## Funciones

- **Inicio**: saldo total, ingresos y gastos del mes (contra el mes pasado), presupuestos activos,
  próximos pagos y últimos movimientos.
- **Cuentas divididas en subcuentas**: cada subcuenta (Renta, Viaje…) lleva sus propios movimientos y
  saldo (saldo inicial + ingresos − gastos ± transferencias). Se ven como tarjetas, junto con
  "Toda la cuenta"; debajo, los presupuestos de la subcuenta elegida y sus movimientos.
- **Movimientos**: gastos, ingresos y transferencias de todas las cuentas en una sola lista agrupada por
  día, con búsqueda y filtros (cuenta/subcuenta, periodo, tipo, categoría, presupuesto).
- **+ Movimiento** (o la tecla **N**) desde cualquier pestaña: un solo formulario para gasto, ingreso o
  transferencia, que autocompleta la categoría y el monto de descripciones ya usadas. Clic en un
  movimiento para editarlo (también se puede cambiar de subcuenta); al eliminarlo se puede deshacer.
- **Presupuestos** por subcuenta y periodo: clic en uno para ver solo sus movimientos.
- **Cuadrar saldo** (opcional, desde cada subcuenta): si el saldo real de la cuenta (lo que dice el banco
  o lo que hay en la cartera) no coincide con el de la app, se escribe el total real y la diferencia se
  registra como un movimiento de ajuste en la subcuenta desde la que se cuadró.
- **Análisis**: gasto por categoría y ingresos vs. gastos de los últimos 12 meses, por periodo y cuenta.
- **Metas de ahorro** con aportes, retiros y cuánto apartar al mes para llegar a la fecha. Cada meta
  puede ser de una subcuenta (se agrupan por subcuenta) o general. Lo aportado a una meta con
  subcuenta queda apartado: el saldo real no cambia, pero en pantalla se muestra lo disponible
  (saldo − apartado) y, a un lado, cuánto hay apartado.
- **Recurrentes** (renta, sueldo, suscripciones): se registran solos cuando llega su fecha, incluso los
  atrasados si la app estuvo cerrada. Aviso de Windows con los pagos de los próximos 3 días.
- **Importar CSV** del banco: eliges qué columna es cada dato; se sugiere la categoría y se omiten
  las transacciones que ya estaban registradas.
- **Exportar CSV** para Excel y **Respaldar** con un botón.

## Uso

```bash
npm install     # solo la primera vez
npm start       # abre la app
npm run dist    # genera el instalador .exe en dist/
```

Los datos se guardan en `%APPDATA%\economind\economind.sqlite`
(el menú **⚙ → Abrir carpeta de datos** de la app abre esa carpeta).

- **Respaldar** guarda una copia de la base de datos donde elijas. Para restaurarla, cierra la app
  y copia ese archivo como `economind.sqlite` en la carpeta de datos.
- **Exportar CSV** guarda todas las transacciones (con cuenta, presupuesto y categoría) en un CSV que abre Excel.

## Estructura

- `src/main.js` — proceso principal de Electron (ventana + canales IPC).
- `src/db.js` — base de datos SQLite (sql.js): `cuenta`, `subcuenta`, `presupuesto`, `transaccion`, `transferencia`,
  `meta`, `aporte`, `recurrente`. Las columnas nuevas se agregan solas a bases de datos viejas.
- `src/fechas.js` — cálculo de fechas de los recurrentes. `src/csv.js` — leer y generar CSV.
- `src/preload.js` — expone `window.api` a la interfaz de forma segura.
- `src/renderer/` — interfaz: `comun.js` (utilidades, modal, confirmaciones, avisos, pestañas),
  `movimientos.js` (lista de movimientos y formulario de movimiento), `inicio.js`,
  `app.js` (cuentas, subcuentas, presupuestos y cuadrar saldo; arranca la app), `analisis.js`, `metas.js`,
  `recurrentes.js`, `importar.js`.
- `src/validar.js` — valida todo lo que llega de la interfaz antes de tocar la base de datos.
## Seguridad y datos

- La interfaz corre aislada (sandbox, sin Node, `contextIsolation`) y se sirve por `app://economind/`, no `file://`.
- CSP estricta: no se carga ni se conecta a nada externo. Navegación, ventanas nuevas y permisos (cámara, micrófono…) bloqueados.
- El proceso principal solo acepta IPC de la propia interfaz y valida cada dato (tipos, fechas, montos, largos).
- Guardado seguro: transacción SQL → archivo `.tmp` → renombrar. Al abrir se revisa la integridad
  y se deja un respaldo `economind.sqlite.bak` de la última versión buena.
- Una sola instancia a la vez (evita que dos ventanas se pisen los datos).
- El `.exe` se genera con *fuses* de Electron endurecidos (sin `RunAsNode`, integridad del asar, etc.).
- Mantener Electron actualizado: `npm outdated` y `npm audit` de vez en cuando.

La versión web original sigue en la carpeta de arriba, sin tocar; ver [`../IDEA_ORIGINAL.md`](../IDEA_ORIGINAL.md).
