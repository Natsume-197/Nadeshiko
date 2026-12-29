import { CARD_TEMPLATES, type CardTemplateId } from '#shared/utils/cardTemplates';

/**
 * Where the community card templates come from: one fixed release of each, read before it was added. To move to a newer
 * one, read what changed, then change its address and checksum here and its version in `shared/utils/cardTemplates.ts`.
 * Any other change here needs a new revision there.
 *
 * Only the files a template needs are listed: their packages also carry sample cards with pictures and sound that
 * belong to other people, and those are never copied.
 */

export interface RemoteFile {
  url: string;
  sha256: string;
}

export interface TemplatePackage {
  package: RemoteFile;
  /** The note type to take from the package. */
  noteType: string;
  /** Its own files, as the package names them. */
  files: readonly string[];
  license: RemoteFile;
  /** Whose work it is, and whose is what comes inside. */
  credits: readonly string[];
  /** The license of what comes inside, when it is not the same. */
  otherLicense?: RemoteFile;
  /** Files from elsewhere: those it asks other sites for, and one in place of its own that was not free to share. */
  others?: ReadonlyArray<RemoteFile & { name: string }>;
  /** Its fonts by family, which the site loads in slices instead of whole. */
  fonts?: Readonly<Record<string, string>>;
  /** What has to change in its text to draw it on the site. An export always carries the original. */
  changes?: ReadonlyArray<readonly [from: string, to: string]>;
  /** What we changed, and the day we last did. The GPL asks to say both. */
  changed?: { on: string; what: string };
}

const FONT_AWESOME = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0-beta3';
const GPL3 = '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986';

export const TEMPLATE_PACKAGES = {
  kiku: {
    package: {
      url: 'https://github.com/youyoumu/kiku/releases/download/v2.1.0/Kiku_v2.1.0.apkg',
      sha256: 'e6a3f1d37ee530e07c02ea7f6d64d98f5702e9691c2ccc512ea288b372cef045',
    },
    noteType: 'Kiku',
    files: [
      '_kiku.css',
      '_kiku.js',
      '_kiku_back.html',
      '_kiku_db_main.tar',
      '_kiku_db_main_manifest.json',
      '_kiku_front.html',
      '_kiku_lazy.js',
      '_kiku_libs.js',
      '_kiku_plugin.css',
      '_kiku_plugin.js',
      '_kiku_shared.js',
      '_kiku_style.css',
      '_kiku_worker.js',
    ],
    license: {
      url: 'https://raw.githubusercontent.com/youyoumu/kiku/v2.1.0/LICENSE',
      sha256: '88bf0d716f4a14a37ba97c5dbda7bb187bbc01bd2d06282d23ef1d6ca393b85b',
    },
    credits: [
      'Copyright (c) 2025 youyoumu',
      'Built with, all of them under the same MIT license:',
      '- Solid: Copyright (c) 2016-2025 Ryan Carniato',
      '- Floating UI: Copyright (c) 2021 Floating UI contributors',
      '- Tailwind CSS: Copyright (c) Tailwind Labs, Inc.',
      '- daisyUI: Copyright (c) 2020 Pouya Saadeghi',
      'Its icons are from Lucide, with the ISC license, in full at the end.',
      'Its data (_kiku_db_main.tar) is made from:',
      '- JMdict, of the Electronic Dictionary Research and Development Group: https://www.edrdg.org/edrdg/licence.html',
      '  CC BY-SA 4.0: https://creativecommons.org/licenses/by-sa/4.0/',
      '- KanjiVG: Copyright (c) 2009-2026 Ulrich Apel: https://kanjivg.tagaini.net',
      '  CC BY-SA 3.0: https://creativecommons.org/licenses/by-sa/3.0/',
    ],
    otherLicense: {
      url: 'https://raw.githubusercontent.com/lucide-icons/lucide/e715245d62667c800e7f54c94b1b023692e900a3/LICENSE',
      sha256: 'b495047bd93a9b06913511076f504daba17d5bbeb3e0650f3bb53a4220329c57',
    },
  },
  lapis: {
    package: {
      url: 'https://github.com/donkuri/lapis/releases/download/1.7.0/Lapis.apkg',
      sha256: '85984f8c6f1263e2882c364bbbfdee4bce9e1e03f053a0a5b0ccc6cd90de0088',
    },
    noteType: 'Lapis',
    files: [],
    license: { url: 'https://raw.githubusercontent.com/donkuri/lapis/1.7.0/LICENSE', sha256: GPL3 },
    credits: ['Copyright (c) the authors of Lapis'],
  },
  senren: {
    package: {
      url: 'https://github.com/BrenoAqua/Senren/releases/download/v5.1.0/Senren.v5.1.0.apkg',
      sha256: '319367e09af9dfd698c3e1a953d404151222d6680ecf6b6acc5d68499578e659',
    },
    noteType: 'Senren',
    files: [
      '_KleeOne-SemiBold.ttf',
      '_NotoSansJP.ttf',
      '_NotoSerifJP.ttf',
      '_bookmark.svg',
      '_icon_image_black.svg',
      '_icon_image_white.svg',
      '_icon_immersion_kit.ico',
      '_icon_jisho_darkmode.png',
      '_icon_jisho_lightmode.png',
      '_icon_jpdb_darkmode.png',
      '_icon_jpdb_lightmode.png',
      '_icon_nadeshiko.ico',
      '_senren_deck_presets.js',
      '_senren_defaults_v5.1.0.css',
      '_senren_deferred_v5.1.0.js',
      '_senren_kanji_hover_v5.1.0.js',
      '_senren_presets.js',
      '_senren_settings_v5.1.0.css',
      '_senren_settings_v5.1.0.js',
    ],
    license: { url: 'https://raw.githubusercontent.com/BrenoAqua/Senren/v5.1.0/LICENSE', sha256: GPL3 },
    credits: [
      'Copyright (c) the authors of Senren',
      'Its fonts have the SIL Open Font License 1.1, in full at the end:',
      '- Klee One: Copyright 2020 The Klee Project Authors (https://github.com/fontworks-fonts/Klee)',
      "- Noto Sans JP: (c) 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'.",
      '- Noto Serif JP: (c) 2017-2024 Adobe (http://www.adobe.com/).',
      'Its icons are from Font Awesome Free: Copyright 2021-2024 Fonticons, Inc.',
      '(icons CC BY 4.0, fonts SIL OFL 1.1, code MIT: https://fontawesome.com/license/free)',
    ],
    otherLicense: {
      url: 'https://raw.githubusercontent.com/google/fonts/a881eac792f94326957e5796541b99ac9e434a52/ofl/kleeone/OFL.txt',
      sha256: 'e376b0df8e8a2345a9533db6f0a5333a1107975569ad9d1973a7ee557161ca38',
    },
    others: [
      // Its own is from Font Awesome Pro, which only its buyers may use. This one is free and has the same shape.
      {
        name: '_bookmark.svg',
        url: 'https://raw.githubusercontent.com/FortAwesome/Font-Awesome/6.7.2/svgs/solid/note-sticky.svg',
        sha256: 'e728947607772c164f722e387f26532c0b041c7b7fa6f47f304d59462da5a017',
      },
      {
        name: 'font-awesome/css/all.min.css',
        url: `${FONT_AWESOME}/css/all.min.css`,
        sha256: 'a361e7885c36bacb3fd9cb068da207c3b9329962cac022d06e28923939f575e8',
      },
      {
        name: 'font-awesome/webfonts/fa-solid-900.woff2',
        url: `${FONT_AWESOME}/webfonts/fa-solid-900.woff2`,
        sha256: '94e1bbc1c2a41ebc73fa5253fd563256c0035b4d69181e48f9aef9e474a11251',
      },
      {
        name: 'font-awesome/webfonts/fa-brands-400.woff2',
        url: `${FONT_AWESOME}/webfonts/fa-brands-400.woff2`,
        sha256: '33a252d6393cbd6debe0ac517229c7aa258a0ee68fc0253f8be6a7cee8b65ee9',
      },
    ],
    fonts: {
      klee: '_KleeOne-SemiBold.ttf',
      notosansjp: '_NotoSansJP.ttf',
      notoserifjp: '_NotoSerifJP.ttf',
    },
    changes: [[`${FONT_AWESOME}/css/all.min.css`, 'font-awesome/css/all.min.css']],
    changed: {
      on: '2026-12-22',
      what: 'its notes button has a free icon. Only on the site, its fonts load in slices and Font Awesome from there too',
    },
  },
} as const satisfies Record<CardTemplateId, TemplatePackage>;

/** What a changed copy says of itself. */
export const changeNotice = ({ on, what }: NonNullable<TemplatePackage['changed']>) =>
  `Changed by Nadeshiko (https://nadeshiko.co) on ${on}: ${what}.`;

/** What goes before the license in every copy of a template, on the site and in the decks for Anki. */
export function licenseNotice(id: CardTemplateId): string {
  const { name, version, license, project } = CARD_TEMPLATES[id];
  const { credits, changed }: TemplatePackage = TEMPLATE_PACKAGES[id];
  return [
    `${name} ${version}, a card design for Anki`,
    project,
    ...credits,
    '',
    changed ? changeNotice(changed) : 'Handed out unchanged by Nadeshiko (https://nadeshiko.co).',
    `License: ${license}, in full below.`,
    '',
  ].join('\n');
}
