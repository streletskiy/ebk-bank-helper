import { createRequire } from 'module';
import type { BankTransaction } from '$lib/types.js';
import type { BankParser } from './interface.js';
import { decimalToCents, localDateString, localDateTimeString, makeImportId } from './utils.js';

const require = createRequire(import.meta.url);
const pdf = require('pdf-parse');

const TABLE_HEADER_KEY = 'ОписаниеоперацииДатаивремя';
const PAGE_NOISE_KEYS = new Set([
	'операции',
	'МСК',
	'Дата',
	'обработки',
	'КартаСуммаввалюте',
	'Суммаввалюте',
	'Договора',
	'Продолжениенаследующейстранице'
]);

const DATE_RE = /^\d{2}\.\d{2}\.\d{4}$/u;
const DATE_SUFFIX_RE = /^(.*?)(\d{2}\.\d{2}\.\d{4})$/u;
const DATE_TIME_RE = /^(.*?)(\d{2}\.\d{2}\.\d{4})\s+в\s+(\d{2}:\d{2})$/u;
const TIME_RE = /^в\s+(\d{2}:\d{2})$/u;
const PROCESS_RE = /^(\d{2}\.\d{2}\.\d{4})\s*(\*\d{4})?\s*([+-][\d\s]+,\d{2})\s*₽\s*([+-][\d\s]+,\d{2})\s*₽$/u;

export class YandexBankParser implements BankParser {
	id = 'yandex';
	name = 'Яндекс Банк (Yandex Pay)';

	async parsePdf(
		content: Buffer,
		defaultUtcOffsetMinutes: number
	): Promise<BankTransaction[]> {
		const data = await pdf(content);
		return parseYandexPdfText(data.text, defaultUtcOffsetMinutes);
	}

	tabularRowToTransaction(): BankTransaction {
		throw new Error('Yandex Bank only supports PDF statements.');
	}
}

function parseYandexPdfText(text: string, defaultUtcOffsetMinutes: number): BankTransaction[] {
	const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
	const transactions: BankTransaction[] = [];

	let inTable = false;
	let descriptionLines: string[] = [];
	let opDate = '';
	let opTime = '';

	for (const rawLine of lines) {
		const line = cleanLine(rawLine);
		if (!line) continue;

		if (isTableHeader(line)) {
			inTable = true;
			continue;
		}

		if (!inTable) continue;
		if (isNoiseLine(line)) continue;

		const matchLine = normalizeForMatch(line);
		const dateTimeMatch = DATE_TIME_RE.exec(matchLine);
		const dateMatch = DATE_RE.exec(matchLine);
		const timeMatch = TIME_RE.exec(matchLine);
		const processMatch = PROCESS_RE.exec(matchLine);

		if (!opDate) {
			if (dateTimeMatch) {
				const [, description, date, time] = dateTimeMatch;
				if (description.trim()) descriptionLines.push(description.trim());
				opDate = date;
				opTime = time;
				continue;
			}

			const dateSuffixMatch = DATE_SUFFIX_RE.exec(matchLine);
			if (dateSuffixMatch && dateSuffixMatch[1].trim()) {
				descriptionLines.push(dateSuffixMatch[1].trim());
				opDate = dateSuffixMatch[2];
				continue;
			}

			if (dateMatch) {
				opDate = dateMatch[0];
				continue;
			}

			descriptionLines.push(line);
			continue;
		}

		if (!opTime) {
			if (dateTimeMatch && dateTimeMatch[2] === opDate) {
				opTime = dateTimeMatch[3];
				continue;
			}

			if (timeMatch) {
				opTime = timeMatch[1];
				continue;
			}

			descriptionLines.push(line);
			continue;
		}

		if (!processMatch) continue;

		const [, processDate, cardPart = '', operationAmountText, paymentAmountText] = processMatch;
		const description = normalizeDescription(descriptionLines);
		const operationAmountCents = decimalToCents(operationAmountText);
		const paymentAmountCents = decimalToCents(paymentAmountText);
		const amountCents = paymentAmountCents;
		const card = cardPart.trim();
		const [day, month, year] = opDate.split('.').map(Number);
		const [hour, minute] = opTime.split(':').map(Number);
		const utcOffsetMinutes = defaultUtcOffsetMinutes;
		const ms = Date.UTC(year, month - 1, day, hour, minute) - utcOffsetMinutes * 60_000;

		transactions.push({
			importId: makeImportId('yandex', transactions.length + 1, ms, amountCents, description, card),
			importFingerprint: makeImportId('yandex-fingerprint', ms, amountCents, description, card),
			rowIndex: transactions.length + 1,
			sourceFormat: 'pdf',
			occurredAtMs: ms,
			utcOffsetMinutes,
			localDate: localDateString(ms, utcOffsetMinutes),
			localDateTime: localDateTimeString(ms, utcOffsetMinutes),
			paymentDate: processDate.split('.').reverse().join('-'),
			description,
			bankCategory: '',
			mcc: '',
			card,
			status: '',
			currency: 'RUB',
			amountCents,
			operationAmountCents,
			paymentAmountCents,
			roundedAmountCents: amountCents,
			roundingCents: 0,
			cashbackCents: 0,
			fitId: '',
			raw: {
				description,
				opDate,
				opTime,
				processDate,
				card,
				amountCurr: operationAmountText,
				amountContract: paymentAmountText
			}
		});

		descriptionLines = [];
		opDate = '';
		opTime = '';
	}

	return transactions.sort((a, b) => b.occurredAtMs - a.occurredAtMs || a.rowIndex - b.rowIndex);
}

function isTableHeader(line: string): boolean {
	const key = compactKey(line);
	return key.includes(TABLE_HEADER_KEY);
}

function isNoiseLine(line: string): boolean {
	const key = compactKey(line);

	if (PAGE_NOISE_KEYS.has(key)) return true;
	if (key.startsWith('Страница') && key.includes('из')) return true;
	if (key.startsWith('Входящийостатокна')) return true;
	if (key.startsWith('Исходящийостатокза')) return true;
	if (key.includes('Всегорасходныхопераций')) return true;
	if (key.includes('Всегоприходныхопераций')) return true;
	if (/^[+-]\d[\d,]*,\d{2}₽$/.test(key)) return true;

	return false;
}

function cleanLine(value: string): string {
	return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeForMatch(value: string): string {
	return cleanLine(value).replace(/[‐‑‒–—−]/g, '-');
}

function compactKey(value: string): string {
	return cleanLine(value).replace(/\s+/g, '');
}

function normalizeDescription(lines: string[]): string {
	return cleanLine(lines.join(' '));
}
