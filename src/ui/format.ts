import { DAYS_PER_MONTH } from '../simulation/content';

const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, minimumFractionDigits: 0 });

export function credits(value: number): string {
  return integer.format(Math.floor(value));
}

export function quantity(value: number): string {
  return value >= 100 ? integer.format(Math.floor(value)) : oneDecimal.format(Math.floor(value * 10) / 10);
}

export function signed(value: number, digits = 0): string {
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0) return digits > 0 ? (0).toFixed(digits) : '0';
  const formatted = digits > 0 ? Math.abs(rounded).toFixed(digits) : integer.format(Math.abs(rounded));
  return `${rounded > 0 ? '+' : '−'}${formatted}`;
}

export function perMonth(perDay: number): number {
  return perDay * DAYS_PER_MONTH;
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
}

export function days(ticks: number, ticksPerDay: number): string {
  const value = ticks / ticksPerDay;
  return `${oneDecimal.format(value)} ${value === 1 ? 'day' : 'days'}`;
}
