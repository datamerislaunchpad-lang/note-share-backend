import fs from 'node:fs';
import path from 'node:path';
import { Request, Response, Router } from 'express';
import { FilterQuery } from 'mongoose';
import { z } from 'zod';
import { optionalAuth, requireAuth } from '../middleware/auth';
import {
  EXTENSION_TO_MIME,
  PREVIEWABLE_EXTENSIONS,
  removeFileQuietly,
  resolveNoteFilePath,
  uploadNoteFile,
} from '../middleware/upload';
import { INote, Note } from '../models/Note';
import { Review } from '../models/Review';
import { User } from '../models/User';
import { sendSuccess } from '../utils/apiResponse';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import {
  assertValidObjectId,
  escapeRegex,
  SAFE_AUTHOR_FIELDS,
} from '../utils/noteHelpers';
import reviewRoutes from './reviews';

const router = Router();

const createNoteSchema = z.object({
  title: z.string().trim().min(2, 'Title must be at least 2 characters').max(160),
  description: z.string().trim().max(2000).optional().default(''),
  subject: z.string().trim().min(1, 'Subject is required').max(120),
  department: z.string().trim().max(120).optional().default(''),
  course: z.string().trim().max(120).optional().default(''),
  year: z
    .union([z.string(), z.number()])
    .optional()
    .default('')
    .transform((val) => String(val).trim()),
  semester: z
    .union([z.string(), z.number()])
    .optional()
    .default('')
    .transform((val) => String(val).trim()),
  status: z.enum(['published', 'private']).optional().default('published'),
});

const updateNoteSchema = z.object({
  title: z.string().trim().min(2, 'Title must be at least 2 characters').max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  subject: z.string().trim().min(1, 'Subject cannot be empty').max(120).optional(),
  department: z.string().trim().max(120).optional(),
  course: z.string().trim().max(120).optional(),
  year: z
    .union([z.string(), z.number()])
    .optional()
    .transform((val) => (val === undefined ? undefined : String(val).trim())),
  semester: z
    .union([z.string(), z.number()])
    .optional()
    .transform((val) => (val === undefined ? undefined : String(val).trim())),
  status: z.enum(['published', 'private']).optional(),
});

const listNotesQuerySchema = z.object({
  search: z.string().trim().optional(),
  subject: z.string().trim().optional(),
  department: z.string().trim().optional(),
  course: z.string().trim().optional(),
  year: z.string().trim().optional(),
  semester: z.string().trim().optional(),
  fileType: z.string().trim().optional(),
  designation: z.enum(['student', 'teacher']).optional(),
  role: z.enum(['student', 'teacher']).optional(),
  sort: z.enum(['newest', 'downloads', 'chocolates', 'rating']).optional().default('newest'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(12),
});

router.use('/:noteId/reviews', reviewRoutes);

router.post(
  '/',
  requireAuth,
  uploadNoteFile.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    if (!req.file) {
      throw new AppError(400, 'FILE_REQUIRED', 'Please upload a study note file');
    }

    const relativePath = path.join('uploads', req.file.filename).replace(/\\/g, '/');

    try {
      const input = createNoteSchema.parse(req.body);

      const note = await Note.create({
        title: input.title,
        description: input.description,
        subject: input.subject,
        department: input.department,
        course: input.course,
        year: input.year,
        semester: input.semester,
        status: input.status,
        file: {
          originalName: req.file.originalname,
          fileName: req.file.filename,
          filePath: relativePath,
          mimeType: req.file.mimetype,
          size: req.file.size,
        },
        uploadedBy: req.user._id,
      });

      await note.populate('uploadedBy', SAFE_AUTHOR_FIELDS);

      return sendSuccess(res, { note }, 201);
    } catch (err) {
      await removeFileQuietly(relativePath);
      throw err;
    }
  })
);

router.get(
  '/my-uploads',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;

    const filter: FilterQuery<INote> = { uploadedBy: req.user._id };
    if (statusParam === 'published' || statusParam === 'private') {
      filter.status = statusParam;
    }

    const [notes, total] = await Promise.all([
      Note.find(filter)
        .populate('uploadedBy', SAFE_AUTHOR_FIELDS)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Note.countDocuments(filter),
    ]);

    return sendSuccess(res, {
      notes,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = listNotesQuerySchema.parse(req.query);

    const filter: FilterQuery<INote> = { status: 'published' };

    if (query.search) {
      const rx = new RegExp(escapeRegex(query.search), 'i');
      filter.$or = [
        { title: rx },
        { description: rx },
        { subject: rx },
        { course: rx },
        { department: rx },
      ];
    }

    if (query.subject) {
      filter.subject = new RegExp(escapeRegex(query.subject), 'i');
    }
    if (query.department) {
      filter.department = new RegExp(escapeRegex(query.department), 'i');
    }
    if (query.course) {
      filter.course = new RegExp(escapeRegex(query.course), 'i');
    }
    if (query.year) {
      filter.year = new RegExp(`^${escapeRegex(query.year)}$`, 'i');
    }
    if (query.semester) {
      filter.semester = new RegExp(`^${escapeRegex(query.semester)}$`, 'i');
    }

    if (query.fileType) {
      const normalizedExt = query.fileType.toLowerCase().replace(/^\./, '');
      const extPattern =
        normalizedExt === 'jpg' || normalizedExt === 'jpeg'
          ? /\.jpe?g$/i
          : new RegExp(`\\.${escapeRegex(normalizedExt)}$`, 'i');
      filter['file.fileName'] = extPattern;
    }

    const authorRole = query.designation ?? query.role;
    if (authorRole) {
      const matchingUsers = await User.find({ designation: authorRole }).select('_id').lean();
      filter.uploadedBy = { $in: matchingUsers.map((u) => u._id) };
    }

    const sortMap: Record<typeof query.sort, Record<string, 1 | -1>> = {
      newest: { createdAt: -1 },
      downloads: { downloadCount: -1, createdAt: -1 },
      chocolates: { chocolateCount: -1, createdAt: -1 },
      rating: { ratingAverage: -1, ratingCount: -1, createdAt: -1 },
    };

    const [notes, total] = await Promise.all([
      Note.find(filter)
        .populate('uploadedBy', SAFE_AUTHOR_FIELDS)
        .sort(sortMap[query.sort])
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
      Note.countDocuments(filter),
    ]);

    return sendSuccess(res, {
      notes,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    });
  })
);

router.get(
  '/:id',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const noteId = assertValidObjectId(req.params.id, 'note ID');
    const note = await Note.findById(noteId).populate('uploadedBy', SAFE_AUTHOR_FIELDS);

    if (!note) {
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
    }

    const ownerId =
      note.uploadedBy && typeof note.uploadedBy === 'object' && '_id' in note.uploadedBy
        ? String(note.uploadedBy._id)
        : String(note.uploadedBy);

    if (note.status === 'private' && (!req.user || ownerId !== req.user._id.toString())) {
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
    }

    const relatedCriteria: FilterQuery<INote>[] = [{ subject: note.subject }];
    if (note.department) {
      relatedCriteria.push({ department: note.department });
    }
    if (note.course) {
      relatedCriteria.push({ course: note.course });
    }

    const relatedNotes = await Note.find({
      _id: { $ne: note._id },
      status: 'published',
      $or: relatedCriteria,
    })
      .populate('uploadedBy', SAFE_AUTHOR_FIELDS)
      .sort({ ratingAverage: -1, downloadCount: -1, createdAt: -1 })
      .limit(4);

    return sendSuccess(res, {
      note,
      relatedNotes,
    });
  })
);

async function updateNoteHandler(req: Request, res: Response): Promise<Response> {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  const noteId = assertValidObjectId(req.params.id, 'note ID');
  const updates = updateNoteSchema.parse(req.body);

  const note = await Note.findById(noteId);
  if (!note) {
    throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
  }

  if (note.uploadedBy.toString() !== req.user._id.toString()) {
    throw new AppError(403, 'FORBIDDEN', 'Only the note owner can edit this note');
  }

  if (updates.title !== undefined) note.title = updates.title;
  if (updates.description !== undefined) note.description = updates.description;
  if (updates.subject !== undefined) note.subject = updates.subject;
  if (updates.department !== undefined) note.department = updates.department;
  if (updates.course !== undefined) note.course = updates.course;
  if (updates.year !== undefined) note.year = updates.year;
  if (updates.semester !== undefined) note.semester = updates.semester;
  if (updates.status !== undefined) note.status = updates.status;

  await note.save();
  await note.populate('uploadedBy', SAFE_AUTHOR_FIELDS);

  return sendSuccess(res, { note });
}

router.put('/:id', requireAuth, asyncHandler(updateNoteHandler));
router.patch('/:id', requireAuth, asyncHandler(updateNoteHandler));

router.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const noteId = assertValidObjectId(req.params.id, 'note ID');
    const note = await Note.findById(noteId);

    if (!note) {
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
    }

    if (note.uploadedBy.toString() !== req.user._id.toString()) {
      throw new AppError(403, 'FORBIDDEN', 'Only the note owner can delete this note');
    }

    const filePath = note.file.filePath;
    await Promise.all([
      note.deleteOne(),
      Review.deleteMany({ note: note._id }),
    ]);
    await removeFileQuietly(filePath);

    return sendSuccess(res, { message: 'Note deleted successfully' });
  })
);

router.get(
  '/:id/download',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const noteId = assertValidObjectId(req.params.id, 'note ID');
    const note = await Note.findById(noteId);

    if (!note) {
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
    }

    if (note.status === 'private' && note.uploadedBy.toString() !== req.user._id.toString()) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to download this note');
    }

    const fullPath = resolveNoteFilePath(note.file.filePath);
    if (!fs.existsSync(fullPath)) {
      throw new AppError(404, 'FILE_NOT_FOUND', 'Note file is missing from storage');
    }

    await Note.findByIdAndUpdate(note._id, { $inc: { downloadCount: 1 } });

    return res.download(fullPath, note.file.originalName);
  })
);

router.get(
  '/:id/preview',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const noteId = assertValidObjectId(req.params.id, 'note ID');
    const note = await Note.findById(noteId);

    if (!note) {
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
    }

    if (
      note.status === 'private' &&
      (!req.user || note.uploadedBy.toString() !== req.user._id.toString())
    ) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to preview this note');
    }

    const ext = path.extname(note.file.fileName || note.file.originalName).toLowerCase();
    if (!PREVIEWABLE_EXTENSIONS.has(ext)) {
      throw new AppError(
        400,
        'PREVIEW_NOT_SUPPORTED',
        'Preview is only supported for pdf, txt, jpg, and png files'
      );
    }

    const fullPath = resolveNoteFilePath(note.file.filePath);
    if (!fs.existsSync(fullPath)) {
      throw new AppError(404, 'FILE_NOT_FOUND', 'Note file is missing from storage');
    }

    const contentType = EXTENSION_TO_MIME[ext] ?? note.file.mimeType;
    const safeName = path.basename(note.file.originalName).replace(/["\r\n]/g, '');

    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);

    return res.sendFile(fullPath);
  })
);

export default router;
