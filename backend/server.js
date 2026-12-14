/* Inventory Management System backend server.
 * Online/multi-user mode: MongoDB Atlas is the shared production database.
 */
// Load dotenv first; validation below must read the real environment values.
require('./config/env');
const { validateStartupConfig } = require('./config/validateConfig');
validateStartupConfig();

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { exec } = require('child_process');
const express = require('express');
const cors = require('cors');

const { connectDB, disconnectDB } = require('./config/db');
const { DATA_DIR, PID_FILE, ensureDirs } = require('./config/paths');
const { bootstrapDatabase } = require('./services/bootstrapService');
const { createAutomaticBackupIfDue } = require('./services/backupService');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { apiLimiter } = require('./middleware/rateLimiter');
const { sanitize } = require('./middleware/sanitize');

const app = express();
const PORT = Number(process.env.PORT) || 5000;
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const APP_NAME = process.env.APP_NAME || 'Inventory Management System';
const STARTED_AT = new Date();
let dbReady = false;

app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1' || process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

const normalizeOrigin = (value) => String(value || '').trim().replace(/\/+$/, '');
const configuredOrigins = (process.env.CLIENT_URL || '')
  .split(',')
  .map((o) => normalizeOrigin(o))
  .filter(Boolean);
const allowedOrigins = configuredOrigins.length
  ? configuredOrigins
  : ['http://127.0.0.1:5173', 'http://localhost:5173', `http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`];

const corsOptions = {
  origin(origin, callback) {
    // Non-browser/server-to-server requests have no Origin header.
    if (!origin) return callback(null, true);
    const normalized = normalizeOrigin(origin);
    if (allowedOrigins.includes(normalized)) return callback(null, true);
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Shutdown-Token']
};

app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '3mb' }));
app.use(express.urlencoded({ extended: false, limit: process.env.JSON_BODY_LIMIT || '3mb' }));
app.use(sanitize);

// ---------------------------------------------------------------------------
// Health / system endpoints
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({
    success: true,
    message: 'API is running',
    app: APP_NAME,
    database: dbReady ? 'connected' : 'connecting',
    databaseMode: 'atlas',
    uptimeSeconds: Math.round((Date.now() - STARTED_AT.getTime()) / 1000)
  });
});

app.get('/health', (_req, res) => res.redirect(307, '/api/health'));

const isLoopback = (address = '') =>
  address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';

app.post('/api/system/shutdown', (req, res) => {
  const token = req.get('x-shutdown-token') || '';
  const expected = process.env.SHUTDOWN_TOKEN || '';
  const valid = expected.length > 0 && token.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));

  if (!isLoopback(req.socket.remoteAddress) || !valid) {
    return res.status(403).json({ success: false, message: 'Shutdown is not allowed.' });
  }
  res.json({ success: true, message: 'Shutting down...' });
  setTimeout(() => gracefulShutdown('shutdown-request'), 200);
});

app.use('/api', apiLimiter);

// ---------------------------------------------------------------------------
// API routes (kept dual-mounted so existing clients continue to work)
// ---------------------------------------------------------------------------
const mount = (base, routeFile) => {
  const handler = require(routeFile);
  app.use(base, handler);
  if (base.startsWith('/api/')) app.use(base.slice(4), handler);
  else app.use(`/api${base}`, handler);
};

mount('/auth', './routes/authRoutes');
mount('/dashboard', './routes/dashboardRoutes');
mount('/notifications', './routes/notificationRoutes');
mount('/users', './routes/userRoutes');
mount('/roles', './routes/roleRoutes');
mount('/products', './routes/productRoutes');
mount('/categories', './routes/categoryRoutes');
mount('/suppliers', './routes/supplierRoutes');
mount('/customers', './routes/customerRoutes');
mount('/stock', './routes/stockRoutes');
mount('/sales', './routes/saleRoutes');
mount('/orders', './routes/orderRoutes');
mount('/on-demand', './routes/onDemandRoutes');
mount('/payments', './routes/paymentRoutes');
mount('/loans', './routes/loanRoutes');
mount('/expenses', './routes/expenseRoutes');
mount('/purchases', './routes/purchaseRoutes');
mount('/supplier-debts', './routes/supplierDebtRoutes');
mount('/supplier-payments', './routes/supplierPaymentRoutes');
mount('/reports', './routes/reportRoutes');
mount('/financial', './routes/financialRoutes');
mount('/audit-logs', './routes/auditLogRoutes');
mount('/settings', './routes/settingRoutes');
mount('/backups', './routes/backupRoutes');

// ---------------------------------------------------------------------------
// Production frontend (bundled React app served from the same local server)
// ---------------------------------------------------------------------------
const frontendDist = process.env.FRONTEND_DIST || path.join(__dirname, '..', 'frontend', 'dist');
const indexHtml = path.join(frontendDist, 'index.html');

if (fs.existsSync(indexHtml)) {
  app.use(express.static(frontendDist, {
    index: false,
    maxAge: '1h',
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
    }
  }));
  app.get(/^(?!\/api(?:\/|$)).*/, (req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(indexHtml);
  });
} else {
  app.get('/', (_req, res) => {
    res.status(503).json({
      success: false,
      message: 'Frontend build not found. Run "npm run build" in the frontend folder, then restart the application.'
    });
  });
}

app.use(notFound);
app.use(errorHandler);

// ---------------------------------------------------------------------------
// Startup / shutdown
// ---------------------------------------------------------------------------
let server = null;

const writePidFile = () => {
  try {
    fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');
  } catch (err) {
    // Hosting providers use ephemeral filesystems; a PID file is optional there.
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[startup] Could not write PID file:', err.message);
    }
  }
};

const removePidFile = () => {
  try {
    if (fs.existsSync(PID_FILE)) {
      const pid = Number(fs.readFileSync(PID_FILE, 'utf8'));
      if (pid === process.pid) fs.unlinkSync(PID_FILE);
    }
  } catch {
    /* ignore */
  }
};

const openBrowser = (url) => {
  if (process.env.OPEN_BROWSER !== '1') return;
  const command = process.platform === 'win32'
    ? `cmd /c start "" "${url}"`
    : process.platform === 'darwin'
      ? `open "${url}"`
      : `xdg-open "${url}"`;
  exec(command, (err) => {
    if (err) console.warn('[startup] Could not open the browser automatically:', err.message);
  });
};

const checkExistingServer = () => new Promise((resolve) => {
  const req = http.get({ host: HOST, port: PORT, path: '/api/health', timeout: 1200 }, (res) => {
    let body = '';
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => {
      try {
        const json = JSON.parse(body);
        resolve(json?.app === APP_NAME ? json : null);
      } catch {
        resolve(null);
      }
    });
  });
  req.on('timeout', () => { req.destroy(); resolve(null); });
  req.on('error', () => resolve(null));
});

const gracefulShutdown = async (reason = 'signal') => {
  console.log(`\n[startup] Shutting down (${reason})...`);
  removePidFile();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  try {
    await disconnectDB();
  } catch {
    /* ignore */
  }
  process.exit(0);
};

const start = async () => {
  ensureDirs();
  console.log(`${APP_NAME} — starting...`);

  const existing = await checkExistingServer();
  if (existing) {
    console.log(`[startup] ${APP_NAME} is already running at http://${HOST}:${PORT}.`);
    openBrowser(`http://${HOST}:${PORT}`);
    process.exit(0);
  }

  await connectDB();
  dbReady = true;

  const isProduction = process.env.NODE_ENV === 'production';

  await bootstrapDatabase();
  console.log('[startup] Database ready (all existing data preserved).');

  try {
    await createAutomaticBackupIfDue();
  } catch (err) {
    console.warn('[backup] Automatic backup skipped:', err.message);
  }

  await new Promise((resolve, reject) => {
    server = app.listen(PORT, HOST, resolve);
    server.once('error', reject);
  });

  writePidFile();
  const url = `http://${HOST}:${PORT}`;
  console.log(`[startup] ${APP_NAME} is ready at ${url}`);
  if (!isProduction) console.log(`[startup] Data folder: ${DATA_DIR}`);
  console.log('[startup] Close this window or press Ctrl+C to stop the application.');
  if (!isProduction) openBrowser(url);
};

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  process.on(signal, () => { gracefulShutdown(signal); });
}

process.on('unhandledRejection', (err) => {
  console.error('[error] Unhandled promise rejection:', err);
});

start().catch((err) => {
  console.error('\n============================================================');
  console.error(' STARTUP FAILED');
  console.error('============================================================');
  console.error(err.message || err);
  console.error('\nThe application could not start. Check the message above.');
  console.error('No local MongoDB fallback will be used while Atlas is configured.');
  console.error('============================================================\n');
  process.exit(1);
});
