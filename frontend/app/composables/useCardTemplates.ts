import { CARD_TEMPLATE_IDS, type CardTemplateId, cardTemplatePath, isCardTemplate } from '#shared/utils/cardTemplates';
import type { CardTemplate } from '~/utils/studyTemplate';

const loading = new Map<string, Promise<CardTemplate>>();

/** The community templates, on the host that keeps them apart from the site. Without that host there are none. */
export function useCardTemplates() {
  const { cardOrigin } = useRuntimeConfig().public;
  const offered: readonly CardTemplateId[] = cardOrigin ? CARD_TEMPLATE_IDS : [];
  const folder = (id: CardTemplateId) => `${cardOrigin}${cardTemplatePath(id)}`;

  /** The template to draw a reader's cards with; null for ours, and for one that is not here any more. */
  const templateOf = (choice: string | undefined): CardTemplateId | null =>
    isCardTemplate(choice) && offered.includes(choice) ? choice : null;

  /** Its text: changed to draw on the site, or `original` to take away. */
  function load(id: CardTemplateId, original = false): Promise<CardTemplate> {
    const url = `${folder(id)}${original ? 'note-type' : 'site'}.json`;
    let text = loading.get(url);
    if (!text) {
      text = $fetch<CardTemplate>(url);
      loading.set(url, text);
      text.catch(() => loading.delete(url));
    }
    return text;
  }

  return { offered, folder, templateOf, load };
}
