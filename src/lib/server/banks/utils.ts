import { createHash } from 'node:crypto';

export function stringValue(value: unknown): string {
	return String(value ?? '').trim();
}

export function decimalToCents(value: unknown): number {
	const text = stringValue(value).replace(/[\s\u00a0]/g, '').replace(',', '.');
	if (!text) return 0;
	const number = Number(text);
	if (!Number.isFinite(number)) throw new Error(`Invalid amount value: ${value}`);
	return Math.round(number * 100);
}

export function optionalCents(value: unknown): number | null {
	const text = stringValue(value);
	return text ? decimalToCents(text) : null;
}

export function makeImportId(...parts: unknown[]) {
	return createHash('sha1')
		.update(parts.map((part) => String(part ?? '')).join('|'), 'utf-8')
		.digest('hex')
		.slice(0, 16);
}

export function localDateString(ms: number, utcOffsetMinutes: number): string {
	return new Date(ms + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function localDateTimeString(ms: number, utcOffsetMinutes: number): string {
	return new Date(ms + utcOffsetMinutes * 60_000).toISOString().slice(0, 19).replace('T', ' ');
}

export function parseBankDateTime(value: string, defaultUtcOffsetMinutes: number) {
	const text = stringValue(value);
	const match = /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
	if (!match) throw new Error(`Unsupported bank date format: ${text}`);

	const [, day, month, year, hour = '0', minute = '0', second = '0'] = match;
	const utcOffsetMinutes = defaultUtcOffsetMinutes;
	const ms =
		Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)) -
		utcOffsetMinutes * 60_000;

	return { ms, utcOffsetMinutes };
}

export function parseBankDate(value: string): string {
	const text = stringValue(value);
	const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text);
	if (!match) return '';
	const [, day, month, year] = match;
	return `${year}-${month}-${day}`;
}
