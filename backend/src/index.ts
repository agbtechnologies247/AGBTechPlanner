import { createApp } from './app.js';
import { assertProductionConfig, config } from './config.js';
import { closePool } from './db.js';
import { initPostgresPersistence } from './store/postgresPersistence.js';

// Refuse to start in production if secrets are missing or still use dev defaults
assertProductionConfig();

async function main() {
  if (config.dbDriver === 'postgres') {
    await initPostgresPersistence();
  }

  const app = createApp();

  const server = app.listen(config.port, () => {
    console.log(
      `[AGBTech Planner API] running on http://localhost:${config.port} (env=${config.nodeEnv}, driver=${config.dbDriver}, demoMode=${config.demoMode})`,
    );
  });

  async function shutdown() {
    console.log('Shutting down gracefully...');
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
  }

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('[AGBTech Planner API] Fatal startup error:', err);
  process.exit(1);
});
