import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { closePool } from './db.js';
import { rateLimit } from './middleware/rateLimit.js';
import { apiRouter } from './routes/api.js';
import { authRouter } from './routes/auth.js';

const app = express();

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(
  cors({
    origin: config.corsOrigin.split(',').map((s) => s.trim()),
    credentials: true,
  }),
);
app.use(express.json({ limit: '2mb' }));
app.use(rateLimit);

app.use('/api/v1/auth', authRouter);
app.use('/api/v1', apiRouter);

app.get('/', (_req, res) => {
  res.json({
    name: 'AGBTech Portfolio Project Management Planner API',
    version: '1.0.0',
    docs: '/api/v1/rbac/schema',
    health: '/api/v1/health',
  });
});

const server = app.listen(config.port, () => {
  console.log(`[AGBTech Planner API] running on http://localhost:${config.port} (driver=${config.dbDriver})`);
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
