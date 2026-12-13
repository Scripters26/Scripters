import express from 'express';
import fs from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, 'public');

const app = express();
app.disable('x-powered-by');

const PORT = Number(process.env.PORT) || 3000;

// Security headers middleware
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob:",
      "worker-src 'self' blob: https://cdnjs.cloudflare.com",
      "connect-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net",
      "frame-src 'self' blob:",
      "object-src 'self' blob:",
      "base-uri 'self'",
      "form-action 'self'"
    ].join('; ')
  );
  next();
});

const staticOptions = {
  acceptRanges: true,
  etag: true,
  lastModified: true,
  dotfiles: 'deny',
  setHeaders(res, filePath) {
    const lower = filePath.toLowerCase();
    if (lower.endsWith('.pdf')) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      return;
    }
    if (/\.(webp|png|jpg|jpeg|svg|ico|woff2?)$/i.test(lower)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return;
    }
    if (/\.(css|js)$/i.test(lower)) {
      res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    }
  },
};

// Prefer built public/ directory when present; otherwise serve explicit allowlisted directories/files only.
if (fs.existsSync(path.join(publicDir, 'index.html'))) {
  app.use(express.static(publicDir, staticOptions));
}

const allowedDirs = ['assets', 'frames', 'src', 'team', 'work'];
for (const dir of allowedDirs) {
  const dirPath = path.join(__dirname, dir);
  if (fs.existsSync(dirPath)) {
    app.use(`/${dir}`, express.static(dirPath, staticOptions));
  }
}

const allowedRootFiles = new Set([
  'index.html',
  'style.css',
  'main.js',
  'media.config.js',
  'robots.txt',
  'sitemap.xml',
]);

app.get('/:file', (req, res, next) => {
  const file = req.params.file;
  if (!allowedRootFiles.has(file)) return next();
  const target = path.join(__dirname, file);
  if (fs.existsSync(target)) {
    return res.sendFile(target, {
      headers: /\.(css|js)$/i.test(file)
        ? { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' }
        : {},
    });
  }
  return next();
});

app.get('/', (_req, res) => {
  const entry = fs.existsSync(path.join(publicDir, 'index.html'))
    ? path.join(publicDir, 'index.html')
    : path.join(__dirname, 'index.html');
  res.sendFile(entry);
});

app.use((_req, res) => {
  res.status(404).type('text/plain').send('Not Found');
});

app.use((err, _req, res, _next) => {
  console.error('Server error:', err);
  res.status(500).type('text/plain').send('Internal Server Error');
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Scripters server listening on http://0.0.0.0:${PORT}`);
});
server.on('error', (err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

export default app;
