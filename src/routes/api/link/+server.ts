import { json } from '@sveltejs/kit';
import { getImportService } from '$lib/server/import-service.js';

export async function POST({ request }) {
	try {
		const { sessionId, importId, transactionId } = await request.json();
		
		if (!sessionId || !importId || !transactionId) {
			return json({ error: 'sessionId, importId and transactionId are required.' }, { status: 400 });
		}

		const result = await getImportService().linkExisting(sessionId, importId, transactionId);
		return json(result);
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
	}
}
