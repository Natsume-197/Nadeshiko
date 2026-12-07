/** Bind address for the API HTTP server.
 *
 * `server.listen(port)` with no host binds every interface. The `HOST` environment
 * variable is not read. Local development passes `127.0.0.1`. Development and
 * production return `undefined` so Node keeps the wildcard bind the proxy dials.
 */
export function listenHost(environment: string): string | undefined {
  if (environment === 'local') return '127.0.0.1';
  return undefined;
}
