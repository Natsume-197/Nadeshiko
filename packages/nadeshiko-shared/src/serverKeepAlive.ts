/**
 * Timeouts the API and the Nuxt server both have to keep above kamal-proxy.
 *
 * The proxy reuses an upstream socket for 90s (Go's http.Transport idle pool). Node closes
 * keep-alive sockets after 5s, so the proxy's next POST arrived on a socket this process had
 * already dropped and came back as a 502. That was fixed once on the API
 * (38f32c30) and again on Nitro, by copying the API's 120s (3f04a7d1, #657, #666). The two
 * copies are this module now. Fetch `keepalive` on individual requests is a separate flag.
 *
 * `headersTimeout` has to be greater than `keepAliveTimeout` or Node closes the socket while
 * reading the next request's headers.
 */

export const KAMAL_PROXY_IDLE_MS = 90_000;

export const SERVER_KEEP_ALIVE_TIMEOUT_MS = 120_000;

export const SERVER_HEADERS_TIMEOUT_MS = SERVER_KEEP_ALIVE_TIMEOUT_MS + 5_000;

function assertProxyHeadroom(keepAlive: number, headers: number, proxyIdle: number): void {
  if (keepAlive <= proxyIdle) {
    throw new Error('SERVER_KEEP_ALIVE_TIMEOUT_MS must exceed KAMAL_PROXY_IDLE_MS');
  }
  if (headers <= keepAlive) {
    throw new Error('SERVER_HEADERS_TIMEOUT_MS must exceed SERVER_KEEP_ALIVE_TIMEOUT_MS');
  }
}

assertProxyHeadroom(SERVER_KEEP_ALIVE_TIMEOUT_MS, SERVER_HEADERS_TIMEOUT_MS, KAMAL_PROXY_IDLE_MS);
