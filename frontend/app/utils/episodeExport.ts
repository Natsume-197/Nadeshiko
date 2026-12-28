import type { PrepWord } from '~/utils/episodePrep';
import { formatClock } from '~/utils/episodePrep';
import { zipParts } from '~/utils/zip';

// Exports from an episode's prep panel (task 72), built in the browser: CSV and plain text of the chosen words, and a
// Yomitan frequency dictionary of the whole episode (how often each word is said in it).

const CSV_COLUMNS = ['word', 'reading', 'meaning', 'times_in_episode', 'first_said', 'episodes_in_series', 'rank'];

export function csvCell(value: string | number | null): string {
  const text = value === null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function wordsCsv(words: readonly PrepWord[]): string {
  const lines = [CSV_COLUMNS.join(',')];
  for (const word of words) {
    lines.push(
      [
        word.headword,
        word.reading,
        word.gloss,
        word.count,
        formatClock(word.times[0] ?? 0),
        word.seriesEpisodes,
        word.frequency,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function wordsText(words: readonly PrepWord[]): string {
  return `${words.map((word) => word.headword).join('\n')}\n`;
}

/** A Yomitan (format 3) frequency dictionary: each word with how many times the episode says it. */
export function yomitanFiles(words: readonly PrepWord[], title: string, revision: string): Record<string, string> {
  const index = {
    title,
    format: 3,
    revision,
    sequenced: false,
    author: 'Nadeshiko',
    url: 'https://nadeshiko.co',
    description: `${title}: times each word is said.`,
    frequencyMode: 'occurrence-based',
  };
  const meta = words.map((word) => {
    const frequency = { value: word.count, displayValue: `×${word.count}` };
    return word.reading && word.reading !== word.headword
      ? [word.headword, 'freq', { reading: word.reading, frequency }]
      : [word.headword, 'freq', frequency];
  });
  return { 'index.json': JSON.stringify(index), 'term_meta_bank_1.json': JSON.stringify(meta) };
}

export function zipFiles(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts = zipParts(Object.entries(files).map(([name, content]) => ({ name, data: encoder.encode(content) })));
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A file name from a title and episode: letters, digits and dashes. */
export function exportFileName(title: string, episode: number, extension: string): string {
  const base = title
    .normalize('NFKC')
    .replace(/[\\/:*?"<>|]+/g, '')
    .trim()
    .replace(/\s+/g, '-');
  return `${base || 'episode'}-${episode}.${extension}`;
}

export function download(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
