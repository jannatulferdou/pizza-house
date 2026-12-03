# Deploy backend and frontend as separate Vercel projects

For a backend-only deployment, import this repository into Vercel and set **Root Directory to `backend`**. Enable **Include source files outside Root Directory** because the backend uses the shared workspace and root lockfile. Use **Other** as the framework and **22.x** as the Node.js version.

The backend's [vercel.json](./backend/vercel.json) supplies these settings:

| Setting | Backend project value |
| --- | --- |
| Install Command | `cd .. && npm ci --include=dev` |
| Build Command | `npm run build` |
| Output Directory | `public` |

Clear any old `dist` or `frontend/dist` Output Directory overrides. This build runs in the backend workspace and only compiles shared/backend code. The [API entry point](./backend/api/index.ts) serves requests as a Vercel Function. The small public folder is for static files only; compiled backend files must not be published as static output.

Set `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `APP_URL` (the **frontend** production origin), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optionally `CRON_SECRET` in the backend project. The database, notifications, and payment instructions below also apply to this deployment. Deploy the latest Git commit, then check `https://YOUR-BACKEND.vercel.app/api/health` for `{"ok":true}`. The backend root URL is not the storefront.

For the separate frontend project, set Root Directory to `frontend`, enable files outside that directory, and use the existing frontend configuration: install `cd .. && npm ci --include=dev`, build `npm run build:vercel`, output `.vercel/output`. Set its `API_ORIGIN=https://YOUR-BACKEND.vercel.app` (no `/api` suffix), then deploy. Update the backend's `APP_URL` to the actual frontend production origin and redeploy if needed. Browser requests use the frontend's API proxy, keeping authentication cookies on the frontend domain.

The single-project option below is still supported; it uses different root/output settings.

# Alternative: deploy the whole app on Vercel

The repository now supports **one Vercel project** serving the React frontend and Express API, backed by a hosted **Turso/libSQL database**. Render is not needed for this setup. Local development still uses a SQLite file unless Turso variables are configured.

## 1. Create the hosted database

Create a libSQL-compatible database in [Turso](https://turso.tech/) and copy its connection URL (`libsql://...`) and database authentication token. Choose a database region close to your Vercel function region. This app uses `@libsql/client`; select a compatible libSQL database.

No tables need to be created manually: the API initializes the schema and sample menu on first use. A new database starts with sample products and no existing accounts or orders. Existing local data is **not automatically uploaded**; if it must be retained, stop writes, back up the SQLite database (including outstanding WAL data), and import it using Turso's database import tooling before enabling the site.

## 2. Import the repository in Vercel

Use these settings, including when changing an existing frontend-only deployment:

| Setting | Value |
| --- | --- |
| Root Directory | Repository root (leave empty), **not** `frontend` |
| Framework Preset | Other |
| Node.js Version | 22.x |
| Install Command | `npm ci --include=dev` |
| Build Command | `npm run build` |
| Output Directory | `frontend/dist` |

The root [vercel.json](./vercel.json) supplies commands and routes. Clear old dashboard overrides for `.vercel/output`, `build:vercel`, and the frontend root directory. The nested [frontend/vercel.json](./frontend/vercel.json) belongs only to the alternative, split deployment below. `API_ORIGIN` is not needed for the single-project setup.

Add these environment variables in **Vercel → Project Settings → Environment Variables**:

```dotenv
TURSO_DATABASE_URL=libsql://YOUR-DATABASE.turso.io
TURSO_AUTH_TOKEN=YOUR-DATABASE-TOKEN
APP_URL=https://YOUR-PRODUCTION-DOMAIN.vercel.app
ADMIN_EMAIL=YOUR-ADMIN-EMAIL
ADMIN_PASSWORD=YOUR-UNIQUE-PASSWORD-AT-LEAST-10-CHARACTERS
CRON_SECRET=YOUR-RANDOM-SECRET
```

Use the actual production domain shown in Vercel's Domains settings for `APP_URL`. Update it when switching to a custom domain, then redeploy. The backend defaults to trusting one Vercel proxy hop. Leave `DATABASE_PATH` unset on Vercel: local file storage is intentionally rejected there. Keep all credentials server-side; do not use `VITE_` prefixes. Use a separate database and matching `APP_URL` for preview deployments instead of exposing the production database to previews.

Deploy, then open `/api/health` to initialize the backend. It should return `{"ok":true}`. The configured administrator is created on startup; an existing customer account with that email is never promoted automatically. Sign in through `/account` and open `/admin`.

## 3. Notifications and payment

The Vercel entry point exports a handler; it does not start a listener or interval. API responses attach notification delivery to Vercel `waitUntil`. Failed deliveries remain in the database and are retried on later API traffic. Recovery links normally send immediately after the recovery request.

For retries during quiet periods, have your scheduler call **GET `/api/cron/notifications`** with `Authorization: Bearer YOUR_CRON_SECRET`, for example every minute. No recurring job is provisioned automatically. Vercel Cron can use the same endpoint and `CRON_SECRET`; check your plan's scheduling limits before configuring it. A daily-only schedule is insufficient for timely password-reset retries (links expire after 30 minutes). Delivery is at-least-once: webhook receivers must deduplicate `Idempotency-Key`, including overlapping invocations from different instances.

Email/SMS still require `EMAIL_WEBHOOK_URL` / `SMS_WEBHOOK_URL` and `NOTIFICATION_WEBHOOK_TOKEN`. Payments remain cash-on-delivery until SSLCommerz credentials are set. See [backend/.env.example](./backend/.env.example) for these and shop settings. Payment callbacks and secure cookies use the same public `APP_URL` as the frontend.

## 4. Verify the deployment

Check `/api/health`, `/api/config`, `/api/products`, and `/api/auth/me`. Unknown `/api/...` paths must return JSON 404s. Refresh `/account` and `/orders` directly. Register, sign in, place a cash-on-delivery order, and verify it in both order history and the administrator dashboard. Redeploy and confirm the account/order still exists. Test recovery and online payments separately after configuring providers.

Local checks: `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:deployment`. Local tests use isolated databases; a real hosted connection still requires your Turso credentials and a deployed-site smoke test. Authentication rate limits are per function instance; use Vercel Firewall or a shared rate-limit store when enforcing limits across instances.

Vercel Hobby is for personal, non-commercial use; running an actual shop requires a suitable commercial plan. Check [Hobby terms](https://vercel.com/docs/plans/hobby), [Cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing), and your database plan's quotas.

---

# Alternative: deploy the frontend and backend separately

The instructions below retain the previous Vercel frontend + persistent backend option. Do not combine its frontend-only settings with the single-project setup above.

This repository uses three npm workspaces:

- [frontend](./frontend): React/Vite storefront, assets and Vercel routing.
- [backend](./backend): Express API, authentication, SQLite and notification worker.
- [shared](./shared): TypeScript contracts and pricing/order logic used by both.

Keep all three folders in the same Git repository. They have separate packages and deployment commands, but each app needs the shared workspace and root lockfile. Do not upload just one folder as a standalone repository.

## Local development

Use Node 22.13 or newer. Run commands from the repository root:

```sh
npm ci
cp backend/.env.example backend/.env
npm run dev
```

On PowerShell, use `Copy-Item backend/.env.example backend/.env` and `npm.cmd` if script execution is disabled. If you already have a root `.env`, move its settings to `backend/.env`; relative database paths are now resolved from `backend/`.

The frontend is at http://127.0.0.1:5173 and proxies `/api` to http://127.0.0.1:3001. Optionally copy [frontend/.env.example](./frontend/.env.example) to `frontend/.env` to change the development proxy target. Existing data remains in the repository's `data/pizza-house.sqlite`; the example backend config uses `../data/pizza-house.sqlite`.

| Root command | Purpose |
| --- | --- |
| `npm run dev:web` | Start only the frontend |
| `npm run dev:api` | Start only the backend |
| `npm run build:frontend` | Build shared code and the frontend into `frontend/dist` |
| `npm run build:backend` | Build shared code and the backend into `backend/dist` |
| `npm run build` | Build both apps |
| `npm start` | Run the compiled backend in production mode |
| `npm run preview` | Preview frontend build, with API running separately |
| `npm run typecheck` | Check all workspaces including backend tests |
| `npm test` | Run API/business tests and deployment routing tests |
| `npm run test:deployment` | Build and smoke-test the production backend through a local reverse proxy |

## 1. Deploy the backend (Render example)

The backend needs a continuously running Node process and a persistent disk. It uses local SQLite and a notification timer, so do not deploy it as a Vercel Function. Use one backend instance with this database.

[render.yaml](./render.yaml) provides a Render Blueprint with a disk. Creating it provisions a **paid** service and disk; check the plan shown by Render before creating it. No hosted service is created by the local code changes.

For manual setup, create a **Web Service**, connect this repository, and use:

| Setting | Value |
| --- | --- |
| Root Directory | Leave empty (repository root, so `shared` is available) |
| Runtime | Node |
| Build Command | `npm ci --include=dev && npm run build:backend` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |
| Disk mount path | `/var/data` |
| Number of instances | 1 |

Set backend environment variables:

```dotenv
NODE_ENV=production
NODE_VERSION=22.13.1
HOST=0.0.0.0
TRUST_PROXY=1
APP_URL=https://YOUR-PUBLIC-FRONTEND-DOMAIN
DATABASE_PATH=/var/data/pizza-house.sqlite
ADMIN_EMAIL=YOUR-ADMIN-EMAIL
ADMIN_PASSWORD=YOUR-UNIQUE-PASSWORD
```

`APP_URL` is the public **frontend** origin, not the dashboard URL and not the backend URL. For Vercel, copy the site's actual production domain from the project Domains settings. Use a password of at least 10 characters. The host supplies `PORT`; the server reads it automatically. `TRUST_PROXY=1` trusts the final hosting proxy; on another provider, configure the hop count to match its network. Do not set it to trust arbitrary incoming forwarding headers.

Configure shop, payment and notification settings from [backend/.env.example](./backend/.env.example) on the backend only. Never put credentials in frontend variables or Git.

Open `https://YOUR-BACKEND-DOMAIN/api/health`; it should return `{"ok":true}`. `/api/products` and `/api/config` should return JSON. `/` on the backend does not serve the storefront.

Only files under the disk mount persist on Render. To retain existing shop data, back up the existing SQLite database and migrate it safely to the mounted path before accepting traffic. Without a migration, the new backend starts with seeded sample products and no existing accounts/orders. Do not copy a live SQLite database without accounting for its WAL files.

## 2. Deploy the frontend on Vercel

In the existing Vercel project, connect the same repository and configure:

| Setting | Value |
| --- | --- |
| Root Directory | `frontend` |
| Include source files outside Root Directory | Enabled (shared workspace and root lockfile are required) |
| Framework Preset | Other |
| Install Command | `cd .. && npm ci --include=dev` |
| Build Command | `npm run build:vercel` |
| Output Directory | `.vercel/output` |
| Node.js Version | 22.x |

[frontend/vercel.json](./frontend/vercel.json) supplies the install/build/output settings. Remove conflicting old Vite project overrides. Add this **Vercel build environment variable**, then redeploy:

```dotenv
API_ORIGIN=https://YOUR-BACKEND-DOMAIN
```

Use just the backend HTTPS origin: no `/api` suffix, path, query or credentials. This variable is read by the build script, not shipped as a `VITE_*` browser setting. A missing/invalid value fails the build instead of publishing a frontend with broken API routes.

The build creates Vercel Build Output API v3 static assets and routing rules:

1. `/api` and `/api/*` proxy to the backend, preserving API paths and query strings.
2. Existing frontend assets are served normally.
3. Other paths serve `index.html`, so refreshing `/account`, `/orders` or a product page works.

The browser keeps using relative `/api` requests. Cookies stay on the frontend domain, and the backend's allowed-origin checks still use `APP_URL`. No cross-site cookie/CORS configuration is needed for this arrangement. The production frontend domain must match `APP_URL`; preview domains are not automatically authorized to submit requests. For preview testing, use a separate test backend with its own data and matching `APP_URL`.

Payments and recovery links also use `APP_URL`, so they return to the frontend and reach the API through the same proxy. Keep the public production site accessible for payment callbacks.

## 3. Verify after deployment

Through the **frontend** domain, check `/api/health`, `/api/config`, `/api/products`, and `/api/auth/me` (the last returns `{"user":null}` before login). These must return JSON rather than an HTML page or 404.

Register/sign in, refresh the page, place a test cash-on-delivery order, and confirm it appears in order history. Refresh a nested page directly. Restart the backend and verify the test account/order remains. A page loading successfully alone does not verify the backend or persistence.

## References

- [Vercel Build Output API routing](https://vercel.com/docs/build-output-api/configuration)
- [Vercel monorepos](https://vercel.com/docs/monorepos)
- [SQLite on Vercel](https://vercel.com/kb/guide/is-sqlite-supported-in-vercel)
- [Render Node deployment](https://render.com/docs/deploy-node-express-app)
- [Render persistent disks](https://render.com/docs/disks)
