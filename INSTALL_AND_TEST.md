# Windows CMD Installation, Migration and Test Commands

All commands below use `cmd.exe`. Replace `<DB_PASSWORD>` with your real Atlas password in the current session only; never commit it.

## 1. Install dependencies and build

```cmd
cd /d C:\Users\USER\Inventory_management
node -v
npm --prefix backend install --no-audit --no-fund
npm --prefix frontend install --no-audit --no-fund
npm run build
```

## 2. Local/offline startup test (no Atlas)

```cmd
cd /d C:\Users\USER\Inventory_management
set PORT=5099
set HOST=127.0.0.1
set OPEN_BROWSER=0
node backend\server.js
```

In another CMD window:

```cmd
curl http://127.0.0.1:5099/api/health
```

Expected: `database: connected`, `databaseMode: local-offline`.

## 3. Atlas dry-run migration (no writes to Atlas)

```cmd
cd /d C:\Users\USER\Inventory_management
set LOCAL_MONGODB_URI=mongodb://127.0.0.1:27018/inventory_management_system?replicaSet=ims-rs0
set TARGET_MONGODB_URI=mongodb+srv://inventory_management_app:<DB_PASSWORD>@inventorymanagement.9aaxjoy.mongodb.net/inventory_management_system?retryWrites=true&w=majority
node backend\scripts\migrate-local-to-atlas.js --dry-run
```

## 4. Atlas import (deliberate; after reviewing dry run)

```cmd
node backend\scripts\migrate-local-to-atlas.js
```

If the target already contains data and you intentionally want to merge by matching `_id`:

```cmd
node backend\scripts\migrate-local-to-atlas.js --allow-existing
```

## 5. Start backend against Atlas

```cmd
cd /d C:\Users\USER\Inventory_management
set NODE_ENV=production
set PORT=5000
set HOST=0.0.0.0
set JWT_SECRET=REPLACE_WITH_YOUR_GENERATED_LONG_RANDOM_SECRET
set CLIENT_URL=http://127.0.0.1:5173
set MONGODB_URI=mongodb+srv://inventory_management_app:<DB_PASSWORD>@inventorymanagement.9aaxjoy.mongodb.net/inventory_management_system?retryWrites=true&w=majority
node backend\server.js
```

Health check from another window:

```cmd
curl http://127.0.0.1:5000/api/health
```

Expected: `database: connected`, `databaseMode: atlas-or-external`.

## 6. Frontend development against that backend

```cmd
cd /d C:\Users\USER\Inventory_management
set VITE_API_TARGET=http://127.0.0.1:5000
npm --prefix frontend run dev
```

Open `http://127.0.0.1:5173`.

## 7. Existing end-to-end tests (creates test records)

```cmd
cd /d C:\Users\USER\Inventory_management
set IMS_API_BASE=http://127.0.0.1:5000/api
set IMS_TOKEN=<JWT_FROM_LOGIN>
npm run test:e2e
npm run test:e2e:users
```

To obtain a JWT, sign in through the UI or call:

```cmd
curl -X POST http://127.0.0.1:5000/api/auth/login -H "Content-Type: application/json" -d "{\"username\":\"admin\",\"password\":\"YOUR_PASSWORD\"}"
```

## 8. Clear session variables

```cmd
set LOCAL_MONGODB_URI=
set TARGET_MONGODB_URI=
set MONGODB_URI=
set IMS_TOKEN=
```
