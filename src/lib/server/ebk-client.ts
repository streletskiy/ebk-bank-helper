import type { AccountInfo, CategoryInfo } from '$lib/types.js';
import { getSettings, type Settings } from './config.js';

const AUTH_ERROR_CODES = new Set(['202001', '202002', '202003', '202004', '202012']);

export class EbkApiError extends Error {
	statusCode?: number;
	errorCode?: string;

	constructor(message: string, statusCode?: number, errorCode?: string) {
		super(message);
		this.name = 'EbkApiError';
		this.statusCode = statusCode;
		this.errorCode = errorCode;
	}
}

export class EbkClient {
	private settings: Settings;
	private token = '';

	constructor(settings = getSettings()) {
		this.settings = settings;
		this.token = settings.token;
	}

	version() {
		return this.request<Record<string, unknown>>('GET', 'v1/systems/version.json');
	}

	async accounts(): Promise<AccountInfo[]> {
		const result = await this.request<RawAccount[]>('GET', 'v1/accounts/list.json');
		return flattenAccounts(result);
	}

	async categories(): Promise<CategoryInfo[]> {
		const result = await this.request<Record<string, RawCategory[]>>(
			'GET',
			'v1/transaction/categories/list.json'
		);
		return flattenCategories(result);
	}

	listTransactionsAll(startTime: number, endTime: number) {
		return this.request<RawTransaction[]>('GET', 'v1/transactions/list/all.json', {
			searchParams: {
				with_pictures: 'false',
				trim_account: 'false',
				trim_category: 'false',
				trim_tag: 'false',
				start_time: String(startTime),
				end_time: String(endTime)
			}
		});
	}

	addTransaction(payload: Record<string, unknown>) {
		return this.request<RawTransaction>('POST', 'v1/transactions/add.json', { body: payload });
	}

	getTransaction(id: string) {
		return this.request<RawTransaction>('GET', 'v1/transactions/get.json', {
			searchParams: {
				id,
				with_pictures: 'false',
				trim_account: 'false',
				trim_category: 'false',
				trim_tag: 'false'
			}
		});
	}

	deleteTransaction(id: string) {
		return this.request<boolean>('POST', 'v1/transactions/delete.json', { body: { id } });
	}

	private async request<T>(
		method: 'GET' | 'POST',
		apiPath: string,
		options: {
			searchParams?: Record<string, string>;
			body?: Record<string, unknown>;
			noAuth?: boolean;
			token?: string;
			retried?: boolean;
		} = {}
	): Promise<T> {
		const url = new URL(`/api/${apiPath.replace(/^\/+/, '')}`, this.settings.baseUrl);
		for (const [key, value] of Object.entries(options.searchParams || {})) {
			url.searchParams.set(key, value);
		}

		const headers: Record<string, string> = {
			Accept: 'application/json',
			'Accept-Language': this.settings.acceptLanguage,
			'X-Timezone-Offset': String(this.settings.defaultUtcOffsetMinutes)
		};

		if (!options.noAuth) {
			headers.Authorization = `Bearer ${options.token || (await this.ensureToken())}`;
		}

		if (method === 'POST') {
			headers['Content-Type'] = 'application/json';
		}

		const response = await fetch(url, {
			method,
			headers,
			body: method === 'POST' ? JSON.stringify(options.body || {}) : undefined
		});
		const parsed = await parseApiResponse(response);
		const error = responseToError(response, parsed);

		if (
			error &&
			!options.noAuth &&
			!options.retried &&
			this.settings.loginName &&
			this.settings.password &&
			isAuthError(response, error)
		) {
			this.token = '';
			await this.login();
			return this.request<T>(method, apiPath, { ...options, retried: true });
		}

		if (error) throw error;
		return parsed.result as T;
	}

	private async ensureToken(): Promise<string> {
		if (this.token) return this.token;
		await this.login();
		if (!this.token) throw new EbkApiError('ezBookkeeping login did not return an access token.');
		return this.token;
	}

	private async login() {
		if (!this.settings.loginName || !this.settings.password) {
			throw new EbkApiError('Set EBKTOOL_LOGIN_NAME and EBKTOOL_PASSWORD or EBKTOOL_TOKEN.');
		}

		let result = await this.request<{ token: string; need2FA?: boolean }>('POST', 'authorize.json', {
			noAuth: true,
			body: {
				loginName: this.settings.loginName,
				password: this.settings.password
			}
		});
		let token = result.token;

		if (result.need2FA) {
			if (this.settings.passcode) {
				result = await this.request<{ token: string }>('POST', '2fa/authorize.json', {
					token,
					body: { passcode: this.settings.passcode }
				});
			} else if (this.settings.recoveryCode) {
				result = await this.request<{ token: string }>('POST', '2fa/recovery.json', {
					token,
					body: { recoveryCode: this.settings.recoveryCode }
				});
			} else {
				throw new EbkApiError(
					'Login requires 2FA. Set EBKTOOL_2FA_PASSCODE or EBKTOOL_2FA_RECOVERY_CODE.'
				);
			}
			token = result.token;
		}

		this.token = token;
	}
}

export type RawTransaction = {
	id?: string;
	time?: number;
	utcOffset?: number;
	type?: number;
	categoryId?: string;
	category?: { name?: string; path?: string };
	sourceAccountId?: string;
	sourceAccount?: { name?: string; path?: string; currency?: string };
	destinationAccountId?: string;
	destinationAccount?: { name?: string; path?: string; currency?: string };
	sourceAmount?: number;
	destinationAmount?: number;
	comment?: string;
};

type RawAccount = {
	id?: string;
	name?: string;
	parentId?: string;
	category?: number;
	type?: number;
	currency?: string;
	balance?: number;
	hidden?: boolean;
	comment?: string;
	subAccounts?: RawAccount[];
};

type RawCategory = {
	id?: string;
	name?: string;
	parentId?: string;
	hidden?: boolean;
	comment?: string;
	subCategories?: RawCategory[];
};

type ApiEnvelope = {
	result?: unknown;
	errorMessage?: string;
	errorCode?: string | number;
};

async function parseApiResponse(response: Response): Promise<ApiEnvelope> {
	const text = await response.text();
	if (!text) return { result: null };

	try {
		return JSON.parse(text) as ApiEnvelope;
	} catch {
		return { errorMessage: text };
	}
}

function responseToError(response: Response, parsed: ApiEnvelope): EbkApiError | null {
	if (response.status >= 400 || parsed.errorMessage) {
		return new EbkApiError(
			parsed.errorMessage || response.statusText || 'ezBookkeeping API request failed.',
			response.status,
			parsed.errorCode === undefined ? undefined : String(parsed.errorCode)
		);
	}
	return null;
}

function isAuthError(response: Response, error: EbkApiError): boolean {
	if (response.status === 401 || response.status === 403) return true;
	if (error.errorCode && AUTH_ERROR_CODES.has(error.errorCode)) return true;
	const message = error.message.toLowerCase();
	return message.includes('token') && (message.includes('invalid') || message.includes('expired'));
}

const ACCOUNT_CATEGORY_NAMES: Record<number, string> = {
	1: 'Cash',
	2: 'Checking Account',
	3: 'Credit Card',
	4: 'Virtual Account',
	5: 'Debt Account',
	6: 'Receivables',
	7: 'Investment Account',
	8: 'Savings Account',
	9: 'Certificate of Deposit'
};

function flattenAccounts(accounts: RawAccount[], parentPath = ''): AccountInfo[] {
	const rows: AccountInfo[] = [];

	for (const account of accounts || []) {
		const name = String(account.name || '');
		const itemPath = parentPath ? `${parentPath} / ${name}` : name;
		const typeId = Number(account.type || 0);
		const categoryId = Number(account.category || 0);
		const hidden = Boolean(account.hidden);
		const children = account.subAccounts || [];

		rows.push({
			id: String(account.id || ''),
			path: itemPath,
			name,
			parentId: String(account.parentId || ''),
			categoryId,
			categoryName: ACCOUNT_CATEGORY_NAMES[categoryId] || `Unknown (${categoryId})`,
			typeId,
			currency: String(account.currency || ''),
			hidden,
			usable: !hidden && typeId !== 2,
			comment: String(account.comment || '')
		});

		rows.push(...flattenAccounts(children, itemPath));
	}

	return rows;
}

const CATEGORY_TYPE_NAMES: Record<number, string> = {
	1: 'Income',
	2: 'Expense',
	3: 'Transfer'
};

function flattenCategories(response: Record<string, RawCategory[]>): CategoryInfo[] {
	const rows: CategoryInfo[] = [];
	for (const [rawType, categories] of Object.entries(response || {})) {
		const typeId = Number(rawType);
		if (!Number.isFinite(typeId)) continue;
		for (const category of categories || []) {
			rows.push(...flattenCategoryNode(category, typeId, ''));
		}
	}
	return rows;
}

function flattenCategoryNode(category: RawCategory, typeId: number, parentPath: string): CategoryInfo[] {
	const name = String(category.name || '');
	const itemPath = parentPath ? `${parentPath} / ${name}` : name;
	const children = category.subCategories || [];
	const hidden = Boolean(category.hidden);
	const row: CategoryInfo = {
		id: String(category.id || ''),
		path: itemPath,
		name,
		parentId: String(category.parentId || ''),
		typeId,
		typeName: CATEGORY_TYPE_NAMES[typeId] || `Unknown (${typeId})`,
		hidden,
		leaf: children.length === 0,
		usable: !hidden && children.length === 0,
		comment: String(category.comment || '')
	};

	return [row, ...children.flatMap((child) => flattenCategoryNode(child, typeId, itemPath))];
}

export function epochSeconds(ms: number): number {
	return Math.floor(ms / 1000);
}
