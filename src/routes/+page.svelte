<script lang="ts">
	import { onMount } from 'svelte';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import UploadIcon from '@lucide/svelte/icons/upload';
	import SendIcon from '@lucide/svelte/icons/send';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import CheckCircle2Icon from '@lucide/svelte/icons/check-circle-2';
	import AlertTriangleIcon from '@lucide/svelte/icons/alert-triangle';
	import MoreHorizontalIcon from '@lucide/svelte/icons/more-horizontal';
	import CheckIcon from '@lucide/svelte/icons/check';
	import { formatCents } from '$lib/utils.js';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import * as Select from '$lib/components/ui/select';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import * as Table from '$lib/components/ui/table';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import Dialog from '$lib/components/ui/dialog/dialog.svelte';
	import { Textarea } from '$lib/components/ui/textarea';
	import AnalysisSummary from '$lib/components/analysis-summary.svelte';
	import {
		CATEGORY_TYPE_BY_TRANSACTION_TYPE,
		TRANSACTION_TYPE_INCOME,
		TRANSACTION_TYPE_EXPENSE,
		TRANSACTION_TYPE_TRANSFER,
		type AccountInfo,
		type AnalyzeResponse,
		type AnalysisRow,
		type CategoryInfo,
		type SubmitResponse
	} from '$lib/types.js';

	type Bootstrap = {
		accounts: AccountInfo[];	
		categories: CategoryInfo[];
		banks: Array<{ id: string; name: string }>;
		version: { version?: string; commitHash?: string };
	};

	type DayGroup = {
		key: string;
		label: string;
		count: number;
		rows: AnalysisRow[];
	};

	let bootstrap = $state<Bootstrap | null>(null);
	let analysis = $state<AnalyzeResponse | null>(null);
	let rows = $state<AnalysisRow[]>([]);
	let selectedFile = $state<File | null>(null);
	let defaultAccountId = $state('');
	let bankId = $state('tbank');
	let allowDuplicates = $state(false);
	let loading = $state(false);
	let submitting = $state(false);
	let error = $state('');
	let submitResult = $state<SubmitResponse | null>(null);
	let duplicateDialogOpen = $state(false);
	let resolvingRow = $state<AnalysisRow | null>(null);

	const usableAccounts = $derived((bootstrap?.accounts || []).filter((account) => account.usable));
	const usableCategories = $derived((bootstrap?.categories || []).filter((category) => category.usable));
	const selectedCount = $derived(rows.filter((row) => row.selected).length);
	const duplicateCount = $derived(rows.filter((row) => row.duplicate).length);
	const alreadyImportedCount = $derived(rows.filter((row) => row.alreadyImported).length);
	const reviewCount = $derived(
		rows.filter((row) => !row.alreadyImported && !row.duplicate && !row.categoryId).length
	);
	const missingCount = $derived(rows.filter((row) => row.selected && hasMissingRequiredFields(row)).length);
	const readyCount = $derived(
		rows.filter(
			(row) =>
				row.selected &&
				!hasMissingRequiredFields(row) &&
				(!row.duplicate || allowDuplicates)
		).length
	);
	const groupedRows = $derived(groupRows(rows));

	onMount(() => {
		void loadBootstrap();
	});

	async function loadBootstrap() {
		error = '';
		try {
			const response = await fetch('/api/bootstrap');
			const data = await readJson<Bootstrap>(response);
			const nextDefaultAccountId = data.accounts.find((account) => account.usable)?.id || '';
			bootstrap = data;
			defaultAccountId ||= nextDefaultAccountId;
		} catch (fetchError) {
			error = message(fetchError);
		}
	}

	function onFileChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0] || null;
		selectedFile = file;
		
		if (file?.name.toLowerCase().endsWith('.pdf')) {
			bankId = 'yandex';
		}
	}

	async function analyzeFile() {
		if (!selectedFile) return;
		loading = true;
		error = '';
		submitResult = null;

		try {
			const form = new FormData();
			form.set('file', selectedFile);
			form.set('defaultAccountId', defaultAccountId);
			form.set('bankId', bankId);

			const response = await fetch('/api/analyze', { method: 'POST', body: form });
			const data = await readJson<AnalyzeResponse>(response);
			analysis = data;
			rows = data.transactions;
			bootstrap = { ...(bootstrap as Bootstrap), accounts: data.accounts, categories: data.categories };
		} catch (fetchError) {
			error = message(fetchError);
		} finally {
			loading = false;
		}
	}

	async function submitRows() {
		if (!analysis) return;
		const selectedRows = rows.filter((row) => row.selected);
		if (!selectedRows.length) return;

		submitting = true;
		error = '';
		submitResult = null;

		try {
			const response = await fetch('/api/submit', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					sessionId: analysis.sessionId,
					allowDuplicates,
					rows: selectedRows.map((row) => ({
						importId: row.importId,
						selected: true,
						type: Number(row.type),
						sourceAccountId: row.sourceAccountId,
						destinationAccountId: row.destinationAccountId,
						categoryId: row.categoryId
					}))
				})
			});
			const result = await readJson<SubmitResponse>(response);
			submitResult = result;
			applySubmitResult(result);
		} catch (fetchError) {
			error = message(fetchError);
		} finally {
			submitting = false;
		}
	}

	function startLinkExisting(row: AnalysisRow) {
		resolvingRow = row;
		duplicateDialogOpen = true;
	}

	async function confirmLinkExisting() {
		if (!analysis || !resolvingRow || !resolvingRow.duplicateMatches.length) return;
		
		const row = resolvingRow;
		const transactionId = row.duplicateMatches[0].id;
		
		try {
			const response = await fetch('/api/link', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					sessionId: analysis.sessionId,
					importId: row.importId,
					transactionId
				})
			});
			await readJson(response);
			
			row.duplicate = false;
			row.alreadyImported = true;
			row.importedTransactionId = transactionId;
			row.selected = false;
			duplicateDialogOpen = false;
		} catch (fetchError) {
			error = `Ошибка привязки: ${message(fetchError)}`;
		}
	}

	function ignoreDuplicate(row: AnalysisRow) {
		row.duplicate = false;
		row.selected = true;
	}

	function setReadySelection() {
		for (const row of rows) row.selected = !row.duplicate && !row.alreadyImported;
	}

	function clearSelection() {
		for (const row of rows) row.selected = false;
	}

	function categoriesFor(type: number) {
		const categoryType = CATEGORY_TYPE_BY_TRANSACTION_TYPE[Number(type)];
		return usableCategories.filter((category) => category.typeId === categoryType);
	}

	function updateType(row: AnalysisRow, value: string) {
		row.type = value === 'transfer' ? TRANSACTION_TYPE_TRANSFER : row.inferredType;
		row.categoryId = '';
		if (row.type !== TRANSACTION_TYPE_TRANSFER) row.destinationAccountId = '';
	}

	function hasMissingRequiredFields(row: AnalysisRow) {
		return (
			!row.sourceAccountId ||
			!row.categoryId ||
			(Number(row.type) === TRANSACTION_TYPE_TRANSFER && !row.destinationAccountId)
		);
	}

	function groupRows(source: AnalysisRow[]): DayGroup[] {
		const ordered = [...source].sort((a, b) => b.date.localeCompare(a.date) || a.rowIndex - b.rowIndex);
		const groups: DayGroup[] = [];

		for (const row of ordered) {
			const key = dayKeyFromRow(row);
			let group = groups[groups.length - 1];
			if (!group || group.key !== key) {
				group = {
					key,
					label: formatDayLabel(key),
					count: 0,
					rows: []
				};
				groups.push(group);
			}

			group.rows.push(row);
			group.count += 1;
		}

		return groups;
	}

	function dayKeyFromRow(row: AnalysisRow): string {
		if (row.date && row.date.length >= 10) return row.date.slice(0, 10);
		return row.paymentDate || row.date || '';
	}

	function formatDayLabel(dayKey: string): string {
		const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
		if (!match) return dayKey;

		const [, year, month, day] = match;
		const date = new Date(Number(year), Number(month) - 1, Number(day));
		const weekday = date.toLocaleDateString('ru-RU', { weekday: 'long' });
		return `${day}.${month}.${year}, ${weekday}`;
	}

	function applySubmitResult(result: SubmitResponse) {
		const importedAt = new Date().toISOString();
		const createdById = new Map(result.created.map((item) => [item.importId, item]));
		const alreadyImportedById = new Map(
			result.skipped
				.filter((item) => item.reason === 'already imported' && item.matches?.[0]?.id)
				.map((item) => [item.importId, item.matches?.[0]])
		);

		for (const row of rows) {
			const created = createdById.get(row.importId);
			if (created) {
				row.selected = false;
				row.alreadyImported = true;
				row.importedTransactionId = created.id;
				row.importedAt = importedAt;
				continue;
			}

			const importedMatch = alreadyImportedById.get(row.importId);
			if (importedMatch) {
				row.selected = false;
				row.alreadyImported = true;
				row.importedTransactionId = importedMatch.id;
			}
		}
	}

	function typeLabel(type: number) {
		if (Number(type) === TRANSACTION_TYPE_INCOME) return 'Доход';
		if (Number(type) === TRANSACTION_TYPE_EXPENSE) return 'Расход';
		if (Number(type) === TRANSACTION_TYPE_TRANSFER) return 'Перевод';
		return 'Тип';
	}

	async function readJson<T>(response: Response): Promise<T> {
		const data = await response.json();
		if (!response.ok) throw new Error(data.error || response.statusText);
		return data as T;
	}

	function message(value: unknown) {
		return value instanceof Error ? value.message : String(value);
	}

	function skippedReason(reason: string) {
		if (reason === 'already imported') return 'уже импортировано';
		if (reason === 'duplicate') return 'дубль в ezBookkeeping';
		if (reason === 'not selected') return 'не выбрано';
		return reason;
	}

	function duplicateCategoryLabel(match: { categoryId?: string; category: string }) {
		const categories = analysis?.categories || bootstrap?.categories || [];
		if (match.categoryId) {
			const resolved = categories.find((category) => category.id === match.categoryId);
			if (resolved?.path) return resolved.path;
		}
		return match.category || '—';
	}

	function accountLabel(id: string) {
		return usableAccounts.find((account) => account.id === id)?.path || 'Счет';
	}

	function categoryLabel(id: string) {
		return usableCategories.find((category) => category.id === id)?.path || 'Категория';
	}
</script>

<svelte:head>
	<title>ezBookkeeping Import</title>
</svelte:head>

<Tooltip.Provider>
<main class="min-h-screen bg-muted/30">
	<div class="mx-auto flex max-w-[1800px] flex-col gap-4 px-4 py-4">
		<header class="flex flex-wrap items-center justify-between gap-3">
			<div class="flex items-center gap-3">
				<img
					src="/receipt.png"
					alt="Receipt"
					class="size-8"
				/>
				<div>
					<h1 class="text-2xl font-semibold tracking-normal">ezBookkeeping bank helper</h1>
					<p class="text-sm text-muted-foreground">
						{bootstrap?.version?.version ? `ezBookkeeping ${bootstrap.version.version}` : 'Подключение к API'}
					</p>
				</div>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<Button
					href="https://github.com/streletskiy/ebk-bank-helper"
					variant="outline"
					size="sm"
					target="_blank"
					rel="noreferrer"
				>
					<ExternalLinkIcon class="size-4" />
					GitHub
				</Button>
				<Tooltip.Root>
					<Tooltip.Trigger>
						<Button variant="outline" size="sm" onclick={loadBootstrap}>
							<RefreshCwIcon class="size-4" />
							Обновить справочники
						</Button>
					</Tooltip.Trigger>
					<Tooltip.Content side="bottom">
						Перечитывает счета, категории, банки и версию из ezBookkeeping.
					</Tooltip.Content>
				</Tooltip.Root>
			</div>
		</header>

		{#if error}
			<div class="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
				<AlertTriangleIcon class="size-4" />
				{error}
			</div>
		{/if}

		<section class="grid gap-4 xl:grid-cols-[minmax(380px,520px)_1fr]">
			<Card.Root>
				<Card.Header>
					<Card.Title>Загрузка</Card.Title>
					<Card.Description>CSV/XLSX предпочтительнее OFX для этой выгрузки</Card.Description>
				</Card.Header>
				<Card.Content class="grid gap-4">
					<div class="grid gap-2">
						<Label for="statement-file">Файл выписки</Label>
						<Input
							id="statement-file"
							type="file"
							accept=".csv,.xlsx,.xlsm,.ofx,.pdf"
							onchange={onFileChange}
						/>
					</div>

					<div class="grid gap-2">
						<Label>Банк</Label>
						<Select.Root type="single" bind:value={bankId}>
							<Select.Trigger class="w-full">
								{bootstrap?.banks?.find((b) => b.id === bankId)?.name || 'Выберите банк'}
							</Select.Trigger>
							<Select.Content>
								{#each bootstrap?.banks || [] as bank}
									<Select.Item value={bank.id} label={bank.name}>
										{bank.name}
									</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</div>

					<div class="grid gap-2">
						<Label>Счет по умолчанию</Label>
						<Select.Root type="single" bind:value={defaultAccountId}>
							<Select.Trigger class="w-full">
								{accountLabel(defaultAccountId)}
							</Select.Trigger>
							<Select.Content>
								{#each usableAccounts as account}
									<Select.Item value={account.id} label={account.path}>
										{account.path} {account.currency ? `(${account.currency})` : ''}
									</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</div>

					<Button disabled={!selectedFile || loading} onclick={analyzeFile}>
						{#if loading}
							<RefreshCwIcon class="size-4 animate-spin" />
						{:else}
							<UploadIcon class="size-4" />
						{/if}
						Разобрать файл
					</Button>
				</Card.Content>
			</Card.Root>

			<AnalysisSummary
				analysis={analysis}
				{selectedCount}
				readyCount={readyCount}
				reviewCount={reviewCount}
				{duplicateCount}
				alreadyImportedCount={alreadyImportedCount}
				{missingCount}
			/>
		</section>

		{#if analysis}
			<section class="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background px-3 py-2">
				<div class="flex flex-wrap gap-2">
					<Badge variant={missingCount ? 'destructive' : 'outline'}>
						{missingCount ? `${missingCount} без счета/категории` : 'Готово к проверке'}
					</Badge>
					{#if duplicateCount}
						<Badge variant="secondary">{duplicateCount} дублей в ezBookkeeping</Badge>
					{/if}
				</div>
				<div class="flex flex-wrap items-center gap-2">
					<Button variant="outline" size="sm" onclick={setReadySelection}>Выбрать без дублей</Button>
					<Button variant="outline" size="sm" onclick={clearSelection}>Снять выбор</Button>
					<label class="flex items-center gap-2 text-sm">
						<Checkbox bind:checked={allowDuplicates} />
						Разрешить дубли
					</label>
					<Button disabled={!selectedCount || missingCount > 0 || submitting} onclick={submitRows}>
						{#if submitting}
							<RefreshCwIcon class="size-4 animate-spin" />
						{:else}
							<SendIcon class="size-4" />
						{/if}
						Отправить в ezBookkeeping
					</Button>
				</div>
			</section>

			{#if submitResult}
				<section class="grid gap-3 rounded-lg border bg-background px-3 py-3">
					<div class="flex items-start gap-2">
						{#if submitResult.counts.errors}
							<AlertTriangleIcon class="mt-0.5 size-5 text-destructive" />
						{:else}
							<CheckCircle2Icon class="mt-0.5 size-5 text-emerald-700" />
						{/if}
						<div class="grid gap-1">
							<div class="font-medium">
								Создано {submitResult.counts.created}, пропущено {submitResult.counts.skipped}, ошибок {submitResult.counts.errors}
							</div>
							{#if submitResult.created.length}
								<div class="text-xs text-muted-foreground">
									Проверенные id: {submitResult.created.map((item) => `#${item.id}`).join(', ')}
								</div>
							{/if}
						</div>
					</div>

					{#if submitResult.skipped.length}
						<div class="grid gap-1 text-xs text-muted-foreground">
							{#each submitResult.skipped.slice(0, 6) as item}
								<div>{item.importId}: {skippedReason(item.reason)}</div>
							{/each}
							{#if submitResult.skipped.length > 6}
								<div>Еще пропущено: {submitResult.skipped.length - 6}</div>
							{/if}
						</div>
					{/if}

					{#if submitResult.errors.length}
						<Textarea readonly value={submitResult.errors.map((item) => `${item.description || item.importId}: ${item.error}`).join('\n')} />
					{/if}
				</section>
			{/if}

			<div class="overflow-hidden rounded-lg border bg-background">
				<div class="max-h-[68vh] overflow-auto">
					<Table.Root>
						<Table.Header class="sticky top-0 z-10 bg-background">
							<Table.Row>
								<Table.Head class="w-10"></Table.Head>
								<Table.Head class="min-w-32">Дата</Table.Head>
								<Table.Head class="min-w-48">Описание</Table.Head>
								<Table.Head class="min-w-24">Сумма</Table.Head>
								<Table.Head class="min-w-32">Тип</Table.Head>
								<Table.Head class="min-w-48">Счет</Table.Head>
								<Table.Head class="min-w-48">Категория</Table.Head>
								<Table.Head class="min-w-48">Назначение</Table.Head>
								<Table.Head class="min-w-32 text-right">Статус</Table.Head>
							</Table.Row>
						</Table.Header>
						<Table.Body>
							{#each groupedRows as group (group.key)}
								<Table.Row class="bg-muted/40">
									<Table.Cell colspan={9} class="border-t px-3 py-2">
										<div class="flex items-center justify-between gap-3">
											<div class="text-sm font-semibold text-foreground">{group.label}</div>
											<div class="text-xs uppercase tracking-wide text-muted-foreground">
												{group.count} {group.count === 1 ? 'транзакция' : group.count < 5 ? 'транзакции' : 'транзакций'}
											</div>
										</div>
									</Table.Cell>
								</Table.Row>
								{#each group.rows as row (row.importId)}
									<Table.Row class={row.alreadyImported ? 'bg-slate-100/80 text-muted-foreground dark:bg-slate-900/40' : row.duplicate ? 'bg-amber-50/60 dark:bg-amber-950/20' : ''}>
										<Table.Cell>
											<Checkbox bind:checked={row.selected} disabled={row.alreadyImported} />
										</Table.Cell>
										<Table.Cell class="align-top text-xs">
											<div>{row.date}</div>
											{#if row.card}
												<div class="text-muted-foreground">{row.card}</div>
											{/if}
										</Table.Cell>
										<Table.Cell class="align-top">
											<div class="max-w-56 truncate text-sm font-medium" title={row.description}>
												{row.description || 'Без описания'}
											</div>
											<div class="mt-1 flex flex-wrap gap-1 text-xs text-muted-foreground">
												{#if row.bankCategory}<span>{row.bankCategory}</span>{/if}
												{#if row.mcc}<span>MCC {row.mcc}</span>{/if}
												{#if row.roundingText}<span>Округление {row.roundingText}</span>{/if}
											</div>
										</Table.Cell>
										<Table.Cell class="align-top">
											<div class={row.amountCents < 0 ? 'font-semibold text-rose-700' : 'font-semibold text-emerald-700'}>
												{row.amountText} {row.currency}
											</div>
											{#if row.roundedAmountText && row.roundedAmountText !== row.paymentAmountText}
												<div class="text-xs text-muted-foreground">с округл. {row.roundedAmountText}</div>
											{/if}
										</Table.Cell>
										<Table.Cell class="align-top">
											<Select.Root
												type="single"
												value={Number(row.type) === TRANSACTION_TYPE_TRANSFER ? 'transfer' : 'inferred'}
												onValueChange={(v) => updateType(row, v)}
											>
												<Select.Trigger class="w-full">
													{typeLabel(Number(row.type) === TRANSACTION_TYPE_TRANSFER ? TRANSACTION_TYPE_TRANSFER : row.inferredType)}
												</Select.Trigger>
												<Select.Content>
													<Select.Item value="inferred" label={typeLabel(row.inferredType)}>
														{typeLabel(row.inferredType)}
													</Select.Item>
													<Select.Item value="transfer" label={typeLabel(TRANSACTION_TYPE_TRANSFER)}>
														{typeLabel(TRANSACTION_TYPE_TRANSFER)}
													</Select.Item>
												</Select.Content>
											</Select.Root>
										</Table.Cell>
										<Table.Cell class="align-top">
											<Select.Root type="single" bind:value={row.sourceAccountId}>
												<Select.Trigger class="w-full">
													{accountLabel(row.sourceAccountId)}
												</Select.Trigger>
												<Select.Content>
													{#each usableAccounts as account}
														<Select.Item value={account.id} label={account.path}>
															{account.path}
														</Select.Item>
													{/each}
												</Select.Content>
											</Select.Root>
										</Table.Cell>
										<Table.Cell class="align-top">
											<Select.Root type="single" bind:value={row.categoryId}>
												<Select.Trigger class="w-full">
													{categoryLabel(row.categoryId)}
												</Select.Trigger>
												<Select.Content>
													{#each categoriesFor(Number(row.type)) as category}
														<Select.Item value={category.id} label={category.path}>
															{category.path}
														</Select.Item>
													{/each}
												</Select.Content>
											</Select.Root>
											{#if row.suggestionScore}
												<div class="mt-1 text-xs text-muted-foreground">
													Подсказка {row.suggestionScore}% {row.suggestionReason}
												</div>
											{/if}
										</Table.Cell>
										<Table.Cell class="align-top">
											<Select.Root
												type="single"
												bind:value={row.destinationAccountId}
												disabled={Number(row.type) !== TRANSACTION_TYPE_TRANSFER}
											>
												<Select.Trigger class="w-full">
													{accountLabel(row.destinationAccountId)}
												</Select.Trigger>
												<Select.Content>
													<Select.Item value="" label="Нет">Нет</Select.Item>
													{#each usableAccounts as account}
														<Select.Item value={account.id} label={account.path}>
															{account.path}
														</Select.Item>
													{/each}
												</Select.Content>
											</Select.Root>
										</Table.Cell>
										<Table.Cell class="align-top">
											<div class="flex items-center justify-end gap-2">
												<div class="flex flex-col items-end gap-1">
													{#if row.alreadyImported}
														<Tooltip.Root>
															<Tooltip.Trigger>
																<Badge variant="success">Имп.</Badge>
															</Tooltip.Trigger>
															<Tooltip.Content>
																<div class="text-xs">
																	<div>Уже импортировано</div>
																	{#if row.importedTransactionId}
																		<div class="font-mono mt-1 opacity-80">#{row.importedTransactionId}</div>
																	{/if}
																	{#if row.importedAt}
																		<div class="mt-0.5 opacity-80">{new Date(row.importedAt).toLocaleString('ru-RU')}</div>
																	{/if}
																</div>
															</Tooltip.Content>
														</Tooltip.Root>
													{:else if row.duplicate}
														<Tooltip.Root>
															<Tooltip.Trigger>
																<Badge
																	variant="warning"
																	class="cursor-pointer transition-opacity hover:opacity-80"
																	onclick={() => startLinkExisting(row)}
																>
																	Дубль
																</Badge>
															</Tooltip.Trigger>
															<Tooltip.Content>
																<div class="text-xs">
																	<div>Обнаружен дубль в ezBookkeeping (нажмите, чтобы связать)</div>
																	{#if row.duplicateMatches.length}
																		<div class="mt-1 font-mono opacity-80">#{row.duplicateMatches[0].id}</div>
																		<div class="mt-0.5 opacity-80">{row.duplicateMatches[0].comment}</div>
																	{/if}
																</div>
															</Tooltip.Content>
														</Tooltip.Root>
													{:else if row.categoryId}
														<Badge variant="outline">OK</Badge>
													{:else}
														<Badge variant="destructive">Проверить</Badge>
													{/if}
												</div>

												<DropdownMenu.Root>
													<DropdownMenu.Trigger>
														<Button variant="ghost" size="icon-sm">
															<MoreHorizontalIcon class="size-4" />
														</Button>
													</DropdownMenu.Trigger>
													<DropdownMenu.Content align="end">
														<DropdownMenu.Label>Действия</DropdownMenu.Label>
														<DropdownMenu.Separator />
														<DropdownMenu.Item onclick={() => (row.selected = !row.selected)}>
															<CheckIcon class="mr-2 size-4 opacity-70" />
															{row.selected ? 'Снять выбор' : 'Выбрать'}
														</DropdownMenu.Item>

														{#if row.duplicate && row.duplicateMatches.length}
															<DropdownMenu.Separator />
															<DropdownMenu.Label class="text-[10px] uppercase opacity-50">Разрешение дубля</DropdownMenu.Label>
															<DropdownMenu.Item onclick={() => startLinkExisting(row)}>
																Это тот самый платеж (Связать)
															</DropdownMenu.Item>
															<DropdownMenu.Item onclick={() => ignoreDuplicate(row)}>
																Это другой платеж (Не дубль)
															</DropdownMenu.Item>
														{/if}

														<DropdownMenu.Separator />
														<DropdownMenu.Item disabled={row.alreadyImported} onclick={() => updateType(row, 'transfer')}>
															Сделать переводом
														</DropdownMenu.Item>
														<DropdownMenu.Item disabled={row.alreadyImported} onclick={() => updateType(row, 'inferred')}>
															Сбросить тип
														</DropdownMenu.Item>
													</DropdownMenu.Content>
												</DropdownMenu.Root>
											</div>
										</Table.Cell>
									</Table.Row>
								{/each}
							{/each}
						</Table.Body>
					</Table.Root>
				</div>
			</div>
		{/if}
	</div>
</main>
</Tooltip.Provider>

<Dialog bind:open={duplicateDialogOpen} title="Подтверждение дубликата">
	{#if resolvingRow && resolvingRow.duplicateMatches.length}
		{@const match = resolvingRow.duplicateMatches[0]}
		<div class="grid gap-6">
			<p class="text-sm text-muted-foreground">
				Проверьте, является ли транзакция из файла тем же самым платежом, который уже записан в системе.
			</p>
			
			<div class="grid grid-cols-2 gap-4">
				<div class="rounded-lg border bg-slate-50/50 p-4 dark:bg-slate-900/20">
					<div class="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">В файле выписки</div>
					<div class="grid gap-2">
						<div>
							<div class="text-xs text-muted-foreground">Дата</div>
							<div class="text-sm font-medium">{resolvingRow.date}</div>
						</div>
						<div>
							<div class="text-xs text-muted-foreground">Описание</div>
							<div class="text-sm font-medium">{resolvingRow.description}</div>
						</div>
						<div>
							<div class="text-xs text-muted-foreground">Сумма</div>
							<div class="text-sm font-bold {resolvingRow.amountCents < 0 ? 'text-rose-600' : 'text-emerald-600'}">
								{resolvingRow.amountText} {resolvingRow.currency}
							</div>
						</div>
					</div>
				</div>

				<div class="rounded-lg border border-amber-200 bg-amber-50/30 p-4 dark:border-amber-900/50 dark:bg-amber-950/10">
					<div class="mb-2 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-500">В ezBookkeeping</div>
					<div class="grid gap-2">
						<div>
							<div class="text-xs text-muted-foreground">ID</div>
							<div class="text-sm font-mono font-medium">#{match.id}</div>
						</div>
						<div>
							<div class="text-xs text-muted-foreground">Дата</div>
							<div class="text-sm font-medium">{match.date}</div>
						</div>
						<div>
							<div class="text-xs text-muted-foreground">Категория ebk</div>
							<div class="text-sm font-medium">{duplicateCategoryLabel(match)}</div>
						</div>
						<div>
							<div class="text-xs text-muted-foreground">Комментарий</div>
							<div class="text-sm font-medium">{match.comment || '—'}</div>
						</div>
						<div>
							<div class="text-xs text-muted-foreground">Сумма</div>
							<div class="text-sm font-bold {match.amountCents < 0 ? 'text-rose-600' : 'text-emerald-600'}">
								{formatCents(match.amountCents)} {resolvingRow.currency}
							</div>
						</div>
					</div>
				</div>
			</div>

			<div class="flex justify-end gap-3 border-t pt-6">
				<Button variant="outline" onclick={() => (duplicateDialogOpen = false)}>Отмена</Button>
				<Button 
					onclick={confirmLinkExisting}
					class="bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
				>
					<CheckIcon class="mr-2 size-4" />
					Это тот самый платеж (Связать)
				</Button>
			</div>
		</div>
	{/if}
</Dialog>
