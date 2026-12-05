import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { executeProspect, importProspects, prospectFields, prospectOperations } from './resources/prospect';
import { executeSequence, sequenceFields, sequenceOperations } from './resources/sequence';
import { executeSetup, setupFields, setupOperations } from './resources/setup';
import {
	executeStep,
	executeSubsequence,
	stepFields,
	stepOperations,
	subsequenceFields,
	subsequenceOperations,
} from './resources/step';
import { executeWork, workFields, workOperations } from './resources/work';
import { listSearch, loadOptions } from './shared/methods';

/** Keeps n8n's own errors as they are (they carry the HTTP details) and wraps anything else. */
function asNodeError(ctx: IExecuteFunctions, error: unknown, itemIndex?: number): NodeApiError | NodeOperationError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) return error;
	return new NodeOperationError(ctx.getNode(), error as Error, { itemIndex });
}

/*
 * Programmatic style, because several operations need more than one dependent call:
 * imports and reconnects wait on Saleshandy's job-status endpoints, variant edits look up the
 * step's channel first, and "Return All" follows six different paging layouts.
 */
export class Saleshandy implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Saleshandy',
		name: 'saleshandy',
		icon: { light: 'file:saleshandy.svg', dark: 'file:saleshandy.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Automate Saleshandy sequences, prospects, replies, tasks and analytics, and start workflows on replies, opens, clicks and more',
		defaults: { name: 'Saleshandy' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'saleshandyApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Analytic', value: 'analytics' },
					{ name: 'Attachment', value: 'attachment' },
					{ name: 'Client', value: 'client', description: 'Agency clients' },
					{ name: 'Custom Field', value: 'field' },
					{ name: 'Do-Not-Contact List', value: 'doNotContact' },
					{ name: 'Email Account', value: 'emailAccount' },
					{ name: 'Inbox', value: 'inbox', description: 'The unified inbox of replies' },
					{ name: 'Note', value: 'note' },
					{ name: 'Prospect', value: 'prospect' },
					{ name: 'Schedule', value: 'schedule' },
					{ name: 'Sequence', value: 'sequence' },
					{ name: 'Step', value: 'step' },
					{ name: 'Subsequence', value: 'subsequence' },
					{ name: 'Task', value: 'task' },
					{ name: 'Team Member', value: 'teamMember' },
				],
				default: 'prospect',
			},
			sequenceOperations,
			stepOperations,
			subsequenceOperations,
			prospectOperations,
			...setupOperations,
			...workOperations,
			...sequenceFields,
			...stepFields,
			...subsequenceFields,
			...prospectFields,
			...setupFields,
			...workFields,
		],
	};

	methods = { listSearch, loadOptions };

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;

		if (resource === 'prospect' && (operation === 'import' || operation === 'importToSequence')) {
			try {
				return [await importProspects.call(this, operation, items)];
			} catch (error) {
				if (this.continueOnFail()) {
					return [[{ json: { error: (error as Error).message }, pairedItem: items.map((_, i) => ({ item: i })) }]];
				}
				throw asNodeError(this, error);
			}
		}

		const returnData: INodeExecutionData[] = [];
		for (let i = 0; i < items.length; i++) {
			try {
				let result: IDataObject | IDataObject[];
				switch (resource) {
					case 'sequence':
						result = await executeSequence.call(this, operation, i);
						break;
					case 'step':
						result = await executeStep.call(this, operation, i);
						break;
					case 'subsequence':
						result = await executeSubsequence.call(this, operation, i);
						break;
					case 'prospect':
						result = await executeProspect.call(this, operation, i);
						break;
					case 'field':
					case 'emailAccount':
					case 'schedule':
					case 'doNotContact':
					case 'client':
					case 'teamMember':
						result = await executeSetup.call(this, resource, operation, i);
						break;
					case 'task':
					case 'inbox':
					case 'note':
					case 'attachment':
					case 'analytics':
						result = await executeWork.call(this, resource, operation, i);
						break;
					default:
						throw new NodeOperationError(this.getNode(), `The resource "${resource}" is not supported`, {
							itemIndex: i,
						});
				}
				const executionData = this.helpers.constructExecutionMetaData(
					this.helpers.returnJsonArray(result),
					{ itemData: { item: i } },
				);
				returnData.push(...executionData);
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw asNodeError(this, error, i);
			}
		}
		return [returnData];
	}
}
