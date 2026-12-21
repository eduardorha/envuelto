import { isUniqueConstraintError } from './prisma-errors';

describe('isUniqueConstraintError', () => {
  it('detects Prisma unique violations by code', () => {
    expect(isUniqueConstraintError({ code: 'P2002' })).toBe(true);
  });

  it('ignores other Prisma errors', () => {
    expect(isUniqueConstraintError({ code: 'P2025' })).toBe(false);
  });

  it('ignores non-object values', () => {
    expect(isUniqueConstraintError(null)).toBe(false);
    expect(isUniqueConstraintError(undefined)).toBe(false);
    expect(isUniqueConstraintError('P2002')).toBe(false);
    expect(isUniqueConstraintError(new Error('boom'))).toBe(false);
  });
});
