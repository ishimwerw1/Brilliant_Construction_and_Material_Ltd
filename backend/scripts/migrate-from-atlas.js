/**
 * Safe one-way migration from an existing MongoDB Atlas deployment into the
 * local offline database.
 *
 * The source database is read-only. Before writing anything locally a full JSON
 * backup of the current local database is created in the persistent backup
 * folder. Documents keep their original _id values and relationships.
 *
 * Usage (PowerShell):
 *   $env:ATLAS_MONGODB_URI = "mongodb+srv://user:pass@cluster/..."
 *   node scripts/migrate-from-atlas.js
 *
 * Optional:
 *   --replace   remove local business documents that are not in the source
 *               (still after creating a safety backup)
 *
 * The script prints per-collection record counts for verification and never
 * deletes or modifies data on the Atlas server.
 */
require('../config/env');
const mongoose = require('mongoose');
const { MongoClient } = require('mongodb');

const { connectDB } = require('../config/db');
const { ensureLocalMongo, stopLocalMongo, isUsingLocalMongo } = require('../config/localMongo');
const backupService = require('../services/backupService');

const BATCH_SIZE = 500;

const sourceUri = (process.env.ATLAS_MONGODB_URI || process.argv[2] || '').trim();
const replaceLocal = process.argv.includes('--replace');

const migrate = async () => {
  if (!sourceUri) {
    console.error('ATLAS_MONGODB_URI is not set.');
    console.error('Example: $env:ATLAS_MONGODB_URI = "mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true"');
    console.error('Then run: node scripts/migrate-from-atlas.js');
    process.exit(1);
  }
  if (!isUsingLocalMongo()) {
    console.error('MONGODB_URI is set, so this script would overwrite the configured database.');
    console.error('Remove MONGODB_URI from backend/.env to migrate into the bundled local database.');
    process.exit(1);
  }

  await ensureLocalMongo();
  await connectDB();
  const target = mongoose.connection.db;
  const safety = await backupService.createBackup({ createdBy: 'atlas-migration', reason: 'pre-atlas-import' });
  console.log(`\nSafety backup created: ${safety.fileName}\n`);

  const sourceClient = new MongoClient(sourceUri, { serverSelectionTimeoutMS: 20000 });
  await sourceClient.connect();
  const sourceDb = sourceClient.db();

  const collectionInfos = await sourceDb.listCollections().toArray();
  const collections = collectionInfos
    .map((c) => c.name)
    .filter((name) => !name.startsWith('system.'));

  const report = [];
  let failures = 0;

  for (const name of collections) {
    const sourceCount = await sourceDb.collection(name).estimatedDocumentCount();
    console.log(`\n→ ${name}: ${sourceCount} document(s) in Atlas`);

    if (replaceLocal) {
      await target.collection(name).deleteMany({});
    }

    const cursor = sourceDb.collection(name).find({});
    let batch = [];
    let processed = 0;

    const flush = async () => {
      if (!batch.length) return;
      const operations = batch.map((doc) => ({
        replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true }
      }));
      try {
        await target.collection(name).bulkWrite(operations, { ordered: false });
        processed += batch.length;
      } catch (err) {
        failures += 1;
        console.error(`  ! Batch failed for ${name}: ${err.message}`);
      }
      batch = [];
    };

    for await (const doc of cursor) {
      batch.push(doc);
      if (batch.length >= BATCH_SIZE) await flush();
    }
    await flush();

    const targetCount = await target.collection(name).countDocuments({});
    report.push({ collection: name, sourceCount, targetCount, processed });
    console.log(`  local total now: ${targetCount}`);
    if (targetCount < sourceCount) {
      failures += 1;
      console.warn(`  ! Count mismatch: Atlas=${sourceCount}, local=${targetCount}`);
    }
  }

  await sourceClient.close();
  await mongoose.disconnect();
  await stopLocalMongo();

  console.log('\n================ MIGRATION REPORT ================');
  for (const row of report) {
    console.log(`${row.collection.padEnd(22)} Atlas: ${String(row.sourceCount).padStart(6)}  Local: ${String(row.targetCount).padStart(6)}`);
  }
  console.log('==================================================');
  console.log(`Safety backup: ${safety.fileName}`);
  console.log(failures ? `Completed with ${failures} warning(s). Review the output above.` : 'Migration completed and verified.');
  console.log('The original Atlas data was not modified.');
  process.exit(failures ? 2 : 0);
};

migrate().catch(async (err) => {
  console.error('\nMigration failed:', err.message || err);
  await stopLocalMongo().catch(() => {});
  process.exit(1);
});
