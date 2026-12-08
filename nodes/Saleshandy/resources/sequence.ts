import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import {
	asNodeError,
	compact,
	getId,
	payloadOf,
	returnAllAndLimit,
	sequenceLocator,
	show,
	toList,
} from '../shared/common';
import { apiRequest, paginate } from '../shared/transport';

const R = 'sequence';

const SETTING_CODES = [
	{ name: 'BCC Addresses (7)', value: 7, description: 'JSON array as text, e.g. ["bcc@example.com"]; "[]" for none' },
	{ name: 'CC Addresses (8)', value: 8, description: 'JSON array as text, e.g. ["cc@example.com"]; "[]" for none' },
	{ name: 'Email Risky Prospects (6)', value: 6, description: '"1" = send to risky prospects, "0" = skip them' },
	{ name: 'ESP Matching (11)', value: 11, description: "Match the sender's email provider to the recipient's. \"1\" = on, \"0\" = off." },
	{ name: 'First Step Text-Only (12)', value: 12, description: '"1" = send only the first email as plain text, "0" = off' },
	{ name: 'Prioritise Subsequence Emails (14)', value: 14, description: 'Parent sequences only. "1" = subsequences send with 3× weight, "0" = normal.' },
	{ name: 'Stop on Reply (3)', value: 3, description: '"1" = mark the prospect finished when they reply, "0" = keep going' },
	{ name: 'Text-Only Email (9)', value: 9, description: '"0" = off, "1" = remove styling automatically, "2" = send all emails as text only' },
	{ name: 'Track Link Clicks (4)', value: 4, description: '"1" = on, "0" = off' },
	{ name: 'Track Opens (5)', value: 5, description: '"1" = on, "0" = off' },
	{ name: 'Unsubscribe Header (13)', value: 13, description: 'Add a List-Unsubscribe email header. "1" = on, "0" = off.' },
	{ name: 'Unsubscribe Link (1)', value: 1, description: 'Empty to switch off, or one of the three snippets Saleshandy accepts word for word' },
	{ name: 'Unsubscribe Text (2)', value: 2, description: 'Plain text for the email footer, or empty to switch off' },
];

export const sequenceOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: [R] } },
	options: [
		{ name: 'Add Sending Accounts', value: 'addEmailAccounts', description: 'Add email accounts that send for a sequence', action: 'Add sending accounts to a sequence' },
		{ name: 'Change Schedule', value: 'updateSchedule', description: 'Assign a different sending schedule to a sequence', action: 'Change the schedule of a sequence' },
		{ name: 'Create', value: 'create', description: 'Create a new sequence. It starts paused unless you turn off Start Paused.', action: 'Create a sequence' },
		{ name: 'Get Many', value: 'getAll', description: 'Retrieve a list of sequences with their steps', action: 'Get many sequences' },
		{ name: 'Get Sending Accounts', value: 'getEmailAccounts', description: 'List the email accounts that send for a sequence', action: 'Get sending accounts of a sequence' },
		{ name: 'Get Settings', value: 'getSettings', description: 'Retrieve tracking, unsubscribe and other settings of a sequence', action: 'Get settings of a sequence' },
		{ name: 'Pause', value: 'pause', description: 'Stop sending to every prospect in a sequence. This changes live sending.', action: 'Pause a sequence' },
		{ name: 'Remove Sending Accounts', value: 'removeEmailAccounts', description: 'Remove email accounts from a sequence', action: 'Remove sending accounts from a sequence' },
		{ name: 'Resume', value: 'resume', description: 'Start sending again to every prospect in a paused sequence. This changes live sending.', action: 'Resume a sequence' },
		{ name: 'Send Test Email', value: 'sendTestEmail', description: 'Send a test email from one of the sequence accounts', action: 'Send a test email for a sequence' },
		{ name: 'Set Sending Priority', value: 'updatePriority', description: 'Choose whether follow-ups or new prospects go first', action: 'Set sending priority of a sequence' },
		{ name: 'Update Settings', value: 'updateSettings', description: 'Change tracking, unsubscribe and other settings of a sequence', action: 'Update settings of a sequence' },
		{ name: 'Verify Prospect Emails', value: 'verifyProspects', description: 'Start email verification for the prospects in a sequence. Uses your Saleshandy email-verification credits.', action: 'Verify prospect emails in a sequence' },
	],
	default: 'getAll',
};

export const sequenceFields: INodeProperties[] = [
	sequenceLocator(
		show(R, [
			'addEmailAccounts',
			'getEmailAccounts',
			'getSettings',
			'pause',
			'removeEmailAccounts',
			'resume',
			'sendTestEmail',
			'updatePriority',
			'updateSchedule',
			'updateSettings',
			'verifyProspects',
		]),
	),

	// Create
	{
		displayName: 'Title',
		name: 'title',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Q1 outreach to agencies',
		displayOptions: { show: show(R, 'create') },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(R, 'create') },
		options: [
			{
				displayName: 'Sending Account Names or IDs',
				name: 'emailAccountIds',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getEmailAccounts' },
				default: [],
				description:
					'Email accounts that send for this sequence. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Schedule Name or ID',
				name: 'scheduleId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getSchedules' },
				default: '',
				description:
					'Sending schedule for this sequence. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Start Paused',
				name: 'startPaused',
				type: 'boolean',
				default: true,
				description:
					'Whether to pause the new sequence straight away. The node pauses it when this is left out. Saleshandy creates sequences active, so prospects added later would start receiving emails.',
			},
		],
	},

	// Get many
	...returnAllAndLimit(show(R, 'getAll')),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(R, 'getAll') },
		options: [
			{
				displayName: 'Client Names or IDs',
				name: 'clientIds',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getClients' },
				default: [],
				description:
					'Only sequences assigned to these agency clients. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Title Contains',
				name: 'sequenceName',
				type: 'string',
				default: '',
				placeholder: 'e.g. agencies',
			},
		],
	},
	{
		displayName: 'Sort',
		name: 'sort',
		type: 'collection',
		placeholder: 'Add Sort Rule',
		default: {},
		displayOptions: { show: show(R, 'getAll') },
		options: [
			{
				displayName: 'Sort By',
				name: 'sortBy',
				type: 'options',
				default: 'sequence.createdAt',
				options: [
					{ name: 'Created Date', value: 'sequence.createdAt' },
					{ name: 'Title', value: 'sequence.title' },
				],
			},
			{
				displayName: 'Order',
				name: 'sort',
				type: 'options',
				default: 'DESC',
				options: [
					{ name: 'Ascending', value: 'ASC' },
					{ name: 'Descending', value: 'DESC' },
				],
			},
		],
	},

	// Add / remove sending accounts
	{
		displayName: 'Sending Account Names or IDs',
		name: 'emailAccountIds',
		type: 'multiOptions',
		required: true,
		typeOptions: { loadOptionsMethod: 'getEmailAccounts' },
		default: [],
		description:
			'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: show(R, ['addEmailAccounts', 'removeEmailAccounts']) },
	},

	// Send test email
	{
		displayName: 'To',
		name: 'to',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. nathan@example.com',
		description: 'One or more addresses, separated by commas',
		displayOptions: { show: show(R, 'sendTestEmail') },
	},
	{
		displayName: 'From Account Name or ID',
		name: 'fromEmailAccountId',
		type: 'options',
		required: true,
		typeOptions: { loadOptionsMethod: 'getEmailAccounts' },
		default: '',
		description:
			'Must be one of the sequence\'s sending accounts. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: { show: show(R, 'sendTestEmail') },
	},
	{
		displayName: 'Subject',
		name: 'subject',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: show(R, 'sendTestEmail') },
	},
	{
		displayName: 'Content (HTML)',
		name: 'content',
		type: 'string',
		required: true,
		typeOptions: { rows: 5 },
		default: '',
		displayOptions: { show: show(R, 'sendTestEmail') },
	},
	{
		displayName: 'Additional Fields',
		name: 'testEmailFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(R, 'sendTestEmail') },
		options: [
			{
				displayName: 'Preview Text',
				name: 'preheader',
				type: 'string',
				default: '',
				description: 'The short text shown after the subject in the inbox',
			},
		],
	},

	// Priority
	{
		displayName: 'Sending Priority',
		name: 'priorityDistributionId',
		type: 'options',
		required: true,
		default: 3,
		options: [
			{ name: 'Prioritize Both', value: 3 },
			{ name: 'Prioritize Follow-Ups', value: 1 },
			{ name: 'Prioritize New Prospects', value: 2 },
			{ name: 'Prioritize New Prospects Aggressively', value: 4 },
		],
		displayOptions: { show: show(R, 'updatePriority') },
	},

	// Schedule
	{
		displayName: 'Schedule Name or ID',
		name: 'scheduleId',
		type: 'options',
		required: true,
		typeOptions: { loadOptionsMethod: 'getSchedules' },
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: show(R, 'updateSchedule') },
	},

	// Settings
	{
		displayName: 'Settings',
		name: 'settingsUi',
		type: 'fixedCollection',
		placeholder: 'Add Setting',
		typeOptions: { multipleValues: true },
		default: {},
		displayOptions: { show: show(R, 'updateSettings') },
		options: [
			{
				displayName: 'Setting',
				name: 'setting',
				values: [
					{
						displayName: 'Setting',
						name: 'code',
						type: 'options',
						default: 3,
						options: SETTING_CODES,
					},
					{
						displayName: 'Value',
						name: 'value',
						type: 'string',
						default: '',
						description: 'Text value as Saleshandy expects it, e.g. "1" for on and "0" for off',
					},
				],
			},
		],
	},
];

/** The message Saleshandy put in an error response, or the error's own message. */
function apiMessage(error: NodeApiError): string {
	const body = error.errorResponse as IDataObject | undefined;
	return String(body?.message ?? error.message ?? '');
}

export async function executeSequence(
	this: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IDataObject | IDataObject[]> {
	if (operation === 'getAll') {
		const returnAll = this.getNodeParameter('returnAll', i) as boolean;
		const limit = returnAll ? undefined : (this.getNodeParameter('limit', i) as number);
		const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
		const sort = this.getNodeParameter('sort', i, {}) as IDataObject;
		return await paginate(
			this,
			{
				method: 'GET',
				path: '/sequences',
				qs: compact({
					sequenceName: filters.sequenceName,
					clientIds: toList(filters.clientIds).join(',') || undefined,
					sort: sort.sort ?? 'DESC',
					sortBy: sort.sortBy ?? 'sequence.createdAt',
				}),
				location: 'qs',
				pageKey: 'page',
				sizeKey: 'pageSize',
				pageSize: limit ? Math.min(Math.max(limit, 10), 1000) : 200,
				itemsPath: 'payload',
				itemIndex: i,
			},
			limit,
		);
	}

	if (operation === 'create') {
		const title = this.getNodeParameter('title', i) as string;
		const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
		const response = await apiRequest(this, {
			method: 'POST',
			path: '/sequences',
			body: compact({
				title,
				emailAccountIds: toList(extra.emailAccountIds),
				scheduleId: extra.scheduleId,
			}),
			itemIndex: i,
		});
		const created = payloadOf(response) as IDataObject;
		// Pause unless the user added Start Paused and switched it off.
		const startPaused = extra.startPaused !== false;
		if (startPaused && created.sequenceId) {
			await apiRequest(this, {
				method: 'POST',
				path: '/sequences/status',
				body: { sequenceIds: [String(created.sequenceId)], status: 'pause' },
				itemIndex: i,
			});
		}
		return { ...created, status: startPaused ? 'paused' : 'active' };
	}

	const sequenceId = getId(this, 'sequenceId', i);
	const base = `/sequences/${sequenceId}`;

	switch (operation) {
		case 'pause':
		case 'resume': {
			const response = await apiRequest(this, {
				method: 'POST',
				path: '/sequences/status',
				body: { sequenceIds: [decodeURIComponent(sequenceId)], status: operation },
				itemIndex: i,
			});
			return { sequenceId: decodeURIComponent(sequenceId), status: operation === 'pause' ? 'paused' : 'resumed', ...(payloadOf(response) as IDataObject) };
		}
		case 'getSettings':
			return payloadOf(await apiRequest(this, { method: 'GET', path: `${base}/settings`, itemIndex: i }));
		case 'updateSettings': {
			const ui = this.getNodeParameter('settingsUi', i, {}) as IDataObject;
			const settings = ((ui.setting ?? []) as IDataObject[]).map((s) => ({
				code: Number(s.code),
				value: String(s.value ?? ''),
			}));
			const response = await apiRequest(this, {
				method: 'PATCH',
				path: `${base}/settings`,
				body: { settings },
				itemIndex: i,
			});
			return { sequenceId: decodeURIComponent(sequenceId), updated: settings.length, ...(payloadOf(response) as IDataObject) };
		}
		case 'updateSchedule': {
			const scheduleId = this.getNodeParameter('scheduleId', i) as string;
			const response = await apiRequest(this, {
				method: 'PATCH',
				path: `${base}/schedule`,
				body: { scheduleId },
				itemIndex: i,
			});
			return { sequenceId: decodeURIComponent(sequenceId), scheduleId, ...(payloadOf(response) as IDataObject) };
		}
		case 'updatePriority': {
			const priorityDistributionId = Number(this.getNodeParameter('priorityDistributionId', i));
			const response = await apiRequest(this, {
				method: 'PATCH',
				path: `${base}/priority-distribution`,
				body: { priorityDistributionId },
				itemIndex: i,
			});
			return { sequenceId: decodeURIComponent(sequenceId), priorityDistributionId, ...(payloadOf(response) as IDataObject) };
		}
		case 'getEmailAccounts': {
			let response: IDataObject;
			try {
				response = await apiRequest(this, { method: 'GET', path: `${base}/email-accounts`, itemIndex: i });
			} catch (error) {
				// Saleshandy answers 400 "Failed to fetch sequence email accounts" when a sequence has no
				// sending accounts (an unknown sequence gets "Sequence not found" instead): return none.
				if (error instanceof NodeApiError && /failed to fetch sequence email accounts/i.test(apiMessage(error))) return [];
				throw asNodeError(this, error, i);
			}
			return ((payloadOf(response) as IDataObject).emailAccount ?? []) as IDataObject[];
		}
		case 'addEmailAccounts':
		case 'removeEmailAccounts': {
			const emailAccountIds = toList(this.getNodeParameter('emailAccountIds', i));
			const response = await apiRequest(this, {
				method: 'POST',
				path: `${base}/email-accounts/${operation === 'addEmailAccounts' ? 'add' : 'remove'}`,
				body: { emailAccountIds },
				itemIndex: i,
			});
			return { sequenceId: decodeURIComponent(sequenceId), emailAccountIds, message: response.message };
		}
		case 'sendTestEmail': {
			const response = await apiRequest(this, {
				method: 'POST',
				path: `${base}/test-email`,
				body: compact({
					to: toList(this.getNodeParameter('to', i)),
					fromEmailAccountId: this.getNodeParameter('fromEmailAccountId', i) as string,
					subject: this.getNodeParameter('subject', i) as string,
					content: this.getNodeParameter('content', i) as string,
					preheader: (this.getNodeParameter('testEmailFields', i, {}) as IDataObject).preheader,
				}),
				itemIndex: i,
			});
			return { sent: true, message: response.message };
		}
		case 'verifyProspects':
			return payloadOf(
				await apiRequest(this, { method: 'POST', path: `${base}/verify-prospects`, itemIndex: i }),
			);
	}
	throw new Error(`Unknown operation "${operation}"`);
}
