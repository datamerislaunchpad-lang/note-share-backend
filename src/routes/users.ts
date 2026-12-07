import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { sendSuccess } from '../utils/apiResponse';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';

const router = Router();

const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80).optional(),
  designation: z.enum(['student', 'teacher']).optional(),
  college: z.string().trim().max(160).optional(),
  department: z.string().trim().max(120).optional(),
  course: z.string().trim().max(120).optional(),
  year: z
    .union([z.string(), z.number()])
    .optional()
    .transform((val) => (val === undefined ? undefined : String(val).trim())),
  bio: z.string().trim().max(500).optional(),
});

router.put(
  '/profile',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const updates = updateProfileSchema.parse(req.body);

    if (updates.name !== undefined) req.user.name = updates.name;
    if (updates.designation !== undefined) req.user.designation = updates.designation;
    if (updates.college !== undefined) req.user.college = updates.college;
    if (updates.department !== undefined) req.user.department = updates.department;
    if (updates.course !== undefined) req.user.course = updates.course;
    if (updates.year !== undefined) req.user.year = updates.year;
    if (updates.bio !== undefined) req.user.bio = updates.bio;

    await req.user.save();

    return sendSuccess(res, { user: req.user.toJSON() });
  })
);

export default router;
