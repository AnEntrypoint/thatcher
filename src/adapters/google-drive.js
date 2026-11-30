import { google } from 'googleapis';
import fs from 'fs';
import path from 'path';
import { createClientWithRefresh } from './google-auth.js';
import { buildConfig } from '../config/env.js';

export function getDriveClient() {
  const refreshToken = buildConfig().auth.google.driveRefreshToken;
  if (!refreshToken) throw new Error('Google Drive not configured: GOOGLE_DRIVE_REFRESH_TOKEN is not set');
  return google.drive({ version: 'v3', auth: createClientWithRefresh(refreshToken) });
}

export async function uploadFile(filePath, name, options = {}) {
  const drive = getDriveClient();
  const absPath = path.resolve(filePath);
  fs.statSync(absPath);

  const res = await drive.files.create({
    requestBody: {
      name,
      parents: options.parents || [options.folderId || getDefaultFolder()],
      mimeType: options.mimeType || 'application/octet-stream',
    },
    media: {
      mimeType: options.mimeType || 'application/octet-stream',
      body: fs.createReadStream(absPath),
    },
  });

  return res.data;
}

export async function downloadFile(fileId, destPath = null) {
  const drive = getDriveClient();
  const res = await drive.files.get(
    { fileId, alt: 'media' },
    { responseType: destPath ? 'stream' : 'arraybuffer' }
  );

  if (destPath) {
    const writeStream = fs.createWriteStream(destPath);
    res.data
      .on('end', () => {})
      .on('error', err => { throw err; })
      .pipe(writeStream);
    return destPath;
  }

  return Buffer.from(res.data);
}

export async function copyFile(fileId, newName = null, folderId = null) {
  const drive = getDriveClient();
  const res = await drive.files.copy({
    requestBody: {
      name: newName,
      parents: folderId ? [folderId] : undefined,
    },
    fileId,
  });
  return res.data;
}

export async function exportToPdf(fileId) {
  const drive = getDriveClient();
  const res = await drive.files.export(
    { fileId, mimeType: 'application/pdf' },
    { responseType: 'arraybuffer' }
  );
  return Buffer.from(res.data);
}

function escapeGQLString(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function listFiles(folderId = null, query = {}) {
  const drive = getDriveClient();
  const qParts = [];

  if (folderId) {
    qParts.push(`'${escapeGQLString(folderId)}' in parents`);
  }
  if (query.trashed === false) {
    qParts.push("trashed = false");
  }
  if (query.mimeType) {
    qParts.push(`mimeType = '${escapeGQLString(query.mimeType)}'`);
  }
  if (query.name) {
    qParts.push(`name = '${escapeGQLString(query.name)}'`);
  }

  const res = await drive.files.list({
    q: qParts.length ? qParts.join(' AND ') : undefined,
    fields: 'files(id, name, mimeType, size, modifiedTime)',
    pageSize: 100,
  });

  return res.data.files || [];
}

export async function deleteFile(fileId) {
  const drive = getDriveClient();
  await drive.files.delete({ fileId });
}

function getDefaultFolder() {
  const cfg = buildConfig();
  return cfg.drive.rootFolderId || 'root';
}

export async function ensureFolder(name, parentId = null) {
  const drive = getDriveClient();
  const queryParts = [`name = '${escapeGQLString(name)}'`, "mimeType = 'application/vnd.google-apps.folder'"];
  if (parentId) queryParts.push(`'${escapeGQLString(parentId)}' in parents`);

  const res = await drive.files.list({
    q: queryParts.join(' AND '),
    fields: 'files(id)',
    pageSize: 1,
  });

  if (res.data.files.length > 0) {
    return res.data.files[0].id;
  }

  const createRes = await drive.files.create({
    requestBody: {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: parentId ? [parentId] : undefined,
    },
  });

  return createRes.data.id;
}
