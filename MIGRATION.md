# Local MongoDB -> MongoDB Atlas Migration

This migration is deliberate and non-destructive. The local database is read-only throughout. Nothing is deleted, truncated, or overwritten on the source.

## What the script does

`backend/scripts/migrate-local-to-atlas.js`:

1. Reads all collections from `LOCAL_MONGODB_URI` (default bundled local MongoDB).
2. Creates a complete timestamped JSON backup in `%APPDATA%\Inventory Management System\backups\local-before-atlas-*.json` and prints its SHA-256.
3. Lists every collection, document count and unique index definition.
4. Refuses to write if the target database already contains records unless `--allow-existing` is passed.
5. Copies documents in batches using upserts by the original `_id`. IDs, dates, embedded records and references are preserved.
6. Compares source and target collection counts and prints a migration report.

Matching `_id` values are replaced with the source version when `--allow-existing` is used. New records are inserted; duplicates are not created.

## Recommended Windows CMD procedure

### 1. Stop the application so no new local writes occur

```cmd
cd /d C:\Users\USER\Inventory_management
"Stop Inventory Management System.bat"
```

The bundled local MongoDB may stop with the app. If you need it running for the migration, start it manually:

```cmd
start "" "C:\Users\USER\Inventory_management\backend\vendor\mongodb\mongod.exe" --dbpath "C:\Users\USER\AppData\Roaming\Inventory Management System\db" --port 27018 --bind_ip 127.0.0.1 --replSet ims-rs0 --logpath "C:\Users\USER\AppData\Roaming\Inventory Management System\logs\mongod.log" --logappend --quiet
```

### 2. Set credentials only in the current CMD session

```cmd
set LOCAL_MONGODB_URI=mongodb://127.0.0.1:27018/inventory_management_system?replicaSet=ims-rs0
set TARGET_MONGODB_URI=mongodb+srv://inventory_management_app:<DB_PASSWORD>@inventorymanagement.9aaxjoy.mongodb.net/inventory_management_system?retryWrites=true&w=majority
```

Do not save these commands in a committed file. The password is never printed by the script.

### 3. Dry run (no writes)

```cmd
node backend\scripts\migrate-local-to-atlas.js --dry-run
```

Review the source collection list, counts, unique indexes and the backup hash.

### 4. Import to Atlas

```cmd
node backend\scripts\migrate-local-to-atlas.js
```

If the target is intentionally not empty and you want to merge matching IDs:

```cmd
node backend\scripts\migrate-local-to-atlas.js --allow-existing
```

### 5. Verify

Re-run the script in dry-run mode after the import or start the backend with `MONGODB_URI` configured and check:

```cmd
curl http://127.0.0.1:5000/api/health
```

Then log in with two different user accounts, check Products/Sales/Stock/Loans/Reports, and confirm data matches the source counts in the migration report.

## Existing reverse migration

The original `migrate-from-atlas.js` script is preserved. It copies Atlas -> local for recovery scenarios and still creates a safety backup first.

## Caveats

- Atlas should be a replica set/M10+ because the existing business logic uses transactions.
- Do not run a restore from the Backups screen while users are active; it replaces collections.
- Verify the backup file before deleting anything. The script never deletes backups.
