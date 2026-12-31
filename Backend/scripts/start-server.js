import { spawn } from 'node:child_process';

const [major, minor] = process.versions.node.split('.').map(Number);
const supportsSystemCa = major > 24 || (major === 24 && minor >= 6) || (major === 22 && minor >= 19);
const nodeArgs = supportsSystemCa ? ['--use-system-ca'] : [];

if (!supportsSystemCa) {
  console.warn('This Node.js version cannot load the Windows system CA store; remote Auth TLS may fail.');
}

const server = spawn(process.execPath, [...nodeArgs, 'server.js'], {
  stdio: 'inherit',
  windowsHide: true,
});

server.on('error', error => {
  console.error('Unable to start the API server:', error.message);
  process.exitCode = 1;
});

server.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.kill(signal));
}
