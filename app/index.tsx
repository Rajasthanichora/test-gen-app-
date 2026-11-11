import React, { useState, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, ScrollView, TextInput, Image, Platform, Modal,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, Spacing, BorderRadius, FontSize, HIT_SIZE } from '../lib/theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getAllSubjects, getSubjectN8nConfig, registerSubject, unregisterSubject } from '../lib/subject-store';
import { getSubjectMCQCount, dropSubjectMCQTable } from '../lib/subject-db';
import { getN8nResults, N8nResult } from '../lib/n8n-results';
import { persistLog } from '../lib/logs';

type SubjectTile = {
  id: string;
  name: string;
  color: string;
  icon: string;
  count: number;
  configured: boolean;
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function shortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  } catch { return ''; }
}

export default function HomeScreen() {
  const router = useRouter();
  const { colors: C } = useTheme();
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [tiles, setTiles] = useState<SubjectTile[]>([]);
  const [recent, setRecent] = useState<N8nResult[]>([]);
  const [weekly, setWeekly] = useState<{ pct: number | null; tests: number }>({ pct: null, tests: 0 });
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [pendingDelete, setPendingDelete] = useState<SubjectTile | null>(null);

  const openAdvanced = () => router.push({ pathname: '/advanced', params: { sidebar: '1' } } as any);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      (async () => {
        // Pending retake from results-history → AI/manual workspace handles it
        try {
          const pending = await AsyncStorage.getItem('examforge_retake_test');
          if (pending) {
            router.replace({ pathname: '/advanced', params: { sidebar: '1' } } as any);
            return;
          }
        } catch {}

        const subjects = await getAllSubjects();
        const list: SubjectTile[] = [];
        for (const s of subjects) {
          const cfg = await getSubjectN8nConfig(s.id);
          let count = 0;
          try { count = await getSubjectMCQCount(s.id); } catch {}
          list.push({ id: s.id, name: s.name, color: s.color, icon: s.icon, count, configured: !!cfg.webhookUrl });
        }

        // Home analytics track the n8n system only
        const n8n = await getN8nResults();
        const week = n8n.filter(r => Date.now() - new Date(r.date).getTime() <= WEEK_MS);
        const score = week.reduce((n, r) => n + (r.score || 0), 0);
        const total = week.reduce((n, r) => n + (r.total || 0), 0);

        if (!alive) return;
        setTiles(list);
        setRecent(n8n.slice(0, 3));
        setWeekly({ pct: total > 0 ? Math.round((score / total) * 100) : null, tests: week.length });
        setLoading(false);
      })();
      return () => { alive = false; };
    }, [])
  );

  const handleAddSubject = async () => {
    const name = newName.trim();
    if (!name) return;
    const s = await registerSubject(name);
    setNewName('');
    setCreating(false);
    persistLog('home', `Subject created: "${s.name}", opening webhook setup.`, C.success);
    // ponytail: web Alert.alert is a no-op in RNW — go straight to setup instead of prompting
    router.push('/n8n' as any);
  };

  const openTile = (t: SubjectTile) => {
    if (!t.configured) { router.push('/n8n' as any); return; }
    router.push({ pathname: '/subject', params: { subjectId: t.id, subjectName: t.name } } as any);
  };

  const confirmDeleteSubject = async () => {
    const t = pendingDelete;
    if (!t) return;
    setPendingDelete(null);
    try { await dropSubjectMCQTable(t.id); } catch {}
    await unregisterSubject(t.id);
    setTiles(prev => prev.filter(x => x.id !== t.id));
    persistLog('home', `Subject deleted: "${t.name}"`, C.destructive);
  };

  const s = styles;

  if (loading) {
    return (
      <View style={[s.loading, { backgroundColor: C.background }]}>
        <ActivityIndicator size="large" color={C.primary} />
        <Text style={{ fontSize: FontSize.md, color: C.mutedForeground }}>Loading your banks...</Text>
      </View>
    );
  }

  return (
    <View style={[s.container, { backgroundColor: C.background }]}>
      {/* Header: logo + title */}
      <View style={[s.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
          <View style={s.logo}>
            <Image source={require('../assets/exam-forge-transparant.png')} style={{ width: '100%', height: '100%', resizeMode: 'contain' }} />
          </View>
          <View>
            <Text style={[s.title, { color: C.foreground, fontFamily: Platform.OS === 'ios' ? 'AvenirNext-Bold' : 'sans-serif-black' }]}>Axam</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity style={s.iconBtn} onPress={() => router.push('/settings' as any)}>
            <Ionicons name="settings-outline" size={20} color={C.mutedForeground} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={s.content} contentContainerStyle={[s.contentInner, { paddingBottom: Spacing.xl }]}>
        {/* Subject grid */}
        <View style={s.grid}>
          {tiles.map(t => (
            <TouchableOpacity
              key={t.id}
              style={[s.tile, {
                backgroundColor: t.color + '15',
                borderColor: t.color + '40',
                boxShadow: `0 2px 8px ${t.color}33`,
              }]}
              onPress={() => openTile(t)}
              activeOpacity={0.75}
            >
              {/* Delete subject — themed confirm modal (Alert is no-op on web) */}
              <TouchableOpacity
                style={[s.tileDelete, { backgroundColor: C.card, borderColor: t.color + '60' }]}
                onPress={(e) => { (e as any)?.stopPropagation?.(); setPendingDelete(t); }}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityLabel={`Delete ${t.name}`}
              >
                <Ionicons name="close" size={12} color={t.color} />
              </TouchableOpacity>
              <View style={[s.tileIcon, { backgroundColor: t.color }]}>
                <Ionicons name={(t.icon || 'book') as any} size={20} color={C.primaryForeground} />
              </View>
              <Text style={[s.tileName, { color: t.color }]} numberOfLines={1}>{t.name}</Text>
            </TouchableOpacity>
          ))}

          {/* Built-in Electrician bank */}
          <TouchableOpacity
            style={[s.tile, { backgroundColor: '#F59E0B15', borderColor: '#F59E0B40', boxShadow: '0 2px 8px #F59E0B33' }]}
            onPress={() => router.push('/electrician' as any)}
            activeOpacity={0.75}
          >
            <View style={[s.tileIcon, { backgroundColor: '#F59E0B' }]}>
              <Ionicons name="flash" size={20} color={C.primaryForeground} />
            </View>
            <Text style={[s.tileName, { color: '#F59E0B' }]} numberOfLines={1}>Electrician</Text>
          </TouchableOpacity>

          {/* Add subject */}
          {creating ? (
            <View style={[s.tile, s.addTile, { backgroundColor: C.card, borderColor: C.primary + '60' }]}>
              <TextInput
                style={[s.addInput, { color: C.foreground, backgroundColor: C.background, borderColor: C.border }]}
                placeholder="Subject name..."
                placeholderTextColor={C.mutedForeground + '80'}
                value={newName}
                onChangeText={setNewName}
                autoFocus
                onSubmitEditing={handleAddSubject}
              />
              <View style={{ flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.sm }}>
                <TouchableOpacity style={[s.addBtn, { backgroundColor: C.primary }]} onPress={handleAddSubject}>
                  <Ionicons name="checkmark" size={16} color={C.primaryForeground} />
                </TouchableOpacity>
                <TouchableOpacity style={[s.addBtn, { backgroundColor: C.muted }]} onPress={() => { setCreating(false); setNewName(''); }}>
                  <Ionicons name="close" size={16} color={C.foreground} />
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              style={[s.tile, s.addTile, { backgroundColor: C.muted + '40', borderColor: C.border, borderStyle: 'dashed' }]}
              onPress={() => setCreating(true)}
              activeOpacity={0.75}
            >
              <View style={[s.tileIcon, { backgroundColor: C.primary }]}>
                <Ionicons name="add" size={22} color={C.primaryForeground} />
              </View>
              <Text style={[s.tileName, { color: C.primary }]}>Add Subject</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* N8N setup link */}
        <TouchableOpacity
          style={[s.row, { backgroundColor: C.card, borderColor: C.border }]}
          onPress={() => router.push('/n8n' as any)}
        >
          <View style={[s.rowIcon, { backgroundColor: C.destructive + '15' }]}>
            <Ionicons name="git-network-outline" size={18} color={C.destructive} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: FontSize.md, fontWeight: '600', color: C.foreground }}>n8n Integration</Text>
            <Text style={{ fontSize: FontSize.xs, color: C.mutedForeground }}>Webhook URLs, fetch/edit/delete/flag params</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={C.mutedForeground} />
        </TouchableOpacity>

        {/* AI Chat (was in sidebar) */}
        <TouchableOpacity
          style={[s.row, { backgroundColor: C.primary + '12', borderColor: C.primary + '25' }]}
          onPress={() => router.push('/ai-chat' as any)}
        >
          <View style={[s.rowIcon, { backgroundColor: C.primary + '20' }]}>
            <Ionicons name="sparkles" size={18} color={C.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: FontSize.md, fontWeight: '600', color: C.primary }}>AI Chat</Text>
            <Text style={{ fontSize: FontSize.xs, color: C.mutedForeground }}>Ask about any subject</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={C.mutedForeground} />
        </TouchableOpacity>

        {/* Stats (n8n system only) */}
        <View style={{ flexDirection: 'row', gap: Spacing.md }}>
          <View style={[s.statCard, { backgroundColor: C.card, borderColor: C.border }]}>
            <Ionicons name="calendar-outline" size={16} color={C.primary} />
            <Text style={[s.statValue, { color: C.foreground }]}>
              {weekly.pct !== null ? `${weekly.pct}%` : '—'}
            </Text>
            <Text style={[s.statLabel, { color: C.mutedForeground }]}>Weekly accuracy</Text>
          </View>
          <View style={[s.statCard, { backgroundColor: C.card, borderColor: C.border }]}>
            <Ionicons name="trophy-outline" size={16} color={C.success} />
            <Text style={[s.statValue, { color: C.foreground }]}>{weekly.tests}</Text>
            <Text style={[s.statLabel, { color: C.mutedForeground }]}>Tests this week</Text>
          </View>
        </View>

        {/* Recent (n8n system only) */}
        <View style={{ gap: Spacing.sm }}>
          <Text style={[s.sectionLabel, { color: C.mutedForeground }]}>RECENT</Text>
          {recent.length === 0 ? (
            <Text style={{ fontSize: FontSize.sm, color: C.mutedForeground }}>
              No n8n tests yet. Open a subject and start one.
            </Text>
          ) : recent.map(r => (
            <View
              key={r.id}
              style={[s.row, { backgroundColor: C.card, borderColor: C.border }]}
            >
              <View style={[s.rowIcon, { backgroundColor: C.primary + '12' }]}>
                <Ionicons name="time-outline" size={18} color={C.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: FontSize.sm, fontWeight: '600', color: C.foreground }} numberOfLines={1}>
                  {r.topic ? `${r.subject} · ${r.topic}` : r.subject}
                </Text>
                <Text style={{ fontSize: FontSize.xs, color: C.mutedForeground }}>{shortDate(r.date)}</Text>
              </View>
              <Text style={{ fontSize: FontSize.md, fontWeight: '700', color: C.success }}>
                {r.score}/{r.total}
              </Text>
            </View>
          ))}
        </View>

        {/* Advanced — AI + Manual test system (n8n stays on home) */}
        <TouchableOpacity
          style={[s.advancedBtn, { backgroundColor: C.primary + '15', borderColor: C.primary + '40', boxShadow: `0 2px 10px ${C.primary}33` }]}
          onPress={openAdvanced}
          activeOpacity={0.8}
        >
          <View style={[s.advancedIcon, { backgroundColor: C.primary }]}>
            <Ionicons name="sparkles" size={18} color={C.primaryForeground} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: FontSize.md, fontWeight: '700', color: C.primary }}>Advanced</Text>
            <Text style={{ fontSize: FontSize.xs, color: C.mutedForeground }}>AI Test & Manual Test system</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={C.primary} />
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Themed delete confirmation (works on web, unlike Alert.alert) */}
      <Modal visible={!!pendingDelete} transparent animationType="fade" onRequestClose={() => setPendingDelete(null)}>
        <View style={s.modalBackdrop}>
          <View style={[s.modalCard, { backgroundColor: C.card, borderColor: C.border }]}>
            <View style={[s.modalIcon, { backgroundColor: (pendingDelete?.color || C.destructive) + '20' }]}>
              <Ionicons name="trash-outline" size={24} color={pendingDelete?.color || C.destructive} />
            </View>
            <Text style={[s.modalTitle, { color: C.foreground }]}>Delete "{pendingDelete?.name}"?</Text>
            <Text style={[s.modalDesc, { color: C.mutedForeground }]}>
              Subject, its questions and webhook config will be removed. This cannot be undone.
            </Text>
            <View style={s.modalBtns}>
              <TouchableOpacity
                style={[s.modalBtn, { backgroundColor: C.muted + '50', borderColor: C.border }]}
                onPress={() => setPendingDelete(null)}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: FontSize.sm, fontWeight: '700', color: C.foreground }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.modalBtn, { backgroundColor: C.destructive, borderColor: C.destructive }]}
                onPress={confirmDeleteSubject}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: FontSize.sm, fontWeight: '700', color: C.primaryForeground }}>Delete</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.lg },
  container: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingTop: Spacing.lg, paddingBottom: Spacing.md,
    paddingHorizontal: Spacing.lg, borderBottomWidth: 1,
  },
  logo: { width: 36, height: 36, borderRadius: BorderRadius.md, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: 'bold' },
  iconBtn: { width: HIT_SIZE, height: HIT_SIZE, alignItems: 'center', justifyContent: 'center' },
  content: { flex: 1 },
  contentInner: { padding: Spacing.md, gap: Spacing.md },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  tile: {
    width: '47.5%', flexGrow: 1, borderRadius: BorderRadius.lg, borderWidth: 1.5,
    padding: Spacing.md, gap: Spacing.sm,
    flexDirection: 'row', alignItems: 'center',
  },
  tileDelete: {
    position: 'absolute', top: 8, right: 8, width: 24, height: 24,
    borderRadius: 12, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, zIndex: 2,
  },
  tileIcon: { width: 34, height: 34, borderRadius: BorderRadius.sm, alignItems: 'center', justifyContent: 'center' },
  tileName: { fontSize: FontSize.md, fontWeight: '700', flex: 1 },
  addTile: { alignItems: 'stretch', justifyContent: 'center', flexDirection: 'column' },
  addInput: {
    height: 40, borderRadius: BorderRadius.md, borderWidth: 1,
    paddingHorizontal: Spacing.sm, fontSize: FontSize.sm,
  },
  addBtn: { flex: 1, height: HIT_SIZE, borderRadius: BorderRadius.md, alignItems: 'center', justifyContent: 'center' },

  row: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.md,
    padding: Spacing.md, borderRadius: BorderRadius.lg, borderWidth: 1,
  },
  rowIcon: { width: 36, height: 36, borderRadius: BorderRadius.sm, alignItems: 'center', justifyContent: 'center' },

  statCard: {
    flex: 1, borderRadius: BorderRadius.lg, borderWidth: 1, padding: Spacing.lg,
    alignItems: 'center', gap: 4,
  },
  statValue: { fontSize: FontSize.xxl, fontWeight: 'bold' },
  statLabel: { fontSize: FontSize.xs },

  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  advancedBtn: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.md,
    padding: Spacing.md, borderRadius: BorderRadius.lg, borderWidth: 1.5,
  },
  advancedIcon: { width: 36, height: 36, borderRadius: BorderRadius.sm, alignItems: 'center', justifyContent: 'center' },

  modalBackdrop: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center', padding: Spacing.xl,
  },
  modalCard: {
    width: '100%', maxWidth: 360, borderRadius: BorderRadius.xl, borderWidth: 1,
    padding: Spacing.xl, alignItems: 'center', gap: Spacing.sm,
  },
  modalIcon: {
    width: 48, height: 48, borderRadius: 24,
    alignItems: 'center', justifyContent: 'center', marginBottom: Spacing.xs,
  },
  modalTitle: { fontSize: FontSize.lg, fontWeight: '700', textAlign: 'center' },
  modalDesc: { fontSize: FontSize.sm, textAlign: 'center', lineHeight: 20 },
  modalBtns: { flexDirection: 'row', gap: Spacing.md, marginTop: Spacing.md, width: '100%' },
  modalBtn: {
    flex: 1, height: 44, borderRadius: BorderRadius.md, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
});
