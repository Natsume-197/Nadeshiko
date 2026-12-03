import type { Request } from 'express';
import type { ListPolls, VotePoll } from 'generated/routes/polls';
import type { CreateAdminPoll, DeleteAdminPoll, ListAdminPolls, UpdateAdminPoll } from 'generated/routes/admin';
import { PollAudience, User } from '@app/models';
import { assertUser, resolveOptionalSessionUserId } from '@app/middleware/authentication';
import {
  createPoll,
  deletePoll,
  listAllPolls,
  listPolls as listPollsPage,
  pollViewer,
  toOnePollJSON,
  toPollsJSON,
  updatePoll,
  votePoll as castVote,
} from '@app/services/polls/service';

/** The reader on a public route: the session middleware's user when it ran, else the session cookie if any. */
async function optionalUser(req: Request): Promise<Pick<User, 'id' | 'role'> | null> {
  if (req.user) return req.user;
  const userId = await resolveOptionalSessionUserId(req);
  if (!userId) return null;
  return User.findOne({ where: { id: userId }, select: { id: true, role: true } });
}

export const listPolls: ListPolls = async ({ query }, respond, req) => {
  const viewer = await pollViewer(await optionalUser(req));
  const { polls, total } = await listPollsPage(query.status ?? 'OPEN', query.page ?? 1, query.take ?? 20);
  return respond.with200().body({ items: await toPollsJSON(polls, viewer), total });
};

export const votePoll: VotePoll = async ({ params, body }, respond, req) => {
  const viewer = await pollViewer(assertUser(req));
  const poll = await castVote(viewer, params.pollId, body.optionIds);
  return respond.with200().body(await toOnePollJSON(poll, viewer));
};

export const listAdminPolls: ListAdminPolls = async ({ query }, respond, req) => {
  const viewer = await pollViewer(assertUser(req));
  const { polls, total } = await listAllPolls(query.page ?? 1, query.take ?? 50);
  return respond.with200().body({ items: await toPollsJSON(polls, viewer), total });
};

export const createAdminPoll: CreateAdminPoll = async ({ body }, respond, req) => {
  const user = assertUser(req);
  const poll = await createPoll(user.id, { ...body, audience: body.audience as PollAudience | undefined });
  return respond.with201().body(await toOnePollJSON(poll, await pollViewer(user)));
};

export const updateAdminPoll: UpdateAdminPoll = async ({ params, body }, respond, req) => {
  const poll = await updatePoll(params.pollId, { ...body, audience: body.audience as PollAudience | undefined });
  return respond.with200().body(await toOnePollJSON(poll, await pollViewer(assertUser(req))));
};

export const deleteAdminPoll: DeleteAdminPoll = async ({ params }, respond) => {
  await deletePoll(params.pollId);
  return respond.with204();
};
