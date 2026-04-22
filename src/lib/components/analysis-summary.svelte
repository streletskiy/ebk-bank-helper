<script lang="ts">
	import { Badge } from '$lib/components/ui/badge';
	import * as Card from '$lib/components/ui/card';
	import type { AnalyzeResponse } from '$lib/types.js';

	type Props = {
		analysis: AnalyzeResponse | null;
		selectedCount: number;
		readyCount: number;
		reviewCount: number;
		duplicateCount: number;
		alreadyImportedCount: number;
		missingCount: number;
	};

	let {
		analysis,
		selectedCount,
		readyCount,
		reviewCount,
		duplicateCount,
		alreadyImportedCount,
		missingCount
	}: Props = $props();

	const totalCount = $derived(analysis ? analysis.summary.total : 0);
	const suggestedCount = $derived(analysis ? analysis.summary.suggested : 0);
	const roundingRows = $derived(analysis ? analysis.summary.roundingRows : 0);
	const sourceFormat = $derived(analysis ? analysis.summary.sourceFormat.toUpperCase() : '—');
	const cardsCount = $derived(analysis ? analysis.formatEvaluation.cards.length : 0);
	const bankCategoriesCount = $derived(analysis ? analysis.formatEvaluation.bankCategories.length : 0);
	const mccRows = $derived(analysis ? analysis.formatEvaluation.mccRows : 0);
	const recommendation = $derived(analysis ? analysis.formatEvaluation.recommendation : '');
</script>

<Card.Root class="overflow-hidden">
	<Card.Header class="bg-gradient-to-br from-background via-background to-muted/30">
		<div class="flex flex-wrap items-start justify-between gap-3">
			<div class="space-y-1">
				<Card.Title>Сводка</Card.Title>
				<Card.Description>{analysis?.filename || 'Файл еще не разобран'}</Card.Description>
			</div>

			{#if analysis}
				<div class="flex flex-wrap items-center gap-2">
					<Badge variant="secondary">{sourceFormat}</Badge>
					<Badge variant={readyCount > 0 ? 'success' : 'outline'}>
						{readyCount} готово
					</Badge>
				</div>
			{/if}
		</div>
	</Card.Header>

	<Card.Content class="grid gap-4">
		{#if analysis}
			<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
				<div class="rounded-lg border bg-background px-3 py-2">
					<div class="text-xs text-muted-foreground">Всего строк</div>
					<div class="text-xl font-semibold">{totalCount}</div>
				</div>
				<div class="rounded-lg border bg-background px-3 py-2">
					<div class="text-xs text-muted-foreground">Готово к отправке</div>
					<div class="text-xl font-semibold text-emerald-700 dark:text-emerald-400">{readyCount}</div>
				</div>
				<div class="rounded-lg border bg-background px-3 py-2">
					<div class="text-xs text-muted-foreground">Выбрано сейчас</div>
					<div class="text-xl font-semibold">{selectedCount}</div>
				</div>
				<div class="rounded-lg border bg-background px-3 py-2">
					<div class="text-xs text-muted-foreground">Требует проверки</div>
					<div class="text-xl font-semibold text-amber-700 dark:text-amber-400">{reviewCount}</div>
					{#if missingCount}
						<div class="text-xs text-muted-foreground">Без счета или категории: {missingCount}</div>
					{/if}
				</div>
				<div class="rounded-lg border bg-background px-3 py-2">
					<div class="text-xs text-muted-foreground">Дубликаты</div>
					<div class="text-xl font-semibold text-amber-700 dark:text-amber-400">{duplicateCount}</div>
				</div>
				<div class="rounded-lg border bg-background px-3 py-2">
					<div class="text-xs text-muted-foreground">Уже импортировано</div>
					<div class="text-xl font-semibold text-slate-700 dark:text-slate-300">{alreadyImportedCount}</div>
				</div>
			</div>

			<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
				<div class="rounded-lg border bg-muted/30 px-3 py-2">
					<div class="text-xs text-muted-foreground">Подсказки категорий</div>
					<div class="text-lg font-semibold">{suggestedCount}</div>
				</div>
				<div class="rounded-lg border bg-muted/30 px-3 py-2">
					<div class="text-xs text-muted-foreground">Строк с округлением</div>
					<div class="text-lg font-semibold">{roundingRows}</div>
				</div>
				<div class="rounded-lg border bg-muted/30 px-3 py-2">
					<div class="text-xs text-muted-foreground">Уникальных карт</div>
					<div class="text-lg font-semibold">{cardsCount}</div>
				</div>
				<div class="rounded-lg border bg-muted/30 px-3 py-2">
					<div class="text-xs text-muted-foreground">Категорий банка</div>
					<div class="text-lg font-semibold">{bankCategoriesCount}</div>
				</div>
			</div>

			<div class="rounded-lg border bg-background px-3 py-2 text-sm">
				<div class="flex flex-wrap items-center gap-3 text-xs uppercase tracking-wide text-muted-foreground">
					<span>Формат</span>
					<span>{sourceFormat}</span>
					<span>Строк с MCC</span>
					<span>{mccRows}</span>
				</div>
				{#if recommendation}
					<p class="mt-2 text-sm text-muted-foreground">{recommendation}</p>
				{/if}
			</div>
		{:else}
			<div class="rounded-lg border border-dashed bg-muted/20 px-3 py-4 text-sm text-muted-foreground">
				Загрузите выписку, чтобы увидеть итог по строкам, дубликатам, подсказкам и покрытию полей.
			</div>
		{/if}
	</Card.Content>
</Card.Root>
