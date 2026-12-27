import { promisify } from 'node:util';
import { zstdCompress, zstdDecompress } from 'node:zlib';
import type { AnkiDeckCard } from '@brigadasos/nadeshiko-shared/ankiDeck';

/** What Anki drew of a card. */
export type CardContent = Pick<AnkiDeckCard, 'front' | 'back' | 'bodyClass' | 'sounds'>;

const compress = promisify(zstdCompress);
const decompress = promisify(zstdDecompress);

/** The first card of a style that is kept to write the others from: past this much of it nothing more is gained. */
const SAMPLE_BYTES = 256 * 1024;
/** No card gets here larger: the whole request it comes in is smaller. */
const MAX_CARD_BYTES = 20_000_000;

const textOf = ({ front, back, bodyClass, sounds }: CardContent) => JSON.stringify({ front, back, bodyClass, sounds });

export const sampleOf = (card: CardContent): Buffer => Buffer.from(textOf(card)).subarray(0, SAMPLE_BYTES);

/**
 * The cards of one template are the template again with other words in it, and some templates weigh 100 KB. Written as
 * what they add to the `sample` of their style, they take twenty times less.
 */
export const packCard = (card: CardContent, sample: Buffer): Promise<Buffer> =>
  compress(textOf(card), { dictionary: sample });

export async function unpackCard(content: Buffer, sample: Buffer): Promise<CardContent> {
  const text = await decompress(content, { dictionary: sample, maxOutputLength: MAX_CARD_BYTES });
  return JSON.parse(text.toString('utf8')) as CardContent;
}
