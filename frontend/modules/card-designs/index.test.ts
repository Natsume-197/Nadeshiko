import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CARD_TEMPLATE_IDS, type CardTemplateId, cardTemplatePath } from '#shared/utils/cardTemplates';
import { bringDesigns, missingDesigns } from './index';

let root: string;
const logger = { info: vi.fn(), warn: vi.fn() };
const put = (id: CardTemplateId) => mkdirSync(join(root, 'cards/files', cardTemplatePath(id)), { recursive: true });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'card-designs-'));
  vi.clearAllMocks();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('downloads only when one is missing', async () => {
  const download = vi.fn(async () => CARD_TEMPLATE_IDS.forEach(put));
  put('lapis');
  expect(missingDesigns(root)).toEqual(['kiku', 'senren']);
  expect(await bringDesigns(root, download, logger)).toBe(true);
  expect(await bringDesigns(root, download, logger)).toBe(true);
  expect(download).toHaveBeenCalledTimes(1);
  expect(logger.warn).not.toHaveBeenCalled();
});

test('without a connection says why, and that only ours is offered', async () => {
  const download = async () => {
    throw Object.assign(new Error('Command failed'), { stderr: 'Could not download kiku\n' });
  };
  expect(await bringDesigns(root, download, logger)).toBe(false);
  const said = logger.warn.mock.calls.join('\n');
  expect(said).toContain('Could not download kiku');
  expect(said).toContain('only offers our own card design');
});
