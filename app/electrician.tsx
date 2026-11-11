import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator,
  Alert, Platform, ScrollView, TextInput, Modal, Image,
  KeyboardAvoidingView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, Spacing, BorderRadius, FontSize } from '../lib/theme';
import { confirmAction } from '../lib/confirm';
import { getItem } from '../lib/storage';
import {
  insertMCQRows, getMCQCount, getTopicCounts,
  clearMCQTable, getMCQByIndex, MCQRow,
  getMCQRowsByTag, updateMCQRow, removeQuestionTag,
} from '../lib/electrician-db';
import { Question } from '../lib/types';
import { normalizeFlag } from '../lib/utils';
import { saveN8nResult } from '../lib/n8n-results';
import { TopicModule, defaultModules, getModules, topicLabel, MODE_ELECTRICIAN_KEY } from '../lib/topic-map';
import { buildN8nRequest, callN8nWebhook, N8nMethod } from '../lib/n8n-request';
import ShuffleScreen from '../components/ShuffleScreen';
import QuizInterface from '../components/QuizInterface';

const N8N_WEBHOOK_KEY = 'examforge_n8n_webhook_url';
const N8N_PARAMS_KEY = 'examforge_n8n_params';

type TopicMap = Record<string, number>;

function fmtTopic(raw: string): string {
  return raw.replace(/_/g, ' ');
}

/** Convert MCQRow (Hindi primary) → Question format with index-parallel EN mirror */
function mcqRowToQuestion(row: MCQRow): Question {
  const hi = [row.a_hindi, row.b_hindi, row.c_hindi, row.d_hindi, row.e_hindi];
  const en = [row.a_eng, row.b_eng, row.c_eng, row.d_eng, row.e_engl];
  // Hindi decides which slots exist; EN mirrors the SAME slots (blank = missing
  // translation). Separate filtering desynced HI/EN indexes after option shuffle.
  const keep = hi.map((s, i) => (s && s.trim() ? i : -1)).filter(i => i >= 0);
  const options = keep.map(i => hi[i]!);
  const optionsEn = keep.map(i => en[i] || '');
  const slotOf = (raw: string | undefined, slots: (string | undefined)[]): number => {
    const low = (raw || '').trim().toLowerCase();
    if (!low) return -1;
    let s = slots.findIndex(o => o && o.trim().toLowerCase() === low);
    if (s < 0) {
      const m = low.match(/^\(?([a-e])\)?/);
      s = m ? m[1].charCodeAt(0) - 97 : -1;
    }
    return s;
  };
  const pos = (s: number) => { const p = keep.indexOf(s); return p >= 0 ? p : 0; };
  const hiSlot = slotOf(row.answer, hi);
  const enSlot = slotOf(row.answer_en || row.answer, en);
  return {
    id: `ecq_${row.id}`,
    question: row.question || row.question_en || '',
    options,
    optionsEn,
    correctAnswer: pos(hiSlot),
    correctAnswerEn: pos(enSlot >= 0 ? enSlot : hiSlot),
    explanation: row.explanation || row.explaination_en || '',
    difficulty: 'medium' as const,
    topic: row.index || '',
    flag: normalizeFlag(row.flag),
  };
}

export default function ElectricianScreen() {
  const router = useRouter();
  const { colors: C } = useTheme();
  const insets = useSafeAreaInsets();

  // ─── Overview state ───
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [topicCount, setTopicCount] = useState(0);
  const [topicMap, setTopicMap] = useState<TopicMap>({});
  const [webhookUrl, setWebhookUrl] = useState('');
  const [clearing, setClearing] = useState(false);
  // Topic modules come from Settings → Know → Built in Topic Names (seed = built-ins)
  const [modules, setModules] = useState<TopicModule[]>(defaultModules(MODE_ELECTRICIAN_KEY));
  const tLabel = (raw: string) => topicLabel(modules, raw);

  // ─── Quiz state ───
  const [view, setView] = useState<'overview' | 'shuffle' | 'quiz' | 'results' | 'edit'>('overview');
  const [quizQuestions, setQuizQuestions] = useState<Question[]>([]);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizTime, setQuizTime] = useState(0);
  const [quizTitle, setQuizTitle] = useState('');
  const [quizBilingual, setQuizBilingual] = useState<Record<string, { question_en: string; explanation_en: string }>>({});

  // ─── Edit state ───
  const [editQuestions, setEditQuestions] = useState<MCQRow[]>([]);
  const [editExpandedId, setEditExpandedId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<Record<string, string>>({});
  const [editSaving, setEditSaving] = useState(false);
  const [editSaveStatus, setEditSaveStatus] = useState<'idle' | 'sending' | 'done'>('idle');
  const [editTab, setEditTab] = useState<'hindi' | 'english'>('hindi');
  const [topicModalVisible, setTopicModalVisible] = useState(false);
  const [topicModalPrefix, setTopicModalPrefix] = useState('');
  // Ref always kept in sync via updateEditField — avoids stale state on save
  const editFormRef = useRef<Record<string, string>>({});
  const updateEditField = (key: string, value: string) => {
    editFormRef.current = { ...editFormRef.current, [key]: value };
    setEditForm(prev => ({ ...prev, [key]: value }));
  };

  const loadOverview = async () => {
    setLoading(true);
    try {
      const url = await getItem(N8N_WEBHOOK_KEY);
      setWebhookUrl(url || '');
      setModules(await getModules(MODE_ELECTRICIAN_KEY));
      const count = await getMCQCount();
      setTotalCount(count);
      if (count > 0) {
        const tc = await getTopicCounts();
        const map: TopicMap = {};
        for (const t of tc) map[t.name] = t.count;
        setTopicMap(map);
        setTopicCount(tc.length);
      } else { setTopicMap({}); setTopicCount(0); }
    } catch { setTotalCount(0); setTopicCount(0); setTopicMap({}); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadOverview(); }, []);

  const handleEditOpen = async () => {
    try {
      const rows = await getMCQRowsByTag('edit');
      setEditQuestions(rows);
      setEditExpandedId(null);
      setEditForm({});
      setView('edit');
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Failed to load tagged questions');
    }
  };

  const handleEditSave = async (row: MCQRow) => {
    setEditSaving(true);
    setEditSaveStatus('sending');
    try {
      const prefix = `ecq_${row.id}_`;
      // Always read from ref to get latest form data (avoids stale state)
      const currentForm = { ...editFormRef.current };
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(currentForm)) {
        if (k.startsWith(prefix)) fields[k.slice(prefix.length)] = v;
      }
      if (Object.keys(fields).length > 0) {
        await updateMCQRow(row.id, fields);
      }
      // Merge edited fields into row before sending so n8n gets updated data on first click
      const mergedRow = { ...row, ...fields } as MCQRow;
      const synced = await sendN8NEdit(mergedRow);
      if (!synced) {
        Alert.alert('Saved locally', 'Your edit was saved on this device, but it could NOT be sent to n8n. Check the webhook and try again.');
      }
      // Update local list with merged data
      setEditQuestions(prev => prev.map(r => r.id === row.id ? mergedRow : r));
      setEditSaveStatus('done');
      setEditExpandedId(null);
      setEditForm({});
      editFormRef.current = {};
      setTimeout(() => setEditSaveStatus('idle'), 1500);
    } catch (e: any) {
      setEditSaveStatus('idle');
      Alert.alert('Error', e?.message || 'Save failed');
    } finally { setEditSaving(false); }
  };

  const handleUntag = async (row: MCQRow) => {
    try {
      await removeQuestionTag(`ecq_${row.id}`, 'edit');
      setEditQuestions(prev => prev.filter(r => r.id !== row.id));
      setEditExpandedId(null);
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Untag failed');
    }
  };

  const sendN8NEdit = async (row: MCQRow): Promise<boolean> => {
    try {
      const url = await getItem(N8N_WEBHOOK_KEY);
      if (!url) return true; // n8n not configured — local save is enough
      const paramsJson = await getItem(N8N_PARAMS_KEY);
      let customParamName = 'edit_question';
      let customParamValue = '';
      let defaultParamName = 'question_data';
      let method = 'GET';
      if (paramsJson) {
        try {
          const params = JSON.parse(paramsJson);
          const p = params.find((x: any) => x.id === 'edit');
          if (p) {
            if (p.paramName) customParamName = p.paramName;
            if (p.paramValue !== undefined) customParamValue = p.paramValue;
            if (p.defaultParamName) defaultParamName = p.defaultParamName;
            if (p.method) method = p.method;
          }
        } catch {}
      }
      // Build full question JSON for default param
      const questionData = {
        id: row.id,
        question: row.question, a_hindi: row.a_hindi, b_hindi: row.b_hindi,
        c_hindi: row.c_hindi, d_hindi: row.d_hindi, answer: row.answer,
        explanation: row.explanation, question_en: row.question_en,
        a_eng: row.a_eng, b_eng: row.b_eng, c_eng: row.c_eng,
        d_eng: row.d_eng, answer_en: row.answer_en,
        explaination_en: row.explaination_en, index: row.index || '',
      };
      // Custom param: user's number; default param: full question JSON.
      // GET → query string; POST → JSON body (long bilingual JSON no longer hits URL limits).
      // Await the sync — fire-and-forget reported "saved" even when nothing reached n8n.
      return await callN8nWebhook(url, {
        [customParamName]: customParamValue || String(row.id),
        [defaultParamName]: JSON.stringify(questionData),
      }, method as N8nMethod);
    } catch {
      return false;
    }
  };

  const handleFetch = async () => {
    if (!webhookUrl) { Alert.alert('No Webhook', 'Configure in Settings → N8N.'); return; }
    setFetching(true);
    try {
      const savedParamsJson = await getItem(N8N_PARAMS_KEY);
      let fetchParam: { method: string; paramName: string; paramValue: string } | null = null;
      if (savedParamsJson) {
        try { fetchParam = JSON.parse(savedParamsJson).find((p: any) => p.id === 'fetch') || null; } catch {}
      }
      // GET → query param; POST → JSON body. Same builder as every subject screen.
      const req = buildN8nRequest(
        webhookUrl,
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
      if (!items.length) { Alert.alert('Empty', 'N8N returned 0 records.'); setFetching(false); return; }
      // Validate shape BEFORE clearing the bank — a changed n8n payload must not wipe stored questions
      const valid = items.filter(r => r && typeof r === 'object' && (r.question || r.question_en));
      if (!valid.length) {
        const fields = items[0] && typeof items[0] === 'object' ? Object.keys(items[0]).slice(0, 12).join(', ') : typeof items[0];
        Alert.alert('Unrecognized shape', `Got ${items.length} records but none have a "question" field.\nReceived fields: ${fields}\n\nCheck your n8n workflow output.`);
        setFetching(false);
        return;
      }
      await clearMCQTable();
      const inserted = await insertMCQRows(valid);
      await loadOverview();
      const skipped = valid.length - inserted;
      Alert.alert('Fetched', skipped > 0
        ? `${inserted} questions stored (${skipped} skipped — invalid rows).`
        : `${inserted} questions stored.`);
    } catch (err: any) {
      Alert.alert('Failed', err?.name === 'AbortError' ? 'Timed out.' : err?.message || 'Fetch error.');
    } finally { setFetching(false); }
  };

  const handleClear = () => {
    // Item 8: Clear bank was one tap, zero confirmation — permanent data loss.
    confirmAction('Clear Bank?', 'This will permanently delete ALL stored Electrician questions and tags.', async () => {
      setClearing(true);
      try {
        await clearMCQTable();
        setTotalCount(0); setTopicCount(0); setTopicMap({});
      } catch (e: any) { Alert.alert('Error', e?.message); } finally { setClearing(false); }
    }, 'Clear All');
  };

  // ─── Topic click → start quiz ───
  const handleTopicPress = async (name: string) => {
    try {
      const rows = await getMCQByIndex(name);
      if (rows.length === 0) { Alert.alert('No Questions', `No questions found for "${tLabel(name)}".`); return; }
      const questions = rows.map(mcqRowToQuestion);
      // EN question/explanation text only — EN options + answer live on the Question
      // (optionsEn/correctAnswerEn), so the shuffle keeps both languages aligned.
      const bi: Record<string, { question_en: string; explanation_en: string }> = {};
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        bi[questions[i].id] = {
          question_en: r.question_en || '',
          explanation_en: r.explaination_en || '',
        };
      }
      setQuizBilingual(bi);
      setQuizQuestions(questions);
      setQuizTitle(tLabel(name));
      setView('shuffle');
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Failed to load questions');
    }
  };

  const handleShuffleConfirm = (shuffled: Question[]) => {
    setQuizQuestions(shuffled);
    setView('quiz');
  };

  const handleShuffleCancel = () => {
    setView('overview');
    setQuizQuestions([]);
  };

  const handleQuizComplete = (answers: Record<string, number>, time: number) => {
    setQuizAnswers(answers);
    setQuizTime(time);
    setView('results');
    // Home screen Recent / weekly accuracy only track n8n banks
    const score = quizQuestions.filter(q => answers[q.id] === q.correctAnswer).length;
    saveN8nResult({
      // Reserved id — never collides with a user subject literally named "Electrician"
      subjectId: MODE_ELECTRICIAN_KEY,
      subject: 'Electrician',
      topic: quizTitle,
      score,
      total: quizQuestions.length,
    }).catch(() => {});
  };

  const handleRetry = () => {
    setQuizAnswers({});
    setView('shuffle');
  };

  const handleNewTest = () => {
    setView('overview');
    setQuizQuestions([]);
    setQuizAnswers({});
  };

  const hasData = totalCount > 0;

  // ─── Quiz views ───
  if (view === 'shuffle') {
    return <ShuffleScreen questions={quizQuestions} onConfirm={handleShuffleConfirm} onCancel={handleShuffleCancel} testTitle={quizTitle} />;
  }
  if (view === 'quiz') {
    return (
      <QuizInterface
        questions={quizQuestions}
        onComplete={handleQuizComplete}
        bilingualData={quizBilingual}
        onQuestionDeleted={(qid) => {
          setQuizQuestions(prev => prev.filter(q => q.id !== qid));
          setQuizBilingual(prev => { const n = { ...prev }; delete n[qid]; return n; });
        }}
      />
    );
  }
  if (view === 'results') {
    return (
      <View style={[styles.container, { backgroundColor: C.background }]}>
        <View style={[styles.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
          <TouchableOpacity onPress={handleNewTest} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={24} color={C.foreground} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: C.foreground }]}>Results</Text>
          <View style={{ width: 44 }} />
        </View>
        {(() => {
          const correctCount = quizQuestions.filter(q => quizAnswers[q.id] === q.correctAnswer).length;
          const total = quizQuestions.length;
          const pct = total > 0 ? Math.round((correctCount / total) * 100) : 0;
          const grade = pct >= 80 ? 'A' : pct >= 60 ? 'B' : pct >= 40 ? 'C' : 'F';
          const gradeColor = pct >= 80 ? C.success : pct >= 60 ? C.primary : pct >= 40 ? C.warning : C.destructive;
          const mins = Math.floor(quizTime / 60);
          const secs = quizTime % 60;
          return (
            <ScrollView contentContainerStyle={styles.resultsContent}>
              <View style={[styles.resultsCard, { backgroundColor: C.card, borderColor: C.border }]}>
                <View style={[styles.resultsGradeCircle, { backgroundColor: gradeColor + '18', borderColor: gradeColor }]}>
                  <Text style={[styles.resultsGrade, { color: gradeColor }]}>{grade}</Text>
                </View>
                <Text style={[styles.resultsScore, { color: C.foreground }]}>{correctCount}/{total}</Text>
                <Text style={{ fontSize: 13, color: C.mutedForeground }}>{pct}% correct · {mins}m {secs}s</Text>
                <Text style={{ fontSize: 12, color: C.mutedForeground, marginTop: 4 }}>{quizTitle}</Text>
              </View>

              {/* Per-question review */}
              {quizQuestions.map((q, i) => {
                const userAns = quizAnswers[q.id];
                const isCorrect = userAns === q.correctAnswer;
                return (
                  <View key={q.id} style={[styles.reviewCard, { backgroundColor: C.card, borderColor: isCorrect ? C.success + '40' : C.destructive + '40' }]}>
                    <View style={styles.reviewHeader}>
                      <View style={[styles.reviewBadge, { backgroundColor: isCorrect ? C.success + '20' : C.destructive + '20' }]}>
                        <Ionicons name={isCorrect ? 'checkmark' : 'close'} size={12} color={isCorrect ? C.success : C.destructive} />
                      </View>
                      <Text style={[styles.reviewQ, { color: C.foreground }]} numberOfLines={2}>{i + 1}. {q.question}</Text>
                    </View>
                    {q.options.map((opt, oi) => {
                      const isThis = oi === userAns;
                      const isAnswer = oi === q.correctAnswer;
                      return (
                        <View key={oi} style={[styles.reviewOpt, {
                          backgroundColor: isAnswer ? C.success + '12' : isThis ? C.destructive + '12' : 'transparent',
                          borderColor: isAnswer ? C.success + '30' : isThis ? C.destructive + '30' : C.border,
                        }]}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: isAnswer ? C.success : isThis ? C.destructive : C.mutedForeground }}>
                            {String.fromCharCode(65 + oi)}
                          </Text>
                          <Text style={{ fontSize: 11, color: C.foreground, flex: 1 }} numberOfLines={2}>{opt}</Text>
                          {isAnswer && <Ionicons name="checkmark-circle" size={14} color={C.success} />}
                          {isThis && !isAnswer && <Ionicons name="close-circle" size={14} color={C.destructive} />}
                        </View>
                      );
                    })}
                    {q.explanation ? (
                      <Text style={{ fontSize: 10, color: C.mutedForeground, marginTop: 4, lineHeight: 15 }}>{q.explanation}</Text>
                    ) : null}
                  </View>
                );
              })}

              <View style={styles.resultsActions}>
                <TouchableOpacity style={[styles.resultsBtn, { backgroundColor: C.primary }]} onPress={handleRetry}>
                  <Ionicons name="refresh" size={16} color={C.primaryForeground} />
                  <Text style={{ fontSize: 13, fontWeight: '700', color: C.primaryForeground }}>  Retry</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.resultsBtn, { backgroundColor: C.muted }]} onPress={handleNewTest}>
                  <Ionicons name="arrow-back" size={16} color={C.foreground} />
                  <Text style={{ fontSize: 13, fontWeight: '700', color: C.foreground }}>  Back</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          );
        })()}
      </View>
    );
  }

  // ─── Edit View ───
  if (view === 'edit') {
    return (
      <View style={[styles.container, { backgroundColor: C.background }]}>
        {/* Header */}
        <View style={[styles.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
          <TouchableOpacity onPress={() => setView('overview')} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={24} color={C.foreground} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: C.foreground }]}>Edit Questions ({editQuestions.length})</Text>
          <View style={{ width: 44 }} />
        </View>

        {/* Success indicator */}
        {editSaveStatus === 'done' && (
          <View style={[styles.editSuccessBanner, { backgroundColor: C.success + '18', borderBottomColor: C.success + '30' }]}>
            <Ionicons name="checkmark-circle" size={16} color={C.success} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: C.success, marginLeft: 6 }}>Saved & sent to n8n</Text>
          </View>
        )}

        {editQuestions.length === 0 ? (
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
            {editQuestions.map((row) => {
              const isExpanded = editExpandedId === row.id;
              const prefix = `ecq_${row.id}_`;
              return (
                <View key={row.id} style={[styles.editCard, { backgroundColor: C.card, borderColor: isExpanded ? C.warning + '40' : C.border }]}>
                  {/* Card header */}
                  <TouchableOpacity
                    style={styles.editCardHeader}
                    onPress={() => {
                      if (isExpanded) { setEditExpandedId(null); setEditForm({}); editFormRef.current = {}; }
                      else {
                        setEditExpandedId(row.id);
                        const initForm = {
                          [`${prefix}index`]: row.index || '',
                          [`${prefix}question`]: row.question || '',
                          [`${prefix}a_hindi`]: row.a_hindi || '',
                          [`${prefix}b_hindi`]: row.b_hindi || '',
                          [`${prefix}c_hindi`]: row.c_hindi || '',
                          [`${prefix}d_hindi`]: row.d_hindi || '',
                          [`${prefix}e_hindi`]: row.e_hindi || '',
                          [`${prefix}answer`]: row.answer || '',
                          [`${prefix}explanation`]: row.explanation || '',
                          [`${prefix}question_en`]: row.question_en || '',
                          [`${prefix}a_eng`]: row.a_eng || '',
                          [`${prefix}b_eng`]: row.b_eng || '',
                          [`${prefix}c_eng`]: row.c_eng || '',
                          [`${prefix}d_eng`]: row.d_eng || '',
                          [`${prefix}e_engl`]: row.e_engl || '',
                          [`${prefix}answer_en`]: row.answer_en || '',
                          [`${prefix}explaination_en`]: row.explaination_en || '',
                        };
                        editFormRef.current = initForm;
                        setEditForm(initForm);
                      }
                    }}
                    activeOpacity={0.7}
                  >
                    <View style={[styles.editCardIcon, { backgroundColor: C.warning + '18' }]}>
                      <Ionicons name="pencil" size={14} color={C.warning} />
                    </View>
                    <Text style={[styles.editCardText, { color: C.foreground }]} numberOfLines={2}>
                      {row.question || row.question_en || 'Untitled'}
                    </Text>
                    {row.index ? (
                      <View style={[styles.editIndexBadge, { backgroundColor: C.warning + '15' }]}>
                        <Text style={{ fontSize: 9, fontWeight: '700', color: C.warning }} numberOfLines={1}>{row.index}</Text>
                      </View>
                    ) : null}
                    <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={18} color={C.mutedForeground} />
                  </TouchableOpacity>

                  {/* Expanded form */}
                  {isExpanded && (
                    <View style={styles.editCardBody}>
                      {/* Index / Topic Dropdown */}
                      <View style={[styles.editSection, { backgroundColor: C.background, borderColor: C.border }]}>
                        <View style={styles.editSectionHeader}>
                          <Ionicons name="pricetag-outline" size={12} color={C.warning} />
                          <Text style={[styles.editSectionTitle, { color: C.warning }]}>Index / Topic</Text>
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
                            {editForm[`${prefix}index`] ? tLabel(editForm[`${prefix}index`]) : 'Select topic...'}
                          </Text>
                          <Ionicons name="chevron-down" size={16} color={C.mutedForeground} />
                        </TouchableOpacity>
                      </View>

                      {/* Hindi Section */}
                      <View style={[styles.editSection, { backgroundColor: C.warning + '08', borderColor: C.warning + '20' }]}>
                        <View style={styles.editSectionHeader}>
                          <Ionicons name="language-outline" size={12} color={C.warning} />
                          <Text style={[styles.editSectionTitle, { color: C.warning }]}>हिंदी (Hindi)</Text>
                        </View>
                        {[
                          { key: 'question', label: 'प्रश्न', multiline: true },
                          { key: 'a_hindi', label: 'A' },
                          { key: 'b_hindi', label: 'B' },
                          { key: 'c_hindi', label: 'C' },
                          { key: 'd_hindi', label: 'D' },
                          ...(row.e_hindi ? [{ key: 'e_hindi', label: 'E' }] : []),
                          { key: 'answer', label: 'उत्तर' },
                          { key: 'explanation', label: 'व्याख्या', multiline: true },
                        ].map(({ key, label, multiline }) => (
                          <View key={key} style={{ marginBottom: Spacing.sm }}>
                            <Text style={[styles.editFieldLabel, { color: C.mutedForeground }]}>{label}</Text>
                            <TextInput
                              style={[
                                styles.editInputFull,
                                { color: C.foreground, backgroundColor: C.card, borderColor: C.border },
                                multiline && { height: 64, textAlignVertical: 'top' },
                              ]}
                              multiline={multiline}
                              value={editForm[`${prefix}${key}`] || ''}
                              onChangeText={(t) => updateEditField(`${prefix}${key}`, t)}
                            />
                          </View>
                        ))}
                      </View>

                      {/* English Section */}
                      <View style={[styles.editSection, { backgroundColor: C.primary + '08', borderColor: C.primary + '20' }]}>
                        <View style={styles.editSectionHeader}>
                          <Ionicons name="language-outline" size={12} color={C.primary} />
                          <Text style={[styles.editSectionTitle, { color: C.primary }]}>English</Text>
                        </View>
                        {[
                          { key: 'question_en', label: 'Question', multiline: true },
                          { key: 'a_eng', label: 'A' },
                          { key: 'b_eng', label: 'B' },
                          { key: 'c_eng', label: 'C' },
                          { key: 'd_eng', label: 'D' },
                          ...(row.e_engl ? [{ key: 'e_engl', label: 'E' }] : []),
                          { key: 'answer_en', label: 'Answer' },
                          { key: 'explaination_en', label: 'Explanation', multiline: true },
                        ].map(({ key, label, multiline }) => (
                          <View key={key} style={{ marginBottom: Spacing.sm }}>
                            <Text style={[styles.editFieldLabel, { color: C.mutedForeground }]}>{label}</Text>
                            <TextInput
                              style={[
                                styles.editInputFull,
                                { color: C.foreground, backgroundColor: C.card, borderColor: C.border },
                                multiline && { height: 64, textAlignVertical: 'top' },
                              ]}
                              multiline={multiline}
                              value={editForm[`${prefix}${key}`] || ''}
                              onChangeText={(t) => updateEditField(`${prefix}${key}`, t)}
                            />
                          </View>
                        ))}
                      </View>

                      {/* Action Buttons */}
                      <View style={styles.editActions}>
                        <TouchableOpacity
                          style={[styles.editSaveBtn, { backgroundColor: C.success, opacity: editSaving ? 0.6 : 1 }]}
                          onPress={() => handleEditSave(row)} disabled={editSaving}
                        >
                          {editSaving ? (
                            <Ionicons name="sync" size={15} color={C.primaryForeground} />
                          ) : (
                            <Ionicons name="checkmark-circle" size={15} color={C.primaryForeground} />
                          )}
                          <Text style={{ fontSize: 13, fontWeight: '700', color: C.primaryForeground }}>
                            {editSaving ? '  Saving...' : '  Save & Send'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.editUntagBtn, { borderColor: C.destructive + '30', backgroundColor: C.destructive + '08' }]}
                          onPress={() => handleUntag(row)}
                          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        >
                          <Ionicons name="close-circle-outline" size={15} color={C.destructive} />
                          <Text style={{ fontSize: 12, fontWeight: '600', color: C.destructive }}> Remove</Text>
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
                {modules.map((mod) => (
                  <View key={mod.title}>
                    <View style={[styles.topicModalSection, { backgroundColor: mod.color + '10' }]}>
                      <Ionicons name={mod.icon as any} size={13} color={mod.color} />
                      <Text style={{ fontSize: 11, fontWeight: '800', color: mod.color }}>{mod.title}</Text>
                    </View>
                    {mod.topics.map((topic) => {
                      const currentVal = editForm[topicModalPrefix] || '';
                      const isSelected = currentVal === topic.raw;
                      return (
                        <TouchableOpacity
                          key={topic.raw}
                          style={[styles.topicModalItem, {
                            backgroundColor: isSelected ? mod.color + '15' : 'transparent',
                            borderLeftColor: isSelected ? mod.color : 'transparent',
                          }]}
                          onPress={() => {
                            updateEditField(topicModalPrefix, topic.raw);
                            setTopicModalVisible(false);
                          }}
                          activeOpacity={0.6}
                        >
                          <Text style={{
                            fontSize: 13, fontWeight: isSelected ? '700' : '500',
                            color: isSelected ? mod.color : C.foreground, flex: 1,
                          }} numberOfLines={1}>{topic.label}</Text>
                          {isSelected && <Ionicons name="checkmark-circle" size={16} color={mod.color} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ))}
              </ScrollView>
            </View>
          </View>
        </Modal>
      </View>
    );
  }

  // ─── Loading ───
  if (loading) {
    return (
      <View style={[styles.container, { backgroundColor: C.background }]}>
        <View style={[styles.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={24} color={C.foreground} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: C.foreground }]}>Electrician</Text>
          <View style={{ width: 44 }} />
        </View>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={C.warning} />
          <Text style={{ fontSize: 13, color: C.mutedForeground, marginTop: 8 }}>Loading...</Text>
        </View>
      </View>
    );
  }

  // ─── Empty ───
  if (!hasData) {
    return (
      <View style={[styles.container, { backgroundColor: C.background }]}>
        <View style={[styles.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={24} color={C.foreground} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: C.foreground }]}>Electrician</Text>
          <View style={{ width: 44 }} />
        </View>
        <View style={styles.center}>
          <View style={[styles.logoOuter, { backgroundColor: C.warning + '10' }]}>
            <View style={[styles.logoInner, { backgroundColor: C.warning + '18', overflow: 'hidden' }]}>
              <Image source={require('../assets/exam-forge-transparant.png')} style={{ width: 72, height: 72, resizeMode: 'contain' }} />
            </View>
          </View>
          <Text style={[styles.title, { color: C.foreground }]}>N8N Data Fetcher</Text>
          <Text style={[styles.subtitle, { color: C.mutedForeground }]}>Fetch MCQ questions from your{'\n'}N8N workflow</Text>
          {!webhookUrl && (
            <TouchableOpacity style={[styles.setupBtn, { backgroundColor: C.destructive }]} onPress={() => router.push('/n8n')}>
              <Ionicons name="settings-outline" size={16} color={C.primaryForeground} />
              <Text style={{ fontSize: 13, fontWeight: '700', color: C.primaryForeground }}>  Setup Webhook</Text>
            </TouchableOpacity>
          )}
          {webhookUrl && (
            <TouchableOpacity style={[styles.fetchBtn, { backgroundColor: C.warning, opacity: fetching ? 0.5 : 1 }]}
              onPress={handleFetch} disabled={fetching}>
              {fetching ? <ActivityIndicator size="small" color={C.primaryForeground} /> : <Ionicons name="cloud-download-outline" size={20} color={C.primaryForeground} />}
              <Text style={{ fontSize: 15, fontWeight: '700', color: C.primaryForeground }}>{fetching ? '  Fetching...' : '  Fetch Data'}</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  }

  // ─── Has Data: Modules ───
  return (
    <View style={[styles.container, { backgroundColor: C.background }]}>
      <View style={[styles.header, { backgroundColor: C.card, borderBottomColor: C.border, paddingTop: insets.top + Spacing.sm }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color={C.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: C.foreground }]}>Electrician</Text>
        <TouchableOpacity onPress={handleEditOpen} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="pencil-outline" size={20} color={C.warning} />
        </TouchableOpacity>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Stats */}
        <View style={styles.statsRow}>
          <View style={[styles.statCard, { backgroundColor: C.warning + '10', borderColor: C.warning + '25' }]}>
            <View style={[styles.statIcon, { backgroundColor: C.warning + '18' }]}>
              <Ionicons name="document-text-outline" size={20} color={C.warning} />
            </View>
            <View>
              <Text style={[styles.statNum, { color: C.warning }]}>{totalCount.toLocaleString()}</Text>
              <Text style={[styles.statLbl, { color: C.mutedForeground }]}>Questions</Text>
            </View>
          </View>
          <View style={[styles.statCard, { backgroundColor: C.primary + '10', borderColor: C.primary + '25' }]}>
            <View style={[styles.statIcon, { backgroundColor: C.primary + '18' }]}>
              <Ionicons name="folder-open-outline" size={20} color={C.primary} />
            </View>
            <View>
              <Text style={[styles.statNum, { color: C.primary }]}>{topicCount}</Text>
              <Text style={[styles.statLbl, { color: C.mutedForeground }]}>Topics</Text>
            </View>
          </View>
        </View>

        {/* Actions */}
        <View style={styles.actionRow}>
          <TouchableOpacity style={[styles.actionBtn, { backgroundColor: C.warning, opacity: fetching ? 0.5 : 1 }]}
            onPress={handleFetch} disabled={fetching}>
            {fetching ? <ActivityIndicator size="small" color={C.primaryForeground} /> : <Ionicons name="cloud-download-outline" size={14} color={C.primaryForeground} />}
            <Text style={{ fontSize: 12, fontWeight: '700', color: C.primaryForeground }}>{fetching ? '  Syncing...' : '  Re-fetch'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.actionBtn, { backgroundColor: C.destructive + '12', borderColor: C.destructive + '30', opacity: clearing ? 0.5 : 1 }]}
            onPress={handleClear} disabled={clearing}>
            {clearing ? <ActivityIndicator size="small" color={C.destructive} /> : <Ionicons name="trash-outline" size={14} color={C.destructive} />}
            <Text style={{ fontSize: 12, fontWeight: '700', color: C.destructive }}>{clearing ? '  Clearing...' : '  Clear'}</Text>
          </TouchableOpacity>
        </View>

        {/* Modules */}
        {modules.map((mod) => {
          const modTopics = mod.topics
            .map((t) => ({ raw: t.raw, label: t.label, count: topicMap[t.raw] || 0 }))
            .filter((t) => t.count > 0);
          if (modTopics.length === 0) return null;
          const totalQ = modTopics.reduce((s, t) => s + t.count, 0);
          return (
            <View key={mod.title} style={styles.moduleSection}>
              <View style={[styles.moduleHeader, { backgroundColor: mod.color + '0D', borderLeftColor: mod.color }]}>
                <View style={[styles.moduleIconBox, { backgroundColor: mod.color + '20' }]}>
                  <Ionicons name={mod.icon as any} size={16} color={mod.color} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.moduleTitle, { color: mod.color }]}>{mod.title}</Text>
                  <Text style={{ fontSize: 10, color: C.mutedForeground }}>{modTopics.length} topics · {totalQ} Q</Text>
                </View>
              </View>
              <View style={styles.topicGrid}>
                {modTopics.map((topic) => (
                  <TouchableOpacity key={topic.raw}
                    style={[styles.topicCard, { backgroundColor: C.card, borderColor: C.border }]}
                    onPress={() => handleTopicPress(topic.raw)} activeOpacity={0.7}>
                    <View style={[styles.topicIconWrap, { backgroundColor: mod.color + '15' }]}>
                      <Ionicons name={mod.icon as any} size={14} color={mod.color} />
                    </View>
                    <Text style={[styles.topicName, { color: C.foreground }]} numberOfLines={1}>
                      {topic.label}
                    </Text>
                    <View style={[styles.topicBadge, { backgroundColor: mod.color + '18' }]}>
                      <Text style={{ fontSize: 10, fontWeight: '800', color: mod.color }}>{topic.count}</Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          );
        })}

        {/* Unknown topics */}
        {(() => {
          const knownSet = new Set(modules.flatMap(m => m.topics.map(t => t.raw)));
          const unknown = Object.entries(topicMap).filter(([k]) => !knownSet.has(k));
          if (unknown.length === 0) return null;
          return (
            <View style={styles.moduleSection}>
              <View style={[styles.moduleHeader, { backgroundColor: C.muted + '10', borderLeftColor: C.mutedForeground }]}>
                <View style={[styles.moduleIconBox, { backgroundColor: C.muted + '20' }]}>
                  <Ionicons name="help-circle-outline" size={16} color={C.mutedForeground} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.moduleTitle, { color: C.mutedForeground }]}>Other Topics</Text>
                  <Text style={{ fontSize: 10, color: C.mutedForeground }}>{unknown.length} topics</Text>
                </View>
              </View>
              <View style={styles.topicGrid}>
                {unknown.map(([name, count]) => (
                  <TouchableOpacity key={name}
                    style={[styles.topicCard, { backgroundColor: C.card, borderColor: C.border }]}
                    onPress={() => handleTopicPress(name)} activeOpacity={0.7}>
                    <View style={[styles.topicIconWrap, { backgroundColor: C.muted + '20' }]}>
                      <Ionicons name="help-circle-outline" size={14} color={C.mutedForeground} />
                    </View>
                    <Text style={[styles.topicName, { color: C.foreground }]} numberOfLines={1}>{fmtTopic(name)}</Text>
                    <View style={[styles.topicBadge, { backgroundColor: C.muted + '18' }]}>
                      <Text style={{ fontSize: 10, fontWeight: '800', color: C.mutedForeground }}>{count}</Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          );
        })()}
      </ScrollView>
    </View>
  );
}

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
  setupBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.md, paddingHorizontal: Spacing.xl,
    borderRadius: BorderRadius.lg, boxShadow: '0 2px 8px rgba(239,68,68,0.3)',
  },
  fetchBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.lg, paddingHorizontal: Spacing.xxl,
    borderRadius: BorderRadius.lg, minWidth: 200,
    boxShadow: '0 4px 12px rgba(245,158,11,0.35)',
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

  // Modules
  moduleSection: { marginBottom: Spacing.lg },
  moduleHeader: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.md,
    padding: Spacing.md, borderRadius: BorderRadius.md, borderLeftWidth: 3,
    marginBottom: Spacing.sm,
  },
  moduleIconBox: {
    width: 32, height: 32, borderRadius: BorderRadius.sm,
    alignItems: 'center', justifyContent: 'center',
  },
  moduleTitle: { fontSize: 13, fontWeight: '800' },

  // Topic grid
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

  reviewCard: { borderRadius: BorderRadius.md, borderWidth: 1, padding: Spacing.md, gap: Spacing.xs },
  reviewHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  reviewBadge: {
    width: 20, height: 20, borderRadius: 10,
    alignItems: 'center', justifyContent: 'center', marginTop: 1,
  },
  reviewQ: { fontSize: 12, fontWeight: '600', flex: 1, lineHeight: 17 },
  reviewOpt: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    paddingHorizontal: Spacing.sm, paddingVertical: 4,
    borderRadius: BorderRadius.sm, borderWidth: 1,
  },

  resultsActions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.sm },
  resultsBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.md, borderRadius: BorderRadius.lg,
  },

  // Edit view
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
  editFieldLabel: { fontSize: 10.5, fontWeight: '600', marginBottom: 3 },
  editInputFull: {
    borderRadius: BorderRadius.md, borderWidth: 1,
    paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm,
    fontSize: 13, lineHeight: 18,
  },
  editActions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xs },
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
  // Topic picker modal
  topicModalOverlay: {
    flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)',
  },
  topicModalSheet: {
    borderTopLeftRadius: BorderRadius.xl, borderTopRightRadius: BorderRadius.xl,
    maxHeight: '70%', paddingTop: Spacing.md,
  },
  topicModalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg, paddingBottom: Spacing.md, borderBottomWidth: 1,
  },
  topicModalSection: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm,
    marginTop: Spacing.sm,
  },
  topicModalItem: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: Spacing.lg, paddingVertical: Spacing.sm + 2,
    borderLeftWidth: 3, marginLeft: 0,
  },
});
