import type { RequestHandler } from 'express';
import { AppDataSource } from '@config/database';
import { AuthCredentialsInvalidError } from '@app/errors';
import { ApiPermission } from '@app/models';
import { linkOfKey } from '@app/services/anki/links';
import { requireApiKeyAuth } from './authentication';
import { requirePermissions } from './authorization';

const requireAnkiLink: RequestHandler = async (req, _res, next) => {
  const link = await linkOfKey(AppDataSource, req.auth?.apiKey?.id ?? '');
  if (!link) throw new AuthCredentialsInvalidError('This Anki is no longer linked.');
  req.ankiLinkId = link;
  next();
};

/** Only the key of a linked Anki. Its limit is its own: these routes do not spend the reader's monthly quota. */
export const requireAnkiAddon: RequestHandler[] = [
  requireApiKeyAuth,
  requirePermissions(ApiPermission.USE_ANKI_ADDON),
  requireAnkiLink,
];
