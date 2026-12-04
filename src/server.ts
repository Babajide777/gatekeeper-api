import { createApp } from './app.js';

// Temporary entry point for Step 1. Step 2 replaces this with validated config,
// structured logging and graceful shutdown.
const port = Number(process.env.PORT ?? 4000);

createApp().listen(port, () => {
  process.stdout.write(`gatekeeper-api listening on :${port}\n`);
});
