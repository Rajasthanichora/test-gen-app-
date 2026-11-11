// Built-in topic names: n8n `index` value → tile label, grouped into modules.
// Settings → Know → Built in Topic Names edits this; subject/electrician screens read it.
//
// Keys are STABLE ids, never names — renaming a subject must not orphan its map:
//   Electrician mode → MODE_ELECTRICIAN_KEY ('mode_electrician')
//   Dynamic subject  → subject.id ('sub_...')
// Legacy maps saved under the subject NAME lowercase are migrated on load.
import { getJson, setJson } from './storage';
import { getAllSubjects } from './subject-store';

export type TopicEntry = { raw: string; label: string };
export type TopicModule = { title: string; color: string; icon: string; topics: TopicEntry[] };

const KEY = 'examforge_topic_maps';

/** Reserved key for the built-in Electrician mode (a user subject can never collide with it). */
export const MODE_ELECTRICIAN_KEY = 'mode_electrician';

export function fmtTopic(raw: string): string {
  return raw.replace(/_/g, ' ');
}

// Module palette — first 5 match Electrician's original hardcoded colors/icons
export const MODULE_COLORS = ['#F59E0B', '#4F46E5', '#3B82F6', '#10B981', '#F43F5E', '#8B5CF6', '#06B6D4', '#EC4899'];
export const MODULE_ICONS = ['flash-outline', 'construct-outline', 'settings-outline', 'hardware-chip-outline', 'flash', 'layers-outline', 'albums-outline', 'cube-outline'];

const e = (raw: string): TopicEntry => ({ raw, label: fmtTopic(raw) });

// Electrician's original 5 modules — seed until the user saves their own map
const ELECTRICIAN_DEFAULTS: TopicModule[] = [
  {
    title: 'Module 1 — Basics', color: '#F59E0B', icon: 'flash-outline',
    topics: ['Basic_Electricity', 'Resistor', 'DC_Theory', 'Capacitor_and_Inductor', 'AC_Theory', 'Poly_Phase_System', 'Electrolysis_Cell_and_Battery', 'Magnetism'].map(e),
  },
  {
    title: 'Module 2 — Components', color: '#4F46E5', icon: 'construct-outline',
    topics: ['Occupational_Safety_and_Health', 'Common_Tools_for_an_Electrician', 'Electrical_Symbol', 'Conductor_Semi_Conductor_and_Insulator', 'Soldering', 'Electrical_Appliances', 'Earthing_and_Underground_Cable', 'Cable_and_Joints', 'Wiring', 'Electrical_Accessories'].map(e),
  },
  {
    title: 'Module 3 — Machines', color: '#3B82F6', icon: 'settings-outline',
    topics: ['DC_Machine', 'DC_Generator', 'DC_Motor', 'Alternator', 'Transformer', 'Single_Phase_Motor', 'Three_Phase_Induction_Motor', 'Three_Phase_Synchronous_Motor', 'Winding'].map(e),
  },
  {
    title: 'Module 4 — Electronics', color: '#10B981', icon: 'hardware-chip-outline',
    topics: ['Digital_Electronics', 'Basic_Electronics', 'Diodes', 'Rectifier', 'Transistor_and_FET', 'Amplifier_and_Oscillator', 'CRO', 'Power_Electronics'].map(e),
  },
  {
    title: 'Module 5 — Power System', color: '#F43F5E', icon: 'flash',
    topics: ['Electrical_Measuring_Instruments', 'Generation', 'Transmission_and_Distribution', 'Protection_Devices', 'Illumination'].map(e),
  },
];

const key = (name: string) => name.trim().toLowerCase();

/** Seed map for a key. Electrician mode gets the built-ins; subjects start empty. */
export function defaultModules(keyOrName: string): TopicModule[] {
  const k = keyOrName.trim().toLowerCase();
  if (k === MODE_ELECTRICIAN_KEY || k === 'electrician') {
    return JSON.parse(JSON.stringify(ELECTRICIAN_DEFAULTS));
  }
  return [];
}

/**
 * One-time migration: legacy maps were keyed by subject NAME lowercase —
 * rename the subject and the map was orphaned. Move them to stable ids.
 */
async function migrateLegacyKeys(all: Record<string, TopicModule[]>): Promise<{ maps: Record<string, TopicModule[]>; changed: boolean }> {
  let changed = false;
  const maps = { ...all };
  if (maps['electrician']) {
    if (!maps[MODE_ELECTRICIAN_KEY]) maps[MODE_ELECTRICIAN_KEY] = maps['electrician'];
    delete maps['electrician'];
    changed = true;
  }
  const subjects = await getAllSubjects();
  for (const s of subjects) {
    const legacy = maps[key(s.name)];
    if (legacy && !maps[s.id]) {
      maps[s.id] = legacy;
      delete maps[key(s.name)];
      changed = true;
    }
  }
  return { maps, changed };
}

// In-memory cache + serialized writes — the old read-modify-write on every
// keystroke raced (two saves read the same stale snapshot, last write dropped
// the other's edits). Cache updates synchronously; writes go out in order.
let cache: Record<string, TopicModule[]> | null = null;
let writeChain: Promise<void> = Promise.resolve();

export async function getTopicMaps(): Promise<Record<string, TopicModule[]>> {
  if (cache) return cache;
  const raw = (await getJson<Record<string, TopicModule[]>>(KEY)) || {};
  const { maps, changed } = await migrateLegacyKeys(raw);
  if (changed) await setJson(KEY, maps);
  cache = maps;
  return maps;
}

export async function getModules(keyOrName: string): Promise<TopicModule[]> {
  const all = await getTopicMaps();
  const k = keyOrName.trim().toLowerCase();
  // Saved map wins; otherwise seed (Electrician built-ins / empty for new subjects)
  return all[k] || defaultModules(k);
}

export async function saveModules(keyOrName: string, modules: TopicModule[]): Promise<void> {
  const all = cache ? { ...cache } : await getTopicMaps();
  all[keyOrName.trim().toLowerCase()] = modules;
  cache = all; // sync — later saves always see the latest state
  const snapshot = JSON.stringify(all);
  writeChain = writeChain.then(() => setJson(KEY, JSON.parse(snapshot))).catch(() => {});
  await writeChain;
}

/** Match a raw index value against modules (empty raw never matches). Case-insensitive. */
export function findTopic(modules: TopicModule[], raw?: string | null): { mod: TopicModule; entry: TopicEntry } | null {
  const k = (raw || '').trim().toLowerCase();
  if (!k) return null;
  for (const mod of modules) {
    const entry = mod.topics.find(t => t.raw.trim().toLowerCase() === k);
    if (entry) return { mod, entry };
  }
  return null;
}

/** Tile label for a raw index: mapped label if configured, else underscores→spaces. */
export function topicLabel(modules: TopicModule[], raw: string): string {
  return findTopic(modules, raw)?.entry.label || fmtTopic(raw);
}
