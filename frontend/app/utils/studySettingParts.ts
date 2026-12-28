/** The settings that have a window of their own, by the name that an address can open them with. */
export const SETTING_PARTS = [
  'look',
  'shows',
  'sound',
  'days',
  'advanced',
  'slipping',
  'keys',
  'breaks',
  'anki',
  'data',
] as const;
export type SettingPart = (typeof SETTING_PARTS)[number];

export const isSettingPart = (name: string): name is SettingPart => (SETTING_PARTS as readonly string[]).includes(name);
