import type {
	IDataObject,
	ILoadOptionsFunctions,
	INodeListSearchResult,
	INodePropertyOptions,
} from 'n8n-workflow';
import { stepTypeLabel } from './common';
import { apiRequest, paginate } from './transport';

function currentId(ctx: ILoadOptionsFunctions, name: string): string {
	try {
		const value = ctx.getCurrentNodeParameter(name, { extractValue: true }) as string;
		return value ? encodeURIComponent(String(value)) : '';
	} catch {
		return '';
	}
}

const byName = (a: INodePropertyOptions, b: INodePropertyOptions) =>
	String(a.name).localeCompare(String(b.name));

export const listSearch = {
	async searchSequences(
		this: ILoadOptionsFunctions,
		filter?: string,
		paginationToken?: string,
	): Promise<INodeListSearchResult> {
		const page = paginationToken ? Number(paginationToken) : 1;
		const pageSize = 100;
		const response = await apiRequest(this, {
			method: 'GET',
			path: '/sequences',
			qs: {
				page,
				pageSize,
				sort: 'DESC',
				sortBy: 'sequence.createdAt',
				...(filter ? { sequenceName: filter } : {}),
			},
		});
		const list = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		return {
			results: list.map((s) => ({
				name: `${String(s.title)}${s.active === false ? ' (paused)' : ''}`,
				value: String(s.id),
			})),
			paginationToken: list.length === pageSize ? String(page + 1) : undefined,
		};
	},
};

export const loadOptions = {
	async getSteps(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const sequenceId = currentId(this, 'sequenceId');
		if (!sequenceId) return [];
		const response = await apiRequest(this, { method: 'GET', path: `/sequences/${sequenceId}/steps` });
		const steps = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		return steps
			.sort((a, b) => Number(a.number) - Number(b.number))
			.map((s) => ({
				name: `Step ${String(s.number)} · ${stepTypeLabel(s.type)} · day ${String(s.relativeDays ?? '?')}`,
				value: String(s.id),
			}));
	},

	async getVariants(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const sequenceId = currentId(this, 'sequenceId');
		const stepId = currentId(this, 'stepId');
		if (!sequenceId || !stepId) return [];
		const response = await apiRequest(this, {
			method: 'GET',
			path: `/sequences/${sequenceId}/steps/${stepId}`,
		});
		const variants = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		return variants.map((v, n) => {
			const payload = (v.payload ?? {}) as IDataObject;
			const label = String(payload.subject ?? payload.message ?? payload.connectionNote ?? '').slice(0, 60);
			return {
				name: `Variant ${String.fromCharCode(65 + n)}${label ? ` · ${label}` : ''}${v.status === 0 ? ' (paused)' : ''}`,
				value: String(v.id),
			};
		});
	},

	async getEmailAccounts(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const accounts = await paginate(this, {
			method: 'POST',
			path: '/email-accounts',
			body: {},
			location: 'body',
			pageKey: 'page',
			sizeKey: 'pageSize',
			pageSize: 100,
			itemsPath: 'payload.emails',
		});
		return accounts
			.map((a) => ({
				name: `${String(a.fromName ?? '')} <${String(a.fromEmail)}>`,
				value: String(a.id),
				description: a.status === 1 ? 'Active' : 'Not active',
			}))
			.sort(byName);
	},

	async getSchedules(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const response = await apiRequest(this, { method: 'GET', path: '/schedules' });
		const list = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		return list
			.map((s) => ({
				name: `${String(s.name)} (${String(s.timezone)})${s.isDefault ? ' · default' : ''}`,
				value: String(s.id),
			}))
			.sort(byName);
	},

	async getFieldLabels(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const response = await apiRequest(this, {
			method: 'GET',
			path: '/fields',
			qs: { systemFields: 'true' },
		});
		const list = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		return list
			.map((f) => ({ name: String(f.label), value: String(f.label), description: String(f.fieldType) }))
			.sort(byName);
	},

	async getFieldIds(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const response = await apiRequest(this, {
			method: 'GET',
			path: '/fields',
			qs: { systemFields: 'true' },
		});
		const list = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		return list
			.map((f) => ({ name: String(f.label), value: String(f.id), description: String(f.fieldType) }))
			.sort(byName);
	},

	async getCustomFieldIds(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const response = await apiRequest(this, {
			method: 'GET',
			path: '/fields',
			qs: { systemFields: 'true' },
		});
		const list = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		// Saleshandy returns every field whatever systemFields says; built-in fields carry a mapping name.
		return list
			.filter((f) => !f.mappingDefaultField)
			.map((f) => ({ name: String(f.label), value: String(f.id) }))
			.sort(byName);
	},

	async getTags(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const response = await apiRequest(this, { method: 'GET', path: '/prospects/tags' });
		const list = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		return list.map((t) => ({ name: String(t.name), value: String(t.name) })).sort(byName);
	},

	async getDncLists(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const lists = await paginate(this, {
			method: 'GET',
			path: '/dnc',
			qs: { sort: 'DESC', sortBy: 'updatedAt' },
			location: 'qs',
			pageKey: 'page',
			sizeKey: 'pageSize',
			pageSize: 100,
			itemsPath: 'payload',
		});
		return lists.map((l) => ({ name: String(l.name), value: String(l.id) })).sort(byName);
	},

	async getOutcomes(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const options: INodePropertyOptions[] = [];
		for (const category of ['default', 'custom']) {
			const items = await paginate(this, {
				method: 'GET',
				path: '/unified-inbox/outcome',
				qs: { category },
				location: 'qs',
				pageKey: 'page',
				sizeKey: 'pageSize',
				pageSize: 100,
				itemsPath: 'payload.items',
			});
			for (const o of items) options.push({ name: String(o.name), value: String(o.name) });
		}
		return options;
	},

	async getClients(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const clients = await paginate(this, {
			method: 'GET',
			path: '/clients',
			qs: { sort: 'ASC', sortBy: 'firstName' },
			location: 'qs',
			pageKey: 'page',
			sizeKey: 'pageSize',
			pageSize: 100,
			itemsPath: 'payload',
		});
		return clients.map((c) => ({
			name: `${String(c.firstName ?? '')} ${String(c.lastName ?? '')} · ${String(c.companyName ?? '')}`.trim(),
			value: String(c.id),
		}));
	},

	async getAssignees(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const response = await apiRequest(this, { method: 'GET', path: '/tasks/assignee/list' });
		const list = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		return list
			.map((u) => ({
				name: `${String(u.firstName ?? '')} ${String(u.lastName ?? '')}`.trim() || String(u.email),
				value: String(u.id),
				description: String(u.email ?? ''),
			}))
			.sort(byName);
	},

	async getTeamUsers(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const response = await apiRequest(this, { method: 'GET', path: '/user/team-member-list' });
		const teams = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
		const seen = new Map<string, INodePropertyOptions>();
		for (const team of teams) {
			for (const u of (team.users ?? []) as IDataObject[]) {
				seen.set(String(u.id), {
					name: String(u.userName ?? u.email),
					value: String(u.id),
					description: String(u.email ?? ''),
				});
			}
		}
		return [...seen.values()].sort(byName);
	},
};

/** All team user IDs, used when an inbox filter needs "owners" and the user left it empty. */
export async function allTeamUserIds(ctx: Parameters<typeof apiRequest>[0]): Promise<string[]> {
	const response = await apiRequest(ctx, { method: 'GET', path: '/user/team-member-list' });
	const teams = (Array.isArray(response.payload) ? response.payload : []) as IDataObject[];
	const ids = new Set<string>();
	for (const team of teams) for (const u of (team.users ?? []) as IDataObject[]) ids.add(String(u.id));
	return [...ids];
}
