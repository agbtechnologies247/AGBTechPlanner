import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { rateLimit } from './middleware/rateLimit.js';
import { apiRouter } from './routes/api.js';
import { authRouter } from './routes/auth.js';
import { githubPublicWebhookRouter } from './routes/githubRoutes.js';
import { postgresPersistMiddleware } from './store/postgresPersistence.js';

export function createApp() {
  const app = express();

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    }),
  );
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  app.use(rateLimit);
  app.use(postgresPersistMiddleware);

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/integrations', githubPublicWebhookRouter);
  app.use('/api/v1', apiRouter);

  app.get('/', (_req, res) => {
    res.json({
      name: 'AGBTech Portfolio Project Management Planner API',
      version: '1.0.0',
      health: '/api/v1/health',
    });
  });

  return app;
}
