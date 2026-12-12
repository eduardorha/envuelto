import { Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { ConfigService } from '@nestjs/config';

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

/** Almacenamiento en memoria de intentos de login por IP */
const loginAttempts = new Map<string, { attempts: number; firstAttempt: number }>();

@Injectable()
export class LoginRateLimitService {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly configService: ConfigService;

  constructor(configService: ConfigService) {
    this.configService = configService;
    // Leer configuración o usar valores por defecto
    const configuredMax = configService.get<number>('app.loginMaxAttempts');
    const configuredWindow = configService.get<number>('app.loginWindowMs');

    this.maxAttempts = configuredMax ?? DEFAULT_MAX_ATTEMPTS;
    this.windowMs = configuredWindow ?? DEFAULT_WINDOW_MS;
  }

  /** Verificar si la IP excedió el límite de intentos */
  checkLoginLimit(ip: string): { allowed: boolean; remaining: number; resetAt: Date } {
    const now = Date.now();
    const record = loginAttempts.get(ip);

    if (!record) {
      // Primer intento - crear registro
      loginAttempts.set(ip, {
        attempts: 1,
        firstAttempt: now,
      });
      return { allowed: true, remaining: this.maxAttempts - 1, resetAt: new Date(now + this.windowMs) };
    }

    // Ya hay intentos previos
    if (now - record.firstAttempt > this.windowMs) {
      // Ventana expirada - reiniciar contador
      loginAttempts.set(ip, {
        attempts: 1,
        firstAttempt: now,
      });
      return { allowed: true, remaining: this.maxAttempts - 1, resetAt: new Date(now + this.windowMs) };
    }

    // Sigue dentro de la ventana
    record.attempts += 1;

    if (record.attempts > this.maxAttempts) {
      // Excedió el límite
      const resetAt = new Date(record.firstAttempt + this.windowMs);
      return { allowed: false, remaining: 0, resetAt };
    }

    return { allowed: true, remaining: this.maxAttempts - record.attempts, resetAt: new Date(record.firstAttempt + this.windowMs) };
  }

  /** Obtener mensaje de cuándo podrán volver a intentar */
  getLimitMessage(resetAt: Date): string {
    return `Demasiados intentos fallidos. Inténtalo nuevamente después de ${resetAt.toLocaleTimeString()}`;
  }

  /** Resetear el contador para una IP (útil para testing o após reset manual) */
  resetLimit(ip: string): void {
    loginAttempts.delete(ip);
  }
}