import mongoose, { Document, Schema, Types } from 'mongoose';

export type TransactionStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';

export interface ITransaction {
  supporter: Types.ObjectId;
  creator: Types.ObjectId;
  note: Types.ObjectId;
  quantity: number;
  amount: number;
  message: string;
  status: TransactionStatus;
  reference: string;
  createdAt: Date;
  updatedAt: Date;
}

export type TransactionDocument = Document & ITransaction;

const transactionSchema = new Schema<ITransaction>(
  {
    supporter: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    creator: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    note: {
      type: Schema.Types.ObjectId,
      ref: 'Note',
      required: true,
      index: true,
    },
    quantity: {
      type: Number,
      required: [true, 'Quantity is required'],
      min: [1, 'Quantity must be at least 1'],
      validate: {
        validator: Number.isInteger,
        message: 'Quantity must be an integer',
      },
    },
    amount: {
      type: Number,
      required: [true, 'Amount is required'],
      min: [10, 'Amount must be at least Rs 10'],
    },
    message: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    status: {
      type: String,
      enum: ['PENDING', 'SUCCESS', 'FAILED', 'CANCELLED'],
      default: 'PENDING',
      index: true,
    },
    reference: {
      type: String,
      required: [true, 'Transaction reference is required'],
      unique: true,
      trim: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

export const Transaction = mongoose.model<ITransaction>('Transaction', transactionSchema);
