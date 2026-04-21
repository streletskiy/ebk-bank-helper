import {
	TRANSACTION_TYPE_EXPENSE,
	TRANSACTION_TYPE_INCOME,
	TRANSACTION_TYPE_TRANSFER,
	type BankTransaction,
	type DuplicateMatch
} from '$lib/types.js';
import type { RawTransaction } from './ebk-client.js';
import { localDateString } from './banks/utils.js';

export function findDuplicateMatches(
	bankTransaction: BankTransaction,
	existingTransactions: RawTransaction[]
): DuplicateMatch[] {
	const targetDate = bankTransaction.localDate || bankTransaction.paymentDate;
	const targetAbsAmount = Math.abs(bankTransaction.amountCents);
	const targetSignedAmount = bankTransaction.amountCents;
	const matches: DuplicateMatch[] = [];

	for (const existing of existingTransactions) {
		const existingDate = existingLocalDate(existing);
		if (existingDate !== targetDate) continue;

		const type = Number(existing.type || 0);
		const sourceAmount = Math.abs(Number(existing.sourceAmount || 0));
		const destinationAmount = Math.abs(Number(existing.destinationAmount || 0));
		const existingAbsAmount = sourceAmount || destinationAmount;

		const amountMatches =
			type === TRANSACTION_TYPE_TRANSFER
				? existingAbsAmount === targetAbsAmount
				: existingSignedAmount(existing) === targetSignedAmount;

		if (!amountMatches) continue;

		matches.push({
			id: String(existing.id || ''),
			date: existingDate,
			type,
			amountCents: existingSignedAmount(existing),
			categoryId: String(existing.categoryId || '') || undefined,
			category: existing.category?.path || existing.category?.name || '',
			comment: String(existing.comment || '')
		});
	}

	return matches;
}

export function existingSignedAmount(transaction: RawTransaction): number {
	const type = Number(transaction.type || 0);
	const sourceAmount = Math.abs(Number(transaction.sourceAmount || 0));
	if (type === TRANSACTION_TYPE_INCOME) return sourceAmount;
	if (type === TRANSACTION_TYPE_EXPENSE) return -sourceAmount;
	return sourceAmount;
}

function existingLocalDate(transaction: RawTransaction): string {
	const rawTime = Number(transaction.time || 0);
	const seconds = rawTime > 10_000_000_000 ? Math.floor(rawTime / 1000) : rawTime;
	const offset = Number(transaction.utcOffset || 0);
	return localDateString(seconds * 1000, offset);
}
