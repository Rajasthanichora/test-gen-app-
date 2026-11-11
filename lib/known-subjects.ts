// Built-in home-screen subject names — matched on Add Subject for fixed color+icon.
// Settings "Home Screen Subject Names" grid reads this list.
export interface KnownSubject {
  name: string;
  color: string;
  icon: string; // Ionicons name
}

export const KNOWN_SUBJECTS: KnownSubject[] = [
  { name: 'Electrician', color: '#F59E0B', icon: 'flash' },
  { name: 'Maths', color: '#6366F1', icon: 'calculator' },
  { name: 'Reasoning', color: '#8B5CF6', icon: 'bulb' },
  { name: 'Punjab Gk', color: '#10B981', icon: 'location' },
  { name: 'Punjabi Language', color: '#EC4899', icon: 'language' },
  { name: 'India Gk', color: '#EF4444', icon: 'flag' },
  { name: 'Rajasthan Gk', color: '#F97316', icon: 'map' },
  { name: 'English', color: '#06B6D4', icon: 'text' },
  { name: 'Hindi', color: '#14B8A6', icon: 'chatbubbles' },
];

export function findKnownSubject(name: string): KnownSubject | null {
  const key = name.trim().toLowerCase();
  return KNOWN_SUBJECTS.find(k => k.name.toLowerCase() === key) || null;
}

// Random color+icon for subjects NOT in the known list
const RANDOM_COLORS = ['#8B5CF6', '#06B6D4', '#EC4899', '#14B8A6', '#6366F1', '#84CC16', '#F43F5E', '#A855F7'];
const RANDOM_ICONS = ['book', 'flask', 'musical-notes', 'globe', 'medical', 'code-slash', 'fitness', 'library'];

export function randomSubjectStyle(): { color: string; icon: string } {
  const i = Math.floor(Math.random() * RANDOM_COLORS.length);
  return { color: RANDOM_COLORS[i], icon: RANDOM_ICONS[i % RANDOM_ICONS.length] };
}
