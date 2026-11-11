<div align="center">
  <img src="assets/exam-forge-transparant.png" alt="Axam" width="200"/>
  <h1 align="center">Axam</h1>
  <p align="center">
    <strong>AI-Powered Exam Preparation Platform</strong>
    <br />
    Generate custom tests, quizzes, and study materials from your notes, documents, and textbooks using cutting-edge AI models.
    <br />
    <br />
    <a href="#features">Explore Features</a>
    ·
    <a href="#screenshots">Screenshots</a>
    ·
    <a href="#getting-started">Getting Started</a>
    ·
    <a href="#tech-stack">Tech Stack</a>
    ·
    <a href="#changelog">Changelog</a>
  </p>
  
  <p align="center">
    <img src="https://img.shields.io/badge/version-1.4.0-blue?style=flat-square" alt="Version 1.4.0"/>
    <img src="https://img.shields.io/badge/platform-Android%20%7C%20iOS%20%7C%20Web-brightgreen?style=flat-square" alt="Platform"/>
    <img src="https://img.shields.io/badge/license-MIT-orange?style=flat-square" alt="License"/>
    <img src="https://img.shields.io/badge/AI-OpenRouter%20%7C%20Gemini%20%7C%20Mistral-purple?style=flat-square" alt="AI Providers"/>
  </p>
</div>

---

## Features

### AI-Powered Test Generation
Generate intelligent, customized tests from your study materials with support for **multiple AI providers** and **50+ AI models**.

| Provider | Models | Features |
|----------|--------|----------|
| **OpenRouter** | 50+ models (GPT-4, Claude, Llama, Mistral, DeepSeek, etc.) | Free tier available, wide model selection |
| **Google Gemini** | Gemini 2.0 Flash, Gemini Pro | Fast, free tier, Google AI expertise |
| **Mistral AI** | Mistral models | Open-source focused, efficient |

- **Smart Question Generation** - AI analyzes your notes, textbooks, and documents to create contextually relevant questions
- **Adjustable Difficulty** - Choose from Easy, Medium, or Hard levels
- **Multi-Language Support** - Generate tests in English, Hindi, or Hinglish
- **One-Liner Mode** - Quick, concise question format for rapid revision
- **Custom Prompts** - Fine-tune AI behavior with custom instructions
- **Question Uniqueness** - Built-in similarity detection prevents duplicate questions

### Question Shuffle Screen
- **Shuffle Questions & Options** - Randomize question order and option positions before generating the test
- **Full Control** - Toggle shuffling for questions and/or options independently
- **Fair Testing** - Prevent answer memorization by varying question presentation

### Document Upload & Processing
- Upload DOCX and TXT files for automatic text extraction (PDF is not supported)
- DOCX parsed via Mammoth, TXT read as plain text
- **Saved Documents** - Store and reuse uploaded documents across sessions
- **File Similarity Detection** - Prevents duplicate questions from previously used content
- **Paste Notes Directly** - Quick input option without file upload

### Interactive Quiz Interface
- **Real-time Scoring** - Instant feedback after each answer
- **Question Navigation** - Grid view for quick jumping between questions
- **Flag for Review** - Mark questions to revisit later
- **Timer** - Track time spent on each test
- **Progress Tracking** - Visual progress bar
- **Option to Retry** - Take the same test again to improve

### Detailed Score Reports & Analytics
- **Comprehensive Results** - Score, percentage, and grade (A+ through F)
- **Topic-wise Breakdown** - Understand performance across different topics
- **Detailed Review** - Filter questions by correct/incorrect/all
- **Time Analysis** - Track time taken per test
- **Performance History** - View past test results and track improvement

### AI Chat Assistant
- **Subject Clarification** - Ask AI questions about your study material
- **Context-Aware Conversations** - Chat linked to your tests and sections
- **Multi-Provider Support** - Use any configured AI provider for chat
- **Conversation History** - Save and revisit previous conversations

### Section & Group Management
- **Organize Study Materials** - Create sections and groups for different subjects
- **Saved Questions** - Track question history to prevent repeats
- **Test Results History** - All past tests saved with full details
- **Backup & Restore** - Data management tools with JSON export/import

### Customization & Settings
- **Dark Theme** - Sleek dark interface optimized for extended study sessions
- **Full-Screen Mode** - Distraction-free testing environment
- **API Key Management** - Configure keys for all AI providers
- **Custom Instructions** - Personalized AI response behavior
- **App Logs** - Debug and event logs for troubleshooting

### Advanced Test Workspace
A single unified workspace for AI-generated and manual tests:

- **AI Test Generation** - Configure provider, model, difficulty, language, and question count in one screen
- **Manual Test Generation** - Paste JSON-formatted questions to build custom tests offline (no API key required)
- **Full Section Integration** - Sections, groups, documents, and history accessible from the same screen
- **Similarity Detection** - Built-in duplicate question prevention before the test starts

### Topic Map Editor (Settings → Know)
- **Built-in Topic Names** - Define topic tiles and group them into custom modules per subject
- **Module Customization** - Pick colors and icons for each module; autosaves on every edit
- **One-Tap Undo** - Accidental module delete? Restore it instantly
- **Stable Keys** - Maps are tied to subject IDs, so renaming a subject never orphans its topic map
- **Electrician Defaults** - Original Electrician modules seeded automatically until you save your own

### Question Flag System
- **Color-Coded Flags** - Mark questions with flags (red/orange/green) during quizzes and in the question bank
- **Consistent Everywhere** - One shared flag mechanism across Electrician and every subject database
- **Self-Check Script** - `node scripts/check-flags.mjs` verifies the flag rules

### Unified MCQ Database
- **Single Mechanism** - Electrician and subject question banks share one MCQ engine (`lib/mcq-db.ts`)
- **Bilingual Questions** - Hindi and English variants with explanations for every question
- **Namespaced Storage** - Each subject gets its own isolated database, no cross-contamination

### Known Subjects & Smart Styling
- **Built-in Subject Names** - Electrician, Maths, Reasoning, Punjab Gk, India Gk, Rajasthan Gk, English, Hindi and more get fixed colors and icons
- **Random Styling** - Unknown subjects automatically get a random color + icon combo

### Improved N8N Integration
- **POST Support** - Question params now travel in a JSON body instead of the URL (fixes URL length limit crashes)
- **Shared Request Builder** - One mechanism for Electrician and every subject mode
- **N8N Results History** - Quiz scores from n8n workflows saved to a capped history (last 200)

### Stability & UX
- **Error Boundary** - Render crashes now show a friendly "Something went wrong" screen with one-tap recovery instead of a black screen
- **Cross-Platform Confirm Dialogs** - Delete/clear/reset flows now work on web too (`window.confirm` fallback)
- **Safe Area Padding** - Header safe-area insets on main screens for notches and dynamic islands

### Subject & Electrician Mode
- **Subject-wise Quiz Database** - Pre-built question banks for different subjects
- **Electrician Mode** - Specialized quiz mode for electrician trade questions
- **N8N Integration** - Workflow automation for custom test pipelines

### Safe Area & Notch Support
- Main screens pad their headers for notches and dynamic islands via safe-area insets
- Not yet applied everywhere: the Advanced (AI/Manual test) workspace does not handle safe areas

---

## Screenshots

<table>
  <tr>
    <td align="center" width="33%">
      <img src="screenshots/home-page.jpeg" alt="Home Screen" width="220"/><br/>
      <sub><b> Home Screen</b></sub><br/>
      <sub>Quick access to tests, documents, and chat</sub>
    </td>
    <td align="center" width="33%">
      <img src="screenshots/sidebar.jpeg" alt="Sidebar" width="220"/><br/>
      <sub><b> Sidebar Navigation</b></sub><br/>
      <sub>Quick access to sections, groups, and settings</sub>
    </td>
    <td align="center" width="33%">
      <img src="screenshots/settings.jpeg" alt="Settings" width="220"/><br/>
      <sub><b> Settings</b></sub><br/>
      <sub>Configure AI providers, theme, and app preferences</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="screenshots/test-quiz.jpeg" alt="Quiz" width="220"/><br/>
      <sub><b> Quiz Interface</b></sub><br/>
      <sub>Interactive multiple-choice quiz with instant feedback</sub>
    </td>
    <td align="center" width="33%">
      <img src="screenshots/test-result.jpeg" alt="Results" width="220"/><br/>
      <sub><b> Test Results</b></sub><br/>
      <sub>Score, percentage, grade, and performance summary</sub>
    </td>
    <td align="center" width="33%">
      <img src="screenshots/test-result-detailed-review.jpeg" alt="Detailed Review" width="220"/><br/>
      <sub><b> Detailed Review</b></sub><br/>
      <sub>Question-by-question analysis with correct/incorrect filter</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="screenshots/performance-analytics.jpeg" alt="Analytics" width="220"/><br/>
      <sub><b> Performance Analytics</b></sub><br/>
      <sub>Track scores and improvement over time</sub>
    </td>
    <td align="center" width="33%">
      <img src="screenshots/test-history.jpeg" alt="Test History" width="220"/><br/>
      <sub><b> Test History</b></sub><br/>
      <sub>Browse and review all past test attempts</sub>
    </td>
    <td align="center" width="33%">
      <img src="screenshots/ai-assistant.jpeg" alt="AI Chat" width="220"/><br/>
      <sub><b> AI Chat Assistant</b></sub><br/>
      <sub>Ask questions and clarify concepts with AI</sub>
    </td>
  </tr>
</table>

---

## Getting Started

### Prerequisites
- Node.js (v18 or higher)
- npm or yarn
- Expo CLI (`npm install -g expo-cli`)
- Android Studio / Xcode (for native builds)
- AI Provider API Key (OpenRouter, Gemini, or Mistral)

### Installation

```bash
git clone https://github.com/Rajasthanichora/exam-forge-ai.git
cd exam-forge-ai
npm install
npx expo start
```

### Configuration
1. Open the app and navigate to **Settings** > **API Settings**
2. Add your API keys for your preferred AI provider(s):
   - OpenRouter (https://openrouter.ai/keys) - Free tier available
   - Google Gemini (https://aistudio.google.com/app/apikey) - Free tier available
   - Mistral AI (https://console.mistral.ai/api-keys/) - Free tier available
3. Select your preferred AI model from the available options
4. Start generating tests from your study materials!

### Build for Production

```bash
npx eas build --platform android --profile production
npx eas build --platform ios --profile production
npx expo export --platform web
```

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | React Native + Expo (v56) |
| Language | TypeScript |
| Navigation | Expo Router (file-based routing) |
| State Management | React hooks + AsyncStorage |
| AI Integration | OpenRouter API, Google Gemini, Mistral AI |
| File Processing | Mammoth (DOCX), plain text (TXT) |
| Icons | @expo/vector-icons (Ionicons) |
| UI | Custom dark theme with full theming system |

### Project Structure

```
exam-forge-ai/
  app/                    Expo Router screens
    _layout.tsx           Root layout + navigation + safe area
    index.tsx             Home screen (quiz, results, sections)
    advanced.tsx          AI + Manual test workspace
    settings.tsx          App settings + AI config
    api-settings.tsx      AI provider configuration
    ai-chat.tsx           AI chat assistant
    electrician.tsx       Electrician trade quiz mode
    subject.tsx           Subject-wise quiz database
    n8n.tsx               N8N workflow integration
    clear-test-history.tsx Clear test history
    data-management.tsx   Backup & restore
    results-history.tsx   Past test results
  components/             Reusable UI components
    ShuffleScreen.tsx     Question & option shuffler
    FileUpload.tsx        Document upload handler
    Header.tsx            Custom header with safe area
    ErrorBoundary.tsx     Crash recovery screen
    QuizInterface.tsx     Interactive quiz component
    SavedDocuments.tsx    Saved document manager
    SectionHistory.tsx    Section-wise history
    SectionSidebar.tsx    Section navigation sidebar
    SimilarityIndicator.tsx Duplicate question detector
    TopicMapEditor.tsx    Topic module editor (Settings → Know)
    TestResults.tsx       Results display + grading
  lib/                    Core utilities
    api.ts                AI provider API integration
    types.ts              TypeScript type definitions
    storage.ts            AsyncStorage wrapper
    section-store.ts      Section data management
    subject-store.ts      Subject data management
    file-handler.ts       Document parsing utilities
    score-report.ts       Score report generation
    theme.tsx             Dark theme system
    backup.ts             Data backup & restore
    logs.ts               App event logs
    utils.ts              Shared utilities (flags, helpers)
    confirm.ts            Cross-platform confirm dialogs
    mcq-db.ts             Unified MCQ engine (Electrician + subjects)
    electrician-db.ts     Electrician question database
    subject-db.ts         Subject question database
    topic-map.ts          Topic map storage & defaults
    known-subjects.ts     Built-in subject names + styling
    n8n-request.ts        N8N request builder (GET/POST)
    n8n-results.ts        N8N quiz result history
  scripts/                Maintenance scripts
    check-flags.mjs       Flag rules self-check
  assets/                 Static assets (icons, splash)
  screenshots/            App screenshots
```

---

## Changelog

### v1.4.0 (Latest)
- **Advanced Test Workspace** - Unified AI + manual test generation in a single screen (`advanced.tsx`)
- **Topic Map Editor** - Customize built-in topic names and modules per subject with colors, icons, autosave, and one-tap undo
- **Unified MCQ Database** - Single MCQ engine shared by Electrician and all subject banks (`lib/mcq-db.ts`)
- **Question Flag System** - Color-coded question flags across quiz and question banks, with a self-check script
- **Known Subjects** - Built-in subject names (Maths, Reasoning, GK, languages, etc.) with fixed colors and icons
- **N8N POST Support** - Params sent as JSON body, fixing URL length limit crashes; shared request builder for all modes
- **N8N Results History** - N8N quiz scores saved to a capped history (last 200)
- **Error Boundary** - Friendly crash recovery screen instead of a black screen
- **Cross-Platform Confirm Dialogs** - Destructive flows now work on web (`window.confirm` fallback)
- **Refactor** - Removed `ManualTestGen.tsx`, `TestConfigForm.tsx`, and `lib/supabase.ts` (replaced by the unified workspace)

### v1.3.0
- Production build with updated dependencies and build fixes
- Hermes engine enabled for Android (required by reanimated)
- reanimated + worklets + libhermes patch fixes
- Lockfile regenerated with npm 10 for EAS compatibility

### v1.2.0
- **Safe Area Padding** - Header safe-area insets on main screens
- **Subject Mode** - Pre-built question banks for different subjects
- **Electrician Mode** - Specialized quiz mode for electrician trade questions
- **N8N Integration** - Workflow automation for custom test pipelines
- **Enhanced Quiz Interface** - Improved UI/UX for quiz experience
- **Lockfile Fix** - Regenerated with npm 10 for EAS build compatibility
- **Dependency Updates** - React Native 0.85.3, Expo SDK 56

### v1.1.0
- AI Chat Assistant with multi-provider support
- Section & Group management system
- Performance analytics and score reports
- Data backup & restore functionality
- Application logs viewer

### v1.0.0
- Initial release with AI-powered test generation
- Support for OpenRouter, Gemini, and Mistral AI providers
- Interactive quiz interface with real-time scoring
- Document upload and processing
- Dark theme with full customization

---

## License

This project is licensed under the MIT License.

---

<div align="center">
  <p>Made with heart for students everywhere</p>
</div>
