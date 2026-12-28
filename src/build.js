import path from 'node:path';
import { Store } from './store.js';
import { buildSite } from './site.js';

const root = path.join(import.meta.dirname, '..');
const count = buildSite(new Store(root), path.join(root, 'dist'));
console.log(`Built ${count} pages in dist/`);
