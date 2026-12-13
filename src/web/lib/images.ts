import { IMAGE } from "../../shared/protocol";

export interface Resized {
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Shrinks a picture to fit maxPx on its longest side and re-encodes it, lowering
 * quality until it is under targetBytes. WebP where the browser can encode it
 * (Safari can't, and quietly returns PNG), otherwise JPEG.
 */
async function resize(source: ImageBitmap, maxPx: number, targetBytes: number, maxBytes: number): Promise<Resized> {
  let scale = Math.min(1, maxPx / Math.max(source.width, source.height));
  for (let attempt = 0; attempt < 4; attempt++) {
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; // transparent PNGs would otherwise turn black as JPEG (colour-ok)
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);

    let best: Blob | null = null;
    for (const quality of [0.86, 0.78, 0.68, 0.56, 0.45]) {
      let blob = await toBlob(canvas, "image/webp", quality);
      if (blob?.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", quality);
      if (!blob) break;
      best = blob;
      if (blob.size <= targetBytes) break;
    }
    if (best && best.size <= maxBytes) return { blob: best, width, height };
    scale *= 0.75; // still too big: go smaller
  }
  throw new Error("Couldn't make that picture small enough. Try a smaller image.");
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Makes the TV and phone versions of a picture, ready to upload. */
export async function preparePicture(file: File): Promise<FormData> {
  if (!file.type.startsWith("image/")) throw new Error("That file isn't a picture.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This browser can't read that picture. Try a JPEG or PNG.");
  }
  try {
    const tv = await resize(bitmap, IMAGE.tvMaxPx, IMAGE.tvTargetBytes, IMAGE.tvMaxBytes);
    const thumb = await resize(bitmap, IMAGE.thumbMaxPx, IMAGE.thumbTargetBytes, IMAGE.thumbMaxBytes);
    const form = new FormData();
    form.set("tv", tv.blob, "tv");
    form.set("tvWidth", String(tv.width));
    form.set("tvHeight", String(tv.height));
    form.set("thumb", thumb.blob, "thumb");
    form.set("thumbWidth", String(thumb.width));
    form.set("thumbHeight", String(thumb.height));
    return form;
  } finally {
    bitmap.close();
  }
}
