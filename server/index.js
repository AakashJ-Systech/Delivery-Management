import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDataStore } from './services/dataStore.js';
import { createApiRouter } from './routes/api.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

export function createApp(dataDir) {
  const app = express();
  const dataStore = createDataStore(dataDir);

  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      projectsLoaded: dataStore.getProjects().length,
      questionsLoaded: dataStore.getQuestions().length,
      stagesLoaded: dataStore.getStages().length
    });
  });

  app.use('/api', createApiRouter(dataStore));

  // Explicit 404 JSON response for unmatched API routes.
  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'API endpoint not found.'
      }
    });
  });

  app.use(express.static(PUBLIC_DIR));

  // Consistent JSON error handler.
  app.use((err, _req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      res.status(400).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Malformed JSON request body.'
        }
      });
      return;
    }

    const status = err.status || 500;
    res.status(status).json({
      error: {
        code: err.code || 'INTERNAL_ERROR',
        message: err.message || 'An unexpected error occurred.',
        ...(err.details ? { details: err.details } : {})
      }
    });
  });

  return app;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.listen(port, () => {
    console.log(`Delivery Process Compliance Dashboard running on http://localhost:${port}`);
  });
}
