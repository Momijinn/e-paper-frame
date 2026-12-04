import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import exifr from "exifr";
import { Client } from "basic-ftp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const photoDir = path.resolve(root, "..", process.env.PHOTO_DIR ?? "image");
const stateFile = path.join(root, ".state", "last-photo.json");
const remoteCacheFile = path.join(root, ".state", "remote-photo.jpg");
const FTP_TIMEOUT_MS = 60000;
const FTP_ATTEMPTS = 3;

async function listLocalPhotos(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listLocalPhotos(full)));
    } else if (/\.jpe?g$/i.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

async function listRemotePhotos(client, dir) {
  const entries = await client.list(dir);
  const files = [];
  for (const entry of entries) {
    const full = `${dir.replace(/\/$/, "")}/${entry.name}`;
    if (entry.isDirectory) {
      files.push(...(await listRemotePhotos(client, full)));
    } else if (entry.isFile && /\.jpe?g$/i.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

async function readLastPhoto() {
  try {
    return JSON.parse(await readFile(stateFile, "utf8")).file ?? null;
  } catch {
    return null;
  }
}

function pickRandom(files, exclude) {
  const candidates = files.length > 1 ? files.filter((f) => f !== exclude) : files;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

async function ftpPick(exclude) {
  const client = new Client(FTP_TIMEOUT_MS);
  try {
    await client.access({
      host: process.env.FTP_HOST,
      port: Number(process.env.FTP_PORT || 21),
      user: process.env.FTP_USER,
      password: process.env.FTP_PASSWORD,
      secure: false,
    });
    const files = await listRemotePhotos(client, process.env.FTP_PHOTO_DIR || "/");
    if (files.length === 0) throw new Error("No JPEG files found on FTP");
    const picked = pickRandom(files, exclude);
    await mkdir(path.dirname(remoteCacheFile), { recursive: true });
    await client.downloadTo(remoteCacheFile, picked);
    return { files, picked };
  } finally {
    client.close();
  }
}

async function withRetry(label, fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= FTP_ATTEMPTS) throw err;
      console.error(`${label} failed (attempt ${attempt}/${FTP_ATTEMPTS}): ${err.message}; retrying`);
      await new Promise((resolve) => setTimeout(resolve, 5000 * attempt));
    }
  }
}

function formatDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const yy = String(date.getFullYear() % 100).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy} ${mm} ${dd}`;
}

function formatCamera(make, model) {
  if (!make && !model) return "Unknown";
  if (!model) return make;
  if (!make || model.toUpperCase().startsWith(make.toUpperCase())) return model;
  return `${make} ${model}`;
}

export async function pickPhoto() {
  const useFtp = Boolean(process.env.FTP_HOST);
  const last = await readLastPhoto();
  let files;
  let picked;
  let file;
  if (useFtp) {
    ({ files, picked } = await withRetry("FTP", () => ftpPick(last)));
    file = remoteCacheFile;
  } else {
    files = await listLocalPhotos(photoDir);
    if (files.length === 0) throw new Error(`No JPEG files found in ${photoDir}`);
    picked = pickRandom(files, last);
    file = picked;
  }

  const exif = (await exifr.parse(file, {
    pick: ["DateTimeOriginal", "Make", "Model", "LensModel"],
  }).catch(() => null)) ?? {};

  await mkdir(path.dirname(stateFile), { recursive: true });
  await writeFile(stateFile, JSON.stringify({ file: picked }, null, 2) + "\n");

  return {
    file,
    source: path.basename(picked),
    candidates: files.length,
    date: formatDate(exif.DateTimeOriginal),
    camera: formatCamera(exif.Make, exif.Model),
    lens: exif.LensModel ?? "Unknown",
  };
}
