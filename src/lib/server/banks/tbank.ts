import type { BankTransaction } from '$lib/types.js';
import type { AmountMode } from '../statement-parser.js';
import type { BankParser } from './interface.js';
import {
	localDateString,
	localDateTimeString,
	makeImportId,
	optionalCents,
	parseBankDate,
	parseBankDateTime,
	stringValue
} from './utils.js';

export class TBankParser implements BankParser {
	id = 'tbank';
	name = 'Т-Банк (Тинькофф)';

	tabularRowToTransaction(
		rowIndex: number,
		row: Record<string, string>,
		amountMode: AmountMode,
		defaultUtcOffsetMinutes: number,
		sourceFormat: 'csv' | 'xlsx'
	): BankTransaction {
		const occurred = parseBankDateTime(row['Дата операции'], defaultUtcOffsetMinutes);
		const paymentDate = parseBankDate(row['Дата платежа']);
		const operationAmountCents = optionalCents(row['Сумма операции']);
		const paymentAmountCents = optionalCents(row['Сумма платежа']);
		const roundedAmountCents = optionalCents(row['Сумма операции с округлением']);
		const roundingCents = Math.abs(optionalCents(row['Округление на инвесткопилку']) ?? 0);
		const cashbackCents = optionalCents(row['Кэшбэк']) ?? 0;

		const amountCents =
			amountMode === 'rounded' && roundedAmountCents !== null
				? roundedAmountCents
				: (paymentAmountCents ?? operationAmountCents);

		if (amountCents === null || amountCents === undefined) {
			throw new Error(`Row ${rowIndex}: amount is empty.`);
		}

		const description = stringValue(row['Описание']);
		const bankCategory = stringValue(row['Категория']);
		const card = stringValue(row['Номер карты']);
		const mcc = stringValue(row.MCC);
		const currency = stringValue(row['Валюта платежа'] || row['Валюта операции'] || 'RUB') || 'RUB';

		return {
			importId: makeImportId(
				sourceFormat,
				rowIndex,
				occurred.ms,
				amountCents,
				description,
				bankCategory,
				card,
				mcc
			),
			importFingerprint: makeImportId(
				`${sourceFormat}-fingerprint`,
				occurred.ms,
				operationAmountCents,
				paymentAmountCents,
				roundedAmountCents,
				description,
				bankCategory,
				card,
				mcc
			),
			rowIndex,
			sourceFormat,
			occurredAtMs: occurred.ms,
			utcOffsetMinutes: occurred.utcOffsetMinutes,
			localDate: localDateString(occurred.ms, occurred.utcOffsetMinutes),
			localDateTime: localDateTimeString(occurred.ms, occurred.utcOffsetMinutes),
			paymentDate,
			description,
			bankCategory,
			mcc,
			card,
			status: stringValue(row['Статус']),
			currency,
			amountCents,
			operationAmountCents,
			paymentAmountCents,
			roundedAmountCents,
			roundingCents,
			cashbackCents,
			fitId: '',
			raw: Object.fromEntries(Object.entries(row).map(([key, value]) => [key, stringValue(value)]))
		};
	}
}
