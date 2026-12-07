import { Request, Response, Router } from 'express';
import { z } from 'zod';
import { optionalAuth, requireAuth } from '../middleware/auth';
import { Note } from '../models/Note';
import { Review } from '../models/Review';
import { sendSuccess } from '../utils/apiResponse';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import {
  assertValidObjectId,
  recalculateNoteRating,
  SAFE_AUTHOR_FIELDS,
} from '../utils/noteHelpers';

const router = Router({ mergeParams: true });

const reviewSchema = z.object({
  rating: z.coerce
    .number()
    .int('Rating must be a whole number')
    .min(1, 'Rating must be between 1 and 5')
    .max(5, 'Rating must be between 1 and 5'),
  comment: z.string().trim().max(1000, 'Comment cannot exceed 1000 characters').optional().default(''),
});

router.get(
  '/',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const noteId = assertValidObjectId(req.params.noteId, 'note ID');
    const note = await Note.findById(noteId);

    if (!note) {
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
    }

    if (
      note.status === 'private' &&
      (!req.user || note.uploadedBy.toString() !== req.user._id.toString())
    ) {
      throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
    }

    const reviews = await Review.find({ note: noteId })
      .populate('user', SAFE_AUTHOR_FIELDS)
      .sort({ createdAt: -1 });

    return sendSuccess(res, { reviews });
  })
);

async function upsertReviewHandler(req: Request, res: Response): Promise<Response> {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  const noteId = assertValidObjectId(req.params.noteId, 'note ID');
  const input = reviewSchema.parse(req.body);

  const note = await Note.findById(noteId);
  if (!note) {
    throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
  }

  if (note.status === 'private') {
    throw new AppError(403, 'FORBIDDEN', 'Private notes cannot be reviewed');
  }

  if (note.uploadedBy.toString() === req.user._id.toString()) {
    throw new AppError(403, 'SELF_REVIEW_NOT_ALLOWED', 'Creators cannot review their own notes');
  }

  const existing = await Review.findOne({ note: noteId, user: req.user._id });
  const review = await Review.findOneAndUpdate(
    { note: noteId, user: req.user._id },
    {
      $set: {
        rating: input.rating,
        comment: input.comment,
      },
    },
    {
      new: true,
      upsert: true,
      runValidators: true,
      setDefaultsOnInsert: true,
    }
  ).populate('user', SAFE_AUTHOR_FIELDS);

  const { ratingAverage, ratingCount } = await recalculateNoteRating(noteId);

  return sendSuccess(
    res,
    {
      review,
      ratingAverage,
      ratingCount,
    },
    existing ? 200 : 201
  );
}

router.post('/', requireAuth, asyncHandler(upsertReviewHandler));
router.put('/', requireAuth, asyncHandler(upsertReviewHandler));

async function deleteReviewHandler(req: Request, res: Response): Promise<Response> {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  const noteId = assertValidObjectId(req.params.noteId, 'note ID');
  const note = await Note.findById(noteId);
  if (!note) {
    throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
  }

  if (req.params.reviewId) {
    const reviewId = assertValidObjectId(req.params.reviewId, 'review ID');
    const review = await Review.findOne({ _id: reviewId, note: noteId });
    if (!review) {
      throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found');
    }
    if (review.user.toString() !== req.user._id.toString()) {
      throw new AppError(403, 'FORBIDDEN', 'You can only delete your own review');
    }
    await review.deleteOne();
  } else {
    const deleted = await Review.findOneAndDelete({ note: noteId, user: req.user._id });
    if (!deleted) {
      throw new AppError(404, 'REVIEW_NOT_FOUND', 'You have not reviewed this note');
    }
  }

  const { ratingAverage, ratingCount } = await recalculateNoteRating(noteId);

  return sendSuccess(res, {
    message: 'Review deleted successfully',
    ratingAverage,
    ratingCount,
  });
}

router.delete('/', requireAuth, asyncHandler(deleteReviewHandler));
router.delete('/:reviewId', requireAuth, asyncHandler(deleteReviewHandler));

export default router;
