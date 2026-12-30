/** Setup of the `unit` project, whose files run several at a time: they get addresses of Postgres and Elasticsearch
 * where nothing listens, and a file that tries to connect fails, even when its code swallows the connection error. */
import './testEnv';
import net from 'node:net';
import { afterAll } from 'vitest';

const NOBODY_LISTENS = { Postgres: 1, Elasticsearch: 2 };
process.env.POSTGRES_PORT = String(NOBODY_LISTENS.Postgres);
process.env.ELASTICSEARCH_HOST = `http://localhost:${NOBODY_LISTENS.Elasticsearch}`;

const reached = new Set<string>();

type Connect = (this: net.Socket, ...args: unknown[]) => net.Socket;
const connect = net.Socket.prototype.connect as Connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  // `connect(port)`, `connect({ port })`, or the list that `net.connect` has already put in order.
  const target = Array.isArray(args[0]) ? args[0][0] : args[0];
  const port = Number((target as { port?: unknown } | null)?.port ?? target);
  for (const [service, closed] of Object.entries(NOBODY_LISTENS)) if (port === closed) reached.add(service);
  return connect.apply(this, args);
} as typeof net.Socket.prototype.connect;

afterAll(() => {
  if (reached.size === 0) return;
  throw new Error(
    `This file tried to connect to ${[...reached].join(' and ')}, which the tests that run in parallel do not have. ` +
      'Use `setupTestSuite()`, mock the service, or add the file to ALSO_NEED_SERVICES in backend/vitest.config.ts.',
  );
});
