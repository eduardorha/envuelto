import { ForbiddenException } from '@nestjs/common';
import {
  assertEditorMayAccessEnvironment,
  assertEditorMayAccessEnvironments,
  isEditorBlockedFromEnvironment,
} from './production-environment.helper';

const editor = { role: 'EDITOR' as const };
const admin = { role: 'ADMIN' as const };

describe('protected environment authorization', () => {
  it('blocks editors on protected environments', () => {
    expect(isEditorBlockedFromEnvironment(editor, { isProtected: true })).toBe(true);
    expect(() => assertEditorMayAccessEnvironment(editor, { isProtected: true })).toThrow(
      ForbiddenException,
    );
  });

  it('allows admins and unprotected environments', () => {
    expect(isEditorBlockedFromEnvironment(admin, { isProtected: true })).toBe(false);
    expect(isEditorBlockedFromEnvironment(editor, { isProtected: false })).toBe(false);
    expect(() => assertEditorMayAccessEnvironment(editor, { isProtected: false })).not.toThrow();
  });

  it('uses a custom message when provided', () => {
    expect(() =>
      assertEditorMayAccessEnvironment(editor, { isProtected: true }, 'custom message'),
    ).toThrow('custom message');
  });

  it('checks every environment in the list', () => {
    expect(() =>
      assertEditorMayAccessEnvironments(editor, [{ isProtected: false }, { isProtected: true }]),
    ).toThrow(ForbiddenException);
    expect(() =>
      assertEditorMayAccessEnvironments(editor, [{ isProtected: false }, { isProtected: false }]),
    ).not.toThrow();
  });
});
