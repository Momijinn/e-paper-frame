import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import sharp from "sharp";
import { pickPhoto } from "./pick-photo.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, "dist");
const W = 1200;
const H = 1600;
const BOX = { x: 20, y: 180, w: 1160, h: 1140 };
const PORTRAIT_BOX = { x: 20, y: 60, w: 1160, h: 1400 };
// 実機の表示位置補正（約 2.5mm = 15px を左へ）。写真とキャプションを同じだけずらす
const SHIFT_X = -15;

// 13.3インチ e-paper の6色（Spectra 6 想定）。実機の発色に合わせて調整する
const PALETTE = [
  [25, 30, 33], // black
  [232, 232, 232], // white
  [180, 33, 43], // red
  [224, 207, 50], // yellow
  [33, 48, 140], // blue
  [31, 95, 60], // green
];
// .bin の 4bit 色コード。Seeed_GFX2 の pushImage4BPP が受け付けるコード（Panel_EPaper の COLORFUL_PALETTE_4BIT）。PALETTE と同じ順
const PANEL_CODE = [0x0f, 0x00, 0x06, 0x0b, 0x0d, 0x02];
const BLACK = PALETTE[0];
const RED = PALETTE[2];
const YELLOW = PALETTE[3];
const WHITE = PALETTE[1];
// 写真全体の平均輝度（0-255）がこの値未満なら、余白を黒にする
const DARK_LUMA = 80;
// 日付フォントのサイズと、年・月・日の間隔（px）
const DATE_SIZE = 22;
const DATE_GAP = 20;
// アポストロフィの位置補正（px）。APOS_RAISE は上へ、APOS_DX は左へ（負の値）
const APOS_RAISE = 11;
const APOS_DX = -3;

const DIGITAL_FONT_PATH =
  process.env.DIGITAL_FONT_PATH || "/usr/share/fonts/truetype/dseg/DSEG7Classic-Regular.ttf";
GlobalFonts.registerFromPath(DIGITAL_FONT_PATH, "Digital Numbers");

function nearestIndex(r, g, b) {
  let best = 0;
  let bestDist = Infinity;
  PALETTE.forEach((c, i) => {
    const rmean = (r + c[0]) / 2;
    const dr = r - c[0];
    const dg = g - c[1];
    const db = b - c[2];
    const dist =
      (2 + rmean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rmean) / 256) * db * db;
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  });
  return best;
}

// 3x3 の [1 2 1] 平滑化。減色前に細かいノイズを抑える
function blur3(src, w, h) {
  const out = new Float32Array(src.length);
  const k = [1, 2, 1];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const sx = Math.min(w - 1, Math.max(0, x + dx));
            const sy = Math.min(h - 1, Math.max(0, y + dy));
            sum += src[(sy * w + sx) * 3 + c] * k[dx + 1] * k[dy + 1];
          }
        }
        out[(y * w + x) * 3 + c] = sum / 16;
      }
    }
  }
  return out;
}

// 写真領域だけを Floyd-Steinberg で減色する
function ditherRegion(ctx, x0, y0, w, h) {
  const image = ctx.getImageData(x0, y0, w, h);
  const px = image.data;
  let buf = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    buf[i * 3] = px[i * 4];
    buf[i * 3 + 1] = px[i * 4 + 1];
    buf[i * 3 + 2] = px[i * 4 + 2];
  }
  buf = blur3(buf, w, h);
  const spread = (i, err, k) => {
    for (let c = 0; c < 3; c++) buf[i * 3 + c] += err[c] * k;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const r = Math.min(255, Math.max(0, buf[i * 3]));
      const g = Math.min(255, Math.max(0, buf[i * 3 + 1]));
      const b = Math.min(255, Math.max(0, buf[i * 3 + 2]));
      const c = PALETTE[nearestIndex(r, g, b)];
      const err = [r - c[0], g - c[1], b - c[2]];
      px[i * 4] = c[0];
      px[i * 4 + 1] = c[1];
      px[i * 4 + 2] = c[2];
      px[i * 4 + 3] = 255;
      if (x + 1 < w) spread(i + 1, err, 7 / 16);
      if (y + 1 < h) {
        if (x > 0) spread(i + w - 1, err, 3 / 16);
        spread(i + w, err, 5 / 16);
        if (x + 1 < w) spread(i + w + 1, err, 1 / 16);
      }
    }
  }
  ctx.putImageData(image, x0, y0);
}

// 文字のアンチエイリアスで生じる中間色を、パレットの最も近い色に丸める（拡散なし）
function snapToPalette(ctx) {
  const image = ctx.getImageData(0, 0, W, H);
  const px = image.data;
  for (let i = 0; i < W * H; i++) {
    const c = PALETTE[nearestIndex(px[i * 4], px[i * 4 + 1], px[i * 4 + 2])];
    px[i * 4] = c[0];
    px[i * 4 + 1] = c[1];
    px[i * 4 + 2] = c[2];
  }
  ctx.putImageData(image, 0, 0);
}

// 文字をアンチエイリアスなしの単色（完全な色 or 透明）で描く。中間色が淡く残るのを防ぐ
function stampText(ctx, rgb, draw) {
  const off = createCanvas(W, H);
  const octx = off.getContext("2d");
  octx.textBaseline = "alphabetic";
  octx.fillStyle = "#000";
  draw(octx);
  const image = octx.getImageData(0, 0, W, H);
  const px = image.data;
  for (let i = 0; i < W * H; i++) {
    const solid = px[i * 4 + 3] >= 128;
    const c = typeof rgb === "function" ? rgb(i % W, Math.floor(i / W)) : rgb;
    px[i * 4] = c[0];
    px[i * 4 + 1] = c[1];
    px[i * 4 + 2] = c[2];
    px[i * 4 + 3] = solid ? 255 : 0;
  }
  octx.putImageData(image, 0, 0);
  ctx.drawImage(off, 0, 0);
}

// 1 ピクセル 4 bit、2 ピクセルで 1 バイト（上位ニブルが左のピクセル）、行は左上から順。960,000 バイト
function packFrame(ctx) {
  const px = ctx.getImageData(0, 0, W, H).data;
  const out = Buffer.alloc((W * H) / 2);
  for (let i = 0; i < W * H; i += 2) {
    const a = PANEL_CODE[nearestIndex(px[i * 4], px[i * 4 + 1], px[i * 4 + 2])];
    const b = PANEL_CODE[nearestIndex(px[(i + 1) * 4], px[(i + 1) * 4 + 1], px[(i + 1) * 4 + 2])];
    out[i / 2] = (a << 4) | b;
  }
  return out;
}

async function renderFrame(photo) {
  const srcBuffer = await sharp(photo.file).rotate().toBuffer();
  const img = await loadImage(srcBuffer);

  const { channels } = await sharp(srcBuffer).greyscale().stats();
  const dark = channels[0].mean < DARK_LUMA;
  const background = dark ? BLACK : WHITE;
  const captionColor = dark ? WHITE : BLACK;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = `rgb(${background.join(",")})`;
  ctx.fillRect(0, 0, W, H);

  const box = img.height > img.width ? PORTRAIT_BOX : BOX;
  const scale = Math.min(box.w / img.width, box.h / img.height);
  const dw = Math.round(img.width * scale);
  const dh = Math.round(img.height * scale);
  const dx = box.x + SHIFT_X + Math.round((box.w - dw) / 2);
  const dy = box.y + Math.round((box.h - dh) / 2);
  ctx.drawImage(img, dx, dy, dw, dh);
  ditherRegion(ctx, dx, dy, dw, dh);

  if (photo.date) {
    const chars = [...`'${photo.date}`];
    stampText(ctx, (x, y) => ((x + y) % 2 ? RED : YELLOW), (c) => {
      c.font = `bold ${DATE_SIZE}px "Digital Numbers"`;
      c.textAlign = "left";
      const widths = chars.map((ch) => (ch === " " ? DATE_GAP : c.measureText(ch).width));
      const total = widths.reduce((a, b) => a + b, 0);
      let x = dx + dw - 36 - total;
      const baseY = dy + dh - 36;
      chars.forEach((ch, i) => {
        if (ch === "'") c.fillText(ch, x + APOS_DX, baseY - APOS_RAISE);
        else if (ch !== " ") c.fillText(ch, x, baseY);
        x += widths[i];
      });
    });
  }

  const captionFont = (s) => `${s}px Helvetica, Arial, sans-serif`;
  const captionLayout = (s) => {
    ctx.font = captionFont(s);
    const gap = Math.round(s * 0.4);
    const barW = Math.max(2, Math.round(s / 12));
    const camW = ctx.measureText(photo.camera).width;
    const lensW = ctx.measureText(photo.lens).width;
    return { gap, barW, camW, total: camW + gap * 2 + barW + lensW };
  };
  let size = 32;
  while (captionLayout(size).total > BOX.w && size > 16) size -= 2;
  const { gap, barW, camW, total } = captionLayout(size);
  ctx.font = captionFont(size);
  const capH = Math.round(ctx.measureText("H").actualBoundingBoxAscent);
  const baseY = dy + dh + 64;
  const x0 = Math.round(W / 2 + SHIFT_X - total / 2);
  const barX = x0 + camW + gap;
  stampText(ctx, captionColor, (c) => {
    c.font = captionFont(size);
    c.textAlign = "left";
    c.fillText(photo.camera, x0, baseY);
    c.fillRect(barX, baseY - capH, barW, capH);
    c.fillText(photo.lens, barX + barW + gap, baseY);
  });

  snapToPalette(ctx);
  return canvas;
}

const photo = await pickPhoto();
const canvas = await renderFrame(photo);

await mkdir(distDir, { recursive: true });
await writeFile(path.join(distDir, "frame.bin"), packFrame(canvas.getContext("2d")));
await writeFile(path.join(distDir, "frame.png"), await canvas.encode("png"));

const template = await readFile(path.join(root, "scripts", "preview.html"), "utf8");
await writeFile(path.join(distDir, "index.html"), template);

console.log(`built from ${photo.source} (${photo.candidates} candidates)`);
