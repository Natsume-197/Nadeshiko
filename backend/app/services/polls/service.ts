import { In, type EntityManager } from 'typeorm';
import type { t_Poll } from 'generated/models';
import {
  Poll,
  PollAudience,
  PollOption,
  PollVote,
  POLL_MAX_OPTIONS,
  POLL_MIN_OPTIONS,
  type User,
  UserRoleType,
} from '@app/models';
import { AccessDeniedError, DuplicateKeyError, InvalidRequestError, NotFoundError } from '@app/errors';
import { canUseCustomTheme } from '@app/services/themes/customTheme';

/** Who is looking at a poll, worked out once per request. Null user: signed out. */
export interface PollViewer {
  user: Pick<User, 'id' | 'role'> | null;
  isPatron: boolean;
}

export async function pollViewer(user: Pick<User, 'id' | 'role'> | null): Promise<PollViewer> {
  return { user, isPatron: user ? await canUseCustomTheme(user) : false };
}

function isAdmin(viewer: PollViewer): boolean {
  return viewer.user?.role === UserRoleType.ADMIN;
}

function mayVoteIn(poll: Poll, viewer: PollViewer): boolean {
  return poll.audience === PollAudience.ALL || viewer.isPatron;
}

/** The option ids each viewer picked, per poll. */
async function votesOf(userId: number | undefined, pollIds: number[]): Promise<Map<number, number[]>> {
  const byPoll = new Map<number, number[]>();
  if (!userId || pollIds.length === 0) return byPoll;
  const rows = await PollVote.find({
    where: { userId, pollId: In(pollIds) },
    select: { pollId: true, optionId: true },
  });
  for (const row of rows) byPoll.set(row.pollId, [...(byPoll.get(row.pollId) ?? []), row.optionId]);
  return byPoll;
}

function toPollJSON(poll: Poll, viewer: PollViewer, picked: number[] | undefined, now: Date): t_Poll {
  const options = [...(poll.options ?? [])].sort((a, b) => a.position - b.position);
  const isOpen = poll.isOpen(now);
  const voted = picked !== undefined && picked.length > 0;
  const showCounts = voted || !isOpen || isAdmin(viewer);
  const allowed = mayVoteIn(poll, viewer);
  return {
    id: poll.publicId,
    question: poll.question,
    multiple: poll.multiple,
    audience: poll.audience,
    closesAt: poll.closesAt ? poll.closesAt.toISOString() : null,
    isOpen,
    voterCount: poll.voterCount,
    options: options.map((option) => ({
      id: option.publicId,
      label: option.label,
      voteCount: showCounts ? option.voteCount : null,
    })),
    myVote: voted ? options.filter((option) => picked.includes(option.id)).map((option) => option.publicId) : null,
    canVote: Boolean(viewer.user) && allowed && !voted && isOpen,
    restricted: !allowed,
    createdAt: poll.createdAt.toISOString(),
  };
}

export async function toOnePollJSON(poll: Poll, viewer: PollViewer): Promise<t_Poll> {
  const picked = await votesOf(viewer.user?.id, [poll.id]);
  return toPollJSON(poll, viewer, picked.get(poll.id), new Date());
}

export async function toPollsJSON(polls: Poll[], viewer: PollViewer): Promise<t_Poll[]> {
  const picked = await votesOf(
    viewer.user?.id,
    polls.map((poll) => poll.id),
  );
  const now = new Date();
  return polls.map((poll) => toPollJSON(poll, viewer, picked.get(poll.id), now));
}

async function loadPoll(where: { id: number } | { publicId: string }): Promise<Poll> {
  const poll = await Poll.findOne({ where, relations: { options: true } });
  if (!poll) throw new NotFoundError('Poll not found');
  return poll;
}

export async function listPolls(
  status: 'OPEN' | 'CLOSED',
  page: number,
  take: number,
): Promise<{ polls: Poll[]; total: number }> {
  const qb = Poll.createQueryBuilder('p').leftJoinAndSelect('p.options', 'o');
  // The app's clock, not SQL now(): inside a transaction now() is the transaction's start, and `isOpen()` uses ours.
  const now = new Date();
  if (status === 'OPEN') {
    qb.where('(p.closesAt IS NULL OR p.closesAt > :now)', { now }).orderBy('p.createdAt', 'DESC');
  } else {
    qb.where('p.closesAt <= :now', { now }).orderBy('p.closesAt', 'DESC');
  }
  qb.addOrderBy('p.id', 'DESC');
  const [polls, total] = await qb
    .skip((page - 1) * take)
    .take(take)
    .getManyAndCount();
  return { polls, total };
}

export async function listAllPolls(page: number, take: number): Promise<{ polls: Poll[]; total: number }> {
  const [polls, total] = await Poll.createQueryBuilder('p')
    .leftJoinAndSelect('p.options', 'o')
    .orderBy('p.createdAt', 'DESC')
    .addOrderBy('p.id', 'DESC')
    .skip((page - 1) * take)
    .take(take)
    .getManyAndCount();
  return { polls, total };
}

/** Cast a vote: once per account, final. Counters move in the same transaction as the vote rows. */
export async function votePoll(viewer: PollViewer, publicId: string, optionPublicIds: string[]): Promise<Poll> {
  const user = viewer.user;
  if (!user) throw new AccessDeniedError('Sign in to vote.');
  const poll = await loadPoll({ publicId });
  if (!poll.isOpen()) throw new InvalidRequestError('This poll is closed.');
  if (!mayVoteIn(poll, viewer)) {
    throw new AccessDeniedError('This poll is for Nadeshiko patrons. Link an active Patreon membership.');
  }

  const unique = [...new Set(optionPublicIds)];
  if (unique.length === 0 || (!poll.multiple && unique.length !== 1)) {
    throw new InvalidRequestError(poll.multiple ? 'Pick at least one option.' : 'Pick exactly one option.');
  }
  const options = (poll.options ?? []).filter((option) => unique.includes(option.publicId));
  if (options.length !== unique.length) throw new InvalidRequestError('Unknown option for this poll.');

  await Poll.getRepository().manager.transaction(async (manager: EntityManager) => {
    // Serialise one account's votes on one poll: two quick clicks must not both pass the "already voted" check.
    await manager.query('SELECT pg_advisory_xact_lock($1, $2)', [poll.id, user.id]);
    if (await manager.existsBy(PollVote, { pollId: poll.id, userId: user.id })) {
      throw new DuplicateKeyError('You have already voted in this poll.');
    }
    await manager.insert(
      PollVote,
      options.map((option) => ({ pollId: poll.id, optionId: option.id, userId: user.id })),
    );
    await manager.increment(PollOption, { id: In(options.map((option) => option.id)) }, 'voteCount', 1);
    await manager.increment(Poll, { id: poll.id }, 'voterCount', 1);
  });
  return loadPoll({ id: poll.id });
}

function cleanLabels(labels: string[]): string[] {
  const cleaned = labels.map((label) => label.trim());
  if (cleaned.some((label) => label.length === 0)) throw new InvalidRequestError('Options cannot be empty.');
  if (cleaned.length < POLL_MIN_OPTIONS || cleaned.length > POLL_MAX_OPTIONS) {
    throw new InvalidRequestError(`A poll has ${POLL_MIN_OPTIONS} to ${POLL_MAX_OPTIONS} options.`);
  }
  if (new Set(cleaned.map((label) => label.toLowerCase())).size !== cleaned.length) {
    throw new InvalidRequestError('Two options are the same.');
  }
  return cleaned;
}

function cleanQuestion(question: string): string {
  const cleaned = question.trim();
  if (!cleaned) throw new InvalidRequestError('The question cannot be empty.');
  return cleaned;
}

function parseClosesAt(value: string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new InvalidRequestError('Invalid close date.');
  return date;
}

export interface PollInput {
  question: string;
  options: string[];
  multiple?: boolean;
  audience?: PollAudience;
  closesAt?: string | null;
}

export async function createPoll(createdByUserId: number, input: PollInput): Promise<Poll> {
  const question = cleanQuestion(input.question);
  const labels = cleanLabels(input.options);
  const closesAt = parseClosesAt(input.closesAt);
  if (closesAt && closesAt.getTime() <= Date.now()) throw new InvalidRequestError('The close date is in the past.');

  const id = await Poll.getRepository().manager.transaction(async (manager) => {
    const poll = await manager.save(
      manager.create(Poll, {
        question,
        multiple: input.multiple ?? false,
        audience: input.audience ?? PollAudience.ALL,
        closesAt,
        createdByUserId,
      }),
    );
    await manager.insert(
      PollOption,
      labels.map((label, position) => ({ pollId: poll.id, label, position })),
    );
    return poll.id;
  });
  return loadPoll({ id });
}

export interface PollPatch {
  question?: string;
  options?: string[];
  multiple?: boolean;
  audience?: PollAudience;
  closesAt?: string | null;
  closeNow?: boolean;
}

export async function updatePoll(publicId: string, patch: PollPatch): Promise<Poll> {
  const poll = await loadPoll({ publicId });
  const changesShape = patch.options !== undefined || patch.multiple !== undefined || patch.audience !== undefined;
  if (changesShape && poll.voterCount > 0) {
    throw new DuplicateKeyError('Options, answers and audience cannot change once someone has voted.');
  }
  const labels = patch.options !== undefined ? cleanLabels(patch.options) : undefined;

  await Poll.getRepository().manager.transaction(async (manager) => {
    const fields: Partial<Poll> = {};
    if (patch.question !== undefined) fields.question = cleanQuestion(patch.question);
    if (patch.multiple !== undefined) fields.multiple = patch.multiple;
    if (patch.audience !== undefined) fields.audience = patch.audience;
    if (patch.closesAt !== undefined) fields.closesAt = parseClosesAt(patch.closesAt);
    if (patch.closeNow) fields.closesAt = new Date();
    if (Object.keys(fields).length > 0) await manager.update(Poll, { id: poll.id }, fields);
    if (labels) {
      // Re-checked under the transaction: a vote that landed since the read above keeps its options.
      if (await manager.existsBy(PollVote, { pollId: poll.id })) {
        throw new DuplicateKeyError('Options cannot change once someone has voted.');
      }
      await manager.delete(PollOption, { pollId: poll.id });
      await manager.insert(
        PollOption,
        labels.map((label, position) => ({ pollId: poll.id, label, position })),
      );
    }
  });
  return loadPoll({ id: poll.id });
}

export async function deletePoll(publicId: string): Promise<void> {
  const result = await Poll.delete({ publicId });
  if (!result.affected) throw new NotFoundError('Poll not found');
}
