import type { DataSource } from 'typeorm';
import { type AddonState, OLDEST_ADDON } from '@brigadasos/nadeshiko-shared/ankiAddon';
import type { User } from '@app/models/User';
import { addonDecks } from './deck/deck';
import { loadWords, reviewDecks } from './decks';
import { historyOfLink } from './history';
import { isOnHold } from './hold';
import { countWaiting } from './outbox';
import { countOwnWaiting } from './own';
import { countKept } from '@app/services/study/own/fromAnki';

/** What the reader lets the add-on bring. Everything, until they say otherwise. */
export function optionsOf(preferences: User['preferences'] | null): AddonState['options'] {
  const { words = true, reviews = true } = preferences?.ankiAddon ?? {};
  return { words, reviews };
}

/** Everything the add-on needs to know before it works. All of it is set up on the site. */
export async function addonState(
  db: DataSource,
  { id, username, preferences }: Pick<User, 'id' | 'username' | 'preferences'>,
  linkId: string,
): Promise<AddonState> {
  const words = await loadWords(db, id);
  const [readFrom, waiting, onHold, history, decks, own, kept] = await Promise.all([
    reviewDecks(db, id, words),
    countWaiting(db, id),
    isOnHold(db),
    historyOfLink(db, linkId),
    addonDecks(db, id),
    countOwnWaiting(db, id),
    countKept(db, id),
  ]);
  return {
    account: { name: username },
    options: optionsOf(preferences),
    words,
    ...readFrom,
    profiles: (preferences?.ankiProfiles ?? []).flatMap(({ deck, model, key, fields = [], tags = [] }) =>
      deck && model ? [{ deck, model, key: key ?? null, fields, tags }] : [],
    ),
    waiting,
    onHold,
    minVersion: OLDEST_ADDON,
    history,
    decks,
    own,
    kept,
  };
}
