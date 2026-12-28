// Renders the public site. No dependencies, so Cloudflare can build it quickly.
import fs from 'node:fs';
import path from 'node:path';
import { photoFiles } from './store.js';

const themeDir = path.join(import.meta.dirname, 'theme');

const esc = (text) =>
  String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const paragraphs = (text) =>
  text
    .split(/\n\s*\n/)
    .map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('');

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function image(photo, up, { alt, sizes, eager }) {
  const [full, thumb] = photoFiles(photo.id);
  const thumbWidth = Math.round(photo.width * Math.min(1, 800 / Math.max(photo.width, photo.height)));
  return `<img src="${up}photos/${full}" srcset="${up}photos/${thumb} ${thumbWidth}w, ${up}photos/${full} ${photo.width}w" sizes="${sizes}" width="${photo.width}" height="${photo.height}" alt="${esc(alt)}"${eager ? '' : ' loading="lazy"'}>`;
}

function fieldValue(field, value) {
  if (field.type === 'link') {
    if (!/^https?:\/\//i.test(value)) return esc(value);
    const label = value.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
    return `<a href="${esc(value)}" rel="noopener">${esc(label)}</a>`;
  }
  return field.type === 'paragraph' ? paragraphs(value) : esc(value);
}

function page({ site, title, description, up, pagePath, photo, header, body }) {
  const social =
    site.url && photo
      ? `\n<meta property="og:image" content="${esc(`${site.url}/photos/${photoFiles(photo.id)[0]}`)}">`
      : '';
  const canonical = site.url ? `\n<link rel="canonical" href="${esc(`${site.url}/${pagePath}`)}">` : '';
  const summary = description ? description.replace(/\s+/g, ' ').slice(0, 200) : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(summary)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(summary)}">${social}${canonical}
<link rel="icon" href="${up}assets/icon.svg">
<link rel="stylesheet" href="${up}assets/style.css">
</head>
<body>
<header class="mat"><div class="wrap">${header}</div></header>
<main class="wrap">${body}</main>
</body>
</html>
`;
}

const tile = ({ href, photo, name, detail, up }) => `<li><a class="tile" href="${href}">
<span class="frame">${image(photo, up, { alt: '', sizes: '(min-width: 1100px) 350px, (min-width: 700px) 45vw, 92vw' })}</span>
<span class="name">${esc(name)}</span>${detail ? `\n<span class="detail">${esc(detail)}</span>` : ''}
</a></li>`;

/** Returns a Map of site path -> HTML. */
export function renderSite({ site, categories, items }) {
  const pages = new Map();
  const newestFirst = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const albums = categories
    .map((category) => ({ category, items: newestFirst.filter((i) => i.categoryId === category.id) }))
    .filter((album) => album.items.length);

  pages.set(
    'index.html',
    page({
      site,
      title: site.title,
      description: site.intro,
      up: './',
      pagePath: '',
      photo: albums[0]?.items[0].photos[0],
      header: `<h1>${esc(site.title)}</h1>${site.intro ? `<div class="intro">${paragraphs(site.intro)}</div>` : ''}`,
      body: albums.length
        ? `<ul class="tiles">${albums
            .map(({ category, items: list }) =>
              tile({
                href: `${category.slug}/`,
                photo: list[0].photos[0],
                name: category.name,
                detail: plural(list.length, 'item'),
                up: './',
              }),
            )
            .join('')}</ul>`
        : '<p class="empty">Nothing here yet.</p>',
    }),
  );

  for (const { category, items: list } of albums) {
    const firstText = category.fields.find((f) => f.type === 'text');
    pages.set(
      `${category.slug}/index.html`,
      page({
        site,
        title: `${category.name} – ${site.title}`,
        description: category.description,
        up: '../',
        pagePath: `${category.slug}/`,
        photo: list[0].photos[0],
        header: `<nav><a href="../">${esc(site.title)}</a></nav><h1>${esc(category.name)}</h1>${category.description ? `<div class="intro">${paragraphs(category.description)}</div>` : ''}`,
        body: `<ul class="tiles">${list
          .map((item) =>
            tile({
              href: `${item.slug}/`,
              photo: item.photos[0],
              name: item.name,
              detail: firstText && item.values[firstText.id],
              up: '../',
            }),
          )
          .join('')}</ul>`,
      }),
    );

    for (const item of list) {
      const filled = category.fields.filter((f) => item.values[f.id]);
      const lead = filled.find((f) => f.type === 'paragraph');
      const facts = filled
        .map((f) => `<div><dt>${esc(f.label)}</dt><dd>${fieldValue(f, item.values[f.id])}</dd></div>`)
        .join('');
      const photos = item.photos
        .map(
          (photo, i) =>
            `<figure>${image(photo, '../../', {
              alt: photo.caption || (i ? `${item.name}, photo ${i + 1}` : item.name),
              sizes: '(min-width: 1100px) 700px, 92vw',
              eager: i === 0,
            })}${photo.caption ? `<figcaption>${esc(photo.caption)}</figcaption>` : ''}</figure>`,
        )
        .join('');
      pages.set(
        `${category.slug}/${item.slug}/index.html`,
        page({
          site,
          title: `${item.name} – ${category.name}`,
          description: lead ? item.values[lead.id] : '',
          up: '../../',
          pagePath: `${category.slug}/${item.slug}/`,
          photo: item.photos[0],
          header: `<nav><a href="../../">${esc(site.title)}</a> <span aria-hidden="true">/</span> <a href="../">${esc(category.name)}</a></nav><h1>${esc(item.name)}</h1>`,
          body: `<article class="item${facts ? '' : ' bare'}"><div class="photos">${photos}</div>${facts ? `<dl>${facts}</dl>` : ''}</article>`,
        }),
      );
    }
  }

  // Served for unknown paths at any depth, so its links start from the root.
  pages.set(
    '404.html',
    page({
      site,
      title: `Page not found – ${site.title}`,
      description: '',
      up: '/',
      pagePath: '404',
      header: `<nav><a href="/">${esc(site.title)}</a></nav><h1>Page not found</h1>`,
      body: '<p class="empty">This page may have been removed. <a href="/">See all albums</a></p>',
    }),
  );
  return pages;
}

export const themeFile = (name) => path.join(themeDir, name);
export const THEME_FILES = ['style.css', 'icon.svg', 'bricolage.woff2', 'bricolage-LICENSE.txt'];

export function buildSite(store, outDir) {
  const data = store.load();
  const pages = renderSite(data);
  const photos = data.items.flatMap((i) => i.photos).flatMap((p) => photoFiles(p.id));
  const missing = photos.filter((f) => !fs.existsSync(path.join(store.photoDir, f)));
  if (missing.length) throw new Error(`Missing from content/photos: ${missing.join(', ')}`);

  fs.rmSync(outDir, { recursive: true, force: true, maxRetries: 5 });
  for (const dir of ['photos', 'assets']) fs.mkdirSync(path.join(outDir, dir), { recursive: true });
  for (const [file, html] of pages) {
    const target = path.join(outDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, html);
  }
  for (const file of photos) {
    fs.copyFileSync(path.join(store.photoDir, file), path.join(outDir, 'photos', file));
  }
  for (const file of THEME_FILES) fs.copyFileSync(themeFile(file), path.join(outDir, 'assets', file));
  // A photo's file name never gets reused, so browsers may keep it forever.
  fs.writeFileSync(
    path.join(outDir, '_headers'),
    '/photos/*\n  Cache-Control: public, max-age=31536000, immutable\n',
  );
  return pages.size;
}
