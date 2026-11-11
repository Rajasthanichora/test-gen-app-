import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator,
  Alert, Platform, ScrollView, TextInput, Animated, Modal, BackHandler,
  KeyboardAvoidingView,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, Spacing, BorderRadius, FontSize } from '../lib/theme';
import { pct } from '../lib/utils';
import { confirmAction } from '../lib/confirm';
import { getSubjectById, getSubjectN8nConfig, Subject } from '../lib/subject-store';
import { TopicModule, getModules, topicLabel } from '../lib/topic-map';
import { buildN8nRequest, callN8nWebhook, N8nMethod } from '../lib/n8n-request';
import {
  insertSubjectMCQRows, getSubjectMCQCount, getSubjectTopicCounts,
  clearSubjectMCQTable, getSubjectMCQByIndex, SubjectMCQRow,
  getSubjectMCQRowsByTag, updateSubjectMCQRow, deleteSubjectMCQById,
  getSubjectQuestionTags, addSubjectQuestionTag, removeSubjectQuestionTag,
  getSubjectMCQRows, updateSubjectMCQFlag,
} from '../lib/subject-db';
import { Question } from '../lib/types';
import { FlagColor, FLAG_COLORS, FLAG_META, normalizeFlag } from '../lib/utils';
import { saveN8nResult } from '../lib/n8n-results';
import ShuffleScreen from '../components/ShuffleScreen';
import QuizInterface from '../components/QuizInterface';

// ─── Helpers ───

function fmtTopic(raw: string): string {
  return raw.replace(/_/g, ' ');
}

function mcqRowToQuestion(row: SubjectMCQRow): Question {
  const hi = [row.a_hindi, row.b_hindi, row.c_hindi, row.d_hindi, row.e_hindi];
  const en = [row.a_eng, row.b_eng, row.c_eng, row.d_eng, row.e_engl];
  // Hindi decides which slots exist; EN mirrors the SAME slots (blank = missing
  // translation). Filtering each language separately shifted indexes and lit the
  // wrong option after switching HI→EN.
  const keep = hi.map((s, i) => (s && s.trim() ? i : -1)).filter(i => i >= 0);
  const idx = keep.length >= 4 ? keep.slice(0, 5) : [...keep, ...Array(Math.max(0, 4 - keep.length)).fill(-1)];
  const options = idx.map(i => (i >= 0 ? hi[i]! : ''));
  const optionsEn = idx.map(i => (i >= 0 ? (en[i] || '') : ''));
  // Answer: exact option text match first, else letter prefix "(A) …"/"A"/"a", else none
  const slotOf = (raw: string | undefined, slots: (string | undefined)[]): number => {
    const low = (raw || '').trim().toLowerCase();
    if (!low) return -1;
    let s = slots.findIndex(o => o && o.trim().toLowerCase() === low);
    if (s < 0) {
      const m = low.match(/^\(?\s*([a-e])\s*\)?/);
      s = m ? m[1].charCodeAt(0) - 97 : -1;
    }
    return s;
  };
  const pos = (s: number) => { const p = idx.indexOf(s); return p >= 0 ? p : 0; };
  const hiSlot = slotOf(row.answer, hi);
  const enSlot = slotOf(row.answer_en || row.answer, en);
  return {
    id: `sub_${row.id}`,
    question: row.question,
    options,
    optionsEn,
    correctAnswer: pos(hiSlot),
    correctAnswerEn: pos(enSlot >= 0 ? enSlot : hiSlot),
    explanation: row.explanation,
    difficulty: 'medium',
    topic: row.index || '',
    flag: normalizeFlag(row.flag),
  };
}

type ViewMode = 'overview' | 'shuffle' | 'quiz' | 'results' | 'edit' | 'flags';

// ═══════════════════════════════════════════════
//  Generic Subject Screen
// ═══════════════════════════════════════════════

export default function SubjectScreen() {
  const router = useRouter();
  const { subjectId } = useLocalSearchParams<{ subjectId: string }>();
  const { colors: C } = useTheme();
  const insets = useSafeAreaInsets();

  // ── State ──
  const [view, setView] = useState<ViewMode>('overview');
  const [subject, setSubject] = useState<Subject | null>(null);
  const [topicCounts, setTopicCounts] = useState<{ name: string; count: number }[]>([]);
  // Topic modules from Settings → Know → Built in Topic Names (empty = flat list)
  const [modules, setModules] = useState<TopicModule[]>([]);
  const [totalQuestions, setTotalQuestions] = useState(0);
  const [fetching, setFetching] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [quizQuestions, setQuizQuestions] = useState<Question[]>([]);
  const [quizTopic, setQuizTopic] = useState<string>('');

  // Edit state
  const [editForm, setEditForm] = useState<Record<string, string>>({});
  const [editTaggedQuestions, setEditTaggedQuestions] = useState<SubjectMCQRow[]>([]);
  const [editExpandedId, setEditExpandedId] = useState<number | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editSaveStatus, setEditSaveStatus] = useState<'idle' | 'sending' | 'done'>('idle');
  const [topicModalVisible, setTopicModalVisible] = useState(false);
  const [topicModalPrefix, setTopicModalPrefix] = useState('');
  const [bilingualData, setBilingualData] = useState<Record<string, { question_en: string; explanation_en: string }>>({});

  // Flag list view (red / blue / green / gray containers)
  const [flagRows, setFlagRows] = useState<SubjectMCQRow[]>([]);
  const [flagOpen, setFlagOpen] = useState<Record<string, boolean>>({ red: true, green: true, blue: false, gray: true });
  const [flagSavingId, setFlagSavingId] = useState<number | null>(null);

  // Results
  const [lastResults, setLastResults] = useState<{ score: number; total: number; answers: Record<string, string> } | null>(null);

  // Shuffle
  const [pendingQuestions, setPendingQuestions] = useState<Question[]>([]);

  const fadeAnim = useRef(new Animated.Value(0)).current;

  // ── Load subject data ── (try/catch — was infinite spinner on failure)
  useEffect(() => {
    if (!subjectId) return;
    let alive = true;
    (async () => {
      try {
        const s = await getSubjectById(subjectId);
        if (!alive) return;
        setSubject(s);
        if (!s) {
          setLoadError('Subject not found. It may have been deleted.');
          setLoading(false);
          return;
        }
        await loadOverview();
      } catch (e: any) {
        if (alive) {
          setLoadError(e?.message || 'Failed to load subject.');
          setLoading(false);
        }
      }
    })();
    return () => { alive = false; };
  }, [subjectId]);

  const retryLoad = () => {
    setLoadError(null);
    if (!subjectId) return;
    (async () => {
      try {
        setLoading(true);
        const s = await getSubjectById(subjectId);
        setSubject(s);
        if (!s) { setLoadError('Subject not found. It may have been deleted.'); return; }
        await loadOverview();
      } catch (e: any) {
        setLoadError(e?.message || 'Failed to load subject.');
      } finally { setLoading(false); }
    })();
  };

  // Android back: close topic modal, leave sub-views, else default
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (topicModalVisible) { setTopicModalVisible(false); return true; }
      if (view !== 'overview') { handleBack(); return true; }
      return false; // overview → let router/app handle
    });
    return () => sub.remove();
  }, [view, topicModalVisible]);

  const loadOverview = async () => {
    if (!subjectId) return;
    setLoading(true);
    try {
      const tc = await getSubjectTopicCounts(subjectId);
      setTopicCounts(tc);
      const cnt = await getSubjectMCQCount(subjectId);
      setTotalQuestions(cnt);
      // Keyed by subject id — renaming the subject never orphans its topic map.
      // No auto-seed: new subjects stay blank until the user builds modules/topics
      // in Settings → Know → Built in Topic Names. Unmapped fetched topics still
      // show under "All Topics" / "Other Topics" so nothing is invisible.
      const mods = await getModules(subjectId);
      setModules(mods);
    } catch {} finally {
      setLoading(false);
    }
  };

  // ── Fetch from n8n ──
  const handleFetch = async () => {
    if (!subjectId) return;
    const config = await getSubjectN8nConfig(subjectId);
    if (!config.webhookUrl) {
      Alert.alert('No Webhook', 'Configure n8n webhook in Settings → N8N Integration.');
      return;
    }
    setFetching(true);
    try {
      const fetchParam = (Array.isArray(config.params) ? config.params : []).find((p: any) => p.id === 'fetch');
      // GET → query param; POST → JSON body. Same builder as Electrician screen.
      const req = buildN8nRequest(
        config.webhookUrl,
        fetchParam?.paramName ? { [fetchParam.paramName]: fetchParam.paramValue || '' } : {},
        (fetchParam?.method || 'GET') as N8nMethod
      );
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 60000);
      const res = await fetch(req.url, { ...req.init, signal: ctrl.signal } as any);
      clearTimeout(t);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const items: any[] = Array.isArray(data) ? data : data.questions || data.data || [];
      if (!items.length) {
        Alert.alert('Empty', 'N8N returned 0 records.');
        setFetching(false);
        return;
      }
      // Validate shape BEFORE clearing the bank — a changed n8n payload must not wipe stored questions
      const valid = items.filter(r => r && typeof r === 'object' && (r.question || r.question_en));
      if (!valid.length) {
        const fields = items[0] && typeof items[0] === 'object' ? Object.keys(items[0]).slice(0, 12).join(', ') : typeof items[0];
        Alert.alert('Unrecognized shape', `Got ${items.length} records but none have a "question" field.\nReceived fields: ${fields}\n\nCheck your n8n workflow output.`);
        setFetching(false);
        return;
      }
      await clearSubjectMCQTable(subjectId);
      const inserted = await insertSubjectMCQRows(subjectId, valid);
      await loadOverview();
      const skipped = valid.length - inserted;
      // Flag summary — instantly shows whether n8n is actually sending the flag column
      const fc: Record<string, number> = { red: 0, blue: 0, green: 0, gray: 0 };
      for (const r of valid) fc[normalizeFlag(r.flag)]++;
      Alert.alert('Fetched', `${inserted} questions stored${skipped > 0 ? ` (${skipped} skipped)` : ''}.\n\n`
        + `🔴 Important ${fc.red} · 🔵 Normal ${fc.blue} · 🟢 New ${fc.green}\n`
        + (fc.gray > 0 ? `⚪ No Flag ${fc.gray} — n8n didn't send a flag for these (check the flag column in your query).` : 'All questions have a flag.'));
    } catch (err: any) {
      Alert.alert('Failed', err?.name === 'AbortError' ? 'Timed out.' : err?.message || 'Fetch error.');
    } finally {
      setFetching(false);
    }
  };

  // ── Clear all data ── (confirmAction works on web too, unlike bare Alert)
  const handleClear = () => {
    if (!subjectId) return;
    confirmAction('Clear Bank?', 'This will permanently delete ALL questions for this subject.', async () => {
      setClearing(true);
      try {
        await clearSubjectMCQTable(subjectId);
        await loadOverview();
      } catch (e: any) {
        Alert.alert('Error', e?.message);
      } finally {
        setClearing(false);
      }
    }, 'Clear All');
  };

  // ── Topic press → load questions ──
  const handleTopicPress = async (topicName: string) => {
    if (!subjectId) return;
    setLoading(true);
    try {
      const rows = await getSubjectMCQByIndex(subjectId, topicName);
      if (!rows.length) {
        Alert.alert('No Questions', `No questions found for "${fmtTopic(topicName)}".`);
        setLoading(false);
        return;
      }
      // Always build Hindi questions as primary; EN text rides inside each Question
      // (optionsEn/correctAnswerEn stay index-parallel through the shuffle)
      const questions = rows.map(r => mcqRowToQuestion(r));
      // bilingualData now carries only the EN question/explanation text for the toggle
      const bi: Record<string, { question_en: string; explanation_en: string }> = {};
      for (const r of rows) {
        const qid = `sub_${r.id}`;
        bi[qid] = {
          question_en: r.question_en || r.question,
          explanation_en: r.explaination_en || r.explanation,
        };
      }
      setBilingualData(bi);
      setPendingQuestions(questions);
      setQuizTopic(topicName);
      setView('shuffle');
    } catch {} finally {
      setLoading(false);
    }
  };

  // ── Shuffle confirm → start quiz ──
  const handleShuffleConfirm = (shuffled: Question[]) => {
    setQuizQuestions(shuffled);
    setView('quiz');
  };

  // ── Quiz complete ──
  const handleQuizComplete = (answers: Record<string, number>, timeTaken: number) => {
    let score = 0;
    for (const q of quizQuestions) {
      if (answers[q.id] === q.correctAnswer) score++;
    }
    setLastResults({ score, total: quizQuestions.length, answers: answers as any });
    setView('results');
    // Home screen Recent / weekly accuracy only track n8n banks
    saveN8nResult({
      subjectId: subjectId || '',
      subject: subject?.name || 'Subject',
      topic: fmtTopic(quizTopic),
      score,
      total: quizQuestions.length,
    }).catch(() => {});
  };

  // ── Open edit-tagged questions (like Electrician) ──
  const handleEditOpenAll = async () => {
    if (!subjectId) return;
    try {
      const rows = await getSubjectMCQRowsByTag(subjectId, 'edit');
      setEditTaggedQuestions(rows);
      setEditExpandedId(null);
      setView('edit');
    } catch {
      Alert.alert('Error', 'Failed to load tagged questions');
    }
  };

  const handleEditSaveTagged = async (row: SubjectMCQRow) => {
    if (!subjectId) return;
    setEditSaving(true);
    setEditSaveStatus('sending');
    try {
      const prefix = `sub_${subjectId}_${row.id}_`;
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(editForm)) {
        if (k.startsWith(prefix)) fields[k.slice(prefix.length)] = v;
      }
      if (Object.keys(fields).length > 0) {
        await updateSubjectMCQRow(subjectId, row.id, fields);
      }
      // Send to n8n
      const config = await getSubjectN8nConfig(subjectId);
      if (config.webhookUrl) {
        const mergedRow = { ...row, ...fields } as SubjectMCQRow;
        const editParam = (Array.isArray(config.params) ? config.params : []).find((p: any) => p.id === 'edit');
        if (editParam) {
          const customParamName = editParam.paramName || 'edit_question';
          const customParamValue = editParam.paramValue || String(row.id);
          const defaultParamName = editParam.defaultParamName || 'question_data';
          // Custom param: user's saved value (or row ID fallback); default param: full question JSON.
          // GET → query (checks pre-existing '?'); POST → JSON body (long JSON no longer hits URL limits).
          // Await the sync — fire-and-forget reported "saved" even when nothing reached n8n.
          const ok = await callN8nWebhook(config.webhookUrl, {
            [customParamName]: customParamValue,
            [defaultParamName]: JSON.stringify(mergedRow),
          }, (editParam.method || 'GET') as N8nMethod);
          if (!ok) {
            Alert.alert('Saved locally', 'Your edit was saved on this device, but it could NOT be sent to n8n. Check the webhook and try again.');
          }
        }
      }
      setEditSaveStatus('done');
      setTimeout(() => setEditSaveStatus('idle'), 1500);
    } catch {
      Alert.alert('Error', 'Failed to save.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleEditUntag = async (row: SubjectMCQRow) => {
    if (!subjectId) return;
    await removeSubjectQuestionTag(subjectId, `sub_${row.id}`, 'edit');
    setEditTaggedQuestions(prev => prev.filter(r => r.id !== row.id));
    setEditExpandedId(null);
  };

  // ── Flag change → local DB + n8n (same webhook pattern as edit/delete) ──
  // flag_question carries the FULL Hindi question text — n8n matches rows by question,
  // local row ids (3735 etc.) mean nothing on that side.
  const pushFlagToN8n = async (questionText: string, flag: FlagColor): Promise<boolean> => {
    if (!subjectId) return false;
    try {
      const config = await getSubjectN8nConfig(subjectId);
      if (!config.webhookUrl) return true; // nothing configured to sync with
      const params = Array.isArray(config.params) ? config.params : [];
      const p = params.find((x: any) => x.id === 'flag')
        || { paramName: 'flag_question', defaultParamName: 'flag_data', method: 'GET' };
      if (!p.paramName) return false;
      // GET → query; POST → JSON body. Custom param = full Hindi question text (n8n matches by question).
      return await callN8nWebhook(config.webhookUrl, {
        [p.paramName]: questionText,
        [p.defaultParamName || 'flag_data']: flag,
      }, (p.method || 'GET') as N8nMethod);
    } catch { return false; }
  };

  // Passed to QuizInterface — optimistic there, syncs here
  const handleQuizFlagChange = async (qid: string, flag: FlagColor, questionText: string): Promise<boolean> => {
    if (!subjectId) return false;
    const numId = parseInt(qid.replace('sub_', ''), 10);
    if (!isNaN(numId)) await updateSubjectMCQFlag(subjectId, numId, flag);
    const n8nOk = await pushFlagToN8n(questionText, flag);
    // Keep the list on screen honest even if this change came from the quiz
    setFlagRows(prev => prev.map(r => (r.id === numId ? { ...r, flag } : r)));
    return n8nOk;
  };

  const openFlagList = async () => {
    if (!subjectId) return;
    try {
      const rows = await getSubjectMCQRows(subjectId, 0, 50000);
      setFlagRows(rows);
      setView('flags');
    } catch {
      Alert.alert('Error', 'Failed to load flags');
    }
  };

  const handleFlagPick = async (row: SubjectMCQRow, flag: FlagColor) => {
    if (!subjectId || flagSavingId) return;
    const prev = normalizeFlag(row.flag);
    if (prev === flag) return;
    setFlagSavingId(row.id);
    // Local first — the container moves instantly
    setFlagRows(prevRows => prevRows.map(r => (r.id === row.id ? { ...r, flag } : r)));
    try {
      await updateSubjectMCQFlag(subjectId, row.id, flag);
      const ok = await pushFlagToN8n(row.question, flag);
      if (!ok) Alert.alert('Saved locally', 'Flag updated on this device, but it could NOT be sent to n8n. Check the webhook in Settings → n8n Integration.');
    } catch {
      setFlagRows(prevRows => prevRows.map(r => (r.id === row.id ? { ...r, flag: prev } : r)));
      Alert.alert('Error', 'Failed to save flag.');
    } finally {
      setFlagSavingId(null);
    }
  };

  // ── Back ──
  const handleBack = () => {
    if (view === 'quiz') {
      confirmAction('Exit Quiz?', 'Your progress will be lost.', () => {
        setView('overview'); setQuizQuestions([]);
      }, 'Exit');
    } else if (view === 'edit' || view === 'flags') {
      setView('overview');
    } else if (view === 'results') {
      setView('overview');
      setLastResults(null);
    } else {
      router.back();
    }
  };

  // ── Color ──
  const subjectColor = subject?.color || C.primary;

  // ── Animate ──
  useEffect(() => {
    fadeAnim.setValue(0);
    Animated.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
  }, [view]);

  // ═══════════════════════════════════════════════
  //  RENDER: Loading / Error
  // ═══════════════════════════════════════════════
  if (!subject || loadError) {
    return (
      <View style={[styles.container, { backgroundColor: C.background }]}>
        <View style={[styles.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} accessibilityLabel="Back">
            <Ionicons name="arrow-back" size={24} color={C.foreground} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: C.foreground }]} numberOfLines={1}>Subject</Text>
          <View style={{ width: 44 }} />
        </View>
        {loadError ? (
          <View style={styles.center}>
            <Ionicons name="alert-circle-outline" size={48} color={C.destructive} />
            <Text style={{ fontSize: FontSize.md, fontWeight: '600', color: C.foreground, textAlign: 'center' }}>
              Something went wrong
            </Text>
            <Text style={{ fontSize: FontSize.sm, color: C.mutedForeground, textAlign: 'center' }}>{loadError}</Text>
            <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
              <TouchableOpacity
                style={[styles.actionBtn, { borderColor: C.primary + '40', backgroundColor: C.primary + '10' }]}
                onPress={retryLoad}
              >
                <Ionicons name="refresh-outline" size={14} color={C.primary} />
                <Text style={{ color: C.primary, fontWeight: '600', fontSize: 12, marginLeft: 4 }}>Retry</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn, { borderColor: C.border, backgroundColor: C.muted }]}
                onPress={() => router.back()}
              >
                <Ionicons name="arrow-back" size={14} color={C.foreground} />
                <Text style={{ color: C.foreground, fontWeight: '600', fontSize: 12, marginLeft: 4 }}>Go Back</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={subjectColor} />
          </View>
        )}
      </View>
    );
  }

  // ═══════════════════════════════════════════════
  //  RENDER: Shuffle
  // ═══════════════════════════════════════════════
  if (view === 'shuffle') {
    return (
      <ShuffleScreen
        questions={pendingQuestions}
        testTitle={fmtTopic(quizTopic)}
        onConfirm={handleShuffleConfirm}
        onCancel={() => { setView('overview'); setPendingQuestions([]); }}
      />
    );
  }

  // ═══════════════════════════════════════════════
  //  RENDER: Quiz
  // ═══════════════════════════════════════════════
  if (view === 'quiz') {
    return (
      <QuizInterface
        questions={quizQuestions}
        onComplete={handleQuizComplete}
        bilingualData={bilingualData}
        onGetTags={subjectId ? (qid) => getSubjectQuestionTags(subjectId, qid) : undefined}
        onAddTag={subjectId ? (qid, tag) => addSubjectQuestionTag(subjectId, qid, tag) : undefined}
        onRemoveTag={subjectId ? (qid, tag) => removeSubjectQuestionTag(subjectId, qid, tag) : undefined}
        onDeleteQuestion={subjectId ? async (qid) => {
          const numId = parseInt(qid.replace('sub_', ''), 10);
          if (!isNaN(numId)) return deleteSubjectMCQById(subjectId, numId);
          return false;
        } : undefined}
        onDeleteN8n={subjectId ? async (qid, qText) => {
          // Per-subject delete webhook (was falling through to global electrician one)
          const config = await getSubjectN8nConfig(subjectId);
          if (!config.webhookUrl) return false;
          const del = (config.params || []).find((p: any) => p.id === 'delete');
          if (!del?.paramName) return false;
          const rowId = qid.replace('sub_', '');
          try {
            // GET → query; POST → JSON body (shared builder, 15s timeout)
            return await callN8nWebhook(config.webhookUrl, {
              [del.paramName]: del.paramValue || rowId,
              [del.defaultParamName || 'question']: qText,
            }, (del.method || 'GET') as N8nMethod);
          } catch { return false; }
        } : undefined}
        onQuestionDeleted={(qid) => {
          setQuizQuestions(prev => prev.filter(q => q.id !== qid));
        }}
        onFlagChange={handleQuizFlagChange}
      />
    );
  }

  // ═══════════════════════════════════════════════
  //  RENDER: Results
  // ═══════════════════════════════════════════════
  if (view === 'results' && lastResults) {
    const pctScore = pct(lastResults.score, lastResults.total);
    const grade = pctScore >= 90 ? 'A+' : pctScore >= 80 ? 'A' : pctScore >= 70 ? 'B' : pctScore >= 60 ? 'C' : 'D';
    return (
      <View style={[styles.container, { backgroundColor: C.background }]}>
        <View style={[styles.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
          <TouchableOpacity onPress={handleBack} style={styles.backBtn} accessibilityLabel="Back">
            <Ionicons name="arrow-back" size={24} color={C.foreground} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: C.foreground }]} numberOfLines={1}>Results</Text>
          <View style={{ width: 44 }} />
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.resultsContent}>
          <View style={[styles.resultsCard, { backgroundColor: C.card, borderColor: subjectColor + '40' }]}>
            <View style={[styles.resultsGradeCircle, { borderColor: subjectColor }]}>
              <Text style={[styles.resultsGrade, { color: subjectColor }]}>{grade}</Text>
            </View>
            <Text style={[styles.resultsScore, { color: C.foreground }]}>{lastResults.score}/{lastResults.total}</Text>
            <Text style={{ fontSize: FontSize.sm, color: C.mutedForeground }}>{pctScore}% Correct</Text>
          </View>
          <View style={styles.resultsActions}>
            <TouchableOpacity
              style={[styles.resultsBtn, { backgroundColor: subjectColor }]}
              onPress={() => { setView('overview'); setLastResults(null); }}
            >
              <Ionicons name="grid-outline" size={16} color={C.primaryForeground} />
              <Text style={{ color: C.primaryForeground, fontWeight: '700', marginLeft: 6 }}>Topics</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.resultsBtn, { backgroundColor: C.muted }]}
              onPress={() => {
                if (quizQuestions.length) {
                  setPendingQuestions(quizQuestions);
                  setView('shuffle');
                }
              }}
            >
              <Ionicons name="refresh-outline" size={16} color={C.foreground} />
              <Text style={{ color: C.foreground, fontWeight: '700', marginLeft: 6 }}>Retake</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    );
  }

  // ═══════════════════════════════════════════════
  //  RENDER: Edit (tagged questions list, like Electrician)
  // ═══════════════════════════════════════════════
  if (view === 'edit') {
    return (
      <View style={[styles.container, { backgroundColor: C.background }]}>
        <View style={[styles.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
          <TouchableOpacity onPress={handleBack} style={styles.backBtn} accessibilityLabel="Back">
            <Ionicons name="arrow-back" size={24} color={C.foreground} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: C.foreground }]} numberOfLines={1}>Tagged for Edit</Text>
          <View style={{ width: 44 }} />
        </View>
        {editSaveStatus === 'done' && (
          <View style={[styles.editSuccessBanner, { backgroundColor: C.success + '18', borderBottomColor: C.success + '30' }]}>
            <Ionicons name="checkmark-circle" size={16} color={C.success} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: C.success, marginLeft: 6 }}>Saved & sent to n8n</Text>
          </View>
        )}

        {editTaggedQuestions.length === 0 ? (
          <View style={styles.center}>
            <Ionicons name="checkmark-circle-outline" size={48} color={C.success} />
            <Text style={{ fontSize: 14, fontWeight: '600', color: C.foreground, marginTop: 8 }}>All clear!</Text>
            <Text style={{ fontSize: 12, color: C.mutedForeground, marginTop: 4 }}>No questions tagged for editing</Text>
          </View>
        ) : (
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
          >
          <ScrollView
            style={{ flex: 1 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: Spacing.md, gap: Spacing.md, paddingBottom: 40 }}
          >
            {editTaggedQuestions.map((row) => {
              const isExpanded = editExpandedId === row.id;
              const prefix = `sub_${subjectId}_${row.id}_`;
              return (
                <View key={row.id} style={[styles.editCard, { backgroundColor: C.card, borderColor: isExpanded ? subjectColor + '40' : C.border }]}>
                  {/* Card header */}
                  <TouchableOpacity
                    style={[styles.editCardHeader, { borderBottomColor: isExpanded ? C.border : 'transparent' }]}
                    onPress={() => {
                      setEditExpandedId(isExpanded ? null : row.id);
                      if (!isExpanded) {
                        // Initialize form fields for this row
                        const form: Record<string, string> = {};
                        for (const k of ['question', 'question_en', 'a_hindi', 'b_hindi', 'c_hindi', 'd_hindi', 'e_hindi',
                          'a_eng', 'b_eng', 'c_eng', 'd_eng', 'e_engl', 'answer', 'answer_en', 'explanation', 'explaination_en', 'index']) {
                          form[`${prefix}${k}`] = String((row as any)[k] || '');
                        }
                        setEditForm(prev => ({ ...prev, ...form }));
                      }
                    }}
                  >
                    <View style={[styles.editCardIcon, { backgroundColor: subjectColor + '18' }]}>
                      <Ionicons name="pencil-outline" size={14} color={subjectColor} />
                    </View>
                    <Text style={[styles.editCardText, { color: C.foreground }]} numberOfLines={isExpanded ? undefined : 2}>
                      {row.question || row.question_en}
                    </Text>
                    {row.index ? (
                      <View style={[styles.editIndexBadge, { backgroundColor: subjectColor + '15' }]}>
                        <Text style={{ fontSize: 9, fontWeight: '700', color: subjectColor }} numberOfLines={1}>{row.index}</Text>
                      </View>
                    ) : null}
                    <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={C.mutedForeground} />
                  </TouchableOpacity>

                  {/* Expanded edit form */}
                  {isExpanded && (
                    <View style={styles.editCardBody}>
                      {/* Index / Topic Dropdown */}
                      <View style={[styles.editSection, { backgroundColor: C.background, borderColor: C.border }]}>
                        <View style={styles.editSectionHeader}>
                          <Ionicons name="pricetag-outline" size={12} color={subjectColor} />
                          <Text style={[styles.editSectionTitle, { color: subjectColor }]}>Index / Topic</Text>
                        </View>
                        <TouchableOpacity
                          style={[styles.editInputFull, {
                            backgroundColor: C.card, borderColor: C.border,
                            flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                          }]}
                          activeOpacity={0.7}
                          onPress={() => { setTopicModalPrefix(`${prefix}index`); setTopicModalVisible(true); }}
                        >
                          <Text style={{
                            fontSize: 13, flex: 1,
                            color: editForm[`${prefix}index`] ? C.foreground : C.mutedForeground + '80',
                          }} numberOfLines={1}>
                            {editForm[`${prefix}index`] ? fmtTopic(editForm[`${prefix}index`]) : 'Select topic...'}
                          </Text>
                          <Ionicons name="chevron-down" size={16} color={C.mutedForeground} />
                        </TouchableOpacity>
                      </View>

                      {/* Hindi section */}
                      <View style={[styles.editSection, { borderColor: C.warning + '30' }]}>
                        <View style={styles.editSectionHeader}>
                          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.warning }} />
                          <Text style={[styles.editSectionTitle, { color: C.warning }]}>HINDI</Text>
                        </View>
                        <Text style={[styles.editFieldLabel, { color: C.mutedForeground }]}>प्रश्न</Text>
                        <TextInput
                          style={[styles.editInputFull, { color: C.foreground, backgroundColor: C.background, borderColor: C.border }]}
                          value={editForm[`${prefix}question`] || ''}
                          onChangeText={(t) => setEditForm(prev => ({ ...prev, [`${prefix}question`]: t }))}
                          multiline textAlignVertical="top"
                        />
                        {(['a_hindi', 'b_hindi', 'c_hindi', 'd_hindi', 'e_hindi'] as const).map((k, i) => (
                          <View key={k}>
                            <Text style={[styles.editFieldLabel, { color: C.mutedForeground }]}>{String.fromCharCode(65 + i)}</Text>
                            <TextInput
                              style={[styles.editInputFull, { color: C.foreground, backgroundColor: C.background, borderColor: C.border }]}
                              value={editForm[`${prefix}${k}`] || ''}
                              onChangeText={(t) => setEditForm(prev => ({ ...prev, [`${prefix}${k}`]: t }))}
                            />
                          </View>
                        ))}
                        <Text style={[styles.editFieldLabel, { color: C.mutedForeground }]}>सही उत्तर</Text>
                        <TextInput
                          style={[styles.editInputFull, { color: C.foreground, backgroundColor: C.background, borderColor: C.border }]}
                          value={editForm[`${prefix}answer`] || ''}
                          onChangeText={(t) => setEditForm(prev => ({ ...prev, [`${prefix}answer`]: t }))}
                        />
                      </View>

                      {/* English section */}
                      <View style={[styles.editSection, { borderColor: C.primary + '30' }]}>
                        <View style={styles.editSectionHeader}>
                          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.primary }} />
                          <Text style={[styles.editSectionTitle, { color: C.primary }]}>ENGLISH</Text>
                        </View>
                        <Text style={[styles.editFieldLabel, { color: C.mutedForeground }]}>Question</Text>
                        <TextInput
                          style={[styles.editInputFull, { color: C.foreground, backgroundColor: C.background, borderColor: C.border }]}
                          value={editForm[`${prefix}question_en`] || ''}
                          onChangeText={(t) => setEditForm(prev => ({ ...prev, [`${prefix}question_en`]: t }))}
                          multiline textAlignVertical="top"
                        />
                        {(['a_eng', 'b_eng', 'c_eng', 'd_eng', 'e_engl'] as const).map((k, i) => (
                          <View key={k}>
                            <Text style={[styles.editFieldLabel, { color: C.mutedForeground }]}>{String.fromCharCode(65 + i)}</Text>
                            <TextInput
                              style={[styles.editInputFull, { color: C.foreground, backgroundColor: C.background, borderColor: C.border }]}
                              value={editForm[`${prefix}${k}`] || ''}
                              onChangeText={(t) => setEditForm(prev => ({ ...prev, [`${prefix}${k}`]: t }))}
                            />
                          </View>
                        ))}
                        <Text style={[styles.editFieldLabel, { color: C.mutedForeground }]}>Answer</Text>
                        <TextInput
                          style={[styles.editInputFull, { color: C.foreground, backgroundColor: C.background, borderColor: C.border }]}
                          value={editForm[`${prefix}answer_en`] || ''}
                          onChangeText={(t) => setEditForm(prev => ({ ...prev, [`${prefix}answer_en`]: t }))}
                        />
                      </View>

                      {/* Explanation */}
                      <View style={[styles.editSection, { borderColor: C.primary + '30' }]}>
                        <View style={styles.editSectionHeader}>
                          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.primary }} />
                          <Text style={[styles.editSectionTitle, { color: C.primary }]}>EXPLANATION</Text>
                        </View>
                        <Text style={[styles.editFieldLabel, { color: C.mutedForeground }]}>व्याख्या (Hindi)</Text>
                        <TextInput
                          style={[styles.editInputFull, { color: C.foreground, backgroundColor: C.background, borderColor: C.border }]}
                          value={editForm[`${prefix}explanation`] || ''}
                          onChangeText={(t) => setEditForm(prev => ({ ...prev, [`${prefix}explanation`]: t }))}
                          multiline textAlignVertical="top"
                        />
                        <Text style={[styles.editFieldLabel, { color: C.mutedForeground }]}>Explanation (English)</Text>
                        <TextInput
                          style={[styles.editInputFull, { color: C.foreground, backgroundColor: C.background, borderColor: C.border }]}
                          value={editForm[`${prefix}explaination_en`] || ''}
                          onChangeText={(t) => setEditForm(prev => ({ ...prev, [`${prefix}explaination_en`]: t }))}
                          multiline textAlignVertical="top"
                        />
                      </View>

                      {/* Actions */}
                      <View style={{ flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xs }}>
                        <TouchableOpacity
                          style={[styles.editSaveBtn, { backgroundColor: C.success, opacity: editSaving ? 0.5 : 1 }]}
                          onPress={() => handleEditSaveTagged(row)} disabled={editSaving}
                        >
                          {editSaving ? <ActivityIndicator size={14} color={C.primaryForeground} /> : <Ionicons name="checkmark" size={14} color={C.primaryForeground} />}
                          <Text style={{ color: C.primaryForeground, fontWeight: '700', marginLeft: 6, fontSize: 12 }}>
                            {editSaving ? 'Saving...' : 'Save & Send'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.editUntagBtn, { borderColor: C.destructive + '30', backgroundColor: C.destructive + '08' }]}
                          onPress={() => handleEditUntag(row)}
                          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        >
                          <Ionicons name="close-circle-outline" size={14} color={C.destructive} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}
          </ScrollView>
          </KeyboardAvoidingView>
        )}

        {/* Topic Picker Modal */}
        <Modal visible={topicModalVisible} animationType="slide" transparent>
          <View style={styles.topicModalOverlay}>
            <View style={[styles.topicModalSheet, { backgroundColor: C.card, height: '65%' }]}>
              <View style={[styles.topicModalHeader, { borderBottomColor: C.border }]}>
                <Text style={{ fontSize: 15, fontWeight: '700', color: C.foreground }}>Select Topic</Text>
                <TouchableOpacity onPress={() => setTopicModalVisible(false)} style={{ padding: 4 }} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                  <Ionicons name="close" size={22} color={C.mutedForeground} />
                </TouchableOpacity>
              </View>
              <ScrollView contentContainerStyle={{ paddingBottom: 40 }} showsVerticalScrollIndicator>
                {topicCounts.map((tc) => {
                  const currentVal = editForm[topicModalPrefix] || '';
                  const isSelected = currentVal === tc.name;
                  return (
                    <TouchableOpacity
                      key={tc.name}
                      style={[styles.topicModalItem, {
                        backgroundColor: isSelected ? subjectColor + '15' : 'transparent',
                        borderLeftColor: isSelected ? subjectColor : 'transparent',
                      }]}
                      onPress={() => {
                        setEditForm(prev => ({ ...prev, [topicModalPrefix]: tc.name }));
                        setTopicModalVisible(false);
                      }}
                    >
                      <Ionicons name="document-text-outline" size={14} color={isSelected ? subjectColor : C.mutedForeground} />
                      <Text style={{
                        flex: 1, fontSize: 13, fontWeight: isSelected ? '700' : '500',
                        color: isSelected ? subjectColor : C.foreground,
                      }} numberOfLines={1}>
                        {topicLabel(modules, tc.name)}
                      </Text>
                      <Text style={{ fontSize: 11, color: C.mutedForeground }}>{tc.count}</Text>
                      {isSelected && <Ionicons name="checkmark" size={16} color={subjectColor} style={{ marginLeft: 6 }} />}
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          </View>
        </Modal>
      </View>
    );
  }

  // ═══════════════════════════════════════════════
  //  RENDER: Flag List (red / blue / green / gray containers)
  // ═══════════════════════════════════════════════
  if (view === 'flags') {
    const groups = FLAG_COLORS.map(f => ({
      f,
      meta: FLAG_META[f],
      rows: flagRows.filter(r => normalizeFlag(r.flag) === f),
    }));
    const grayCount = groups.find(g => g.f === 'gray')?.rows.length || 0;

    return (
      <View style={[styles.container, { backgroundColor: C.background }]}>
        <View style={[styles.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
          <TouchableOpacity onPress={handleBack} style={styles.backBtn} accessibilityLabel="Back">
            <Ionicons name="arrow-back" size={24} color={C.foreground} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: C.foreground }]} numberOfLines={1}>Flag List</Text>
          <View style={{ width: 44 }} />
        </View>

        {grayCount > 0 && (
          <View style={[styles.editSuccessBanner, { backgroundColor: C.warning + '15', borderBottomColor: C.warning + '30' }]}>
            <Ionicons name="warning" size={16} color={C.warning} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: C.warning, marginLeft: 6, flex: 1 }}>
              {grayCount} question{grayCount === 1 ? '' : 's'} without a flag — n8n returned an empty value (workflow bug).
            </Text>
          </View>
        )}

        {flagRows.length === 0 ? (
          <View style={styles.center}>
            <Ionicons name="flag-outline" size={48} color={C.mutedForeground} />
            <Text style={{ fontSize: 14, fontWeight: '600', color: C.foreground, marginTop: 8 }}>No questions yet</Text>
            <Text style={{ fontSize: 12, color: C.mutedForeground, marginTop: 4 }}>Fetch from n8n first.</Text>
          </View>
        ) : (
          <ScrollView contentContainerStyle={{ padding: Spacing.md, gap: Spacing.md, paddingBottom: 40 }}>
            {groups.map(({ f, meta, rows }) => {
              const open = !!flagOpen[f];
              return (
                <View
                  key={f}
                  style={[styles.flagGroup, {
                    backgroundColor: C.card,
                    borderColor: rows.length ? meta.hex + '55' : C.border,
                    borderLeftColor: meta.hex,
                  }]}
                >
                  <TouchableOpacity
                    style={styles.flagGroupHeader}
                    onPress={() => setFlagOpen(prev => ({ ...prev, [f]: !open }))}
                    activeOpacity={0.75}
                  >
                    <View style={[styles.flagGroupIcon, { backgroundColor: meta.hex + '20' }]}>
                      <Ionicons name={f === 'gray' ? 'help-circle-outline' : 'flag'} size={15} color={meta.hex} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 13, fontWeight: '800', color: meta.hex }}>
                        {f === 'red' ? '🔴 ' : f === 'blue' ? '🔵 ' : f === 'green' ? '🟢 ' : '⚪ '}
                        {f === 'gray' ? 'NO FLAG (BUG)' : meta.label.toUpperCase()}
                      </Text>
                      <Text style={{ fontSize: 10, color: C.mutedForeground }}>{meta.desc}</Text>
                    </View>
                    <View style={[styles.flagGroupCount, { backgroundColor: meta.hex + '18' }]}>
                      <Text style={{ fontSize: 12, fontWeight: '800', color: meta.hex }}>{rows.length}</Text>
                    </View>
                    <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={C.mutedForeground} />
                  </TouchableOpacity>

                  {open && rows.length === 0 && (
                    <Text style={{ fontSize: 11.5, color: C.mutedForeground, paddingHorizontal: Spacing.md, paddingBottom: Spacing.md }}>
                      Nothing here.
                    </Text>
                  )}

                  {open && rows.map(row => {
                    const cur = normalizeFlag(row.flag);
                    return (
                      <View key={row.id} style={[styles.flagCard, { backgroundColor: C.background, borderColor: C.border }]}>
                        <Text style={[styles.flagCardText, { color: C.foreground }]} numberOfLines={3}>
                          {row.question || row.question_en}
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, marginTop: Spacing.sm }}>
                          {row.index ? (
                            <View style={[styles.editIndexBadge, { backgroundColor: subjectColor + '15' }]}>
                              <Text style={{ fontSize: 9, fontWeight: '700', color: subjectColor }} numberOfLines={1}>
                                {fmtTopic(row.index)}
                              </Text>
                            </View>
                          ) : <View style={{ flex: 1 }} />}
                          <View style={{ flex: 1 }} />
                          <View style={{ flexDirection: 'row', gap: Spacing.xs }}>
                            {(['red', 'blue', 'green'] as const).map(cf => {
                              const cm = FLAG_META[cf];
                              const active = cur === cf;
                              return (
                                <TouchableOpacity
                                  key={cf}
                                  style={[styles.flagPick, {
                                    backgroundColor: active ? cm.hex : cm.hex + '12',
                                    borderColor: cm.hex,
                                    opacity: flagSavingId === row.id ? 0.5 : 1,
                                  }]}
                                  onPress={() => handleFlagPick(row, cf)}
                                  disabled={flagSavingId === row.id}
                                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                                  accessibilityLabel={`Set ${cm.label}`}
                                >
                                  <Ionicons name="flag" size={13} color={active ? '#FFF' : cm.hex} />
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>
                      </View>
                    );
                  })}
                </View>
              );
            })}
          </ScrollView>
        )}
      </View>
    );
  }

  // ═══════════════════════════════════════════════
  //  RENDER: Overview (main screen)
  // ═══════════════════════════════════════════════
  return (
    <View style={[styles.container, { backgroundColor: C.background }]}>
      {/* Header */}
      <View style={[styles.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
        <TouchableOpacity onPress={handleBack} style={styles.backBtn} accessibilityLabel="Back">
          <Ionicons name="arrow-back" size={24} color={C.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: C.foreground }]} numberOfLines={1}>{subject.name}</Text>
        {totalQuestions > 0 ? (
          <View style={{ flexDirection: 'row' }}>
            {/* Flag list — red / blue / green / gray containers */}
            <TouchableOpacity onPress={openFlagList} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
              accessibilityLabel="Open flag list">
              <Ionicons name="flag-outline" size={20} color={subjectColor} />
            </TouchableOpacity>
            <TouchableOpacity onPress={handleEditOpenAll} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
              accessibilityLabel="Edit tagged questions">
              <Ionicons name="pencil-outline" size={20} color={subjectColor} />
            </TouchableOpacity>
          </View>
        ) : (
          <View style={{ width: 44 }} />
        )}
      </View>

      <Animated.View style={{ flex: 1, opacity: fadeAnim }}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={subjectColor} />
            </View>
          ) : totalQuestions === 0 ? (
            // ── Empty state ──
            <View style={styles.center}>
              <View style={[styles.logoOuter, { backgroundColor: subjectColor + '10' }]}>
                <View style={[styles.logoInner, { backgroundColor: subjectColor + '20' }]}>
                  <Ionicons name="book-outline" size={48} color={subjectColor} />
                </View>
              </View>
              <Text style={[styles.title, { color: C.foreground }]}>{subject.name}</Text>
              <Text style={[styles.subtitle, { color: C.mutedForeground }]}>
                Fetch questions from your n8n webhook to start studying.
              </Text>
              <TouchableOpacity
                style={[styles.fetchBtn, { backgroundColor: subjectColor, opacity: fetching ? 0.6 : 1 }]}
                onPress={handleFetch} disabled={fetching}
              >
                {fetching ? (
                  <ActivityIndicator size="small" color={C.primaryForeground} />
                ) : (
                  <Ionicons name="cloud-download-outline" size={20} color={C.primaryForeground} />
                )}
                <Text style={{ color: C.primaryForeground, fontWeight: '700', fontSize: 15, marginLeft: 8 }}>
                  {fetching ? 'Fetching...' : 'Fetch Questions'}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              {/* Stats */}
              <View style={styles.statsRow}>
                <View style={[styles.statCard, { backgroundColor: C.card, borderColor: subjectColor + '30' }]}>
                  <View style={[styles.statIcon, { backgroundColor: subjectColor + '20' }]}>
                    <Ionicons name="help-circle-outline" size={20} color={subjectColor} />
                  </View>
                  <View>
                    <Text style={[styles.statNum, { color: C.foreground }]}>{totalQuestions}</Text>
                    <Text style={[styles.statLbl, { color: C.mutedForeground }]}>Questions</Text>
                  </View>
                </View>
                <View style={[styles.statCard, { backgroundColor: C.card, borderColor: C.border }]}>
                  <View style={[styles.statIcon, { backgroundColor: C.primary + '20' }]}>
                    <Ionicons name="folder-outline" size={20} color={C.primary} />
                  </View>
                  <View>
                    <Text style={[styles.statNum, { color: C.foreground }]}>{topicCounts.length}</Text>
                    <Text style={[styles.statLbl, { color: C.mutedForeground }]}>Topics</Text>
                  </View>
                </View>
              </View>

              {/* Actions */}
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={[styles.actionBtn, { borderColor: subjectColor + '40', backgroundColor: subjectColor + '10' }]}
                  onPress={handleFetch} disabled={fetching}
                >
                  {fetching ? <ActivityIndicator size={14} color={subjectColor} /> : <Ionicons name="refresh-outline" size={14} color={subjectColor} />}
                  <Text style={{ color: subjectColor, fontWeight: '600', fontSize: 12, marginLeft: 4 }}>
                    {fetching ? 'Fetching...' : 'Refresh'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { borderColor: C.destructive + '30', backgroundColor: C.destructive + '08', opacity: clearing ? 0.5 : 1 }]}
                  onPress={handleClear} disabled={clearing}
                >
                  {clearing ? <ActivityIndicator size="small" color={C.destructive} /> : <Ionicons name="trash-outline" size={14} color={C.destructive} />}
                  <Text style={{ color: C.destructive, fontWeight: '600', fontSize: 12, marginLeft: 4 }}>{clearing ? 'Clearing...' : 'Clear All'}</Text>
                </TouchableOpacity>
              </View>

              {/* Topics — grouped via Settings → Know → Built in Topic Names; flat when unmapped */}
              {(() => {
                const lo = (x: string) => (x || '').trim().toLowerCase();
                const tcMap: Record<string, number> = {};
                topicCounts.forEach(tc => { tcMap[lo(tc.name)] = tc.count; });
                const known = new Set(modules.flatMap(m => m.topics.map(t => lo(t.raw))));
                const others = topicCounts.filter(tc => !known.has(lo(tc.name)));
                const groups = modules
                  .map(mod => ({
                    mod,
                    items: mod.topics
                      .map(t => ({ raw: t.raw, label: t.label, count: tcMap[lo(t.raw)] || 0 }))
                      .filter(i => i.count > 0),
                  }))
                  .filter(g => g.items.length > 0);
                // No mapping for this subject → single "All Topics" section (old flat look)
                const hc = modules.length ? C.mutedForeground : subjectColor;
                return (
                  <>
                    {groups.map(({ mod, items }) => {
                      const totalQ = items.reduce((sum, i) => sum + i.count, 0);
                      return (
                        <View key={mod.title} style={{ marginBottom: Spacing.md }}>
                          <View style={[styles.moduleHeader, { backgroundColor: mod.color + '0D', borderLeftColor: mod.color }]}>
                            <View style={[styles.moduleIconBox, { backgroundColor: mod.color + '20' }]}>
                              <Ionicons name={mod.icon as any} size={16} color={mod.color} />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={[styles.moduleTitle, { color: mod.color }]}>{mod.title}</Text>
                              <Text style={{ fontSize: 10, color: C.mutedForeground }}>{items.length} topics · {totalQ} Q</Text>
                            </View>
                          </View>
                          <View style={styles.topicGrid}>
                            {items.map(item => (
                              <TouchableOpacity
                                key={item.raw}
                                style={[styles.topicCard, { backgroundColor: C.card, borderColor: C.border }]}
                                onPress={() => handleTopicPress(item.raw)}
                                activeOpacity={0.7}
                              >
                                <View style={[styles.topicIconWrap, { backgroundColor: mod.color + '15' }]}>
                                  <Ionicons name={mod.icon as any} size={13} color={mod.color} />
                                </View>
                                <Text style={[styles.topicName, { color: C.foreground }]} numberOfLines={1}>
                                  {item.label}
                                </Text>
                                <View style={[styles.topicBadge, { backgroundColor: mod.color + '18' }]}>
                                  <Text style={{ fontSize: 10, fontWeight: '700', color: mod.color }}>{item.count}</Text>
                                </View>
                              </TouchableOpacity>
                            ))}
                          </View>
                        </View>
                      );
                    })}
                    {others.length > 0 && (
                      <View style={{ marginBottom: Spacing.md }}>
                        <View style={[styles.moduleHeader, { backgroundColor: hc + '0D', borderLeftColor: hc }]}>
                          <View style={[styles.moduleIconBox, { backgroundColor: hc + '20' }]}>
                            <Ionicons name={modules.length ? 'help-circle-outline' : 'folder-outline'} size={16} color={hc} />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.moduleTitle, { color: hc }]}>
                              {modules.length ? 'Other Topics' : 'All Topics'}
                            </Text>
                            <Text style={{ fontSize: 10, color: C.mutedForeground }}>{others.length} topics</Text>
                          </View>
                        </View>
                        <View style={styles.topicGrid}>
                          {others.map(tc => (
                            <TouchableOpacity
                              key={tc.name}
                              style={[styles.topicCard, { backgroundColor: C.card, borderColor: C.border }]}
                              onPress={() => handleTopicPress(tc.name)}
                              activeOpacity={0.7}
                            >
                              <View style={[styles.topicIconWrap, { backgroundColor: hc + '18' }]}>
                                <Ionicons name="document-text-outline" size={13} color={hc} />
                              </View>
                              <Text style={[styles.topicName, { color: C.foreground }]} numberOfLines={1}>
                                {fmtTopic(tc.name)}
                              </Text>
                              <View style={[styles.topicBadge, { backgroundColor: hc + '15' }]}>
                                <Text style={{ fontSize: 10, fontWeight: '700', color: hc }}>{tc.count}</Text>
                              </View>
                            </TouchableOpacity>
                          ))}
                        </View>
                      </View>
                    )}
                  </>
                );
              })()}
            </>
          )}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

// ─── Styles ───

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingTop: Spacing.sm, paddingBottom: Spacing.sm,
    paddingHorizontal: Spacing.md, borderBottomWidth: 1,
  },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: FontSize.lg, fontWeight: '700', flex: 1, textAlign: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: Spacing.xxxl, gap: Spacing.lg },
  scrollContent: { padding: Spacing.md, paddingBottom: 40 },

  // Empty
  logoOuter: { width: 120, height: 120, borderRadius: 60, alignItems: 'center', justifyContent: 'center' },
  logoInner: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: FontSize.xxl, fontWeight: '700', textAlign: 'center' },
  subtitle: { fontSize: FontSize.sm, textAlign: 'center', lineHeight: 20 },
  fetchBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.lg, paddingHorizontal: Spacing.xxl,
    borderRadius: BorderRadius.lg, minWidth: 200,
    boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
  },

  // Stats
  statsRow: { flexDirection: 'row', gap: Spacing.sm, marginBottom: Spacing.md },
  statCard: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.md,
    padding: Spacing.md, borderRadius: BorderRadius.lg, borderWidth: 1,
  },
  statIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  statNum: { fontSize: 20, fontWeight: '800' },
  statLbl: { fontSize: 11, fontWeight: '500' },

  // Actions
  actionRow: { flexDirection: 'row', gap: Spacing.sm, marginBottom: Spacing.lg },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.md, borderRadius: BorderRadius.lg, borderWidth: 1,
  },

  // Topics — module grouping
  moduleTitle: { fontSize: 13, fontWeight: '800' },
  moduleHeader: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.md,
    padding: Spacing.md, borderRadius: BorderRadius.md, borderLeftWidth: 3,
    marginBottom: Spacing.sm,
  },
  moduleIconBox: {
    width: 32, height: 32, borderRadius: BorderRadius.sm,
    alignItems: 'center', justifyContent: 'center',
  },
  topicGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
  topicCard: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm + 2,
    borderRadius: BorderRadius.md, borderWidth: 1,
    minWidth: '48%', flex: 1, maxWidth: '49.5%',
  },
  topicIconWrap: {
    width: 24, height: 24, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center',
  },
  topicName: { fontSize: 11, fontWeight: '600', flex: 1 },
  topicBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },

  // Results
  resultsContent: { padding: Spacing.md, gap: Spacing.sm, paddingBottom: 40 },
  resultsCard: {
    alignItems: 'center', padding: Spacing.xl, borderRadius: BorderRadius.xl,
    borderWidth: 1, gap: Spacing.sm, marginBottom: Spacing.sm,
  },
  resultsGradeCircle: {
    width: 64, height: 64, borderRadius: 32, borderWidth: 2,
    alignItems: 'center', justifyContent: 'center',
  },
  resultsGrade: { fontSize: 28, fontWeight: '900' },
  resultsScore: { fontSize: 24, fontWeight: '800' },
  resultsActions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.sm },
  resultsBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.md, borderRadius: BorderRadius.lg,
  },

  // Edit
  editCard: { borderRadius: BorderRadius.xl, borderWidth: 1, overflow: 'hidden' },
  editCardHeader: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    padding: Spacing.md, paddingVertical: Spacing.md + 2,
  },
  editCardIcon: { width: 30, height: 30, borderRadius: BorderRadius.sm + 2, alignItems: 'center', justifyContent: 'center' },
  editCardText: { flex: 1, fontSize: 12.5, fontWeight: '600', lineHeight: 18 },
  editIndexBadge: {
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: BorderRadius.sm,
    maxWidth: 80,
  },
  editCardBody: { paddingHorizontal: Spacing.md, paddingBottom: Spacing.lg, gap: Spacing.md },
  editSection: {
    borderRadius: BorderRadius.lg, borderWidth: 1, padding: Spacing.md, gap: Spacing.xs,
  },
  editSectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: Spacing.xs },
  editSectionTitle: { fontSize: 11, fontWeight: '800', letterSpacing: 0.3 },
  // Topic picker modal
  topicModalOverlay: {
    flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)',
  },
  topicModalSheet: {
    borderTopLeftRadius: BorderRadius.xl, borderTopRightRadius: BorderRadius.xl,
    paddingTop: Spacing.md,
  },
  topicModalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg, paddingBottom: Spacing.md, borderBottomWidth: 1,
  },
  topicModalItem: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm + 2,
    borderLeftWidth: 3, marginLeft: 0, gap: Spacing.sm,
  },
  editFieldLabel: { fontSize: 10.5, fontWeight: '600', marginBottom: 3 },
  editInputFull: {
    borderRadius: BorderRadius.md, borderWidth: 1,
    paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm,
    fontSize: 13, lineHeight: 18,
  },
  editSaveBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.md - 1, borderRadius: BorderRadius.lg,
  },
  editUntagBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.md - 1, paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg, borderWidth: 1,
  },
  editSuccessBanner: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md, borderBottomWidth: 1,
  },

  // Flag list
  flagGroup: { borderRadius: BorderRadius.xl, borderWidth: 1, borderLeftWidth: 4, overflow: 'hidden' },
  flagGroupHeader: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    padding: Spacing.md,
  },
  flagGroupIcon: {
    width: 30, height: 30, borderRadius: BorderRadius.sm + 2,
    alignItems: 'center', justifyContent: 'center',
  },
  flagGroupCount: {
    minWidth: 32, paddingHorizontal: 8, paddingVertical: 3,
    borderRadius: BorderRadius.sm, alignItems: 'center',
  },
  flagCard: {
    marginHorizontal: Spacing.md, marginBottom: Spacing.sm,
    padding: Spacing.md, borderRadius: BorderRadius.lg, borderWidth: 1,
  },
  flagCardText: { fontSize: 12.5, fontWeight: '600', lineHeight: 18 },
  flagPick: {
    width: 34, height: 30, borderRadius: BorderRadius.sm, borderWidth: 1.5,
    alignItems: 'center', justifyContent: 'center',
  },
});
