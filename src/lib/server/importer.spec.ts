import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ImportLedger } from './import-ledger.js';
import { payloadFromSubmission } from './import-service.js';
import { findDuplicateMatches } from './matching.js';
import { parseStatementFile } from './statement-parser.js';
import { formatCents } from '$lib/utils.js';
import { TRANSACTION_TYPE_EXPENSE, type AccountInfo, type CategoryInfo } from '$lib/types.js';

const csvHeader =
	'"Дата операции";"Дата платежа";"Номер карты";"Статус";"Сумма операции";"Валюта операции";"Сумма платежа";"Валюта платежа";"Кэшбэк";"Категория";"MCC";"Описание";"Бонусы (включая кэшбэк)";"Округление на инвесткопилку";"Сумма операции с округлением"';

describe('statement parser', () => {
	it('parses bank CSV and keeps payment amount by default', async () => {
		expect.assertions(6);
		const csv = `${csvHeader}
"20.04.2026 14:13:25";"20.04.2026";"*8464";"OK";"-645,00";"RUB";"-645,00";"RUB";"6,00";"Супермаркеты";"3990";"Яндекс Лавка";"6,00";"55,00";"-700,00"`;

		const parsed = await parseStatementFile('statement.csv', Buffer.from(csv, 'utf-8'), 'payment', 180, 'tbank');
		const row = parsed.rows[0];

		expect(parsed.sourceFormat).toBe('csv');
		expect(parsed.rows).toHaveLength(1);
		expect(row.amountCents).toBe(-64500);
		expect(row.roundedAmountCents).toBe(-70000);
		expect(row.localDate).toBe('2026-04-20');
		expect(row.mcc).toBe('3990');
	});

	it('can use rounded amount mode for CSV', async () => {
		expect.assertions(1);
		const csv = `${csvHeader}
"20.04.2026 14:13:25";"20.04.2026";"*8464";"OK";"-645,00";"RUB";"-645,00";"RUB";"6,00";"Супермаркеты";"3990";"Яндекс Лавка";"6,00";"55,00";"-700,00"`;

		const parsed = await parseStatementFile('statement.csv', Buffer.from(csv, 'utf-8'), 'rounded', 180, 'tbank');
		expect(parsed.rows[0].amountCents).toBe(-70000);
	});

	it('parses OFX transactions', async () => {
		expect.assertions(5);
		const ofx = `<?xml version="1.0" encoding="utf-8" ?>
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST><STMTTRN>
<TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20260415225221.000[+3:MSK]</DTPOSTED><TRNAMT>180.97</TRNAMT><FITID>abc</FITID><NAME>Проценты на остаток</NAME><MEMO>Проценты</MEMO>
</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

		const parsed = await parseStatementFile('statement.ofx', Buffer.from(ofx, 'utf-8'), 'payment', 180, 'tbank');
		const row = parsed.rows[0];

		expect(parsed.sourceFormat).toBe('ofx');
		expect(row.amountCents).toBe(18097);
		expect(row.description).toBe('Проценты на остаток');
		expect(row.bankCategory).toBe('Проценты');
		expect(row.fitId).toBe('abc');
	});
});

describe('duplicate matching', () => {
	it('matches existing transaction by local date and signed amount while ignoring exact time', async () => {
		expect.assertions(2);
		const csv = `${csvHeader}
"20.04.2026 14:13:25";"20.04.2026";"*8464";"OK";"-645,00";"RUB";"-645,00";"RUB";"6,00";"Супермаркеты";"3990";"Яндекс Лавка";"6,00";"55,00";"-700,00"`;
		const parsed = await parseStatementFile('statement.csv', Buffer.from(csv, 'utf-8'), 'payment', 180, 'tbank');

		const matches = findDuplicateMatches(parsed.rows[0], [
			{
				id: '42',
				time: Date.parse('2026-04-20T20:00:00.000Z') / 1000,
				utcOffset: 180,
				type: 3,
				sourceAmount: 64500,
				comment: 'existing'
			}
		]);

		expect(matches).toHaveLength(1);
		expect(matches[0].id).toBe('42');
	});
});

describe('ezBookkeeping payload', () => {
	it('sends transaction time as Unix seconds', async () => {
		expect.assertions(1);
		const csv = `${csvHeader}
"20.04.2026 14:13:25";"20.04.2026";"*8464";"OK";"-645,00";"RUB";"-645,00";"RUB";"6,00";"Супермаркеты";"3990";"Яндекс Лавка";"6,00";"55,00";"-700,00"`;
		const parsed = await parseStatementFile('statement.csv', Buffer.from(csv, 'utf-8'), 'payment', 180, 'tbank');

		const payload = payloadFromSubmission(
			parsed.rows[0],
			{
				importId: parsed.rows[0].importId,
				selected: true,
				type: TRANSACTION_TYPE_EXPENSE,
				sourceAccountId: '1',
				destinationAccountId: '',
				categoryId: '2'
			},
			new Map<string, CategoryInfo>([
				[
					'2',
					{
						id: '2',
						path: 'Food / Delivery',
						name: 'Delivery',
						parentId: '0',
						typeId: 2,
						typeName: 'Expense',
						hidden: false,
						leaf: true,
						usable: true,
						comment: ''
					}
				]
			]),
			new Set<AccountInfo['id']>(['1']),
			'session'
		);

		expect(payload.time).toBe(1776683605);
	});
});

describe('import ledger', () => {
	it('stores imported transaction fingerprints independently from amount mode', async () => {
		expect.assertions(4);
		const dir = mkdtempSync(path.join(tmpdir(), 'ebk-import-ledger-'));
		try {
			const csv = `${csvHeader}
"20.04.2026 14:13:25";"20.04.2026";"*8464";"OK";"-645,00";"RUB";"-645,00";"RUB";"6,00";"Супермаркеты";"3990";"Яндекс Лавка";"6,00";"55,00";"-700,00"`;

			const payment = await parseStatementFile('statement.csv', Buffer.from(csv, 'utf-8'), 'payment', 180, 'tbank');
			const rounded = await parseStatementFile('statement.csv', Buffer.from(csv, 'utf-8'), 'rounded', 180, 'tbank');
			const ledger = new ImportLedger(dir);

			expect(payment.rows[0].amountCents).not.toBe(rounded.rows[0].amountCents);
			expect(payment.rows[0].importFingerprint).toBe(rounded.rows[0].importFingerprint);

			ledger.remember(payment.rows[0], '123');
			ledger.save();

			const reloaded = new ImportLedger(dir);
			expect(reloaded.has(rounded.rows[0].importFingerprint)).toBe(true);
			expect(reloaded.get(rounded.rows[0].importFingerprint)?.transactionId).toBe('123');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
