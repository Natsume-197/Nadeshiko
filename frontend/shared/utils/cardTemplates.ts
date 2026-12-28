/**
 * The community card templates a reader can study with, next to ours. Each one is a fixed release, read before it was
 * added; where it is downloaded from is in `cards/packages.ts`.
 */
export const CARD_TEMPLATES = {
  kiku: {
    name: 'Kiku',
    version: '2.1.0',
    license: 'MIT',
    project: 'https://github.com/youyoumu/kiku',
  },
  lapis: {
    name: 'Lapis',
    version: '1.7.0',
    license: 'GPL-3.0',
    project: 'https://github.com/donkuri/lapis',
  },
  senren: {
    name: 'Senren',
    version: '5.1.0',
    license: 'GPL-3.0',
    project: 'https://github.com/BrenoAqua/Senren',
  },
} as const;

export type CardTemplateId = keyof typeof CARD_TEMPLATES;

export const CARD_TEMPLATE_IDS = Object.keys(CARD_TEMPLATES) as CardTemplateId[];

export const isCardTemplate = (value: unknown): value is CardTemplateId =>
  typeof value === 'string' && Object.hasOwn(CARD_TEMPLATES, value);

/** Raise it whenever `npm run cards:fetch` comes to write anything else for a version it already had. */
const REVISION = 1;

/** Where a template's files are on the card host. Browsers keep them for a year: what an address has never changes. */
export const cardTemplatePath = (id: CardTemplateId) => `/t/${id}/${CARD_TEMPLATES[id].version}-${REVISION}/`;
