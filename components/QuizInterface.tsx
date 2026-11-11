import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, BackHandler } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Question } from '../lib/types';
import { useTheme, Spacing, BorderRadius, FontSize } from '../lib/theme';
import { callN8nWebhook, N8nMethod } from '../lib/n8n-request';
import { addQuestionTag, removeQuestionTag, deleteMCQById } from '../lib/electrician-db';
import { FlagColor, FLAG_COLORS, FLAG_META, normalizeFlag, isSettableFlag } from '../lib/utils';
import AsyncStorage from '@react-native-async-storage/async-storage';

const N8N_WEBHOOK_KEY = 'examforge_n8n_webhook_url';
const N8N_PARAMS_KEY = 'examforge_n8n_params';

interface Props {
  questions: Question[];
  onComplete: (answers: Record<string, number>, timeTaken: number) => void;
  /** EN question/explanation text only — EN options + answer live on Question (optionsEn/correctAnswerEn) */
  bilingualData?: Record<string, { question_en: string; explanation_en: string }>;
  onQuestionDeleted?: (questionId: string) => void;
  // Optional tag handlers — defaults to electrician-db (backward compatible)
  onGetTags?: (questionId: string) => Promise<string[]>;
  onAddTag?: (questionId: string, tag: string) => Promise<string[]>;
  onRemoveTag?: (questionId: string, tag: string) => Promise<string[]>;
  // Optional delete handler — defaults to electrician-db
  onDeleteQuestion?: (questionId: string) => Promise<boolean>;
  // N8N delete: custom handler (per-subject config); false = skip n8n entirely (non-n8n banks)
  onDeleteN8n?: (questionId: string, questionText: string) => Promise<boolean>;
  n8nDelete?: boolean; // default true = global electrician webhook (backward compat)
  // N8N flag push (per-subject config). Absent + n8nDelete!==false → global webhook, same as delete.
  // questionText goes to n8n too — flag_question carries the full Hindi question, not a row id
  // (n8n matches its rows by question text; local ids are meaningless there).
  onFlagChange?: (questionId: string, flag: FlagColor, questionText: string) => Promise<boolean>;
}

function seedFlags(qs: Question[]): Record<string, FlagColor> {
  const m: Record<string, FlagColor> = {};
  for (const q of qs) m[q.id] = normalizeFlag(q.flag);
  return m;
}

export default function QuizInterface({ questions, onComplete, bilingualData, onQuestionDeleted, onGetTags, onAddTag, onRemoveTag, onDeleteQuestion, onDeleteN8n, n8nDelete = true, onFlagChange }: Props) {
  const { colors: C, isDark } = useTheme();
  // Punch-hole / status-bar clearance — with fullscreen mode ON the status bar is
  // hidden but insets.top still reports the cutout, so the top bar starts below the camera.
  const insets = useSafeAreaInsets();
  // Current question is anchored by ID, never by index. A flag change rebuilds the
  // flag-filtered list; with an index anchor that shift slid the NEXT question into
  // the same slot (set-flag = silent skip) and left the old answer/feedback on screen.
  const [currentId, setCurrentId] = useState<string | null>(() => questions[0]?.id ?? null);
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [showFeedback, setShowFeedback] = useState(false);
  // Flag of every question in this test (optimistic — n8n push happens separately)
  const [flags, setFlags] = useState<Record<string, FlagColor>>(() => seedFlags(questions));
  const [reviewedQuestions, setReviewedQuestions] = useState<Set<string>>(new Set());
  const [editTagIds, setEditTagIds] = useState<Set<string>>(new Set());
  // Which flag group is shown. null = no filter (all questions).
  // Default container = Blue/Normal (only if the test has any blue questions).
  const [flagFilter, setFlagFilter] = useState<FlagColor | null>(() =>
    questions.some(q => normalizeFlag(q.flag) === 'blue') ? 'blue' : null);
  const [showFlagPicker, setShowFlagPicker] = useState(false);
  const [showFlagFilter, setShowFlagFilter] = useState(false);
  const [flagUnsynced, setFlagUnsynced] = useState<Set<string>>(new Set());
  const [deleteStatus, setDeleteStatus] = useState<'idle' | 'sending' | 'done'>('idle');
  const [elapsedTime, setElapsedTime] = useState(0);
  const [showNav, setShowNav] = useState(false);
  const [isEnglish, setIsEnglish] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const startTime = useRef(Date.now());
  const navGridRef = useRef<ScrollView>(null);

  useEffect(() => {
    const interval = setInterval(() => {
      setElapsedTime(Math.floor((Date.now() - startTime.current) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // AI/manual quizzes (n8nDelete=false, no handlers) → memory-only tags.
  // Never write foreign ids (q-1712-0) into the electrician tag store.
  const persistTags = !!onGetTags || n8nDelete !== false;

  // Flag for questions added mid-test (parent filtered the list) + edit tags from DB
  useEffect(() => {
    setFlags(prev => {
      let changed = false;
      const next = { ...prev };
      for (const q of questions) {
        if (!(q.id in next)) { next[q.id] = normalizeFlag(q.flag); changed = true; }
      }
      return changed ? next : prev;
    });
    if (!persistTags) return;
    let alive = true;
    (async () => {
      try {
        const getTags = onGetTags || (await import('../lib/electrician-db')).getQuestionTags;
        const edSet = new Set<string>();
        for (const q of questions) {
          const tags = await getTags(q.id);
          if (tags.includes('edit')) edSet.add(q.id);
        }
        if (alive) setEditTagIds(edSet);
      } catch {}
    })();
    return () => { alive = false; };
  }, [questions, onGetTags, persistTags]);

  // Android back: close nav overlay instead of exiting the app
  useEffect(() => {
    if (!showNav) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setShowNav(false);
      return true;
    });
    return () => sub.remove();
  }, [showNav]);

  // N8N webhook helper for delete
  const sendN8NDelete = async (questionId: string): Promise<boolean> => {
    try {
      const url = await AsyncStorage.getItem(N8N_WEBHOOK_KEY);
      if (!url) { console.warn('[N8N Delete] No webhook URL saved'); return false; }
      const paramsJson = await AsyncStorage.getItem(N8N_PARAMS_KEY);
      let customParamName = 'delete_question';
      let customParamValue = '';
      let defaultParamName = 'question';
      let deleteMethod = 'GET';
      if (paramsJson) {
        try {
          const params = JSON.parse(paramsJson);
          const deleteParam = params.find((p: any) => p.id === 'delete');
          if (deleteParam) {
            if (deleteParam.paramName) customParamName = deleteParam.paramName;
            if (deleteParam.paramValue !== undefined) customParamValue = deleteParam.paramValue;
            if (deleteParam.defaultParamName) defaultParamName = deleteParam.defaultParamName;
            if (deleteParam.method) deleteMethod = deleteParam.method;
          }
        } catch {}
      }
      // Custom param: user's number (fallback = bare row id, matches edit flow);
      // default param: Hindi question text. GET → query; POST → JSON body.
      // 15s timeout — hung webhook must not leave the delete button stuck on "sending".
      return await callN8nWebhook(url, {
        [customParamName]: customParamValue || questionId.replace(/^ecq_/, ''),
        [defaultParamName]: currentQuestion.question,
      }, deleteMethod as N8nMethod);
    } catch (err) {
      console.warn('[N8N Delete] Error:', err);
      return false;
    }
  };

  const flagOf = (qid: string, fallback?: FlagColor): FlagColor =>
    flags[qid] ?? normalizeFlag(fallback);

  // Display list = flag filter + a PIN on the visible question. Set-flag changes the
  // current question's flag mid-test; without the pin the rebuild dropped it and the
  // NEXT question slid into the same index (popup close = question skip, and the old
  // answer/feedback rendered as if the new question had been answered).
  const buildList = (filter: FlagColor | null, pinId: string | null): Question[] => {
    const list = questions.filter(q => !filter || flagOf(q.id, q.flag) === filter);
    if (!pinId) return list;
    const pinPos = questions.findIndex(q => q.id === pinId);
    if (pinPos < 0 || list.some(q => q.id === pinId)) return list;
    let i = 0;
    while (i < list.length && questions.findIndex(q => q.id === list[i].id) < pinPos) i++;
    return [...list.slice(0, i), questions[pinPos], ...list.slice(i)];
  };

  const filteredQuestions = buildList(flagFilter, currentId);
  const currentIndex = Math.max(0, filteredQuestions.findIndex(q => q.id === currentId));

  // currentId can only vanish if the parent dropped the question (delete / new fetch) —
  // the pin means flag changes can never trigger this. Clamp to the last known slot
  // instead of jumping back to question 1.
  const lastPos = useRef(0);
  useEffect(() => {
    if (filteredQuestions.length === 0) return;
    const idx = filteredQuestions.findIndex(q => q.id === currentId);
    if (idx >= 0) { lastPos.current = idx; return; }
    const fallback = filteredQuestions[Math.min(lastPos.current, filteredQuestions.length - 1)];
    setCurrentId(fallback.id);
    const ans = answers[fallback.id];
    setSelectedAnswer(ans ?? null);
    setShowFeedback(ans !== undefined);
  }, [filteredQuestions, currentId]);

  const currentQuestion = filteredQuestions[currentIndex];

  // Every navigation goes through the ID: the filtered list may rebuild around us
  // (pin released), so an index computed against the old list would skip a question.
  const goTo = (target: Question | undefined) => {
    if (!target) return;
    setCurrentId(target.id);
    const ans = answers[target.id];
    setSelectedAnswer(ans ?? null);
    setShowFeedback(ans !== undefined);
  };
  const isLastQuestion = currentIndex === filteredQuestions.length - 1;
  // Glow target for the DISPLAYED language. EN options are index-parallel to Hindi
  // (shuffled together), so normally correctAnswerEn === correctAnswer; n8n's answer_en
  // may name a different letter — glow follows the screen. Final score still grades
  // against correctAnswer (see types.ts ceiling note).
  const enOpts = currentQuestion?.optionsEn;
  const showEnOptions = isEnglish && !!enOpts && enOpts.some(o => o && o.trim());
  const correctIndex = showEnOptions && currentQuestion.correctAnswerEn !== undefined
    ? currentQuestion.correctAnswerEn
    : currentQuestion?.correctAnswer;

  const handleAnswer = (optionIndex: number) => {
    if (showFeedback) return;
    setSelectedAnswer(optionIndex);
    setShowFeedback(true);
    setAnswers(prev => ({ ...prev, [currentQuestion.id]: optionIndex }));
  };

  const handleNext = () => {
    if (isLastQuestion) {
      onComplete(answers, elapsedTime);
    } else {
      goTo(filteredQuestions[currentIndex + 1]);
    }
  };

  const handlePrev = () => {
    if (currentIndex > 0) goTo(filteredQuestions[currentIndex - 1]);
  };

  // ─── Flag change: local first, then n8n (same pattern as edit/delete) ───
  const sendN8NFlag = async (questionText: string, flag: FlagColor): Promise<boolean> => {
    try {
      const url = await AsyncStorage.getItem(N8N_WEBHOOK_KEY);
      if (!url) return false;
      const paramsJson = await AsyncStorage.getItem(N8N_PARAMS_KEY);
      let customParamName = 'flag_question';
      let defaultParamName = 'flag_data';
      let flagMethod = 'GET';
      if (paramsJson) {
        try {
          const params = JSON.parse(paramsJson);
          const flagParam = params.find((p: any) => p.id === 'flag');
          if (flagParam) {
            if (flagParam.paramName) customParamName = flagParam.paramName;
            if (flagParam.defaultParamName) defaultParamName = flagParam.defaultParamName;
            if (flagParam.method) flagMethod = flagParam.method;
          }
        } catch {}
      }
      // Custom param = full Hindi question text — n8n matches rows by question, not by local id.
      // GET → query; POST → JSON body (shared builder, 15s timeout).
      return await callN8nWebhook(url, {
        [customParamName]: questionText,
        [defaultParamName]: flag,
      }, flagMethod as N8nMethod);
    } catch (err) {
      console.warn('[N8N Flag] Error:', err);
      return false;
    }
  };

  const applyFlag = async (flag: FlagColor) => {
    setShowFlagPicker(false);
    if (!isSettableFlag(flag)) return; // gray = bug marker, never selectable
    const qid = currentQuestion.id;
    const prevFlag = flagOf(qid, currentQuestion.flag);
    if (prevFlag === flag) return;
    // Optimistic: UI moves immediately, n8n catches up after
    setFlags(prev => ({ ...prev, [qid]: flag }));
    // Container (flagFilter) does NOT change on flag set, and the PIN on currentId
    // keeps THIS question on screen even when its new flag leaves the filter.
    // Picker must close only — never advance (advance = user complaint #1).
    let ok = true;
    try {
      if (onFlagChange) ok = await onFlagChange(qid, flag, currentQuestion.question); // parent saves DB + n8n
      else {
        // Default (electrician bank): persist to local DB first, then n8n —
        // next test uses new flag without re-fetching
        const mcqId = parseInt(qid.replace('ecq_', ''), 10);
        if (!isNaN(mcqId)) {
          const { updateMCQRow } = await import('../lib/electrician-db');
          await updateMCQRow(mcqId, { flag } as any);
        }
        if (n8nDelete !== false) ok = await sendN8NFlag(currentQuestion.question, flag);
      }
    } catch { ok = false; }
    // Keep the local change either way (edit/delete behave the same) — just flag the drift
    setFlagUnsynced(prev => {
      const next = new Set(prev);
      if (ok) next.delete(qid); else next.add(qid);
      return next;
    });
  };

  const toggleReview = async () => {
    const qid = currentQuestion.id;
    const wasEdit = editTagIds.has(qid);
    setReviewedQuestions(prev => {
      const next = new Set(prev);
      if (next.has(qid)) next.delete(qid); else next.add(qid);
      return next;
    });
    setEditTagIds(prev => {
      const next = new Set(prev);
      if (wasEdit) next.delete(qid); else next.add(qid);
      return next;
    });
    try {
      if (!persistTags) return; // memory-only (AI quiz) — no electrician DB writes
      const removeTag = onRemoveTag || removeQuestionTag;
      const addTag = onAddTag || addQuestionTag;
      if (wasEdit) await removeTag(qid, 'edit');
      else await addTag(qid, 'edit');
    } catch {}
  };

  const jumpTo = (index: number) => {
    goTo(filteredQuestions[index]);
    setShowNav(false);
  };

  const answeredCount = filteredQuestions.filter(q => answers[q.id] !== undefined).length;
  const unvisitedCount = filteredQuestions.length - answeredCount;
  const filterActive = flagFilter !== null;
  const flagCounts: Record<FlagColor, number> = { red: 0, blue: 0, green: 0, gray: 0 };
  for (const q of questions) flagCounts[flagOf(q.id, q.flag)]++;
  const curFlag: FlagColor = currentQuestion ? flagOf(currentQuestion.id, currentQuestion.flag) : 'gray';
  const curFlagMeta = FLAG_META[curFlag];

  // Single-select: one tap shows only that group, tap again clears back to all
  const toggleFlagFilter = (f: FlagColor) => {
    const next = flagFilter === f ? null : f;
    setFlagFilter(next);
    // Filter switch is an explicit "new container" → pin released, land on its first row
    goTo(buildList(next, null)[0]);
    setShowFlagFilter(false);
  };

  const formatTime = (s: number) => {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
    return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
  };

  const getOptionStyle = (optionIndex: number) => {
    if (!showFeedback) {
      const isSelected = selectedAnswer === optionIndex;
      return {
        container: {
          backgroundColor: isSelected ? C.success + '12' : C.card,
          borderColor: isSelected ? C.success : C.border,
        },
        letterBg: isSelected ? C.success : C.muted,
        letterText: isSelected ? C.primaryForeground : C.mutedForeground,
        textColor: isSelected ? C.foreground : C.foreground,
        icon: null,
      };
    }
    if (optionIndex === correctIndex) {
      return {
        container: { backgroundColor: C.success + '12', borderColor: C.success },
        letterBg: C.success,
        letterText: C.primaryForeground,
        textColor: C.foreground,
        icon: { name: 'checkmark-circle' as const, color: C.success },
      };
    }
    if (selectedAnswer === optionIndex && optionIndex !== correctIndex) {
      return {
        container: { backgroundColor: C.destructive + '12', borderColor: C.destructive },
        letterBg: C.destructive,
        letterText: C.primaryForeground,
        textColor: C.foreground,
        icon: { name: 'close-circle' as const, color: C.destructive },
      };
    }
    return {
      container: { backgroundColor: C.card, borderColor: C.border },
      letterBg: C.muted,
      letterText: C.mutedForeground,
      textColor: C.mutedForeground,
      icon: null,
    };
  };

  // ─── No question matches the flag filter (every flag chip off / all questions moved out) ───
  if (!currentQuestion) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.md, padding: Spacing.xl, backgroundColor: C.background }}>
        <Ionicons name="filter-outline" size={40} color={C.mutedForeground} />
        <Text style={{ fontSize: FontSize.md, fontWeight: '700', color: C.foreground, textAlign: 'center' }}>No questions here</Text>
        <Text style={{ fontSize: FontSize.sm, color: C.mutedForeground, textAlign: 'center' }}>
          No question in this test matches the selected flags.
        </Text>
        <TouchableOpacity
          style={[styles.prevBtn, { borderColor: C.primary + '50', backgroundColor: C.primary + '10', paddingHorizontal: Spacing.lg }]}
          onPress={() => setFlagFilter(null)}
        >
          <Ionicons name="refresh" size={15} color={C.primary} />
          <Text style={[styles.prevBtnText, { color: C.primary }]}>  Show all flags</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ─── Language helpers ───
  // EN options ride inside the Question (index-parallel to Hindi, shuffled together),
  // so the glow always marks the SAME slot the Hindi answer sits in.
  const bi = bilingualData?.[currentQuestion.id];
  const displayQuestion = isEnglish && bi ? bi.question_en : currentQuestion.question;
  const displayOptions = showEnOptions && enOpts ? enOpts : currentQuestion.options;
  const displayExplanation = isEnglish && bi ? bi.explanation_en : currentQuestion.explanation;

  return (
    <View style={{ flex: 1 }}>
      {/* Top Bar */}
      <View style={[styles.topBar, { backgroundColor: isDark ? C.card + 'CC' : C.card + 'CC', borderBottomColor: C.border, paddingTop: insets.top + Spacing.xs }]}>
        <View style={styles.topBarLeft}>
          <View style={[styles.qBadge, { backgroundColor: isDark ? C.primary + '20' : C.primary + '15', borderColor: isDark ? C.primary + '30' : C.primary + '40' }]}>
            <Text style={[styles.qBadgeText, { color: C.primary }]}>Que. {currentIndex + 1} of {filteredQuestions.length}</Text>
          </View>
        </View>

        <View style={styles.topBarRight}>
          <View style={[styles.timerPill, { backgroundColor: C.muted, borderColor: C.border }]}>
            <Ionicons name="time-outline" size={13} color={C.primary} />
            <Text style={[styles.timerText, { color: C.foreground }]}>{formatTime(elapsedTime)}</Text>
          </View>
          {/* Flag filter — pick which flag groups run in this test */}
          <TouchableOpacity
            style={[styles.gridFab, { backgroundColor: filterActive ? C.primary + '18' : C.muted, borderColor: filterActive ? C.primary : C.border }]}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            onPress={() => setShowFlagFilter(true)}
            accessibilityLabel={filterActive ? `Showing only ${FLAG_META[flagFilter].label}` : 'Filter by flag'}>
            <Ionicons name={filterActive ? 'filter' : 'filter-outline'} size={15}
              color={filterActive ? C.primary : C.mutedForeground} />
          </TouchableOpacity>
          {/* Language toggle */}
          {bilingualData && (
            <TouchableOpacity style={[styles.gridFab, { backgroundColor: isEnglish ? C.primary + '18' : C.muted, borderColor: isEnglish ? C.primary : C.border }]}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              onPress={() => setIsEnglish(!isEnglish)}>
              <Text style={{ fontSize: 10, fontWeight: '800', color: isEnglish ? C.primary : C.mutedForeground }}>
                {isEnglish ? 'EN' : 'HI'}
              </Text>
            </TouchableOpacity>
          )}
          {/* Navigation Hub */}
          <TouchableOpacity style={[styles.gridFab, { backgroundColor: C.muted, borderColor: C.border }]}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            onPress={() => setShowNav(!showNav)}>
            <Ionicons name="grid-outline" size={17} color={C.primary} />
          </TouchableOpacity>
          {/* Review / Edit toggle */}
          <TouchableOpacity style={[styles.gridFab, { backgroundColor: editTagIds.has(currentQuestion.id) ? C.warning + '18' : C.muted, borderColor: editTagIds.has(currentQuestion.id) ? C.warning : C.border }]}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            onPress={toggleReview}>
            <Ionicons name={editTagIds.has(currentQuestion.id) ? 'pencil' : 'pencil-outline'} size={15}
              color={editTagIds.has(currentQuestion.id) ? C.warning : C.mutedForeground} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={{ padding: Spacing.md, gap: Spacing.md, paddingBottom: 40 }} scrollEnabled={!showNav}>
        {/* Question */}
        <View>
          <Text style={[styles.questionText, { color: C.foreground }]}>
            {displayQuestion}
          </Text>
        </View>

        {/* Options (supports 4 or 5) */}
        <View style={{ gap: Spacing.xs }}>
          {displayOptions.map((option, index) => {
            const opt = getOptionStyle(index);
            return (
              <TouchableOpacity
                key={index}
                style={[styles.option, opt.container, opt.icon && { position: 'relative' } as any,
                  showFeedback && index === correctIndex && { borderWidth: 2 },
                ]}
                onPress={() => handleAnswer(index)}
                disabled={showFeedback}
                activeOpacity={0.95}
              >
                <View style={[styles.optionLetter, { backgroundColor: opt.letterBg }]}>
                  <Text style={{ fontSize: FontSize.sm, fontWeight: '700', color: opt.letterText }}>
                    {String.fromCharCode(65 + index)}
                  </Text>
                </View>
                <Text style={{ flex: 1, fontSize: FontSize.md, color: opt.textColor, lineHeight: 20 }}>
                  {option}
                </Text>
                {opt.icon && (
                  <Ionicons name={opt.icon.name} size={22} color={opt.icon.color} style={{ position: 'absolute', right: Spacing.md }} />
                )}
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Explanation */}
        {showFeedback && displayExplanation && (
          <View style={[styles.explanationCard, { backgroundColor: C.background, borderColor: C.border }]}>
            <View style={[styles.explanationAccent, { backgroundColor: C.success }]} />
            <View style={styles.explanationContent}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, marginBottom: Spacing.sm }}>
                <Ionicons name="bulb-outline" size={16} color={C.primary} />
                <Text style={[styles.explanationTitle, { color: C.foreground }]}>Key Takeaway</Text>
              </View>
              <Text style={[styles.explanationText, { color: C.mutedForeground }]}>
                {displayExplanation}
              </Text>
            </View>
          </View>
        )}

        {/* Action Buttons - Previous / Delete / Flag / Next */}
        <View style={[styles.actionRow, { gap: Spacing.sm }]}>
          <TouchableOpacity
            style={[styles.prevBtn, { borderColor: C.border, flex: 1 }]}
            onPress={handlePrev}
            disabled={currentIndex === 0}
          >
            <Ionicons name="arrow-back" size={16} color={currentIndex === 0 ? C.mutedForeground : C.foreground} />
            <Text style={[styles.prevBtnText, { color: currentIndex === 0 ? C.mutedForeground : C.foreground }]}>
              {'  '}Previous
            </Text>
          </TouchableOpacity>

          {/* Delete question from DB + N8N webhook */}
          <TouchableOpacity
            style={[styles.iconActionBtn, {
              backgroundColor: deleteStatus === 'done' ? C.success + '18' : C.muted,
              borderColor: deleteStatus === 'done' ? C.success : deleteStatus === 'sending' ? C.warning : C.border,
            }]}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            onPress={async () => {
              if (deleteStatus !== 'idle') return;
              setDeleteStatus('sending');
              const qid = currentQuestion.id;
              const mcqId = parseInt(qid.replace('ecq_', ''), 10);
              const remaining = filteredQuestions.filter(q => q.id !== qid);
              // n8n delete: skip (non-n8n bank) → per-subject handler → global electrician webhook
              const ok = n8nDelete === false
                ? true
                : onDeleteN8n
                  ? await onDeleteN8n(qid, currentQuestion.question)
                  : await sendN8NDelete(qid);
              setDeleteStatus(ok ? 'done' : 'idle');
              if (ok) {
                // Drop the answer only after the delete actually succeeded —
                // deleting first scored the question wrong when the webhook failed
                setAnswers(prev => { const n = { ...prev }; delete n[qid]; return n; });
                // Delete from DB — use custom handler or default electrician-db
                if (onDeleteQuestion) {
                  onDeleteQuestion(qid).catch(() => {});
                } else if (!isNaN(mcqId)) {
                  deleteMCQById(mcqId).catch(() => {});
                }
                if (onQuestionDeleted) onQuestionDeleted(qid);
                const remainingAnswers: Record<string, number> = { ...answers };
                delete remainingAnswers[qid];
                setTimeout(() => {
                  if (remaining.length === 0) { onComplete(remainingAnswers, elapsedTime); return; }
                  const newIdx = Math.min(currentIndex, remaining.length - 1);
                  goTo(remaining[newIdx]);
                  setDeleteStatus('idle');
                }, 600);
              }
            }}
          >
            {deleteStatus === 'sending' ? (
              <Ionicons name="sync" size={16} color={C.warning} />
            ) : deleteStatus === 'done' ? (
              <Ionicons name="checkmark" size={16} color={C.success} />
            ) : (
              <Ionicons name="trash-outline" size={16} color={C.destructive} />
            )}
          </TouchableOpacity>

          {/* Flag — tap opens the red / blue / green picker */}
          <TouchableOpacity
            style={[styles.iconActionBtn, {
              backgroundColor: curFlagMeta.hex + '18',
              borderColor: flagUnsynced.has(currentQuestion.id) ? C.warning : curFlagMeta.hex,
              borderStyle: flagUnsynced.has(currentQuestion.id) ? 'dashed' : 'solid',
            }]}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            onPress={() => setShowFlagPicker(true)}
            accessibilityLabel={`Flag: ${curFlagMeta.label}`}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Ionicons name="flag" size={16} color={curFlagMeta.hex} />
              {flagUnsynced.has(currentQuestion.id) && (
                <Ionicons name="warning" size={9} color={C.warning} style={{ marginLeft: 1 }} />
              )}
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.nextBtn, { backgroundColor: C.primary, opacity: showFeedback ? 1 : 0.5, flex: 1 }]}
            onPress={handleNext}
            disabled={!showFeedback}
          >
            <Text style={[styles.nextBtnText, { color: C.primaryForeground }]}>
              {isLastQuestion ? 'Submit' : 'Next  '}
            </Text>
            <Ionicons name={isLastQuestion ? "checkmark" : "arrow-forward"} size={16} color={C.primaryForeground} />
          </TouchableOpacity>
        </View>

        {/* Status */}
        <View style={[styles.statusPanel, { backgroundColor: C.card, borderColor: C.border }]}>
          <View style={styles.statusRow}>
            <View style={styles.statusItem}>
              <View style={[styles.statusDot, { backgroundColor: C.success }]} />
              <Text style={[styles.statusLabel, { color: C.mutedForeground }]}>Answered ({answeredCount})</Text>
            </View>
            <View style={styles.statusItem}>
              <View style={[styles.statusDot, { backgroundColor: C.primary, borderWidth: 2, borderColor: C.primary }]} />
              <Text style={[styles.statusLabel, { color: C.mutedForeground }]}>Current ({currentIndex + 1})</Text>
            </View>
            <View style={styles.statusItem}>
              <View style={[styles.statusDot, { backgroundColor: FLAG_META.red.hex }]} />
              <Text style={[styles.statusLabel, { color: C.mutedForeground }]}>{flagCounts.red}</Text>
            </View>
            <View style={styles.statusItem}>
              <View style={[styles.statusDot, { backgroundColor: FLAG_META.blue.hex }]} />
              <Text style={[styles.statusLabel, { color: C.mutedForeground }]}>{flagCounts.blue}</Text>
            </View>
            <View style={styles.statusItem}>
              <View style={[styles.statusDot, { backgroundColor: FLAG_META.green.hex }]} />
              <Text style={[styles.statusLabel, { color: C.mutedForeground }]}>{flagCounts.green}</Text>
            </View>
            {flagCounts.gray > 0 && (
              <View style={styles.statusItem}>
                <View style={[styles.statusDot, { backgroundColor: FLAG_META.gray.hex }]} />
                <Text style={[styles.statusLabel, { color: C.mutedForeground }]}>{flagCounts.gray}</Text>
              </View>
            )}
            <View style={styles.statusItem}>
              <View style={[styles.statusDot, { backgroundColor: C.warning }]} />
              <Text style={[styles.statusLabel, { color: C.mutedForeground }]}>Edited ({editTagIds.size})</Text>
            </View>
            <View style={styles.statusItem}>
              <View style={[styles.statusDot, { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.border }]} />
              <Text style={[styles.statusLabel, { color: C.mutedForeground }]}>Unvisited ({unvisitedCount})</Text>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Navigation Hub Overlay - scrollable for many questions */}
      {showNav && (
        <View style={[styles.navOverlay, { backgroundColor: 'rgba(0,0,0,0.6)' }]}>
          <View style={[styles.navPanel, { backgroundColor: C.card, borderColor: C.border }]}>
            <View style={styles.navPanelHeader}>
              <Text style={{ fontSize: FontSize.lg, fontWeight: '700', color: C.foreground }}>Navigation Hub</Text>
              <TouchableOpacity onPress={() => setShowNav(false)} style={{ padding: Spacing.xs }}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close" size={22} color={C.mutedForeground} />
              </TouchableOpacity>
            </View>

            <ScrollView ref={navGridRef} style={{ maxHeight: 300 }} contentContainerStyle={styles.navGrid} nestedScrollEnabled>
              {filteredQuestions.map((q, i) => {
                const isAnswered = answers[q.id] !== undefined;
                const f = flagOf(q.id, q.flag);
                const isFlagged = f !== 'gray';
                const isCurrent = i === currentIndex;

                let itemStyle: any = {};

                if (isCurrent) {
                  itemStyle = { backgroundColor: isDark ? C.primary + '25' : C.primary + '15', borderWidth: 2, borderColor: C.primary };
                } else if (isAnswered) {
                  itemStyle = { backgroundColor: C.primary };
                } else if (isFlagged) {
                  const hex = FLAG_META[f].hex;
                  itemStyle = { backgroundColor: hex + '25', borderWidth: 1, borderColor: hex + '60' };
                } else {
                  itemStyle = { backgroundColor: C.background, borderWidth: 1, borderColor: C.border };
                }

                const textColor = isAnswered && !isCurrent ? C.primaryForeground : isCurrent ? C.primary : isFlagged ? FLAG_META[f].hex : C.mutedForeground;

                return (
                  <TouchableOpacity
                    key={q.id}
                    style={[styles.navItem, itemStyle]}
                    onPress={() => jumpTo(i)}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '600', color: textColor }}>
                      {i + 1}
                    </Text>
                    {/* Flag dot sits on answered cells too — answered colour would hide it */}
                    {isFlagged && (
                      <View style={[styles.navFlagDot, { backgroundColor: FLAG_META[f].hex }]} />
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Status Legend */}
            <View style={[styles.navLegend, { borderTopColor: C.border }]}>
              <View style={styles.legendGrid}>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: C.primary }]} />
                  <Text style={{ fontSize: 11, fontWeight: '500', color: C.foreground }}>Answered</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: C.background, borderWidth: 2, borderColor: C.primary }]} />
                  <Text style={{ fontSize: 11, fontWeight: '500', color: C.foreground }}>Current</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: FLAG_META.red.hex }]} />
                  <Text style={{ fontSize: 11, fontWeight: '500', color: C.foreground }}>Red</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: FLAG_META.blue.hex }]} />
                  <Text style={{ fontSize: 11, fontWeight: '500', color: C.foreground }}>Blue</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: FLAG_META.green.hex }]} />
                  <Text style={{ fontSize: 11, fontWeight: '500', color: C.foreground }}>Green</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: C.background, borderWidth: 1, borderColor: C.border }]} />
                  <Text style={{ fontSize: 11, fontWeight: '500', color: C.foreground }}>Unvisited</Text>
                </View>
              </View>
            </View>
          </View>
        </View>
      )}

      {/* ─── Flag picker: red / blue / green for THIS question ─── */}
      {showFlagPicker && (
        <View style={[styles.sheetOverlay, { backgroundColor: 'rgba(0,0,0,0.6)' }]}>
          <View style={[styles.sheet, { backgroundColor: C.card, borderColor: C.border }]}>
            <View style={styles.sheetHeader}>
              <View>
                <Text style={{ fontSize: FontSize.md, fontWeight: '700', color: C.foreground }}>Set Flag</Text>
                <Text style={{ fontSize: FontSize.xs, color: C.mutedForeground }} numberOfLines={1}>
                  {currentQuestion ? `Question ${currentIndex + 1}` : ''}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setShowFlagPicker(false)} style={{ padding: Spacing.xs }}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close" size={22} color={C.mutedForeground} />
              </TouchableOpacity>
            </View>

            {(['red', 'blue', 'green'] as const).map(f => {
              const meta = FLAG_META[f];
              const active = curFlag === f;
              return (
                <TouchableOpacity
                  key={f}
                  style={[styles.flagOption, {
                    backgroundColor: meta.hex + (active ? '22' : '0D'),
                    borderColor: active ? meta.hex : C.border,
                    borderWidth: active ? 2 : 1,
                  }]}
                  onPress={() => applyFlag(f)}
                  activeOpacity={0.75}
                >
                  <View style={[styles.flagSwatch, { backgroundColor: meta.hex }]}>
                    <Ionicons name="flag" size={16} color="#FFF" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: FontSize.sm, fontWeight: '700', color: C.foreground }}>
                      {f === 'red' ? '🔴 ' : f === 'blue' ? '🔵 ' : '🟢 '}{meta.label}
                    </Text>
                    <Text style={{ fontSize: FontSize.xs, color: C.mutedForeground }}>{meta.desc}</Text>
                  </View>
                  {active && <Ionicons name="checkmark-circle" size={20} color={meta.hex} />}
                </TouchableOpacity>
              );
            })}

            <View style={[styles.flagNote, { backgroundColor: C.muted + '30', borderColor: C.border }]}>
              <Ionicons name="cloud-upload-outline" size={13} color={C.mutedForeground} />
              <Text style={{ fontSize: FontSize.xs, color: C.mutedForeground, flex: 1 }}>
                Sent to n8n as the new flag — next fetch returns this question already flagged.
              </Text>
            </View>
            {curFlag === 'gray' && (
              <View style={[styles.flagNote, { backgroundColor: C.warning + '15', borderColor: C.warning + '40' }]}>
                <Ionicons name="warning" size={13} color={C.warning} />
                <Text style={{ fontSize: FontSize.xs, color: C.warning, flex: 1 }}>
                  This question had NO flag — n8n returned an empty value (bug in the workflow).
                </Text>
              </View>
            )}
          </View>
        </View>
      )}

      {/* ─── Flag filter: which flag groups run in this test ─── */}
      {showFlagFilter && (
        <View style={[styles.sheetOverlay, { backgroundColor: 'rgba(0,0,0,0.6)' }]}>
          <View style={[styles.sheet, { backgroundColor: C.card, borderColor: C.border }]}>
            <View style={styles.sheetHeader}>
              <View>
                <Text style={{ fontSize: FontSize.md, fontWeight: '700', color: C.foreground }}>Show Flags</Text>
                <Text style={{ fontSize: FontSize.xs, color: C.mutedForeground }}>
                  {flagFilter ? `${FLAG_META[flagFilter].label} only · ` : 'All questions · '}{filteredQuestions.length} question{filteredQuestions.length === 1 ? '' : 's'}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setShowFlagFilter(false)} style={{ padding: Spacing.xs }}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close" size={22} color={C.mutedForeground} />
              </TouchableOpacity>
            </View>

            {FLAG_COLORS.map(f => {
              const meta = FLAG_META[f];
              const active = flagFilter === f;
              return (
                <TouchableOpacity
                  key={f}
                  style={[styles.flagOption, {
                    backgroundColor: active ? meta.hex + '1A' : C.background,
                    borderColor: active ? meta.hex : C.border,
                  }]}
                  onPress={() => toggleFlagFilter(f)}
                  activeOpacity={0.75}
                >
                  <View style={[styles.flagSwatch, { backgroundColor: active ? meta.hex : C.muted }]}>
                    <Ionicons name={f === 'gray' ? 'help-circle-outline' : 'flag'} size={16} color={active ? '#FFF' : C.mutedForeground} />
                  </View>
                  <Text style={{ flex: 1, fontSize: FontSize.sm, fontWeight: '700', color: active ? C.foreground : C.mutedForeground }}>
                    {meta.label}{f === 'gray' ? ' (bug)' : ''}
                  </Text>
                  <Text style={{ fontSize: FontSize.sm, fontWeight: '800', color: active ? meta.hex : C.mutedForeground }}>
                    {flagCounts[f]}
                  </Text>
                  <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={18}
                    color={active ? meta.hex : C.mutedForeground} />
                </TouchableOpacity>
              );
            })}

            {flagFilter && (
              <TouchableOpacity
                style={[styles.flagOption, { backgroundColor: C.muted + '30', borderColor: C.border }]}
                onPress={() => toggleFlagFilter(flagFilter)}
                activeOpacity={0.75}
              >
                <View style={[styles.flagSwatch, { backgroundColor: C.muted }]}>
                  <Ionicons name="apps-outline" size={16} color={C.mutedForeground} />
                </View>
                <Text style={{ flex: 1, fontSize: FontSize.sm, fontWeight: '700', color: C.foreground }}>
                  Show All
                </Text>
                <Text style={{ fontSize: FontSize.sm, fontWeight: '800', color: C.mutedForeground }}>
                  {questions.length}
                </Text>
                <Ionicons name="radio-button-off" size={18} color={C.mutedForeground} />
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm,
    borderBottomWidth: 1, gap: Spacing.sm,
  },
  topBarLeft: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  topBarRight: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  qBadge: { paddingHorizontal: Spacing.sm, paddingVertical: 4, borderRadius: BorderRadius.sm, borderWidth: 1 },
  qBadgeText: { fontSize: 10, fontWeight: '700' },
  timerPill: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.xs,
    paddingVertical: 4, paddingHorizontal: Spacing.sm,
    borderRadius: BorderRadius.sm, borderWidth: 1,
  },
  timerText: { fontSize: FontSize.xs, fontWeight: '700', fontFamily: 'monospace' },
  gridFab: { width: 30, height: 30, borderRadius: BorderRadius.sm, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  questionText: { fontSize: 17, fontWeight: '700', lineHeight: 24, letterSpacing: -0.3 },
  option: {
    flexDirection: 'row', alignItems: 'center',
    padding: Spacing.sm + 2, borderRadius: BorderRadius.lg, borderWidth: 2,
    gap: Spacing.sm, minHeight: 52, flexShrink: 1,
  },
  optionLetter: {
    width: 34, height: 34, borderRadius: BorderRadius.sm,
    alignItems: 'center', justifyContent: 'center',
  },
  explanationCard: {
    borderRadius: BorderRadius.lg, borderWidth: 1,
    flexDirection: 'row', overflow: 'hidden',
    boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
  },
  explanationAccent: { width: 5 },
  explanationContent: { flex: 1, padding: Spacing.md },
  explanationTitle: { fontSize: FontSize.xs, fontWeight: '700', letterSpacing: 0.5 },
  explanationText: { fontSize: FontSize.sm, lineHeight: 20 },
  actionRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingTop: Spacing.sm,
  },
  prevBtn: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: Spacing.sm + 2, paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg, borderWidth: 1,
  },
  prevBtnText: { fontSize: FontSize.xs, fontWeight: '700' },
  iconActionBtn: {
    width: 34, height: 34, borderRadius: BorderRadius.md,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1,
  },
  nextBtn: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: Spacing.sm + 2, paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg,
  },
  nextBtnText: { fontSize: FontSize.xs, fontWeight: '700' },
  statusPanel: {
    borderRadius: BorderRadius.lg, borderWidth: 1,
    paddingVertical: Spacing.sm, paddingHorizontal: Spacing.sm, marginTop: Spacing.sm,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexWrap: 'wrap', rowGap: 6 },
  statusItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statusDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  statusLabel: { fontSize: 11, fontWeight: '600' },
  navOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center', alignItems: 'center', zIndex: 100, elevation: 100 },
  navPanel: {
    borderRadius: BorderRadius.xl, padding: Spacing.md, paddingVertical: Spacing.lg,
    width: '90%', maxHeight: '80%', borderWidth: 1, gap: Spacing.md,
  },
  navPanelHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: Spacing.sm },
  navGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm, justifyContent: 'center', paddingBottom: Spacing.sm },
  navItem: { width: 44, height: 44, borderRadius: BorderRadius.md, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  navFlagDot: { position: 'absolute', top: 6, right: 6, width: 6, height: 6, borderRadius: 3 },
  navLegend: { marginTop: Spacing.sm, paddingTop: Spacing.md, borderTopWidth: 1 },
  legendGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  legendDot: { width: 12, height: 12, borderRadius: 4 },
  sheetOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    justifyContent: 'center', alignItems: 'center', zIndex: 200, elevation: 200,
    padding: Spacing.xl,
  },
  sheet: {
    width: '100%', maxWidth: 360, borderRadius: BorderRadius.xl, borderWidth: 1,
    padding: Spacing.lg, gap: Spacing.sm,
  },
  sheetHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start',
    marginBottom: Spacing.xs,
  },
  flagOption: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.md,
    padding: Spacing.md, borderRadius: BorderRadius.lg, borderWidth: 1,
  },
  flagSwatch: {
    width: 34, height: 34, borderRadius: BorderRadius.sm,
    alignItems: 'center', justifyContent: 'center',
  },
  flagNote: {
    flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm,
    padding: Spacing.sm, borderRadius: BorderRadius.md, borderWidth: 1, marginTop: Spacing.xs,
  },
});
