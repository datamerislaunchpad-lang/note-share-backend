import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { AppError } from '../utils/appError';

export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
export const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB

export const ALLOWED_FILE_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.txt',
  '.jpg',
  '.jpeg',
  '.png',
]);

export const PREVIEWABLE_EXTENSIONS = new Set(['.pdf', '.txt', '.jpg', '.jpeg', '.png']);

export const EXTENSION_TO_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'application/octet-stream',
]);

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    cb(null, UPLOADS_DIR);
  },
  filename(_req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const uniqueName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
    cb(null, uniqueName);
  },
});

export const uploadNoteFile = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
  },
  fileFilter(_req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = file.mimetype.toLowerCase().split(';')[0].trim();

    if (!ALLOWED_FILE_EXTENSIONS.has(ext)) {
      return cb(
        new AppError(
          400,
          'INVALID_FILE_TYPE',
          'Only pdf, doc, docx, ppt, pptx, txt, jpg, and png files are allowed'
        )
      );
    }

    if (!ALLOWED_MIME_TYPES.has(mime)) {
      return cb(
        new AppError(
          400,
          'INVALID_FILE_TYPE',
          'Unsupported file MIME type'
        )
      );
    }

    cb(null, true);
  },
});

export function resolveNoteFilePath(storedPath: string): string {
  const normalized = path.resolve(process.cwd(), storedPath);
  if (!normalized.startsWith(UPLOADS_DIR + path.sep) && normalized !== UPLOADS_DIR) {
    throw new AppError(400, 'INVALID_FILE_PATH', 'Invalid file path');
  }
  return normalized;
}

export async function removeFileQuietly(storedPath: string | undefined): Promise<void> {
  if (!storedPath) return;
  try {
    const fullPath = resolveNoteFilePath(storedPath);
    await fs.promises.unlink(fullPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      console.error('Failed to remove uploaded file:', err);
    }
  }
}
