import { CanonicalValuesService } from './canonical-values.service';

function createClient() {
  return {
    environmentVariableDefinition: {
      findMany: jest.fn().mockResolvedValue([{ id: 'def-1', key: 'API_URL' }]),
      create: jest.fn().mockImplementation(({ data }: { data: { key: string } }) => ({
        id: `def-${data.key}`,
        ...data,
      })),
    },
    environmentVariableValue: {
      findMany: jest.fn().mockResolvedValue([{ definitionId: 'def-1' }]),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue(undefined),
    },
  };
}

describe('CanonicalValuesService', () => {
  it('does nothing when there are no entries', async () => {
    const client = createClient();
    const service = new CanonicalValuesService();

    await service.upsertMany(client as never, 'env-1', []);

    expect(client.environmentVariableDefinition.findMany).not.toHaveBeenCalled();
  });

  it('creates missing definitions and values and updates existing ones', async () => {
    const client = createClient();
    const service = new CanonicalValuesService();

    await service.upsertMany(client as never, 'env-1', [
      { key: 'API_URL', encryptedValue: 'cipher-1', fingerprint: 'fp-1' },
      { key: 'NEW_KEY', encryptedValue: 'cipher-2', fingerprint: 'fp-2' },
    ]);

    expect(client.environmentVariableDefinition.create).toHaveBeenCalledWith({
      data: { key: 'NEW_KEY' },
    });
    expect(client.environmentVariableValue.createMany).toHaveBeenCalledWith({
      data: [
        {
          definitionId: 'def-NEW_KEY',
          environmentId: 'env-1',
          encryptedValue: 'cipher-2',
          valueFingerprint: 'fp-2',
        },
      ],
    });
    expect(client.environmentVariableValue.update).toHaveBeenCalledWith({
      where: { definitionId_environmentId: { definitionId: 'def-1', environmentId: 'env-1' } },
      data: { encryptedValue: 'cipher-1', valueFingerprint: 'fp-1' },
    });
  });
});
