import { Router } from 'express';
import { Note } from '../models/Note';
import { Transaction } from '../models/Transaction';
import { User } from '../models/User';
import { sendSuccess } from '../utils/apiResponse';
import { asyncHandler } from '../utils/asyncHandler';

const router = Router();

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const [totalNotes, totalUsers, chocolateAgg] = await Promise.all([
      Note.countDocuments({ status: 'published' }),
      User.countDocuments(),
      Transaction.aggregate<{ _id: null; totalChocolates: number }>([
        { $match: { status: 'SUCCESS' } },
        { $group: { _id: null, totalChocolates: { $sum: '$quantity' } } },
      ]),
    ]);

    return sendSuccess(res, {
      totalNotes,
      totalUsers,
      totalChocolates: chocolateAgg[0]?.totalChocolates ?? 0,
    });
  })
);

export default router;
