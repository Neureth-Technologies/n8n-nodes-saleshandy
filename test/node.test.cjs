// Offline unit tests. Run `npm run build` first; these load the compiled files from dist/.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { simplifyProspect, simplifyEvent, simplifyThread } = require('../dist/nodes/Saleshandy/shared/simplify.js');
const { toList, compact } = require('../dist/nodes/Saleshandy/shared/common.js');
const { paginate, apiRequest } = require('../dist/nodes/Saleshandy/shared/transport.js');
const { SaleshandyTrigger, isSampleEvent, eventSelected } = require('../dist/nodes/Saleshandy/SaleshandyTrigger.node.js');

/** A fake context whose HTTP helper answers from a queue of { statusCode, body }. */
function fakeContext(responses) {
	const sent = [];
	return {
		sent,
		getNode: () => ({ name: 'Saleshandy', type: 'saleshandy', typeVersion: 1, parameters: {} }),
		helpers: {
			httpRequestWithAuthentication: async (_cred, options) => {
				sent.push(options);
				const next = responses.shift();
				return { statusCode: next.statusCode ?? 200, headers: next.headers ?? {}, body: next.body };
			},
		},
	};
}

test('toList accepts text, newlines and arrays', () => {
	assert.deepEqual(toList('a, b\nc'), ['a', 'b', 'c']);
	assert.deepEqual(toList(['x', ' y ']), ['x', 'y']);
	assert.deepEqual(toList(''), []);
});

test('compact drops empty values but keeps zero and false', () => {
	assert.deepEqual(compact({ a: '', b: undefined, c: [], d: 0, e: false, f: 'x' }), { d: 0, e: false, f: 'x' });
});

test('simplifyProspect flattens the field list', () => {
	const out = simplifyProspect({
		id: 'p1',
		email: 'jane@example.com',
		verificationStatus: 'valid',
		createdAt: '2026-01-01',
		attributes: [
			{ key: 'First Name', value: 'Jane' },
			{ key: 'Company Domain', value: 'example.com' },
			{ key: 'Email', value: 'jane@example.com' },
		],
		tags: [{ name: 'vip' }],
	});
	assert.equal(out.firstName, 'Jane');
	assert.equal(out.companyDomain, 'example.com');
	assert.deepEqual(out.tags, ['vip']);
});

test('simplifyEvent finds the event time and keeps event-specific fields', () => {
	const out = simplifyEvent({
		event: 'email-link-clicked',
		linkClickedAt: '2024-04-23T07:35:52.331Z',
		clickCount: '2',
		link: 'https://example.com',
		prospect: { email: 'jane@example.com', firstName: 'Jane' },
		sequence: { id: 's1', sequenceName: 'Outreach', stepNumber: '3', latestOutcome: 'Interested' },
	});
	assert.equal(out.occurredAt, '2024-04-23T07:35:52.331Z');
	assert.equal(out.link, 'https://example.com');
	assert.equal(out.outcome, 'Interested');
});

test('simplifyThread strips HTML into a short preview', () => {
	const out = simplifyThread({ emailThreadId: 't1', content: '<p>Hello <b>there</b></p>', isRead: 1 });
	assert.equal(out.preview, 'Hello there');
	assert.equal(out.isRead, true);
});

test('paginate stops when a bare-array page is short', async () => {
	const ctx = fakeContext([{ body: { payload: [{ id: 1 }, { id: 2 }] } }, { body: { payload: [{ id: 3 }] } }]);
	const out = await paginate(ctx, { method: 'GET', path: '/x', location: 'qs', pageKey: 'page', sizeKey: 'pageSize', pageSize: 2, itemsPath: 'payload' });
	assert.equal(out.length, 3);
	assert.equal(ctx.sent[1].qs.page, 2);
});

test('paginate follows meta.totalPages and respects the limit', async () => {
	const page = (n) => ({ body: { payload: { items: [{ n }, { n }], meta: { currentPage: n, totalPages: 5 } } } });
	const ctx = fakeContext([page(1), page(2), page(3)]);
	const out = await paginate(ctx, { method: 'POST', path: '/x', body: {}, location: 'body', pageKey: 'page', sizeKey: 'limit', pageSize: 2, itemsPath: 'payload.items' }, 5);
	assert.equal(out.length, 5);
	assert.equal(ctx.sent.length, 3);
	assert.equal(ctx.sent[2].body.page, 3);
});

test('paginate uses offsets and hasMore for skip/take lists', async () => {
	const ctx = fakeContext([
		{ body: { payload: { notes: [{}, {}], pagination: { hasMore: true } } } },
		{ body: { payload: { notes: [{}], pagination: { hasMore: false } } } },
	]);
	const out = await paginate(ctx, { method: 'GET', path: '/n', location: 'qs', pageKey: 'skip', sizeKey: 'take', pageSize: 2, mode: 'offset', itemsPath: 'payload.notes' });
	assert.equal(out.length, 3);
	assert.equal(ctx.sent[1].qs.skip, 2);
});

test('apiRequest retries a 429 and then succeeds', async () => {
	const ctx = fakeContext([{ statusCode: 429, body: { message: 'slow down' }, headers: { 'retry-after': '1' } }, { body: { payload: { ok: true } } }]);
	const out = await apiRequest(ctx, { method: 'GET', path: '/x' });
	assert.equal(out.payload.ok, true);
	assert.equal(ctx.sent.length, 2);
});

test('apiRequest explains a rejected API key', async () => {
	const ctx = fakeContext([{ statusCode: 400, body: { error: true, type: 'auth', code: 1001, message: 'Invalid token' } }]);
	await assert.rejects(apiRequest(ctx, { method: 'GET', path: '/x' }), /rejected the API key/);
});

test('trigger rejects, filters and de-duplicates deliveries', async () => {
	const trigger = new SaleshandyTrigger();
	const store = { secret: 's3cret' };
	const replies = [];
	const deliver = (headers, body) =>
		trigger.webhook.call({
			getMode: () => 'webhook',
			getWorkflowStaticData: () => store,
			getHeaderData: () => headers,
			getRequestObject: () => ({ body }),
			getResponseObject: () => ({ status: (code) => ({ json: (j) => replies.push([code, j]) }) }),
			getNodeParameter: (name, fallback) => ({ events: ['reply-received'], options: {} })[name] ?? fallback,
			helpers: { returnJsonArray: (d) => (Array.isArray(d) ? d : [d]).map((json) => ({ json })) },
		});
	const event = { event: 'reply-received', replyReceiveAt: '2024-01-01T00:00:00Z', prospect: { email: 'a@example.com' }, sequence: { id: '1' } };
	const ok = { 'x-n8n-saleshandy-check': 's3cret' };

	assert.equal((await deliver({}, event)).noWebhookResponse, true);
	assert.equal(replies[0][0], 401);
	assert.equal((await deliver(ok, event)).workflowData[0].length, 1);
	assert.equal((await deliver(ok, event)).workflowData, undefined);
	assert.equal((await deliver(ok, { ...event, event: 'email-opened' })).workflowData, undefined);
});

// Shapes below mirror real deliveries captured from Saleshandy on 5 Dec 2026 (values replaced with examples).
const sample = { event: 'prospect-outcome-updated', newOutcome: 'Interested', prospect: { email: 'piyush@example.com' }, sequence: { id: '139223' }, user: { email: 'john.doe@example.com', shAccountId: 12345678 } };
const taskEvent = {
	event: 'custom-task-updated', action: 'completed', actionAt: '2026-12-05T15:13:15.000Z',
	user: { email: 'owner@example.com', shAccountId: 1 },
	task: { taskId: 't1', type: 'custom', title: 'Manual', status: 'completed', channel: 'custom', sequence: { id: 's1', name: 'Outreach' }, prospect: { email: 'jane@example.com', firstName: 'Jane' } },
};

test('Saleshandy sample event is recognised', () => {
	assert.equal(isSampleEvent(sample), true);
	assert.equal(isSampleEvent(taskEvent), false);
});

test('"Task Updated" also matches channel-specific task events', () => {
	assert.equal(eventSelected(['task-updated'], 'custom-task-updated'), true);
	assert.equal(eventSelected(['task-updated'], 'call-task-updated'), true);
	assert.equal(eventSelected(['task-updated'], 'bulk-task-updated'), false);
	assert.equal(eventSelected(['reply-received'], 'custom-task-updated'), false);
});

test('task events are simplified from the nested task object', () => {
	const out = simplifyEvent(taskEvent);
	assert.equal(out.prospectEmail, 'jane@example.com');
	assert.equal(out.sequenceName, 'Outreach');
	assert.equal(out.taskStatus, 'completed');
	assert.equal(out.occurredAt, '2026-12-05T15:13:15.000Z');
	assert.ok(out.receivedAt);
});

test('sample is skipped on live workflows but shown while testing', async () => {
	const trigger = new SaleshandyTrigger();
	const deliver = (mode) =>
		trigger.webhook.call({
			getMode: () => mode,
			getWorkflowStaticData: () => ({}),
			getHeaderData: () => ({}),
			getRequestObject: () => ({ body: sample }),
			getResponseObject: () => ({ status: () => ({ json: () => {} }) }),
			getNodeParameter: (name, fallback) => ({ events: ['prospect-outcome-updated'], options: {} })[name] ?? fallback,
			helpers: { returnJsonArray: (d) => (Array.isArray(d) ? d : [d]).map((json) => ({ json })) },
		});
	assert.equal((await deliver('webhook')).workflowData, undefined);
	assert.equal((await deliver('manual')).workflowData[0].length, 1);
});

// n8n manual review, 8 Dec 2026: optional inputs in collections, required where needed, no notices.
const { Saleshandy } = require('../dist/nodes/Saleshandy/Saleshandy.node.js');
const { executeSequence } = require('../dist/nodes/Saleshandy/resources/sequence.js');

const shownFor = (prop, resource, operation) => {
	const show = prop.displayOptions?.show ?? {};
	return (show.resource ?? []).includes(resource) && (show.operation ?? []).includes(operation);
};
const props = () => new Saleshandy().description.properties;

test('no notices on the node forms', () => {
	const all = [...props(), ...new SaleshandyTrigger().description.properties];
	assert.deepEqual(all.filter((p) => p.type === 'notice').map((p) => p.name), []);
});

test('optional inputs sit in collections', () => {
	const list = props();
	assert.equal(list.some((p) => p.name === 'tagSearch' || p.name === 'startPaused'), false);
	const tagFilters = list.find((p) => p.name === 'tagFilters');
	assert.equal(tagFilters.type, 'collection');
	assert.ok(shownFor(tagFilters, 'prospect', 'getTags'));
	assert.ok(tagFilters.options.some((o) => o.name === 'search'));
	const createExtra = list.find((p) => p.name === 'additionalFields' && shownFor(p, 'sequence', 'create'));
	const startPaused = createExtra.options.find((o) => o.name === 'startPaused');
	assert.equal(startPaused.default, true);
});

test('engagement report requires sequence IDs; the export keeps them optional', () => {
	const list = props();
	const ids = list.filter((p) => p.name === 'sequenceIds' && p.displayOptions?.show?.resource?.includes('analytics'));
	assert.equal(ids.length, 1);
	assert.equal(ids[0].required, true);
	assert.deepEqual(ids[0].displayOptions.show.operation, ['getEngagement']);
	const exportFilters = list.find((p) => p.name === 'exportFilters');
	assert.equal(exportFilters.type, 'collection');
	assert.ok(shownFor(exportFilters, 'analytics', 'exportSentEmails'));
	assert.ok(exportFilters.options.some((o) => o.name === 'sequenceIds' && !o.required));
});

test('Sequence → Create pauses unless Start Paused is switched off', async () => {
	const run = async (additionalFields) => {
		const ctx = fakeContext([{ body: { payload: { sequenceId: 'seq1' } } }, { body: { message: 'ok' } }]);
		ctx.getNodeParameter = (name, _i, fallback) => ({ title: 'Test', additionalFields })[name] ?? fallback;
		const out = await executeSequence.call(ctx, 'create', 0);
		return { out, calls: ctx.sent.map((o) => `${o.method} ${o.url}`) };
	};
	const byDefault = await run({});
	assert.equal(byDefault.out.status, 'paused');
	assert.equal(byDefault.calls.length, 2);
	assert.match(byDefault.calls[1], /\/sequences\/status$/);

	const switchedOff = await run({ startPaused: false });
	assert.equal(switchedOff.out.status, 'active');
	assert.equal(switchedOff.calls.length, 1);
});

test('trigger delete clears stored values, and reactivation restores them', async () => {
	const trigger = new SaleshandyTrigger();
	const url = 'https://n8n.example.com/webhook/abc/webhook';
	const store = { webhookId: 'w1', secret: 's3cret', seen: ['x'] };
	const ctx = (responses) => ({
		...fakeContext(responses),
		getNodeWebhookUrl: () => url,
		getNodeParameter: (name) => ({ events: ['reply-received'] })[name],
		getWorkflowStaticData: () => store,
	});

	assert.equal(await trigger.webhookMethods.default.delete.call(ctx([])), true);
	assert.equal(store.webhookId, undefined);
	assert.equal(store.secret, undefined);
	assert.equal(store.seen, undefined);

	const exists = await trigger.webhookMethods.default.checkExists.call(
		ctx([
			{ body: { payload: { webhooks: [{ id: 'w1', name: 'n8n · My flow' }] } } },
			{
				body: {
					payload: {
						id: 'w1',
						webhookUrl: url,
						webhookEvent: ['reply-received'],
						status: 'active',
						headers: { 'X-N8n-Saleshandy-Check': 's3cret' },
					},
				},
			},
		]),
	);
	assert.equal(exists, true);
	assert.equal(store.webhookId, 'w1');
	assert.equal(store.secret, 's3cret');
});
