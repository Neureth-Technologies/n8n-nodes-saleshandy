import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	compact,
	getId,
	payloadOf,
	returnAllAndLimit,
	sequenceLocator,
	show,
	simplifyToggle,
	stepSelect,
	toList,
	waitFields,
} from '../shared/common';
import { simplifyProspect } from '../shared/simplify';
import { apiRequest, paginate, waitForJob } from '../shared/transport';

const R = 'prospect';
const IMPORT_CHUNK = 10000;

export const prospectOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: [R] } },
	options: [
		{ name: 'Add Tags', value: 'addTags', description: 'Tag prospects, creating tags that do not exist yet', action: 'Add tags to prospects' },
		{ name: 'Add to Sequence', value: 'addToSequence', description: 'Put existing prospects (by ID) into a sequence step', action: 'Add prospects to a sequence' },
		{ name: 'Change Status in Sequence', value: 'updateStatus', description: 'Mark prospects active, paused, finished, replied or unsubscribed in a sequence. This changes who receives your live sequences.', action: 'Change prospect status in a sequence' },
		{ name: 'Check Email Verification', value: 'checkVerification', description: 'Look up the verification status of email addresses', action: 'Check email verification of prospects' },
		{ name: 'Get Import Status', value: 'getImportStatus', description: 'Check an import started earlier', action: 'Get import status' },
		{ name: 'Get Many', value: 'getAll', description: 'Retrieve a list of prospects', action: 'Get many prospects' },
		{ name: 'Get Notes', value: 'getNotes', description: 'List the notes on a prospect', action: 'Get notes of a prospect' },
		{ name: 'Get Sequence History', value: 'getSequenceHistory', description: 'List the sequences a prospect has been in and their status', action: 'Get sequence history of a prospect' },
		{ name: 'Get Tags', value: 'getTags', description: 'List the prospect tags in the account', action: 'Get prospect tags' },
		{ name: 'Import', value: 'import', description: 'Create or update prospects. All input items go to Saleshandy as one import (up to 10,000 per request).', action: 'Import prospects' },
		{ name: 'Import to Sequence', value: 'importToSequence', description: 'Create or update prospects and put them into a sequence step. All input items go as one import (up to 10,000 per request).', action: 'Import prospects to a sequence' },
		{ name: 'Remove Tags', value: 'removeTags', description: 'Remove tags from prospects', action: 'Remove tags from prospects' },
		{ name: 'Set Outcome', value: 'setOutcome', description: 'Set the outcome (e.g. Interested) and deal value of prospects', action: 'Set outcome of prospects' },
		{ name: 'Unsubscribe', value: 'unsubscribe', description: 'Unsubscribe prospects from all future emails. This changes who receives your live sequences.', action: 'Unsubscribe prospects' },
		{ name: 'Update Fields', value: 'updateFields', description: "Change a prospect's field values", action: 'Update fields of a prospect' },
	],
	default: 'getAll',
};

const importOps = ['import', 'importToSequence'];

export const prospectFields: INodeProperties[] = [
	sequenceLocator(show(R, ['importToSequence', 'addToSequence', 'updateStatus'])),
	stepSelect(show(R, ['importToSequence', 'addToSequence'])),

	// Import (one prospect per input item, sent together)
	{
		displayName: 'Email',
		name: 'email',
		type: 'string',
		placeholder: 'e.g. nathan@example.com',
		required: true,
		default: '',
		displayOptions: { show: show(R, importOps) },
	},
	{
		displayName: 'First Name',
		name: 'firstName',
		type: 'string',
		placeholder: 'e.g. Nathan',
		required: true,
		default: '',
		displayOptions: { show: show(R, importOps) },
	},
	{
		displayName: 'Last Name',
		name: 'lastName',
		type: 'string',
		placeholder: 'e.g. Smith',
		required: true,
		default: '',
		displayOptions: { show: show(R, importOps) },
	},
	{
		displayName: 'Other Fields',
		name: 'otherFields',
		type: 'fixedCollection',
		placeholder: 'Add Field',
		typeOptions: { multipleValues: true },
		default: {},
		displayOptions: { show: show(R, importOps) },
		options: [
			{
				displayName: 'Field',
				name: 'field',
				values: [
					{
						displayName: 'Field Name or ID',
						name: 'label',
						type: 'options',
						typeOptions: { loadOptionsMethod: 'getFieldLabels' },
						default: '',
						description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
					},
					{ displayName: 'Value', name: 'value', type: 'string', default: '' },
				],
			},
		],
	},
	{
		displayName: 'If the Prospect Exists',
		name: 'conflictAction',
		type: 'options',
		default: 'addMissingFields',
		options: [
			{ name: 'Fill Only Empty Fields', value: 'addMissingFields' },
			{ name: 'Keep Existing Values', value: 'noUpdate' },
			{ name: 'Overwrite Fields', value: 'overwrite' },
			{ name: 'Create or Update', value: 'upsert', description: 'Create a new record, or update the current one if it already exists (upsert)' },
		],
		displayOptions: { show: show(R, importOps) },
	},
	{
		displayName: 'Options',
		name: 'importOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(R, importOps) },
		options: [
			{
				displayName: 'Tags',
				name: 'tags',
				type: 'string',
				default: '',
				description: 'Tag names, separated by commas. New tags are created.',
			},
			{
				displayName: 'Verify Emails',
				name: 'verifyProspects',
				type: 'boolean',
				default: false,
				description: 'Whether Saleshandy should verify the email addresses (uses verification credits)',
			},
		],
	},
	...waitFields(show(R, importOps), 'import'),

	// Shared prospect ID inputs
	{
		displayName: 'Prospect ID',
		name: 'prospectId',
		type: 'string',
		required: true,
		default: '',
		description: 'From Prospect → Get Many, or from a trigger event',
		displayOptions: { show: show(R, ['getNotes', 'getSequenceHistory', 'updateFields']) },
	},
	{
		displayName: 'Prospect IDs',
		name: 'prospectIds',
		type: 'string',
		required: true,
		default: '',
		description: 'One or more prospect IDs, separated by commas',
		displayOptions: { show: show(R, ['addToSequence', 'updateStatus', 'unsubscribe']) },
	},

	// Status
	{
		displayName: 'Status',
		name: 'status',
		type: 'options',
		required: true,
		default: 'finished',
		options: [
			{ name: 'Active', value: 'active' },
			{ name: 'Finished', value: 'finished' },
			{ name: 'Paused', value: 'paused' },
			{ name: 'Replied', value: 'replied' },
			{ name: 'Unsubscribed', value: 'unsubscribed' },
		],
		displayOptions: { show: show(R, 'updateStatus') },
	},
	{
		displayName: 'Options',
		name: 'statusOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { ...show(R, 'updateStatus'), status: ['paused'] } },
		options: [
			{
				displayName: 'Resume After (Days)',
				name: 'pauseDelayInDays',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 0,
				description: 'Resume the prospects automatically after this many days. 0 (or left out) keeps them paused until resumed by hand.',
			},
		],
	},

	// Outcome
	{
		displayName: 'Prospect Emails',
		name: 'prospectEmails',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. nathan@example.com',
		description: 'One or more email addresses, separated by commas',
		displayOptions: { show: show(R, 'setOutcome') },
	},
	{
		displayName: 'Outcome Name or ID',
		name: 'outcomeName',
		type: 'options',
		required: true,
		typeOptions: { loadOptionsMethod: 'getOutcomes' },
		default: '',
		description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: show(R, 'setOutcome') },
	},
	{
		displayName: 'Additional Fields',
		name: 'outcomeFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(R, 'setOutcome') },
		options: [
			{ displayName: 'Deal Value', name: 'dealValue', type: 'number', default: 0 },
			{
				displayName: 'Only in Sequence (ID)',
				name: 'sequenceId',
				type: 'string',
				default: '',
				description: 'Limit the change to one sequence',
			},
		],
	},

	// Tags
	{
		displayName: 'Find Prospects By',
		name: 'identifyBy',
		type: 'options',
		default: 'email',
		options: [
			{ name: 'Email', value: 'email' },
			{ name: 'ID', value: 'id' },
		],
		displayOptions: { show: show(R, ['addTags', 'removeTags']) },
	},
	{
		displayName: 'Prospects',
		name: 'prospectRefs',
		type: 'string',
		required: true,
		default: '',
		description: 'Emails or IDs, separated by commas',
		displayOptions: { show: show(R, ['addTags', 'removeTags']) },
	},
	{
		displayName: 'Tags',
		name: 'tags',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. webinar, priority',
		description: 'Tag names, separated by commas',
		displayOptions: { show: show(R, ['addTags', 'removeTags']) },
	},

	// Update fields
	{
		displayName: 'Fields',
		name: 'fieldValues',
		type: 'fixedCollection',
		placeholder: 'Add Field',
		typeOptions: { multipleValues: true },
		default: {},
		displayOptions: { show: show(R, 'updateFields') },
		options: [
			{
				displayName: 'Field',
				name: 'field',
				values: [
					{
						displayName: 'Field Name or ID',
						name: 'fieldId',
						type: 'options',
						typeOptions: { loadOptionsMethod: 'getFieldIds' },
						default: '',
						description:
							'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
					},
					{ displayName: 'Value', name: 'attributeValue', type: 'string', default: '' },
				],
			},
		],
	},

	// Verification
	{
		displayName: 'Emails',
		name: 'emails',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. nathan@example.com',
		description: 'One or more email addresses, separated by commas',
		displayOptions: { show: show(R, 'checkVerification') },
	},

	// Import status
	{
		displayName: 'Import Request ID',
		name: 'requestId',
		type: 'string',
		required: true,
		default: '',
		description: 'The requestId returned by Import or Import to Sequence',
		displayOptions: { show: show(R, 'getImportStatus') },
	},

	// Get many
	...returnAllAndLimit(show(R, ['getAll', 'getNotes'])),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(R, 'getAll') },
		options: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. smith',
				description: 'Matches a whole first or last name, or the full email address (not part of a word)',
			},
		],
	},
	{
		displayName: 'Options',
		name: 'listOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(R, 'getAll') },
		options: [
			{
				displayName: 'Include Custom Fields',
				name: 'includeCustomFields',
				type: 'boolean',
				default: true,
				description: 'Whether to include custom field values',
			},
			{
				displayName: 'Order',
				name: 'sort',
				type: 'options',
				default: 'DESC',
				options: [
					{ name: 'Newest First', value: 'DESC' },
					{ name: 'Oldest First', value: 'ASC' },
				],
			},
		],
	},
	simplifyToggle(show(R, 'getAll')),
	{
		displayName: 'Filters',
		name: 'tagFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(R, 'getTags') },
		options: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. webinar',
				description: 'Only tags whose name contains this text',
			},
		],
	},
];

/** Import and Import to Sequence take every input item at once. */
export async function importProspects(
	this: IExecuteFunctions,
	operation: string,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const prospects: IDataObject[] = [];
	for (let i = 0; i < items.length; i++) {
		const record: IDataObject = {
			Email: this.getNodeParameter('email', i) as string,
			'First Name': this.getNodeParameter('firstName', i) as string,
			'Last Name': this.getNodeParameter('lastName', i) as string,
		};
		const other = this.getNodeParameter('otherFields', i, {}) as IDataObject;
		for (const f of (other.field ?? []) as IDataObject[]) {
			if (f.label) record[String(f.label)] = f.value ?? '';
		}
		if (!record.Email) {
			throw new NodeOperationError(this.getNode(), "The 'Email' parameter is empty", {
				itemIndex: i,
				description: 'Saleshandy needs an email address for every prospect.',
			});
		}
		prospects.push(record);
	}

	const conflictAction = this.getNodeParameter('conflictAction', 0) as string;
	const options = this.getNodeParameter('importOptions', 0, {}) as IDataObject;
	const wait = this.getNodeParameter('waitForCompletion', 0, true) as boolean;
	const maxWait = wait ? (this.getNodeParameter('maxWaitSeconds', 0, 120) as number) : 0;
	const toSequence = operation === 'importToSequence';
	const stepId = toSequence ? decodeURIComponent(getId(this, 'stepId', 0)) : undefined;

	const out: INodeExecutionData[] = [];
	for (let start = 0; start < prospects.length; start += IMPORT_CHUNK) {
		const chunk = prospects.slice(start, start + IMPORT_CHUNK);
		const response = await apiRequest(this, {
			method: 'POST',
			path: toSequence ? '/sequences/prospects/import-with-field-name' : '/prospects/import-with-field-name',
			body: compact({
				prospectList: chunk,
				conflictAction,
				stepId,
				verifyProspects: options.verifyProspects === true,
				tags: toList(options.tags),
			}),
			itemIndex: start,
		});
		const requestId = String((payloadOf(response) as IDataObject).requestId ?? '');
		const result: IDataObject = { requestId, prospects: chunk.length };
		if (wait && requestId) {
			const job = await waitForJob(this, `/prospects/import-status/${encodeURIComponent(requestId)}`, maxWait, start);
			result.finished = job.finished;
			result.waitedSeconds = job.waitedSeconds;
			result.failedProspectsReport = job.status.failedProspectsURL ?? job.status.reportURL ?? null;
		}
		out.push({
			json: result,
			pairedItem: chunk.map((_, n) => ({ item: start + n })),
		});
	}
	return out;
}

export async function executeProspect(
	this: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IDataObject | IDataObject[]> {
	switch (operation) {
		case 'getAll': {
			const returnAll = this.getNodeParameter('returnAll', i) as boolean;
			const limit = returnAll ? undefined : (this.getNodeParameter('limit', i) as number);
			const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
			const opts = this.getNodeParameter('listOptions', i, {}) as IDataObject;
			const simplify = this.getNodeParameter('simplify', i, true) as boolean;
			const sizes = [10, 20, 50, 100];
			const pageSize = limit ? (sizes.find((s) => s >= limit) ?? 100) : 100;
			const list = await paginate(
				this,
				{
					method: 'GET',
					path: '/prospects',
					qs: compact({
						search: filters.search,
						sort: opts.sort ?? 'DESC',
						sortBy: 'createdAt',
						includeCustomFields: String(opts.includeCustomFields ?? true),
					}),
					location: 'qs',
					pageKey: 'page',
					sizeKey: 'pageSize',
					pageSize,
					itemsPath: 'payload',
					itemIndex: i,
				},
				limit,
			);
			return simplify ? list.map(simplifyProspect) : list;
		}
		case 'getTags': {
			const { search } = this.getNodeParameter('tagFilters', i, {}) as IDataObject;
			const response = await apiRequest(this, {
				method: 'GET',
				path: '/prospects/tags',
				qs: compact({ search }),
				itemIndex: i,
			});
			return (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		}
		case 'getNotes': {
			const prospectId = encodeURIComponent(this.getNodeParameter('prospectId', i) as string);
			const returnAll = this.getNodeParameter('returnAll', i) as boolean;
			const limit = returnAll ? undefined : (this.getNodeParameter('limit', i) as number);
			return await paginate(
				this,
				{
					method: 'GET',
					path: `/prospects/${prospectId}/notes`,
					location: 'qs',
					pageKey: 'skip',
					sizeKey: 'take',
					pageSize: 100,
					mode: 'offset',
					itemsPath: 'payload.notes',
					itemIndex: i,
				},
				limit,
			);
		}
		case 'getSequenceHistory': {
			const prospectId = encodeURIComponent(this.getNodeParameter('prospectId', i) as string);
			const response = await apiRequest(this, {
				method: 'GET',
				path: `/prospects/${prospectId}/minimal/sequences`,
				itemIndex: i,
			});
			const payload = payloadOf(response);
			if (Array.isArray(payload)) return payload;
			return (Array.isArray(payload.payload) ? payload.payload : [payload]) as IDataObject[];
		}
		case 'getImportStatus': {
			const requestId = encodeURIComponent(this.getNodeParameter('requestId', i) as string);
			return payloadOf(
				await apiRequest(this, { method: 'GET', path: `/prospects/import-status/${requestId}`, itemIndex: i }),
			);
		}
		case 'checkVerification': {
			const emails = toList(this.getNodeParameter('emails', i));
			const response = await apiRequest(this, {
				method: 'POST',
				path: '/prospects/verification-status',
				body: { emails },
				itemIndex: i,
			});
			const payload = payloadOf(response);
			return Array.isArray(payload) ? payload : [payload];
		}
		case 'addToSequence': {
			const sequenceId = getId(this, 'sequenceId', i);
			const stepId = decodeURIComponent(getId(this, 'stepId', i));
			const contactIds = toList(this.getNodeParameter('prospectIds', i));
			const response = await apiRequest(this, {
				method: 'POST',
				path: `/sequences/${sequenceId}/contacts`,
				body: { stepId, contactIds },
				itemIndex: i,
			});
			return { added: contactIds.length, stepId, message: response.message };
		}
		case 'updateStatus': {
			const sequenceId = decodeURIComponent(getId(this, 'sequenceId', i));
			const status = this.getNodeParameter('status', i) as string;
			const prospectIds = toList(this.getNodeParameter('prospectIds', i));
			const response = await apiRequest(this, {
				method: 'PATCH',
				path: '/prospects/status',
				body: compact({
					prospectAndSequenceIds: prospectIds.map((prospectId) => ({ prospectId, sequenceId })),
					status,
					pauseDelayInDays:
						status === 'paused'
							? Number((this.getNodeParameter('statusOptions', i, {}) as IDataObject).pauseDelayInDays ?? 0) || undefined
							: undefined,
				}),
				itemIndex: i,
			});
			return { status, ...(payloadOf(response) as IDataObject) };
		}
		case 'setOutcome': {
			const extra = this.getNodeParameter('outcomeFields', i, {}) as IDataObject;
			const prospectEmails = toList(this.getNodeParameter('prospectEmails', i));
			const outcomeName = this.getNodeParameter('outcomeName', i) as string;
			const response = await apiRequest(this, {
				method: 'PATCH',
				path: '/sequences/update-prospect-outcome',
				body: compact({ prospectEmails, outcomeName, sequenceId: extra.sequenceId, dealValue: extra.dealValue }),
				itemIndex: i,
			});
			return { outcomeName, prospects: prospectEmails.length, message: response.message };
		}
		case 'unsubscribe': {
			const prospectIds = toList(this.getNodeParameter('prospectIds', i));
			const response = await apiRequest(this, {
				method: 'POST',
				path: '/prospects/unsubscribe',
				body: { prospectIds },
				itemIndex: i,
			});
			return { unsubscribed: prospectIds.length, message: response.message };
		}
		case 'addTags':
		case 'removeTags': {
			const by = this.getNodeParameter('identifyBy', i) as string;
			const refs = toList(this.getNodeParameter('prospectRefs', i));
			const tags = toList(this.getNodeParameter('tags', i));
			const who = by === 'email' ? { prospectsEmails: refs } : { prospects: refs };
			if (operation === 'addTags') {
				const response = await apiRequest(this, {
					method: 'POST',
					path: '/prospects/tags/assign',
					body: { ...who, tags },
					itemIndex: i,
				});
				return { tagged: refs.length, tags, message: response.message };
			}
			const response = await apiRequest(this, {
				method: 'POST',
				path: '/prospects/tags/un-assign',
				body: tags.map((tag) => ({ ...who, tags: tag })),
				itemIndex: i,
			});
			return { untagged: refs.length, tags, message: response.message };
		}
		case 'updateFields': {
			const prospectId = encodeURIComponent(this.getNodeParameter('prospectId', i) as string);
			const ui = this.getNodeParameter('fieldValues', i, {}) as IDataObject;
			const attributes = ((ui.field ?? []) as IDataObject[])
				.filter((f) => f.fieldId)
				.map((f) => ({ fieldId: String(f.fieldId), attributeValue: String(f.attributeValue ?? '') }));
			if (!attributes.length) {
				throw new NodeOperationError(this.getNode(), 'Add at least one field to update', { itemIndex: i });
			}
			const response = await apiRequest(this, {
				method: 'POST',
				path: `/prospects/${prospectId}/attribute`,
				body: { attributes },
				itemIndex: i,
			});
			return payloadOf(response);
		}
	}
	throw new NodeOperationError(this.getNode(), `The operation "${operation}" is not supported`, { itemIndex: i });
}
