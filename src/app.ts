import express, { type Express } from 'express';

/**
 * Builds the Express application without binding to a port.
 * Keeping construction separate from `listen()` lets tests drive the app
 * in-process with Supertest, and lets server.ts own process lifecycle concerns.
 */
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  return app;
}
