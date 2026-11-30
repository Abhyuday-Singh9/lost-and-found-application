const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { env } = require('./config/env');
const routes = require('./routes');
const healthRouter = require('./routes/health');
const { errorHandler, notFoundHandler } = require('./middleware/error');
const { dirs } = require('./services/imageService');
const logger = require('./utils/logger');

const app = express();
app.disable('x-powered-by');
if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
app.use(
  cors({
    credentials: true,
    origin(origin, cb) {
      // No Origin header = same-origin / curl / server-to-server. Otherwise must be on the allowlist.
      if (!origin || env.CORS_ORIGIN_LIST.includes(origin)) return cb(null, true);
      return cb(null, false);
    },
  }),
);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

// Minimal request log: method, path (no query string, no body), status, duration.
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => logger.info({ method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start }, 'req'));
  next();
});

// Sanitised PUBLIC photos only; the private directory is never mounted. Non-executable, nosniff.
app.use(
  '/api/uploads/public',
  express.static(dirs.public, {
    index: false,
    dotfiles: 'deny',
    setHeaders(res) {
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'public, max-age=86400');
    },
  }),
);

app.use('/health', healthRouter); // guide path
app.use('/api', routes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
