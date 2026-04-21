import { env } from '$env/dynamic/private';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

let dotenvLoaded = false;

export type Settings = {
	baseUrl: string;
	loginName: string;
	password: string;
	token: string;
	passcode: string;
	recoveryCode: string;
	acceptLanguage: string;
	defaultUtcOffsetMinutes: number;
	historyDays: number;
	dataDir: string;
};

export function getSettings(): Settings {
	loadDotenv();

	const baseUrl = readEnv('EBKTOOL_SERVER_BASEURL');
	if (!baseUrl) {
		throw new Error('Set EBKTOOL_SERVER_BASEURL in .env or environment.');
	}

	const dataDir = readEnv('EBKIMPORT_DATA_DIR') || path.resolve('data');
	mkdirSync(dataDir, { recursive: true });

	return {
		baseUrl: normalizeBaseUrl(baseUrl),
		loginName: readEnv('EBKTOOL_LOGIN_NAME'),
		password: readEnv('EBKTOOL_PASSWORD'),
		token: readEnv('EBKTOOL_TOKEN'),
		passcode: readEnv('EBKTOOL_2FA_PASSCODE'),
		recoveryCode: readEnv('EBKTOOL_2FA_RECOVERY_CODE'),
		acceptLanguage: readEnv('EBKTOOL_ACCEPT_LANGUAGE') || 'ru',
		defaultUtcOffsetMinutes: Number(readEnv('EBKIMPORT_DEFAULT_UTC_OFFSET') || '180'),
		historyDays: Number(readEnv('EBKIMPORT_HISTORY_DAYS') || '1095'),
		dataDir
	};
}

export function normalizeBaseUrl(value: string): string {
	let normalized = value.trim().replace(/\/+$/, '');
	if (normalized.endsWith('/api')) {
		normalized = normalized.slice(0, -4);
	}
	return normalized;
}

function readEnv(name: string): string {
	return (env[name] || process.env[name] || '').trim();
}

function loadDotenv() {
	if (dotenvLoaded) return;
	dotenvLoaded = true;

	const envPath = path.resolve('.env');
	let content = '';
	try {
		content = readFileSync(envPath, 'utf-8');
	} catch {
		return;
	}

	for (const rawLine of content.split(/\r?\n/)) {
		let line = rawLine.trim();
		if (!line || line.startsWith('#')) continue;
		if (line.startsWith('export ')) line = line.slice('export '.length).trim();

		const equalsAt = line.indexOf('=');
		if (equalsAt < 1) continue;

		const key = line.slice(0, equalsAt).trim();
		let value = line.slice(equalsAt + 1).trim();
		if (!key || process.env[key]) continue;

		if (
			(value.startsWith('"') && value.endsWith('"')) ||
			(value.startsWith("'") && value.endsWith("'"))
		) {
			value = value.slice(1, -1);
		}

		process.env[key] = value;
	}
}
