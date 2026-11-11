import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, TextInput, ScrollView, Modal, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useTheme, Spacing, BorderRadius, FontSize } from '../lib/theme';
import { confirmAction } from '../lib/confirm';
import { getItem, setItem } from '../lib/storage';
import { getAllSubjects } from '../lib/subject-store';
import {
  TopicModule, getModules, saveModules, MODULE_COLORS, MODULE_ICONS, MODE_ELECTRICIAN_KEY,
} from '../lib/topic-map';

const SEL_KEY = 'examforge_topic_map_sel';

// Settings → Know → Built in Topic Names.
// Maps n8n `index` value → tile label, grouped into modules. Autosaves per edit.
// Selection keys are stable ids (subject.id / MODE_ELECTRICIAN_KEY) — rename never orphans a map.
export default function TopicMapEditor() {
  const { colors: C } = useTheme();
  const [entries, setEntries] = useState<{ key: string; label: string }[]>([{ key: MODE_ELECTRICIAN_KEY, label: 'Electrician' }]);
  const [sel, setSel] = useState(MODE_ELECTRICIAN_KEY);
  const [modules, setModules] = useState<TopicModule[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [moveFor, setMoveFor] = useState<{ mi: number; ti: number } | null>(null);
  // Snapshot of modules before a confirmed delete → one-tap undo (autosave re-persists restore)
  const [undoState, setUndoState] = useState<{ modules: TopicModule[]; label: string } | null>(null);

  // Subject list: Electrician + registered subjects (stable ids; names are display-only).
  // Runs on every focus — collapsing Know remounts this component, and subjects
  // created while Settings stayed open must appear in the chip row.
  useFocusEffect(useCallback(() => {
    let alive = true;
    (async () => {
      const list: { key: string; label: string }[] = [{ key: MODE_ELECTRICIAN_KEY, label: 'Electrician' }];
      (await getAllSubjects()).forEach(s => list.push({ key: s.id, label: s.name }));
      if (alive) setEntries(list);
      // Restore last selection (was reset to Electrician on every remount)
      const saved = await getItem(SEL_KEY);
      if (alive && saved) {
        setSel(prev => (prev === MODE_ELECTRICIAN_KEY && (saved === MODE_ELECTRICIAN_KEY || list.some(l => l.key === saved))) ? saved : prev);
      }
    })();
    return () => { alive = false; };
  }, []));

  const select = (k: string) => {
    setSel(k);
    setItem(SEL_KEY, k).catch(() => {});
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      const m = await getModules(sel);
      if (alive) { setModules(m); setLoadedFor(sel); }
    })();
    return () => { alive = false; };
  }, [sel]);

  // ponytail: autosave every edit (no Save button) — tiny payload; saveModules
  // is cache-backed + write-serialized, so rapid keystrokes can't clobber each other
  useEffect(() => {
    if (loadedFor !== null && loadedFor === sel) saveModules(sel, modules);
  }, [modules, loadedFor, sel]);

  const selLabel = entries.find(en => en.key === sel)?.label || sel;

  const mutate = (fn: (m: TopicModule[]) => void) =>
    setModules(prev => {
      const next = JSON.parse(JSON.stringify(prev)) as TopicModule[];
      fn(next);
      return next;
    });

  const moveTopic = (toMi: number) => {
    if (!moveFor) return;
    if (moveFor.mi !== toMi) {
      mutate(m => {
        const t = m[moveFor.mi]?.topics.splice(moveFor.ti, 1)[0];
        if (t && m[toMi]) m[toMi].topics.push(t);
      });
    }
    setMoveFor(null);
  };

  // Destructive deletes: confirm first, then offer undo (one stray tap must not lose mappings)
  const deleteModule = (mi: number) => {
    const mod = modules[mi];
    if (!mod) return;
    confirmAction('Delete module?', `"${mod.title}" and its ${mod.topics.length} topic(s) will be removed. You can undo right after.`, () => {
      setUndoState({ modules, label: `Module "${mod.title}"` });
      mutate(m => { m.splice(mi, 1); });
    }, 'Delete');
  };

  const deleteTopic = (mi: number, ti: number) => {
    const t = modules[mi]?.topics[ti];
    if (!t) return;
    confirmAction('Remove topic?', `Remove "${t.label || t.raw || 'topic'}" from "${modules[mi].title}"? You can undo right after.`, () => {
      setUndoState({ modules, label: `Topic "${t.label || t.raw}"` });
      mutate(m => { m[mi].topics.splice(ti, 1); });
    }, 'Remove');
  };

  const s = styles;

  return (
    <View style={{ gap: Spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
        <Ionicons name="list-outline" size={16} color={C.primary} />
        <Text style={{ fontSize: FontSize.md, fontWeight: '600', color: C.foreground }}>Built in Topic Names</Text>
      </View>
      <Text style={{ fontSize: FontSize.xs, color: C.mutedForeground, lineHeight: 16 }}>
        After n8n fetch — Index name: value sent in the `index` field. Tile label: name shown on the
        topic tile. Topics are grouped into modules on the subject screen. Edits save automatically.
      </Text>

      {/* Undo banner after a confirmed delete */}
      {undoState && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, backgroundColor: C.warning + '15', borderColor: C.warning + '40', borderWidth: 1, borderRadius: BorderRadius.md, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm }}>
          <Ionicons name="trash-outline" size={14} color={C.warning} />
          <Text style={{ flex: 1, fontSize: FontSize.xs, color: C.foreground }} numberOfLines={1}>Deleted {undoState.label}</Text>
          <TouchableOpacity
            onPress={() => { setModules(undoState.modules); setUndoState(null); }}
            hitSlop={8}
            accessibilityLabel="Undo delete"
          >
            <Text style={{ fontSize: FontSize.xs, fontWeight: '800', color: C.primary }}>Undo</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setUndoState(null)} hitSlop={8} accessibilityLabel="Dismiss undo">
            <Ionicons name="close" size={16} color={C.mutedForeground} />
          </TouchableOpacity>
        </View>
      )}

      {/* Subject selector */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: Spacing.xs, paddingRight: Spacing.md }}>
        {entries.map(en => (
          <TouchableOpacity
            key={en.key}
            onPress={() => select(en.key)}
            style={[s.chip, {
              backgroundColor: sel === en.key ? C.primary + '18' : C.muted + '30',
              borderColor: sel === en.key ? C.primary : C.border,
            }]}
            activeOpacity={0.7}
            hitSlop={6}
          >
            <Text style={{ fontSize: FontSize.xs, fontWeight: '700', color: sel === en.key ? C.primary : C.foreground }} numberOfLines={1}>
              {en.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {modules.length === 0 && (
        <Text style={{ fontSize: FontSize.xs, color: C.mutedForeground }}>
          No topics mapped for "{selLabel}" yet — add a module, then topics (index name → tile label).
        </Text>
      )}

      {modules.map((mod, mi) => (
        <View key={mi} style={[s.modCard, { backgroundColor: C.background, borderColor: C.border, borderLeftColor: mod.color }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
            <View style={[s.dot, { backgroundColor: mod.color }]} />
            <TextInput
              value={mod.title}
              onChangeText={v => mutate(m => { m[mi].title = v; })}
              style={[s.titleInput, { color: C.foreground }]}
              placeholder="Module title"
              placeholderTextColor={C.mutedForeground}
            />
            <TouchableOpacity
              onPress={() => deleteModule(mi)}
              style={[s.iconBtn, { backgroundColor: C.destructive + '15' }]}
              hitSlop={8}
              accessibilityLabel={`Delete ${mod.title}`}
            >
              <Ionicons name="trash-outline" size={17} color={C.destructive} />
            </TouchableOpacity>
          </View>

          {mod.topics.map((t, ti) => (
            <View key={ti} style={[s.row, { borderColor: C.border }]}>
              {/* Line 1: full-width index name (long values stay readable on phones) */}
              <TextInput
                value={t.raw}
                onChangeText={v => mutate(m => { m[mi].topics[ti].raw = v; })}
                style={[s.input, { color: C.foreground, backgroundColor: C.card, borderColor: C.border }]}
                placeholder="Index name (from n8n)"
                placeholderTextColor={C.mutedForeground}
                autoCapitalize="none"
                accessibilityLabel="Index name"
              />
              {/* Line 2: tile label + action buttons */}
              <View style={s.labelLine}>
                <Ionicons name="arrow-forward" size={14} color={C.mutedForeground} />
                <TextInput
                  value={t.label}
                  onChangeText={v => mutate(m => { m[mi].topics[ti].label = v; })}
                  style={[s.input, s.labelInput, { color: C.foreground, backgroundColor: C.card, borderColor: C.border }]}
                  placeholder="Tile label (shown on tile)"
                  placeholderTextColor={C.mutedForeground}
                  accessibilityLabel="Tile label"
                />
                <TouchableOpacity
                  onPress={() => setMoveFor({ mi, ti })}
                  style={[s.iconBtn, { backgroundColor: C.muted + '40' }]}
                  hitSlop={6}
                  accessibilityLabel="Move topic to another module"
                >
                  <Ionicons name="git-branch-outline" size={17} color={C.mutedForeground} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => deleteTopic(mi, ti)}
                  style={[s.iconBtn, { backgroundColor: C.destructive + '15' }]}
                  hitSlop={6}
                  accessibilityLabel="Remove topic"
                >
                  <Ionicons name="close" size={17} color={C.destructive} />
                </TouchableOpacity>
              </View>
            </View>
          ))}

          <TouchableOpacity
            onPress={() => mutate(m => { m[mi].topics.push({ raw: '', label: '' }); })}
            style={[s.addBtn, { borderColor: mod.color + '50' }]}
            activeOpacity={0.7}
          >
            <Ionicons name="add" size={14} color={mod.color} />
            <Text style={{ fontSize: FontSize.xs, fontWeight: '700', color: mod.color }}>Add topic</Text>
          </TouchableOpacity>
        </View>
      ))}

      <TouchableOpacity
        onPress={() => mutate(m => {
          const i = m.length;
          m.push({
            title: `Module ${i + 1}`,
            color: MODULE_COLORS[i % MODULE_COLORS.length],
            icon: MODULE_ICONS[i % MODULE_ICONS.length],
            topics: [],
          });
        })}
        style={[s.addBtn, { borderColor: C.primary + '50', borderStyle: 'dashed' }]}
        activeOpacity={0.7}
      >
        <Ionicons name="add" size={14} color={C.primary} />
        <Text style={{ fontSize: FontSize.xs, fontWeight: '700', color: C.primary }}>Add module</Text>
      </TouchableOpacity>

      {/* Move topic → module picker */}
      <Modal visible={!!moveFor} transparent animationType="fade" onRequestClose={() => setMoveFor(null)}>
        <View style={s.backdrop}>
          <View style={[s.modalCard, { backgroundColor: C.card, borderColor: C.border }]}>
            <Text style={{ fontSize: FontSize.md, fontWeight: '700', color: C.foreground }}>Move to module</Text>
            {modules.map((mod, mi) => (
              <TouchableOpacity
                key={mi}
                style={[s.moveRow, { borderColor: mod.color + '40', backgroundColor: mod.color + '10' }]}
                onPress={() => moveTopic(mi)}
                activeOpacity={0.7}
                accessibilityLabel={`Move to ${mod.title}`}
              >
                <View style={[s.dot, { backgroundColor: mod.color }]} />
                <Text style={{ flex: 1, fontSize: FontSize.sm, fontWeight: '600', color: C.foreground }} numberOfLines={1}>{mod.title}</Text>
                {moveFor?.mi === mi && <Ionicons name="checkmark" size={16} color={mod.color} />}
              </TouchableOpacity>
            ))}
            <TouchableOpacity onPress={() => setMoveFor(null)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={{ paddingVertical: Spacing.sm, paddingHorizontal: Spacing.md }} accessibilityLabel="Cancel move">
              <Text style={{ fontSize: FontSize.sm, fontWeight: '600', color: C.mutedForeground }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    paddingHorizontal: Spacing.sm, paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.md, borderWidth: 1,
  },
  modCard: {
    gap: Spacing.sm, borderRadius: BorderRadius.md, borderWidth: 1,
    borderLeftWidth: 3, padding: Spacing.sm,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  titleInput: {
    flex: 1, height: 36, borderRadius: BorderRadius.sm, borderWidth: 1,
    borderColor: 'transparent', paddingHorizontal: Spacing.xs, fontSize: FontSize.sm, fontWeight: '700',
  },
  // Stacked row: full-width inputs so long index names fit phone screens
  row: {
    gap: 6, borderWidth: 1, borderRadius: BorderRadius.sm,
    paddingHorizontal: 6, paddingVertical: 6,
  },
  input: {
    height: 36, borderRadius: BorderRadius.sm, borderWidth: 1,
    paddingHorizontal: 8, fontSize: FontSize.sm,
  },
  labelLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  labelInput: { flex: 1 },
  iconBtn: {
    width: 36, height: 36, borderRadius: BorderRadius.sm,
    alignItems: 'center', justifyContent: 'center',
  },
  addBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4,
    borderWidth: 1, borderRadius: BorderRadius.sm, paddingVertical: 10, marginTop: 2,
  },
  backdrop: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center', padding: Spacing.xl,
  },
  modalCard: {
    width: '100%', maxWidth: 340, borderRadius: BorderRadius.xl, borderWidth: 1,
    padding: Spacing.lg, gap: Spacing.sm, alignItems: 'stretch',
  },
  moveRow: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    borderWidth: 1, borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md, paddingVertical: 12,
  },
});
