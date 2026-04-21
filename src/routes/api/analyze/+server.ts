import { json } from '@sveltejs/kit';
import { getImportService } from '$lib/server/import-service.js';

export async function POST({ request }) {
	try {
		const form = await request.formData();
		const file = form.get('file');
		const defaultAccountId = String(form.get('defaultAccountId') || '');
		const amountMode = String(form.get('amountMode') || 'payment');
		const bankId = String(form.get('bankId') || 'tbank');

		if (!(file instanceof File)) {
			return json({ error: 'Upload a bank statement file.' }, { status: 400 });
		}

		const content = Buffer.from(await file.arrayBuffer());
		return json(
			await getImportService().analyzeUpload(file.name, content, defaultAccountId, amountMode, bankId)
		);
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
	}
}
