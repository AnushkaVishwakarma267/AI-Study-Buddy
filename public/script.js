// ==================== APP STATE & VAULTS ====================
const state = {
  activeView: 'dashboard',
  sessionId: 'sess_' + Math.random().toString(36).substring(2, 9),
  conversationId: null,
  accountId: null,
  accountLoadGeneration: 0,
  messages: [],
  isSending: false,
  isLoadingConversation: false,
  uploadedNotesName: null,
  sessions: [],
  quizVault: JSON.parse(localStorage.getItem('studybuddy_quizzes') || '[]'),
  notesVault: JSON.parse(localStorage.getItem('studybuddy_notes') || '[]'),
  revisionPlans: JSON.parse(localStorage.getItem('studybuddy_revisions') || '[]')
};
let currentAuthMode = 'login';
let loggedInUser = null;
let authConfigurationError = '';

// ==================== DOM ELEMENTS ====================
const sidebar = document.getElementById('sidebar');
const toggleSidebarBtn = document.getElementById('toggleSidebarBtn');
const recentsRailBtn = document.getElementById('recentsRailBtn');
const newSessionBtn = document.getElementById('newSessionBtn');
const navItems = document.querySelectorAll('.nav-item[data-view]');
const workspaceViews = document.querySelectorAll('.workspace-view');
const activeViewPill = document.getElementById('activeViewPill');
const sessionIdDisplay = document.getElementById('sessionIdDisplay');
const historyList = document.getElementById('historyList');

const chatFeed = document.getElementById('chatFeed');
const welcomeScreen = document.getElementById('welcomeScreen');
const messagesContainer = document.getElementById('messagesContainer');
const studyPromptInput = document.getElementById('studyPromptInput');
const notesFileInput = document.getElementById('notesFileInput');
const attachmentsBar = document.getElementById('attachmentsBar');
const sendStudyBtn = document.getElementById('sendStudyBtn');
const conversationTitle = document.getElementById('conversationTitle');
const clearConversationBtn = document.getElementById('clearConversationBtn');
const deleteConversationBtn = document.getElementById('deleteConversationBtn');

const plusMenuBtn = document.getElementById('plusMenuBtn');
const plusPopover = document.getElementById('plusPopover');

// ==================== SIDEBAR EXPAND / COLLAPSE ====================
toggleSidebarBtn.addEventListener('click', () => {
  if (!window.matchMedia('(max-width: 760px)').matches) {
    sidebar.classList.toggle('expanded');
  }
});

recentsRailBtn.addEventListener('click', () => {
  sidebar.classList.add('expanded');
});

const viewMeta = {
  dashboard: { icon: 'fa-house', label: 'Dashboard' },
  chat: { icon: 'fa-comment-dots', label: 'Study Chat' },
  aiLab: { icon: 'fa-wand-magic-sparkles', label: 'AI Lab' },
  academic: { icon: 'fa-chart-line', label: 'Academic Tracker' },
  roadmap: { icon: 'fa-route', label: 'Skill Roadmap' },
  wellness: { icon: 'fa-heart', label: 'Health & Wellness' },
  career: { icon: 'fa-briefcase', label: 'Career Studio' },
  revision: { icon: 'fa-calendar-check', label: 'Revision Planner' },
  settings: { icon: 'fa-sliders', label: 'Settings' },
  quizzes: { icon: 'fa-trophy', label: 'Tests & Quizzes' },
  notes: { icon: 'fa-file-pdf', label: 'PDFs & Notes' }
};

function switchView(viewName) {
  if (!viewMeta[viewName] || !document.getElementById(`view-${viewName}`)) return;
  state.activeView = viewName;
  navItems.forEach(btn => btn.classList.toggle('active', btn.dataset.view === viewName));
  workspaceViews.forEach(sec => sec.classList.toggle('active', sec.id === `view-${viewName}`));

  const meta = viewMeta[viewName];
  activeViewPill.innerHTML = `<i class="fa-solid ${meta.icon}" aria-hidden="true"></i><span>${meta.label}</span>`;

  if (viewName === 'quizzes') renderQuizVault();
  if (viewName === 'notes') renderNotesVault();
  if (viewName === 'revision') renderRevisionVault();

  document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
    if (btn.dataset.view === viewName) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });
}

navItems.forEach(btn => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

// ==================== PLUS (+) POPOVER MENU ====================
plusMenuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  plusMenuBtn.classList.toggle('active');
  plusPopover.classList.toggle('open');
});

document.addEventListener('click', (e) => {
  if (!plusPopover.contains(e.target) && e.target !== plusMenuBtn) {
    plusMenuBtn.classList.remove('active');
    plusPopover.classList.remove('open');
  }
});

// ==================== FILE UPLOAD ====================
notesFileInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  plusMenuBtn.classList.remove('active');
  plusPopover.classList.remove('open');

  attachmentsBar.style.display = 'flex';
  attachmentsBar.innerHTML = `
    <div class="file-pill">
      <i class="fa-solid fa-spinner fa-spin"></i>
      <span>Uploading ${escapeHTML(file.name)}...</span>
    </div>
  `;

  const formData = new FormData();
  formData.append('sessionId', state.sessionId);
  formData.append('notesFile', file);

  try {
    const res = await fetch(`/api/study/upload?sessionId=${encodeURIComponent(state.sessionId)}`, {
      method: 'POST',
      headers: getLegacyAuthHeaders(),
      body: formData
    });
    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'PDF upload failed');
    }

    markBackendLive();
    state.uploadedNotesName = file.name;

    attachmentsBar.innerHTML = `
      <div class="file-pill">
        <i class="fa-solid fa-circle-check" style="color:#4ade80;"></i>
        <span>${escapeHTML(file.name)} (Ready)</span>
        <button type="button" id="removeFileBtn" title="Remove file"><i class="fa-solid fa-xmark"></i></button>
      </div>
    `;

    document.getElementById('removeFileBtn').addEventListener('click', () => {
      state.uploadedNotesName = null;
      notesFileInput.value = '';
      attachmentsBar.style.display = 'none';
    });
  } catch (err) {
    state.uploadedNotesName = null;
    notesFileInput.value = '';
    attachmentsBar.innerHTML = `
      <div class="file-pill" style="border-color:#ef4444; color:#fca5a5;">
        <i class="fa-solid fa-triangle-exclamation"></i>
        <span>${escapeHTML(err.message)}</span>
        <button type="button" onclick="attachmentsBar.style.display='none'"><i class="fa-solid fa-xmark"></i></button>
      </div>
    `;
  }
});

// ==================== STUDY CHAT & ACTIONS ====================
async function handleStudyRequest(promptText, actionType = 'chat') {
  const text = promptText.trim();
  if (actionType === 'chat') {
    return sendConversationMessage(text);
  }
  if (!text && !state.uploadedNotesName) return;
  if (state.isSending || state.isLoadingConversation) return;

  plusMenuBtn.classList.remove('active');
  plusPopover.classList.remove('open');
  welcomeScreen.style.display = 'none';
  chatFeed.classList.add('has-messages');

  const actionLabels = {
    summary: `📄 Summarize Notes${state.uploadedNotesName ? ` (${state.uploadedNotesName})` : ''}`,
    quiz: `📝 Generate MCQ Test${state.uploadedNotesName ? ` (${state.uploadedNotesName})` : ''}`,
    revision: `📅 Create Revision Plan${state.uploadedNotesName ? ` (${state.uploadedNotesName})` : ''}`
  };

  const userDisplayMsg =
    actionType !== 'chat'
      ? (text ? `${actionLabels[actionType]}: ${text}` : actionLabels[actionType])
      : (text || `Uploaded ${state.uploadedNotesName}`);
  const accountId = state.accountId;

  appendUserMessage(userDisplayMsg);
  studyPromptInput.value = '';
  studyPromptInput.style.height = 'auto';

  const loaderId = appendTypingLoader();
  setChatBusy(true);

  try {
    const response = await fetch('/api/study/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getLegacyAuthHeaders() },
      body: JSON.stringify({
        sessionId: state.sessionId,
        prompt: text,
        action: actionType,
        hasNotes: Boolean(state.uploadedNotesName)
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(getApiErrorMessage(data, response.status));
    if (state.accountId !== accountId) return;

    markBackendLive();
    removeLoader(loaderId);

    if (data.quiz) {
      saveQuizToVault(text || state.uploadedNotesName || 'Generated Test', data.source, data.quiz);
      appendQuizMessage(data.quiz, data.source);
    } else {
      if (actionType === 'summary') {
        saveNoteToVault(state.uploadedNotesName || 'Notes Summary', data.reply);
      }
      appendAIMessage(data.reply, data.source, actionType);
    }
  } catch (err) {
    removeLoader(loaderId);
    if (state.accountId === accountId) {
      appendChatError(err.message || 'The request could not be completed. Please try again.');
    }
  } finally {
    setChatBusy(false);
  }
}

sendStudyBtn.addEventListener('click', () => handleStudyRequest(studyPromptInput.value, 'chat'));
studyPromptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    handleStudyRequest(studyPromptInput.value, 'chat');
  }
});

document.querySelectorAll('.quick-action').forEach(btn => {
  btn.addEventListener('click', () => {
    const action = btn.dataset.action;
    const typedText = studyPromptInput.value.trim();

    plusMenuBtn.classList.remove('active');
    plusPopover.classList.remove('open');

    // Agar na PDF uploaded hai aur na topic likha hai, toh prompt focus karke hint dein
    if (!state.uploadedNotesName && !typedText) {
      const placeholders = {
        summary: 'Enter a topic to summarize, or upload a PDF using +...',
        quiz: 'Enter a topic for your quiz, or upload a PDF using +...',
        revision: 'Enter a chapter or exam, or upload a PDF using +...'
      };
      studyPromptInput.placeholder = placeholders[action];
      studyPromptInput.focus();
      return;
    }

    handleStudyRequest(typedText, action);
  });
});

async function requestApi(url, options = {}) {
  const headers = { ...getLegacyAuthHeaders(), ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(getApiErrorMessage(data, response.status));
  return data;
}

function getApiErrorMessage(data, status) {
  if (typeof data.error === 'string') return data.error;
  if (typeof data.error?.message === 'string') return data.error.message;
  return `The request failed (${status}). Please try again.`;
}

function createRequestId() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return `xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    return (char === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

function setChatBusy(isBusy) {
  state.isSending = isBusy;
  sendStudyBtn.disabled = isBusy || state.isLoadingConversation;
  sendStudyBtn.setAttribute('aria-busy', String(isBusy));
  updateConversationControls();
}

function clearCurrentConversationView() {
  state.messages = [];
  state.uploadedNotesName = null;
  attachmentsBar.replaceChildren();
  attachmentsBar.style.display = 'none';
  notesFileInput.value = '';
  messagesContainer.replaceChildren();
  welcomeScreen.style.display = 'block';
  chatFeed.classList.remove('has-messages');
}

function appendChatError(message, retry = null) {
  const row = document.createElement('div');
  row.className = 'chat-error-row';
  const text = document.createElement('p');
  text.textContent = message;
  row.appendChild(text);
  if (retry?.requestId) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'message-action';
    button.dataset.retryPrompt = retry.prompt;
    button.dataset.requestId = retry.requestId;
    button.dataset.messageAction = 'retry';
    button.textContent = 'Retry';
    row.appendChild(button);
  } else if (retry?.messageId) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'message-action';
    button.dataset.messageId = retry.messageId;
    button.dataset.messageAction = 'retry-regenerate';
    button.textContent = 'Retry';
    row.appendChild(button);
  }
  messagesContainer.appendChild(row);
  chatFeed.classList.add('has-messages');
  scrollToBottom();
}

async function ensureConversation() {
  if (state.conversationId) return;
  const accountId = state.accountId;
  const data = await requestApi('/api/study/conversations', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  if (state.accountId !== accountId) return;
  state.conversationId = data.conversation.id;
  state.sessions.unshift(data.conversation);
  renderHistory();
  updateConversationControls();
}

async function sendConversationMessage(prompt, options = {}) {
  if (state.isSending || state.isLoadingConversation) return;
  if (!loggedInUser) {
    notifyAuthentication('Sign in to send messages and save your conversations.', 'info');
    openAuthModal('login');
    return;
  }
  const message = prompt.trim() || (state.uploadedNotesName
    ? 'Please summarize the uploaded notes.'
    : '');
  if (!message) return;

  const accountId = loggedInUser.id;
  state.isSending = true;
  setChatBusy(true);
  plusMenuBtn.classList.remove('active');
  plusPopover.classList.remove('open');

  try {
    await ensureConversation();
    if (state.accountId !== accountId || !state.conversationId) return;
    const conversationId = state.conversationId;
    const requestId = options.requestId || createRequestId();
    if (options.appendUser !== false) {
      state.messages.push({
        id: requestId,
        role: 'user',
        content: message,
        createdAt: new Date().toISOString(),
        requestId,
      });
      appendUserMessage(message, new Date().toISOString(), requestId);
      studyPromptInput.value = '';
      studyPromptInput.style.height = 'auto';
    }

    const loaderId = appendTypingLoader();
    try {
      const data = await requestApi('/api/study/chat', {
        method: 'POST',
        body: JSON.stringify({
          conversationId,
          requestId,
          prompt: message,
          hasNotes: Boolean(state.uploadedNotesName),
          sessionId: state.sessionId,
        }),
      });
      removeLoader(loaderId);
      if (state.accountId !== accountId || state.conversationId !== conversationId) return;
      state.messages = data.conversation.messages;
      state.sessions = [
        data.conversation,
        ...state.sessions.filter((conversation) => conversation.id !== data.conversation.id),
      ];
      conversationTitle.textContent = data.conversation.title;
      renderConversationMessages(state.messages);
      renderHistory();
      markBackendLive();
    } catch (error) {
      removeLoader(loaderId);
      if (state.accountId !== accountId || state.conversationId !== conversationId) return;
      appendChatError(
        error.message || 'The AI request failed. Please try again.',
        { requestId, prompt: message }
      );
    }
  } catch (error) {
    if (state.accountId === accountId) {
      appendChatError(error.message || 'Unable to open a conversation. Please try again.');
    }
  } finally {
    setChatBusy(false);
  }
}

async function regenerateStudyResponse(messageId) {
  if (state.isSending || state.isLoadingConversation || !state.conversationId) return;
  if (!loggedInUser) {
    openAuthModal('login');
    return;
  }
  const conversationId = state.conversationId;
  const accountId = state.accountId;
  const originalMessage = state.messages.find(
    (message) => message.id === messageId && message.role === 'user'
  );
  if (!originalMessage) return;

  setChatBusy(true);
  const loaderId = appendTypingLoader();
  try {
    const data = await requestApi('/api/study/chat', {
      method: 'POST',
      body: JSON.stringify({
        conversationId,
        regenerate: true,
        userMessageId: messageId,
        hasNotes: Boolean(state.uploadedNotesName),
        sessionId: state.sessionId,
      }),
    });
    removeLoader(loaderId);
    if (state.accountId !== accountId || state.conversationId !== conversationId) return;
    state.messages = data.conversation.messages;
    state.sessions = [
      data.conversation,
      ...state.sessions.filter((conversation) => conversation.id !== data.conversation.id),
    ];
    renderConversationMessages(state.messages);
    renderHistory();
  } catch (error) {
    removeLoader(loaderId);
    if (state.accountId === accountId && state.conversationId === conversationId) {
      appendChatError(error.message || 'The response could not be regenerated.', { messageId });
    }
  } finally {
    setChatBusy(false);
  }
}

window.regenerateStudyResponse = regenerateStudyResponse;
window.retryStudyMessage = (prompt, requestId) =>
  sendConversationMessage(prompt, { appendUser: false, requestId });
// ==================== UI RENDERERS ====================
function formatMessageTime(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
}

function appendUserMessage(text, createdAt, messageId) {
  const row = document.createElement('div');
  row.className = 'msg-row user';
  if (messageId) row.dataset.messageId = messageId;
  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';
  const content = document.createElement('div');
  content.className = 'message-content';
  content.textContent = text;
  const time = document.createElement('time');
  time.className = 'message-time';
  time.textContent = formatMessageTime(createdAt);
  bubble.append(content, time);
  row.appendChild(bubble);
  messagesContainer.appendChild(row);
  welcomeScreen.style.display = 'none';
  chatFeed.classList.add('has-messages');
  scrollToBottom();
}

function appendAIMessage(
  markdown,
  sourceText = null,
  actionType = null,
  createdAt = null,
  messageId = null,
  regenerateUserMessageId = null
) {
  const row = document.createElement('div');
  row.className = 'msg-row ai';
  if (messageId) row.dataset.messageId = messageId;
  const avatar = document.createElement('div');
  avatar.className = 'msg-avatar';
  avatar.innerHTML = '<i class="fa-solid fa-comment-dots" aria-hidden="true"></i>';
  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';

  if (sourceText) {
    const sourceBadge = document.createElement('div');
    sourceBadge.className = 'sources-badge';
    sourceBadge.textContent = sourceText;
    bubble.appendChild(sourceBadge);
  }

  const content = document.createElement('div');
  content.className = 'message-content';
  renderMarkdown(content, markdown);
  bubble.appendChild(content);

  if (actionType === 'summary' || actionType === 'revision') {
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'deep-link-btn';
    link.dataset.view = actionType === 'summary' ? 'notes' : 'revision';
    link.textContent = actionType === 'summary' ? 'Open PDFs & Notes →' : 'Open Revision Plan →';
    bubble.appendChild(link);
  }

  const toolbar = document.createElement('div');
  toolbar.className = 'message-toolbar';
  const time = document.createElement('time');
  time.className = 'message-time';
  time.textContent = formatMessageTime(createdAt);
  toolbar.appendChild(time);

  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.className = 'message-action';
  copyButton.dataset.messageAction = 'copy';
  copyButton.setAttribute('aria-label', 'Copy response');
  copyButton.textContent = 'Copy';
  toolbar.appendChild(copyButton);

  if (regenerateUserMessageId) {
    const regenerateButton = document.createElement('button');
    regenerateButton.type = 'button';
    regenerateButton.className = 'message-action';
    regenerateButton.dataset.messageAction = 'regenerate';
    regenerateButton.dataset.messageId = regenerateUserMessageId;
    regenerateButton.setAttribute('aria-label', 'Regenerate response');
    regenerateButton.textContent = 'Regenerate';
    toolbar.appendChild(regenerateButton);
  }

  bubble.appendChild(toolbar);
  row.append(avatar, bubble);
  messagesContainer.appendChild(row);
  scrollToBottom();
}

function appendInlineMarkdown(parent, text) {
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|~~[^~]+~~|\[[^\]]+\]\([^)]+\))/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    parent.appendChild(document.createTextNode(text.slice(cursor, match.index)));
    const token = match[0];
    if (token.startsWith('`')) {
      const code = document.createElement('code');
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (token.startsWith('**') || token.startsWith('__')) {
      const strong = document.createElement('strong');
      appendInlineMarkdown(strong, token.slice(2, -2));
      parent.appendChild(strong);
    } else if (token.startsWith('~~')) {
      const deleted = document.createElement('del');
      appendInlineMarkdown(deleted, token.slice(2, -2));
      parent.appendChild(deleted);
    } else if (token.startsWith('*') || token.startsWith('_')) {
      const emphasis = document.createElement('em');
      appendInlineMarkdown(emphasis, token.slice(1, -1));
      parent.appendChild(emphasis);
    } else {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      const linkTarget = linkMatch?.[2] || '';
      try {
        const url = new URL(linkTarget, window.location.origin);
        if (linkMatch && ['http:', 'https:'].includes(url.protocol)) {
          const anchor = document.createElement('a');
          anchor.href = url.href;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
          anchor.textContent = linkMatch[1];
          parent.appendChild(anchor);
        } else {
          parent.appendChild(document.createTextNode(token));
        }
      } catch {
        parent.appendChild(document.createTextNode(token));
      }
    }
    cursor = match.index + token.length;
  }
  parent.appendChild(document.createTextNode(text.slice(cursor)));
}

function appendMarkdownBlocks(parent, markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let paragraph = [];
  let list = null;
  let listType = '';
  let quote = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const element = document.createElement('p');
    appendInlineMarkdown(element, paragraph.join(' '));
    parent.appendChild(element);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    parent.appendChild(list);
    list = null;
    listType = '';
  };
  const flushQuote = () => {
    if (!quote.length) return;
    const blockquote = document.createElement('blockquote');
    appendInlineMarkdown(blockquote, quote.join(' '));
    parent.appendChild(blockquote);
    quote = [];
  };

  for (const line of lines) {
    if (!line.trim()) {
      flushParagraph();
      flushList();
      flushQuote();
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      flushQuote();
      const element = document.createElement(`h${heading[1].length + 1}`);
      appendInlineMarkdown(element, heading[2]);
      parent.appendChild(element);
      continue;
    }

    const quoted = line.match(/^\s*>\s?(.*)$/);
    if (quoted) {
      flushParagraph();
      flushList();
      quote.push(quoted[1]);
      continue;
    }

    const item = line.match(/^\s*(?:[-*+]\s+|(\d+)\.\s+)(.+)$/);
    if (item) {
      flushParagraph();
      flushQuote();
      const nextType = item[1] ? 'ol' : 'ul';
      if (listType !== nextType) {
        flushList();
        list = document.createElement(nextType);
        listType = nextType;
      }
      const listItem = document.createElement('li');
      appendInlineMarkdown(listItem, item[2]);
      list.appendChild(listItem);
      continue;
    }

    flushList();
    flushQuote();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  flushQuote();
}

function appendHighlightedCode(codeElement, codeText, language) {
  const supportedLanguage = /^(javascript|js|typescript|ts|python|py|json|sql|css|html)$/i
    .test(language);
  if (!supportedLanguage) {
    codeElement.textContent = codeText.replace(/\n$/, '');
    return;
  }

  const pattern = /(\/\/[^\n]*|--[^\n]*|#.*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(?:const|let|var|function|return|if|else|for|while|class|new|async|await|import|from|export|default|def|print|True|False|None|true|false|null|undefined|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|CREATE|TABLE)\b|\b\d+(?:\.\d+)?\b/g;
  const source = codeText.replace(/\n$/, '');
  let cursor = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    codeElement.appendChild(document.createTextNode(source.slice(cursor, match.index)));
    const token = match[0];
    const span = document.createElement('span');
    span.className = match[1]
      ? 'syntax-comment'
      : match[2]
        ? 'syntax-string'
        : /^\d/.test(token)
          ? 'syntax-number'
          : 'syntax-keyword';
    span.textContent = token;
    codeElement.appendChild(span);
    cursor = match.index + token.length;
  }
  codeElement.appendChild(document.createTextNode(source.slice(cursor)));
}

function appendCodeBlock(parent, language, codeText) {
  const wrapper = document.createElement('div');
  wrapper.className = 'code-block';
  const toolbar = document.createElement('div');
  toolbar.className = 'code-block-toolbar';
  const label = document.createElement('span');
  label.textContent = /^[a-zA-Z0-9_+-]{1,30}$/.test(language) ? language : 'Code';
  toolbar.appendChild(label);

  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.className = 'message-action';
  copyButton.dataset.messageAction = 'copy-code';
  copyButton.textContent = 'Copy code';
  toolbar.appendChild(copyButton);

  const pre = document.createElement('pre');
  const code = document.createElement('code');
  if (/^[a-zA-Z0-9_+-]{1,30}$/.test(language)) {
    code.className = `language-${language.toLowerCase()}`;
  }
  appendHighlightedCode(code, codeText, language);
  pre.appendChild(code);
  wrapper.append(toolbar, pre);
  parent.appendChild(wrapper);
}

function renderMarkdown(container, markdown) {
  const text = typeof markdown === 'string' ? markdown : '';
  const fencePattern = /```([^\n`]*)\n([\s\S]*?)```/g;
  let cursor = 0;
  let match;
  while ((match = fencePattern.exec(text)) !== null) {
    appendMarkdownBlocks(container, text.slice(cursor, match.index));
    appendCodeBlock(container, match[1].trim(), match[2]);
    cursor = match.index + match[0].length;
  }
  appendMarkdownBlocks(container, text.slice(cursor));
}

function appendQuizMessage(questions, sourceText = null) {
  const row = document.createElement('div');
  row.className = 'msg-row ai';
  const quizId = 'quiz_' + Date.now();
  const sourceBadge = sourceText
    ? `<div class="sources-badge"><i class="fa-solid fa-book-bookmark"></i> ${escapeHTML(sourceText)}</div>`
    : '';

  const questionsHTML = questions.map((q, qIdx) => `
    <div class="quiz-question-card" data-ans="${q.answerIndex}">
      <h4>Q${qIdx + 1}. ${escapeHTML(q.question)}</h4>
      <div class="quiz-options">
        ${q.options.map((opt, oIdx) => `
          <label class="quiz-option" data-oidx="${oIdx}">
            <input type="radio" name="${quizId}_q${qIdx}" value="${oIdx}" />
            <span>${escapeHTML(opt)}</span>
          </label>
        `).join('')}
      </div>
    </div>
  `).join('');

  row.innerHTML = `
    <div class="msg-avatar"><i class="fa-solid fa-comment-dots"></i></div>
    <div class="msg-bubble">
      ${sourceBadge}
      <div class="quiz-wrapper" id="${quizId}">
        ${questionsHTML}
        <div class="quiz-footer-actions">
          <button class="submit-quiz-btn" type="button">Submit Test</button>
          <button class="deep-link-btn" type="button" onclick="switchView('quizzes')">All Tests →</button>
        </div>
      </div>
    </div>
  `;

  messagesContainer.appendChild(row);

  const wrapper = document.getElementById(quizId);
  const submitBtn = wrapper.querySelector('.submit-quiz-btn');

  submitBtn.addEventListener('click', () => {
    let score = 0;
    const cards = wrapper.querySelectorAll('.quiz-question-card');

    cards.forEach(card => {
      const correctIdx = Number(card.dataset.ans);
      const selected = card.querySelector('input:checked');
      const options = card.querySelectorAll('.quiz-option');

      options.forEach(opt => {
        const idx = Number(opt.dataset.oidx);
        if (idx === correctIdx) opt.classList.add('correct');
        if (selected && Number(selected.value) === idx && idx !== correctIdx) opt.classList.add('wrong');
        opt.querySelector('input').disabled = true;
      });

      if (selected && Number(selected.value) === correctIdx) score++;
    });

    if (state.quizVault.length > 0) {
      state.quizVault[0].score = `${score} / ${questions.length}`;
      localStorage.setItem('studybuddy_quizzes', JSON.stringify(state.quizVault));
    }

    submitBtn.remove();
    const banner = document.createElement('div');
    banner.className = 'quiz-score-banner';
    banner.innerHTML = `<i class="fa-solid fa-trophy"></i> Score: ${score} / ${questions.length}`;
    wrapper.prepend(banner);
  });

  scrollToBottom();
}

// ==================== VAULT STORAGE & RENDERERS ====================
function saveQuizToVault(title, source, questions) {
  state.quizVault.unshift({
    id: 'q_' + Date.now(),
    title: title.slice(0, 40),
    source: source || 'Study Chat',
    score: 'Pending',
    date: new Date().toLocaleDateString(),
    questions
  });
  localStorage.setItem('studybuddy_quizzes', JSON.stringify(state.quizVault));
  updateVaultBadges();
}

function saveNoteToVault(fileName, summaryText) {
  state.notesVault.unshift({
    id: 'n_' + Date.now(),
    fileName,
    date: new Date().toLocaleDateString(),
    summary: summaryText.replace(/<[^>]*>/g, '').slice(0, 150) + '...'
  });
  localStorage.setItem('studybuddy_notes', JSON.stringify(state.notesVault));
  updateVaultBadges();
}

function saveRevisionPlan(title, tasks) {
  state.revisionPlans.unshift({
    id: 'r_' + Date.now(),
    title: title.slice(0, 38),
    tasks
  });
  localStorage.setItem('studybuddy_revisions', JSON.stringify(state.revisionPlans));
}

function renderQuizVault() {
  const grid = document.getElementById('quizVaultGrid');
  if (!state.quizVault.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <span class="empty-state-icon"><i class="fa-solid fa-trophy" aria-hidden="true"></i></span>
        <h3>No saved tests yet</h3>
        <p>Generated and completed tests will appear here.</p>
        <button class="secondary-button" type="button" onclick="switchView('aiLab')">Explore quiz tools</button>
      </div>`;
    return;
  }
  grid.innerHTML = state.quizVault.map((q, idx) => `
    <div class="vault-card">
      <div>
        <div class="vault-card-top">
          <span>${escapeHTML(q.date)}</span>
          <span class="score-tag">${escapeHTML(q.score)}</span>
        </div>
        <h3 style="margin-top:0.55rem;">${escapeHTML(q.title)}</h3>
        <p>${q.questions.length} Questions • ${escapeHTML(q.source)}</p>
      </div>
      <button class="deep-link-btn" onclick="retakeQuiz(${idx})">
        <i class="fa-solid fa-rotate-right"></i> Retake Test
      </button>
    </div>
  `).join('');
}

window.retakeQuiz = function(idx) {
  const quiz = state.quizVault[idx];
  switchView('chat');
  welcomeScreen.style.display = 'none';
  chatFeed.classList.add('has-messages');
  appendQuizMessage(quiz.questions, `Retaking: ${quiz.title}`);
};

function renderNotesVault() {
  const grid = document.getElementById('notesVaultGrid');
  if (!state.notesVault.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <span class="empty-state-icon"><i class="fa-solid fa-file-lines" aria-hidden="true"></i></span>
        <h3>No notes yet</h3>
        <p>Upload a PDF or TXT in Study Chat to get started.</p>
        <button class="secondary-button" type="button" onclick="switchView('chat')">Open Study Chat</button>
      </div>`;
    return;
  }
  grid.innerHTML = state.notesVault.map(n => `
    <div class="vault-card">
      <div>
        <div class="vault-card-top">
          <span><i class="fa-solid fa-file-pdf"></i> ${escapeHTML(n.date)}</span>
        </div>
        <h3 style="margin-top:0.55rem;">${escapeHTML(n.fileName)}</h3>
        <p>${escapeHTML(n.summary)}</p>
      </div>
      <button class="deep-link-btn" onclick="switchView('chat')">Ask Questions →</button>
    </div>
  `).join('');
}

function renderRevisionVault() {
  const grid = document.getElementById('revisionVaultGrid');
  if (!state.revisionPlans.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <span class="empty-state-icon"><i class="fa-solid fa-calendar-check" aria-hidden="true"></i></span>
        <h3>No revision plans yet</h3>
        <p>Create a plan from Study Chat when you are ready to organize a topic.</p>
        <button class="secondary-button" type="button" onclick="switchView('chat')">Open Study Chat</button>
      </div>`;
    return;
  }
  grid.innerHTML = state.revisionPlans.map((plan, pIdx) => `
    <div class="vault-card">
      <div>
        <div class="vault-card-top"><span>Study Checklist</span></div>
        <h3 style="margin-top:0.45rem;">${escapeHTML(plan.title)}</h3>
        <div style="margin-top:0.6rem;">
          ${plan.tasks.map((t, tIdx) => `
            <label class="checklist-item">
              <input type="checkbox" ${t.done ? 'checked' : ''} onchange="toggleRevisionTask(${pIdx}, ${tIdx})" />
              <span>${escapeHTML(t.text)}</span>
            </label>
          `).join('')}
        </div>
      </div>
    </div>
  `).join('');
}

window.toggleRevisionTask = function(pIdx, tIdx) {
  state.revisionPlans[pIdx].tasks[tIdx].done = !state.revisionPlans[pIdx].tasks[tIdx].done;
  localStorage.setItem('studybuddy_revisions', JSON.stringify(state.revisionPlans));
};

// ==================== HELPERS ====================
function appendTypingLoader() {
  const id = 'loader_' + Date.now();
  const row = document.createElement('div');
  row.className = 'msg-row ai';
  row.id = id;
  row.innerHTML = `
    <div class="msg-avatar"><i class="fa-solid fa-comment-dots"></i></div>
    <div class="msg-bubble"><div class="typing-dots"><span></span><span></span><span></span></div></div>
  `;
  messagesContainer.appendChild(row);
  scrollToBottom();
  return id;
}

function removeLoader(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
}

function renderHistory() {
  sessionIdDisplay.textContent = state.conversationId
    ? state.conversationId.slice(0, 8)
    : state.sessionId;
  historyList.replaceChildren();
  if (!state.sessions.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = loggedInUser ? 'No saved chats yet' : 'Sign in to sync your chats';
    historyList.appendChild(empty);
    updateConversationControls();
    return;
  }

  state.sessions.slice(0, 50).forEach((conversation) => {
    const item = document.createElement('div');
    item.className = `history-item${conversation.id === state.conversationId ? ' active' : ''}`;
    const selectButton = document.createElement('button');
    selectButton.type = 'button';
    selectButton.className = 'history-select-btn';
    selectButton.dataset.conversationId = conversation.id;
    selectButton.title = conversation.title;
    selectButton.textContent = conversation.title;

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'history-delete-btn';
    deleteButton.dataset.deleteConversationId = conversation.id;
    deleteButton.setAttribute('aria-label', `Delete ${conversation.title}`);
    deleteButton.title = 'Delete conversation';
    deleteButton.textContent = '×';
    item.append(selectButton, deleteButton);
    historyList.appendChild(item);
  });
  updateConversationControls();
}

function updateConversationControls() {
  const active = Boolean(state.conversationId);
  conversationTitle.textContent = state.sessions.find(
    (conversation) => conversation.id === state.conversationId
  )?.title || 'New Chat';
  clearConversationBtn.disabled = !active || state.messages.length === 0 || state.isSending;
  deleteConversationBtn.disabled = !active || state.isSending;
  sendStudyBtn.disabled = state.isSending || state.isLoadingConversation;
}

function renderConversationMessages(messages) {
  state.messages = messages;
  messagesContainer.replaceChildren();
  welcomeScreen.style.display = messages.length ? 'none' : 'block';
  chatFeed.classList.toggle('has-messages', messages.length > 0);
  messages.forEach((message, index) => {
    if (message.role === 'user') {
      appendUserMessage(message.content, message.createdAt, message.id);
      return;
    }
    const previousMessage = messages[index - 1];
    appendAIMessage(
      message.content,
      null,
      null,
      message.createdAt,
      message.id,
      previousMessage?.role === 'user' ? previousMessage.id : null
    );
  });
  updateConversationControls();
}

async function selectConversation(id) {
  if (!loggedInUser || id === state.conversationId || state.isLoadingConversation || state.isSending) return;
  const accountId = state.accountId;
  state.conversationId = id;
  state.isLoadingConversation = true;
  clearCurrentConversationView();
  conversationTitle.textContent = state.sessions.find((item) => item.id === id)?.title || 'Loading…';
  renderHistory();
  switchView('chat');
  sendStudyBtn.disabled = true;

  try {
    const data = await requestApi(`/api/study/conversations/${encodeURIComponent(id)}`);
    if (state.accountId !== accountId || state.conversationId !== id) return;
    const conversation = data.conversation;
    state.sessions = [
      conversation,
      ...state.sessions.filter((item) => item.id !== conversation.id),
    ];
    conversationTitle.textContent = conversation.title;
    state.sessionId = 'sess_' + Math.random().toString(36).substring(2, 9);
    renderConversationMessages(conversation.messages);
  } catch (error) {
    if (state.accountId === accountId && state.conversationId === id) {
      state.conversationId = null;
      clearCurrentConversationView();
      appendChatError(error.message || 'Unable to load this conversation.');
      updateConversationControls();
    }
  } finally {
    state.isLoadingConversation = false;
    setChatBusy(false);
    renderHistory();
  }
}

async function createNewConversation() {
  if (state.isSending || state.isLoadingConversation) return;
  switchView('chat');
  state.sessionId = 'sess_' + Math.random().toString(36).substring(2, 9);
  state.conversationId = null;
  clearCurrentConversationView();
  renderHistory();
  conversationTitle.textContent = 'New Chat';
  updateConversationControls();
  if (!loggedInUser) {
    notifyAuthentication('Sign in to save and use AI chat.', 'info');
    openAuthModal('login');
    return;
  }

  const accountId = state.accountId;
  newSessionBtn.disabled = true;
  try {
    const data = await requestApi('/api/study/conversations', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (state.accountId !== accountId) return;
    state.conversationId = data.conversation.id;
    state.sessions.unshift(data.conversation);
    renderHistory();
  } catch (error) {
    appendChatError(error.message || 'Unable to create a conversation.');
  } finally {
    newSessionBtn.disabled = false;
  }
}

async function deleteConversation(id) {
  if (!loggedInUser) return;
  const accountId = state.accountId;
  try {
    await requestApi(`/api/study/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (state.accountId !== accountId) return;
    state.sessions = state.sessions.filter((item) => item.id !== id);
    if (state.conversationId === id) {
      state.conversationId = null;
      clearCurrentConversationView();
      const next = state.sessions[0];
      if (next) await selectConversation(next.id);
    }
    renderHistory();
  } catch (error) {
    notifyAuthentication(error.message || 'Unable to delete this conversation.', 'error');
  }
}

historyList.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const deleteButton = target.closest('[data-delete-conversation-id]');
  if (deleteButton) {
    deleteConversation(deleteButton.dataset.deleteConversationId);
    return;
  }
  const selectButton = target.closest('[data-conversation-id]');
  if (selectButton) selectConversation(selectButton.dataset.conversationId);
});

deleteConversationBtn.addEventListener('click', () => {
  if (state.conversationId) deleteConversation(state.conversationId);
});

clearConversationBtn.addEventListener('click', async () => {
  if (!state.conversationId || !loggedInUser || state.isSending) return;
  try {
    const data = await requestApi(
      `/api/study/conversations/${encodeURIComponent(state.conversationId)}/clear`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    state.sessions = [
      data.conversation,
      ...state.sessions.filter((item) => item.id !== data.conversation.id),
    ];
    state.messages = [];
    conversationTitle.textContent = data.conversation.title;
    clearCurrentConversationView();
    renderHistory();
  } catch (error) {
    notifyAuthentication(error.message || 'Unable to clear this conversation.', 'error');
  }
});

function updateVaultBadges() {
  const quizCount = document.getElementById('quizCountLabel');
  const notesCount = document.getElementById('notesCountLabel');
  if (quizCount) quizCount.textContent = `${state.quizVault.length} saved tests`;
  if (notesCount) notesCount.textContent = `${state.notesVault.length} uploaded files`;
}

newSessionBtn.addEventListener('click', createNewConversation);

function markBackendLive() {
  const badge = document.getElementById('backendStatus');
  badge.classList.add('live');
  badge.innerHTML = `<span class="chip-dot"></span> Live AI Connected`;
}

function scrollToBottom() {
  chatFeed.scrollTop = chatFeed.scrollHeight;
}

function escapeHTML(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

studyPromptInput.addEventListener('input', function () {
  this.style.height = 'auto';
  this.style.height = this.scrollHeight + 'px';
});

renderHistory();
updateVaultBadges();

// ==================== ACCOUNT AUTHENTICATION ====================

function getAuthToken() {
  return localStorage.getItem('studybuddy_token');
}

function getLegacyAuthHeaders() {
  const token = getAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function setAuthenticatedUser(user) {
  loggedInUser = user
    ? {
        id: user.id,
        name: user.name,
        email: user.email,
        createdAt: user.createdAt,
      }
    : null;
  updateTopbarAuthUI();
  window.dispatchEvent(new CustomEvent('studybuddy:auth-change', {
    detail: { user: loggedInUser },
  }));
}

async function syncChatAccount(user) {
  const accountId = user?.id ?? null;
  if (state.accountId === accountId) return;
  const generation = ++state.accountLoadGeneration;
  state.accountId = accountId;
  state.isSending = false;
  state.isLoadingConversation = false;
  state.sessions = [];
  state.conversationId = null;
  clearCurrentConversationView();
  renderHistory();
  conversationTitle.textContent = 'New Chat';

  if (!user) return;
  try {
    const data = await requestApi('/api/study/conversations');
    if (generation !== state.accountLoadGeneration || state.accountId !== accountId) return;
    state.sessions = data.conversations;
    renderHistory();
    if (state.sessions.length) {
      await selectConversation(state.sessions[0].id);
    } else {
      updateConversationControls();
    }
  } catch (error) {
    if (generation !== state.accountLoadGeneration || state.accountId !== accountId) return;
    state.sessions = [];
    renderHistory();
    notifyAuthentication(error.message || 'Unable to load your saved conversations.', 'error');
  }
}

window.addEventListener('studybuddy:auth-change', (event) => {
  syncChatAccount(event.detail?.user || null);
});

window.getCurrentStudyBuddyUser = () => loggedInUser;
window.setCurrentStudyBuddyUser = setAuthenticatedUser;

function notifyAuthentication(message, type = 'info') {
  window.dispatchEvent(new CustomEvent('studybuddy:toast', {
    detail: { message, type },
  }));
}

function updateTopbarAuthUI() {
  const btn = document.getElementById('openAuthBtn');
  const label = document.getElementById('authBtnLabel');
  if (!btn || !label) return;
  const actionIcon = btn.querySelector('i');

  if (loggedInUser) {
    label.textContent = 'Sign Out';
    if (actionIcon) actionIcon.className = 'fa-solid fa-right-from-bracket';
    btn.setAttribute('aria-label', `Sign out ${loggedInUser.name}`);
    btn.style.background = 'rgba(255,255,255,0.08)';
    btn.style.borderColor = 'rgba(139,92,246,0.5)';
  } else {
    label.textContent = 'Sign In';
    if (actionIcon) actionIcon.className = 'fa-solid fa-right-to-bracket';
    btn.setAttribute('aria-label', 'Sign in');
    btn.style.background = 'linear-gradient(135deg,#8b5cf6,#6366f1)';
    btn.style.borderColor = '';
  }
}

async function handleAuthBtnClick() {
  if (loggedInUser) {
    if (confirm(`You are signed in as ${loggedInUser.email}. Sign out?`)) {
      try {
        const response = await fetch('/api/auth/logout', { method: 'POST' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to sign out.');
        localStorage.removeItem('studybuddy_token');
        setAuthenticatedUser(null);
        notifyAuthentication('You have signed out.', 'success');
      } catch (error) {
        notifyAuthentication(error.message || 'Unable to sign out. Please try again.', 'error');
      }
    }
  } else {
    openAuthModal('login');
  }
}

function openAuthModal(mode = 'login') {
  document.getElementById('authModal').style.display = 'flex';
  switchAuthTab(mode);
  if (authConfigurationError) {
    const feedback = document.getElementById('authFeedback');
    feedback.style.color = '#f87171';
    feedback.textContent = authConfigurationError;
  }
}

function closeAuthModal() {
  document.getElementById('authModal').style.display = 'none';
  document.getElementById('authFeedback').textContent = '';
}

function toggleAuthPassword() {
  const input = document.getElementById('authPassInput');
  const icon = document.getElementById('passEyeIcon');
  if (input.type === 'password') {
    input.type = 'text';
    icon.className = 'fa-regular fa-eye-slash';
  } else {
    input.type = 'password';
    icon.className = 'fa-regular fa-eye';
  }
}

function switchAuthTab(mode) {
  currentAuthMode = mode;
  const feedback = document.getElementById('authFeedback');
  feedback.textContent = '';
  feedback.style.color = '#f87171';

  const isSignUp = mode === 'signup';
  const nameWrap = document.getElementById('authNameWrap');
  const nameInput = document.getElementById('authNameInput');
  const confirmWrap = document.getElementById('authConfirmPassWrap');
  const confirmInput = document.getElementById('authConfirmPassInput');
  const passwordInput = document.getElementById('authPassInput');
  nameWrap.style.display = isSignUp ? 'flex' : 'none';
  nameInput.required = isSignUp;
  confirmWrap.style.display = isSignUp ? 'flex' : 'none';
  confirmInput.required = isSignUp;
  passwordInput.minLength = isSignUp ? 8 : 1;
  passwordInput.autocomplete = isSignUp ? 'new-password' : 'current-password';

  document.getElementById('authModalTitle').textContent = isSignUp ? 'Create Account' : 'Welcome Back';
  document.getElementById('authModalSub').textContent = isSignUp
    ? 'Create an account with your name, email, and password'
    : 'Sign in to your account';
  document.getElementById('authActionBtn').textContent = isSignUp ? 'Create Account' : 'Sign In';

  document.getElementById('tabLoginBtn').classList.toggle('active', !isSignUp);
  document.getElementById('tabSignupBtn').classList.toggle('active', isSignUp);
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const feedback = document.getElementById('authFeedback');
  feedback.style.color = '#f87171';
  feedback.textContent = '';

  const name = document.getElementById('authNameInput').value.trim();
  const email = document.getElementById('authEmailInput').value.trim();
  const password = document.getElementById('authPassInput').value;
  const confirmPassword = document.getElementById('authConfirmPassInput').value;
  if (currentAuthMode === 'signup' && password !== confirmPassword) {
    feedback.textContent = 'Password and confirmation do not match.';
    return;
  }

  const url = currentAuthMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
  const submitButton = document.getElementById('authActionBtn');
  submitButton.disabled = true;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(currentAuthMode === 'signup' ? { name, confirmPassword } : {}),
        email,
        password,
      }),
    });
    const data = await res.json();

    if (!res.ok) {
      feedback.textContent = data.error || 'Authentication failed';
      return;
    }

    if (!data.user) throw new Error('The server did not return an account profile.');
    localStorage.removeItem('studybuddy_token');
    setAuthenticatedUser(data.user);
    closeAuthModal();
  } catch (err) {
    feedback.textContent = err.message || 'Unable to connect to the server.';
  } finally {
    submitButton.disabled = false;
  }
}

async function handleGoogleCredential(response) {
  const feedback = document.getElementById('authFeedback');
  try {
    const res = await fetch('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: response.credential }),
    });
    const data = await res.json();
    if (!res.ok) {
      feedback.textContent = data.error || 'Google login failed';
      return;
    }
    if (!data.user) throw new Error('The server did not return an account profile.');
    localStorage.removeItem('studybuddy_token');
    setAuthenticatedUser(data.user);
    closeAuthModal();
  } catch (error) {
    feedback.textContent = error.message || 'Google sign-in could not be completed.';
  }
}

async function initAuthSystem() {
  const token = getAuthToken();
  try {
    const res = await fetch('/api/auth/me', {
      headers: getLegacyAuthHeaders(),
    });
    if (res.ok) {
      const data = await res.json();
      if (token) localStorage.removeItem('studybuddy_token');
      setAuthenticatedUser(data.user);
    } else if (res.status === 401) {
      localStorage.removeItem('studybuddy_token');
      setAuthenticatedUser(null);
    } else {
      throw new Error(`Account check failed (${res.status}).`);
    }
  } catch (error) {
    if (token) notifyAuthentication('Could not verify the saved sign-in. Please check your connection.', 'error');
    console.error('Unable to verify the current account:', error.message);
  }
  if (!loggedInUser) updateTopbarAuthUI();

  try {
    const cfgRes = await fetch('/api/auth/config');
    const cfg = await cfgRes.json();
    authConfigurationError = cfg.authAvailable
      ? ''
      : 'Sign-in is not configured yet. Ask the administrator to set JWT_SECRET on the server.';
    if (cfg.authAvailable && cfg.googleClientId && window.google?.accounts?.id) {
      google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: handleGoogleCredential,
      });
      google.accounts.id.renderButton(document.getElementById('googleBtnContainer'), {
        theme: 'filled_black',
        size: 'large',
        shape: 'pill',
        width: 340,
      });
    } else {
      document.getElementById('googleBtnContainer').style.display = 'none';
      document.getElementById('authDivider').style.display = 'none';
    }
  } catch (error) {
    console.error('Unable to load authentication configuration:', error.message);
  }
}

window.addEventListener('DOMContentLoaded', initAuthSystem);