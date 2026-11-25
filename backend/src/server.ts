/**
 * Veto AI backend — HTTP entry point.
 *
 * Reads PORT (default 8787) from the environment and serves the Backend app.
 */

import * as http from 'node:http';
import { Backend, defaultConfig } from './app';

const PORT = Number(process.env.PORT ?? 8787);

const backend = new Backend(defaultConfig());

const server = http.createServer((req, res) => {
  void backend.handle(req, res);
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`[veto-ai] backend listening on http://localhost:${PORT}`);
});

export { backend, server };
