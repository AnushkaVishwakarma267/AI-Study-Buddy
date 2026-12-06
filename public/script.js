const moduleMeta = {
  dashboard: { icon: 'fa-house', label: 'Dashboard' },
  'simple-chat': { icon: 'fa-comment-dots', label: 'Simple Chat' },
  'ai-lab': { icon: 'fa-flask', label: 'AI Lab' },
  'academic-tracker': { icon: 'fa-graduation-cap', label: 'Academic Tracker' },
  roadmap: { icon: 'fa-route', label: 'Skill & Course Roadmap' },
  wellness: { icon: 'fa-heart-pulse', label: 'Health & Wellness' },
  career: { icon: 'fa-briefcase', label: 'Resume & Career Studio' },
  revision: { icon: 'fa-calendar-check', label: 'Revision Planner' },
  settings: { icon: 'fa-gear', label: 'Settings' }
};

const sidebar = document.getElementById('sidebar');
const navItems = document.querySelectorAll('.nav-item[data-view]');
const workspaceViews = document.querySelectorAll('.workspace-view');
const toggleSidebarBtn = document.getElementById('toggleSidebarBtn');
const activeViewPill = document.getElementById('activeViewPill');
const accountLabel = document.getElementById('sessionUserLabel');

let loggedInUser = null;
let currentAuthMode = 'login';
let pendingOtpEmail = '';

toggleSidebarBtn.addEventListener('click', () => {
  sidebar.classList.toggle('expanded');
});

navItems.forEach((button) => {
  button.addEventListener('click', () => switchView(button.dataset.view));
});

document.querySelectorAll('[data-open-view]').forEach((button) => {
  button.addEventListener('click', () => switchView(button.dataset.openView));
});

document.getElementById('dashboardNewChatBtn').addEventListener('click', () => {
  window.ChatModule.createChat();
});

function switchView(viewName) {
  const meta = moduleMeta[viewName];
  if (!meta) return;

  navItems.forEach((button) => {
    button.classList.toggle('active', button.dataset.view === viewName);
  });
  workspaceViews.forEach((view) => {
    view.classList.toggle('active', view.id === `view-${viewName}`);
  });
  activeViewPill.replaceChildren();
  const icon = document.createElement('i');
  icon.className = `fa-solid ${meta.icon}`;
  const label = document.createElement('span');
  label.textContent = meta.label;
  activeViewPill.append(icon, label);
  const moduleByView = {
    dashboard: window.DashboardModule,
    wellness: window.WellnessModule,
    career: window.CareerModule,
    revision: window.RevisionModule,
    settings: window.SettingsModule
  };
  if (loggedInUser) void moduleByView[viewName]?.start();
}

function renderDashboard(chats = []) {
  const count = document.getElementById('dashboardChatCount');
  const lastActive = document.getElementById('dashboardLastActive');
  const recent = document.getElementById('dashboardRecentChats');
  if (!loggedInUser) count.textContent = '0';
  recent.replaceChildren();

  if (!loggedInUser) {
    lastActive.textContent = 'Sign in to get started';
    const empty = document.createElement('p');
    empty.className = 'dashboard-empty-state';
    empty.textContent = 'Sign in to view your saved conversations.';
    recent.appendChild(empty);
    return;
  }

  if (!chats.length) {
    lastActive.textContent = 'No chats yet';
    const empty = document.createElement('p');
    empty.className = 'dashboard-empty-state';
    empty.textContent = 'Your conversations will appear here after you start a chat.';
    recent.appendChild(empty);
    return;
  }

  const mostRecent = new Date(chats[0].updated_at || chats[0].created_at);
  lastActive.textContent = Number.isNaN(mostRecent.getTime())
    ? 'Recently'
    : mostRecent.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

  chats.slice(0, 5).forEach((chat) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dashboard-chat-item';
    const title = document.createElement('span');
    title.textContent = chat.title;
    const date = document.createElement('small');
    const updated = new Date(chat.updated_at || chat.created_at);
    date.textContent = Number.isNaN(updated.getTime())
      ? 'Saved conversation'
      : updated.toLocaleDateString();
    button.append(title, date);
    button.addEventListener('click', () => window.ChatModule.selectChat(chat.id));
    recent.appendChild(button);
  });
}

function getAuthToken() {
  return localStorage.getItem('studybuddy_token');
}

function updateTopbarAuthUI() {
  const button = document.getElementById('openAuthBtn');
  const label = document.getElementById('authBtnLabel');
  if (!button || !label) return;

  if (loggedInUser) {
    label.textContent = `${loggedInUser.name} (Sign out)`;
    accountLabel.textContent = loggedInUser.name;
    button.style.background = 'rgba(255,255,255,0.08)';
    button.style.borderColor = 'rgba(139,92,246,0.5)';
  } else {
    label.textContent = 'Sign In';
    accountLabel.textContent = 'Account';
    button.style.background = 'linear-gradient(135deg,#8b5cf6,#6366f1)';
    button.style.borderColor = 'rgba(139,92,246,0.45)';
  }
}

function handleAuthBtnClick() {
  if (!loggedInUser) {
    openAuthModal('login');
    return;
  }
  if (!window.confirm(`Sign out of ${loggedInUser.email}?`)) return;

  localStorage.removeItem('studybuddy_token');
  loggedInUser = null;
  window.ChatModule.reset();
  window.AILabModule.reset();
  window.AcademicModule.reset();
  window.RoadmapModule.reset();
  window.DashboardModule.reset();
  window.WellnessModule.reset();
  window.CareerModule.reset();
  window.RevisionModule.reset();
  window.SettingsModule.reset();
  renderDashboard([]);
  updateTopbarAuthUI();
  switchView('dashboard');
}

function openAuthModal(mode = 'login') {
  document.getElementById('authModal').style.display = 'flex';
  switchAuthTab(mode);
}

function closeAuthModal() {
  document.getElementById('authModal').style.display = 'none';
  document.getElementById('authFeedback').textContent = '';
}

function toggleAuthPassword() {
  const input = document.getElementById('authPassInput');
  const icon = document.getElementById('passEyeIcon');
  const showing = input.type === 'password';
  input.type = showing ? 'text' : 'password';
  icon.className = showing ? 'fa-regular fa-eye-slash' : 'fa-regular fa-eye';
}

function switchAuthTab(mode) {
  currentAuthMode = mode;
  document.getElementById('authFeedback').textContent = '';
  document.getElementById('authOtpForm').style.display = 'none';
  document.getElementById('authMainForm').style.display = 'flex';

  const signingUp = mode === 'signup';
  const nameInput = document.getElementById('authNameInput');
  document.getElementById('authNameWrap').style.display = signingUp ? 'flex' : 'none';
  nameInput.required = signingUp;
  document.getElementById('authModalTitle').textContent = signingUp
    ? 'Create Account'
    : 'Welcome Back';
  document.getElementById('authModalSub').textContent = signingUp
    ? 'Sign up with your name, Gmail, and password'
    : 'Sign in with your verified Gmail account';
  document.getElementById('authActionBtn').textContent = signingUp
    ? 'Verify Gmail via OTP'
    : 'Login';
  document.getElementById('tabLoginBtn').classList.toggle('active', !signingUp);
  document.getElementById('tabSignupBtn').classList.toggle('active', signingUp);
}

async function establishSession(user, token) {
  localStorage.setItem('studybuddy_token', token);
  loggedInUser = user;
  updateTopbarAuthUI();
  closeAuthModal();
  switchView('dashboard');
  await Promise.all([
    window.ChatModule.start(),
    window.AILabModule.start(),
    window.AcademicModule.start(),
    window.RoadmapModule.start(),
    window.DashboardModule.start(),
    window.WellnessModule.start(),
    window.CareerModule.start(),
    window.RevisionModule.start(),
    window.SettingsModule.start()
  ]);
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  const feedback = document.getElementById('authFeedback');
  feedback.style.color = '#f87171';
  feedback.textContent = '';

  const name = document.getElementById('authNameInput').value.trim();
  const email = document.getElementById('authEmailInput').value.trim();
  const password = document.getElementById('authPassInput').value;
  const url = currentAuthMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';

  try {
    const response = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password })
    });
    const data = await response.json();
    if (!response.ok) {
      feedback.textContent = data.error || 'Authentication failed.';
      return;
    }

    if (data.requiresOtp) {
      pendingOtpEmail = data.email;
      document.getElementById('authMainForm').style.display = 'none';
      document.getElementById('authOtpForm').style.display = 'flex';
      feedback.style.color = '#4ade80';
      feedback.textContent = 'A verification code has been sent to your email.';
      return;
    }

    await establishSession(data.user, data.token);
  } catch {
    feedback.textContent = 'Could not connect to the server.';
  }
}

async function handleOtpSubmit(event) {
  event.preventDefault();
  const feedback = document.getElementById('authFeedback');
  feedback.style.color = '#f87171';
  feedback.textContent = '';

  try {
    const response = await apiFetch('/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: pendingOtpEmail,
        otp: document.getElementById('authOtpCode').value.trim()
      })
    });
    const data = await response.json();
    if (!response.ok) {
      feedback.textContent = data.error || 'The verification code is invalid.';
      return;
    }
    await establishSession(data.user, data.token);
  } catch {
    feedback.textContent = 'Could not verify the code.';
  }
}

async function handleGoogleCredential(response) {
  const feedback = document.getElementById('authFeedback');
  try {
    const result = await apiFetch('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: response.credential })
    });
    const data = await result.json();
    if (!result.ok) {
      feedback.textContent = data.error || 'Google sign-in failed.';
      return;
    }
    await establishSession(data.user, data.token);
  } catch {
    feedback.textContent = 'Google sign-in could not be completed.';
  }
}

async function initAuthSystem() {
  const token = getAuthToken();
  if (token) {
    try {
      const response = await apiFetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        loggedInUser = data.user;
        updateTopbarAuthUI();
        await Promise.all([
          window.ChatModule.start(),
          window.AILabModule.start(),
          window.AcademicModule.start(),
          window.RoadmapModule.start(),
          window.DashboardModule.start(),
          window.WellnessModule.start(),
          window.CareerModule.start(),
          window.RevisionModule.start(),
          window.SettingsModule.start()
        ]);
      } else {
        localStorage.removeItem('studybuddy_token');
      }
    } catch {
      updateTopbarAuthUI();
    }
  } else {
    renderDashboard([]);
  }

  try {
    const response = await apiFetch('/api/auth/config');
    const config = await response.json();
    if (config.googleClientId && window.google?.accounts?.id) {
      window.google.accounts.id.initialize({
        client_id: config.googleClientId,
        callback: handleGoogleCredential
      });
      window.google.accounts.id.renderButton(
        document.getElementById('googleBtnContainer'),
        { theme: 'filled_black', size: 'large', shape: 'pill', width: 340 }
      );
    } else {
      document.getElementById('googleBtnContainer').style.display = 'none';
      document.getElementById('authDivider').style.display = 'none';
    }
  } catch {
    document.getElementById('googleBtnContainer').style.display = 'none';
    document.getElementById('authDivider').style.display = 'none';
  }
}

async function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = getAuthToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(url, { ...options, headers });
  const isProtected = !url.startsWith('/api/auth/') || url === '/api/auth/me';
  if (response.status === 401 && token && isProtected) {
    localStorage.removeItem('studybuddy_token');
    loggedInUser = null;
    window.ChatModule.reset();
    window.AILabModule.reset();
    window.AcademicModule.reset();
    window.RoadmapModule.reset();
    window.DashboardModule.reset();
    window.WellnessModule.reset();
    window.CareerModule.reset();
    window.RevisionModule.reset();
    window.SettingsModule.reset();
    renderDashboard([]);
    updateTopbarAuthUI();
    openAuthModal('login');
    document.getElementById('authFeedback').textContent =
      'Your session expired. Please sign in again.';
  }
  return response;
}

window.switchView = switchView;
window.getAuthToken = getAuthToken;
window.apiFetch = apiFetch;
window.openAuthModal = openAuthModal;
window.renderDashboard = renderDashboard;

document.addEventListener('DOMContentLoaded', () => {
  window.ChatModule.initialize();
  window.AILabModule.initialize();
  window.AcademicModule.initialize();
  window.RoadmapModule.initialize();
  window.DashboardModule.initialize();
  window.WellnessModule.initialize();
  window.CareerModule.initialize();
  window.RevisionModule.initialize();
  window.SettingsModule.initialize();
  updateTopbarAuthUI();
  initAuthSystem();
});
