import type { BankParser } from './interface.js';
import { TBankParser } from './tbank.js';
import { YandexBankParser } from './yandex.js';

export const ALL_BANKS: BankParser[] = [
	new TBankParser(),
	new YandexBankParser()
];

export function getBankParser(id: string): BankParser {
	const parser = ALL_BANKS.find((b) => b.id === id);
	if (!parser) {
		throw new Error(`Unsupported bank: ${id}`);
	}
	return parser;
}
