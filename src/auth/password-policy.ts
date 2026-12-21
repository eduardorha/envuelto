import { BadRequestException } from '@nestjs/common';

export interface PasswordPolicyResult {
  valid: boolean;
  errors: string[];
}

const MIN_LENGTH = 12;
const MAX_LENGTH = 128;

const UPPERCASE_RE = /[A-Z]/;
const LOWERCASE_RE = /[a-z]/;
const DIGIT_RE = /\d/;
const SYMBOL_RE = /[^A-Za-z0-9]/;

/**
 * Valida que una contraseña cumpla la política de complejidad:
 * - Entre 12 y 128 caracteres
 * - Al menos una mayúscula, una minúscula, un dígito y un símbolo
 */
export function validatePasswordPolicy(password: string): PasswordPolicyResult {
  const errors: string[] = [];

  if (password.length < MIN_LENGTH) {
    errors.push(`La contraseña debe tener al menos ${MIN_LENGTH} caracteres`);
  }
  if (password.length > MAX_LENGTH) {
    errors.push(`La contraseña no puede superar los ${MAX_LENGTH} caracteres`);
  }
  if (!UPPERCASE_RE.test(password)) {
    errors.push('La contraseña debe contener al menos una letra mayúscula');
  }
  if (!LOWERCASE_RE.test(password)) {
    errors.push('La contraseña debe contener al menos una letra minúscula');
  }
  if (!DIGIT_RE.test(password)) {
    errors.push('La contraseña debe contener al menos un dígito');
  }
  if (!SYMBOL_RE.test(password)) {
    errors.push('La contraseña debe contener al menos un símbolo');
  }

  return { valid: errors.length === 0, errors };
}

export function assertPasswordPolicy(password: string): void {
  const result = validatePasswordPolicy(password);
  if (!result.valid) {
    throw new BadRequestException(result.errors.join('. '));
  }
}
