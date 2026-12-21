#!/usr/bin/env node
'use strict';

/**
 * Benchmark de carga con presupuestos de latencia.
 *
 * Uso:
 *   BENCH_BASE_URL=http://127.0.0.1:3020 npm run bench:load
 *
 * Variables:
 *   BENCH_BASE_URL              URL del servidor (por defecto http://127.0.0.1:3020)
 *   BENCH_DURATION_SECONDS      Duración por objetivo (por defecto 5)
 *   BENCH_CONNECTIONS           Conexiones concurrentes (por defecto 10)
 *   BENCH_P95_HEALTH_MS         Presupuesto de salud (por defecto 100)
 *   BENCH_P95_LOGIN_MS          Presupuesto de login (por defecto 400)
 *
 * Sale con código 1 si se supera un presupuesto o hay errores HTTP.
 */

const autocannon = require('autocannon');

const BASE_URL = (process.env.BENCH_BASE_URL || 'http://127.0.0.1:3020').replace(/\/+$/, '');
const DURATION = Number(process.env.BENCH_DURATION_SECONDS || 5);
const CONNECTIONS = Number(process.env.BENCH_CONNECTIONS || 10);

const TARGETS = [
  { path: '/health', budgetMs: Number(process.env.BENCH_P95_HEALTH_MS || 100) },
  { path: '/login', budgetMs: Number(process.env.BENCH_P95_LOGIN_MS || 400) },
];

function runTarget(target) {
  return new Promise((resolve, reject) => {
    const instance = autocannon(
      {
        url: `${BASE_URL}${target.path}`,
        connections: CONNECTIONS,
        duration: DURATION,
        timeout: 10,
      },
      (error, result) => {
        if (error) reject(error);
        else resolve(result);
      },
    );
    autocannon.track(instance, { renderProgressBar: false });
  });
}

async function main() {
  let failed = false;

  for (const target of TARGETS) {
    const result = await runTarget(target);
    const p975 = result.latency.p97_5;
    const errors = result.errors + result.non2xx;
    const ok = p975 <= target.budgetMs && errors === 0;

    console.log(
      [
        `${ok ? 'PASS' : 'FAIL'} ${target.path}`,
        `p97.5=${p975}ms (presupuesto ${target.budgetMs}ms)`,
        `rps=${Math.round(result.requests.average)}`,
        `errores=${errors}`,
      ].join(' · '),
    );

    if (!ok) failed = true;
  }

  if (failed) {
    console.error('Presupuesto de rendimiento incumplido.');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
