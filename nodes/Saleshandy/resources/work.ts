import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	CALL_OUTCOMES,
	compact,
	getId,
	payloadOf,
	returnAllAndLimit,
	sequenceLocator,
	show,
	simplifyToggle,
	toList,
} from '../shared/common';
import { allTeamUserIds } from '../shared/methods';
import { simplifyThread } from '../shared/simplify';
import { apiRequest, paginate } from '../shared/transport';

const T = 'task';
const I = 'inbox';
const N = 'note';
const AT = 'attachment';
const AN = 'analytics';

const op = (resource: string, options: INodeProperties['options'], def: string): INodeProperties => ({
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: [resource] } },
	options,
	default: def,
});

export const workOperations: INodeProperties[] = [
	op(T, [
		{ name: 'Complete', value: 'complete', description: 'Mark a task as done', action: 'Complete a task' },
		{ name: 'Create', value: 'create', description: 'Create a task for one or more prospects', action: 'Create a task' },
		{ name: 'Get', value: 'get', description: 'Retrieve a task', action: 'Get a task' },
		{ name: 'Get Assignees', value: 'getAssignees', description: 'List people tasks can be assigned to', action: 'Get task assignees' },
		{ name: 'Get Bulk Status', value: 'getBulkStatus', description: 'Check a Skip Many or Snooze Many job', action: 'Get bulk task status' },
		{ name: 'Get Counts', value: 'getCounts', description: 'Count tasks by status', action: 'Get task counts' },
		{ name: 'Get Many', value: 'getAll', description: 'Retrieve a list of tasks', action: 'Get many tasks' },
		{ name: 'Skip', value: 'skip', description: 'Skip a task', action: 'Skip a task' },
		{ name: 'Skip Many', value: 'skipMany', description: 'Skip up to 100 tasks at once', action: 'Skip many tasks' },
		{ name: 'Snooze', value: 'snooze', description: 'Snooze a task until a date and time', action: 'Snooze a task' },
		{ name: 'Snooze Many', value: 'snoozeMany', description: 'Snooze up to 10,000 tasks at once', action: 'Snooze many tasks' },
	], 'getAll'),
	op(I, [
		{ name: 'Get Email', value: 'getEmail', description: 'Retrieve one email from a thread', action: 'Get an email' },
		{ name: 'Get Many', value: 'getAll', description: 'Retrieve a list of inbox threads', action: 'Get many inbox threads' },
		{ name: 'Get Outcomes', value: 'getOutcomes', description: 'List the reply outcomes in the account', action: 'Get reply outcomes' },
		{ name: 'Get Reply Categories', value: 'getCategories', description: 'List reply categories such as Interested or Not Now', action: 'Get reply categories' },
		{ name: 'Get Thread', value: 'getThread', description: 'Retrieve a whole email thread', action: 'Get a thread' },
		{ name: 'Get Unread Count', value: 'getUnreadCount', description: 'Count unread threads', action: 'Get unread thread count' },
		{ name: 'Reply', value: 'reply', description: 'Send a reply in a thread. This sends a real email to the recipients.', action: 'Reply to a thread' },
	], 'getAll'),
	op(N, [
		{ name: 'Create', value: 'create', description: 'Add a note to one or more prospects', action: 'Create a note' },
		{ name: 'Update', value: 'update', description: 'Edit a note', action: 'Update a note' },
		{ name: 'Upload Attachment', value: 'uploadAttachment', description: 'Upload a file to attach to a note', action: 'Upload a note attachment' },
	], 'create'),
	op(AT, [
		{ name: 'Upload', value: 'upload', description: 'Upload a file to attach to email steps or replies', action: 'Upload an attachment' },
	], 'upload'),
	op(AN, [
		{ name: 'Export Sent Emails', value: 'exportSentEmails', description: 'Saleshandy emails a CSV of sent emails to the login address of the API key owner', action: 'Export sent emails' },
		{ name: 'Get Email Account Stats', value: 'getAccountStats', description: 'Sending, reply and health numbers for one email account', action: 'Get email account stats' },
		{ name: 'Get Engagement Report', value: 'getEngagement', description: 'One row per email sent: opens, clicks, replies', action: 'Get engagement report' },
		{ name: 'Get Sequence Stats', value: 'getSequenceStats', description: 'Prospect and email totals for a sequence', action: 'Get sequence stats' },
		{ name: 'Get Team Stats', value: 'getTeamStats', description: 'Prospect or email numbers per team member', action: 'Get team stats' },
	], 'getSequenceStats'),
];

const TASK_TYPES = [
	{ name: 'Call: Demo', value: '12' },
	{ name: 'Call: Follow-Up', value: '13' },
	{ name: 'Call: Introduction', value: '11' },
	{ name: 'Call: Other', value: '15' },
	{ name: 'Call: Reminder', value: '14' },
	{ name: 'Custom', value: '9' },
	{ name: 'LinkedIn: Connection Request', value: '2' },
	{ name: 'LinkedIn: InMail', value: '4' },
	{ name: 'LinkedIn: Message', value: '3' },
	{ name: 'LinkedIn: Post Interaction', value: '6' },
	{ name: 'LinkedIn: View Profile', value: '5' },
	{ name: 'WhatsApp: Message', value: '16' },
	{ name: 'WhatsApp: Voice Call', value: '18' },
	{ name: 'WhatsApp: Voice Message', value: '17' },
];

const binaryField = (when: ReturnType<typeof show>): INodeProperties => ({
	displayName: 'Input Binary Field',
	name: 'binaryPropertyName',
	type: 'string',
	required: true,
	default: 'data',
	hint: 'The name of the input binary field containing the file to upload',
	displayOptions: { show: when },
});

export const workFields: INodeProperties[] = [
	// ---------- Task ----------
	{
		displayName: 'Task ID',
		name: 'taskId',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: show(T, ['get', 'complete', 'skip', 'snooze']) },
	},
	{
		displayName: 'Task IDs',
		name: 'taskIds',
		type: 'string',
		required: true,
		default: '',
		description: 'Separated by commas. Skip Many takes up to 100; Snooze Many up to 10,000.',
		displayOptions: { show: show(T, ['skipMany', 'snoozeMany']) },
	},
	{
		displayName: 'Snooze Until',
		name: 'snoozeUntil',
		type: 'dateTime',
		required: true,
		default: '',
		displayOptions: { show: show(T, ['snooze', 'snoozeMany']) },
	},
	{
		displayName: 'Task Type',
		name: 'completeTaskType',
		type: 'options',
		default: 'other',
		options: [
			{ name: 'Call', value: 'call', description: 'Saleshandy needs the call outcome' },
			{ name: 'Other', value: 'other', description: 'Email, LinkedIn, WhatsApp or custom task' },
		],
		displayOptions: { show: show(T, 'complete') },
	},
	{
		displayName: 'Call Outcome',
		name: 'callOutcome',
		type: 'options',
		required: true,
		default: 'Interested',
		options: CALL_OUTCOMES,
		displayOptions: { show: { ...show(T, 'complete'), completeTaskType: ['call'] } },
	},
	{
		displayName: 'Bulk Action ID',
		name: 'bulkActionId',
		type: 'string',
		required: true,
		default: '',
		description: 'The bulkActionId returned by Skip Many or Snooze Many',
		displayOptions: { show: show(T, 'getBulkStatus') },
	},
	{
		displayName: 'Prospect IDs',
		name: 'prospectIds',
		type: 'string',
		required: true,
		default: '',
		description: 'One or more prospect IDs, separated by commas',
		displayOptions: { show: show(T, 'create') },
	},
	{
		displayName: 'Task Type',
		name: 'taskType',
		type: 'options',
		required: true,
		default: '9',
		options: TASK_TYPES,
		displayOptions: { show: show(T, 'create') },
	},
	{
		displayName: 'Additional Fields',
		name: 'taskFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(T, 'create') },
		options: [
			{ displayName: 'Due Date', name: 'dueDate', type: 'dateTime', default: '', description: 'Today if left empty' },
			{
				displayName: 'Priority',
				name: 'priority',
				type: 'options',
				default: '3',
				options: [
					{ name: 'High', value: '2' },
					{ name: 'Low', value: '4' },
					{ name: 'Medium', value: '3' },
					{ name: 'Urgent', value: '1' },
				],
			},
			{ displayName: 'Task Note', name: 'taskNote', type: 'string', typeOptions: { rows: 2 }, default: '' },
		],
	},
	...returnAllAndLimit(show(T, 'getAll')),
	{
		displayName: 'Filters',
		name: 'taskFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(T, 'getAll') },
		options: [
			{
				displayName: 'Assignee Name or ID',
				name: 'taskAssignee',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getAssignees' },
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{ displayName: 'Call Outcome', name: 'callOutcome', type: 'options', default: 'Interested', options: CALL_OUTCOMES },
			{ displayName: 'Prospect Outcome', name: 'prospectOutcome', type: 'string', default: '', placeholder: 'e.g. Interested' },
			{ displayName: 'Search', name: 'search', type: 'string', default: '' },
			{ displayName: 'Sequence ID', name: 'sequenceId', type: 'string', default: '' },
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				default: 'dueToday',
				options: [
					{ name: 'Completed', value: 'completed' },
					{ name: 'Due Today', value: 'dueToday' },
					{ name: 'Overdue', value: 'overdue' },
					{ name: 'Skipped', value: 'skipped' },
					{ name: 'Upcoming', value: 'upcoming' },
				],
			},
			{
				displayName: 'Type',
				name: 'taskType',
				type: 'options',
				default: 'call',
				options: [
					{ name: 'Call', value: 'call' },
					{ name: 'Custom', value: 'custom' },
					{ name: 'LinkedIn', value: 'linkedin' },
					{ name: 'WhatsApp', value: 'whatsapp' },
				],
			},
		],
	},

	// ---------- Inbox ----------
	{
		displayName: 'Thread ID',
		name: 'threadId',
		type: 'string',
		required: true,
		default: '',
		description: 'From Inbox → Get Many, or "conversationId" in a Reply Received trigger event',
		displayOptions: { show: show(I, ['getThread', 'getEmail', 'reply']) },
	},
	{
		displayName: 'Email ID',
		name: 'emailId',
		type: 'string',
		required: true,
		default: '',
		description: 'The email in the thread to read or answer',
		displayOptions: { show: show(I, ['getEmail', 'reply']) },
	},
	{
		displayName: 'To',
		name: 'to',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. nathan@example.com',
		description: 'Up to 10 addresses, separated by commas',
		displayOptions: { show: show(I, 'reply') },
	},
	{
		displayName: 'Message (HTML)',
		name: 'content',
		type: 'string',
		required: true,
		typeOptions: { rows: 5 },
		default: '',
		displayOptions: { show: show(I, 'reply') },
	},
	{
		displayName: 'Additional Fields',
		name: 'replyFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(I, 'reply') },
		options: [
			{ displayName: 'Attachment IDs', name: 'attachmentIds', type: 'string', default: '', description: 'From Attachment → Upload, separated by commas' },
			{ displayName: 'BCC', name: 'bcc', type: 'string', default: '', description: 'Up to 10 addresses, separated by commas' },
			{ displayName: 'CC', name: 'cc', type: 'string', default: '', description: 'Up to 10 addresses, separated by commas' },
			{ displayName: 'Scheduled Reply ID', name: 'unifiedScheduledId', type: 'number', default: 0, description: 'Only when answering a scheduled reply' },
			{ displayName: 'Template ID', name: 'templateId', type: 'number', default: 0, description: 'Only when sending a saved Saleshandy template' },
		],
	},
	...returnAllAndLimit(show(I, 'getAll')),
	{
		displayName: 'Filters',
		name: 'inboxFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(I, 'getAll') },
		options: [
			{
				displayName: 'Email Account Names or IDs',
				name: 'emailAccountIds',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getEmailAccounts' },
				default: [],
				description:
					'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{ displayName: 'From Date', name: 'startDate', type: 'dateTime', default: '' },
			{
				displayName: 'Owner Names or IDs',
				name: 'owners',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getTeamUsers' },
				default: [],
				description:
					'Everyone when left empty. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Read Status',
				name: 'isRead',
				type: 'options',
				default: 0,
				options: [
					{ name: 'Read', value: 1 },
					{ name: 'Unread', value: 0 },
				],
			},
			{ displayName: 'Search', name: 'search', type: 'string', default: '' },
			{
				displayName: 'Sentiment',
				name: 'sentiment',
				type: 'options',
				default: 'Positive',
				options: [
					{ name: 'Negative', value: 'Negative' },
					{ name: 'Neutral', value: 'Neutral' },
					{ name: 'Positive', value: 'Positive' },
					{ name: 'Uncategorized', value: 'Uncategorized' },
				],
			},
			{ displayName: 'Sequence IDs', name: 'sequenceIds', type: 'string', default: '', description: 'Separated by commas' },
			{ displayName: 'To Date', name: 'endDate', type: 'dateTime', default: '' },
		],
	},
	simplifyToggle(show(I, 'getAll')),
	{
		displayName: 'Filters',
		name: 'outcomeFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(I, 'getOutcomes') },
		options: [
			{
				displayName: 'Category',
				name: 'category',
				type: 'options',
				default: 'all',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Custom', value: 'custom' },
					{ name: 'Default', value: 'default' },
				],
			},
		],
	},

	// ---------- Note ----------
	{
		displayName: 'Prospect IDs',
		name: 'prospectIds',
		type: 'string',
		required: true,
		default: '',
		description: 'One or more prospect IDs, separated by commas',
		displayOptions: { show: show(N, 'create') },
	},
	{
		displayName: 'Content',
		name: 'content',
		type: 'string',
		required: true,
		typeOptions: { rows: 4 },
		default: '',
		displayOptions: { show: show(N, 'create') },
	},
	{
		displayName: 'Note ID',
		name: 'noteId',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: show(N, 'update') },
	},
	{
		displayName: 'Fields',
		name: 'noteFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(N, ['create', 'update']) },
		options: [
			{ displayName: 'Attachment IDs', name: 'attachmentIds', type: 'string', default: '', description: 'Create only. From Note → Upload Attachment, separated by commas.' },
			{ displayName: 'Content', name: 'content', type: 'string', typeOptions: { rows: 4 }, default: '', description: 'Update only. The new text.' },
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				default: '1',
				options: [
					{ name: 'Draft', value: '0' },
					{ name: 'Published', value: '1' },
				],
			},
			{
				displayName: 'Visibility',
				name: 'visibility',
				type: 'options',
				default: '1',
				options: [
					{ name: 'Only Me', value: '2' },
					{ name: 'Whole Team', value: '1' },
				],
			},
		],
	},
	binaryField(show(N, 'uploadAttachment')),

	// ---------- Attachment ----------
	binaryField(show(AT, 'upload')),

	// ---------- Analytics ----------
	sequenceLocator(show(AN, 'getSequenceStats')),
	{
		displayName: 'Email Account Name or ID',
		name: 'emailAccountId',
		type: 'options',
		required: true,
		typeOptions: { loadOptionsMethod: 'getEmailAccounts' },
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: show(AN, 'getAccountStats') },
	},
	{
		displayName: 'From Date',
		name: 'startDate',
		type: 'dateTime',
		required: true,
		default: '',
		displayOptions: { show: show(AN, ['getEngagement', 'getTeamStats', 'exportSentEmails']) },
	},
	{
		displayName: 'To Date',
		name: 'endDate',
		type: 'dateTime',
		required: true,
		default: '',
		displayOptions: { show: show(AN, ['getEngagement', 'getTeamStats', 'exportSentEmails']) },
	},
	{
		displayName: 'Sequence IDs',
		name: 'sequenceIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Xq7MkR2PdN, Lp3QwE8ZtY',
		description: 'One or more sequence IDs, separated by commas',
		displayOptions: { show: show(AN, 'getEngagement') },
	},
	{
		displayName: 'Filters',
		name: 'exportFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(AN, 'exportSentEmails') },
		options: [
			{
				displayName: 'Sequence IDs',
				name: 'sequenceIds',
				type: 'string',
				default: '',
				placeholder: 'e.g. Xq7MkR2PdN, Lp3QwE8ZtY',
				description: 'Only emails from these sequences, separated by commas. Every sequence when left out.',
			},
		],
	},
	...returnAllAndLimit(show(AN, 'getEngagement'), 100000),
	{
		displayName: 'Report Type',
		name: 'reportType',
		type: 'options',
		default: 'email',
		options: [
			{ name: 'Emails', value: 'email' },
			{ name: 'Prospects', value: 'prospect' },
		],
		displayOptions: { show: show(AN, 'getTeamStats') },
	},
	{
		displayName: 'Options',
		name: 'teamOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(AN, 'getTeamStats') },
		options: [
			{
				displayName: 'Count',
				name: 'countBy',
				type: 'options',
				default: 'absolute',
				options: [
					{ name: 'Absolute Numbers', value: 'absolute' },
					{ name: 'Relative (Percent)', value: 'relative' },
				],
			},
			{
				displayName: 'Member Names or IDs',
				name: 'userIds',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getTeamUsers' },
				default: [],
				description:
					'Everyone when left empty. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{ displayName: 'Order By', name: 'orderBy', type: 'string', default: '', placeholder: 'e.g. replied', description: 'A column name such as emailSent, opened, replied or prospectContacted' },
			{
				displayName: 'Sort Order',
				name: 'sortOrder',
				type: 'options',
				default: 'desc',
				options: [
					{ name: 'Ascending', value: 'asc' },
					{ name: 'Descending', value: 'desc' },
				],
			},
		],
	},
];

const day = (value: unknown) => String(value ?? '').slice(0, 10);

/** ISO time with an explicit +00:00 offset, the only form Saleshandy's team report accepts. */
const isoOffset = (value: unknown) => new Date(String(value)).toISOString().replace('Z', '+00:00');

async function upload(ctx: IExecuteFunctions, path: string, i: number): Promise<IDataObject> {
	const name = ctx.getNodeParameter('binaryPropertyName', i) as string;
	const binary = ctx.helpers.assertBinaryData(i, name);
	const buffer = await ctx.helpers.getBinaryDataBuffer(i, name);
	const form = new FormData();
	form.append('file', new Blob([new Uint8Array(buffer)], { type: binary.mimeType }), binary.fileName ?? 'file');
	const response = await apiRequest(ctx, { method: 'POST', path, body: form, itemIndex: i });
	return { fileName: binary.fileName, ...(payloadOf(response) as IDataObject) };
}

export async function executeWork(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	i: number,
): Promise<IDataObject | IDataObject[]> {
	const key = `${resource}:${operation}`;
	const limitOf = () =>
		(this.getNodeParameter('returnAll', i) as boolean) ? undefined : (this.getNodeParameter('limit', i) as number);
	const taskPath = () => `/tasks/${encodeURIComponent(this.getNodeParameter('taskId', i) as string)}`;

	switch (key) {
		// ----- Task -----
		case 'task:getAll': {
			const f = this.getNodeParameter('taskFilters', i, {}) as IDataObject;
			return await paginate(
				this,
				{
					method: 'GET',
					path: '/tasks',
					qs: compact({ ...f }),
					location: 'qs',
					pageKey: 'page',
					sizeKey: 'pageSize',
					pageSize: 100,
					itemsPath: 'payload.task',
					itemIndex: i,
				},
				limitOf(),
			);
		}
		case 'task:get': {
			const response = await apiRequest(this, { method: 'GET', path: taskPath(), itemIndex: i });
			// Live API: a known ID returns payload as a one-item list; an unknown ID returns no payload at all.
			const payload = response.payload as IDataObject | IDataObject[] | undefined;
			const task = Array.isArray(payload) ? payload[0] : (payload?.task as IDataObject | undefined) ?? payload;
			if (!task || !task.taskId) {
				throw new NodeOperationError(this.getNode(), 'No task found with this ID', {
					itemIndex: i,
					description: "Check the 'Task ID'. It may belong to another account or have been removed.",
				});
			}
			return task;
		}
		case 'task:create': {
			const extra = this.getNodeParameter('taskFields', i, {}) as IDataObject;
			return payloadOf(
				await apiRequest(this, {
					method: 'POST',
					path: '/tasks/create',
					body: compact({
						prospectIds: toList(this.getNodeParameter('prospectIds', i)),
						taskType: this.getNodeParameter('taskType', i) as string,
						priority: extra.priority,
						dueDate: extra.dueDate ? day(extra.dueDate) : undefined,
						taskNote: extra.taskNote,
					}),
					itemIndex: i,
				}),
			);
		}
		case 'task:complete': {
			const isCall = this.getNodeParameter('completeTaskType', i, 'other') === 'call';
			const callOutcome = isCall ? (this.getNodeParameter('callOutcome', i) as string) : undefined;
			const payload = payloadOf(
				await apiRequest(this, { method: 'POST', path: `${taskPath()}/complete`, body: compact({ callOutcome }), itemIndex: i }),
			) as IDataObject;
			return (payload.task ?? payload) as IDataObject;
		}
		case 'task:skip': {
			const payload = payloadOf(await apiRequest(this, { method: 'POST', path: `${taskPath()}/skip`, itemIndex: i })) as IDataObject;
			return (payload.task ?? payload) as IDataObject;
		}
		case 'task:snooze': {
			const payload = payloadOf(
				await apiRequest(this, {
					method: 'POST',
					path: `${taskPath()}/snooze`,
					body: { snoozeUntil: new Date(this.getNodeParameter('snoozeUntil', i) as string).toISOString() },
					itemIndex: i,
				}),
			) as IDataObject;
			return (payload.task ?? payload) as IDataObject;
		}
		case 'task:skipMany':
		case 'task:snoozeMany': {
			const taskIds = toList(this.getNodeParameter('taskIds', i));
			const max = operation === 'skipMany' ? 100 : 10000;
			if (taskIds.length > max) {
				throw new NodeOperationError(this.getNode(), `Too many task IDs: ${taskIds.length}`, {
					itemIndex: i,
					description: `Saleshandy takes up to ${max} tasks per call. Split the list with a Loop Over Items node.`,
				});
			}
			const body: IDataObject = { taskIds };
			if (operation === 'snoozeMany') body.snoozeUntil = new Date(this.getNodeParameter('snoozeUntil', i) as string).toISOString();
			return payloadOf(
				await apiRequest(this, {
					method: 'POST',
					path: operation === 'skipMany' ? '/tasks/bulk-skip' : '/tasks/bulk-snooze',
					body,
					itemIndex: i,
				}),
			);
		}
		case 'task:getBulkStatus': {
			const id = encodeURIComponent(this.getNodeParameter('bulkActionId', i) as string);
			return payloadOf(await apiRequest(this, { method: 'GET', path: `/tasks/bulk-status/${id}`, itemIndex: i }));
		}
		case 'task:getCounts': {
			const payload = payloadOf(await apiRequest(this, { method: 'GET', path: '/tasks/counts', itemIndex: i })) as IDataObject;
			const counts = (payload.counts ?? []) as IDataObject[];
			return Object.fromEntries(counts.map((c) => [String(c.status), c.count]));
		}
		case 'task:getAssignees': {
			const response = await apiRequest(this, { method: 'GET', path: '/tasks/assignee/list', itemIndex: i });
			return (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		}

		// ----- Inbox -----
		case 'inbox:getAll': {
			const f = this.getNodeParameter('inboxFilters', i, {}) as IDataObject;
			const simplify = this.getNodeParameter('simplify', i, true) as boolean;
			let owners = toList(f.owners);
			if (!owners.length) owners = await allTeamUserIds(this);
			const list = await paginate(
				this,
				{
					method: 'POST',
					path: '/unified-inbox/emails',
					body: compact({
						owners,
						search: f.search,
						sentiment: f.sentiment,
						isRead: f.isRead,
						emailAccountIds: toList(f.emailAccountIds),
						sequenceIds: toList(f.sequenceIds),
						startDate: f.startDate ? new Date(String(f.startDate)).toISOString() : undefined,
						endDate: f.endDate ? new Date(String(f.endDate)).toISOString() : undefined,
					}),
					location: 'body',
					pageKey: 'page',
					sizeKey: 'limit',
					pageSize: 100,
					itemsPath: 'payload.items',
					itemIndex: i,
				},
				limitOf(),
			);
			return simplify ? list.map(simplifyThread) : list;
		}
		case 'inbox:getThread': {
			const id = encodeURIComponent(this.getNodeParameter('threadId', i) as string);
			return payloadOf(await apiRequest(this, { method: 'GET', path: `/unified-inbox/emails/${id}`, itemIndex: i }));
		}
		case 'inbox:getEmail': {
			const thread = encodeURIComponent(this.getNodeParameter('threadId', i) as string);
			const email = encodeURIComponent(this.getNodeParameter('emailId', i) as string);
			return payloadOf(
				await apiRequest(this, { method: 'GET', path: `/unified-inbox/emails/${thread}/${email}`, itemIndex: i }),
			);
		}
		case 'inbox:reply': {
			const extra = this.getNodeParameter('replyFields', i, {}) as IDataObject;
			const to = toList(this.getNodeParameter('to', i));
			const response = await apiRequest(this, {
				method: 'POST',
				path: '/unified-inbox/emails/reply',
				body: compact({
					emailThreadId: this.getNodeParameter('threadId', i) as string,
					emailId: this.getNodeParameter('emailId', i) as string,
					content: this.getNodeParameter('content', i) as string,
					to,
					cc: toList(extra.cc),
					bcc: toList(extra.bcc),
					attachmentIds: toList(extra.attachmentIds),
					templateId: extra.templateId || undefined,
					unifiedScheduledId: extra.unifiedScheduledId || undefined,
				}),
				itemIndex: i,
			});
			return { sent: true, to, message: response.message };
		}
		case 'inbox:getUnreadCount': {
			const payload = payloadOf(
				await apiRequest(this, { method: 'GET', path: '/unified-inbox/unread-email-threads-count', itemIndex: i }),
			) as IDataObject;
			return { count: Number(payload.count ?? 0) };
		}
		case 'inbox:getCategories': {
			const response = await apiRequest(this, { method: 'GET', path: '/unibox/categories', itemIndex: i });
			return (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		}
		case 'inbox:getOutcomes': {
			const which = String((this.getNodeParameter('outcomeFilters', i, {}) as IDataObject).category ?? 'all');
			const categories = which === 'all' ? ['default', 'custom'] : [which];
			const out: IDataObject[] = [];
			for (const category of categories) {
				const items = await paginate(this, {
					method: 'GET',
					path: '/unified-inbox/outcome',
					qs: { category },
					location: 'qs',
					pageKey: 'page',
					sizeKey: 'pageSize',
					pageSize: 100,
					itemsPath: 'payload.items',
					itemIndex: i,
				});
				out.push(...items.map((o) => ({ ...o, category })));
			}
			return out;
		}

		// ----- Note -----
		case 'note:create': {
			const f = this.getNodeParameter('noteFields', i, {}) as IDataObject;
			return payloadOf(
				await apiRequest(this, {
					method: 'POST',
					path: '/notes',
					body: compact({
						prospectIds: toList(this.getNodeParameter('prospectIds', i)),
						content: this.getNodeParameter('content', i) as string,
						visibility: f.visibility ?? '1',
						status: f.status,
						attachmentIds: toList(f.attachmentIds),
					}),
					itemIndex: i,
				}),
			);
		}
		case 'note:update': {
			const f = this.getNodeParameter('noteFields', i, {}) as IDataObject;
			const id = encodeURIComponent(this.getNodeParameter('noteId', i) as string);
			return payloadOf(
				await apiRequest(this, {
					method: 'PATCH',
					path: `/notes/${id}`,
					body: compact({ content: f.content, visibility: f.visibility, status: f.status }),
					itemIndex: i,
				}),
			);
		}
		case 'note:uploadAttachment':
			return await upload(this, '/notes/attachments', i);

		// ----- Attachment -----
		case 'attachment:upload':
			return await upload(this, '/attachments', i);

		// ----- Analytics -----
		case 'analytics:getSequenceStats': {
			const sequenceId = decodeURIComponent(getId(this, 'sequenceId', i));
			return payloadOf(await apiRequest(this, { method: 'POST', path: '/analytics/stats', body: { sequenceId }, itemIndex: i }));
		}
		case 'analytics:getAccountStats': {
			const emailId = this.getNodeParameter('emailAccountId', i) as string;
			return payloadOf(
				await apiRequest(this, { method: 'POST', path: '/analytics/emailaccount/stats', body: { emailId }, itemIndex: i }),
			);
		}
		case 'analytics:getEngagement': {
			const sequenceIds = toList(this.getNodeParameter('sequenceIds', i, ''));
			if (!sequenceIds.length) {
				throw new NodeOperationError(this.getNode(), "The 'Sequence IDs' parameter is empty", {
					itemIndex: i,
					description: 'The engagement report needs at least one sequence ID.',
				});
			}
			return await paginate(
				this,
				{
					method: 'POST',
					path: '/analytics/consolidated-stats',
					body: {
						sequenceIds,
						startDate: day(this.getNodeParameter('startDate', i)),
						endDate: day(this.getNodeParameter('endDate', i)),
					},
					location: 'body',
					pageKey: 'pageNum',
					sizeKey: 'pageLimit',
					pageSize: 500,
					itemsPath: 'payload.data',
					itemIndex: i,
				},
				limitOf(),
			);
		}
		case 'analytics:getTeamStats': {
			const o = this.getNodeParameter('teamOptions', i, {}) as IDataObject;
			const type = this.getNodeParameter('reportType', i) as string;
			let userIds = toList(o.userIds);
			if (!userIds.length) userIds = await allTeamUserIds(this);
			return payloadOf(
				await apiRequest(this, {
					method: 'POST',
					path: '/analytics/team/stats',
					body: {
						userIds,
						startDate: isoOffset(this.getNodeParameter('startDate', i)),
						endDate: isoOffset(this.getNodeParameter('endDate', i)),
						countBy: o.countBy ?? 'absolute',
						type,
						orderBy: o.orderBy || (type === 'email' ? 'emailSent' : 'prospectAdded'),
						sortOrder: o.sortOrder ?? 'desc',
						limit: 100,
						page: 1,
					},
					itemIndex: i,
				}),
			);
		}
		case 'analytics:exportSentEmails': {
			const extra = this.getNodeParameter('exportFilters', i, {}) as IDataObject;
			const response = await apiRequest(this, {
				method: 'POST',
				path: '/analytics/email-sent-details',
				body: compact({
					sequenceIds: toList(extra.sequenceIds),
					startDate: day(this.getNodeParameter('startDate', i)),
					endDate: day(this.getNodeParameter('endDate', i)),
				}),
				itemIndex: i,
			});
			return { requested: true, message: response.message };
		}
	}
	throw new NodeOperationError(this.getNode(), `The operation "${operation}" is not supported`, { itemIndex: i });
}
