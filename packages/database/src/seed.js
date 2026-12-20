// DEV ONLY. Creates a sample user, workspace and two businesses, all labelled [DEV SAMPLE].
// Uses the owner connection. Requires SEED_DEMO_EMAIL and SEED_DEMO_PASSWORD in .env.
import '../../../scripts/load-env.js';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '@nexora/security';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed in production.');
  process.exit(1);
}
const email = process.env.SEED_DEMO_EMAIL?.toLowerCase();
const password = process.env.SEED_DEMO_PASSWORD;
if (!email || !password || password.length < 10) {
  console.error('Set SEED_DEMO_EMAIL and SEED_DEMO_PASSWORD (min 10 chars) in .env to seed.');
  process.exit(1);
}

const prisma = new PrismaClient({ datasourceUrl: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL });

const user = await prisma.user.upsert({
  where: { email },
  update: {},
  create: { email, name: 'Demo User', passwordHash: await hashPassword(password) },
});

const slug = 'dev-sample-workspace';
let ws = await prisma.workspace.findUnique({ where: { slug } });
if (!ws) {
  ws = await prisma.workspace.create({
    data: {
      id: randomUUID(), name: '[DEV SAMPLE] Demo Holdings', slug,
      members: { create: { userId: user.id, role: 'owner' } },
    },
  });
  for (const b of [
    { name: '[DEV SAMPLE] Northstar Marketing', slug: 'northstar-marketing', industry: 'Digital marketing agency',
      description: 'AI-assisted marketing agency for US real estate brokerages.' },
    { name: '[DEV SAMPLE] Harbor Homes', slug: 'harbor-homes', industry: 'Real estate',
      description: 'Residential real estate brokerage.' },
  ]) {
    await prisma.business.create({
      data: { ...b, workspaceId: ws.id, profile: { create: { workspaceId: ws.id } } },
    });
  }
}
console.log(`Seeded workspace "${ws.name}" for ${email}.`);
await prisma.$disconnect();
