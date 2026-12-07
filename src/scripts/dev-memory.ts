import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { seedIfEmpty } from './seedData';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

async function main(): Promise<void> {
  const dbPath = path.resolve(process.cwd(), '.mongo-data');
  fs.mkdirSync(dbPath, { recursive: true });

  console.log(`Starting mongodb-memory-server (data dir: ${dbPath})...`);
  const mongod = await MongoMemoryServer.create({
    instance: {
      dbPath,
      storageEngine: 'wiredTiger',
    },
  });

  const uri = mongod.getUri('notes-and-chocolates');
  console.log(`In-memory MongoDB ready at ${uri}`);

  await mongoose.connect(uri);
  await seedIfEmpty();
  await mongoose.disconnect();

  const tsxCli = require.resolve('tsx/cli');
  const child = spawn(process.execPath, [tsxCli, 'watch', 'src/server.ts'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      MONGODB_URI: uri,
    },
  });

  let stopping = false;
  const cleanup = async () => {
    if (stopping) return;
    stopping = true;
    if (!child.killed) {
      child.kill('SIGTERM');
    }
    await mongod.stop();
  };

  child.on('exit', async (code) => {
    await cleanup();
    process.exit(code ?? 0);
  });

  process.on('SIGINT', async () => {
    await cleanup();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    await cleanup();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error('Failed to start dev:memory environment:', err);
  process.exit(1);
});
