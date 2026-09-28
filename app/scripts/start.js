// Lanza Electron limpiando ELECTRON_RUN_AS_NODE (la terminal de VSCode lo activa y rompe la app)
const { spawn } = require('child_process');
const electron = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

spawn(electron, ['.'], { stdio: 'inherit', env, cwd: __dirname + '/..' })
    .on('close', (code) => process.exit(code ?? 0));
