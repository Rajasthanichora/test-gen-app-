import { getItem, setItem, removeItem } from './storage';
import { findKnownSubject, randomSubjectStyle } from './known-subjects';

const SUBJECTS_KEY = 'examforge_subjects';
const SUBJECT_N8N_KEY = 'examforge_subject_n8n';

export interface Subject {
  id: string;
  name: string;
  color: string;
  icon: string;
  createdAt: string;
}

export interface SubjectN8nConfig {
  webhookUrl: string;
  params: any[];
}

function generateId(): string {
  return 'sub_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
}

// ─── Subject Registry ───

export async function registerSubject(name: string): Promise<Subject> {
  const existing = await getAllSubjects();
  // Known name → fixed color+icon; otherwise random
  const known = findKnownSubject(name);
  const style = known ? { color: known.color, icon: known.icon } : randomSubjectStyle();
  const subject: Subject = {
    id: generateId(),
    name: name.trim(),
    color: style.color,
    icon: style.icon,
    createdAt: new Date().toISOString(),
  };
  existing.push(subject);
  await setItem(SUBJECTS_KEY, JSON.stringify(existing));
  // Initialize empty n8n config for new subject
  await setSubjectN8nConfig(subject.id, { webhookUrl: '', params: [] });
  return subject;
}

export async function unregisterSubject(subjectId: string): Promise<void> {
  const all = await getAllSubjects();
  const filtered = all.filter(s => s.id !== subjectId);
  await setItem(SUBJECTS_KEY, JSON.stringify(filtered));
  await removeItem(`${SUBJECT_N8N_KEY}_${subjectId}`);
}

export async function getAllSubjects(): Promise<Subject[]> {
  const json = await getItem(SUBJECTS_KEY);
  if (!json) return [];
  try { return JSON.parse(json); } catch { return []; }
}

export async function getSubjectById(id: string): Promise<Subject | null> {
  const all = await getAllSubjects();
  return all.find(s => s.id === id) || null;
}

// ─── Per-subject n8n config ───

export async function getSubjectN8nConfig(subjectId: string): Promise<SubjectN8nConfig> {
  const json = await getItem(`${SUBJECT_N8N_KEY}_${subjectId}`);
  if (!json) return { webhookUrl: '', params: [] };
  try { return JSON.parse(json); } catch { return { webhookUrl: '', params: [] }; }
}

export async function setSubjectN8nConfig(subjectId: string, config: SubjectN8nConfig): Promise<void> {
  await setItem(`${SUBJECT_N8N_KEY}_${subjectId}`, JSON.stringify(config));
}
