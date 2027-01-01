import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { createApp } from '../src/server.js';
import { Store, slugify } from '../src/store.js';
import { buildSite } from '../src/site.js';
import { publishStatus } from '../src/publish.js';

async function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hobby-'));
  const server = createApp(root);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, headers = { 'x-hobby-album': '1' }) => {
    const res = await fetch(`${base}/api/${url}`, {
      method,
      headers,
      body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  return { root, base, call, store: new Store(root) };
}

const picture = () =>
  sharp({ create: { width: 3000, height: 1500, channels: 3, background: 'teal' } })
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();

const keyboards = {
  name: 'Mechanical Keyboards',
  fields: [
    { label: 'Description', type: 'paragraph' },
    { label: 'Switches', type: 'text' },
    { label: 'Shop', type: 'link' },
  ],
};

async function addItem(call, categoryId, extra = {}) {
  const { body: photo } = await call('POST', 'photos', await picture());
  const res = await call('POST', 'items', { categoryId, name: 'Board', photos: [photo], values: {}, ...extra });
  assert.equal(res.status, 201, res.body.error);
  return res.body;
}

test('slugs', () => {
  assert.equal(slugify('Café & Crème!', 'x'), 'cafe-creme');
  assert.equal(slugify('盆栽', 'album'), 'album');
});

test('photo goes from upload to built page, resized, upright and without metadata', async (t) => {
  const { root, call, store } = await setup(t);
  const { body: album } = await call('POST', 'categories', keyboards);
  const item = await addItem(call, album.id, {
    name: '<script>alert(1)</script>',
    values: { switches: 'Gateron "Oil" Kings', shop: 'example.com/kb', description: 'One\n\nTwo' },
  });
  const file = path.join(root, 'content/photos', `${item.photos[0].id}.webp`);
  const meta = await sharp(fs.readFileSync(file)).metadata();
  assert.deepEqual([meta.width, meta.height, meta.exif], [1000, 2000, undefined]);
  assert.deepEqual(fs.readdirSync(path.join(root, '.staging')), []);

  const out = path.join(root, 'dist');
  buildSite(store, out);
  const html = fs.readFileSync(path.join(out, album.slug, item.slug, 'index.html'), 'utf8');
  assert.ok(!html.includes('<script'));
  assert.match(html, /Gateron &#34;Oil&#34; Kings/);
  assert.match(html, /href="https:\/\/example.com\/kb"/);
  assert.match(html, /<p>One<\/p><p>Two<\/p>/);
  assert.ok(fs.existsSync(path.join(out, 'photos', path.basename(file))));
});

test('renaming a field keeps its values and removing one hides it', async (t) => {
  const { root, base, call, store } = await setup(t);
  const { body: album } = await call('POST', 'categories', keyboards);
  const item = await addItem(call, album.id, { values: { switches: 'Boba U4', description: 'Hidden' } });
  const fields = [{ ...album.fields[1], label: 'Switch type' }, { label: 'Switches', type: 'text' }];
  const { body: changed } = await call('PUT', `categories/${album.id}`, { name: 'Boards', fields });
  assert.equal(changed.slug, album.slug);
  assert.deepEqual(changed.fields.map((f) => f.id), ['switches', 'switches-2']);
  const html = await (await fetch(`${base}/preview/${album.slug}/${item.slug}/`)).text();
  assert.match(html, /<dt>Switch type<\/dt><dd>Boba U4/);
  assert.ok(!html.includes('Hidden'));
  assert.equal(store.load().items[0].values.description, 'Hidden');
});

test('names that Windows reserves for devices still get a usable address', async (t) => {
  const { root, call, store } = await setup(t);
  const { body: album } = await call('POST', 'categories', { name: 'AUX', fields: [] });
  const item = await addItem(call, album.id, { name: 'Con' });
  assert.deepEqual([album.slug, item.slug], ['aux-album', 'con-item']);
  buildSite(store, path.join(root, 'dist'));
  assert.ok(fs.existsSync(path.join(root, 'dist/aux-album/con-item/index.html')));
});

test('a folder inside another repository is not treated as connected', async (t) => {
  const { root } = await setup(t);
  execFileSync('git', ['init', '-q', root]);
  const inner = path.join(root, 'inner');
  fs.mkdirSync(inner);
  assert.deepEqual(await publishStatus(inner), { ready: false, reason: 'no-repo' });
  assert.deepEqual(await publishStatus(root), { ready: false, reason: 'no-remote' });
});

test('bad input is refused with a message', async (t) => {
  const { call } = await setup(t);
  const { body: album } = await call('POST', 'categories', keyboards);
  const { body: photo } = await call('POST', 'photos', await picture());
  const attempt = (extra) => call('POST', 'items', { categoryId: album.id, name: 'A', photos: [photo], ...extra });
  assert.equal((await attempt({ photos: [] })).status, 400);
  assert.equal((await attempt({ name: ' ' })).status, 400);
  assert.equal((await attempt({ photos: [{ id: '../../etc/passwd' }] })).status, 400);
  assert.equal((await attempt({ values: { shop: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await call('POST', 'photos', Buffer.from('not a picture'))).status, 400);
  assert.equal((await attempt({})).status, 201);
  assert.equal((await attempt({})).status, 400, 'a photo belongs to one item only');
});

test('deleting removes photo files', async (t) => {
  const { root, call } = await setup(t);
  const { body: album } = await call('POST', 'categories', keyboards);
  const first = await addItem(call, album.id);
  await addItem(call, album.id);
  const count = () => fs.readdirSync(path.join(root, 'content/photos')).length;
  assert.equal(count(), 4);
  await call('DELETE', `items/${first.id}`);
  assert.equal(count(), 2);
  await call('DELETE', `categories/${album.id}`);
  assert.equal(count(), 0);
});

test('other websites cannot use the app', async (t) => {
  const { base, call } = await setup(t);
  assert.equal((await call('POST', 'categories', keyboards, {})).status, 403);
  const status = await new Promise((done) =>
    http.get(`${base}/api/state`, { headers: { host: 'evil.example' } }, (res) => done(res.resume().statusCode)),
  );
  assert.equal(status, 403);
});

test('publish commits only content and pushes it', async (t) => {
  const { root, call } = await setup(t);
  assert.deepEqual((await call('GET', 'publish')).body, { ready: false, reason: 'no-repo' });
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'hobby-remote-'));
  t.after(() => fs.rmSync(remote, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('config', 'commit.gpgsign', 'false');
  assert.equal((await call('GET', 'publish')).body.reason, 'no-remote');
  git('remote', 'add', 'origin', remote);
  fs.mkdirSync(path.join(root, '.git/hooks'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.git/hooks/pre-push'),
    '#!/bin/sh\ngit config http.postBuffer > .git/post-buffer\n',
    { mode: 0o755 },
  );

  await call('POST', 'categories', keyboards);
  fs.writeFileSync(path.join(root, 'private.txt'), 'x');
  const first = await call('POST', 'publish');
  assert.deepEqual(first, { status: 200, body: { ready: true, pending: false } });
  const limit = fs.readFileSync(path.join(root, '.git/post-buffer'), 'utf8').trim();
  assert.equal(limit, '157286400', 'photo uploads need more than the 1 MB default');
  const files = execFileSync('git', ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });
  assert.equal(files.trim(), 'content/data.json');

  await call('PUT', 'site', { title: 'New' });
  assert.equal((await call('GET', 'publish')).body.pending, true);
  git('remote', 'set-url', 'origin', '/nowhere');
  const failed = await call('POST', 'publish');
  assert.equal(failed.status, 502);
  assert.equal((await call('GET', 'publish')).body.pending, true, 'an unpushed commit still counts');
  git('remote', 'set-url', 'origin', remote);
  assert.equal((await call('POST', 'publish')).body.pending, false);
});
