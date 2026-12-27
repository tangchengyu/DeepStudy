// Starts the main page. The scripts in shared/ and features/ only define functions; this file
// creates every part, in the order the page has always started, without yielding in between.
const PlannerBridge = ElectronBridge.createElectronBridge(window.electronAPI);

// Parts created further down that earlier ones call back. They are looked up at call time.
const later = {
  Reflections: { syncCompletedTasks: (...args) => Reflections.syncCompletedTasks(...args) },
  Breathing: { stop: () => Breathing.stop() },
  FocusBall: { alert: (tone) => FocusBall.alert(tone) },
};

const FocusTracker = createFocusTracker();
const TimeAudit = createTimeAudit();
const DailyPlan = createDailyPlan({ Reflections: later.Reflections });
const AppSettings = createAppSettings({ PlannerBridge });
const PlannerChat = createPlannerChat({ PlannerBridge, DailyPlan });
const SoulQuotes = createSoulQuotes();
const AudioControls = createAudioControls();
// tutorial.js also uses setGateVisible and switchMode.
const { getActiveMode, switchMode, setGateVisible, setTabsCollapsed } = createModeNavigation({ TimeAudit, FocusTracker, SoulQuotes });
const DistractionList = createDistractionList({ TimeAudit });
window.addEventListener("deepstudy:language-changed", refreshLocaleSensitiveViews);
const TimerFeedback = createTimerFeedback();
const FocusMode = createFocusMode({ TimeAudit, FocusTracker, TimerFeedback, switchMode, FocusBall: later.FocusBall });
const DistractionModal = createDistractionModal({ getActiveMode, FocusMode, DistractionList, FocusTracker });
const RestMode = createRestMode({ TimeAudit, FocusTracker, TimerFeedback, switchMode, Breathing: later.Breathing, FocusBall: later.FocusBall });
connectTimerRecovery({ FocusMode, RestMode, switchMode });
const Breathing = createBreathing();
const FocusBall = createFocusBall({ getActiveMode, FocusMode, RestMode, Breathing, AudioControls, DailyPlan });
const Reflections = createReflections({ DailyPlan });

function refreshLocaleSensitiveViews() {
  DailyPlan.render();
  TimeAudit.render();
  DistractionList.render();
  $("#work-type-toggle")?.dispatchEvent(new Event("change"));
  FocusMode.refreshView();
  RestMode.render();
  FocusBall.refreshView();
  AppSettings.refreshLanguage();
  SoulQuotes.refreshLanguage();
  AudioControls.refreshLanguage();
  Reflections.render();
}

window.addEventListener("deepstudy:sync-data-changed", () => {
  DailyPlan.reloadFromStorage();
  TimeAudit.render();
  DistractionList.render();
  SoulQuotes.reloadFromStorage();
  Reflections.reloadFromStorage();
});

setupStopwatch();
setupCountdown();
TimeAudit.render();
setInterval(
  () => {
    FocusMode.checkpoint();
    TimeAudit.render();
  },
  10 * 60 * 1000,
);
setupWindowControls({ FocusMode, FocusBall, getActiveMode, switchMode, setTabsCollapsed });
showTimerFromUrl();
