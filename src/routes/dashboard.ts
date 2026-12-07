import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { Note } from '../models/Note';
import { Review } from '../models/Review';
import { Transaction } from '../models/Transaction';
import { sendSuccess } from '../utils/apiResponse';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import { SAFE_AUTHOR_FIELDS } from '../utils/noteHelpers';

const router = Router();

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface MonthlyBucket {
  month: string;
  label: string;
  earnings: number;
  chocolates: number;
}

function buildLast12Months(): { startDate: Date; buckets: MonthlyBucket[] } {
  const now = new Date();
  const startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1, 0, 0, 0, 0));
  const buckets: MonthlyBucket[] = [];

  for (let offset = 11; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
    const year = d.getUTCFullYear();
    const monthIndex = d.getUTCMonth();
    const monthStr = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
    buckets.push({
      month: monthStr,
      label: `${MONTH_NAMES[monthIndex]} ${year}`,
      earnings: 0,
      chocolates: 0,
    });
  }

  return { startDate, buckets };
}

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const userId = req.user._id;
    const { startDate, buckets } = buildLast12Months();

    const [userNotes, sentSummary, monthlyAgg, recentReceived, recentSent] = await Promise.all([
      Note.find({ uploadedBy: userId })
        .select('_id title status downloadCount chocolateCount ratingAverage ratingCount')
        .lean(),
      Transaction.aggregate<{ _id: null; totalChocolatesSent: number; totalSpent: number }>([
        { $match: { supporter: userId, status: 'SUCCESS' } },
        {
          $group: {
            _id: null,
            totalChocolatesSent: { $sum: '$quantity' },
            totalSpent: { $sum: '$amount' },
          },
        },
      ]),
      Transaction.aggregate<{
        _id: { year: number; month: number };
        earnings: number;
        chocolates: number;
      }>([
        {
          $match: {
            creator: userId,
            status: 'SUCCESS',
            createdAt: { $gte: startDate },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' },
            },
            earnings: { $sum: '$amount' },
            chocolates: { $sum: '$quantity' },
          },
        },
      ]),
      Transaction.find({ creator: userId })
        .populate('note', 'title subject')
        .populate('supporter', SAFE_AUTHOR_FIELDS)
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
      Transaction.find({ supporter: userId })
        .populate('note', 'title subject')
        .populate('creator', SAFE_AUTHOR_FIELDS)
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
    ]);

    const noteIds = userNotes.map((n) => n._id);
    const recentReviews = noteIds.length
      ? await Review.find({ note: { $in: noteIds } })
          .populate('note', 'title subject')
          .populate('user', SAFE_AUTHOR_FIELDS)
          .sort({ createdAt: -1 })
          .limit(8)
          .lean()
      : [];

    let publishedNotes = 0;
    let privateNotes = 0;
    let totalDownloads = 0;
    let totalChocolatesOnNotes = 0;
    let weightedRatingSum = 0;
    let totalReviewsCount = 0;

    for (const note of userNotes) {
      if (note.status === 'published') publishedNotes += 1;
      else privateNotes += 1;
      totalDownloads += note.downloadCount;
      totalChocolatesOnNotes += note.chocolateCount;
      weightedRatingSum += note.ratingAverage * note.ratingCount;
      totalReviewsCount += note.ratingCount;
    }

    const averageRating =
      totalReviewsCount > 0 ? Math.round((weightedRatingSum / totalReviewsCount) * 100) / 100 : 0;

    const bucketMap = new Map(buckets.map((b) => [b.month, b]));
    for (const row of monthlyAgg) {
      const key = `${row._id.year}-${String(row._id.month).padStart(2, '0')}`;
      const bucket = bucketMap.get(key);
      if (bucket) {
        bucket.earnings = row.earnings;
        bucket.chocolates = row.chocolates;
      }
    }

    const activity = [
      ...recentReceived.map((tx) => ({
        id: String(tx._id),
        type: 'chocolate_received' as const,
        status: tx.status,
        quantity: tx.quantity,
        amount: tx.amount,
        message: tx.message,
        reference: tx.reference,
        note: tx.note,
        actor: tx.supporter,
        createdAt: tx.createdAt,
      })),
      ...recentSent.map((tx) => ({
        id: String(tx._id),
        type: 'chocolate_sent' as const,
        status: tx.status,
        quantity: tx.quantity,
        amount: tx.amount,
        message: tx.message,
        reference: tx.reference,
        note: tx.note,
        actor: tx.creator,
        createdAt: tx.createdAt,
      })),
      ...recentReviews.map((rev) => ({
        id: String(rev._id),
        type: 'review_received' as const,
        rating: rev.rating,
        comment: rev.comment,
        note: rev.note,
        actor: rev.user,
        createdAt: rev.createdAt,
      })),
    ]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 12);

    return sendSuccess(res, {
      totals: {
        totalNotes: userNotes.length,
        publishedNotes,
        privateNotes,
        totalDownloads,
        totalChocolatesOnNotes,
        chocolateBalance: req.user.chocolateBalance,
        totalEarnings: req.user.totalEarnings,
        totalChocolatesSent: sentSummary[0]?.totalChocolatesSent ?? 0,
        totalSpent: sentSummary[0]?.totalSpent ?? 0,
        totalReviewsReceived: totalReviewsCount,
        averageRating,
      },
      monthlyEarnings: buckets,
      recentActivity: activity,
    });
  })
);

export default router;
