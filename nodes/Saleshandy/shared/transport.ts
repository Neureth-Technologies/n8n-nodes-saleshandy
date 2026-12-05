import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IN8nHttpFullResponse,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, sleep } from 'n8n-workflow';

export const BASE_URL = 'https://open-api.saleshandy.com/v1';

export type SaleshandyContext =
	| IExecuteFunctions
	| ILoadOptionsFunctions
	| IHookFunctions
	| IWebhookFunctions;

const RETRY_STATUSES = [429, 502, 503, 504];
const MAX_RETRIES = 3;

function messageFrom(body: unknown): string {
	if (!body || typeof body !== 'object') {
		return typeof body === 'string' ? body.slice(0, 300) : '';
	}
	const b = body as IDataObject;
	const msg = b.message ?? b.detail ?? b.error;
	if (Array.isArray(msg)) return msg.join('; ');
	return typeof msg === 'string' ? msg : '';
}

/**
 * Turns a Saleshandy (or Cloudflare) failure into an error that says what happened and what to do.
 * Saleshandy sometimes answers a bad API key with 400 instead of 401, and its firewall answers
 * blocked clients with a Cloudflare 1010 page; both are recognised here.
 */
function toNodeError(
	ctx: SaleshandyContext,
	statusCode: number,
	body: unknown,
	itemIndex?: number,
): NodeApiError {
	const b = (body && typeof body === 'object' ? body : { raw: body }) as JsonObject;
	const text = messageFrom(body);
	const code = (b.code ?? b.error_code) as number | string | undefined;
	const isCloudflare =
		Number(code) === 1010 || (typeof body === 'string' && body.includes('Cloudflare'));

	let message = text || `Saleshandy answered with status ${statusCode}`;
	let description = 'Check the values sent to Saleshandy and try again.';

	if (isCloudflare) {
		message = "Saleshandy's firewall refused the request";
		description =
			"Saleshandy's Cloudflare protection blocked this call (error 1010). Your API key was not checked. Contact Saleshandy support and mention the n8n integration.";
	} else if (
		statusCode === 401 ||
		(Number(code) === 1001 && /token|api key|unauthori/i.test(text)) ||
		b.type === 'auth'
	) {
		message = 'Saleshandy rejected the API key';
		description =
			'Open the Saleshandy credential and paste a current key from Saleshandy → Settings → API Key.';
	} else if (/permission|upgrade|your plan|not allowed/i.test(text)) {
		description =
			"Saleshandy says this account or user can't do this. It may need a higher Saleshandy plan or an admin role.";
	} else if (statusCode === 403) {
		description =
			"The key's user may not have permission for this. Ask a Saleshandy admin, or use a key from an admin account.";
	} else if (statusCode === 404) {
		description = 'Check the ID. It may belong to another account, or the record may no longer exist.';
	} else if (/another action is currently in progress/i.test(text)) {
		message = 'Saleshandy is still running an earlier bulk task action';
		description =
			'Saleshandy runs one bulk task action at a time. Check the earlier one with Task → Get Bulk Status and try again when it has finished.';
	} else if (statusCode === 429 || /rate limit/i.test(text)) {
		message = 'Saleshandy is limiting how fast requests can be sent';
		description =
			'Wait a minute and run again, or switch on "Retry On Fail" in this node\'s settings.';
	} else if (statusCode >= 500) {
		description = 'Saleshandy had trouble answering. Try again in a few minutes.';
	}

	return new NodeApiError(ctx.getNode(), b, {
		message,
		description,
		httpCode: String(statusCode),
		itemIndex,
	});
}

export interface RequestArgs {
	method: IHttpRequestMethods;
	path: string;
	qs?: IDataObject;
	body?: IDataObject | IDataObject[] | FormData;
	itemIndex?: number;
}

/** One authenticated call to Saleshandy, retried on 429/502/503/504 with growing waits. */
export async function apiRequest(ctx: SaleshandyContext, args: RequestArgs): Promise<IDataObject> {
	const isForm = typeof FormData !== 'undefined' && args.body instanceof FormData;
	const options: IHttpRequestOptions = {
		method: args.method,
		url: `${BASE_URL}${args.path}`,
		qs: args.qs,
		headers: { Accept: 'application/json' },
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		arrayFormat: 'repeat',
	};
	if (args.body !== undefined) {
		options.body = args.body as IDataObject;
		if (!isForm) options.json = true;
	} else {
		options.json = true;
	}

	for (let attempt = 0; ; attempt++) {
		let response: IN8nHttpFullResponse;
		try {
			response = (await ctx.helpers.httpRequestWithAuthentication.call(
				ctx,
				'saleshandyApi',
				options,
			)) as IN8nHttpFullResponse;
		} catch (error) {
			throw new NodeApiError(ctx.getNode(), error as JsonObject, {
				message: 'Could not reach Saleshandy',
				description: 'Check the network connection from n8n to open-api.saleshandy.com.',
				itemIndex: args.itemIndex,
			});
		}

		const status = response.statusCode;
		let body = response.body as unknown;
		if (typeof body === 'string' && body.trim().startsWith('{')) {
			try {
				body = JSON.parse(body);
			} catch {
				// keep the raw text
			}
		}

		if (status >= 200 && status < 300) {
			if (body && typeof body === 'object') return body as IDataObject;
			return { message: typeof body === 'string' ? body : '' };
		}

		// Saleshandy reports its rate limit as HTTP 400 "Rate Limit exceeded", not 429.
		const rateLimited = status === 429 || /rate limit/i.test(messageFrom(body));
		// Saleshandy runs one bulk task action at a time and refuses others meanwhile.
		const busy = /another action is currently in progress/i.test(messageFrom(body));
		if ((RETRY_STATUSES.includes(status) || rateLimited || busy) && attempt < MAX_RETRIES) {
			const retryAfter = Number((response.headers ?? {})['retry-after']);
			const waitMs =
				Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= 60
					? retryAfter * 1000
					: (rateLimited || busy ? 10000 : 1000) * 2 ** attempt;
			await sleep(waitMs);
			continue;
		}

		throw toNodeError(ctx, status, body, args.itemIndex);
	}
}

/** Reads a dot path such as "payload.items" from a response. */
export function pick(obj: unknown, path: string): unknown {
	if (!path) return obj;
	return path.split('.').reduce<unknown>((acc, key) => {
		if (acc && typeof acc === 'object') return (acc as IDataObject)[key];
		return undefined;
	}, obj);
}

export interface PageSpec {
	method: IHttpRequestMethods;
	path: string;
	qs?: IDataObject;
	body?: IDataObject;
	/** Where the paging keys go. */
	location: 'qs' | 'body';
	pageKey: string;
	sizeKey: string;
	pageSize: number;
	/** "page" counts pages from 1; "offset" counts records from 0 (skip/take). */
	mode?: 'page' | 'offset';
	/** Dot path to the array of records in the response. */
	itemsPath: string;
	itemIndex?: number;
}

function hasMorePages(response: IDataObject, spec: PageSpec, page: number, got: number): boolean {
	const payload = (response.payload ?? {}) as IDataObject;
	const meta = (payload.meta ?? payload.pagination) as IDataObject | undefined;
	if (meta) {
		if (typeof meta.hasMore === 'boolean') return meta.hasMore;
		if (meta.totalPages !== undefined && meta.currentPage !== undefined) {
			return Number(meta.currentPage) < Number(meta.totalPages);
		}
		if ('nextPage' in meta) {
			const next = Number(meta.nextPage);
			return Number.isFinite(next) && next > page && got > 0;
		}
	}
	return got >= spec.pageSize;
}

/**
 * Reads every page (or stops at `limit`). Saleshandy uses at least five paging layouts;
 * each operation describes its own with a PageSpec.
 */
export async function paginate(
	ctx: SaleshandyContext,
	spec: PageSpec,
	limit?: number,
): Promise<IDataObject[]> {
	const results: IDataObject[] = [];
	const offsetMode = spec.mode === 'offset';
	let position = offsetMode ? 0 : 1;

	for (let guard = 0; guard < 2000; guard++) {
		const paging = { [spec.pageKey]: position, [spec.sizeKey]: spec.pageSize };
		const response = await apiRequest(ctx, {
			method: spec.method,
			path: spec.path,
			qs: spec.location === 'qs' ? { ...(spec.qs ?? {}), ...paging } : spec.qs,
			body: spec.location === 'body' ? { ...(spec.body ?? {}), ...paging } : spec.body,
			itemIndex: spec.itemIndex,
		});
		const items = pick(response, spec.itemsPath);
		const list = Array.isArray(items) ? (items as IDataObject[]) : [];
		results.push(...list);

		if (limit !== undefined && results.length >= limit) return results.slice(0, limit);
		if (list.length === 0) break;
		if (!hasMorePages(response, spec, position, list.length)) break;
		position = offsetMode ? position + list.length : position + 1;
	}
	return limit !== undefined ? results.slice(0, limit) : results;
}

export interface WaitResult {
	finished: boolean;
	status: IDataObject;
	waitedSeconds: number;
}

/** Polls a Saleshandy job status endpoint until it reports completion or the time limit passes. */
export async function waitForJob(
	ctx: SaleshandyContext,
	statusPath: string,
	maxWaitSeconds: number,
	itemIndex?: number,
): Promise<WaitResult> {
	const gaps = [2, 3, 5, 8, 10];
	let waited = 0;
	let status: IDataObject = {};
	for (let n = 0; ; n++) {
		const response = await apiRequest(ctx, { method: 'GET', path: statusPath, itemIndex });
		status = (response.payload ?? response) as IDataObject;
		if (status.isCompleted === true) return { finished: true, status, waitedSeconds: waited };
		const gap = gaps[Math.min(n, gaps.length - 1)];
		if (waited + gap > maxWaitSeconds) return { finished: false, status, waitedSeconds: waited };
		await sleep(gap * 1000);
		waited += gap;
	}
}
