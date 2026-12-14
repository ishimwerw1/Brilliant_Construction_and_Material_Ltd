const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const ApiError = require('../utils/ApiError');
const { logAction, ACTIONS } = require('../services/auditService');
const { wrapAsync } = require('../middleware/errorHandler');
const backupService = require('../services/backupService');

const ensureDir = backupService.ensureDir;

const safeName = (name) => {
  try {
    return backupService.safeBackupPath(name);
  } catch (err) {
    throw new ApiError(err.message.includes('not found') ? 404 : 400, err.message);
  }
};

exports.create = wrapAsync(async (req, res) => {
  ensureDir();
  const result = await backupService.createBackup({
    createdBy: req.user ? `${req.user.fullName} (@${req.user.username})` : 'System',
    reason: 'manual'
  });
  backupService.pruneBackups();

  await logAction({
    user: req.user,
    action: ACTIONS.BACKUP_CREATE,
    entity: 'Backup',
    entityId: result.fileName,
    description: `Created database backup "${result.fileName}" (${result.sizeKb} KB, ${Object.values(result.counts).reduce((a, b) => a + b, 0)} documents).`
  });
  res.status(201).json({
    success: true,
    message: 'Backup created',
    data: { fileName: result.fileName, sizeKb: result.sizeKb, counts: result.counts }
  });
});

exports.list = wrapAsync(async (_req, res) => {
  ensureDir();
  res.json({ success: true, data: { backups: backupService.listBackups() } });
});

exports.download = wrapAsync(async (req, res) => {
  const full = safeName(req.params.fileName);
  await logAction({
    user: req.user,
    action: ACTIONS.BACKUP_DOWNLOAD,
    entity: 'Backup',
    entityId: req.params.fileName,
    description: `Downloaded backup "${req.params.fileName}".`
  });
  res.download(full);
});

exports.remove = wrapAsync(async (req, res) => {
  const full = safeName(req.params.fileName);
  fs.unlinkSync(full);
  await logAction({
    user: req.user,
    action: ACTIONS.BACKUP_DELETE,
    entity: 'Backup',
    entityId: req.params.fileName,
    description: `Deleted backup "${req.params.fileName}".`
  });
  res.json({ success: true, message: 'Backup deleted' });
});

const txUnsupported = (err) =>
  /Transaction numbers are only allowed on a replica set|replica set member or mongos/i.test(err?.message || '');

exports.restore = wrapAsync(async (req, res) => {
  let raw;
  let source;
  if (req.file?.buffer) {
    raw = req.file.buffer.toString('utf8');
    source = req.file.originalname;
  } else if (req.body?.fileName) {
    raw = fs.readFileSync(safeName(req.body.fileName), 'utf8');
    source = req.body.fileName;
  } else {
    throw new ApiError(400, 'Provide an uploaded backup file or an existing fileName.');
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'The file is not valid JSON.');
  }
  if (!payload?.meta || !payload?.data || typeof payload.data !== 'object') {
    throw new ApiError(400, 'This file is not a valid system backup.');
  }

  const modelNames = mongoose.modelNames();
  const entries = Object.entries(payload.data)
    .filter(([name, docs]) => modelNames.includes(name) && Array.isArray(docs));
  if (!entries.length) throw new ApiError(400, 'Backup contains no recognizable collections.');

  // Safety: never wipe the database unless the backup includes user accounts,
  // otherwise nobody could log in afterwards.
  const userEntry = entries.find(([name]) => name === 'User');
  if (!userEntry || userEntry[1].length === 0 || userEntry[1].some((u) => !u.password)) {
    throw new ApiError(400, 'Refusing to restore: backup has no complete user accounts (this would lock everyone out). Use a newer backup.');
  }

  // Always preserve the current state before replacing anything.
  let safetyBackup = null;
  try {
    safetyBackup = await backupService.createBackup({
      createdBy: req.user ? `${req.user.fullName} (@${req.user.username})` : 'System',
      reason: 'pre-restore'
    });
    backupService.pruneBackups();
  } catch (err) {
    console.error('[backup] Could not create pre-restore safety backup:', err.message);
    throw new ApiError(500, `Restore cancelled because a safety backup could not be created: ${err.message}`);
  }

  const results = [];
  const failures = [];

  const applyRestore = async (session) => {
    results.length = 0;
    failures.length = 0;
    for (const [name, docs] of entries) {
      // The audit trail is append-only: it is never overwritten by a restore,
      // so accountability survives any data recovery.
      if (name === 'AuditLog') continue;
      const Model = mongoose.model(name);
      const options = session ? { session } : {};
      await Model.deleteMany({}, options);
      let inserted = 0;
      if (docs.length) {
        try {
          const written = await Model.insertMany(docs, { ordered: false, ...options });
          inserted = Array.isArray(written) ? written.length : docs.length;
        } catch (err) {
          inserted = err.insertedDocs?.length || 0;
          failures.push({ collection: name, error: err.message?.slice(0, 200) });
        }
        if (inserted < docs.length) {
          failures.push({ collection: name, error: `${docs.length - inserted} document(s) could not be restored` });
        }
      }
      results.push({ collection: name, restored: inserted });
    }
  };

  let transactional = true;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(() => applyRestore(session));
  } catch (err) {
    if (!txUnsupported(err)) {
      throw new ApiError(500, `Restore failed and was rolled back: ${err.message?.slice(0, 150)}`);
    }
    transactional = false;
    console.warn('[backup] Database does not support transactions; falling back to a safety-backed restore.');
    await session.endSession();
    try {
      await applyRestore(null);
    } catch (fallbackErr) {
      throw new ApiError(500, `Restore failed after ${safetyBackup.fileName} was created: ${fallbackErr.message?.slice(0, 150)}`);
    }
  } finally {
    if (transactional) await session.endSession();
  }

  if (failures.length && results.find((r) => r.collection === 'User')?.restored === 0) {
    throw new ApiError(500, `Restore failed for users collection: ${failures[0].error}`);
  }

  await logAction({
    user: req.user,
    action: ACTIONS.BACKUP_RESTORE,
    entity: 'Backup',
    entityId: source,
    description: `RESTORED database from backup "${source}" (${payload.meta.createdAt || 'unknown date'}). Data collections were replaced; audit trail preserved. Safety backup: ${safetyBackup.fileName}.${failures.length ? ` WARNING: ${failures.length} partial failure(s).` : ''}`
  });
  res.json({
    success: true,
    message: failures.length
      ? `Database restored with ${failures.length} warning(s): ${failures.map((f) => `${f.collection}: ${f.error}`).join('; ').slice(0, 300)}`
      : 'Database restored successfully.',
    data: {
      source,
      results,
      failures,
      transactional,
      safetyBackup: safetyBackup.fileName
    }
  });
});
