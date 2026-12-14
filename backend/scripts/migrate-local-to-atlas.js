/**
 * SAFE, DELIBERATE migration: local MongoDB -> MongoDB Atlas.
 *
 * - Reads ONLY from LOCAL_MONGODB_URI (default: bundled local MongoDB).
 * - Writes to TARGET_MONGODB_URI (or MONGODB_URI) using upserts by original _id.
 * - Refuses to write when the target database already contains business data
 *   unless --allow-existing is supplied (upserts are still non-destructive).
 * - Creates a complete JSON backup of the source before importing.
 * - Preserves document IDs, relationships, dates and embedded business records.
 * - Never deletes, truncates, or modifies the local source database.
 *
 * Usage (Windows CMD):
 *   set LOCAL_MONGODB_URI=mongodb://127.0.0.1:27018/inventory_management_system?replicaSet=ims-rs0
 *   set TARGET_MONGODB_URI=mongodb+srv://inventory_management_app:<DB_PASSWORD>@inventorymanagement.9aaxjoy.mongodb.net/inventory_management_system?retryWrites=true&w=majority
 *   node backend\scripts\migrate-local-to-atlas.js
 *
 * Add --dry-run to inspect and verify the source without writing to Atlas.
 * Add --allow-existing only when you intentionally want to merge into a
 * target that already has records (matching _ids are replaced, not duplicated).
 */
require('../config/env');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { MongoClient } = require('mongodb');

const { BACKUP_DIR, ensureDirs } = require('../config/paths');

const BATCH_SIZE = 500;
const DRY_RUN = process.argv.includes('--dry-run');
const ALLOW_EXISTING = process.argv.includes('--allow-existing');

const localUri = (process.env.LOCAL_MONGODB_URI || 'mongodb://127.0.0.1:27018/inventory_management_system?replicaSet=ims-rs0').trim();
const targetUri = (process.env.TARGET_MONGODB_URI || process.env.MONGODB_URI || '').trim();

const safeUri = (uri) => {
  try {
    const u = new URL(uri);
    if (u.password) u.password = '***';
    return u.toString();
  } catch {
    return '(invalid connection string)';
  }
};

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

const backupSource = async (db) => {
  ensureDirs();
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const collections = (await db.listCollections().toArray())
    .map((c) => c.name)
    .filter((n) => !n.startsWith('system.'));
  const data = {};
  const counts = {};
  for (const name of collections) {
    data[name] = await db.collection(name).find({}).toArray();
    counts[name] = data[name].length;
  }
  const payload = {
    meta: {
      app: 'Inventory Management System - pre-migration local backup',
      createdAt: new Date().toISOString(),
      source: safeUri(localUri),
      counts
    },
    data
  };
  const file = path.join(BACKUP_DIR, `local-before-atlas-${stamp()}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(payload), 'utf8');
  fs.renameSync(`${file}.tmp`, file);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return { file, counts, sha256, bytes: fs.statSync(file).size };
};

const inspectIndexes = async (db) => {
  const result = {};
  for (const info of await db.listCollections().toArray()) {
    if (info.name.startsWith('system.')) continue;
    result[info.name] = await db.collection(info.name).indexes();
  }
  return result;
};

const migrate = async () => {
  if (!targetUri) {
    throw new Error('TARGET_MONGODB_URI (or MONGODB_URI) is required for the Atlas destination.');
  }
  console.log(`[migration] Source: ${safeUri(localUri)}`);
  console.log(`[migration] Target: ${safeUri(targetUri)}`);
  console.log(`[migration] Mode: ${DRY_RUN ? 'DRY RUN (no writes)' : 'IMPORT (upsert by _id)'}`);

  const sourceClient = new MongoClient(localUri, { serverSelectionTimeoutMS: 15000 });
  const targetClient = new MongoClient(targetUri, { serverSelectionTimeoutMS: 20000 });
  await Promise.all([sourceClient.connect(), targetClient.connect()]);

  try {
    const sourceDb = sourceClient.db();
    const targetDb = targetClient.db();

    // 1. Backup source completely before any target inspection/writes.
    const backup = await backupSource(sourceDb);
    console.log(`[migration] Source backup: ${path.basename(backup.file)} (${backup.bytes} bytes)`);
    console.log(`[migration] Backup SHA-256: ${backup.sha256}`);

    const sourceCollections = (await sourceDb.listCollections().toArray())
      .map((c) => c.name)
      .filter((n) => !n.startsWith('system.'))
      .sort();

    const sourceCounts = {};
    for (const name of sourceCollections) {
      sourceCounts[name] = await sourceDb.collection(name).countDocuments({});
    }
    console.log('\n[source collections]');
    for (const name of sourceCollections) {
      console.log(`  ${name.padEnd(24)} ${sourceCounts[name]}`);
    }

    const indexes = await inspectIndexes(sourceDb);
    const uniqueIndexes = {};
    for (const [name, defs] of Object.entries(indexes)) {
      uniqueIndexes[name] = defs.filter((i) => i.unique).map((i) => i.key);
    }
    console.log('\n[unique indexes]', JSON.stringify(uniqueIndexes, null, 2));

    if (!DRY_RUN) {
      // Recreate source unique indexes in the target before importing so
      // duplicate-protection is preserved (counter/sale/payment numbers, etc.).
      for (const [name, keys] of Object.entries(uniqueIndexes)) {
        for (const key of keys) {
          try {
            await targetDb.collection(name).createIndex(key, { unique: true });
          } catch (err) {
            if (err.code !== 85 && err.codeName !== 'IndexKeySpecsConflict') {
              console.warn(`  ! Could not create unique index on ${name}: ${err.message.slice(0, 120)}`);
            }
          }
        }
      }
    }

    const targetCollections = (await targetDb.listCollections().toArray()).map((c) => c.name);
    const targetTotal = {};
    for (const name of targetCollections) {
      targetTotal[name] = await targetDb.collection(name).countDocuments({});
    }
    const targetHasData = Object.values(targetTotal).some((n) => n > 0);
    if (targetHasData && !ALLOW_EXISTING) {
      throw new Error(
        'Target database already contains records. Refusing to import without --allow-existing. ' +
        'Review the target first; matching _ids will be replaced (never duplicated).'
      );
    }

    if (DRY_RUN) {
      console.log('\n[DRY RUN] No data was written to the target database.');
      return;
    }

    const report = [];
    for (const name of sourceCollections) {
      const sourceCount = sourceCounts[name];
      let inserted = 0;
      let modified = 0;
      const cursor = sourceDb.collection(name).find({});
      let batch = [];

      const flush = async () => {
        if (!batch.length) return;
        const ops = batch.map((doc) => {
          const { _id, ...fields } = doc;
          return {
            updateOne: {
              filter: { _id },
              update: { $set: fields, $setOnInsert: { _id } },
              upsert: true
            }
          };
        });
        const result = await targetDb.collection(name).bulkWrite(ops, { ordered: false });
        inserted += result.upsertedCount || 0;
        modified += result.modifiedCount || 0;
        batch = [];
      };

      for await (const doc of cursor) {
        batch.push(doc);
        if (batch.length >= BATCH_SIZE) await flush();
      }
      await flush();

      const targetCount = await targetDb.collection(name).countDocuments({});
      report.push({
        collection: name,
        sourceCount,
        targetCount,
        upserted: inserted,
        modified,
        match: targetCount === sourceCount
      });
    }

    console.log('\n================ MIGRATION REPORT ================');
    for (const row of report) {
      console.log(
        `${row.collection.padEnd(24)} local=${String(row.sourceCount).padStart(6)}  atlas=${String(row.targetCount).padStart(6)}  upserted=${String(row.upserted).padStart(6)}  modified=${String(row.modified).padStart(6)}  ${row.match ? 'OK' : 'COUNT MISMATCH'}`
      );
    }
    console.log('==================================================');
    console.log(`Pre-migration backup: ${path.basename(backup.file)}`);
    console.log('Local source database was not modified.');

    const failed = report.filter((r) => !r.match);
    if (failed.length) {
      console.error(`Migration finished with ${failed.length} count mismatch(es). Review before using Atlas.`);
      process.exitCode = 2;
    } else {
      console.log('Migration verification passed: all collection counts match.');
    }
  } finally {
    await sourceClient.close().catch(() => {});
    await targetClient.close().catch(() => {});
  }
};

migrate().catch((err) => {
  console.error('\n[MIGRATION FAILED]', err.message || err);
  console.error('No destructive action was performed. Review the messages above.');
  process.exit(1);
});
