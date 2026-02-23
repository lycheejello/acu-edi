import path from 'path';

// ─── Path helpers ─────────────────────────────────────────────────────────────

export function getBlobName(blobPath: string): string {
  return path.posix.basename(blobPath);
}

export function padLeft(value: number, length: number, char = '0'): string {
  return String(value).padStart(length, char);
}

// ─── Date helpers (EDI format) ────────────────────────────────────────────────

export function dateYYYYMMDD(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

export function dateYYMMDD(d: Date = new Date()): string {
  return dateYYYYMMDD(d).slice(2);
}

export function timeHHMM(d: Date = new Date()): string {
  return d.toTimeString().slice(0, 5).replace(':', '');
}

export function sqlDateToEdi(dateStr: string): string {
  // "YYYY-MM-DD" → "YYYYMMDD"
  return dateStr.replace(/-/g, '').slice(0, 8);
}

export function isoToAcuDate(dateStr: string): string {
  // "YYYYMMDD" or "YYYY-MM-DD" → "YYYY-MM-DDT00:00:00"
  if (dateStr.length === 8) {
    return `${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}T00:00:00`;
  }
  return `${dateStr.slice(0, 10)}T00:00:00`;
}

export function safeFloat(value: unknown): number {
  const n = parseFloat(String(value));
  return isNaN(n) ? 0 : n;
}

export function isEmpty(val: unknown): boolean {
  return val === null || val === undefined || val === '';
}
