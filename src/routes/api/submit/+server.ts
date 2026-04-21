import { json } from '@sveltejs/kit';
import { getImportService } from '$lib/server/import-service.js';
import type { SubmitRow } from '$lib/types.js';

export async function POST({ request }) {
	try {
		const body = (await request.json()) as {
			sessionId?: string;
			rows?: SubmitRow[];
			allowDuplicates?: boolean;
		};

		if (!body.sessionId || !Array.isArray(body.rows)) {
			return json({ error: 'sessionId and rows are required.' }, { status: 400 });
		}

		return json(await getImportService().submit(body.sessionId, body.rows, Boolean(body.allowDuplicates)));
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
	}
}
