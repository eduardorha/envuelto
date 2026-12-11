const CSV_INJECTION_PREFIX = /^[=+\-@\t\r]/;

/**
 * Escapa una celda CSV y neutraliza fórmulas.
 *
 * Si el valor empieza por =, +, -, @, tabulador o retorno de carro, se antepone
 * un apóstrofo para que Excel/Sheets no lo ejecute como fórmula.
 */
export function escapeCsvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = CSV_INJECTION_PREFIX.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(rows: Array<Array<unknown>>): string {
  return `${rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')}\r\n`;
}
