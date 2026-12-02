import fs from 'fs';
import path from 'path';
import { config } from '@config/config';
import { isRegistryKind } from '@app/services/notifications/registry';
import { getNotificationSetting } from '@app/services/notifications/settings';
import { catalogueSize, type CatalogueSize } from '@app/services/stats/catalogueSize';
import { SENDERS, type Sender } from './senders';

/** Keep email prose in small Markdown blocks; the renderer supports only the inline styles the templates need,
 * avoiding a general parser. */

/** Reusable visual blocks from the welcome email that any Markdown email (broadcasts or templates) can embed. */
export const SHARED_EMAIL_BLOCKS = ['discord', 'stats', 'signature'] as const;

const DEFAULT_DISCORD_INVITE_URL = 'https://discord.gg/KBeDmTUKZX';

export interface CopyRenderContext {
  catalogue?: CatalogueSize | null;
  sender?: Sender;
  discordUrl?: string;
}

/** The styles the card already uses, repeated inline because `<style>` is not reliable in mail. */
const PARAGRAPH = 'font-size: 15px; color: #a8a8a8; margin: 0 0 16px;';
const SECTION_HEADING = 'font-size: 18px; font-weight: 700; color: #e8e8e8; margin: 20px 0 8px;';
const HEADING = 'font-size: 16px; font-weight: 600; color: #e8e8e8; margin: 0 0 4px;';
const LIST = 'margin: 0 0 16px; padding-left: 20px; color: #a8a8a8; font-size: 15px;';
const LIST_ITEM = 'margin-bottom: 6px;';
const LINK = 'color: #ef5552;';
const INLINE_CODE =
  'background-color: #2c2c2c; color: #e8e8e8; padding: 1px 5px; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 13px;';
const TABLE = 'width: 100%; border-collapse: collapse; margin: 0 0 16px; border: 1px solid #3c3c3c; font-size: 14px;';
const TABLE_HEADER_CELL =
  'background-color: #2c2c2c; color: #e8e8e8; font-weight: 600; text-align: left; padding: 8px 12px; border-bottom: 1px solid #3c3c3c;';
const TABLE_CELL = 'color: #a8a8a8; text-align: left; padding: 8px 12px; border-top: 1px solid #3c3c3c;';

function escapeHTML(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function resolveEmailUrl(rawUrl: string): string {
  if (rawUrl.startsWith('/') && !rawUrl.startsWith('//')) {
    return `${config.BASE_URL}${rawUrl}`;
  }
  if (rawUrl.startsWith('https://') || rawUrl.startsWith('http://localhost:')) {
    return rawUrl;
  }
  return '';
}

/** Escape first, then add intended inline tags; protect inline code spans so characters like `*` inside code stay
 * literal. */
function inline(text: string): string {
  const codeSpans: string[] = [];
  const escaped = escapeHTML(text).replace(/`([^`\n]+)`/g, (_match, code: string) => {
    const token = `%%CODESPAN${codeSpans.length}%%`;
    codeSpans.push(`<code style="${INLINE_CODE}">${code}</code>`);
    return token;
  });

  const formatted = escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, rawUrl: string) => {
      const href = resolveEmailUrl(rawUrl) || rawUrl;
      return `<a href="${href}" style="${LINK}">${label}</a>`;
    });

  return formatted.replace(/%%CODESPAN(\d+)%%/g, (_match, idx: string) => codeSpans[Number(idx)] ?? '');
}

function renderDiscordBlock(discordUrl: string): string {
  const iconUrl = escapeHTML(`${config.BASE_URL}/email/discord-711a1bee.png`);
  const href = escapeHTML(discordUrl);
  return `<a href="${href}" style="text-decoration: none; color: inherit;">
            <table role="presentation" style="width: 100%; border-collapse: separate; margin: 16px 0; background-color: #2c2c2c; border: 1px solid #3c3c3c; border-radius: 10px;">
              <tr>
                <td style="width: 62px; padding: 14px 0 14px 14px; vertical-align: middle;">
                  <img src="${iconUrl}" alt="Discord" width="52" height="52" style="width: 52px; height: 52px; border-radius: 12px; display: block;" />
                </td>
                <td style="padding: 12px 14px 0 8px; vertical-align: middle;">
                  <p style="${HEADING}">Come and meet the community</p>
                  <p style="${PARAGRAPH}">Join our Discord server to keep up with the latest features and improvements in Nadeshiko.</p>
                </td>
              </tr>
            </table>
          </a>`;
}

function renderStatsBlock(catalogue: CatalogueSize | null | undefined): string {
  if (!catalogue) return '';
  const fmt = (value: number) => escapeHTML(value.toLocaleString('en-US'));
  return `<table role="presentation" style="width: 100%; border-collapse: collapse; margin: 16px 0;">
            <tr>
              <td style="width: 33.33%; padding-right: 8px; vertical-align: top;">
                <div style="border: 1px solid #3c3c3c; border-radius: 8px; padding: 14px 10px; text-align: center;">
                  <div style="font-size: 22px; font-weight: 700; color: #ef5552; line-height: 1.1;">${fmt(catalogue.sentences)}</div>
                  <div style="font-size: 13px; color: #e8e8e8; margin-top: 4px;">sentences</div>
                </div>
              </td>
              <td style="width: 33.33%; padding-right: 8px; vertical-align: top;">
                <div style="border: 1px solid #3c3c3c; border-radius: 8px; padding: 14px 10px; text-align: center;">
                  <div style="font-size: 22px; font-weight: 700; color: #ef5552; line-height: 1.1;">${fmt(catalogue.titles)}</div>
                  <div style="font-size: 13px; color: #e8e8e8; margin-top: 4px;">titles</div>
                </div>
              </td>
              <td style="width: 33.33%; vertical-align: top;">
                <div style="border: 1px solid #3c3c3c; border-radius: 8px; padding: 14px 10px; text-align: center;">
                  <div style="font-size: 22px; font-weight: 700; color: #ef5552; line-height: 1.1;">${fmt(catalogue.hours)}</div>
                  <div style="font-size: 13px; color: #e8e8e8; margin-top: 4px;">hours of dialogue</div>
                </div>
              </td>
            </tr>
          </table>`;
}

function renderSignatureBlock(sender: Sender): string {
  const avatarUrl = escapeHTML(`${config.BASE_URL}${sender.avatarPath}`);
  const name = escapeHTML(sender.name);
  const profileUrl = escapeHTML(sender.profileUrl);
  return `<table role="presentation" style="border-collapse: collapse; margin: 16px 0 0;"><tr>
            <td style="vertical-align: middle; padding-right: 10px;">
              <img src="${avatarUrl}" alt="${name}" width="40" height="40" style="width: 40px; height: 40px; border-radius: 20px; display: block;" />
            </td>
            <td style="vertical-align: middle; font-size: 14px; color: #a8a8a8; line-height: 1.35;">${name}<br /><a href="${profileUrl}" style="color: #8a8a8a; font-size: 13px; text-decoration: none;">Co-founder of Nadeshiko</a></td>
          </tr></table>`;
}

function splitTableRow(line: string): string[] {
  return line
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim());
}

function isMarkdownTable(lines: string[]): boolean {
  if (lines.length < 2) return false;
  if (!lines.every((line) => line.startsWith('|') && line.endsWith('|'))) return false;
  const separatorCells = splitTableRow(lines[1] ?? '');
  return separatorCells.length > 0 && separatorCells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function renderMarkdownTable(lines: string[]): string {
  const headers = splitTableRow(lines[0] ?? '');
  const bodyRows = lines.slice(2).map(splitTableRow);
  const headHtml = headers.map((cell) => `<th style="${TABLE_HEADER_CELL}">${inline(cell)}</th>`).join('');
  const bodyHtml = bodyRows
    .map((row) => {
      const cells = headers.map((_, idx) => `<td style="${TABLE_CELL}">${inline(row[idx] ?? '')}</td>`).join('');
      return `<tr>${cells}</tr>`;
    })
    .join('\n            ');
  return `<table role="presentation" style="${TABLE}">
            <thead><tr>${headHtml}</tr></thead>
            <tbody>${bodyHtml}</tbody>
          </table>`;
}

/** Blank lines delimit paragraphs, so copy authors need not write `<p>` markup. */
export function renderCopyBlock(markdown: string, ctx?: CopyRenderContext): string {
  const chunks = markdown.trim().split(/\n\s*\n/);

  return chunks
    .map((chunk) => {
      const lines = chunk
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

      if (lines.length === 0) return '';

      // Reusable welcome-style email blocks (available in broadcasts and any editable email template).
      if (lines.length === 1) {
        const single = lines[0] ?? '';
        if (single === '{{discord}}') {
          return renderDiscordBlock(ctx?.discordUrl ?? DEFAULT_DISCORD_INVITE_URL);
        }
        if (single === '{{stats}}') {
          return renderStatsBlock(ctx?.catalogue);
        }
        if (single === '{{signature}}') {
          return renderSignatureBlock(ctx?.sender ?? SENDERS[0]);
        }
        if (/^([-*_])\1{2,}$/.test(single)) {
          return '<hr style="border: 0; border-top: 1px solid #3c3c3c; margin: 20px 0;" />';
        }
      }

      // Markdown table: header row + separator row (`| --- | --- |`) + optional body rows.
      if (isMarkdownTable(lines)) {
        return renderMarkdownTable(lines);
      }

      // Treat a chunk as a list only when every line is a bullet; mixed chunks remain paragraphs.
      if (lines.length > 0 && lines.every((line) => line.startsWith('- '))) {
        const items = lines
          .map((line) => `<li style="${LIST_ITEM}">${inline(line.slice(2))}</li>`)
          .join('\n            ');

        return `<ul style="${LIST}">\n            ${items}\n          </ul>`;
      }

      // `> ` emits the styled note; require the space so a blank marker line does not turn the whole chunk into visible
      // `&gt;` text.
      if (lines.every((line) => line === '>' || line.startsWith('> '))) {
        const note = lines
          .filter((line) => line !== '>')
          .map((line) => inline(line.slice(2)))
          .join('<br />\n            ');

        return `<p class="expiry-note">${note}</p>`;
      }

      // Clickable image `[![alt](imgUrl)](linkUrl)` or standalone image `![alt](imgUrl)`.
      if (lines.length === 1) {
        const line = lines[0] ?? '';
        const linkedImg = /^\[!\[([^\]]*)\]\(([^)\s]+)\)\]\(([^)\s]+)\)$/.exec(line);
        if (linkedImg) {
          const alt = escapeHTML(linkedImg[1] ?? '');
          const imgUrl = resolveEmailUrl(linkedImg[2] ?? '');
          const linkUrl = resolveEmailUrl(linkedImg[3] ?? '');
          if (imgUrl && linkUrl) {
            return `<p style="margin: 0 0 16px; text-align: center;"><a href="${escapeHTML(linkUrl)}" style="text-decoration: none;"><img src="${escapeHTML(imgUrl)}" alt="${alt}" style="max-width: 100%; height: auto; border-radius: 8px; border: 1px solid #3c3c3c; display: block; margin: 0 auto;" /></a></p>`;
          }
        }
        const imgMatch = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(line);
        if (imgMatch) {
          const alt = escapeHTML(imgMatch[1] ?? '');
          const resolvedUrl = resolveEmailUrl(imgMatch[2] ?? '');
          if (resolvedUrl) {
            return `<p style="margin: 0 0 16px; text-align: center;"><img src="${escapeHTML(resolvedUrl)}" alt="${alt}" style="max-width: 100%; height: auto; border-radius: 8px; border: 1px solid #3c3c3c; display: block; margin: 0 auto;" /></p>`;
          }
        }
      }

      // Render the single `#` title as the card’s styled `<h1>`.
      if (lines[0]?.startsWith('# ')) {
        const title = `<h1 class="card-title">${inline(lines[0].slice(2))}</h1>`;
        const rest = lines.slice(1).join(' ');

        return rest ? `${title}\n          <p style="${PARAGRAPH}">${inline(rest)}</p>` : title;
      }

      // `##` is a larger section heading inside standalone Markdown emails (such as broadcasts).
      if (lines[0]?.startsWith('## ')) {
        const heading = `<p style="${SECTION_HEADING}">${inline(lines[0].slice(3))}</p>`;
        const rest = lines.slice(1).join(' ');

        return rest ? `${heading}\n          <p style="${PARAGRAPH}">${inline(rest)}</p>` : heading;
      }

      // `###` is a section heading -- the bold line above a paragraph, not an
      // `<h3>`, because these sit inside a card that already has its own title.
      if (lines[0]?.startsWith('### ')) {
        const heading = `<p style="${HEADING}">${inline(lines[0].slice(4))}</p>`;
        const rest = lines.slice(1).join(' ');

        return rest ? `${heading}\n          <p style="${PARAGRAPH}">${inline(rest)}</p>` : heading;
      }

      return `<p style="${PARAGRAPH}">${inline(lines.join(' '))}</p>`;
    })
    .filter(Boolean)
    .join('\n          ');
}

/** `## name` opens a named block that runs until the next block, keeping copy files readable top to bottom. */
export function parseCopy(source: string, ctx?: CopyRenderContext): Record<string, string> {
  const blocks: Record<string, string> = {};
  let current: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (current) blocks[current] = renderCopyBlock(buffer.join('\n'), ctx);
    buffer = [];
  };

  for (const line of source.split('\n')) {
    const heading = /^##\s+([\w.-]+)\s*$/.exec(line);
    if (heading?.[1]) {
      flush();
      current = heading[1];
      continue;
    }
    buffer.push(line);
  }
  flush();

  return blocks;
}

/** Raw template interpolation is reserved for generated, already-escaped markup; never pass reader or database
 * values through it. Admin overrides from `NotificationSetting.bodyOverride` merge on top of the repo markdown. */
export async function loadCopy(name: string, overrideMarkdown?: string | null): Promise<Record<string, string>> {
  // Merge shared blocks first and the email’s own blocks second, so local copy overrides shared copy.
  const [sharedRaw, ownRaw] = await Promise.all([readRaw('shared'), readRaw(name)]);
  let override = overrideMarkdown;
  if (override === undefined && isRegistryKind(name)) {
    const setting = await getNotificationSetting(name);
    override = setting.bodyOverride;
  }
  const needsStats =
    sharedRaw.includes('{{stats}}') || ownRaw.includes('{{stats}}') || Boolean(override?.includes('{{stats}}'));
  const ctx: CopyRenderContext = {
    catalogue: needsStats ? await catalogueSize().catch(() => null) : null,
    sender: SENDERS[0],
  };

  const shared = sharedRaw ? parseCopy(sharedRaw, ctx) : {};
  const own = ownRaw ? parseCopy(ownRaw, ctx) : {};
  const extra = override ? parseCopy(override, ctx) : {};

  return Object.fromEntries(
    Object.entries({ ...shared, ...own, ...extra }).map(([key, html]) => [`copy.${key}`, html]),
  );
}

async function readRaw(name: string): Promise<string> {
  const file = path.join(import.meta.dirname, 'copy', `${name}.md`);

  try {
    return await fs.promises.readFile(file, 'utf-8');
  } catch (error) {
    // Only a missing shared file is survivable; an email with no copy at all is
    // a broken message and should say so loudly rather than send blank.
    if (name === 'shared' && (error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}
