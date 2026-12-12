export type AnkiTemplate = { name: string; Front: string; Back: string };

export function readCardDesign(response: unknown) {
  // AnkiConnect multi can return raw results or versioned envelopes.
  const unwrap = (entry: unknown) => (entry && typeof entry === 'object' && 'result' in entry ? entry.result : entry);
  const results = (response as { result?: unknown[] } | null)?.result;
  const templates = unwrap(results?.[0]);
  const css = (unwrap(results?.[1]) as { css?: unknown } | null)?.css;
  if (!templates || typeof css !== 'string') return null;
  const cards: AnkiTemplate[] = [];
  for (const [name, entry] of Object.entries(templates)) {
    const card = entry as Partial<AnkiTemplate> | null;
    if (typeof card?.Front === 'string' && typeof card.Back === 'string') {
      cards.push({ name, Front: card.Front, Back: card.Back });
    }
  }
  return cards.length ? { cards, css } : null;
}

export function escapeCardText(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

// Render common Anki substitutions without treating interpolated field values as template code.
export function renderCardSide(source: string, fields: Map<string, string>, back: boolean) {
  const sections: boolean[] = [true];
  let html = '';
  for (const chunk of source.split(/(\{\{[^{}]+\}\})/g)) {
    if (!chunk.startsWith('{{') || !chunk.endsWith('}}')) {
      if (sections.at(-1)) html += chunk;
      continue;
    }
    const key = chunk.slice(2, -2).trim();
    if (key.startsWith('/')) {
      if (sections.length > 1) sections.pop();
      continue;
    }
    if (key.startsWith('#') || key.startsWith('^')) {
      const filled = !!fields.get(key.slice(1).trim())?.trim();
      sections.push(!!sections.at(-1) && (key[0] === '#' ? filled : !filled));
      continue;
    }
    if (!sections.at(-1)) continue;
    const filters = key.split(':');
    const name = filters.pop()?.trim() ?? '';
    let value = fields.get(name) ?? '';
    for (const filter of filters.reverse()) {
      if (filter === 'text') value = value.replace(/<[^>]*>/g, '');
      if (filter === 'hint' && value && !back) value = escapeCardText(name);
      if (filter === 'cloze')
        value = value.replace(/\{\{c(\d+)::(.+?)(?:::(.*?))?\}\}/gs, (_, n, answer, hint) =>
          n !== '1' ? answer : `<span class="cloze">${back ? answer : `[${hint || '...'}]`}</span>`,
        );
      if (['furigana', 'kanji', 'kana'].includes(filter)) {
        value = value.replace(/ ?([^\s<>[\]]+)\[([^\]]+)\]/g, (_, word, kana) =>
          filter === 'kana' ? kana : filter === 'kanji' ? word : `<ruby>${word}<rt>${kana}</rt></ruby>`,
        );
      }
    }
    html += value;
  }
  return html;
}

// Only for a sandboxed srcdoc. Anki templates and user-entered field HTML are untrusted.
export function cardDocument(
  card: AnkiTemplate,
  css: string,
  values: Map<string, string>,
  back: boolean,
  ordinal: number,
  night: boolean,
  localImages?: ReadonlyMap<string, string>,
) {
  const fields = new Map(values);
  fields.set('Card', escapeCardText(card.name));
  const front = renderCardSide(card.Front, fields, false);
  fields.set('FrontSide', front);
  const template = document.createElement('template');
  template.innerHTML = back ? renderCardSide(card.Back, fields, true) : front;
  for (const node of template.content.querySelectorAll(
    'script,meta,base,link,iframe,object,embed,form,svg,math,template',
  ))
    node.remove();
  for (const node of template.content.querySelectorAll('*')) {
    for (const attr of Array.from(node.attributes)) {
      if (/^(on|href|target|action|formaction|srcset|ping|autofocus)/i.test(attr.name)) node.removeAttribute(attr.name);
    }
  }
  if (localImages) {
    for (const image of template.content.querySelectorAll('img')) {
      const raw = image.getAttribute('src') ?? '';
      let filename = raw;
      try {
        filename = decodeURIComponent(raw).normalize('NFC');
      } catch {
        /* Literal percent sign. */
      }
      const url = localImages.get(filename);
      if (url?.startsWith('data:image/')) image.setAttribute('src', url);
      else image.remove();
    }
  }
  const mode = night ? 'nightMode night_mode' : '';
  return `<!doctype html><html class="${mode}"><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https://cdn.nadeshiko.co ${location.origin}/assets/supporters/smart/confess.webp; base-uri 'none'; form-action 'none'">
    <style>:where(body){margin:16px;background:${night ? '#2f2f31' : 'white'};color:${night ? 'white' : 'black'};font:20px Arial;text-align:center}img{max-width:100%}
    ${css.replace(/<\/style/gi, '<\\/style')}</style></head>
    <body class="card card${ordinal} ${mode}"><div id="qa">${template.innerHTML}</div></body></html>`;
}
