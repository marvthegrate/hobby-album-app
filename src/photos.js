// Turns an uploaded picture into the two web-sized files the site uses.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import heicConvert from 'heic-convert';
import { UserError, photoFiles } from './store.js';

const HEIC_BRANDS = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'];

function isHeic(buffer) {
  return (
    buffer.toString('latin1', 4, 8) === 'ftyp' &&
    HEIC_BRANDS.includes(buffer.toString('latin1', 8, 12)) &&
    !buffer.toString('latin1', 8, 64).includes('avif')
  );
}

export async function stagePhoto(store, upload) {
  const id = randomUUID();
  const [full, thumb] = photoFiles(id);
  try {
    const input = isHeic(upload)
      ? Buffer.from(await heicConvert({ buffer: upload, format: 'JPEG', quality: 0.95 }))
      : upload;
    // autoOrient applies the camera's rotation. sharp then drops all metadata,
    // including the GPS position phones embed, so it never reaches the public site.
    const image = sharp(input).autoOrient();
    const large = await image
      .clone()
      .resize(2000, 2000, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    const small = await image
      .clone()
      .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();
    await fs.mkdir(store.stagingDir, { recursive: true });
    await fs.writeFile(path.join(store.stagingDir, thumb), small);
    await fs.writeFile(path.join(store.stagingDir, full), large.data);
    return { id, width: large.info.width, height: large.info.height, caption: '' };
  } catch (err) {
    if (err.code === 'ENOSPC' || err.code === 'EACCES') throw err;
    throw new UserError(`That file couldn't be read as a picture (${err.message}).`);
  }
}
