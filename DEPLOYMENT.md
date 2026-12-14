# Online Deployment Guide

This project keeps its existing offline-first behavior by default. When `MONGODB_URI` is set, the backend uses that database (MongoDB Atlas in production) and no local MongoDB process is started.

## 1. MongoDB Atlas setup (manual, one time)

1. Create a MongoDB Atlas cluster (M10+ recommended for transactions/replica sets).
2. Database Access: create a least-privilege user:
   - Username: `inventory_management_app`
   - Password: generate a strong password and store it securely; do not commit it.
   - Database User Privileges: `readWrite` on `inventory_management_system` only. Do not grant Atlas Admin.
3. Network Access:
   - For testing from your computer: add your current public IP.
   - For Railway: Atlas recommends allowing `0.0.0.0/0` only if your cluster otherwise cannot reach the host, and then rely on the Atlas user credentials. Prefer Atlas/Railway integrations or a static egress IP if available.
4. Connection string (use in the backend environment only):

   `mongodb+srv://inventory_management_app:<DB_PASSWORD>@inventorymanagement.9aaxjoy.mongodb.net/inventory_management_system?retryWrites=true&w=majority`

5. Verify Atlas supports transactions: Atlas replica sets and sharded clusters do. The app already uses Mongoose sessions/transactions, so use a replica set rather than a standalone deployment.

## 2. Backend environment (Railway/Render/etc.)

Set these environment variables on the backend service:

```env
NODE_ENV=production
APP_NAME=Inventory Management System
MONGODB_URI=mongodb+srv://inventory_management_app:<DB_PASSWORD>@inventorymanagement.9aaxjoy.mongodb.net/inventory_management_system?retryWrites=true&w=majority
MONGODB_DB_NAME=inventory_management_system
JWT_SECRET=<long-random-secret-32-plus-characters>
JWT_EXPIRES_IN=8h
CLIENT_URL=https://your-frontend-domain.vercel.app
PORT=10000
HOST=0.0.0.0
TRUST_PROXY=1
JSON_BODY_LIMIT=3mb
IMS_BACKUP_RETENTION=30
```

Generate a JWT secret:

```cmd
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Create the first Super Admin safely: if migrating existing users, sign in with an existing Super Admin account. On a brand-new Atlas database, the application will not create the old default `admin / Admin@2026` account unless `ALLOW_DEFAULT_ADMIN=1` is set. Preferred approach: copy a known User document from a local backup into Atlas with a bcrypt hash you control, or temporarily set `ALLOW_DEFAULT_ADMIN=1`, start the app once, sign in, then change the password immediately and remove the variable.

Important: `JWT_SECRET` must be identical across all backend instances. Changing it invalidates all existing login tokens and prevents users from decrypting/verifying their sessions.

Do not set `MONGODB_URI` to a localhost address in production; startup will refuse to use a local database in production.

## 3. Deploy backend to Railway

1. Create a Railway project and add a new service from your GitHub repository.
2. Set the root directory to the repository root.
3. Railway detects `npm`; the root `package.json` already provides:
   - Build: `npm run build` (builds frontend for single-service hosting)
   - Start: `npm start` (`node backend/server.js`)
4. Add the environment variables from section 2.
5. Railway assigns `PORT`; the server listens on `0.0.0.0` in production.
6. Health check path: `/api/health` (also `/health`).
7. Deploy only after you have verified Atlas connectivity and reviewed the settings.

Single-service option: the Node server serves `frontend/dist` itself, so one Railway service is enough. In that case set `CLIENT_URL` to the Railway HTTPS URL.

## 4. Deploy frontend to Vercel (optional, separate frontend)

The frontend uses Vite and already contains `frontend/vercel.json` with SPA rewrites.

1. Import the repository into Vercel.
2. Set the project Root Directory to `frontend`.
3. Build command: `npm run build`
4. Output directory: `dist`
5. Add environment variable:

   `VITE_API_URL=https://your-backend-domain.up.railway.app/api`

6. On the backend, set `CLIENT_URL=https://your-frontend-domain.vercel.app` so CORS allows the Vercel origin.
7. Optional: `VITE_DATA_SYNC_SECONDS=20` controls how often open screens check for data changes made by other users (default 20 seconds; hidden tabs skip requests).

Note: Vercel does not host the Node backend or MongoDB. The backend must run on Railway/Render/Fly/etc.

## 5. Local Windows offline mode (unchanged)

With no `MONGODB_URI` set, the existing launcher still works:

```cmd
cd /d C:\Users\USER\Inventory_management
"Start Inventory Management System.bat"
```

The app starts the bundled MongoDB on `127.0.0.1:27018` with data under `%APPDATA%\Inventory Management System\db`.

## 6. Multi-user data synchronization

There is no Socket.IO dependency. Authenticated clients poll a cheap `/api/dashboard/data-version` endpoint (default every 20 seconds, only while the tab is visible). When the version changes, open Sales/Products lists reload their data automatically. This keeps all users consistent without excessive database requests or a second real-time service.

## 7. Backups on hosted environments

Automatic daily JSON backups still run at startup and are written under `IMS_DATA_DIR/backups` (default `%APPDATA%\Inventory Management System\backups`). On ephemeral hosts, set `IMS_DATA_DIR` to a persistent volume if available, and download important backups regularly from the existing Backups screen or use Atlas backups.

Backups contain password hashes and business data: keep them private and never commit them. Restore is destructive and should only be performed during a maintenance window.
