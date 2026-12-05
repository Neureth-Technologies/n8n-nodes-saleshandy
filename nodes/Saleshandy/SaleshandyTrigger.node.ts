import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { generateSecureToken, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { simplifyEvent } from './shared/simplify';
import { apiRequest, paginate } from './shared/transport';

/** Header Saleshandy adds to every delivery; its value is generated per webhook and kept in n8n. */
const CHECK_HEADER = 'X-N8n-Saleshandy-Check';
const MAX_REMEMBERED = 500;

const EVENTS = [
	{ name: 'Call Task Updated', value: 'call-task-updated', action: 'On call task updated' },
	{ name: 'Custom Task Updated', value: 'custom-task-updated', action: 'On custom task updated' },
	{ name: 'Email Account Disconnected', value: 'email-account-disconnected', action: 'On email account disconnected' },
	{ name: 'Email Account Paused', value: 'email-account-paused', action: 'On email account paused' },
	{ name: 'Email Bounced', value: 'email-bounced', action: 'On email bounced' },
	{ name: 'Email Link Clicked', value: 'email-link-clicked', action: 'On email link clicked' },
	{ name: 'Email Opened', value: 'email-opened', action: 'On email opened' },
	{ name: 'Email Sent', value: 'email-sent', action: 'On email sent' },
	{ name: 'Inbox Test Completed', value: 'inbox-analyser-test-completed', action: 'On inbox test completed' },
	{ name: 'LinkedIn Task Updated', value: 'linkedin-task-updated', action: 'On LinkedIn task updated' },
	{ name: 'Prospect Finished', value: 'prospect-finished', action: 'On prospect finished' },
	{ name: 'Prospect Outcome Changed', value: 'prospect-outcome-updated', action: 'On prospect outcome changed' },
	{ name: 'Prospect Unsubscribed', value: 'prospect-unsubscribed', action: 'On prospect unsubscribed' },
	{ name: 'Reply Received', value: 'reply-received', action: 'On reply received', description: 'Sequence replies only, not replies sent from the unified inbox' },
	{ name: 'Sequence Paused', value: 'sequence-paused', action: 'On sequence paused' },
	{ name: 'Task Created', value: 'task-created', action: 'On task created' },
	{ name: 'Task Updated', value: 'task-updated', action: 'On task updated' },
	{ name: 'Tasks Updated in Bulk', value: 'bulk-task-updated', action: 'On tasks updated in bulk' },
	{ name: 'WhatsApp Task Updated', value: 'whatsapp-task-updated', action: 'On WhatsApp task updated' },
];

const sameSet = (a: unknown, b: string[]) => {
	const left = (Array.isArray(a) ? a : []).map(String).sort();
	const right = [...b].sort();
	return left.length === right.length && left.every((v, n) => v === right[n]);
};

function webhookName(ctx: IHookFunctions, url: string): string {
	const workflow = ctx.getWorkflow();
	const base = `n8n · ${workflow.name ?? workflow.id ?? 'workflow'}`.slice(0, 90);
	return url.includes('/webhook-test/') ? `${base} (test)` : base;
}

/**
 * Finds an active Saleshandy webhook for this URL and event set. The list endpoint returns only
 * id and name, so each candidate is fetched; webhooks named by this node are checked first.
 * Paused webhooks are skipped: Saleshandy's API cannot resume them.
 */
async function findWebhook(ctx: IHookFunctions, url: string, events: string[]): Promise<IDataObject | undefined> {
	const list = await paginate(ctx, {
		method: 'GET',
		path: '/webhook',
		location: 'qs',
		pageKey: 'page',
		sizeKey: 'pageSize',
		pageSize: 100,
		itemsPath: 'payload.webhooks',
	});
	const ordered = [...list].sort(
		(a, b) => Number(!String(a.name ?? '').startsWith('n8n')) - Number(!String(b.name ?? '').startsWith('n8n')),
	);
	for (const item of ordered) {
		const response = await apiRequest(ctx, {
			method: 'GET',
			path: `/webhook/${encodeURIComponent(String(item.id))}`,
		});
		const hook = (response.payload ?? {}) as IDataObject;
		if (
			hook.webhookUrl === url &&
			sameSet(hook.webhookEvent, events) &&
			String(hook.status ?? '').toLowerCase() !== 'paused'
		) {
			return hook;
		}
	}
	return undefined;
}

/**
 * Saleshandy sends one sample event (prospect "Piyush", user john.doe@example.com, account 12345678)
 * when a webhook is created or re-enabled. Recognised here so live workflows don't act on it.
 */
export function isSampleEvent(event: IDataObject): boolean {
	const user = (event.user ?? {}) as IDataObject;
	return String(user.shAccountId) === '12345678' && String(user.email) === 'john.doe@example.com';
}

/** "Task Updated" also covers the channel-specific task events Saleshandy actually sends. */
export function eventSelected(selected: string[], event: string): boolean {
	if (selected.includes(event)) return true;
	return selected.includes('task-updated') && /-task-updated$/.test(event) && event !== 'bulk-task-updated';
}

/** A stable fingerprint of one event, so retried deliveries can be dropped. */
function fingerprint(event: IDataObject): string {
	const task = (event.task ?? {}) as IDataObject;
	const prospect = (event.prospect ?? task.prospect ?? {}) as IDataObject;
	const sequence = (event.sequence ?? task.sequence ?? {}) as IDataObject;
	const at = Object.keys(event)
		.filter((k) => /At$/.test(k))
		.map((k) => String(event[k]))
		.join('|');
	return [event.event, prospect.email, sequence.id, sequence.stepID, at, event.openCount, event.clickCount, event.newOutcome, task.taskId, event.action]
		.map((v) => String(v ?? ''))
		.join('#');
}

export class SaleshandyTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Saleshandy Trigger',
		name: 'saleshandyTrigger',
		icon: { light: 'file:saleshandy.svg', dark: 'file:saleshandy.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].map((e) => e.replace(/-/g, " ")).join(", ")}}',
		description: 'Automate Saleshandy sequences, prospects, replies, tasks and analytics, and start workflows on replies, opens, clicks and more',
		defaults: { name: 'Saleshandy Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'saleshandyApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					"Saleshandy's API can't delete webhooks. When you switch this workflow off for good, delete its webhook in Saleshandy → Settings → Webhook. It is named \"n8n · \" followed by this workflow's name. Otherwise Saleshandy keeps sending to it and emails you about failed deliveries.",
				name: 'deleteNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['reply-received'],
				options: EVENTS,
				description: 'The Saleshandy events that start this workflow',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Ignore Saleshandy Sample Event',
						name: 'ignoreSample',
						type: 'boolean',
						default: true,
						description:
							'Whether to skip the sample event (prospect "Piyush") Saleshandy sends when a webhook is created or switched back on. It is always shown while you test in n8n.',
					},
					{
						displayName: 'Ignore Repeats',
						name: 'ignoreRepeats',
						type: 'boolean',
						default: true,
						description:
							'Whether to drop an event identical to one received recently. Saleshandy retries failed deliveries, so the same event can arrive twice.',
					},
					{
						displayName: 'Simplify',
						name: 'simplify',
						type: 'boolean',
						default: true,
						description: 'Whether to return a simplified version of the response instead of the raw data',
					},
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default');
				if (!url) return false;
				const events = this.getNodeParameter('events') as string[];
				const data = this.getWorkflowStaticData('node');
				const match = await findWebhook(this, url, events);
				if (!match) return false;
				data.webhookId = match.id;
				const headers = (match.headers ?? {}) as IDataObject;
				const secret = Object.entries(headers).find(([k]) => k.toLowerCase() === CHECK_HEADER.toLowerCase())?.[1];
				if (typeof secret === 'string' && secret) data.secret = secret;
				return true;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default');
				if (!url) return false;
				const events = this.getNodeParameter('events') as string[];
				const data = this.getWorkflowStaticData('node');
				const secret = generateSecureToken();
				const name = webhookName(this, url);
				const response = await apiRequest(this, {
					method: 'POST',
					path: '/webhook/create',
					body: { name, webhookUrl: url, webhookEvent: events, headers: { [CHECK_HEADER]: secret } },
				});
				const hook = (response.payload ?? {}) as IDataObject;
				data.webhookId = hook.id;
				data.secret = secret;

				const test = (hook.testDelivery ?? {}) as IDataObject;
				if (String(hook.status).toLowerCase() === 'paused' && String(test.status).toLowerCase() === 'failed') {
					throw new NodeOperationError(this.getNode(), 'Saleshandy could not reach this n8n webhook, so it left the webhook paused', {
						description: `Saleshandy tests every new webhook and keeps it paused if the test fails, and its API cannot resume it. Make sure ${url} is reachable from the internet, delete the paused webhook "${name}" in Saleshandy → Settings → Webhook, then activate again.`,
					});
				}
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				// Saleshandy's API has no delete or pause for webhooks. Keep what we know, so switching the
				// workflow on again reuses the same webhook instead of creating a second one.
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const data = this.getWorkflowStaticData('node');
		const headers = this.getHeaderData();
		const expected = typeof data.secret === 'string' ? data.secret : '';
		const received = headers[CHECK_HEADER.toLowerCase()];
		if (expected && received !== expected) {
			const res = this.getResponseObject();
			res.status(401).json({ message: 'Missing or wrong secret header' });
			return { noWebhookResponse: true };
		}

		const raw = this.getRequestObject().body as unknown;
		const list = (Array.isArray(raw) ? raw : [raw]).filter((e) => e && typeof e === 'object') as IDataObject[];
		const events = this.getNodeParameter('events') as string[];
		const options = this.getNodeParameter('options', {}) as IDataObject;
		const ignoreRepeats = options.ignoreRepeats !== false;
		const ignoreSample = options.ignoreSample !== false && this.getMode() !== 'manual';
		const simplify = options.simplify !== false;

		const seen = (Array.isArray(data.seen) ? data.seen : []) as string[];
		const out: IDataObject[] = [];
		for (const event of list) {
			if (!eventSelected(events, String(event.event ?? ''))) continue;
			if (ignoreSample && isSampleEvent(event)) continue;
			if (ignoreRepeats) {
				const key = fingerprint(event);
				if (seen.includes(key)) continue;
				seen.push(key);
			}
			out.push(simplify ? simplifyEvent(event) : event);
		}
		if (ignoreRepeats) data.seen = seen.slice(-MAX_REMEMBERED);

		if (!out.length) return { webhookResponse: { received: true } };
		return { workflowData: [this.helpers.returnJsonArray(out)] };
	}
}
