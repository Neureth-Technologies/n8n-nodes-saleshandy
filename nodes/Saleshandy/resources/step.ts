import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	compact,
	getId,
	payloadOf,
	PRIORITY_OPTIONS,
	sequenceLocator,
	show,
	STEP_TYPES,
	stepSelect,
	stepTypeCode,
	toList,
} from '../shared/common';
import { apiRequest } from '../shared/transport';

const R = 'step';
const S = 'subsequence';

const contentCollection = (when: ReturnType<typeof show>): INodeProperties => ({
	displayName: 'Content',
	name: 'variantContent',
	type: 'collection',
	placeholder: 'Add Content',
	default: {},
	description:
		'Email: Subject, Body, Preview Text. LinkedIn: Connection Note or Message (InMail also Subject). WhatsApp (message, voice message, voice call): Message. Custom task: Task Title. Every task-based step can also have a Task Note.',
	displayOptions: { show: when },
	options: [
		{ displayName: 'Body (HTML)', name: 'content', type: 'string', typeOptions: { rows: 5 }, default: '' },
		{ displayName: 'Connection Note', name: 'connectionNote', type: 'string', typeOptions: { rows: 2 }, default: '' },
		{ displayName: 'Message', name: 'message', type: 'string', typeOptions: { rows: 3 }, default: '' },
		{ displayName: 'Preview Text', name: 'preheader', type: 'string', default: '' },
		{ displayName: 'Subject', name: 'subject', type: 'string', default: '' },
		{ displayName: 'Task Note', name: 'taskNote', type: 'string', typeOptions: { rows: 2 }, default: '' },
		{ displayName: 'Task Title', name: 'title', type: 'string', default: '', description: 'Custom task steps only' },
	],
});

const timingFields: INodeProperties[] = [
	{
		displayName: 'Assignee Name or ID',
		name: 'assigneeId',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getAssignees' },
		default: '',
		description:
			'Who gets the tasks this step creates (call, LinkedIn, WhatsApp and custom steps). Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	},
	{
		displayName: 'Attachment IDs',
		name: 'attachmentIds',
		type: 'string',
		default: '',
		description: 'Email steps only. IDs from Attachment → Upload, separated by commas.',
	},
	{
		displayName: 'Minutes Into the Day',
		name: 'waitN',
		type: 'number',
		typeOptions: { minValue: 0, maxValue: 1439 },
		default: 0,
		description: 'Extra minutes on top of the day number (0–1439)',
	},
	{
		displayName: 'Task Priority',
		name: 'priority',
		type: 'options',
		default: 3,
		options: PRIORITY_OPTIONS,
	},
];

export const stepOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: [R] } },
	options: [
		{ name: 'Add Variant', value: 'addVariant', description: 'Add an A/B variant to a step', action: 'Add a variant to a step' },
		{ name: 'Create', value: 'create', description: 'Add a new step to a sequence', action: 'Create a step' },
		{ name: 'Get Many', value: 'getAll', description: 'List the steps of a sequence', action: 'Get many steps' },
		{ name: 'Get Variants', value: 'getVariants', description: 'List the variants of a step with their content', action: 'Get variants of a step' },
		{ name: 'Update Variant', value: 'updateVariant', description: 'Edit, pause or switch on a variant', action: 'Update a variant of a step' },
	],
	default: 'getAll',
};

export const subsequenceOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: [S] } },
	options: [
		{ name: 'Create', value: 'create', description: 'Create a subsequence that starts when its conditions are met', action: 'Create a subsequence' },
		{ name: 'Get Many', value: 'getAll', description: 'List the subsequences under a sequence', action: 'Get many subsequences' },
		{ name: 'Get Settings', value: 'getSettings', description: 'Retrieve the schedule, entry delay and conditions', action: 'Get settings of a subsequence' },
		{ name: 'Update', value: 'update', description: 'Change the schedule, entry delay or conditions', action: 'Update a subsequence' },
	],
	default: 'getAll',
};

const CONDITION_NAMES = [
	'Email Open Count',
	'Last Step Completed',
	'Link Click',
	'Prospect Outcome',
	'Prospect Tag',
	'Replied',
	'Reply Body Contains',
].map((n) => ({ name: n, value: n }));

const CONDITION_OPERATIONS = [
	'contains',
	'greater than',
	'greater than or equals',
	'is',
	'is any',
	'is not',
	'is not any',
	'less than',
	'less than or equals',
].map((n) => ({ name: n.replace(/\b\w/g, (c) => c.toUpperCase()), value: n }));

const conditionsField = (name: string, when: ReturnType<typeof show> | null): INodeProperties => ({
	displayName: 'Conditions',
	name,
	type: 'fixedCollection',
	placeholder: 'Add Condition',
	typeOptions: { multipleValues: true },
	default: {},
	description: 'All conditions must match (AND). Saleshandy rejects combinations it does not support.',
	...(when ? { displayOptions: { show: when } } : {}),
	options: [
		{
			displayName: 'Condition',
			name: 'condition',
			values: [
				{ displayName: 'Field', name: 'name', type: 'options', default: 'Replied', options: CONDITION_NAMES },
				{ displayName: 'Operator', name: 'operator', type: 'options', default: 'is', options: CONDITION_OPERATIONS },
				{
					displayName: 'Value',
					name: 'value',
					type: 'string',
					default: '',
					description:
						'A number, true or false, or a comma-separated list (links, keywords or IDs). Leave empty for Link Click with "Is Any" or "Is Not Any".',
				},
			],
		},
	],
});

export const stepFields: INodeProperties[] = [
	sequenceLocator(show(R, ['create', 'getAll', 'getVariants', 'addVariant', 'updateVariant'])),
	stepSelect(show(R, ['getVariants', 'addVariant', 'updateVariant'])),
	{
		displayName: 'Variant Name or ID',
		name: 'variantId',
		type: 'options',
		required: true,
		default: '',
		typeOptions: { loadOptionsMethod: 'getVariants', loadOptionsDependsOn: ['stepId'] },
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: show(R, 'updateVariant') },
	},
	{
		displayName: 'Channel',
		name: 'type',
		type: 'options',
		required: true,
		default: 'Email',
		options: STEP_TYPES.map(({ name, value }) => ({ name, value })),
		displayOptions: { show: show(R, 'create') },
	},
	{
		displayName: 'Day',
		name: 'absoluteDays',
		type: 'number',
		required: true,
		typeOptions: { minValue: 1, maxValue: 999 },
		default: 1,
		description: 'The day of the sequence this step runs on, counting from day 1',
		displayOptions: { show: show(R, 'create') },
	},
	contentCollection(show(R, ['create', 'addVariant'])),
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(R, ['create', 'addVariant']) },
		options: timingFields,
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(R, 'updateVariant') },
		options: [
			...timingFields,
			{
				displayName: 'Day',
				name: 'absoluteDays',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 999 },
				default: 1,
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				default: 1,
				options: [
					{ name: 'Active', value: 1 },
					{ name: 'Paused', value: 0 },
				],
			},
		],
	},
	contentCollection(show(R, 'updateVariant')),
];

export const subsequenceFields: INodeProperties[] = [
	sequenceLocator(show(S, ['create', 'getAll', 'update']), 'The parent sequence'),
	{
		displayName: 'Subsequence ID',
		name: 'subsequenceId',
		type: 'string',
		required: true,
		default: '',
		description: 'From Subsequence → Get Many',
		displayOptions: { show: show(S, ['getSettings', 'update']) },
	},
	{
		displayName: 'Title',
		name: 'title',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Interested follow-up',
		displayOptions: { show: show(S, 'create') },
	},
	conditionsField('conditionsUi', show(S, 'create')),
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(S, 'create') },
		options: [
			{
				displayName: 'Entry Delay (Days)',
				name: 'firstStepRelativeDays',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1,
				description: 'Days after the conditions match before the first step runs',
			},
			{
				displayName: 'Schedule Name or ID',
				name: 'scheduleId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getSchedules' },
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
		],
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(S, 'getAll') },
		options: [
			{
				displayName: 'Progress',
				name: 'progress',
				type: 'multiOptions',
				default: [],
				// Saleshandy's live API takes numeric codes here, not the names in its spec.
				options: [
					{ name: 'Active', value: 1 },
					{ name: 'Not Started', value: 3 },
					{ name: 'Paused', value: 2 },
				],
			},
			{ displayName: 'Title Contains', name: 'search', type: 'string', default: '' },
		],
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(S, 'update') },
		options: [
			{
				displayName: 'Entry Delay (Days)',
				name: 'firstStepRelativeDays',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1,
			},
			{
				displayName: 'Prioritise This Subsequence',
				name: 'isPrioritised',
				type: 'boolean',
				default: false,
				description: "Whether this subsequence's emails send with 3× weight over its parent",
			},
			{
				displayName: 'Schedule Name or ID',
				name: 'scheduleId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getSchedules' },
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
		],
	},
	{
		displayName: 'Replace Conditions',
		name: 'replaceConditions',
		type: 'boolean',
		default: false,
		description: 'Whether to replace all current conditions with new ones',
		displayOptions: { show: show(S, 'update') },
	},
	{
		...conditionsField('newConditionsUi', null),
		displayName: 'New Conditions',
		displayOptions: { show: { ...show(S, 'update'), replaceConditions: [true] } },
	},
];

const EMAIL_LIKE = ['Email'];

/** Builds the channel-specific variant payload Saleshandy expects. */
function variantPayload(
	ctx: IExecuteFunctions,
	type: string,
	content: IDataObject,
	i: number,
	requireContent: boolean,
): { payload?: IDataObject; taskNote?: string } {
	const need = (key: string, label: string) => {
		if (requireContent && !content[key]) {
			throw new NodeOperationError(ctx.getNode(), `'${label}' is required for this channel`, {
				itemIndex: i,
				description: `Add '${label}' under Content.`,
			});
		}
		return content[key] as string | undefined;
	};
	switch (type) {
		case 'Email':
			return {
				payload: compact({
					subject: need('subject', 'Subject'),
					content: need('content', 'Body (HTML)'),
					preheader: content.preheader,
				}),
			};
		case 'LinkedInConnectionRequest':
			return {
				payload: compact({ connectionNote: content.connectionNote }),
				taskNote: (content.taskNote as string) || undefined,
			};
		case 'LinkedInMessage':
			return {
				payload: compact({ message: need('message', 'Message') }),
				taskNote: (content.taskNote as string) || undefined,
			};
		case 'LinkedInInMail':
			return {
				payload: compact({ subject: need('subject', 'Subject'), message: need('message', 'Message') }),
				taskNote: (content.taskNote as string) || undefined,
			};
		case 'WhatsappMessage':
		case 'WhatsappVoiceMessage':
		case 'WhatsappVoiceCall':
			return {
				payload: compact({ message: need('message', 'Message') }),
				taskNote: (content.taskNote as string) || undefined,
			};
		case 'Custom':
			return {
				payload: compact({ title: need('title', 'Task Title') }),
				taskNote: (content.taskNote as string) || undefined,
			};
		default:
			// Calls and LinkedIn view/post steps take an empty payload (confirmed live).
			return { payload: {}, taskNote: (content.taskNote as string) || undefined };
	}
}

async function stepTypeOf(ctx: IExecuteFunctions, sequenceId: string, stepId: string, i: number) {
	const response = await apiRequest(ctx, { method: 'GET', path: `/sequences/${sequenceId}/steps`, itemIndex: i });
	const steps = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
	const step = steps.find((s) => String(s.id) === decodeURIComponent(stepId));
	const type = STEP_TYPES.find((t) => t.code === Number(step?.type))?.value;
	if (!type) {
		throw new NodeOperationError(ctx.getNode(), 'Could not find this step in the sequence', {
			itemIndex: i,
			description: 'Choose the step again from the list.',
		});
	}
	return type;
}

function conditionValue(name: string, raw: unknown): IDataObject[string] {
	const text = String(raw ?? '').trim();
	if (text === '') return undefined;
	if (text.startsWith('[') || text.startsWith('{')) {
		try {
			return JSON.parse(text) as IDataObject[string];
		} catch {
			// fall through to plain parsing
		}
	}
	if (text === 'true' || text === 'false') return text === 'true';
	const list = toList(text).map((v) => (/^-?\d+$/.test(v) ? Number(v) : v));
	const listy = ['Reply Body Contains', 'Link Click', 'Prospect Outcome', 'Prospect Tag'];
	if (listy.includes(name)) return list;
	return list.length === 1 ? list[0] : list;
}

function readConditions(ui: IDataObject): IDataObject[] {
	return ((ui.condition ?? []) as IDataObject[]).map((c) =>
		compact({
			name: c.name,
			operation: c.operator,
			value: conditionValue(String(c.name), c.value),
		}),
	);
}

export async function executeStep(
	this: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IDataObject | IDataObject[]> {
	const sequenceId = getId(this, 'sequenceId', i);
	const base = `/sequences/${sequenceId}`;

	if (operation === 'getAll') {
		const response = await apiRequest(this, { method: 'GET', path: `${base}/steps`, itemIndex: i });
		return (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
	}

	if (operation === 'create') {
		const type = this.getNodeParameter('type', i) as string;
		const content = this.getNodeParameter('variantContent', i, {}) as IDataObject;
		const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
		const { payload, taskNote } = variantPayload(this, type, content, i, true);
		const variant = compact({
			payload,
			taskNote,
			attachmentIds: EMAIL_LIKE.includes(type) ? toList(extra.attachmentIds) : undefined,
		});
		const response = await apiRequest(this, {
			method: 'POST',
			path: `${base}/steps`,
			body: compact({
				type: stepTypeCode(type),
				absoluteDays: this.getNodeParameter('absoluteDays', i) as number,
				waitN: extra.waitN,
				priority: EMAIL_LIKE.includes(type) ? undefined : extra.priority,
				assigneeId: EMAIL_LIKE.includes(type) ? undefined : extra.assigneeId,
				variants: [variant],
			}),
			itemIndex: i,
		});
		return payloadOf(response);
	}

	const stepId = getId(this, 'stepId', i);

	if (operation === 'getVariants') {
		const response = await apiRequest(this, { method: 'GET', path: `${base}/steps/${stepId}`, itemIndex: i });
		return (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
	}

	const type = await stepTypeOf(this, sequenceId, stepId, i);

	if (operation === 'addVariant') {
		const content = this.getNodeParameter('variantContent', i, {}) as IDataObject;
		const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
		const { payload, taskNote } = variantPayload(this, type, content, i, true);
		const response = await apiRequest(this, {
			method: 'POST',
			path: `${base}/steps/${stepId}/variants`,
			body: compact({
				type: stepTypeCode(type),
				payload,
				taskNote,
				attachmentIds: EMAIL_LIKE.includes(type) ? toList(extra.attachmentIds) : undefined,
				waitN: extra.waitN,
				priority: EMAIL_LIKE.includes(type) ? undefined : extra.priority,
				assigneeId: EMAIL_LIKE.includes(type) ? undefined : extra.assigneeId,
			}),
			itemIndex: i,
		});
		return payloadOf(response);
	}

	if (operation === 'updateVariant') {
		const variantId = encodeURIComponent(this.getNodeParameter('variantId', i) as string);
		const fields = this.getNodeParameter('updateFields', i, {}) as IDataObject;
		const content = this.getNodeParameter('variantContent', i, {}) as IDataObject;
		const hasContent = Object.values(content).some((v) => v !== '' && v !== undefined);
		const built = hasContent ? variantPayload(this, type, content, i, false) : {};
		const response = await apiRequest(this, {
			method: 'PATCH',
			path: `${base}/steps/${stepId}/variants/${variantId}`,
			body: compact({
				type: hasContent ? stepTypeCode(type) : undefined,
				payload: hasContent && built.payload && Object.keys(built.payload).length ? built.payload : undefined,
				taskNote: built.taskNote,
				status: fields.status,
				absoluteDays: fields.absoluteDays,
				waitN: fields.waitN,
				priority: EMAIL_LIKE.includes(type) ? undefined : fields.priority,
				assigneeId: EMAIL_LIKE.includes(type) ? undefined : fields.assigneeId,
				attachmentIds: fields.attachmentIds !== undefined ? toList(fields.attachmentIds) : undefined,
			}),
			itemIndex: i,
		});
		return { variantId: decodeURIComponent(variantId), updated: true, message: response.message };
	}

	throw new NodeOperationError(this.getNode(), `The operation "${operation}" is not supported`, { itemIndex: i });
}

export async function executeSubsequence(
	this: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IDataObject | IDataObject[]> {
	if (operation === 'getSettings') {
		const subsequenceId = encodeURIComponent(this.getNodeParameter('subsequenceId', i) as string);
		return payloadOf(
			await apiRequest(this, {
				method: 'GET',
				path: `/sequences/subsequence/${subsequenceId}/settings`,
				itemIndex: i,
			}),
		);
	}

	const sequenceId = getId(this, 'sequenceId', i);

	if (operation === 'getAll') {
		const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
		const payload = payloadOf(
			await apiRequest(this, {
				method: 'GET',
				path: `/sequences/${sequenceId}/subsequences`,
				qs: compact({ progress: toList(filters.progress), search: filters.search }),
				itemIndex: i,
			}),
		) as IDataObject;
		return (payload.sequences ?? []) as IDataObject[];
	}

	if (operation === 'create') {
		const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
		const conditions = readConditions(this.getNodeParameter('conditionsUi', i, {}) as IDataObject);
		if (!conditions.length) {
			throw new NodeOperationError(this.getNode(), 'Add at least one condition', {
				itemIndex: i,
				description: 'A subsequence starts only when its conditions match.',
			});
		}
		return payloadOf(
			await apiRequest(this, {
				method: 'POST',
				path: `/sequences/${sequenceId}/subsequence`,
				body: compact({
					title: this.getNodeParameter('title', i) as string,
					conditions,
					scheduleId: extra.scheduleId,
					firstStepRelativeDays: extra.firstStepRelativeDays,
				}),
				itemIndex: i,
			}),
		);
	}

	if (operation === 'update') {
		const subsequenceId = encodeURIComponent(this.getNodeParameter('subsequenceId', i) as string);
		const fields = this.getNodeParameter('updateFields', i, {}) as IDataObject;
		const replace = this.getNodeParameter('replaceConditions', i, false) as boolean;
		const conditions = replace
			? readConditions(this.getNodeParameter('newConditionsUi', i, {}) as IDataObject)
			: undefined;
		const response = await apiRequest(this, {
			method: 'PATCH',
			path: `/sequences/${sequenceId}/subsequence/${subsequenceId}`,
			body: compact({
				scheduleId: fields.scheduleId,
				firstStepRelativeDays: fields.firstStepRelativeDays,
				isPrioritised: fields.isPrioritised,
				conditions,
			}),
			itemIndex: i,
		});
		return payloadOf(response);
	}

	throw new NodeOperationError(this.getNode(), `The operation "${operation}" is not supported`, { itemIndex: i });
}
