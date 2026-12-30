import type { MigrationInterface, QueryRunner } from 'typeorm';

/** What a deck could say of its cards before there were profiles. */
const CARD_KEYS = ['template', 'front', 'backSound', 'hideTranslation', 'picture'];
/** All that a profile says, as it was for whoever had not chosen. */
const USUAL = {
  template: 'nadeshiko',
  textSize: 'normal',
  front: 'word',
  frontReading: 'never',
  picture: 'back',
  scenes: 'best',
  hideTranslation: true,
  pitch: true,
  rank: false,
  kanji: true,
  standing: false,
  dictionaries: null,
  frontSound: 'none',
  backSound: 'scene',
  soundSpeed: 1,
};
const NAME_LENGTH = 40;

type Json = Record<string, unknown>;
interface Profile {
  id: number;
  name: string;
  look: Json;
}

const pick = (from: Json, keys: readonly string[]): Json =>
  Object.fromEntries(keys.flatMap((key) => (key in from ? [[key, from[key]]] : [])));

/**
 * How the cards of a deck are is a profile now, with a name, that several decks can share: "profiles" in the options of
 * the reader and "profile" in the settings of the deck. A deck that had its own design, front, sound, translation or
 * picture gets a profile with its name, which looks the same. The ones of a reader that look alike share it.
 */
export class StudyCardProfiles1801700000000 implements MigrationInterface {
  name = 'StudyCardProfiles1801700000000';

  public async up(db: QueryRunner): Promise<void> {
    const decks: Array<{ id: number; user_id: number; name: string; settings: Json; options: Json | null }> =
      await db.query(
        `SELECT d.id, d.user_id, d.name, d.settings, s.options
           FROM "StudyDeck" d LEFT JOIN "StudySettings" s ON s.user_id = d.user_id
          WHERE d.settings ?| $1::text[] ORDER BY d.user_id, d.position, d.id DESC FOR UPDATE OF d`,
        [CARD_KEYS],
      );
    const readers = new Map<number, Profile[]>();
    let id = Date.now();
    for (const deck of decks) {
      const profiles = readers.get(deck.user_id) ?? [];
      readers.set(deck.user_id, profiles);
      const look = { ...USUAL, ...pick(deck.options ?? {}, Object.keys(USUAL)), ...pick(deck.settings, CARD_KEYS) };
      const same = profiles.find((profile) => JSON.stringify(profile.look) === JSON.stringify(look));
      const profile = same ?? { id: id++, name: [...deck.name].slice(0, NAME_LENGTH).join('').trim(), look };
      if (!same) profiles.push(profile);
      await db.query(
        `UPDATE "StudyDeck" SET settings = (settings - $2::text[]) || jsonb_build_object('profile', $3::bigint)
          WHERE id = $1`,
        [deck.id, CARD_KEYS, profile.id],
      );
    }
    for (const [reader, profiles] of readers) {
      await db.query(
        `INSERT INTO "StudySettings" (user_id, options) VALUES ($1, jsonb_build_object('profiles', $2::jsonb))
         ON CONFLICT (user_id) DO UPDATE SET options = "StudySettings".options || EXCLUDED.options`,
        [reader, JSON.stringify(profiles)],
      );
    }
  }

  public async down(db: QueryRunner): Promise<void> {
    await db.query(
      `UPDATE "StudyDeck" d
          SET settings = (d.settings - 'profile') || COALESCE(
                (SELECT jsonb_object_agg(said.key, said.value)
                   FROM "StudySettings" s, jsonb_array_elements(s.options->'profiles') profile,
                        jsonb_each(profile->'look') said
                  WHERE s.user_id = d.user_id AND profile->'id' = d.settings->'profile' AND said.key = ANY($1::text[])),
                '{}')
        WHERE d.settings ? 'profile'`,
      [CARD_KEYS],
    );
    await db.query(`UPDATE "StudySettings" SET options = options - 'profiles' WHERE options ? 'profiles'`);
  }
}
