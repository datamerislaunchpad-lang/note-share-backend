import mongoose, { Document, Schema, Types } from 'mongoose';

export type NoteStatus = 'published' | 'private';

export interface INoteFile {
  originalName: string;
  fileName: string;
  filePath: string;
  mimeType: string;
  size: number;
}

export interface INote {
  title: string;
  description: string;
  subject: string;
  department: string;
  course: string;
  year: string;
  semester: string;
  file: INoteFile;
  uploadedBy: Types.ObjectId;
  downloadCount: number;
  chocolateCount: number;
  ratingAverage: number;
  ratingCount: number;
  status: NoteStatus;
  createdAt: Date;
  updatedAt: Date;
}

export type NoteDocument = Document & INote;

const noteFileSchema = new Schema<INoteFile>(
  {
    originalName: { type: String, required: true, trim: true },
    fileName: { type: String, required: true, trim: true },
    filePath: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true, trim: true },
    size: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const noteSchema = new Schema<INote>(
  {
    title: {
      type: String,
      required: [true, 'Title is required'],
      trim: true,
      maxlength: 160,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    subject: {
      type: String,
      required: [true, 'Subject is required'],
      trim: true,
      maxlength: 120,
    },
    department: {
      type: String,
      trim: true,
      default: '',
    },
    course: {
      type: String,
      trim: true,
      default: '',
    },
    year: {
      type: String,
      trim: true,
      default: '',
    },
    semester: {
      type: String,
      trim: true,
      default: '',
    },
    file: {
      type: noteFileSchema,
      required: [true, 'File metadata is required'],
    },
    uploadedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    downloadCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    chocolateCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    ratingAverage: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    ratingCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: ['published', 'private'],
      default: 'published',
      index: true,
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

noteSchema.index({ title: 'text', description: 'text', subject: 'text' });
noteSchema.index({ status: 1, subject: 1, department: 1, course: 1 });

export const Note = mongoose.model<INote>('Note', noteSchema);
