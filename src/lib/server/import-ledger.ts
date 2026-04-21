import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BankTransaction } from '$lib/types.js';

export type ImportLedgerRecord = {
	fingerprint: string;
	importId: string;
	transactionId: string;
	importedAt: string;
	description: string;
	amountCents: number;
	date: string;
};

type LedgerFile = {
	records: Record<string, ImportLedgerRecord>;
};

export class ImportLedger {
	private filePath: string;
	private ledger: LedgerFile;

	constructor(dataDir: string) {
		this.filePath = path.join(dataDir, 'imports.json');
		this.ledger = this.load();
	}

	get(fingerprint: string): ImportLedgerRecord | undefined {
		return this.ledger.records[fingerprint];
	}

	has(fingerprint: string): boolean {
		return Boolean(this.get(fingerprint));
	}

	remember(tx: BankTransaction, transactionId: string) {
		if (!tx.importFingerprint || !transactionId) return;

		this.ledger.records[tx.importFingerprint] = {
			fingerprint: tx.importFingerprint,
			importId: tx.importId,
			transactionId,
			importedAt: new Date().toISOString(),
			description: tx.description,
			amountCents: tx.amountCents,
			date: tx.localDate
		};
	}

	linkManual(
		tx: BankTransaction,
		transactionId: string,
		date: string,
		description: string,
		amountCents: number
	) {
		if (!tx.importFingerprint || !transactionId) return;

		this.ledger.records[tx.importFingerprint] = {
			fingerprint: tx.importFingerprint,
			importId: tx.importId,
			transactionId,
			importedAt: new Date().toISOString(),
			description,
			amountCents,
			date
		};
	}

	save() {
		mkdirSync(path.dirname(this.filePath), { recursive: true });
		writeFileSync(this.filePath, JSON.stringify(this.ledger, null, 2), 'utf-8');
	}

	private load(): LedgerFile {
		const fallback: LedgerFile = { records: {} };
		if (!existsSync(this.filePath)) return fallback;

		try {
			const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8')) as Partial<LedgerFile>;
			return { records: parsed.records || {} };
		} catch {
			return fallback;
		}
	}
}
