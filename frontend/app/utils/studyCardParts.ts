import { mdiCheck, mdiFormatSize, mdiHelpCircleOutline, mdiImageOutline, mdiVolumeHigh } from '@mdi/js';

/** The pages of the settings of the cards, in order, with the key of their name. */
export const CARD_PARTS = [
  { id: 'look', icon: mdiFormatSize, name: 'study.settings.design' },
  { id: 'front', icon: mdiHelpCircleOutline, name: 'study.settings.frontSide' },
  { id: 'scene', icon: mdiImageOutline, name: 'study.settings.scenes' },
  { id: 'answer', icon: mdiCheck, name: 'study.settings.answerSide' },
  { id: 'sound', icon: mdiVolumeHigh, name: 'study.settings.sound' },
] as const;
export type CardPart = (typeof CARD_PARTS)[number]['id'];
export const partName = (part: CardPart) => CARD_PARTS.find(({ id }) => id === part)?.name ?? '';
