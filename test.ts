import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-jwt-secret-key-at-least-16-chars';
process.env.FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';

class CookieJar {
  private cookies = new Map<string, string>();

  capture(res: Response): void {
    const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const rawHeaders = typeof getSetCookie === 'function'
      ? getSetCookie.call(res.headers)
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie') as string]
        : [];

    for (const header of rawHeaders) {
      const firstPart = header.split(';')[0];
      const eqIdx = firstPart.indexOf('=');
      if (eqIdx > 0) {
        const name = firstPart.slice(0, eqIdx).trim();
        const value = firstPart.slice(eqIdx + 1).trim();
        if (value === '') {
          this.cookies.delete(name);
        } else {
          this.cookies.set(name, value);
        }
      }
    }
  }

  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

interface ApiResult<T = unknown> {
  status: number;
  body: {
    success: boolean;
    data?: T;
    error?: { code: string; message: string };
  };
}

async function requestJson<T = unknown>(
  baseUrl: string,
  jar: CookieJar | null,
  method: string,
  pathname: string,
  payload?: unknown
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  if (jar && jar.header()) {
    headers.Cookie = jar.header();
  }
  let body: BodyInit | undefined;
  if (payload instanceof FormData) {
    body = payload;
  } else if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(payload);
  }

  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body,
  });

  if (jar) {
    jar.capture(res);
  }

  const json = (await res.json()) as ApiResult<T>['body'];
  return { status: res.status, body: json };
}

async function main(): Promise<void> {
  const { createApp } = await import('./src/app');
  const { UPLOADS_DIR } = await import('./src/middleware/upload');

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });

  const mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri('notes-and-chocolates-test');
  await mongoose.connect(uri);

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test HTTP server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  let passed = 0;
  let failed = 0;

  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      passed += 1;
      console.log(`PASS: ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL: ${name}`);
      console.error(err instanceof Error ? `  -> ${err.message}` : err);
    }
  };

  const creatorJar = new CookieJar();
  const supporterJar = new CookieJar();
  let creatorId = '';
  let noteId = '';
  let uploadedFilePath = '';
  let transactionId = '';

  try {
    await check('GET /api/health responds with ok', async () => {
      const res = await requestJson<{ status: string }>(baseUrl, null, 'GET', '/api/health');
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.data?.status, 'ok');
    });

    await check('Register and login creator user with HTTP-only cookie', async () => {
      const reg = await requestJson<{ user: { _id: string; email?: string } }>(
        baseUrl,
        creatorJar,
        'POST',
        '/api/auth/register',
        {
          name: 'Creator One',
          email: 'creator1@test.edu',
          password: 'Password@123',
          designation: 'student',
          college: 'Test University',
          department: 'Computer Science',
        }
      );
      assert.equal(reg.status, 201);
      assert.equal(reg.body.success, true);
      creatorId = reg.body.data!.user._id;
      assert.ok(creatorId);

      const me = await requestJson<{ user: { _id: string } }>(
        baseUrl,
        creatorJar,
        'GET',
        '/api/auth/me'
      );
      assert.equal(me.status, 200);
      assert.equal(me.body.data?.user._id, creatorId);

      await requestJson(baseUrl, creatorJar, 'POST', '/api/auth/logout');

      const login = await requestJson<{ user: { _id: string } }>(
        baseUrl,
        creatorJar,
        'POST',
        '/api/auth/login',
        {
          email: 'creator1@test.edu',
          password: 'Password@123',
        }
      );
      assert.equal(login.status, 200);
      assert.equal(login.body.success, true);
      assert.equal(login.body.data?.user._id, creatorId);
    });

    await check('Upload a note as authenticated creator', async () => {
      const form = new FormData();
      const fileContent = 'Binary Search and Dynamic Programming study guide';
      form.append('file', new Blob([fileContent], { type: 'text/plain' }), 'algo-guide.txt');
      form.append('title', 'Unique Graph Theory Study Guide');
      form.append('subject', 'Algorithms');
      form.append('description', 'Dijkstra, BFS, DFS, and MST summaries');
      form.append('department', 'Computer Science');
      form.append('course', 'B.Tech CSE');
      form.append('year', '3rd Year');
      form.append('semester', 'Sem 5');
      form.append('status', 'published');

      const res = await requestJson<{ note: { _id: string; file: { filePath: string } } }>(
        baseUrl,
        creatorJar,
        'POST',
        '/api/notes',
        form
      );
      assert.equal(res.status, 201);
      assert.equal(res.body.success, true);
      noteId = res.body.data!.note._id;
      uploadedFilePath = res.body.data!.note.file.filePath;
      assert.ok(noteId);
    });

    await check('Search finds the uploaded note', async () => {
      const res = await requestJson<{ notes: Array<{ _id: string; title: string }> }>(
        baseUrl,
        null,
        'GET',
        '/api/notes?search=Unique%20Graph%20Theory'
      );
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      const found = res.body.data!.notes.some((n) => n._id === noteId);
      assert.equal(found, true, 'Uploaded note should appear in search results');
    });

    await check('Creator cannot review their own note', async () => {
      const res = await requestJson(
        baseUrl,
        creatorJar,
        'POST',
        `/api/notes/${noteId}/reviews`,
        { rating: 5, comment: 'Self praise' }
      );
      assert.equal(res.status, 403);
      assert.equal(res.body.success, false);
    });

    await check('Creator cannot support (buy chocolates for) their own note', async () => {
      const res = await requestJson(baseUrl, creatorJar, 'POST', '/api/payments', {
        noteId,
        quantity: 2,
        message: 'Self tip',
      });
      assert.equal(res.status, 403);
      assert.equal(res.body.success, false);
    });

    await check('Second user reviews the note and updates ratingAverage/ratingCount', async () => {
      const reg2 = await requestJson<{ user: { _id: string } }>(
        baseUrl,
        supporterJar,
        'POST',
        '/api/auth/register',
        {
          name: 'Supporter Two',
          email: 'supporter2@test.edu',
          password: 'Password@123',
          designation: 'teacher',
        }
      );
      assert.equal(reg2.status, 201);

      const rev = await requestJson<{
        review: { rating: number };
        ratingAverage: number;
        ratingCount: number;
      }>(baseUrl, supporterJar, 'POST', `/api/notes/${noteId}/reviews`, {
        rating: 5,
        comment: 'Clear and concise!',
      });
      assert.equal(rev.status, 201);
      assert.equal(rev.body.data?.ratingAverage, 5);
      assert.equal(rev.body.data?.ratingCount, 1);
    });

    await check('Non-owner cannot delete another user note', async () => {
      const res = await requestJson(baseUrl, supporterJar, 'DELETE', `/api/notes/${noteId}`);
      assert.equal(res.status, 403);
      assert.equal(res.body.success, false);
    });

    await check('Second user sends 3 chocolates (server computes Rs 30) and creator balance increases by 3', async () => {
      const createTx = await requestJson<{
        transaction: { _id: string; amount: number; status: string };
      }>(baseUrl, supporterJar, 'POST', '/api/payments', {
        noteId,
        quantity: 3,
        amount: 1, // should be ignored by server
        message: 'Thanks for the graph notes!',
      });
      assert.equal(createTx.status, 201);
      assert.equal(createTx.body.data?.transaction.amount, 30);
      assert.equal(createTx.body.data?.transaction.status, 'PENDING');
      transactionId = createTx.body.data!.transaction._id;

      const simSuccess = await requestJson<{ transaction: { status: string } }>(
        baseUrl,
        supporterJar,
        'POST',
        `/api/payments/${transactionId}/simulate-success`
      );
      assert.equal(simSuccess.status, 200);
      assert.equal(simSuccess.body.data?.transaction.status, 'SUCCESS');

      const creatorMe = await requestJson<{
        user: { chocolateBalance: number; totalEarnings: number };
      }>(baseUrl, creatorJar, 'GET', '/api/auth/me');
      assert.equal(creatorMe.status, 200);
      assert.equal(creatorMe.body.data?.user.chocolateBalance, 3);
      assert.equal(creatorMe.body.data?.user.totalEarnings, 30);

      const noteRes = await requestJson<{ note: { chocolateCount: number } }>(
        baseUrl,
        null,
        'GET',
        `/api/notes/${noteId}`
      );
      assert.equal(noteRes.status, 200);
      assert.equal(noteRes.body.data?.note.chocolateCount, 3);
    });

    await check('Calling simulate-success twice returns 409 and credits creator only once', async () => {
      const secondCall = await requestJson(
        baseUrl,
        supporterJar,
        'POST',
        `/api/payments/${transactionId}/simulate-success`
      );
      assert.equal(secondCall.status, 409);
      assert.equal(secondCall.body.success, false);

      const creatorMe = await requestJson<{
        user: { chocolateBalance: number; totalEarnings: number };
      }>(baseUrl, creatorJar, 'GET', '/api/auth/me');
      assert.equal(creatorMe.body.data?.user.chocolateBalance, 3);
      assert.equal(creatorMe.body.data?.user.totalEarnings, 30);
    });

    await check('Owner can delete their own note', async () => {
      const del = await requestJson(baseUrl, creatorJar, 'DELETE', `/api/notes/${noteId}`);
      assert.equal(del.status, 200);
      assert.equal(del.body.success, true);
    });
  } finally {
    if (uploadedFilePath) {
      const fullPath = path.resolve(process.cwd(), uploadedFilePath);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
    await mongod.stop();
  }

  console.log(`\nTest Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
