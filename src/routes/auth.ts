import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { User } from '../models/User';
import { sendSuccess } from '../utils/apiResponse';
import { AppError } from '../utils/appError';
import { asyncHandler } from '../utils/asyncHandler';
import {
  AUTH_COOKIE_NAME,
  getAuthCookieOptions,
  getClearAuthCookieOptions,
  signAuthToken,
} from '../utils/jwt';

const router = Router();

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().toLowerCase().email('Please provide a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  designation: z.enum(['student', 'teacher']).default('student'),
  college: z.string().trim().max(160).optional().default(''),
  department: z.string().trim().max(120).optional().default(''),
  course: z.string().trim().max(120).optional().default(''),
  year: z
    .union([z.string(), z.number()])
    .optional()
    .default('')
    .transform((val) => String(val).trim()),
  bio: z.string().trim().max(500).optional().default(''),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Please provide a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

router.post(
  '/register',
  asyncHandler(async (req, res) => {
    const input = registerSchema.parse(req.body);

    const existingUser = await User.findOne({ email: input.email });
    if (existingUser) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
    }

    const user = await User.create({
      name: input.name,
      email: input.email,
      password: input.password,
      designation: input.designation,
      college: input.college,
      department: input.department,
      course: input.course,
      year: input.year,
      bio: input.bio,
    });

    const token = signAuthToken({
      userId: user._id.toString(),
      designation: user.designation,
    });

    res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());

    return sendSuccess(res, { user: user.toJSON() }, 201);
  })
);

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const input = loginSchema.parse(req.body);

    const user = await User.findOne({ email: input.email }).select('+password');
    if (!user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const isMatch = await user.comparePassword(input.password);
    if (!isMatch) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const token = signAuthToken({
      userId: user._id.toString(),
      designation: user.designation,
    });

    res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());

    return sendSuccess(res, { user: user.toJSON() });
  })
);

router.post('/logout', (_req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, getClearAuthCookieOptions());
  return sendSuccess(res, { message: 'Logged out successfully' });
});

router.get('/me', requireAuth, (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  return sendSuccess(res, { user: req.user.toJSON() });
});

export default router;
