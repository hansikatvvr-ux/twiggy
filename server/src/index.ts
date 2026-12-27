import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { config, PROJECT_ROOT } from './config.js';
import { getDb } from './db.js';
import { ensureDemoUser } from './auth.js';
import { handleMcpRequest } from './mcp/server.js';
import { apiRouter } from './routes/api.js';
import { resumeActiveOrderSimulations } from './services/simulator.js';
import { resolveActiveLlm } from './agent/llm.js';

export function createApp() {
  const app = express();
  app.use(
    cors(
      config.corsOrigins.length > 0
        ? { origin: config.corsOrigins }
        : undefined,
    ),
  );
  // Minimal zero-dependency security headers (safe for SPA, SSE, and Streamable HTTP MCP)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  // Commerce, Auth, SSE & Genie API
  app.use('/api', apiRouter);

  // Remote Streamable HTTP MCP endpoint (authenticated per user with Bearer token)
  app.all('/mcp', (req, res) => {
    void handleMcpRequest(req, res);
  });

  // Serve built Genie web app if present
  const webDist = path.join(PROJECT_ROOT, 'web', 'dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        name: 'Twiggy Commerce API + MCP Server',
        endpoints: {
          health: '/api/health',
          eval_token: 'POST /api/eval/token',
          mcp: 'POST /mcp (Authorization: Bearer <token>)',
        },
        note: 'Run "npm run build:web" to serve the Genie web UI on this port.',
      });
    });
  }

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).includes('index.');
if (isMain) {
  const db = getDb();
  const restCount = (db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number }).c;
  const dishCount = (db.prepare('SELECT COUNT(*) as c FROM dishes').get() as { c: number }).c;
  ensureDemoUser();
  resumeActiveOrderSimulations();

  const llm = resolveActiveLlm();
  const app = createApp();
  app.listen(config.port, config.host, () => {
    console.log(`
  Twiggy + Genie server running!
  ───────────────────────────────────────────────
  Web UI / API : http://localhost:${config.port}
  MCP Endpoint : http://localhost:${config.port}/mcp
  Eval Token   : POST http://localhost:${config.port}/api/eval/token
  Database     : ${restCount} restaurants, ${dishCount} dishes (${config.dbPath})
  Agent Engine : ${llm.provider} (${llm.model})
  Demo Login   : demo@twiggy.in / twiggy-demo-password
  ───────────────────────────────────────────────
`);
  });
}
