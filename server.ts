import 'dotenv/config';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  createApiApp,
  hydrateFromSheets,
  runScheduledDiscordCheck,
} from './server/app.js';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  await hydrateFromSheets(true);

  const app = createApiApp();

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SpeedNet Rupsha Billing Portal running on http://localhost:${PORT}`);
    // Run initial Discord check shortly after boot, then check every 60 seconds
    setTimeout(() => void runScheduledDiscordCheck(), 4000);
    setInterval(() => void runScheduledDiscordCheck(), 60_000);
  });
}

startServer();
