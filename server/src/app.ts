import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import multer from 'multer';
import { env } from './config/env.js';
import { CLIENT_DIST_DIR } from './config/paths.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { errorHandler } from './middleware/error.js';
import authRoutes from './routes/auth.js';
import appsRoutes from './routes/apps.js';
import databaseRoutes from './routes/database.js';
import usersRoutes from './routes/users.js';
import groupsRoutes from './routes/groups.js';
import statsRoutes from './routes/stats.js';
import adminRoutes from './routes/admin.js';
import chatRoutes from './routes/chat.js';
import notificationsRoutes from './routes/notifications.js';
import requestsRoutes from './routes/requests.js';
import storeRoutes from './routes/store.js';
import storeStaticRoutes, { storeSubdomain } from './routes/storeStatic.js';
import hostedRoutes from './routes/hosted.js';
import shareRoutes from './routes/share.js';
import contentRoutes from './routes/content.js';
import { contentHost } from './utils/contentOrigin.js';
import { COOKIE_NAME } from './utils/jwt.js';
import mobileRoutes from './routes/mobile.js';
import ssoRoutes from './routes/sso.js';
import kosmyBoardRoutes from './routes/kosmyBoard.js';
import kosmyBoardAdminRoutes from './routes/kosmyBoardAdmin.js';
import { ADMIN_API_PATH as KOSMY_ADMIN_PATH } from './controllers/kosmyBoardAdminController.js';
import kosmyBoardUsersRoutes from './routes/kosmyBoardUsers.js';
import { USERS_API_PATH as KOSMY_USERS_PATH } from './services/kosmyBoard/users.js';

/**
 * The SPA shell (index.html) is public and identical for everyone: no user
 * data, no secrets. Let other sites read it so status checks such as Kosmy
 * Board's (a credential-less `no-cors` fetch of the instance) see Dashy as
 * reachable. helmet's `Cross-Origin-Resource-Policy: same-origin` would turn
 * that fetch into a network error. Everything else (API, hosted apps, assets)
 * keeps helmet's same-origin default.
 */
function allowCrossOriginShell(res: ServerResponse): void {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

export function createApp(): Express {
  const app = express();

  // Behind Coolify/Nginx we sit behind a reverse proxy — trust it for secure
  // cookies and rate-limit client IPs.
  app.set('trust proxy', 1);

  // Baseline security headers. CSP is applied separately so it does not break
  // user-supplied hosted content.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(cookieParser());
  if (env.APP_CONTENT_ORIGIN) {
    const formParser = express.urlencoded({ extended: false, limit: '64kb' });
    app.use((req, res, next) => {
      const host = contentHost(req);
      if (host === undefined) return next();
      if (host === null) return res.sendStatus(404);
      formParser(req, res, (err?: unknown) => {
        if (err) return next(err);
        contentRoutes(req, res, next);
      });
    });
    app.use('/api', (req, res, next) => {
      const origin = req.get('origin');
      if (req.cookies[COOKIE_NAME] && origin && origin !== new URL(env.APP_ORIGIN).origin &&
          !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        return res.status(403).json({ error: 'Cross-origin changes are forbidden' });
      }
      next();
    });
  }

  // "Admin in Kosmy Board": server-to-server calls from the Board with its own
  // short-lived Bearer token. Mounted before CORS, cookies, the body parsers
  // and the API rate limiter, none of which apply (see routes/kosmyBoardAdmin.ts).
  app.use(KOSMY_ADMIN_PATH, kosmyBoardAdminRoutes);
  // "Users managed by the Board" (kosmy.board-users.v1): same token and rules.
  app.use(KOSMY_USERS_PATH, kosmyBoardUsersRoutes);

  // The dashboard (SPA + cookie auth) is locked to its own origin and sends
  // credentials. The mobile API authenticates with Bearer tokens (no ambient
  // cookies, so no CSRF surface), so it may be called from any origin without
  // credentials — native apps and future web wrappers alike.
  const strictCors = cors({ origin: env.APP_ORIGIN, credentials: true });
  const mobileCors = cors({ origin: true, credentials: false });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/mobile/')) return mobileCors(req, res, next);
    return strictCors(req, res, next);
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Serve Store `static` apps published on a dedicated subdomain (<slug>.<base>),
  // before the dashboard routing/CSP. No-ops unless wildcard DNS is configured.
  app.use(storeSubdomain);

  // Strict CSP for the dashboard (API + SPA). Skipped for /hosted so imported
  // apps can run their own inline scripts/styles.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      req.path.startsWith('/hosted/') ||
      req.path.startsWith('/share/') ||
      req.path.startsWith('/store-apps/')
    )
      return next();
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        // Allow remote https images so Store catalogue/app icons load.
        "img-src 'self' data: https:",
        // Google Fonts stylesheet (index.css @imports Inter from Google).
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        // Self scripts + the inline theme-flash-prevention script in index.html.
        "script-src 'self' 'sha256-uScHj1JwG7b+cmTEWRvILZMj03uhXrnFPr+zp4WnetQ='",
        "connect-src 'self'",
        // Google Fonts webfont files.
        "font-src 'self' data: https://fonts.gstatic.com",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'self'",
      ].join('; '),
    );
    next();
  });

  // Health check (useful for Coolify/Docker healthchecks).
  app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));

  // API.
  app.use('/api', apiLimiter);
  app.use('/api/auth', authRoutes);
  // DB Explorer (admin-only): browse/edit a HostedApp's database. Mounted before
  // /api/apps so the nested :appId/database routes resolve unambiguously.
  app.use('/api/apps/:appId/database', databaseRoutes);
  app.use('/api/apps', appsRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/groups', groupsRoutes);
  app.use('/api/stats', statsRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/chat', chatRoutes);
  app.use('/api/notifications', notificationsRoutes);
  app.use('/api/requests', requestsRoutes);
  app.use('/api/store', storeRoutes);

  // Versioned API for the Dashy Mobile app (Bearer-token auth).
  app.use('/api/mobile/v1', mobileRoutes);

  // SSO — "Sign in with Dashy" for other self-hosted apps (redirect flow).
  app.use('/api/sso', ssoRoutes);

  // "Sign in with Kosmy Board" — Dashy as an OpenID Connect client of the
  // user's Kosmy Board (browser redirect flow, not under /api).
  app.use('/auth/kosmy-board', kosmyBoardRoutes);

  // Hosted static apps (authenticated) and public share links (token-gated).
  app.use('/hosted', hostedRoutes);
  app.use('/share', shareRoutes);

  // Store `static` apps served in path mode (public, CSP-exempt above).
  app.use('/store-apps', storeStaticRoutes);

  // Unknown API routes → JSON 404 (never fall through to the SPA).
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // --- Frontend (production) ---
  if (fs.existsSync(CLIENT_DIST_DIR)) {
    app.use(
      express.static(CLIENT_DIST_DIR, {
        // Default: cache for an hour (covers /lottie/*.json, favicons, etc.).
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            // Never stale-serve the shell: its inline script is CSP-hash-pinned.
            res.setHeader('Cache-Control', 'no-cache');
            allowCrossOriginShell(res);
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            // Vite fingerprints these — safe to cache forever.
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    // SPA fallback for client-side routing.
    app.get('*', (_req, res) => {
      allowCrossOriginShell(res);
      res.sendFile(path.join(CLIENT_DIST_DIR, 'index.html'));
    });
  }

  // Normalize multer errors into clean API responses before the generic handler.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? `File too large (max ${env.MAX_UPLOAD_MB} MB)`
          : err.message;
      res.status(413).json({ error: message });
      return;
    }
    next(err);
  });

  app.use(errorHandler);

  return app;
}
