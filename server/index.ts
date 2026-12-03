import { createApplication } from './application.js';
import { loadConfig } from './config.js';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
    return;
  }

  const application = await createApplication(config);
  const address = await application.start();

  console.info(`web-terminal listening on http://${address.host}:${address.port}`);
  console.info(`login: http://${address.host === '0.0.0.0' ? '127.0.0.1' : address.host}:${address.port}/login`);
  console.info(`state: ${config.stateDir}`);
  console.info(`shell: ${config.shell}`);

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.info(`Received ${signal}; shutting down`);
    const forceTimer = setTimeout(() => {
      console.error('Shutdown timed out; forcing exit');
      process.exit(1);
    }, 5000);
    forceTimer.unref();
    application
      .close()
      .then(() => {
        clearTimeout(forceTimer);
        process.exit(0);
      })
      .catch((error: unknown) => {
        console.error('Shutdown failed:', error);
        process.exit(1);
      });
  };

  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
  process.on('SIGHUP', () => {
    shutdown('SIGHUP');
  });
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection:', reason);
  });
}

main().catch((error: unknown) => {
  console.error('Failed to start web-terminal:', error);
  process.exit(1);
});
