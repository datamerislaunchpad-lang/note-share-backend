import { Router } from 'express';
import { Note } from '../models/Note';
import { User } from '../models/User';
import { sendSuccess } from '../utils/apiResponse';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import {
  assertValidObjectId,
  PUBLIC_CREATOR_FIELDS,
  SAFE_AUTHOR_FIELDS,
} from '../utils/noteHelpers';

const router = Router();

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const creatorId = assertValidObjectId(req.params.id, 'creator ID');

    const creator = await User.findById(creatorId).select(PUBLIC_CREATOR_FIELDS).lean();
    if (!creator) {
      throw new AppError(404, 'CREATOR_NOT_FOUND', 'Creator not found');
    }

    const notes = await Note.find({ uploadedBy: creatorId, status: 'published' })
      .populate('uploadedBy', SAFE_AUTHOR_FIELDS)
      .sort({ createdAt: -1 });

    const totalDownloads = notes.reduce((sum, note) => sum + note.downloadCount, 0);
    const totalChocolates = notes.reduce((sum, note) => sum + note.chocolateCount, 0);

    return sendSuccess(res, {
      creator,
      notes,
      stats: {
        totalNotes: notes.length,
        totalDownloads,
        totalChocolates,
      },
    });
  })
);

export default router;
