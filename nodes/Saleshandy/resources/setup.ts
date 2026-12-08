import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	asNodeError,
	compact,
	parseJson,
	payloadOf,
	returnAllAndLimit,
	show,
	simplifyToggle,
	toList,
	waitFields,
} from '../shared/common';
import { simplifyEmailAccount } from '../shared/simplify';
import { apiRequest, paginate, waitForJob } from '../shared/transport';

const F = 'field';
const A = 'emailAccount';
const SC = 'schedule';
const D = 'doNotContact';
const C = 'client';
const T = 'teamMember';

const op = (resource: string, options: INodeProperties['options'], def: string): INodeProperties => ({
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: [resource] } },
	options,
	default: def,
});

export const setupOperations: INodeProperties[] = [
	op(F, [
		{ name: 'Create', value: 'create', description: 'Create a custom prospect field', action: 'Create a custom field' },
		{ name: 'Get Many', value: 'getAll', description: 'List prospect fields', action: 'Get many fields' },
		{ name: 'Update', value: 'update', description: 'Rename a custom field or change its fallback text', action: 'Update a custom field' },
	], 'getAll'),
	op(A, [
		{ name: 'Get Connection Status', value: 'getConnectStatus', description: 'Check a reconnect started earlier', action: 'Get connection status' },
		{ name: 'Get Many', value: 'getAll', description: 'Retrieve a list of sending email accounts', action: 'Get many email accounts' },
		{ name: 'Reconnect', value: 'reconnect', description: 'Reconnect disconnected SMTP/IMAP email accounts', action: 'Reconnect email accounts' },
		{ name: 'Update Many', value: 'updateMany', description: 'Change sender name, daily limit, signature or ramp-up of accounts. These settings apply to live sending from every chosen account.', action: 'Update many email accounts' },
	], 'getAll'),
	op(SC, [
		{ name: 'Create', value: 'create', description: 'Create a sending schedule', action: 'Create a schedule' },
		{ name: 'Get Many', value: 'getAll', description: 'List sending schedules', action: 'Get many schedules' },
	], 'getAll'),
	op(D, [
		{ name: 'Add Items', value: 'addItems', description: 'Add emails or domains to a do-not-contact list', action: 'Add items to a do not contact list' },
		{ name: 'Get Items', value: 'getItems', description: 'List the emails and domains in a list', action: 'Get items of a do not contact list' },
		{ name: 'Get Many', value: 'getAll', description: 'List do-not-contact lists', action: 'Get many do not contact lists' },
		{ name: 'Search Items', value: 'searchItems', description: 'Find an email or domain across all lists', action: 'Search do not contact items' },
	], 'getAll'),
	op(C, [
		{ name: 'Assign', value: 'assign', description: 'Give a client sequences or email accounts', action: 'Assign resources to a client' },
		{ name: 'Create', value: 'create', description: 'Create an agency client', action: 'Create a client' },
		{ name: 'Get Many', value: 'getAll', description: 'List agency clients', action: 'Get many clients' },
	], 'getAll'),
	op(T, [
		{ name: 'Get Many', value: 'getAll', description: 'List team members and their teams', action: 'Get many team members' },
	], 'getAll'),
];

const DAYS = [
	{ name: 'Sunday', value: 0 },
	{ name: 'Monday', value: 1 },
	{ name: 'Tuesday', value: 2 },
	{ name: 'Wednesday', value: 3 },
	{ name: 'Thursday', value: 4 },
	{ name: 'Friday', value: 5 },
	{ name: 'Saturday', value: 6 },
];

const CURRENCIES = ['AED', 'AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'EUR', 'GBP', 'HKD', 'INR', 'JPY', 'KRW', 'MXN', 'NZD', 'SAR', 'SEK', 'SGD', 'USD', 'ZAR'];

export const setupFields: INodeProperties[] = [
	// ---------- Field ----------
	{
		displayName: 'Options',
		name: 'fieldOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(F, 'getAll') },
		options: [
			{
				displayName: 'Include System Fields',
				name: 'systemFields',
				type: 'boolean',
				default: true,
				description: 'Whether to include built-in fields such as First Name and Email. They are included when this is left out.',
			},
		],
	},
	{
		displayName: 'Label',
		name: 'label',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. LinkedIn URL',
		displayOptions: { show: show(F, 'create') },
	},
	{
		displayName: 'Type',
		name: 'fieldType',
		type: 'options',
		required: true,
		default: 'text',
		options: [
			{ name: 'Currency', value: 'currency' },
			{ name: 'Date', value: 'date' },
			{ name: 'Dropdown', value: 'dropdown' },
			{ name: 'Long Text', value: 'long-text' },
			{ name: 'Number', value: 'number' },
			{ name: 'Text', value: 'text' },
		],
		displayOptions: { show: show(F, 'create') },
	},
	{
		displayName: 'Dropdown Choices',
		name: 'dropdownOptions',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Free, Growth, Enterprise',
		description: 'Up to 50 choices, separated by commas',
		displayOptions: { show: { ...show(F, 'create'), fieldType: ['dropdown'] } },
	},
	{
		displayName: 'Currency',
		name: 'currencyCode',
		type: 'options',
		required: true,
		default: 'USD',
		options: CURRENCIES.map((c) => ({ name: c, value: c })),
		displayOptions: { show: { ...show(F, 'create'), fieldType: ['currency'] } },
	},
	{
		displayName: 'Custom Field Name or ID',
		name: 'fieldId',
		type: 'options',
		required: true,
		typeOptions: { loadOptionsMethod: 'getCustomFieldIds' },
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: show(F, 'update') },
	},
	{
		displayName: 'Fields',
		name: 'fieldOptions',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(F, ['create', 'update']) },
		options: [
			{
				displayName: 'Fallback Text',
				name: 'fallbackText',
				type: 'string',
				default: '',
				description: 'Shown in emails when a prospect has no value for this field',
			},
			{
				displayName: 'New Label',
				name: 'newLabel',
				type: 'string',
				default: '',
				description: 'Update only. The new display name.',
			},
			{
				displayName: 'Tags',
				name: 'tags',
				type: 'string',
				default: '',
				description: 'Tags for finding this field later, separated by commas. On update this replaces all tags.',
			},
		],
	},

	// ---------- Email account ----------
	...returnAllAndLimit(show(A, 'getAll')),
	{
		displayName: 'Filters',
		name: 'accountFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(A, 'getAll') },
		options: [
			{ displayName: 'Search', name: 'search', type: 'string', default: '', description: 'Matches email or sender name' },
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				default: 1,
				options: [
					{ name: 'Active', value: 1 },
					{ name: 'Inactive', value: 0 },
					{ name: 'Suspended', value: 2 },
				],
			},
			{
				displayName: 'Sort By',
				name: 'sortByKey',
				type: 'options',
				default: 'created-date',
				options: [
					{ name: 'Client Name', value: 'clientFirstName' },
					{ name: 'Created Date', value: 'created-date' },
					{ name: 'Health Score', value: 'health-score' },
					{ name: 'Remaining Quota', value: 'remaining-quota' },
				],
			},
		],
	},
	simplifyToggle(show(A, 'getAll')),
	{
		displayName: 'Email Account Names or IDs',
		name: 'emailAccountIds',
		type: 'multiOptions',
		required: true,
		typeOptions: { loadOptionsMethod: 'getEmailAccounts' },
		default: [],
		description:
			'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: show(A, ['reconnect', 'updateMany']) },
	},
	...waitFields(show(A, 'reconnect'), 'reconnection'),
	{
		displayName: 'Connection Request ID',
		name: 'requestId',
		type: 'string',
		required: true,
		default: '',
		description: 'The requestId returned by Reconnect',
		displayOptions: { show: show(A, 'getConnectStatus') },
	},
	{
		displayName: 'Sender First Name',
		name: 'senderFirstName',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Nathan',
		displayOptions: { show: show(A, 'updateMany') },
	},
	{
		displayName: 'Sender Last Name',
		name: 'senderLastName',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Smith',
		description:
			'Required because Saleshandy clears the last name when it is left out. Both names apply to every chosen account.',
		displayOptions: { show: show(A, 'updateMany') },
	},
	{
		displayName: 'Additional Fields',
		name: 'accountFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(A, 'updateMany') },
		options: [
			{ displayName: 'BCC', name: 'bcc', type: 'string', default: '', description: 'Addresses, separated by commas' },
			{ displayName: 'Daily Sending Limit', name: 'dailyQuota', type: 'number', typeOptions: { minValue: 1 }, default: 50 },
			{ displayName: 'Max Gap Between Emails (Seconds)', name: 'sendingIntervalMax', type: 'number', default: 300 },
			{ displayName: 'Min Gap Between Emails (Seconds)', name: 'sendingIntervalMin', type: 'number', default: 120 },
			{ displayName: 'Ramp-Up Daily Increase (%)', name: 'rampUpPercent', type: 'number', default: 10 },
			{ displayName: 'Ramp-Up Starting Limit', name: 'rampUpInitialSendingLimit', type: 'number', default: 10 },
			{ displayName: 'Signature (HTML)', name: 'signatureHtml', type: 'string', typeOptions: { rows: 4 }, default: '' },
		],
	},

	// ---------- Schedule ----------
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. India office hours',
		displayOptions: { show: show(SC, 'create') },
	},
	{
		displayName: 'Time Zone',
		name: 'timezone',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Asia/Kolkata',
		description: 'An IANA time zone name, such as America/New_York or Europe/London',
		displayOptions: { show: show(SC, 'create') },
	},
	{
		displayName: 'Sending Days',
		name: 'days',
		required: true,
		type: 'multiOptions',
		default: [1, 2, 3, 4, 5],
		options: DAYS,
		displayOptions: { show: show(SC, 'create') },
	},
	{
		displayName: 'Start Time',
		name: 'startTime',
		required: true,
		type: 'string',
		default: '09:00',
		placeholder: 'e.g. 09:00',
		description: '24-hour time, HH:MM',
		displayOptions: { show: show(SC, 'create') },
	},
	{
		displayName: 'End Time',
		name: 'endTime',
		required: true,
		type: 'string',
		default: '18:00',
		placeholder: 'e.g. 18:00',
		description: '24-hour time, HH:MM',
		displayOptions: { show: show(SC, 'create') },
	},
	{
		displayName: 'Options',
		name: 'scheduleOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(SC, 'create') },
		options: [
			{
				displayName: 'Make Default',
				name: 'isDefault',
				type: 'boolean',
				default: false,
				description: 'Whether new sequences use this schedule by default',
			},
			{
				displayName: 'Time Slots (JSON)',
				name: 'timeSlotsJson',
				type: 'json',
				default: '',
				description:
					'Replaces the days and times above. Seven entries, Sunday (0) to Saturday (6), each { "day": 1, "slots": [{ "start": { "hour": 9, "minute": 0 }, "end": { "hour": 13, "minute": 0 } }] }.',
			},
		],
	},

	// ---------- Do-not-contact ----------
	...returnAllAndLimit(show(D, ['getAll', 'getItems', 'searchItems'])),
	{
		displayName: 'Do-Not-Contact List Name or ID',
		name: 'dncListId',
		type: 'options',
		required: true,
		typeOptions: { loadOptionsMethod: 'getDncLists' },
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: show(D, ['addItems', 'getItems']) },
	},
	{
		displayName: 'Items',
		name: 'items',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. nathan@example.com, example.org',
		description: 'Emails or domains, separated by commas',
		displayOptions: { show: show(D, 'addItems') },
	},
	{
		displayName: 'Email or Domain',
		name: 'itemSearch',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. example.com',
		description: 'The email address or domain to look for across all lists',
		displayOptions: { show: show(D, 'searchItems') },
	},
	{
		displayName: 'Filters',
		name: 'dncListFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(D, 'getAll') },
		options: [
			{
				displayName: 'List Name Contains',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. competitors',
			},
		],
	},
	{
		displayName: 'Filters',
		name: 'dncItemFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(D, ['getItems', 'searchItems']) },
		options: [
			{
				displayName: 'Item Type',
				name: 'itemType',
				type: 'options',
				default: 'all',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Domain', value: 'domain' },
					{ name: 'Email', value: 'email' },
				],
			},
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. example.com',
				description: 'Only items containing this text',
				displayOptions: { show: { '/operation': ['getItems'] } },
			},
		],
	},

	// ---------- Client ----------
	...returnAllAndLimit(show(C, 'getAll')),
	{
		displayName: 'Filters',
		name: 'clientFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(C, 'getAll') },
		options: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. Acme',
				description: 'Matches name, email or company',
			},
		],
	},
	{ displayName: 'First Name', name: 'firstName', type: 'string', required: true, default: '', placeholder: 'e.g. Nathan', displayOptions: { show: show(C, 'create') } },
	{ displayName: 'Last Name', name: 'lastName', type: 'string', required: true, default: '', placeholder: 'e.g. Smith', displayOptions: { show: show(C, 'create') } },
	{ displayName: 'Email', name: 'email', type: 'string', required: true, default: '', placeholder: 'e.g. nathan@example.com', displayOptions: { show: show(C, 'create') } },
	{ displayName: 'Company Name', name: 'companyName', type: 'string', required: true, default: '', displayOptions: { show: show(C, 'create') } },
	{
		displayName: 'Access',
		name: 'permission',
		type: 'options',
		default: '2',
		options: [
			{ name: 'Full Access', value: '1' },
			{ name: 'Limited Access', value: '2' },
		],
		displayOptions: { show: show(C, 'create') },
	},
	{
		displayName: 'Assign',
		name: 'resourceType',
		type: 'options',
		default: 'sequence',
		options: [
			{ name: 'Email Accounts', value: 'emailAccount' },
			{ name: 'Sequences', value: 'sequence' },
		],
		displayOptions: { show: show(C, 'assign') },
	},
	{
		displayName: 'IDs',
		name: 'resourceIds',
		type: 'string',
		required: true,
		default: '',
		description: 'Sequence or email account IDs, separated by commas',
		displayOptions: { show: show(C, 'assign') },
	},
	{
		displayName: 'Client Name or ID',
		name: 'clientId',
		type: 'options',
		required: true,
		typeOptions: { loadOptionsMethod: 'getClients' },
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: show(C, 'assign') },
	},
];

function hhmm(ctx: IExecuteFunctions, value: string, label: string, i: number) {
	const m = /^(\d{1,2}):(\d{2})$/.exec(String(value).trim());
	if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
		throw new NodeOperationError(ctx.getNode(), `'${label}' must look like 09:30`, { itemIndex: i });
	}
	return { hour: Number(m[1]), minute: Number(m[2]) };
}

export async function executeSetup(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	i: number,
): Promise<IDataObject | IDataObject[]> {
	const key = `${resource}:${operation}`;
	const returnAll = () => this.getNodeParameter('returnAll', i) as boolean;
	const limitOf = () => (returnAll() ? undefined : (this.getNodeParameter('limit', i) as number));

	switch (key) {
		// ----- Field -----
		case 'field:getAll': {
			const systemFields = (this.getNodeParameter('fieldOptions', i, {}) as IDataObject).systemFields !== false;
			const response = await apiRequest(this, {
				method: 'GET',
				path: '/fields',
				qs: { systemFields: 'true' },
				itemIndex: i,
			});
			const list = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
			// Saleshandy ignores systemFields=false, so filter here: built-in fields carry a mapping name.
			return systemFields ? list : list.filter((f) => !f.mappingDefaultField);
		}
		case 'field:create': {
			const fieldType = this.getNodeParameter('fieldType', i) as string;
			const extra = this.getNodeParameter('fieldOptions', i, {}) as IDataObject;
			let metadata: IDataObject | undefined;
			if (fieldType === 'dropdown') metadata = { options: toList(this.getNodeParameter('dropdownOptions', i)) };
			if (fieldType === 'currency') metadata = { currencyCode: this.getNodeParameter('currencyCode', i) as string };
			return payloadOf(
				await apiRequest(this, {
					method: 'POST',
					path: '/fields',
					body: compact({
						label: this.getNodeParameter('label', i) as string,
						fieldType,
						fallbackText: extra.fallbackText,
						metadata,
						tags: toList(extra.tags),
					}),
					itemIndex: i,
				}),
			);
		}
		case 'field:update': {
			const fieldId = encodeURIComponent(this.getNodeParameter('fieldId', i) as string);
			const extra = this.getNodeParameter('fieldOptions', i, {}) as IDataObject;
			const response = await apiRequest(this, {
				method: 'PATCH',
				path: `/fields/${fieldId}`,
				body: compact({
					label: extra.newLabel,
					fallbackText: extra.fallbackText,
					tags: extra.tags !== undefined ? toList(extra.tags) : undefined,
				}),
				itemIndex: i,
			});
			return { fieldId: decodeURIComponent(fieldId), updated: true, message: response.message };
		}

		// ----- Email account -----
		case 'emailAccount:getAll': {
			const f = this.getNodeParameter('accountFilters', i, {}) as IDataObject;
			const simplify = this.getNodeParameter('simplify', i, true) as boolean;
			const list = await paginate(
				this,
				{
					method: 'POST',
					path: '/email-accounts',
					body: compact({ search: f.search, status: f.status, sortByKey: f.sortByKey }),
					location: 'body',
					pageKey: 'page',
					sizeKey: 'pageSize',
					pageSize: 100,
					itemsPath: 'payload.emails',
					itemIndex: i,
				},
				limitOf(),
			);
			return simplify ? list.map(simplifyEmailAccount) : list;
		}
		case 'emailAccount:reconnect': {
			const emailAccountIds = toList(this.getNodeParameter('emailAccountIds', i));
			let response: IDataObject;
			try {
				response = await apiRequest(this, {
					method: 'POST',
					path: '/email-accounts/reconnect',
					body: { emailAccountIds },
					itemIndex: i,
				});
			} catch (error) {
				if (/not found/i.test((error as Error).message)) {
					// Live API: Google and Microsoft (OAuth) mailboxes answer "Email Account not found".
					throw new NodeOperationError(this.getNode(), 'Saleshandy could not reconnect this mailbox', {
						itemIndex: i,
						description:
							"Saleshandy's API reconnects only mailboxes connected by SMTP/IMAP. Reconnect Google and Microsoft mailboxes in Saleshandy → Email Accounts.",
					});
				}
				throw asNodeError(this, error, i);
			}
			const requestId = String((payloadOf(response) as IDataObject).requestId ?? '');
			const result: IDataObject = { requestId, accounts: emailAccountIds.length };
			if (this.getNodeParameter('waitForCompletion', i, true) && requestId) {
				const job = await waitForJob(
					this,
					`/email-accounts/connect/status/${encodeURIComponent(requestId)}`,
					this.getNodeParameter('maxWaitSeconds', i, 120) as number,
					i,
				);
				Object.assign(result, { finished: job.finished, waitedSeconds: job.waitedSeconds, report: job.status.reportURL ?? null });
			}
			return result;
		}
		case 'emailAccount:getConnectStatus': {
			const requestId = encodeURIComponent(this.getNodeParameter('requestId', i) as string);
			return payloadOf(
				await apiRequest(this, { method: 'GET', path: `/email-accounts/connect/status/${requestId}`, itemIndex: i }),
			);
		}
		case 'emailAccount:updateMany': {
			const extra = this.getNodeParameter('accountFields', i, {}) as IDataObject;
			const response = await apiRequest(this, {
				method: 'POST',
				path: '/email-accounts/bulk-update',
				body: compact({
					emailAccountIds: toList(this.getNodeParameter('emailAccountIds', i)),
					senderFirstName: this.getNodeParameter('senderFirstName', i) as string,
					senderLastName: this.getNodeParameter('senderLastName', i) as string,
					...extra,
				}),
				itemIndex: i,
			});
			return { updated: true, ...(payloadOf(response) as IDataObject) };
		}

		// ----- Schedule -----
		case 'schedule:getAll': {
			const response = await apiRequest(this, { method: 'GET', path: '/schedules', itemIndex: i });
			const list = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
			return list.map((s) => {
				if (typeof s.timeSlots !== 'string') return s;
				try {
					return { ...s, timeSlots: JSON.parse(s.timeSlots) as IDataObject[] };
				} catch {
					return s;
				}
			});
		}
		case 'schedule:create': {
			const options = this.getNodeParameter('scheduleOptions', i, {}) as IDataObject;
			let timeSlots = parseJson(this, options.timeSlotsJson, 'Time Slots (JSON)', i) as IDataObject[] | undefined;
			if (!timeSlots) {
				const days = (this.getNodeParameter('days', i, []) as number[]).map(Number);
				const start = hhmm(this, this.getNodeParameter('startTime', i) as string, 'Start Time', i);
				const end = hhmm(this, this.getNodeParameter('endTime', i) as string, 'End Time', i);
				timeSlots = DAYS.map((d) => ({ day: d.value, slots: days.includes(d.value) ? [{ start, end }] : [] }));
			}
			return payloadOf(
				await apiRequest(this, {
					method: 'POST',
					path: '/schedules',
					body: compact({
						name: this.getNodeParameter('name', i) as string,
						timezone: this.getNodeParameter('timezone', i) as string,
						timeSlots,
						isDefault: options.isDefault,
					}),
					itemIndex: i,
				}),
			);
		}

		// ----- Do-not-contact -----
		case 'doNotContact:getAll': {
			const { search } = this.getNodeParameter('dncListFilters', i, {}) as IDataObject;
			return await paginate(
				this,
				{
					method: 'GET',
					path: '/dnc',
					qs: compact({ search, sort: 'DESC', sortBy: 'updatedAt' }),
					location: 'qs',
					pageKey: 'page',
					sizeKey: 'pageSize',
					pageSize: 100,
					itemsPath: 'payload',
					itemIndex: i,
				},
				limitOf(),
			);
		}
		case 'doNotContact:getItems': {
			const filters = this.getNodeParameter('dncItemFilters', i, {}) as IDataObject;
			const dncListId = encodeURIComponent(this.getNodeParameter('dncListId', i) as string);
			return await paginate(
				this,
				{
					method: 'GET',
					path: `/dnc/${dncListId}`,
					qs: compact({ type: filters.itemType ?? 'all', search: filters.search }),
					location: 'qs',
					pageKey: 'page',
					sizeKey: 'pageSize',
					pageSize: 100,
					// The live API returns dncListDetails (its spec says dncDetails).
					itemsPath: 'payload.dncListDetails',
					itemIndex: i,
				},
				limitOf(),
			);
		}
		case 'doNotContact:searchItems': {
			const filters = this.getNodeParameter('dncItemFilters', i, {}) as IDataObject;
			return await paginate(
				this,
				{
					method: 'GET',
					path: '/dnc/item/search',
					qs: compact({
						type: filters.itemType ?? 'all',
						search: this.getNodeParameter('itemSearch', i) as string,
					}),
					location: 'qs',
					pageKey: 'page',
					sizeKey: 'pageSize',
					pageSize: 100,
					itemsPath: 'payload.dncList',
					itemIndex: i,
				},
				limitOf(),
			);
		}
		case 'doNotContact:addItems': {
			const items = toList(this.getNodeParameter('items', i));
			const dncListId = this.getNodeParameter('dncListId', i) as string;
			const response = await apiRequest(this, {
				method: 'POST',
				path: '/dnc',
				body: { items, dncListId },
				itemIndex: i,
			});
			return { added: items.length, dncListId, message: response.message };
		}

		// ----- Client -----
		case 'client:getAll': {
			const { search } = this.getNodeParameter('clientFilters', i, {}) as IDataObject;
			return await paginate(
				this,
				{
					method: 'GET',
					path: '/clients',
					qs: compact({ search, sort: 'DESC', sortBy: 'createdDate' }),
					location: 'qs',
					pageKey: 'page',
					sizeKey: 'pageSize',
					pageSize: 100,
					itemsPath: 'payload',
					itemIndex: i,
				},
				limitOf(),
			);
		}
		case 'client:create': {
			const response = await apiRequest(this, {
				method: 'POST',
				path: '/clients',
				body: {
					firstName: this.getNodeParameter('firstName', i) as string,
					lastName: this.getNodeParameter('lastName', i) as string,
					email: this.getNodeParameter('email', i) as string,
					companyName: this.getNodeParameter('companyName', i) as string,
					permission: this.getNodeParameter('permission', i) as string,
				},
				itemIndex: i,
			});
			return { created: true, message: response.message };
		}
		case 'client:assign': {
			const resourceType = this.getNodeParameter('resourceType', i) as string;
			const resourceIds = toList(this.getNodeParameter('resourceIds', i));
			const response = await apiRequest(this, {
				method: 'POST',
				path: `/clients/assign/${resourceType}`,
				body: { resourceIds, clientId: this.getNodeParameter('clientId', i) as string },
				itemIndex: i,
			});
			return { assigned: resourceIds.length, resourceType, message: response.message };
		}

		// ----- Team -----
		case 'teamMember:getAll': {
			const response = await apiRequest(this, { method: 'GET', path: '/user/team-member-list', itemIndex: i });
			const teams = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
			return teams.flatMap((t) =>
				((t.users ?? []) as IDataObject[]).map((u) => ({ ...u, teamId: t.id, teamName: t.teamName })),
			);
		}
	}
	throw new NodeOperationError(this.getNode(), `The operation "${operation}" is not supported`, { itemIndex: i });
}
