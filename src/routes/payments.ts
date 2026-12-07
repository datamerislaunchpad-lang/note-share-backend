import crypto from 'node:crypto';
import { Request, Response, Router } from 'express';
import mongoose, { FilterQuery } from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { Note } from '../models/Note';
import { ITransaction, Transaction, TransactionDocument, TransactionStatus } from '../models/Transaction';
import { User } from '../models/User';
import { sendSuccess } from '../utils/apiResponse';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import { assertValidObjectId, SAFE_AUTHOR_FIELDS } from '../utils/noteHelpers';

const router = Router();

export const CHOCOLATE_PRICE_INR = 10;

const createPaymentSchema = z.object({
  noteId: z.string().trim().min(1, 'noteId is required'),
  quantity: z.coerce
    .number()
    .int('Quantity must be a whole number')
    .min(1, 'Quantity must be at least 1')
    .max(100, 'Quantity cannot exceed 100 per transaction'),
  message: z.string().trim().max(500, 'Message cannot exceed 500 characters').optional().default(''),
});

const listPaymentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
  status: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'CANCELLED']).optional(),
});

async function createTransactionHandler(req: Request, res: Response): Promise<Response> {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  const input = createPaymentSchema.parse(req.body);
  const noteId = assertValidObjectId(input.noteId, 'note ID');

  const note = await Note.findById(noteId);
  if (!note) {
    throw new AppError(404, 'NOTE_NOT_FOUND', 'Note not found');
  }

  if (note.status === 'private') {
    throw new AppError(403, 'FORBIDDEN', 'Cannot send chocolates for a private note');
  }

  if (note.uploadedBy.toString() === req.user._id.toString()) {
    throw new AppError(
      403,
      'SELF_SUPPORT_NOT_ALLOWED',
      'Creators cannot buy chocolates for their own notes'
    );
  }

  // Server computes all prices; never trust client-submitted amounts.
  const amount = input.quantity * CHOCOLATE_PRICE_INR;
  const reference = `CHOC-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  const transaction = await Transaction.create({
    supporter: req.user._id,
    creator: note.uploadedBy,
    note: note._id,
    quantity: input.quantity,
    amount,
    message: input.message,
    status: 'PENDING',
    reference,
  });

  await transaction.populate([
    { path: 'note', select: 'title subject' },
    { path: 'supporter', select: SAFE_AUTHOR_FIELDS },
    { path: 'creator', select: SAFE_AUTHOR_FIELDS },
  ]);

  return sendSuccess(res, { transaction }, 201);
}

async function transitionPendingTransaction(
  rawId: string,
  supporterId: mongoose.Types.ObjectId,
  nextStatus: Exclude<TransactionStatus, 'PENDING'>
): Promise<TransactionDocument> {
  const txId = assertValidObjectId(rawId, 'transaction ID');

  const existing = await Transaction.findById(txId);
  if (!existing) {
    throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found');
  }

  if (existing.supporter.toString() !== supporterId.toString()) {
    throw new AppError(403, 'FORBIDDEN', 'You can only update your own transactions');
  }

  const updated = await Transaction.findOneAndUpdate(
    { _id: txId, supporter: supporterId, status: 'PENDING' },
    { $set: { status: nextStatus } },
    { new: true }
  );

  if (!updated) {
    throw new AppError(
      409,
      'TRANSACTION_ALREADY_PROCESSED',
      `Transaction has already been processed (status: ${existing.status})`
    );
  }

  return updated;
}

async function listUserTransactions(
  req: Request,
  res: Response,
  roleField: 'supporter' | 'creator'
): Promise<Response> {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  const query = listPaymentsQuerySchema.parse(req.query);
  const filter: FilterQuery<ITransaction> = {
    [roleField]: req.user._id,
  };

  if (query.status) {
    filter.status = query.status;
  }

  const [transactions, total] = await Promise.all([
    Transaction.find(filter)
      .populate('note', 'title subject')
      .populate('supporter', SAFE_AUTHOR_FIELDS)
      .populate('creator', SAFE_AUTHOR_FIELDS)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    Transaction.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    transactions,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  });
}

router.post('/', requireAuth, asyncHandler(createTransactionHandler));
router.post('/create', requireAuth, asyncHandler(createTransactionHandler));

router.get(
  '/sent',
  requireAuth,
  asyncHandler(async (req, res) => listUserTransactions(req, res, 'supporter'))
);

router.get(
  '/received',
  requireAuth,
  asyncHandler(async (req, res) => listUserTransactions(req, res, 'creator'))
);

router.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const txId = assertValidObjectId(req.params.id, 'transaction ID');
    const transaction = await Transaction.findById(txId)
      .populate('note', 'title subject')
      .populate('supporter', SAFE_AUTHOR_FIELDS)
      .populate('creator', SAFE_AUTHOR_FIELDS);

    if (!transaction) {
      throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found');
    }

    const userId = req.user._id.toString();
    const isSupporter = transaction.supporter._id.toString() === userId;
    const isCreator = transaction.creator._id.toString() === userId;

    if (!isSupporter && !isCreator) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this transaction');
    }

    return sendSuccess(res, { transaction });
  })
);

router.post(
  '/:id/simulate-success',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const transaction = await transitionPendingTransaction(
      req.params.id,
      req.user._id,
      'SUCCESS'
    );

    await Promise.all([
      User.findByIdAndUpdate(transaction.creator, {
        $inc: {
          chocolateBalance: transaction.quantity,
          totalEarnings: transaction.amount,
        },
      }),
      Note.findByIdAndUpdate(transaction.note, {
        $inc: {
          chocolateCount: transaction.quantity,
        },
      }),
    ]);

    await transaction.populate([
      { path: 'note', select: 'title subject' },
      { path: 'supporter', select: SAFE_AUTHOR_FIELDS },
      { path: 'creator', select: SAFE_AUTHOR_FIELDS },
    ]);

    return sendSuccess(res, { transaction });
  })
);

router.post(
  '/:id/simulate-failure',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const transaction = await transitionPendingTransaction(
      req.params.id,
      req.user._id,
      'FAILED'
    );

    await transaction.populate([
      { path: 'note', select: 'title subject' },
      { path: 'supporter', select: SAFE_AUTHOR_FIELDS },
      { path: 'creator', select: SAFE_AUTHOR_FIELDS },
    ]);

    return sendSuccess(res, { transaction });
  })
);

router.post(
  '/:id/cancel',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const transaction = await transitionPendingTransaction(
      req.params.id,
      req.user._id,
      'CANCELLED'
    );

    await transaction.populate([
      { path: 'note', select: 'title subject' },
      { path: 'supporter', select: SAFE_AUTHOR_FIELDS },
      { path: 'creator', select: SAFE_AUTHOR_FIELDS },
    ]);

    return sendSuccess(res, { transaction });
  })
);

export default router;
