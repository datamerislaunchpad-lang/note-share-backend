import { connectDatabase, disconnectDatabase } from '../config/db';
import { seedDatabase } from './seedData';

async function main(): Promise<void> {
  await connectDatabase();
  console.log('Connected to MongoDB for seeding...');

  const summary = await seedDatabase({ reset: true });
  console.log('Seed completed successfully:', summary);
  console.log('Demo login: aarav@example.com / Password@123');

  await disconnectDatabase();
}

main().catch(async (err) => {
  console.error('Seed failed:', err);
  await disconnectDatabase();
  process.exit(1);
});
