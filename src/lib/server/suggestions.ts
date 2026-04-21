import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
	CATEGORY_TYPE_BY_TRANSACTION_TYPE,
	type BankTransaction,
	type CategoryInfo
} from '$lib/types.js';
import type { RawTransaction } from './ebk-client.js';
import { transactionTypeForAmount } from './statement-parser.js';

const WORD_RE = /[a-zа-яё0-9]+/gi;

type RulesFile = {
	exactCategories: Record<string, string>;
	bankCategories: Record<string, string>;
	cardAccounts: Record<string, string>;
};

export class RuleStore {
	private filePath: string;
	private rules: RulesFile;

	constructor(dataDir: string) {
		this.filePath = path.join(dataDir, 'rules.json');
		this.rules = this.load();
	}

	exactCategory(transactionType: number, description: string, mcc: string): string {
		return this.rules.exactCategories[exactKey(transactionType, description, mcc)] || '';
	}

	bankCategory(transactionType: number, bankCategory: string): string {
		return this.rules.bankCategories[bankKey(transactionType, bankCategory)] || '';
	}

	cardAccount(card: string): string {
		return this.rules.cardAccounts[normalizeText(card)] || '';
	}

	rememberCategory(tx: BankTransaction, transactionType: number, categoryId: string) {
		if (!categoryId) return;
		this.rules.exactCategories[exactKey(transactionType, tx.description, tx.mcc)] = categoryId;
		if (tx.bankCategory) this.rules.bankCategories[bankKey(transactionType, tx.bankCategory)] = categoryId;
	}

	rememberAccount(card: string, accountId: string) {
		if (!card || !accountId) return;
		this.rules.cardAccounts[normalizeText(card)] = accountId;
	}

	save() {
		mkdirSync(path.dirname(this.filePath), { recursive: true });
		writeFileSync(this.filePath, JSON.stringify(this.rules, null, 2), 'utf-8');
	}

	private load(): RulesFile {
		const fallback = { exactCategories: {}, bankCategories: {}, cardAccounts: {} };
		if (!existsSync(this.filePath)) return fallback;

		try {
			return { ...fallback, ...JSON.parse(readFileSync(this.filePath, 'utf-8')) };
		} catch {
			return fallback;
		}
	}
}

export function suggestCategory(
	tx: BankTransaction,
	categories: CategoryInfo[],
	history: RawTransaction[],
	rules: RuleStore,
	transactionType = transactionTypeForAmount(tx.amountCents)
) {
	const allowedType = CATEGORY_TYPE_BY_TRANSACTION_TYPE[transactionType];
	const usableCategoryIds = new Set(
		categories
			.filter((category) => category.usable && category.typeId === allowedType)
			.map((category) => category.id)
	);

	const exact = rules.exactCategory(transactionType, tx.description, tx.mcc);
	if (usableCategoryIds.has(exact)) {
		return { categoryId: exact, score: 100, reason: 'local exact rule' };
	}

	const bankRule = rules.bankCategory(transactionType, tx.bankCategory);
	if (usableCategoryIds.has(bankRule)) {
		return { categoryId: bankRule, score: 82, reason: 'local bank category rule' };
	}

	const historySuggestion = suggestFromHistory(tx, history, usableCategoryIds, transactionType);
	if (historySuggestion) return historySuggestion;

	const fallback = suggestFromCategoryNames(tx, categories, allowedType);
	if (fallback) return fallback;

	return { categoryId: '', score: 0, reason: '' };
}

function suggestFromHistory(
	tx: BankTransaction,
	history: RawTransaction[],
	usableCategoryIds: Set<string>,
	transactionType: number
) {
	const txText = normalizeText(`${tx.description} ${tx.bankCategory} ${tx.mcc}`);
	const txTokens = tokenSet(txText);
	const scores = new Map<string, number>();
	const reasons = new Map<string, string>();

	for (const item of history) {
		if (Number(item.type || 0) !== transactionType) continue;
		const categoryId = String(item.categoryId || '');
		if (!usableCategoryIds.has(categoryId)) continue;

		const existingText = normalizeText(
			[
				item.comment || '',
				item.category?.name || '',
				item.category?.path || '',
				item.sourceAccount?.name || ''
			].join(' ')
		);
		const existingTokens = tokenSet(existingText);
		let score = 0;

		if (txText && existingText) {
			if (txText === existingText) score += 95;
			else if (txText.length >= 4 && existingText.includes(txText)) score += 65;
			else if (existingText.length >= 4 && txText.includes(existingText)) score += 55;
		}

		if (txTokens.size && existingTokens.size) {
			score += 55 * jaccard(txTokens, existingTokens);
			const commonCount = [...txTokens].filter((token) => existingTokens.has(token)).length;
			if (commonCount >= 2) score += Math.min(20, commonCount * 4);
		}

		if (Math.abs(Number(item.sourceAmount || 0)) === Math.abs(tx.amountCents)) score += 4;

		if (score > (scores.get(categoryId) || 0)) {
			scores.set(categoryId, score);
			reasons.set(categoryId, 'history text match');
		}
	}

	if (!scores.size) return null;
	const [categoryId, score] = [...scores.entries()].sort((left, right) => right[1] - left[1])[0];
	if (score < 20) return null;

	return {
		categoryId,
		score: Math.min(98, Math.round(score)),
		reason: reasons.get(categoryId) || 'history'
	};
}

function suggestFromCategoryNames(tx: BankTransaction, categories: CategoryInfo[], allowedType: number) {
	const sourceTokens = tokenSet(normalizeText(`${tx.bankCategory} ${tx.description}`));
	if (!sourceTokens.size) return null;

	const candidates = categories
		.filter((category) => category.usable && category.typeId === allowedType)
		.map((category) => ({
			categoryId: category.id,
			score: 45 * jaccard(sourceTokens, tokenSet(normalizeText(category.path || category.name)))
		}))
		.filter((candidate) => candidate.score > 0)
		.sort((left, right) => right.score - left.score);

	if (!candidates.length || candidates[0].score < 12) return null;

	return {
		categoryId: candidates[0].categoryId,
		score: Math.min(55, Math.round(candidates[0].score)),
		reason: 'category name match'
	};
}

export function normalizeText(value: string): string {
	return [...value.toLowerCase().replaceAll('ё', 'е').matchAll(WORD_RE)]
		.map((match) => match[0])
		.join(' ');
}

function tokenSet(value: string): Set<string> {
	return new Set(value.split(/\s+/).filter((token) => token.length > 1));
}

function jaccard(left: Set<string>, right: Set<string>): number {
	if (!left.size || !right.size) return 0;
	const common = [...left].filter((token) => right.has(token)).length;
	return common / new Set([...left, ...right]).size;
}

function exactKey(transactionType: number, description: string, mcc: string): string {
	return `${transactionType}|${normalizeText(mcc)}|${normalizeText(description)}`;
}

function bankKey(transactionType: number, bankCategory: string): string {
	return `${transactionType}|${normalizeText(bankCategory)}`;
}
