// Per-subject MCQ storage — thin wrapper over the shared MCQ core (lib/mcq-db.ts).
// Storage: subject_<subjectId>.db / examforge_subject_<id>_mcq_data, tag ids "sub_<rowId>".
// Same mechanism as the Electrician bank; only the namespace (subjectId) differs.

import * as core from './mcq-db';

export type SubjectMCQRow = core.MCQRow;

export const insertSubjectMCQRows = (subjectId: string, rows: any[]) => core.insertRows(subjectId, rows);
export const getSubjectMCQCount = (subjectId: string) => core.getCount(subjectId);
export const getSubjectMCQRows = (subjectId: string, offset: number, limit: number) => core.getRows(subjectId, offset, limit);
export const getSubjectMCQById = (subjectId: string, id: number) => core.getById(subjectId, id);
export const getSubjectMCQByIndex = (subjectId: string, indexName: string) => core.getByIndex(subjectId, indexName);
export const searchSubjectMCQ = (subjectId: string, query: string) => core.search(subjectId, query);
export const clearSubjectMCQTable = (subjectId: string) => core.clearTable(subjectId);
export const getSubjectTopicCounts = (subjectId: string) => core.getTopicCounts(subjectId);
export const dropSubjectMCQTable = (subjectId: string) => core.dropTable(subjectId);

export const getSubjectQuestionTags = (subjectId: string, questionId: string) => core.getQuestionTags(subjectId, questionId);
export const setSubjectQuestionTags = (subjectId: string, questionId: string, tags: string[]) => core.setQuestionTags(subjectId, questionId, tags);
export const addSubjectQuestionTag = (subjectId: string, questionId: string, tag: string) => core.addQuestionTag(subjectId, questionId, tag);
export const removeSubjectQuestionTag = (subjectId: string, questionId: string, tag: string) => core.removeQuestionTag(subjectId, questionId, tag);
export const getSubjectMCQRowsByTag = (subjectId: string, tag: string) => core.getRowsByTag(subjectId, tag);
export const deleteSubjectMCQById = (subjectId: string, mcqRowId: number) => core.deleteById(subjectId, mcqRowId);
export const updateSubjectMCQRow = (subjectId: string, mcqRowId: number, fields: Partial<SubjectMCQRow>) => core.updateRow(subjectId, mcqRowId, fields);
export const updateSubjectMCQFlag = (subjectId: string, mcqRowId: number, flag: unknown) => core.updateFlag(subjectId, mcqRowId, flag);
