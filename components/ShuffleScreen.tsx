import React, { useState, useRef, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Animated, ScrollView, Easing, LayoutAnimation, Platform, UIManager } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Question } from '../lib/types';
import { useTheme, Spacing, BorderRadius, FontSize } from '../lib/theme';
import { shuffleArray, shuffleQuestionOptions, FlagColor, FLAG_COLORS, FLAG_META, normalizeFlag } from '../lib/utils';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

interface Props {
  questions: Question[];
  onConfirm: (shuffledQuestions: Question[]) => void;
  onCancel: () => void;
  testTitle?: string;
}

// Animated bar for answer distribution
function AnimBar({ label, count, max, color, animValue }: {
  label: string; count: number; max: number; color: string; animValue: Animated.Value;
}) {
  const { colors: C } = useTheme();
  const width = animValue.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', `${max > 0 ? (count / max) * 100 : 0}%`],
  });
  return (
    <View style={abStyles.row}>
      <Text style={[abStyles.label, { color: C.foreground }]}>{label}</Text>
      <View style={[abStyles.track, { backgroundColor: C.background }]}>
        <Animated.View style={[abStyles.fill, { width, backgroundColor: color }]} />
      </View>
      <Text style={[abStyles.count, { color: C.mutedForeground }]}>{count}</Text>
    </View>
  );
}

const abStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  label: { fontSize: 11, fontWeight: '700', width: 20 },
  track: { flex: 1, height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4 },
  count: { fontSize: 11, fontWeight: '600', width: 24, textAlign: 'right' },
});

// Single question tile with individual animation
function QuestionTile({ num, isShuffling, color }: { num: number; isShuffling: boolean; color: string }) {
  const { colors: C } = useTheme();
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (isShuffling) {
      Animated.sequence([
        Animated.timing(scale, { toValue: 0.3, duration: 150, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 1, duration: 200, useNativeDriver: true }),
      ]).start();
    }
  }, [isShuffling, num]);

  return (
    <Animated.View style={[styles.tile, { backgroundColor: color, transform: [{ scale }] }]}>
      <Text style={[styles.tileText, { color: C.primaryForeground }]}>{num}</Text>
    </Animated.View>
  );
}

export default function ShuffleScreen({ questions, onConfirm, onCancel, testTitle }: Props) {
  const { colors: C, isDark } = useTheme();
  const insets = useSafeAreaInsets();

  const total = questions.length;

  // ─── Which flag groups to run (all on by default = today's behaviour) ───
  const [selectedFlags, setSelectedFlags] = useState<Set<FlagColor>>(() => new Set(FLAG_COLORS));
  const flagCounts: Record<FlagColor, number> = { red: 0, blue: 0, green: 0, gray: 0 };
  for (const q of questions) flagCounts[normalizeFlag(q.flag)]++;
  const activeQuestions = questions.filter(q => selectedFlags.has(normalizeFlag(q.flag)));
  const activeCount = activeQuestions.length;

  const toggleFlagGroup = (f: FlagColor) => {
    setSelectedFlags(prev => {
      const next = new Set(prev);
      if (next.has(f)) {
        if (next.size > 1) next.delete(f); // never empty — "Start Test" must stay usable
      } else next.add(f);
      return next;
    });
  };

  // Question order: array of ORIGINAL indices, captured ONCE when `questions` first arrives.
  // Starts pre-shuffled (screen open = already mixed); Re-Shuffle permutes again —
  // display number stays `origIdx + 1` forever.
  const [questionOrder, setQuestionOrder] = useState<number[]>(() => shuffleArray(questions.map((_, i) => i)));
  const [questionsShuffled, setQuestionsShuffled] = useState(true);
  const [isShufflingQ, setIsShufflingQ] = useState(false);
  const [qAnimKey, setQAnimKey] = useState(0); // force tiles to re-render with animation

  // Options-shuffled questions, always indexed by original index (never reordered).
  // Pre-shuffled on open; correctAnswer tracked by shuffleQuestionOptions.
  // One shuffle shared by finalQuestions + answerDist so the bars match reality.
  const initShuffled = useRef<Question[]>(
    questions.map(q => ({ ...q, ...shuffleQuestionOptions(q) }))
  ).current;
  const [finalQuestions, setFinalQuestions] = useState<Question[]>(initShuffled);

  // Shuffle timers — cleared on unmount so setState never fires after unmount
  const qTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const oTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (qTimeout.current) clearTimeout(qTimeout.current);
    if (oTimeout.current) clearTimeout(oTimeout.current);
  }, []);

  // Options shuffle — pre-shuffled on open
  const [optionsShuffled, setOptionsShuffled] = useState(true);
  const [isShufflingO, setIsShufflingO] = useState(false);

  // Answer distribution — from the already-shuffled init array
  const [answerDist, setAnswerDist] = useState<[number, number, number, number]>(() => {
    const d: [number, number, number, number] = [0, 0, 0, 0];
    initShuffled.forEach(q => { if (q.correctAnswer >= 0 && q.correctAnswer < 4) d[q.correctAnswer]++; });
    return d;
  });
  const maxAnswer = Math.max(...answerDist, 1);

  // Animated values for answer bars
  const aBarAnims = useRef([
    new Animated.Value(1), new Animated.Value(1),
    new Animated.Value(1), new Animated.Value(1),
  ]).current;

  // Spinners
  const spinQ = useRef(new Animated.Value(0)).current;
  const spinO = useRef(new Animated.Value(0)).current;
  const startSpin = (anim: Animated.Value) => {
    anim.setValue(0);
    return Animated.loop(
      Animated.timing(anim, { toValue: 1, duration: 800, easing: Easing.linear, useNativeDriver: true })
    );
  };
  const spinInterQ = spinQ.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const spinInterO = spinO.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  const letters = ['A', 'B', 'C', 'D'];
  const aColors = [C.primary, C.accent, C.warning, C.success];

  // Tile colors — one per ORIGINAL question index, stable across re-shuffles
  const tileColors = useRef(
    questions.map((_, i) => {
      const hue = (i * (360 / Math.max(total, 1))) % 360;
      return `hsl(${hue}, 55%, 55%)`;
    })
  ).current;

  // Shuffle Questions — permutes ORDER only; original indices (and so numbers) are untouched
  const handleShuffleQuestions = useCallback(() => {
    if (isShufflingQ) return;
    setIsShufflingQ(true);
    const spinAnim = startSpin(spinQ);

    qTimeout.current = setTimeout(() => {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setQuestionOrder(order => shuffleArray(order));
      setQuestionsShuffled(true);
      setQAnimKey(k => k + 1);

      spinAnim.stop();
      spinQ.setValue(0);
      setIsShufflingQ(false);
      qTimeout.current = null;
    }, 600);
  }, [isShufflingQ, spinQ]);

  // Shuffle Options
  const handleShuffleOptions = useCallback(() => {
    if (isShufflingO) return;
    setIsShufflingO(true);
    const spinAnim = startSpin(spinO);

    // Animate bars to 0
    Animated.parallel(aBarAnims.map(a =>
      Animated.timing(a, { toValue: 0, duration: 200, useNativeDriver: false })
    )).start();

    oTimeout.current = setTimeout(() => {
      // shuffleQuestionOptions tracks the new correctAnswer index by ORIGINAL position
      const newQuestions = finalQuestions.map(q => ({ ...q, ...shuffleQuestionOptions(q) }));
      setFinalQuestions(newQuestions);
      setOptionsShuffled(true);

      // Recalculate distribution
      const d: [number, number, number, number] = [0, 0, 0, 0];
      newQuestions.forEach(q => { if (q.correctAnswer >= 0 && q.correctAnswer < 4) d[q.correctAnswer]++; });
      setAnswerDist(d);

      // Animate bars back
      Animated.parallel(aBarAnims.map(a =>
        Animated.timing(a, { toValue: 1, duration: 400, useNativeDriver: false })
      )).start();

      spinAnim.stop();
      spinO.setValue(0);
      setIsShufflingO(false);
      oTimeout.current = null;
    }, 600);
  }, [isShufflingO, finalQuestions, aBarAnims, spinO]);

  const handleStart = () => {
    if (!activeCount) return;
    // Only the ticked flag groups run; display order applied at confirm
    onConfirm(questionOrder
      .map(i => finalQuestions[i])
      .filter(q => selectedFlags.has(normalizeFlag(q.flag))));
  };

  // How many tiles to show (max 20 for visual clarity, show first N)
  const showCount = Math.min(total, 20);

  return (
    <View style={[styles.container, { backgroundColor: C.background }]}>
      <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: insets.top + Spacing.lg }]} showsVerticalScrollIndicator={false}>
        {/* Logo + Title */}
        <View style={styles.logoRow}>
          <View style={[styles.logoWrap, { backgroundColor: C.primary + '15' }]}>
            <Ionicons name="shuffle" size={22} color={C.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.testTitle, { color: C.foreground }]} numberOfLines={1}>{testTitle || 'Test'}</Text>
            <Text style={[styles.testSub, { color: C.mutedForeground }]}>
              {activeCount} of {questions.length} questions · {optionsShuffled ? 'Options shuffled' : 'Ready to shuffle'}
            </Text>
          </View>
        </View>

        {/* ─── Flag groups to include in this test ─── */}
        <View style={[styles.card, { backgroundColor: C.card, borderColor: C.border }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.cardIcon, { backgroundColor: FLAG_META.red.hex + '15' }]}>
              <Ionicons name="flag" size={16} color={FLAG_META.red.hex} />
            </View>
            <Text style={[styles.cardTitle, { color: C.foreground }]}>Questions to Include</Text>
          </View>

          <View style={styles.flagChips}>
            {FLAG_COLORS.map(f => {
              const meta = FLAG_META[f];
              const active = selectedFlags.has(f);
              const n = flagCounts[f];
              return (
                <TouchableOpacity
                  key={f}
                  style={[styles.flagChip, {
                    backgroundColor: active ? meta.hex + '1A' : C.background,
                    borderColor: active ? meta.hex : C.border,
                    opacity: n ? 1 : 0.5,
                  }]}
                  onPress={() => toggleFlagGroup(f)}
                  disabled={!n}
                  activeOpacity={0.75}
                >
                  <View style={[styles.flagChipDot, { backgroundColor: active ? meta.hex : C.muted }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: active ? C.foreground : C.mutedForeground }} numberOfLines={1}>
                      {meta.label}{f === 'gray' ? ' ⚠️' : ''}
                    </Text>
                    <Text style={{ fontSize: 10, color: C.mutedForeground }}>{meta.desc}</Text>
                  </View>
                  <View style={[styles.flagChipCount, { backgroundColor: active ? meta.hex + '25' : C.muted + '40' }]}>
                    <Text style={{ fontSize: 11, fontWeight: '800', color: active ? meta.hex : C.mutedForeground }}>{n}</Text>
                  </View>
                  <Ionicons name={active ? 'checkbox' : 'square-outline'} size={16}
                    color={active ? meta.hex : C.mutedForeground} />
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={{ fontSize: 10.5, color: C.mutedForeground }}>
            Tap a group to drop it from this test · {activeCount} question{activeCount === 1 ? '' : 's'} will run
          </Text>
        </View>

        {/* ─── Question Order Card ─── */}
        <View style={[styles.card, { backgroundColor: C.card, borderColor: C.border }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.cardIcon, { backgroundColor: C.success + '15' }]}>
              <Ionicons name="reorder-three-outline" size={16} color={C.success} />
            </View>
            <Text style={[styles.cardTitle, { color: C.foreground }]}>Question Order</Text>
            {isShufflingQ && (
              <Animated.View style={{ transform: [{ rotate: spinInterQ }] }}>
                <Ionicons name="sync" size={14} color={C.success} />
              </Animated.View>
            )}
            {questionsShuffled && !isShufflingQ && (
              <View style={[styles.doneBadge, { backgroundColor: C.success + '15' }]}>
                <Ionicons name="checkmark" size={12} color={C.success} />
                <Text style={[styles.doneText, { color: C.success }]}>Shuffled</Text>
              </View>
            )}
          </View>

          {/* Numbered tile grid — shows actual question positions */}
          <View style={styles.tileGrid}>
            {questionOrder.slice(0, showCount).map((origIdx, pos) => (
              <QuestionTile
                key={`tile-${origIdx}-${qAnimKey}`}
                num={origIdx + 1}
                isShuffling={isShufflingQ}
                color={tileColors[origIdx]}
              />
            ))}
            {total > showCount && (
              <View style={[styles.tile, { backgroundColor: C.muted }]}>
                <Text style={[styles.tileText, { color: C.mutedForeground }]}>+{total - showCount}</Text>
              </View>
            )}
          </View>

          {/* Shuffle button */}
          <TouchableOpacity
            style={[styles.shuffleBtn, { backgroundColor: C.success + '12', borderColor: C.success + '30' }]}
            onPress={handleShuffleQuestions}
            disabled={isShufflingQ}
            activeOpacity={0.7}
          >
            {isShufflingQ ? (
              <Animated.View style={{ transform: [{ rotate: spinInterQ }] }}>
                <Ionicons name="sync" size={16} color={C.success} />
              </Animated.View>
            ) : (
              <Ionicons name="swap-vertical" size={16} color={C.success} />
            )}
            <Text style={[styles.shuffleBtnText, { color: C.success }]}>
              {isShufflingQ ? 'Shuffling...' : questionsShuffled ? 'Re-Shuffle Questions' : 'Shuffle Questions'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* ─── Answer Distribution Card ─── */}
        <View style={[styles.card, { backgroundColor: C.card, borderColor: C.border }]}>
          <View style={styles.cardHeader}>
            <View style={[styles.cardIcon, { backgroundColor: C.primary + '15' }]}>
              <Ionicons name="bar-chart-outline" size={16} color={C.primary} />
            </View>
            <Text style={[styles.cardTitle, { color: C.foreground }]}>Answer Distribution</Text>
            {isShufflingO && (
              <Animated.View style={{ transform: [{ rotate: spinInterO }] }}>
                <Ionicons name="sync" size={14} color={C.primary} />
              </Animated.View>
            )}
            {optionsShuffled && !isShufflingO && (
              <View style={[styles.doneBadge, { backgroundColor: C.primary + '15' }]}>
                <Ionicons name="checkmark" size={12} color={C.primary} />
                <Text style={[styles.doneText, { color: C.primary }]}>Shuffled</Text>
              </View>
            )}
          </View>

          {/* A/B/C/D bars */}
          <View style={styles.aBars}>
            {answerDist.map((count, i) => (
              <AnimBar key={i} label={letters[i]} count={count} max={maxAnswer} color={aColors[i]} animValue={aBarAnims[i]} />
            ))}
          </View>

          {/* Shuffle button */}
          <TouchableOpacity
            style={[styles.shuffleBtn, { backgroundColor: C.primary + '12', borderColor: C.primary + '30' }]}
            onPress={handleShuffleOptions}
            disabled={isShufflingO}
            activeOpacity={0.7}
          >
            {isShufflingO ? (
              <Animated.View style={{ transform: [{ rotate: spinInterO }] }}>
                <Ionicons name="sync" size={16} color={C.primary} />
              </Animated.View>
            ) : (
              <Ionicons name="shuffle-outline" size={16} color={C.primary} />
            )}
            <Text style={[styles.shuffleBtnText, { color: C.primary }]}>
              {isShufflingO ? 'Shuffling...' : optionsShuffled ? 'Re-Shuffle Options' : 'Shuffle Options'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={{ height: 100 }} />
      </ScrollView>

      {/* Fixed bottom bar */}
      <View style={[styles.bottomBar, { backgroundColor: C.card, borderTopColor: C.border, paddingBottom: insets.bottom + Spacing.md }]}>
        <TouchableOpacity
          style={[styles.cancelBtn, { borderColor: C.border }]}
          onPress={onCancel}
          activeOpacity={0.7}
        >
          <Ionicons name="arrow-back" size={18} color={C.foreground} />
          <Text style={[styles.cancelText, { color: C.foreground }]}>Back</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.startBtn, { backgroundColor: C.primary, opacity: activeCount ? 1 : 0.5 }]}
          onPress={handleStart}
          disabled={!activeCount}
          activeOpacity={0.7}
        >
          <Ionicons name="play" size={18} color={C.primaryForeground} />
          <Text style={[styles.startText, { color: C.primaryForeground }]}>
            Start Test{activeCount !== total ? ` (${activeCount})` : ''}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: Spacing.lg, gap: Spacing.md },

  // Logo
  logoRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginBottom: Spacing.xs },
  logoWrap: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  testTitle: { fontSize: FontSize.lg, fontWeight: '700' },
  testSub: { fontSize: FontSize.xs, marginTop: 2 },

  // Card
  card: { borderRadius: BorderRadius.xl, borderWidth: 1, padding: Spacing.lg, gap: Spacing.md },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  cardIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { fontSize: FontSize.md, fontWeight: '700', flex: 1 },
  doneBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: BorderRadius.full },
  doneText: { fontSize: 10, fontWeight: '600' },

  // Question tiles
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tile: {
    width: 38, height: 38, borderRadius: 8,
    alignItems: 'center', justifyContent: 'center',
  },
  tileText: { fontSize: 11, fontWeight: '800' },

  // Answer bars
  aBars: { gap: Spacing.sm },

  // Shuffle button
  shuffleBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: Spacing.sm, paddingVertical: Spacing.md,
    borderRadius: BorderRadius.lg, borderWidth: 1,
  },
  shuffleBtnText: { fontSize: FontSize.sm, fontWeight: '600' },

  // Flag group chips
  flagChips: { gap: Spacing.xs },
  flagChip: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    padding: Spacing.sm + 2, borderRadius: BorderRadius.md, borderWidth: 1.5,
  },
  flagChipDot: { width: 12, height: 12, borderRadius: 6 },
  flagChipCount: {
    minWidth: 30, paddingHorizontal: 6, paddingVertical: 3,
    borderRadius: BorderRadius.sm, alignItems: 'center',
  },

  // Bottom bar
  bottomBar: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    flexDirection: 'row', gap: Spacing.md,
    padding: Spacing.lg, paddingBottom: Spacing.xxl,
    borderTopWidth: 1,
  },
  cancelBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.md, paddingHorizontal: Spacing.xl,
    borderRadius: BorderRadius.lg, borderWidth: 1, gap: Spacing.sm, flex: 1,
  },
  cancelText: { fontSize: FontSize.md, fontWeight: '600' },
  startBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: Spacing.md, paddingHorizontal: Spacing.xl,
    borderRadius: BorderRadius.lg, gap: Spacing.sm, flex: 1,
  },
  startText: { fontSize: FontSize.md, fontWeight: '700' },
});
