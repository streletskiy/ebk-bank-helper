import { parse as parseCsvSync } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { XMLParser } from 'fast-xml-parser';
import {
	TRANSACTION_TYPE_EXPENSE,
	TRANSACTION_TYPE_INCOME,
	type BankTransaction,
	type AnalyzeResponse
} from '$lib/types.js';
import { formatCents } from '$lib/utils.js';
import { getBankParser } from './banks/index.js';
import {
	decimalToCents,
	localDateString,
	localDateTimeString,
	makeImportId,
	stringValue
} from './banks/utils.js';

export type AmountMode = 'payment' | 'rounded';

export type ParsedStatement = {
	sourceFormat: 'csv' | 'xlsx' | 'ofx';
	amountMode: AmountMode;
	rows: BankTransaction[];
	formatSummary: Record<string, unknown>;
};

export async function parseStatementFile(
	filename: string,
	content: Buffer,
	amountMode: string,
	defaultUtcOffsetMinutes: number,
	bankId: string
): Promise<ParsedStatement> {
	const normalizedAmountMode: AmountMode = amountMode === 'rounded' ? 'rounded' : 'payment';
	const suffix = filename.toLowerCase().split('.').pop() || '';
	const parser = getBankParser(bankId);

	let rows: BankTransaction[];
	let sourceFormat: ParsedStatement['sourceFormat'];

	if (suffix === 'csv') {
		sourceFormat = 'csv';
		rows = parseCsv(content, normalizedAmountMode, defaultUtcOffsetMinutes, parser);
	} else if (suffix === 'xlsx' || suffix === 'xlsm') {
		sourceFormat = 'xlsx';
		rows = await parseXlsx(content, normalizedAmountMode, defaultUtcOffsetMinutes, parser);
	} else if (suffix === 'ofx') {
		sourceFormat = 'ofx';
		rows = parseOfx(content, defaultUtcOffsetMinutes, parser);
	} else {
		throw new Error(`Unsupported file type: .${suffix}`);
	}

	return {
		sourceFormat,
		amountMode: normalizedAmountMode,
		rows,
		formatSummary: buildFormatSummary(sourceFormat, rows)
	};
}

export function transactionTypeForAmount(amountCents: number): number {
	return amountCents < 0 ? TRANSACTION_TYPE_EXPENSE : TRANSACTION_TYPE_INCOME;
}

function parseCsv(
	content: Buffer,
	amountMode: AmountMode,
	defaultUtcOffsetMinutes: number,
	bankParser: ReturnType<typeof getBankParser>
): BankTransaction[] {
	const text = decodeText(content);
	const delimiter = text.includes('";"') ? ';' : ',';
	const records = parseCsvSync(text, {
		columns: true,
		delimiter,
		bom: true,
		skip_empty_lines: true,
		trim: true
	}) as Record<string, string>[];

	return records
		.filter((row) => Object.values(row).some((value) => String(value || '').trim()))
		.map((row, index) =>
			bankParser.tabularRowToTransaction(
				index + 1,
				row,
				amountMode,
				defaultUtcOffsetMinutes,
				'csv'
			)
		);
}

async function parseXlsx(
	content: Buffer,
	amountMode: AmountMode,
	defaultUtcOffsetMinutes: number,
	bankParser: ReturnType<typeof getBankParser>
): Promise<BankTransaction[]> {
	const workbook = new ExcelJS.Workbook();
	const arrayBuffer = content.buffer.slice(
		content.byteOffset,
		content.byteOffset + content.byteLength
	) as ArrayBuffer;
	await workbook.xlsx.load(arrayBuffer);
	const sheet = workbook.worksheets[0];
	if (!sheet) return [];

	const headerRow = sheet.getRow(1);
	const headers: string[] = [];
	for (let index = 1; index <= headerRow.cellCount; index += 1) {
		headers.push(cellToText(headerRow.getCell(index).value));
	}

	const rows: BankTransaction[] = [];
	for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
		const row = sheet.getRow(rowNumber);
		const record: Record<string, string> = {};
		for (let index = 1; index <= headers.length; index += 1) {
			const header = headers[index - 1];
			if (header) record[header] = cellToText(row.getCell(index).value);
		}
		if (!Object.values(record).some((value) => value.trim())) continue;
		rows.push(
			bankParser.tabularRowToTransaction(
				rows.length + 1,
				record,
				amountMode,
				defaultUtcOffsetMinutes,
				'xlsx'
			)
		);
	}

	return rows;
}

function parseOfx(
	content: Buffer,
	defaultUtcOffsetMinutes: number,
	bankParser: ReturnType<typeof getBankParser>
): BankTransaction[] {
	const parser = new XMLParser({ ignoreAttributes: false, trimValues: true });
	const document = parser.parse(decodeText(content)) as Record<string, unknown>;
	const txNodes = collectNodes(document, 'STMTTRN') as Record<string, unknown>[];

	return txNodes.map((node, index) => {
		if (bankParser.ofxNodeToTransaction) {
			return bankParser.ofxNodeToTransaction(index + 1, node as Record<string, unknown>, defaultUtcOffsetMinutes);
		}

		const txNode = node as Record<string, unknown>;
		const amountCents = decimalToCents(txNode.TRNAMT);
		const occurred = parseOfxDate(String(txNode.DTPOSTED || ''), defaultUtcOffsetMinutes);
		const description = String(txNode.NAME || '');
		const bankCategory = String(txNode.MEMO || '');
		const fitId = String(txNode.FITID || '');
		const currencyNode = typeof txNode.CURRENCY === 'object' && txNode.CURRENCY ? txNode.CURRENCY : {};
		const currency =
			'CURSYM' in currencyNode ? String((currencyNode as Record<string, unknown>).CURSYM || 'RUB') : 'RUB';

		return {
			importId: makeImportId('ofx', index + 1, occurred.ms, amountCents, description, bankCategory, fitId),
			importFingerprint: makeImportId(
				'ofx-fingerprint',
				fitId,
				occurred.ms,
				amountCents,
				description,
				bankCategory
			),
			rowIndex: index + 1,
			sourceFormat: 'ofx',
			occurredAtMs: occurred.ms,
			utcOffsetMinutes: occurred.utcOffsetMinutes,
			localDate: localDateString(occurred.ms, occurred.utcOffsetMinutes),
			localDateTime: localDateTimeString(occurred.ms, occurred.utcOffsetMinutes),
			paymentDate: localDateString(occurred.ms, occurred.utcOffsetMinutes),
			description,
			bankCategory,
			mcc: '',
			card: '',
			status: '',
			currency,
			amountCents,
			operationAmountCents: amountCents,
			paymentAmountCents: amountCents,
			roundedAmountCents: amountCents,
			roundingCents: 0,
			cashbackCents: 0,
			fitId,
			raw: Object.fromEntries(Object.entries(txNode).map(([key, value]) => [key, String(value || '')]))
		} satisfies BankTransaction;
	});
}

function parseOfxDate(value: string, defaultUtcOffsetMinutes: number) {
	const match = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2}))?(?:\.\d+)?(?:\[([+-]\d+)(?::[^\]]+)?\])?$/.exec(
		value.trim()
	);
	if (!match) throw new Error(`Unsupported OFX date format: ${value}`);

	const [, year, month, day, hour = '0', minute = '0', second = '0', rawOffset] = match;
	const utcOffsetMinutes = rawOffset ? Number(rawOffset) * 60 : defaultUtcOffsetMinutes;
	const ms =
		Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)) -
		utcOffsetMinutes * 60_000;
	return { ms, utcOffsetMinutes };
}

function decodeText(content: Buffer): string {
	const utf8 = content.toString('utf-8');
	if (!utf8.includes('\ufffd')) return utf8.replace(/^\uFEFF/, '');
	return new TextDecoder('windows-1251').decode(content).replace(/^\uFEFF/, '');
}

function cellToText(value: ExcelJS.CellValue): string {
	if (value === null || value === undefined) return '';
	if (value instanceof Date) {
		const day = String(value.getDate()).padStart(2, '0');
		const month = String(value.getMonth() + 1).padStart(2, '0');
		const year = value.getFullYear();
		const hour = String(value.getHours()).padStart(2, '0');
		const minute = String(value.getMinutes()).padStart(2, '0');
		const second = String(value.getSeconds()).padStart(2, '0');
		return `${day}.${month}.${year} ${hour}:${minute}:${second}`;
	}
	if (typeof value === 'object') {
		if ('text' in value && value.text) return String(value.text).trim();
		if ('result' in value && value.result !== undefined) return stringValue(value.result);
		if ('richText' in value && Array.isArray(value.richText)) {
			return value.richText.map((part) => part.text).join('').trim();
		}
	}
	return stringValue(value);
}

function buildFormatSummary(sourceFormat: ParsedStatement['sourceFormat'], rows: BankTransaction[]) {
	const cards = [...new Set(rows.map((row) => row.card).filter(Boolean))].sort();
	const bankCategories = [...new Set(rows.map((row) => row.bankCategory).filter(Boolean))].sort();

	return {
		sourceFormat,
		rows: rows.length,
		cards,
		bankCategories,
		mccRows: rows.filter((row) => row.mcc).length,
		roundingRows: rows.filter((row) => row.roundingCents).length,
		hasCardColumn: rows.some((row) => row.card),
		hasMccColumn: rows.some((row) => row.mcc),
		hasRoundingColumn: rows.some((row) => row.roundedAmountCents !== null)
	};
}

function collectNodes(source: unknown, key: string): unknown[] {
	if (!source || typeof source !== 'object') return [];
	if (Array.isArray(source)) return source.flatMap((item) => collectNodes(item, key));

	const record = source as Record<string, unknown>;
	const direct = record[key];
	const directMatches = direct === undefined ? [] : Array.isArray(direct) ? direct : [direct];
	const childMatches = Object.entries(record)
		.filter(([childKey]) => childKey !== key)
		.flatMap(([, child]) => collectNodes(child, key));

	return [...directMatches, ...childMatches];
}

export function formatEvaluation(parsed: ParsedStatement): AnalyzeResponse['formatEvaluation'] {
	const recommendation =
		parsed.sourceFormat === 'ofx'
			? 'OFX можно использовать как fallback, но в этой выгрузке он теряет карту, MCC, cashback и округления.'
			: 'CSV/XLSX лучше подходят для этой выгрузки: есть карта, MCC, банковская категория, cashback и округления.';

	return { ...parsed.formatSummary, recommendation };
}
