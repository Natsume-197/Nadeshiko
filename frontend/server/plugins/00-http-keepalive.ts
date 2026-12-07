// Timeouts shared with the API. Both have to sit above kamal-proxy's 90s idle pool or the proxy
// reuses a socket Node already closed (#657, #666). The numbers live in serverKeepAlive.ts.
import {
  KAMAL_PROXY_IDLE_MS,
  SERVER_HEADERS_TIMEOUT_MS,
  SERVER_KEEP_ALIVE_TIMEOUT_MS,
} from '@brigadasos/nadeshiko-shared/serverKeepAlive';

export { KAMAL_PROXY_IDLE_MS, SERVER_HEADERS_TIMEOUT_MS, SERVER_KEEP_ALIVE_TIMEOUT_MS };

interface KeepAliveServer {
  keepAliveTimeout: number;
  headersTimeout: number;
}

const configuredServers = new WeakSet<KeepAliveServer>();

export function configureServerKeepAlive(server: unknown): boolean {
  if (!server || typeof server !== 'object') return false;
  const candidate = server as Partial<KeepAliveServer>;
  if (typeof candidate.keepAliveTimeout !== 'number' || typeof candidate.headersTimeout !== 'number') {
    return false;
  }
  const httpServer = candidate as KeepAliveServer;
  if (configuredServers.has(httpServer)) return false;

  httpServer.keepAliveTimeout = SERVER_KEEP_ALIVE_TIMEOUT_MS;
  httpServer.headersTimeout = SERVER_HEADERS_TIMEOUT_MS;
  configuredServers.add(httpServer);
  return true;
}

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    const socket = event.node?.req?.socket as { server?: unknown } | undefined;
    configureServerKeepAlive(socket?.server);
  });
});
