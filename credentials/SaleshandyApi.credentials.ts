import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

export class SaleshandyApi implements ICredentialType {
	name = 'saleshandyApi';

	displayName = 'Saleshandy API';

	icon: Icon = {
		light: 'file:../nodes/Saleshandy/saleshandy.svg',
		dark: 'file:../nodes/Saleshandy/saleshandy.dark.svg',
	};

	documentationUrl =
		'https://github.com/Neureth-Technologies/n8n-nodes-saleshandy#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'Create one in Saleshandy under Settings → API Key → Create API Key. Saleshandy shows the key only once.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'x-api-key': '={{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://open-api.saleshandy.com/v1',
			url: '/user/team-member-list',
			method: 'GET',
		},
	};
}
