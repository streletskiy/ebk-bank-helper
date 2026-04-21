import { json } from '@sveltejs/kit';
import { getImportService } from '$lib/server/import-service.js';

export async function GET() {
	try {
		return json(await getImportService().bootstrap());
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, { status: 502 });
	}
}
