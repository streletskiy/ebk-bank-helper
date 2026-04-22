export const TRANSACTION_TYPE_INCOME = 2;
export const TRANSACTION_TYPE_EXPENSE = 3;
export const TRANSACTION_TYPE_TRANSFER = 4;

export type StatementSourceFormat = 'csv' | 'xlsx' | 'ofx' | 'pdf';

export type FormatEvaluation = {
	sourceFormat: StatementSourceFormat;
	rows: number;
	cards: string[];
	bankCategories: string[];
	mccRows: number;
	roundingRows: number;
	hasCardColumn: boolean;
	hasMccColumn: boolean;
	hasRoundingColumn: boolean;
	recommendation: string;
};

export const CATEGORY_TYPE_BY_TRANSACTION_TYPE: Record<number, number> = {
	[TRANSACTION_TYPE_INCOME]: 1,
	[TRANSACTION_TYPE_EXPENSE]: 2,
	[TRANSACTION_TYPE_TRANSFER]: 3
};

export type AccountInfo = {
	id: string;
	path: string;
	name: string;
	parentId: string;
	categoryId: number;
	categoryName: string;
	typeId: number;
	currency: string;
	hidden: boolean;
	usable: boolean;
	comment: string;
};

export type CategoryInfo = {
	id: string;
	path: string;
	name: string;
	parentId: string;
	typeId: number;
	typeName: string;
	hidden: boolean;
	leaf: boolean;
	usable: boolean;
	comment: string;
};

export type BankTransaction = {
	importId: string;
	importFingerprint: string;
	rowIndex: number;
	sourceFormat: StatementSourceFormat;
	occurredAtMs: number;
	utcOffsetMinutes: number;
	localDate: string;
	localDateTime: string;
	paymentDate: string;
	description: string;
	bankCategory: string;
	mcc: string;
	card: string;
	currency: string;
	amountCents: number;
	operationAmountCents: number | null;
	paymentAmountCents: number | null;
	roundedAmountCents: number | null;
	roundingCents: number;
	cashbackCents: number;
	fitId: string;
	raw: Record<string, string>;
};

export type DuplicateMatch = {
	id: string;
	date: string;
	type: number;
	amountCents: number;
	categoryId?: string;
	category: string;
	comment: string;
};

export type AnalysisRow = {
	importId: string;
	rowIndex: number;
	date: string;
	paymentDate: string;
	description: string;
	bankCategory: string;
	mcc: string;
	card: string;
	currency: string;
	amountCents: number;
	amountText: string;
	paymentAmountText: string;
	roundedAmountText: string;
	roundingText: string;
	inferredType: number;
	type: number;
	sourceAccountId: string;
	destinationAccountId: string;
	categoryId: string;
	suggestionScore: number;
	suggestionReason: string;
	duplicate: boolean;
	duplicateMatches: DuplicateMatch[];
	alreadyImported: boolean;
	importedTransactionId: string;
	importedAt: string;
	selected: boolean;
};

export type AnalyzeResponse = {
	sessionId: string;
	filename: string;
	summary: {
		total: number;
		selected: number;
		duplicates: number;
		suggested: number;
		roundingRows: number;
		sourceFormat: StatementSourceFormat;
	};
	formatEvaluation: FormatEvaluation;
	accounts: AccountInfo[];
	categories: CategoryInfo[];
	transactions: AnalysisRow[];
};

export type SubmitRow = {
	importId: string;
	selected: boolean;
	type: number;
	sourceAccountId: string;
	destinationAccountId: string;
	categoryId: string;
};

export type SubmitResponse = {
	created: Array<{ importId: string; id: string; description: string; verified: boolean }>;
	skipped: Array<{ importId: string; reason: string; matches?: DuplicateMatch[] }>;
	errors: Array<{ importId: string; description?: string; error: string }>;
	counts: {
		created: number;
		skipped: number;
		errors: number;
	};
};
