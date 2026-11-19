# EconoMind (app de escritorio)

Esta carpeta contiene la app activa de EconoMind, hecha con Electron y SQLite (sql.js).

La documentación completa (funciones, uso, datos, estructura y seguridad) está en el
[README principal](../README.md).

## Comandos

```bash
npm install     # solo la primera vez
npm start       # abre la app
npm run dist    # genera el instalador .exe en dist/
```

Los datos se guardan en `%APPDATA%\economind\economind.sqlite`, fuera de esta carpeta.
