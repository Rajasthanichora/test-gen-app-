// Electrician bank — thin wrapper over the shared MCQ core (lib/mcq-db.ts).
// Storage: electrician_mcq.db / examforge_mcq_data, tag ids "ecq_<rowId>".
// Same mechanism as every subject bank; only the namespace differs.

import * as core from './mcq-db';

export type MCQRow = core.MCQRow;

const NS = 'electrician';

export const insertMCQRows = (rows: any[]) => core.insertRows(NS, rows);
export const getMCQCount = () => core.getCount(NS);
export const getMCQRows = (offset: number, limit: number) => core.getRows(NS, offset, limit);
export const getMCQById = (id: number) => core.getById(NS, id);
export const getMCQByIndex = (indexName: string) => core.getByIndex(NS, indexName);
export const searchMCQ = (query: string) => core.search(NS, query);
export const clearMCQTable = () => core.clearTable(NS);
export const getDistinctIndexes = () => core.getDistinctIndexes(NS);
export const getTopicCounts = () => core.getTopicCounts(NS);
export const dropMCQTable = () => core.dropTable(NS);

export const getQuestionTags = (questionId: string) => core.getQuestionTags(NS, questionId);
export const setQuestionTags = (questionId: string, tags: string[]) => core.setQuestionTags(NS, questionId, tags);
export const addQuestionTag = (questionId: string, tag: string) => core.addQuestionTag(NS, questionId, tag);
export const removeQuestionTag = (questionId: string, tag: string) => core.removeQuestionTag(NS, questionId, tag);
export const getQuestionsByTag = (tag: string) => core.getQuestionIdsByTag(NS, tag);
export const getMCQRowsByTag = (tag: string) => core.getRowsByTag(NS, tag);
export const deleteMCQById = (mcqRowId: number) => core.deleteById(NS, mcqRowId);
export const updateMCQRow = (mcqRowId: number, fields: Partial<MCQRow>) => core.updateRow(NS, mcqRowId, fields);
export const updateMCQFlag = (mcqRowId: number, flag: unknown) => core.updateFlag(NS, mcqRowId, flag);
