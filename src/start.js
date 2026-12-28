// Entry point for `npm start`: runs the app and opens it in the browser.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createApp } from './server.js';

function openBrowser(url) {
  const [command, ...args] = {
    darwin: ['open', url],
    win32: ['rundll32', 'url.dll,FileProtocolHandler', url],
  }[process.platform] ?? ['xdg-open', url];
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

const port = Number(process.argv[2] || process.env.PORT) || 4321;
const url = `http://localhost:${port}`;
const server = createApp(path.join(import.meta.dirname, '..'));

server.on('error', (err) => {
  // Windows reports ports it has set aside for other software as EACCES.
  if (!['EADDRINUSE', 'EACCES'].includes(err.code)) throw err;
  console.error(`Port ${port} is not available. The app may already be open at ${url}.\nTo use another port: npm start ${port + 1}`);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Hobby Album is running at ${url}\nPress Ctrl+C to stop.`);
  if (!process.env.NO_OPEN) openBrowser(url);
});
