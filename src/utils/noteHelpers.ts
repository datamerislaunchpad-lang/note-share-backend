import mongoose from 'mongoose';
import { Note } from '../models/Note';
import { Review } from '../models/Review';
import { AppError } from './appError';

export const SAFE_AUTHOR_FIELDS = 'name designation college department';
export const PUBLIC_CREATOR_FIELDS =
  'name designation college department course year bio chocolateBalance totalEarnings createdAt';

export function assertValidObjectId(id: string, label = 'id'): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(400, 'INVALID_ID', `Invalid ${label}`);
  }
  return new mongoose.Types.ObjectId(id);
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function recalculateNoteRating(noteId: string | mongoose.Types.ObjectId): Promise<{
  ratingAverage: number;
  ratingCount: number;
}> {
  const objectId =
    typeof noteId === 'string' ? new mongoose.Types.ObjectId(noteId) : noteId;

  const stats = await Review.aggregate<{ _id: null; avg: number; count: number }>([
    { $match: { note: objectId } },
    {
      $group: {
        _id: null,
        avg: { $avg: '$rating' },
        count: { $sum: 1 },
      },
    },
  ]);

  const ratingCount = stats[0]?.count ?? 0;
  const ratingAverage = ratingCount > 0 ? Math.round((stats[0].avg ?? 0) * 100) / 100 : 0;

  await Note.findByIdAndUpdate(objectId, {
    ratingAverage,
    ratingCount,
  });

  return { ratingAverage, ratingCount };
}
