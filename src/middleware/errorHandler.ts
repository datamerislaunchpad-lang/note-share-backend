import { NextFunction, Request, Response } from 'express';
import { JsonWebTokenError, TokenExpiredError } from 'jsonwebtoken';
import mongoose from 'mongoose';
import multer from 'multer';
import { ZodError } from 'zod';
import { sendError } from '../utils/apiResponse';
import { AppError } from '../utils/appError';

interface MongoDuplicateKeyError extends Error {
  code?: number;
  keyValue?: Record<string, unknown>;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): Response {
  if (err instanceof AppError) {
    return sendError(res, err.statusCode, err.code, err.message);
  }

  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    const fieldPath = firstIssue?.path.length ? `${firstIssue.path.join('.')}: ` : '';
    const message = firstIssue
      ? `${fieldPath}${firstIssue.message}`
      : 'Request validation failed';
    return sendError(res, 400, 'VALIDATION_ERROR', message);
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const messages = Object.values(err.errors).map((e) => e.message);
    return sendError(res, 400, 'VALIDATION_ERROR', messages.join(', '));
  }

  if (err instanceof mongoose.Error.CastError) {
    return sendError(res, 400, 'INVALID_ID', `Invalid value for ${err.path}`);
  }

  const mongoErr = err as MongoDuplicateKeyError;
  if (mongoErr && mongoErr.code === 11000) {
    const duplicateFields = mongoErr.keyValue ? Object.keys(mongoErr.keyValue).join(', ') : 'field';
    return sendError(res, 409, 'DUPLICATE_KEY', `Duplicate value for ${duplicateFields}`);
  }

  if (err instanceof TokenExpiredError || err instanceof JsonWebTokenError) {
    return sendError(res, 401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
  }

  if (err instanceof multer.MulterError) {
    return sendError(res, 400, 'UPLOAD_ERROR', err.message);
  }

  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    return sendError(res, 400, 'INVALID_JSON', 'Malformed JSON request body');
  }

  console.error('Unhandled error:', err);
  return sendError(res, 500, 'INTERNAL_SERVER_ERROR', 'An unexpected error occurred');
}
