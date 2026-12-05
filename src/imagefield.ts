// Image field for the "image" motion: particles follow the contours of a picture's brightness.
// The image is reduced to a small luminance grid (fast to sample, small enough to keep in
// localStorage). It is mapped to cover the piece's world, centred, like CSS `object-fit: cover`.

export class ImageField {
  constructor(readonly w: number, readonly h: number, readonly lum: Float32Array) {}

  /** Brightness 0–1 at grid cell (clamped to the edges). */
  private at(ix: number, iy: number): number {
    const x = Math.min(this.w - 1, Math.max(0, ix)), y = Math.min(this.h - 1, Math.max(0, iy));
    return this.lum[y * this.w + x]!;
  }

  /** World point → fractional grid position (cover fit). */
  private toGrid(x: number, y: number, worldW: number, worldH: number): [number, number] {
    const scale = Math.max(worldW / this.w, worldH / this.h);
    const ox = (worldW - this.w * scale) / 2, oy = (worldH - this.h * scale) / 2;
    return [(x - ox) / scale, (y - oy) / scale];
  }

  /** Brightness gradient (central differences over a 2-cell span) at a world point. */
  gradient(x: number, y: number, worldW: number, worldH: number): [number, number] {
    const [gx, gy] = this.toGrid(x, y, worldW, worldH);
    const ix = Math.round(gx), iy = Math.round(gy);
    return [(this.at(ix + 1, iy) - this.at(ix - 1, iy)) / 2, (this.at(ix, iy + 1) - this.at(ix, iy - 1)) / 2];
  }

  /** Compact text form for storage: "w,h," + one base-36 digit per cell (36 grey levels). */
  serialise(): string {
    let s = `${this.w},${this.h},`;
    for (const v of this.lum) s += Math.round(v * 35).toString(36);
    return s;
  }

  static deserialise(s: string): ImageField | null {
    const m = /^(\d+),(\d+),([0-9a-z]+)$/.exec(s);
    if (!m) return null;
    const w = +m[1]!, h = +m[2]!, data = m[3]!;
    if (w < 2 || h < 2 || w > 512 || h > 512 || data.length !== w * h) return null;
    const lum = new Float32Array(w * h);
    for (let i = 0; i < lum.length; i++) lum[i] = parseInt(data[i]!, 36) / 35;
    return new ImageField(w, h, lum);
  }
}

export const IMAGE_FIELD_SIZE = 160;
export const IMAGE_FIELD_KEY = "chromatophores:image";

/** Load an image file into a luminance field (longest side IMAGE_FIELD_SIZE, slightly blurred). */
export async function fieldFromFile(file: Blob): Promise<ImageField> {
  const bitmap = await createImageBitmap(file);
  const scale = IMAGE_FIELD_SIZE / Math.max(bitmap.width, bitmap.height);
  const w = Math.max(2, Math.round(bitmap.width * scale)), h = Math.max(2, Math.round(bitmap.height * scale));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.filter = "blur(1px)"; // smoother contours
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const d = ctx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = (0.2126 * d[i * 4]! + 0.7152 * d[i * 4 + 1]! + 0.0722 * d[i * 4 + 2]!) / 255;
  return new ImageField(w, h, lum);
}
