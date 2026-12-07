// Import `boot` before config so dotenv and fatal handlers are installed before environment validation; otherwise `npm
// run dev` dies with a raw ZodError.
import '@config/boot';
import http, { type Server } from 'node:http';
import { SERVER_HEADERS_TIMEOUT_MS, SERVER_KEEP_ALIVE_TIMEOUT_MS } from '@brigadasos/nadeshiko-shared/serverKeepAlive';
import { buildApplication } from '@config/application';
import { config } from '@config/config';
import { getAppEnvironment } from '@config/environment';
import { listenHost } from '@config/listenHost';
import { runInitializers, runShutdownInitializers } from '@config/initializers';
import type { RuntimeContext } from '@config/initializers/types';
import { logger } from '@config/log';
import { shutdownTelemetry } from '@config/telemetry';

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

async function startServer(context: RuntimeContext, port: number, host: string | undefined): Promise<Server> {
  return await new Promise<Server>((resolve, reject) => {
    const server = http.createServer(context.app);
    server.keepAliveTimeout = SERVER_KEEP_ALIVE_TIMEOUT_MS;
    server.headersTimeout = SERVER_HEADERS_TIMEOUT_MS;
    const onListening = () => resolve(server);
    // No host (development, production) keeps Node's wildcard bind. Local passes 127.0.0.1.
    if (host) server.listen(port, host, onListening);
    else server.listen(port, onListening);
    server.on('error', reject);
  });
}

async function startRuntime(): Promise<void> {
  const app = buildApplication();
  const context: RuntimeContext = {
    app,
    server: null,
  };

  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    logger.info({ signal }, 'Received shutdown signal, shutting down gracefully');

    try {
      try {
        if (context.server) {
          await closeServer(context.server);
        }
        await runShutdownInitializers(context);
      } finally {
        await shutdownTelemetry();
      }
      logger.info('Shutdown complete');
      process.exit(0);
    } catch (error) {
      logger.error(error, 'Error during shutdown');
      process.exit(1);
    }
  };

  try {
    await runInitializers(context);

    const environment = getAppEnvironment(config.ENVIRONMENT);

    logger.info('===================================');
    logger.info(`Current environment: [${environment}]`);

    // Require the internal proxy secret at boot: without it all proxied callers share the proxy IP bucket and acquire a
    // hidden capacity cliff. Kamal health checks fail the deploy safely before traffic shifts.
    if (!config.INTERNAL_PROXY_SECRET && config.ENVIRONMENT !== 'local') {
      throw new Error(
        'INTERNAL_PROXY_SECRET is not set: the per-IP rate limiter cannot recognise our own frontend, ' +
          'so all internal traffic would share a single bucket. Set it to the same value as the ' +
          "frontend's NUXT_INTERNAL_PROXY_SECRET.",
      );
    }

    context.server = await startServer(context, config.PORT, listenHost(environment));
    logger.info(`API listening on port ${config.PORT}`);

    process.on('SIGTERM', () => {
      void shutdown('SIGTERM');
    });
    process.on('SIGINT', () => {
      void shutdown('SIGINT');
    });
  } catch (error) {
    logger.error(error, 'Unable to start application runtime');

    try {
      await runShutdownInitializers(context);
    } catch (shutdownError) {
      logger.error(shutdownError, 'Error while rolling back failed startup');
    }

    try {
      await shutdownTelemetry();
    } catch (telemetryError) {
      logger.error(telemetryError, 'Error while shutting down telemetry after failed startup');
    }

    process.exit(1);
  }
}

void startRuntime();
