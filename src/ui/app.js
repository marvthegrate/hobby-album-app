const $ = (id) => document.getElementById(id);
const main = $('main');
const TYPE_LABELS = { text: 'Short text', paragraph: 'Paragraph', link: 'Web link' };
const STARTER_FIELDS = [
  { label: 'Description', type: 'paragraph' },
  { label: 'Additional notes', type: 'paragraph' },
];

let state = { site: {}, categories: [], items: [] };
let currentAlbum = null;
let dirty = false;
let nextId = 0;

// ---------- helpers ----------

/** Creates an element. Props starting with "on" become listeners; text is always safe. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el) el[key] = value;
    else if (value != null) el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c != null));
  return el;
}

async function api(method, path, body) {
  const isFile = body instanceof Blob;
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: { 'x-hobby-album': '1', 'content-type': isFile ? 'application/octet-stream' : 'application/json' },
      body: body === undefined || isFile ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error("The app isn't responding. Check that it's still running in your terminal.");
  }
  const result = await res.json();
  if (!res.ok) throw new Error(result.error);
  return result;
}

let toastTimer;
function toast(message, isError = false) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => ($('toast').hidden = true), isError ? 15000 : 4000);
}

/** Runs an action with its button disabled, showing any error. */
async function busy(button, action) {
  button.disabled = true;
  try {
    await action();
  } catch (err) {
    toast(err.message, true);
  } finally {
    button.disabled = false;
  }
}

function show(...nodes) {
  dirty = false;
  main.replaceChildren(...nodes);
  renderSidebar();
  window.scrollTo(0, 0);
}

const mayLeave = () => !dirty || confirm('Leave without saving your changes?');

async function refresh() {
  state = await api('GET', 'state');
  refreshPublish();
}

function input(label, value, { multiline, ...props } = {}) {
  const id = `f${nextId++}`;
  const control = h(multiline ? 'textarea' : 'input', { id, value: value ?? '', ...props });
  return { control, nodes: [h('label', { htmlFor: id }, label), control] };
}

/** A form whose buttons and dirty tracking behave the same everywhere. */
function form(body, { submit, onsave, oncancel, remove }) {
  const save = h('button', { className: 'primary', type: 'submit' }, submit);
  const el = h(
    'form',
    {
      oninput: () => (dirty = true),
      onsubmit: (event) => {
        event.preventDefault();
        busy(save, onsave);
      },
    },
    body,
    h(
      'div',
      { className: 'actions' },
      save,
      h('button', { type: 'button', onclick: () => mayLeave() && oncancel() }, 'Cancel'),
      remove &&
        h('button', { type: 'button', className: 'danger', onclick: (e) => busy(e.currentTarget, remove.action) }, remove.label),
    ),
  );
  return el;
}

/** Moves an entry in a list and redraws. */
function move(list, from, to, redraw) {
  list.splice(to, 0, ...list.splice(from, 1));
  dirty = true;
  redraw();
}

// ---------- sidebar ----------

function renderSidebar() {
  $('site-name').textContent = state.site.title;
  $('albums').replaceChildren(
    ...state.categories.map((album) =>
      h(
        'button',
        {
          'aria-current': album.id === currentAlbum ? 'page' : null,
          onclick: () => mayLeave() && showAlbum(album.id),
        },
        h('span', {}, album.name),
        h('span', {}, String(state.items.filter((i) => i.categoryId === album.id).length)),
      ),
    ),
  );
}

async function refreshPublish() {
  try {
    const status = await api('GET', 'publish');
    $('publish').disabled = !status.ready || !status.pending;
    $('publish-status').textContent = !status.ready
      ? 'Not connected to GitHub yet. The README has the steps.'
      : status.pending
        ? 'You have unpublished changes.'
        : 'Everything has been sent to GitHub.';
  } catch (err) {
    $('publish-status').textContent = err.message;
  }
}

// ---------- albums ----------

function showAlbum(id) {
  const album = state.categories.find((c) => c.id === id) ?? state.categories[0];
  if (!album) return showWelcome();
  currentAlbum = album.id;
  const items = state.items
    .filter((i) => i.categoryId === album.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  show(
    h(
      'div',
      { className: 'head' },
      h('h1', {}, album.name),
      h(
        'div',
        { className: 'row' },
        h('button', { onclick: () => editAlbum(album) }, 'Edit album and fields'),
        h('button', { className: 'primary', onclick: () => editItem(album) }, 'Add item'),
      ),
    ),
    items.length
      ? h(
          'ul',
          { className: 'items' },
          items.map((item) =>
            h(
              'li',
              {},
              h(
                'button',
                { onclick: () => editItem(album, item) },
                h('img', { src: `/photos/${item.photos[0].id}-thumb.webp`, alt: '', loading: 'lazy' }),
                h('span', {}, item.name),
              ),
            ),
          ),
        )
      : h('p', { className: 'hint' }, 'No items yet. Add one with a photo, and this album will appear on your site.'),
  );
}

function showWelcome() {
  currentAlbum = null;
  show(
    h('h1', {}, 'Create your first album'),
    h('p', { className: 'hint' }, 'Make one album per hobby. Each album has its own set of fields to fill in.'),
    h('button', { className: 'primary', onclick: () => editAlbum() }, 'New album'),
  );
}

function editAlbum(album) {
  if (!album) currentAlbum = null;
  const name = input('Album name', album?.name, { required: true, placeholder: 'Film cameras' });
  const description = input('Introduction (optional)', album?.description, { multiline: true });
  const fields = structuredClone(album?.fields ?? STARTER_FIELDS);
  const rows = h('div');

  const redraw = () =>
    rows.replaceChildren(
      ...fields.map((field, i) =>
        h(
          'div',
          { className: 'field-row' },
          h('input', {
            value: field.label,
            required: true,
            placeholder: 'Lens',
            'aria-label': `Name of field ${i + 1}`,
            oninput: (e) => (field.label = e.target.value),
          }),
          h(
            'select',
            { 'aria-label': `Type of field ${i + 1}`, onchange: (e) => (field.type = e.target.value) },
            Object.entries(TYPE_LABELS).map(([value, label]) =>
              h('option', { value, selected: value === field.type }, label),
            ),
          ),
          h(
            'div',
            { className: 'row' },
            h('button', { type: 'button', className: 'icon', title: 'Move up', 'aria-label': `Move field ${i + 1} up`, disabled: i === 0, onclick: () => move(fields, i, i - 1, redraw) }, '↑'),
            h('button', { type: 'button', className: 'icon', title: 'Move down', 'aria-label': `Move field ${i + 1} down`, disabled: i === fields.length - 1, onclick: () => move(fields, i, i + 1, redraw) }, '↓'),
            h('button', { type: 'button', className: 'icon', 'aria-label': `Remove field ${i + 1}`, onclick: () => { fields.splice(i, 1); dirty = true; redraw(); } }, 'Remove'),
          ),
        ),
      ),
    );
  redraw();

  const count = album ? state.items.filter((i) => i.categoryId === album.id).length : 0;
  show(
    h('h1', {}, album ? 'Edit album' : 'New album'),
    form(
      [
        ...name.nodes,
        ...description.nodes,
        h('h2', {}, 'Fields'),
        h('p', { className: 'hint' }, 'Every item already has a name and photos. Add whatever else this hobby needs. Removing a field hides it everywhere in this album.'),
        rows,
        h('button', {
          type: 'button',
          className: 'quiet',
          onclick: () => {
            fields.push({ label: '', type: 'text' });
            dirty = true;
            redraw();
            rows.lastElementChild.querySelector('input').focus();
          },
        }, 'Add field'),
      ],
      {
        submit: album ? 'Save album' : 'Create album',
        onsave: async () => {
          const body = { name: name.control.value, description: description.control.value, fields };
          const saved = await (album ? api('PUT', `categories/${album.id}`, body) : api('POST', 'categories', body));
          await refresh();
          showAlbum(saved.id);
          toast(album ? 'Album saved' : 'Album created');
        },
        oncancel: () => showAlbum(album?.id),
        remove: album && {
          label: 'Delete album',
          action: async () => {
            const contents = count ? ` and the ${count === 1 ? 'item' : `${count} items`} in it` : '';
            if (!confirm(`Delete “${album.name}”${contents}? This can't be undone here.`)) return;
            await api('DELETE', `categories/${album.id}`);
            await refresh();
            showAlbum();
            toast('Album deleted');
          },
        },
      },
    ),
  );
  name.control.focus();
}

// ---------- items ----------

function photoPicker(photos) {
  const list = h('ul', { className: 'shots' });
  const status = h('p', { role: 'status' }, 'or drop pictures here. JPEG, PNG, HEIC and WebP all work.');
  const file = h('input', {
    type: 'file',
    multiple: true,
    accept: 'image/*,.heic,.heif',
    hidden: true,
    onchange: () => {
      add([...file.files]);
      file.value = '';
    },
  });
  const picker = { uploading: 0 };

  const redraw = () =>
    list.replaceChildren(
      ...photos.map((photo, i) =>
        h(
          'li',
          {},
          h('img', { src: `/photos/${photo.id}-thumb.webp`, alt: `Photo ${i + 1}` }),
          h(
            'div',
            {},
            h('input', {
              value: photo.caption,
              placeholder: 'Caption (optional)',
              'aria-label': `Caption for photo ${i + 1}`,
              oninput: (e) => (photo.caption = e.target.value),
            }),
            h(
              'div',
              { className: 'row' },
              i === 0
                ? h('span', {}, 'Cover photo')
                : h('button', { type: 'button', className: 'icon', onclick: () => move(photos, i, 0, redraw) }, 'Make cover'),
              h('button', { type: 'button', className: 'icon', onclick: () => { photos.splice(i, 1); dirty = true; redraw(); } }, 'Remove'),
            ),
          ),
        ),
      ),
    );

  async function add(files) {
    dirty = true;
    const idle = status.textContent;
    picker.uploading++;
    for (const [i, upload] of files.entries()) {
      status.textContent = `Preparing ${i + 1} of ${files.length}: ${upload.name}`;
      try {
        photos.push(await api('POST', 'photos', upload));
        redraw();
      } catch (err) {
        toast(`${upload.name}: ${err.message}`, true);
      }
    }
    picker.uploading--;
    status.textContent = picker.uploading ? status.textContent : 'or drop more pictures here.';
    if (!photos.length) status.textContent = idle;
  }

  const drop = h(
    'div',
    {
      className: 'drop',
      ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); },
      ondragleave: () => drop.classList.remove('over'),
      ondrop: (e) => {
        e.preventDefault();
        drop.classList.remove('over');
        add([...e.dataTransfer.files]);
      },
    },
    h('button', { type: 'button', onclick: () => file.click() }, 'Choose photos'),
    file,
    status,
  );
  redraw();
  picker.nodes = [h('div', { className: 'label' }, 'Photos'), list, drop];
  return picker;
}

function editItem(album, item) {
  const photos = structuredClone(item?.photos ?? []);
  const picker = photoPicker(photos);
  const name = input('Name', item?.name, { required: true });
  const fields = album.fields.map((field) => ({
    id: field.id,
    ...input(field.label, item?.values[field.id], {
      multiline: field.type === 'paragraph',
      ...(field.type === 'link' && { inputMode: 'url', placeholder: 'https://' }),
    }),
  }));

  show(
    h('h1', {}, item ? 'Edit item' : `Add to ${album.name}`),
    form([...picker.nodes, ...name.nodes, ...fields.flatMap((f) => f.nodes)], {
      submit: item ? 'Save item' : 'Add to album',
      onsave: async () => {
        if (picker.uploading) throw new Error('Wait for the photos to finish, then save.');
        const body = {
          categoryId: album.id,
          name: name.control.value,
          photos,
          values: Object.fromEntries(fields.map((f) => [f.id, f.control.value])),
        };
        await (item ? api('PUT', `items/${item.id}`, body) : api('POST', 'items', body));
        await refresh();
        showAlbum(album.id);
        toast(item ? 'Item saved' : `Added to ${album.name}`);
      },
      oncancel: () => showAlbum(album.id),
      remove: item && {
        label: 'Delete item',
        action: async () => {
          if (!confirm(`Delete “${item.name}” and its photos? This can't be undone here.`)) return;
          await api('DELETE', `items/${item.id}`);
          await refresh();
          showAlbum(album.id);
          toast('Item deleted');
        },
      },
    }),
  );
}

// ---------- site settings ----------

function editSite() {
  const back = currentAlbum;
  currentAlbum = null;
  const title = input('Site title', state.site.title, { required: true });
  const intro = input('Introduction', state.site.intro, { multiline: true });
  const url = input('Site address (optional)', state.site.url, { inputMode: 'url', placeholder: 'https://hobbies.example.com' });
  show(
    h('h1', {}, 'Site details'),
    form(
      [
        ...title.nodes,
        ...intro.nodes,
        ...url.nodes,
        h('p', { className: 'hint' }, 'Once your site is live, add its address here so shared links show a picture.'),
      ],
      {
        submit: 'Save details',
        onsave: async () => {
          await api('PUT', 'site', { title: title.control.value, intro: intro.control.value, url: url.control.value });
          await refresh();
          showAlbum(back);
          toast('Details saved');
        },
        oncancel: () => showAlbum(back),
      },
    ),
  );
}

// ---------- start ----------

$('site-name').addEventListener('click', () => mayLeave() && editSite());
$('new-album').addEventListener('click', () => mayLeave() && editAlbum());
$('publish').addEventListener('click', async (event) => {
  if (dirty && !confirm('The form you have open is not saved and will not be included. Publish anyway?')) return;
  $('publish-status').textContent = 'Publishing…';
  await busy(event.currentTarget, async () => {
    await api('POST', 'publish');
    toast('Sent to GitHub. Cloudflare will update your site in a minute or two.');
  });
  refreshPublish();
});
window.addEventListener('beforeunload', (event) => dirty && event.preventDefault());
// A file dropped outside the drop area would otherwise replace the app with the picture.
for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => e.preventDefault());

refresh().then(() => showAlbum()).catch((err) => toast(err.message, true));
