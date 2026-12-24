// Throwaway stand-in for the backend: sample sentences, real parser and rule output (data.json).
import http from 'node:http';
import { readFileSync } from 'node:fs';
const { rows, catalog } = JSON.parse(readFileSync(new URL('./data.json', import.meta.url)));
const CDN = 'https://cdn.nadeshiko.co/sample';
const media = { publicId: 'samplemedia1', slug: 'muestra', nameJa: '見本の話', nameRomaji: 'Mihon no Hanashi', nameEn: 'Sample Story', category: 'ANIME', airingFormat: 'TV', airingStatus: 'FINISHED', coverUrl: `${CDN}/cover.webp`, bannerUrl: `${CDN}/banner.webp`, startDate: '2024-01-01', genres: [], episodeCount: 1, segmentCount: rows.length, studio: '', seasonName: 'WINTER', seasonYear: 2024 };
const segments = rows.map((r, i) => ({ id: i + 1, publicId: `samplesent0${i}`, status: 'ACTIVE', position: i + 1, startTimeMs: 65000 * (i + 1), endTimeMs: 65000 * (i + 1) + 3200, episode: 1, episodeTitle: null, externalVideoId: null, mediaId: 1, mediaPublicId: media.publicId, textJa: { content: r.text, highlight: null, tokens: r.tokens }, textEn: { content: r.en, highlight: null, isMachineTranslated: false }, textEs: { content: r.es, highlight: null, isMachineTranslated: false }, contentRating: 'SAFE', urls: { imageUrl: `${CDN}/${i}.webp`, audioUrl: `${CDN}/${i}.mp3`, videoUrl: `${CDN}/${i}.mp4` } }));
const who = (q) => /session_token=(\w+)/.exec(q.headers.cookie ?? '')?.[1];
http.createServer((q, s) => {
  let b = '';
  q.on('data', (c) => (b += c));
  q.on('end', () => {
    const p = q.url.split('?')[0];
    const user = who(q);
    console.log(q.method, q.url, user ?? '-', b.slice(0, 400));
    const j = (o, c = 200, h = {}) => { s.writeHead(c, { 'content-type': 'application/json', ...h }); s.end(JSON.stringify(o)); };
    if (p === '/v1/auth/get-session') return j(user ? { user: { id: `u-${user}`, name: 'Lector', email: 'lector@example.com', role: 'USER', createdAt: '2025-01-01T00:00:00Z', preferences: {} }, session: { id: `s-${user}`, token: 't', createdAt: '2025-01-01T00:00:00Z' } } : null);
    if (p === '/v1/user/grammar-usage') return j({ day: new Date().toISOString().slice(0, 10), combos: user === 'spent' ? ['a|', 'b|', 'c|', 'd|', 'e|'] : ['nagara|', 'tai|'], limit: 5, unlimited: false });
    if (p === '/v1/search' || p === '/v1/search/stats') {
      const slug = /"grammar":\s*\["([a-z0-9-]+)"/.exec(b)?.[1];
      const access = slug && (user === 'spent' ? 'limited-patreon' : user ? 'trial' : 'limited-sign-in');
      const found = segments.filter((_, i) => !slug || access !== 'trial' || rows[i].matches.some((m) => m.slug === slug));
      const marked = slug && access === 'trial' ? found.map((s) => ({ ...s, textJa: { ...s.textJa, matchSpans: rows[s.id - 1].matches.filter((m) => m.slug === slug).map(({ b, e }) => ({ b, e, kind: 'grammar' })) } })) : found;
      const h = access ? { 'X-Grammar-Access': access } : {};
      if (p.endsWith('stats')) return j({ media: [{ mediaPublicId: media.publicId, matchCount: found.length, episodeHits: [], ...media }], categories: [{ category: 'ANIME', count: found.length, realCount: found.length }], includes: { media: { [media.publicId]: media } } }, 200, h);
      return j({ segments: marked, includes: { media: { [media.publicId]: media } }, pagination: { hasMore: false, cursor: null, estimatedTotalHits: found.length, estimatedTotalHitsRelation: 'EXACT' } }, 200, h);
    }
    if (p === '/v1/grammar/searchable') return j({ points: catalog });
    const m = /^\/v1\/media\/segments\/samplesent0(\d)\/grammar$/.exec(p);
    if (m && rows[m[1]]) return j({ matches: rows[m[1]].matches.map(({ slug, b, e }) => ({ slug, b, e })) });
    j({ error: 'nope' }, 404);
  });
}).listen(5000, () => console.log('up'));
