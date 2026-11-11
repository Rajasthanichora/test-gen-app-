import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useTheme, LightColors } from '../lib/theme';

// Catches render crashes anywhere below → "kuch galat hua" screen instead of a black screen.
interface Props { children: React.ReactNode; C: typeof LightColors }
interface State { error: Error | null }

class ErrorBoundaryInner extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.warn('[ErrorBoundary]', error);
  }

  render() {
    const { C } = this.props;
    if (this.state.error) {
      return (
        <View style={[styles.container, { backgroundColor: C.background }]}>
          <Text style={[styles.title, { color: C.foreground }]}>Something went wrong</Text>
          <Text style={[styles.msg, { color: C.mutedForeground }]} numberOfLines={4}>{this.state.error.message}</Text>
          <TouchableOpacity style={[styles.btn, { backgroundColor: C.primary }]} onPress={() => this.setState({ error: null })}>
            <Text style={styles.btnText}>Try again</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function ErrorBoundary(props: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return <ErrorBoundaryInner {...props} C={colors} />;
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 18, fontWeight: '700' },
  msg: { fontSize: 13, textAlign: 'center' },
  btn: { marginTop: 8, paddingVertical: 12, paddingHorizontal: 28, borderRadius: 12 },
  btnText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
});
