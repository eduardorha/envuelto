import { PrismaClient, UserRole } from '@prisma/client';
import argon2 from 'argon2';
import { DEFAULT_ENVIRONMENTS } from '../src/environments/environment-defaults';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const email = (process.env.SEED_ADMIN_EMAIL ?? 'admin@example.com').trim().toLowerCase();
  const password = (process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMe123!').trim();
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  const admin = await prisma.user.upsert({
    where: { email },
    update: { passwordHash, role: UserRole.ADMIN, isActive: true },
    create: { email, passwordHash, role: UserRole.ADMIN },
  });

  const workspace = await prisma.workspace.upsert({
    where: { slug: 'general' },
    update: {},
    create: {
      name: 'General',
      slug: 'general',
      description: 'Espacio de trabajo creado por el seed para el proyecto de demostración.',
    },
  });

  const project = await prisma.project.upsert({
    where: { slug: 'demo-project' },
    update: { workspaceId: workspace.id },
    create: {
      workspaceId: workspace.id,
      name: 'Demo Project',
      slug: 'demo-project',
      description: 'Proyecto inicial para validar el administrador de ambientes.',
    },
  });

  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId: project.id, userId: admin.id } },
    update: {},
    create: { projectId: project.id, userId: admin.id },
  });

  for (const environment of DEFAULT_ENVIRONMENTS) {
    await prisma.environment.upsert({
      where: { projectId_name: { projectId: project.id, name: environment.name } },
      update: { label: environment.label, position: environment.position },
      create: { projectId: project.id, ...environment },
    });
  }

  console.log(`Seed completed for ${email} and project ${project.slug}`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
