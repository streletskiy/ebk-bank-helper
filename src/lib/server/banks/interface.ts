import type { BankTransaction } from '$lib/types.js';

export interface BankParser {
	id: string;
	name: string;
	
	/**
	 * Map a tabular row (from CSV or XLSX) to a BankTransaction.
	 */
	tabularRowToTransaction(
		rowIndex: number,
		row: Record<string, string>,
		defaultUtcOffsetMinutes: number,
		sourceFormat: 'csv' | 'xlsx'
	): BankTransaction;

	/**
	 * Optional hook for OFX nodes.
	 */
	ofxNodeToTransaction?(
		rowIndex: number,
		node: Record<string, unknown>,
		defaultUtcOffsetMinutes: number
	): BankTransaction;

	/**
	 * Optional hook for parsing PDF content.
	 */
	parsePdf?(
		content: Buffer,
		defaultUtcOffsetMinutes: number
	): Promise<BankTransaction[]>;
}
