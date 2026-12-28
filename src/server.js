// The local app: serves the editor, its API and a live preview of the site.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Store, UserError } from './store.js';
import { stagePhoto } from './photos.js';
import { renderSite, themeFile, THEME_FILES } from './site.js';
import { publish, publishStatus } from './publish.js';

const uiDir = path.join(import.meta.dirname, 'ui');
const MAX_UPLOAD = 100 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new UserError('That file is too large (100 MB is the limit).', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  let body;
  try {
    body = JSON.parse((await readBody(req, 5 * 1024 * 1024)).toString('utf8'));
  } catch (err) {
    if (err instanceof UserError) throw err;
  }
  if (!body || typeof body !== 'object') throw new UserError('The request could not be read.');
  return body;
}

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function sendFile(res, file) {
  if (!file || !fs.existsSync(file)) return send(res, 404, 'Not found', TYPES['.txt']);
  return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)]);
}

export function createApp(root) {
  const store = new Store(root);
  store.clearStaging();

  async function api(req, res, [resource, id]) {
    const action = `${req.method} ${resource}${id ? '/:id' : ''}`;
    switch (action) {
      case 'GET state':
        return send(res, 200, store.load());
      case 'PUT site':
        return send(res, 200, store.updateSite(await readJson(req)));
      case 'POST categories':
        return send(res, 201, store.createCategory(await readJson(req)));
      case 'PUT categories/:id':
        return send(res, 200, store.updateCategory(id, await readJson(req)));
      case 'DELETE categories/:id':
        store.deleteCategory(id);
        return send(res, 200, {});
      case 'POST photos':
        return send(res, 201, await stagePhoto(store, await readBody(req, MAX_UPLOAD)));
      case 'POST items':
        return send(res, 201, store.createItem(await readJson(req)));
      case 'PUT items/:id':
        return send(res, 200, store.updateItem(id, await readJson(req)));
      case 'DELETE items/:id':
        store.deleteItem(id);
        return send(res, 200, {});
      case 'GET publish':
        return send(res, 200, await publishStatus(root));
      case 'POST publish':
        return send(res, 200, await publish(root));
      default:
        return send(res, 404, { error: 'Not found' });
    }
  }

  function preview(res, rest) {
    const [folder, file] = rest;
    if (folder === 'photos') return photo(res, file);
    if (folder === 'assets') return sendFile(res, THEME_FILES.includes(file) && themeFile(file));
    const pages = renderSite(store.load());
    const html = pages.get([...rest.filter(Boolean), 'index.html'].join('/'));
    return html
      ? send(res, 200, html, TYPES['.html'])
      : send(res, 404, 'Not on the site. Albums appear once they have an item.', TYPES['.txt']);
  }

  function photo(res, file = '') {
    return sendFile(res, /^[\w-]+\.webp$/.test(file) && store.photoPath(file));
  }

  return http.createServer(async (req, res) => {
    try {
      // Only this computer's own editor may talk to the app: the host check stops
      // DNS rebinding, and the custom header stops other websites from posting here.
      const { port } = req.socket.address();
      if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) {
        return send(res, 403, { error: 'Forbidden' });
      }
      if (req.method !== 'GET' && req.headers['x-hobby-album'] !== '1') {
        return send(res, 403, { error: 'Forbidden' });
      }
      const { pathname } = new URL(req.url, 'http://localhost');
      const [first, ...rest] = pathname.slice(1).split('/');
      if (first === 'api') return await api(req, res, rest);
      if (first === 'preview') return preview(res, rest);
      if (first === 'photos') return photo(res, rest[0]);
      if (first === '') return sendFile(res, path.join(uiDir, 'index.html'));
      if (['app.js', 'app.css'].includes(first)) return sendFile(res, path.join(uiDir, first));
      if (first === 'icon.svg') return sendFile(res, themeFile(first));
      return send(res, 404, 'Not found', TYPES['.txt']);
    } catch (err) {
      if (!(err instanceof UserError)) console.error(err);
      if (!res.headersSent) send(res, err.status || 500, { error: err.message });
    }
  });
}

function openBrowser(url) {
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(command, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const port = Number(process.env.PORT) || 4321;
  const url = `http://localhost:${port}`;
  const server = createApp(path.join(import.meta.dirname, '..'));
  server.on('error', (err) => {
    if (err.code !== 'EADDRINUSE') throw err;
    console.error(`Port ${port} is in use. The app may already be open at ${url}.\nTo use another port: PORT=4400 npm start`);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Hobby Album is running at ${url}\nPress Ctrl+C to stop.`);
    if (!process.env.NO_OPEN) openBrowser(url);
  });
}
