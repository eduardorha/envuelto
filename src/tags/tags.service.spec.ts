import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { TagsService } from './tags.service';

const projectId = 'project-1';
const actor = { id: 'user-1', email: 'user@example.com', role: 'EDITOR' as const, isActive: true };

function createFixture(options: { accessDenied?: boolean } = {}) {
  const client: Record<string, any> = {
    projectTag: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn().mockResolvedValue(undefined),
    },
    environmentVariable: {
      findFirst: jest.fn(),
    },
    environmentVariableTag: {
      create: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn().mockResolvedValue(undefined),
    },
  };
  client.$transaction = jest.fn(async (callback: (transaction: unknown) => Promise<unknown>) => callback(client));
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const access = {
    assertPermissions: options.accessDenied
      ? jest.fn().mockRejectedValue(new ForbiddenException('denied'))
      : jest.fn().mockResolvedValue(undefined),
  };
  const service = new TagsService(client as never, audit as never, access as never);
  return { service, client, audit, access };
}

describe('TagsService', () => {
  it('creates a tag and records the audit entry', async () => {
    const fixture = createFixture();
    fixture.client.projectTag.create.mockResolvedValue({ id: 'tag-1', name: 'database', color: '#3366cc' });

    const tag = await fixture.service.create(projectId, actor, { name: '  database  ', color: '#3366cc' });

    expect(tag).toEqual({ id: 'tag-1', name: 'database', color: '#3366cc' });
    expect(fixture.client.projectTag.create).toHaveBeenCalledWith({
      data: { projectId, name: 'database', color: '#3366cc', createdById: actor.id },
    });
    expect(fixture.audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'TAG_CREATED' }));
  });

  it('rejects a duplicated tag name in the project', async () => {
    const fixture = createFixture();
    fixture.client.projectTag.create.mockRejectedValue({ code: 'P2002' });

    await expect(fixture.service.create(projectId, actor, { name: 'database' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('requires the MANAGE_TAGS permission', async () => {
    const fixture = createFixture({ accessDenied: true });

    await expect(fixture.service.create(projectId, actor, { name: 'database' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(fixture.client.projectTag.create).not.toHaveBeenCalled();
  });

  it('updates a tag that belongs to the project', async () => {
    const fixture = createFixture();
    fixture.client.projectTag.findFirst.mockResolvedValue({ id: 'tag-1', name: 'db', color: null });
    fixture.client.projectTag.update.mockResolvedValue({ id: 'tag-1', name: 'database', color: '#111111' });

    await fixture.service.update(projectId, 'tag-1', actor, { name: 'database', color: '#111111' });

    expect(fixture.client.projectTag.update).toHaveBeenCalledWith({ where: { id: 'tag-1' }, data: { name: 'database', color: '#111111' } });
    expect(fixture.audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'TAG_UPDATED' }));
  });

  it('does not update a tag from another project', async () => {
    const fixture = createFixture();
    fixture.client.projectTag.findFirst.mockResolvedValue(null);

    await expect(fixture.service.update(projectId, 'tag-x', actor, { name: 'x' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('assigns a tag only when the variable belongs to the project and environment', async () => {
    const fixture = createFixture();
    fixture.client.projectTag.findFirst.mockResolvedValue({ id: 'tag-1', name: 'database' });
    fixture.client.environmentVariable.findFirst.mockResolvedValue({
      id: 'var-1',
      key: 'DATABASE_URL',
      environment: { name: 'develop', label: 'Develop' },
    });
    fixture.client.environmentVariableTag.create.mockResolvedValue(undefined);

    await fixture.service.assignToVariable(projectId, 'env-1', 'var-1', 'tag-1', actor);

    expect(fixture.client.environmentVariableTag.create).toHaveBeenCalledWith({
      data: { variableId: 'var-1', tagId: 'tag-1', createdById: actor.id },
    });
    expect(fixture.audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'VARIABLE_TAG_ASSIGNED' }));
  });

  it('rejects assigning a tag to a production variable for an editor', async () => {
    const fixture = createFixture();
    fixture.client.projectTag.findFirst.mockResolvedValue({ id: 'tag-1', name: 'database' });
    fixture.client.environmentVariable.findFirst.mockResolvedValue({
      id: 'var-1',
      key: 'DATABASE_URL',
      environment: { name: 'production', label: 'Production', isProtected: true },
    });

    await expect(
      fixture.service.assignToVariable(projectId, 'env-1', 'var-1', 'tag-1', actor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(fixture.client.environmentVariableTag.create).not.toHaveBeenCalled();
  });

  it('rejects unassigning a tag from a production variable for an editor', async () => {
    const fixture = createFixture();
    fixture.client.environmentVariable.findFirst.mockResolvedValue({
      id: 'var-1',
      key: 'DATABASE_URL',
      environment: { name: 'production', label: 'Production', isProtected: true },
    });

    await expect(
      fixture.service.unassignFromVariable(projectId, 'env-1', 'var-1', 'tag-1', actor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(fixture.client.environmentVariableTag.delete).not.toHaveBeenCalled();
  });

  it('rejects a tag that does not belong to the project', async () => {
    const fixture = createFixture();
    fixture.client.projectTag.findFirst.mockResolvedValue(null);
    fixture.client.environmentVariable.findFirst.mockResolvedValue({
      id: 'var-1',
      key: 'DATABASE_URL',
      environment: { name: 'develop', label: 'Develop' },
    });

    await expect(fixture.service.assignToVariable(projectId, 'env-1', 'var-1', 'tag-x', actor)).rejects.toBeInstanceOf(NotFoundException);
    expect(fixture.client.environmentVariableTag.create).not.toHaveBeenCalled();
  });

  it('rejects a duplicated association', async () => {
    const fixture = createFixture();
    fixture.client.projectTag.findFirst.mockResolvedValue({ id: 'tag-1', name: 'database' });
    fixture.client.environmentVariable.findFirst.mockResolvedValue({
      id: 'var-1',
      key: 'DATABASE_URL',
      environment: { name: 'develop', label: 'Develop' },
    });
    fixture.client.environmentVariableTag.create.mockRejectedValue({ code: 'P2002' });

    await expect(fixture.service.assignToVariable(projectId, 'env-1', 'var-1', 'tag-1', actor)).rejects.toBeInstanceOf(ConflictException);
  });

  it('unassigns an existing tag association', async () => {
    const fixture = createFixture();
    fixture.client.environmentVariable.findFirst.mockResolvedValue({
      id: 'var-1',
      key: 'DATABASE_URL',
      environment: { name: 'develop', label: 'Develop' },
    });
    fixture.client.environmentVariableTag.findUnique.mockResolvedValue({ variableId: 'var-1', tagId: 'tag-1' });

    await fixture.service.unassignFromVariable(projectId, 'env-1', 'var-1', 'tag-1', actor);

    expect(fixture.client.environmentVariableTag.delete).toHaveBeenCalledWith({ where: { variableId_tagId: { variableId: 'var-1', tagId: 'tag-1' } } });
  });

  it('rejects unassigning a tag the variable does not have', async () => {
    const fixture = createFixture();
    fixture.client.environmentVariable.findFirst.mockResolvedValue({
      id: 'var-1',
      key: 'DATABASE_URL',
      environment: { name: 'develop', label: 'Develop' },
    });
    fixture.client.environmentVariableTag.findUnique.mockResolvedValue(null);

    await expect(fixture.service.unassignFromVariable(projectId, 'env-1', 'var-1', 'tag-1', actor)).rejects.toBeInstanceOf(NotFoundException);
  });
});
