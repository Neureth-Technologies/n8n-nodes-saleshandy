import type { IDataObject } from 'n8n-workflow';

const ACCOUNT_STATUS: Record<number, string> = { 0: 'inactive', 1: 'active', 2: 'suspended' };

function stripHtml(html: unknown, max = 240): string {
	return String(html ?? '')
		.replace(/<style[\s\S]*?<\/style>/gi, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, max);
}

const camel = (key: string) =>
	key
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+(.)/g, (_, c: string) => c.toUpperCase())
		.replace(/[^a-zA-Z0-9]/g, '');

/** A prospect with its field list flattened to { firstName, lastName, company, … }. */
export function simplifyProspect(p: IDataObject): IDataObject {
	const out: IDataObject = { id: p.id, email: p.email };
	for (const attr of (p.attributes ?? []) as IDataObject[]) {
		const key = camel(String(attr.key ?? ''));
		if (key && key !== 'email' && out[key] === undefined) out[key] = attr.value;
	}
	out.verificationStatus = p.verificationStatus;
	out.tags = ((p.tags ?? []) as IDataObject[]).map((t) => t.name);
	out.createdAt = p.createdAt;
	return out;
}

export function simplifyEmailAccount(a: IDataObject): IDataObject {
	return {
		id: a.id,
		fromName: a.fromName,
		fromEmail: a.fromEmail,
		status: ACCOUNT_STATUS[Number(a.status)] ?? a.status,
		provider: a.emailServiceProvider,
		healthScore: a.healthScore,
		sequences: ((a.sequences ?? []) as IDataObject[]).map((s) => s.title),
		createdAt: a.createdAt,
	};
}

export function simplifyThread(t: IDataObject): IDataObject {
	return {
		threadId: t.emailThreadId ?? t.hashId,
		emailId: t.emailId,
		subject: t.subject,
		fromName: t.fromName,
		fromEmail: t.fromEmail,
		sentAt: t.sentAt,
		isRead: t.isRead === 1 || t.isRead === true,
		sequenceName: t.sequenceName,
		category: t.categoryId,
		preview: stripHtml(t.content),
	};
}

const EVENT_TIME_KEYS = [
	'emailSentAt',
	'emailOpenedAt',
	'linkClickedAt',
	'replyReceiveAt',
	'replyReceivedAt',
	'emailBouncedAt',
	'unsubscribedAt',
	'prospectFinishedAt',
	'outcomeChangedAt',
	'actionAt',
];

/** One flat row per webhook event: who, which sequence, what happened, when. */
export function simplifyEvent(e: IDataObject): IDataObject {
	// Task events nest the prospect and sequence inside "task".
	const task = (e.task ?? {}) as IDataObject;
	const prospect = (e.prospect ?? task.prospect ?? {}) as IDataObject;
	const sequence = (e.sequence ?? task.sequence ?? {}) as IDataObject;
	let occurredAt: IDataObject[string];
	for (const key of EVENT_TIME_KEYS) {
		if (e[key] !== undefined) {
			occurredAt = e[key];
			break;
		}
	}
	if (occurredAt === undefined) {
		const anyAt = Object.keys(e).find((k) => /At$/.test(k) && typeof e[k] === 'string');
		occurredAt = anyAt ? e[anyAt] : undefined;
	}
	const out: IDataObject = {
		event: e.event,
		occurredAt,
		receivedAt: new Date().toISOString(),
		prospectEmail: prospect.email,
		prospectFirstName: prospect.firstName,
		prospectLastName: prospect.lastName,
		company: prospect.company,
		sequenceId: sequence.id,
		sequenceName: sequence.sequenceName ?? sequence.name,
		stepNumber: sequence.stepNumber,
		variant: sequence.variant,
		emailSubject: sequence.emailSubject,
		senderEmail: sequence.senderEmail,
		outcome: e.newOutcome ?? sequence.latestOutcome,
	};
	const extras = [
		'openCount',
		'clickCount',
		'link',
		'receivedReplyMessage',
		'conversationId',
		'bounceReason',
		'oldOutcome',
		'newOutcome',
	];
	for (const key of extras) if (e[key] !== undefined) out[key] = e[key];
	if (e.task) {
		Object.assign(out, {
			action: e.action,
			taskId: task.taskId,
			taskType: task.type,
			taskTitle: task.title,
			taskStatus: task.status,
			channel: task.channel,
		});
	}
	return out;
}
