import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

type Show = { resource: string[]; operation: string[] };

export const show = (resource: string, operation: string | string[]): Show => ({
	resource: [resource],
	operation: Array.isArray(operation) ? operation : [operation],
});

/** Sequence picker: choose from a searchable list, or paste an ID. */
export function sequenceLocator(
	when: Show,
	description = 'The sequence to use',
	name = 'sequenceId',
): INodeProperties {
	return {
		displayName: 'Sequence',
		name,
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required: true,
		description,
		displayOptions: { show: when },
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				typeOptions: { searchListMethod: 'searchSequences', searchable: true },
			},
			{
				displayName: 'ID',
				name: 'id',
				type: 'string',
				placeholder: 'e.g. Xq7MkR2PdN',
			},
		],
	};
}

/** Step dropdown that depends on the chosen sequence. */
export function stepSelect(when: Show, name = 'stepId'): INodeProperties {
	return {
		displayName: 'Step Name or ID',
		name,
		type: 'options',
		required: true,
		default: '',
		typeOptions: { loadOptionsMethod: 'getSteps', loadOptionsDependsOn: ['sequenceId.value'] },
		description:
			'The sequence step. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: { show: when },
	};
}

export function returnAllAndLimit(when: Show, maxLimit = 1000): INodeProperties[] {
	return [
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			default: false,
			description: 'Whether to return all results or only up to a given limit',
			displayOptions: { show: when },
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			default: 50,
			typeOptions: { minValue: 1, maxValue: maxLimit },
			description: 'Max number of results to return',
			displayOptions: { show: { ...when, returnAll: [false] } },
		},
	];
}

export function simplifyToggle(when: Show): INodeProperties {
	return {
		displayName: 'Simplify',
		name: 'simplify',
		type: 'boolean',
		default: true,
		description: 'Whether to return a simplified version of the response instead of the raw data',
		displayOptions: { show: when },
	};
}

export function waitFields(when: Show, what: string): INodeProperties[] {
	return [
		{
			displayName: 'Wait Until Finished',
			name: 'waitForCompletion',
			type: 'boolean',
			default: true,
			description: `Whether to keep checking until Saleshandy has finished the ${what}, instead of returning the job ID straight away`,
			displayOptions: { show: when },
		},
		{
			displayName: 'Max Wait (Seconds)',
			name: 'maxWaitSeconds',
			type: 'number',
			default: 120,
			typeOptions: { minValue: 5, maxValue: 900 },
			description: 'How long to keep checking before returning the job ID with "finished: false"',
			displayOptions: { show: { ...when, waitForCompletion: [true] } },
		},
	];
}

/** A short notice shown above risky operations. */
export function notice(when: Show, text: string, name = 'liveNotice'): INodeProperties {
	return {
		displayName: text,
		name,
		type: 'notice',
		default: '',
		displayOptions: { show: when },
	};
}

/** Reads a resource locator (or plain string) parameter as its ID. */
export function getId(ctx: IExecuteFunctions, name: string, i: number): string {
	const value = ctx.getNodeParameter(name, i, '', { extractValue: true }) as string;
	const id = String(value ?? '').trim();
	if (!id) {
		throw new NodeOperationError(ctx.getNode(), `The '${name}' parameter is empty`, {
			itemIndex: i,
			description: 'Choose a value from the list or enter an ID.',
		});
	}
	return encodeURIComponent(id);
}

/** Accepts "a, b" text, a newline list or an array (from an expression) and returns clean strings. */
export function toList(value: unknown): string[] {
	if (value === undefined || value === null || value === '') return [];
	if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
	return String(value)
		.split(/[\n,]/)
		.map((v) => v.trim())
		.filter(Boolean);
}

/** Drops keys whose value is undefined, null, '' or an empty array. */
export function compact<T extends IDataObject>(obj: T): IDataObject {
	const out: IDataObject = {};
	for (const [key, value] of Object.entries(obj)) {
		if (value === undefined || value === null || value === '') continue;
		if (Array.isArray(value) && value.length === 0) continue;
		out[key] = value;
	}
	return out;
}

/** Parses a JSON parameter that may already be an object (when set by an expression). */
export function parseJson(ctx: IExecuteFunctions, value: unknown, label: string, i: number): unknown {
	if (typeof value !== 'string') return value;
	if (value.trim() === '') return undefined;
	try {
		return JSON.parse(value);
	} catch {
		throw new NodeOperationError(ctx.getNode(), `'${label}' is not valid JSON`, {
			itemIndex: i,
			description: 'Check for missing quotes, commas or brackets.',
		});
	}
}

/** Saleshandy wraps most answers as { message, payload }. */
export function payloadOf(response: IDataObject): IDataObject | IDataObject[] {
	const payload = response.payload;
	if (Array.isArray(payload)) return payload as IDataObject[];
	if (payload && typeof payload === 'object') return payload as IDataObject;
	return response;
}

export const STEP_TYPES = [
	{ name: 'Call: Demo', value: 'CallDemo', code: 12 },
	{ name: 'Call: Follow-Up', value: 'CallFollowUp', code: 13 },
	{ name: 'Call: Introduction', value: 'CallIntroduction', code: 11 },
	{ name: 'Call: Other', value: 'CallOther', code: 15 },
	{ name: 'Call: Reminder', value: 'CallReminder', code: 14 },
	{ name: 'Custom Task', value: 'Custom', code: 9 },
	{ name: 'Email', value: 'Email', code: 1 },
	{ name: 'LinkedIn: Connection Request', value: 'LinkedInConnectionRequest', code: 2 },
	{ name: 'LinkedIn: InMail', value: 'LinkedInInMail', code: 4 },
	{ name: 'LinkedIn: Message', value: 'LinkedInMessage', code: 3 },
	{ name: 'LinkedIn: Post Interaction', value: 'LinkedInPostInteration', code: 6 },
	{ name: 'LinkedIn: View Profile', value: 'LinkedInViewProfile', code: 5 },
	{ name: 'WhatsApp: Message', value: 'WhatsappMessage', code: 16 },
	{ name: 'WhatsApp: Voice Call', value: 'WhatsappVoiceCall', code: 18 },
	{ name: 'WhatsApp: Voice Message', value: 'WhatsappVoiceMessage', code: 17 },
];

export function stepTypeLabel(code: unknown): string {
	return STEP_TYPES.find((t) => t.code === Number(code))?.name ?? `Type ${String(code)}`;
}

/** Saleshandy's live API takes numbers here, not the names in its spec. */
export const PRIORITY_OPTIONS = [
	{ name: 'High', value: 2 },
	{ name: 'Low', value: 4 },
	{ name: 'Normal', value: 3 },
	{ name: 'Urgent', value: 1 },
];

/** The live API takes the numeric channel code (1 = Email), not the names in its spec. */
export function stepTypeCode(value: string): number {
	return STEP_TYPES.find((t) => t.value === value)?.code ?? 1;
}

export const CALL_OUTCOMES = [
	'Callback Later',
	'Followup',
	'Interested',
	'Left Voicemail',
	'No Answer',
	'Not In Service',
	'Not Interested',
	'Wrong Number',
].map((o) => ({ name: o === 'Followup' ? 'Follow-Up' : o, value: o }));

/** Keeps n8n's own errors as they are (they carry the HTTP details) and wraps anything else. */
export function asNodeError(
	ctx: IExecuteFunctions,
	error: unknown,
	itemIndex?: number,
): NodeApiError | NodeOperationError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) return error;
	return new NodeOperationError(ctx.getNode(), error as Error, { itemIndex });
}
