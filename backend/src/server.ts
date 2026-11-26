/**
 * Veto AI backend — HTTP entry point.
 *
 * Reads PORT (default 8787) from the environment and serves the Backend app.
 */

import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Backend, defaultConfig } from './app';

// Load .env file from backend directory if it exists
const envPath = path.join(__dirname, '..', '.env');
try {
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    envContent.split('\n').forEach(line => {
      const [key, ...valueParts] = line.split('=');
      if (key && !key.startsWith('#')) {
        const value = valueParts.join('=').trim();
        if (value && !process.env[key]) {
          process.env[key] = value;
        }
      }
    });
  }
} catch (error) {
  // Silently ignore .env loading errors
  console.warn('[veto-ai] Could not load .env file:', error instanceof Error ? error.message : 'Unknown error');
}

const PORT = Number(process.env.PORT ?? 8787);

const backend = new Backend(defaultConfig());

const server = http.createServer((req, res) => {
  void backend.handle(req, res);
});

server.listen(PORT, async () => {
  // eslint-disable-next-line no-console
  console.log(`[veto-ai] backend listening on http://localhost:${PORT}`);

  // Start Telegram polling if configured for local development
  if (backend.telegram.isConfigured() && !process.env.TELEGRAM_WEBHOOK_URL) {
    try {
      await backend.telegram.startPolling();
      console.log('[TELEGRAM] Long-polling mode enabled for local development');
    } catch (error) {
      console.warn('[TELEGRAM] Failed to start polling:', error instanceof Error ? error.message : 'Unknown error');
    }
  }
});

// Graceful shutdown handling
process.on('SIGINT', () => {
  console.log('\n[veto-ai] Shutting down gracefully...');
  backend.telegram.stopPolling();
  server.close(() => {
    console.log('[veto-ai] Server closed');
    process.exit(0);
  });
});

process.on('SIGTERM', () => {
  console.log('\n[veto-ai] Received SIGTERM, shutting down gracefully...');
  backend.telegram.stopPolling();
  server.close(() => {
    console.log('[veto-ai] Server closed');
    process.exit(0);
  });
});

export { backend, server };
