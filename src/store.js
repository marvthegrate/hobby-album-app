// Reads and writes everything the site is made from: content/data.json and content/photos/.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const FIELD_TYPES = ['text', 'paragraph', 'link'];
// Paths the generated site uses itself, so no album may claim them.
const RESERVED_SLUGS = ['photos', 'assets', '404'];
// Windows can't create folders with these names, and the site has a folder per slug.
const WINDOWS_NAMES = /^(con|prn|aux|nul|com\d|lpt\d)$/;
const PHOTO_ID = /^[0-9a-f-]{36}$/;

export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const photoFiles = (id) => [`${id}.webp`, `${id}-thumb.webp`];

export function slugify(name, fallback) {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || fallback;
}

function uniqueSlug(name, fallback, taken) {
  let base = slugify(name, fallback);
  if (WINDOWS_NAMES.test(base)) base = `${base}-${fallback}`;
  let slug = base;
  for (let n = 2; taken.includes(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/** Moves a file. On Windows a virus scanner or indexer can hold a new file open for a moment. */
function moveFile(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      return fs.renameSync(from, to);
    } catch (err) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(err.code) || attempt === 8) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 25);
    }
  }
}

const RETRY = { force: true, maxRetries: 5 };

const str = (value) => (typeof value === 'string' ? value.trim() : '');

function required(value, what) {
  const text = str(value);
  if (!text) throw new UserError(`${what} is required.`);
  return text;
}

function cleanUrl(value, what) {
  const text = str(value);
  if (!text) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw new UserError(`${what} doesn't look like a web address.`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new UserError(`${what} must start with http:// or https://.`);
  }
  return url.href;
}

export class Store {
  constructor(root) {
    this.root = root;
    this.dataFile = path.join(root, 'content', 'data.json');
    this.photoDir = path.join(root, 'content', 'photos');
    // Uploads wait here until the item they belong to is saved.
    this.stagingDir = path.join(root, '.staging');
  }

  load() {
    let raw;
    try {
      raw = fs.readFileSync(this.dataFile, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      return { site: { title: 'My Hobbies', intro: '', url: '' }, categories: [], items: [] };
    }
    try {
      return JSON.parse(raw);
    } catch (err) {
      throw new UserError(`content/data.json is not valid JSON: ${err.message}`, 500);
    }
  }

  save(data) {
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
    const temp = `${this.dataFile}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`);
    moveFile(temp, this.dataFile);
  }

  clearStaging() {
    fs.rmSync(this.stagingDir, { recursive: true, ...RETRY });
  }

  photoPath(file) {
    return [this.photoDir, this.stagingDir]
      .map((dir) => path.join(dir, file))
      .find((candidate) => fs.existsSync(candidate));
  }

  updateSite(input) {
    const data = this.load();
    data.site = {
      title: required(input.title, 'Site title'),
      intro: str(input.intro),
      url: cleanUrl(input.url, 'Site address').replace(/\/+$/, ''),
    };
    this.save(data);
    return data.site;
  }

  #cleanFields(fields, existing = []) {
    if (!Array.isArray(fields)) throw new UserError('Fields are missing.');
    const known = new Set(existing.map((f) => f.id));
    const used = new Set();
    return fields.map((field) => {
      const label = required(field.label, 'A name for every field');
      // A field keeps its id when renamed, so items keep the values already entered.
      let id = known.has(field.id) && !used.has(field.id) ? field.id : '';
      if (!id) id = uniqueSlug(label, 'field', [...known, ...used]);
      used.add(id);
      return { id, label, type: FIELD_TYPES.includes(field.type) ? field.type : 'text' };
    });
  }

  createCategory(input) {
    const data = this.load();
    const name = required(input.name, 'Album name');
    const taken = [...RESERVED_SLUGS, ...data.categories.map((c) => c.slug)];
    const category = {
      id: randomUUID(),
      slug: uniqueSlug(name, 'album', taken),
      name,
      description: str(input.description),
      fields: this.#cleanFields(input.fields),
    };
    data.categories.push(category);
    this.save(data);
    return category;
  }

  #find(list, id, what) {
    const found = list.find((entry) => entry.id === id);
    if (!found) throw new UserError(`That ${what} no longer exists.`, 404);
    return found;
  }

  updateCategory(id, input) {
    const data = this.load();
    const category = this.#find(data.categories, id, 'album');
    // The slug stays as it was, so links to the published page keep working.
    category.name = required(input.name, 'Album name');
    category.description = str(input.description);
    category.fields = this.#cleanFields(input.fields, category.fields);
    this.save(data);
    return category;
  }

  deleteCategory(id) {
    const data = this.load();
    this.#find(data.categories, id, 'album');
    const removed = data.items.filter((i) => i.categoryId === id);
    data.categories = data.categories.filter((c) => c.id !== id);
    data.items = data.items.filter((i) => i.categoryId !== id);
    this.save(data);
    removed.flatMap((i) => i.photos).forEach((p) => this.#removePhoto(p.id));
  }

  #removePhoto(id) {
    for (const file of photoFiles(id)) fs.rmSync(path.join(this.photoDir, file), RETRY);
  }

  #cleanPhotos(photos, existing, data) {
    if (!Array.isArray(photos) || !photos.length) throw new UserError('Add at least one photo.');
    const own = new Set(existing.map((p) => p.id));
    const used = new Set(data.items.flatMap((i) => i.photos).map((p) => p.id));
    const seen = new Set();
    return photos.map((photo) => {
      const id = String(photo.id);
      const available =
        PHOTO_ID.test(id) &&
        !seen.has(id) &&
        (own.has(id) || (!used.has(id) && fs.existsSync(path.join(this.stagingDir, `${id}.webp`))));
      if (!available) throw new UserError('A photo went missing. Remove it and add it again.');
      seen.add(id);
      return {
        id,
        width: Number(photo.width) || 1,
        height: Number(photo.height) || 1,
        caption: str(photo.caption),
      };
    });
  }

  #cleanValues(values = {}, category, previous = {}) {
    // Values of fields that were removed from the album are kept, in case the field comes back.
    const result = { ...previous };
    for (const field of category.fields) {
      const value = values[field.id];
      result[field.id] = field.type === 'link' ? cleanUrl(value, field.label) : str(value);
    }
    return result;
  }

  #commitPhotos(photos) {
    fs.mkdirSync(this.photoDir, { recursive: true });
    for (const file of photos.flatMap((p) => photoFiles(p.id))) {
      const staged = path.join(this.stagingDir, file);
      if (fs.existsSync(staged)) moveFile(staged, path.join(this.photoDir, file));
    }
  }

  createItem(input) {
    const data = this.load();
    const category = this.#find(data.categories, input.categoryId, 'album');
    const name = required(input.name, 'Name');
    const siblings = data.items.filter((i) => i.categoryId === category.id);
    const item = {
      id: randomUUID(),
      categoryId: category.id,
      slug: uniqueSlug(name, 'item', siblings.map((i) => i.slug)),
      name,
      createdAt: new Date().toISOString(),
      values: this.#cleanValues(input.values, category),
      photos: this.#cleanPhotos(input.photos, [], data),
    };
    this.#commitPhotos(item.photos);
    data.items.push(item);
    this.save(data);
    return item;
  }

  updateItem(id, input) {
    const data = this.load();
    const item = this.#find(data.items, id, 'item');
    const category = this.#find(data.categories, item.categoryId, 'album');
    const name = required(input.name, 'Name');
    const values = this.#cleanValues(input.values, category, item.values);
    const photos = this.#cleanPhotos(input.photos, item.photos, data);
    const dropped = item.photos.filter((old) => !photos.some((p) => p.id === old.id));
    Object.assign(item, { name, values, photos });
    this.#commitPhotos(photos);
    this.save(data);
    dropped.forEach((p) => this.#removePhoto(p.id));
    return item;
  }

  deleteItem(id) {
    const data = this.load();
    const item = this.#find(data.items, id, 'item');
    data.items = data.items.filter((i) => i.id !== id);
    this.save(data);
    item.photos.forEach((p) => this.#removePhoto(p.id));
  }
}
