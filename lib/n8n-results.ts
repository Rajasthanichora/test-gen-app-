import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'examforge_n8n_results';

export interface N8nResult {
  id: string;
  subjectId: string;
  subject: string;
  topic: string;
  score: number;
  total: number;
  date: string;
}

export async function getN8nResults(): Promise<N8nResult[]> {
  try {
    const json = await AsyncStorage.getItem(KEY);
    return json ? JSON.parse(json) : [];
  } catch {
    return [];
  }
}

export async function saveN8nResult(r: { subjectId: string; subject: string; topic: string; score: number; total: number }): Promise<void> {
  const all = await getN8nResults();
  all.unshift({ ...r, id: `n8n_${Date.now()}`, date: new Date().toISOString() });
  // ponytail: caps history at 200 — bump when analytics need full history
  await AsyncStorage.setItem(KEY, JSON.stringify(all.slice(0, 200)));
}
