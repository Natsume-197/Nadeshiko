/** Makes the readers' pictures smaller before they are sent: a card has no use for more, and the room is limited. */

/** From here on it is worth it. */
const LARGE = 150_000;
/** What moves would stay still, so it may weigh more. */
const LARGE_MOVING = 3_000_000;
const LONGEST_SIDE = 1_280;
const QUALITY = 0.8;

/** Whether it moves: a GIF, or a picture of the newer kinds that says so in its first bytes. */
function isMoving(bytes: Uint8Array): boolean {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 1_000));
  if (start.startsWith('GIF8') || start.startsWith('ftypavis', 4)) return true;
  if (start.startsWith('WEBPVP8X', 8)) return ((bytes[20] ?? 0) & 2) !== 0;
  return start.startsWith('PNG', 1) && start.includes('acTL');
}

export async function smallPicture(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (bytes.length <= (isMoving(bytes) ? LARGE_MOVING : LARGE)) return bytes;
  let picture: ImageBitmap | undefined;
  try {
    picture = await createImageBitmap(new Blob([bytes]));
    const scale = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height));
    const [width, height] = [picture.width, picture.height].map((side) => Math.max(1, Math.round(side * scale))) as [
      number,
      number,
    ];
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, 0, 0, width, height);
    let small = await canvas.convertToBlob({ type: 'image/webp', quality: QUALITY });
    if (small.type !== 'image/webp') {
      // Safari reads WebP and does not write it. Nothing shows through a JPEG, so it needs something behind.
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      small = await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
    }
    return small.size < bytes.length ? new Uint8Array(await small.arrayBuffer()) : bytes;
  } catch {
    // This browser does not know the picture, or cannot draw away from the page.
    return bytes;
  } finally {
    picture?.close();
  }
}
