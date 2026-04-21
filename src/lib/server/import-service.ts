import { randomUUID } from 'node:crypto';
import {
	CATEGORY_TYPE_BY_TRANSACTION_TYPE,
	TRANSACTION_TYPE_TRANSFER,
	type AccountInfo,
	type AnalysisRow,
	type BankTransaction,
	type CategoryInfo,
	type SubmitResponse,
	type SubmitRow
} from '$lib/types.js';
import { EbkClient, epochSeconds, type RawTransaction } from './ebk-client.js';
import { getSettings, type Settings } from './config.js';
import { findDuplicateMatches } from './matching.js';
import { ImportLedger } from './import-ledger.js';
import { formatCents } from '$lib/utils.js';
import {
	formatEvaluation,
	parseStatementFile,
	transactionTypeForAmount,
	type ParsedStatement
} from './statement-parser.js';
import { RuleStore, suggestCategory } from './suggestions.js';
import { ALL_BANKS } from './banks/index.js';

type ImportSession = {
	filename: string;
	parsed: ParsedStatement;
	rowsById: Map<string, BankTransaction>;
};

export class ImportService {
	private settings: Settings;
	private client: EbkClient;
	private rules: RuleStore;
	private ledger: ImportLedger;
	private sessions = new Map<string, ImportSession>();

	constructor(settings = getSettings()) {
		this.settings = settings;
		this.client = new EbkClient(settings);
		this.rules = new RuleStore(settings.dataDir);
		this.ledger = new ImportLedger(settings.dataDir);
	}

	async bootstrap() {
		const [accounts, categories, version] = await Promise.all([
			this.client.accounts(),
			this.client.categories(),
			this.client.version()
		]);

		const banks = ALL_BANKS.map((bank) => ({ id: bank.id, name: bank.name }));

		return { accounts, categories, version, banks };
	}

	async analyzeUpload(
		filename: string,
		content: Buffer,
		defaultAccountId: string,
		amountMode: string,
		bankId: string
	) {
		const parsed = await parseStatementFile(
			filename,
			content,
			amountMode,
			this.settings.defaultUtcOffsetMinutes,
			bankId
		);
		const [accounts, categories, existingForRange, history] = await Promise.all([
			this.client.accounts(),
			this.client.categories(),
			this.existingTransactionsForStatement(parsed.rows),
			this.historyTransactions()
		]);

		const fallbackAccountId = defaultAccountId || firstUsableAccountId(accounts);
		const transactions = parsed.rows.map((tx) =>
			this.buildUiRow(tx, accounts, categories, history, existingForRange, fallbackAccountId)
		);
		const sessionId = randomUUID();

		this.sessions.set(sessionId, {
			filename,
			parsed,
			rowsById: new Map(parsed.rows.map((row) => [row.importId, row]))
		});

		return {
			sessionId,
			filename,
			summary: {
				total: transactions.length,
				selected: transactions.filter((row) => row.selected).length,
				duplicates: transactions.filter((row) => row.duplicate).length,
				suggested: transactions.filter((row) => row.categoryId).length,
				roundingRows: Number(parsed.formatSummary.roundingRows || 0),
				amountMode: parsed.amountMode,
				sourceFormat: parsed.sourceFormat
			},
			formatEvaluation: formatEvaluation(parsed),
			accounts,
			categories,
			transactions
		};
	}

	async linkExisting(sessionId: string, importId: string, transactionId: string) {
		const session = this.sessions.get(sessionId);
		if (!session) throw new Error('Import session was not found.');

		const tx = session.rowsById.get(importId);
		if (!tx) throw new Error('Unknown import row.');

		const verified = await this.client.getTransaction(transactionId);
		if (!verified || String(verified.id) !== transactionId) {
			throw new Error('Transaction was not found in ezBookkeeping.');
		}

		this.ledger.linkManual(
			tx,
			transactionId,
			String(verified.time || ''),
			String(verified.comment || ''),
			Math.abs(Number(verified.sourceAmount || 0))
		);
		this.ledger.save();

		return { verified: true, transactionId };
	}

	async submit(
		sessionId: string,
		submittedRows: SubmitRow[],
		allowDuplicates: boolean
	): Promise<SubmitResponse> {
		const session = this.sessions.get(sessionId);
		if (!session) throw new Error('Import session was not found. Upload the file again.');

		const [accounts, categories, existingForRange] = await Promise.all([
			this.client.accounts(),
			this.client.categories(),
			this.existingTransactionsForStatement(session.parsed.rows)
		]);
		const accountIds = new Set(accounts.filter((account) => account.usable).map((account) => account.id));
		const categoriesById = new Map(
			categories.filter((category) => category.usable).map((category) => [category.id, category])
		);

		const created: SubmitResponse['created'] = [];
		const skipped: SubmitResponse['skipped'] = [];
		const errors: SubmitResponse['errors'] = [];

		for (const row of submittedRows) {
			if (!row.selected) {
				skipped.push({ importId: row.importId, reason: 'not selected' });
				continue;
			}

			const tx = session.rowsById.get(row.importId);
			if (!tx) {
				errors.push({ importId: row.importId, error: 'unknown import row' });
				continue;
			}

			const importedRecord = this.ledger.get(tx.importFingerprint);
			if (importedRecord) {
				skipped.push({
					importId: row.importId,
					reason: 'already imported',
					matches: [
						{
							id: importedRecord.transactionId,
							date: importedRecord.date,
							type: Number(row.type),
							amountCents: importedRecord.amountCents,
							category: '',
							comment: importedRecord.description
						}
					]
				});
				continue;
			}

			const duplicates = findDuplicateMatches(tx, existingForRange);
			if (duplicates.length && !allowDuplicates) {
				skipped.push({ importId: row.importId, reason: 'duplicate', matches: duplicates });
				continue;
			}

			try {
				const payload = payloadFromSubmission(tx, row, categoriesById, accountIds, sessionId);
				const result = await this.client.addTransaction(payload);
				const transactionId = String(result.id || '');
				if (!transactionId) {
					throw new Error('ezBookkeeping did not return a transaction id.');
				}
				await this.verifyCreatedTransaction(transactionId, epochSeconds(tx.occurredAtMs));
				created.push({
					importId: row.importId,
					id: transactionId,
					description: tx.description,
					verified: true
				});
				this.ledger.remember(tx, transactionId);
				this.rules.rememberCategory(tx, Number(payload.type), String(payload.categoryId || ''));
				this.rules.rememberAccount(tx.card, String(payload.sourceAccountId || ''));
			} catch (error) {
				errors.push({
					importId: row.importId,
					description: tx.description,
					error: error instanceof Error ? error.message : String(error)
				});
			}
		}

		if (created.length) {
			this.ledger.save();
			this.rules.save();
		}

		const response = {
			created,
			skipped,
			errors,
			counts: {
				created: created.length,
				skipped: skipped.length,
				errors: errors.length
			}
		};

		console.info('ezBookkeeping bank helper submit completed', {
			sessionId,
			submitted: submittedRows.length,
			created: response.counts.created,
			skipped: response.counts.skipped,
			errors: response.counts.errors
		});

		return response;
	}

	private async verifyCreatedTransaction(transactionId: string, expectedTimeSeconds: number) {
		try {
			const verified = await this.client.getTransaction(transactionId);
			if (String(verified.id || '') !== transactionId) {
				throw new Error('verification returned another transaction.');
			}
			const actualTime = Number(verified.time || 0);
			if (actualTime !== expectedTimeSeconds) {
				throw new Error(`verification returned unexpected time ${actualTime}.`);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			throw new Error(
				`ezBookkeeping returned transaction id ${transactionId}, but verification failed: ${message}`
			);
		}
	}

	private buildUiRow(
		tx: BankTransaction,
		accounts: AccountInfo[],
		categories: CategoryInfo[],
		history: RawTransaction[],
		existingForRange: RawTransaction[],
		defaultAccountId: string
	): AnalysisRow {
		const type = transactionTypeForAmount(tx.amountCents);
		const suggestion = suggestCategory(tx, categories, history, this.rules, type);
		const sourceAccountId = this.rules.cardAccount(tx.card) || defaultAccountId;
		const duplicates = findDuplicateMatches(tx, existingForRange);
		const importedRecord = this.ledger.get(tx.importFingerprint);

		return {
			importId: tx.importId,
			rowIndex: tx.rowIndex,
			date: tx.localDateTime,
			paymentDate: tx.paymentDate,
			description: tx.description,
			bankCategory: tx.bankCategory,
			mcc: tx.mcc,
			card: tx.card,
			status: tx.status,
			currency: tx.currency,
			amountCents: tx.amountCents,
			amountText: formatCents(tx.amountCents),
			operationAmountText: tx.operationAmountCents === null ? '' : formatCents(tx.operationAmountCents),
			paymentAmountText: tx.paymentAmountCents === null ? '' : formatCents(tx.paymentAmountCents),
			roundedAmountText: tx.roundedAmountCents === null ? '' : formatCents(tx.roundedAmountCents),
			roundingText: tx.roundingCents ? formatCents(tx.roundingCents) : '',
			cashbackText: tx.cashbackCents ? formatCents(tx.cashbackCents) : '',
			inferredType: type,
			type,
			sourceAccountId,
			destinationAccountId: '',
			categoryId: suggestion.categoryId,
			suggestionScore: suggestion.score,
			suggestionReason: suggestion.reason,
			duplicate: duplicates.length > 0,
			duplicateMatches: duplicates,
			alreadyImported: Boolean(importedRecord),
			importedTransactionId: importedRecord?.transactionId || '',
			importedAt: importedRecord?.importedAt || '',
			selected: duplicates.length === 0 && !importedRecord,
			comment: buildComment(tx)
		};
	}

	private async historyTransactions(): Promise<RawTransaction[]> {
		const end = Date.now() + 24 * 60 * 60 * 1000;
		const start = end - this.settings.historyDays * 24 * 60 * 60 * 1000;
		return this.client.listTransactionsAll(epochSeconds(start), epochSeconds(end));
	}

	private async existingTransactionsForStatement(rows: BankTransaction[]): Promise<RawTransaction[]> {
		if (!rows.length) return [];

		const offsets = rows.map((row) => row.utcOffsetMinutes);
		const minMs = Math.min(...rows.map((row) => row.occurredAtMs)) - 24 * 60 * 60 * 1000;
		const maxMs = Math.max(...rows.map((row) => row.occurredAtMs)) + 24 * 60 * 60 * 1000;
		const offsetMs = (offsets[0] || this.settings.defaultUtcOffsetMinutes) * 60_000;
		const startLocalDay = new Date(minMs + offsetMs).toISOString().slice(0, 10);
		const endLocalDay = new Date(maxMs + offsetMs).toISOString().slice(0, 10);
		const start = Date.parse(`${startLocalDay}T00:00:00.000Z`) - offsetMs;
		const end = Date.parse(`${endLocalDay}T23:59:59.999Z`) - offsetMs;

		return this.client.listTransactionsAll(epochSeconds(start), epochSeconds(end));
	}
}

let importService: ImportService | undefined;

export function getImportService() {
	importService ??= new ImportService();
	return importService;
}

function firstUsableAccountId(accounts: AccountInfo[]): string {
	return accounts.find((account) => account.usable)?.id || '';
}

export function payloadFromSubmission(
	tx: BankTransaction,
	row: SubmitRow,
	categoriesById: Map<string, CategoryInfo>,
	accountIds: Set<string>,
	sessionId: string
): Record<string, unknown> {
	const type = Number(row.type || transactionTypeForAmount(tx.amountCents));
	const category = categoriesById.get(row.categoryId);

	if (!accountIds.has(row.sourceAccountId)) throw new Error('Source account is required.');
	if (!category) throw new Error('Category is required.');

	const requiredCategoryType = CATEGORY_TYPE_BY_TRANSACTION_TYPE[type];
	if (category.typeId !== requiredCategoryType) {
		throw new Error('Category type does not match transaction type.');
	}

	const payload: Record<string, unknown> = {
		type,
		categoryId: row.categoryId,
		time: epochSeconds(tx.occurredAtMs),
		utcOffset: tx.utcOffsetMinutes,
		sourceAccountId: row.sourceAccountId,
		sourceAmount: Math.abs(tx.amountCents),
		hideAmount: false,
		comment: buildComment(tx),
		clientSessionId: `ebk-import:${sessionId}:${tx.importId}`
	};

	if (type === TRANSACTION_TYPE_TRANSFER) {
		if (!accountIds.has(row.destinationAccountId)) {
			throw new Error('Destination account is required for transfers.');
		}
		if (row.destinationAccountId === row.sourceAccountId) {
			throw new Error('Transfer source and destination accounts must be different.');
		}
		payload.destinationAccountId = row.destinationAccountId;
		payload.destinationAmount = Math.abs(tx.amountCents);
	} else if (row.destinationAccountId) {
		throw new Error('Destination account is only valid for transfers.');
	}

	return payload;
}

function buildComment(tx: BankTransaction): string {
	const details = [
		tx.bankCategory,
		tx.mcc ? `MCC ${tx.mcc}` : '',
		tx.card,
		tx.fitId ? `FITID ${tx.fitId}` : '',
		tx.roundingCents ? `rounding ${formatCents(tx.roundingCents)}` : ''
	].filter(Boolean);
	const comment = [tx.description || 'Bank transaction', details.join(' | ')].filter(Boolean).join(' - ');
	return comment.slice(0, 255);
}
