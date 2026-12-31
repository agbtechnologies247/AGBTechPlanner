import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { rateLimit } from './middleware/rateLimit.js';
import { apiRouter } from './routes/api.js';
import { authRouter } from './routes/auth.js';
import { githubPublicWebhookRouter } from './routes/githubRoutes.js';
import { slackPublicRouter } from './routes/slackRoutes.js';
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
  // Required for Slack slash commands & interactive buttons (application/x-www-form-urlencoded)
  app.use(
    express.urlencoded({
      extended: false,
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
  app.use('/api/v1/integrations', slackPublicRouter);
  app.use('/api/v1', apiRouter);

  app.get('/', (_req, res) => {
    res.json({
      name: 'AGBTech Portfolio Project Management Planner API',
      version: '1.0.0',
      health: '/api/v1/health',
    });
  });

  // JSON 404 handler (never return Express default HTML error pages)
  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found', message: 'Route not found.' });
  });

  // Global JSON error handler (handles malformed JSON, payload limits, and unexpected errors
  // without leaking HTML error pages or stack traces to clients).
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const e = err as { type?: string; status?: number; statusCode?: number; body?: unknown; message?: string };
    const status = e.status ?? e.statusCode;

    if (e.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in e)) {
      res.status(400).json({ error: 'invalid_json', message: 'Malformed JSON request body.' });
      return;
    }
    if (e.type === 'entity.too.large' || status === 413) {
      res.status(413).json({ error: 'payload_too_large', message: 'Request body exceeds maximum allowed size.' });
      return;
    }
    if (typeof status === 'number' && status >= 400 && status < 500) {
      res.status(status).json({ error: 'bad_request', message: 'Invalid request.' });
      return;
    }

    console.error('[API error]', err);
    res.status(500).json({ error: 'internal_error', message: 'An unexpected error occurred.' });
  });

  return app;
}
