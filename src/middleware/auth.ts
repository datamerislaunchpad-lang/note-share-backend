import { NextFunction, Request, Response } from 'express';
import { User, UserDocument } from '../models/User';
import { AppError } from '../utils/appError';
import { AUTH_COOKIE_NAME, verifyAuthToken } from '../utils/jwt';

declare global {
  namespace Express {
    interface Request {
      user?: UserDocument;
    }
  }
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = req.cookies?.[AUTH_COOKIE_NAME] as string | undefined;

    if (!token) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
    }

    const payload = verifyAuthToken(token);
    const user = await User.findById(payload.userId);

    if (!user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'User account no longer exists'));
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = req.cookies?.[AUTH_COOKIE_NAME] as string | undefined;
    if (!token) {
      return next();
    }

    const payload = verifyAuthToken(token);
    const user = await User.findById(payload.userId);
    if (user) {
      req.user = user;
    }
    next();
  } catch {
    next();
  }
}
