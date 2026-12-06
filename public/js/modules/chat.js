(function () {
  const state = {
    initialized: false,
    chats: [],
    activeChat: null,
    messages: [],
    selectedDocument: null,
    busy: false
  };

  const elements = {};

  function initialize() {
    if (state.initialized) return;
    state.initialized = true;

    Object.assign(elements, {
      newChatButton: document.getElementById('newSessionBtn'),
      historyList: document.getElementById('historyList'),
      chatFeed: document.getElementById('chatFeed'),
      welcomeScreen: document.getElementById('welcomeScreen'),
      messages: document.getElementById('messagesContainer'),
      prompt: document.getElementById('studyPromptInput'),
      sendButton: document.getElementById('sendStudyBtn'),
      fileInput: document.getElementById('notesFileInput'),
      plusButton: document.getElementById('plusMenuBtn'),
      plusPopover: document.getElementById('plusPopover'),
      attachments: document.getElementById('attachmentsBar'),
      title: document.getElementById('activeChatTitle'),
      chatSelect: document.getElementById('chatSelect'),
      renameButton: document.getElementById('renameChatBtn'),
      deleteButton: document.getElementById('deleteChatBtn')
    });

    elements.newChatButton.addEventListener('click', createChat);
    elements.renameButton.addEventListener('click', renameChat);
    elements.deleteButton.addEventListener('click', deleteChat);
    elements.chatSelect.addEventListener('change', () => {
      if (elements.chatSelect.value) selectChat(elements.chatSelect.value);
    });
    elements.sendButton.addEventListener('click', sendMessage);
    elements.prompt.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
      }
    });
    elements.prompt.addEventListener('input', () => {
      elements.prompt.style.height = 'auto';
      elements.prompt.style.height = `${elements.prompt.scrollHeight}px`;
    });
    elements.fileInput.addEventListener('change', uploadDocument);
    elements.plusButton.addEventListener('click', (event) => {
      event.stopPropagation();
      elements.plusButton.classList.toggle('active');
      elements.plusPopover.classList.toggle('open');
    });
    document.addEventListener('click', (event) => {
      if (!elements.plusPopover.contains(event.target) && event.target !== elements.plusButton) {
        elements.plusButton.classList.remove('active');
        elements.plusPopover.classList.remove('open');
      }
    });
    elements.messages.addEventListener('click', copyCode);
    clearChat();
  }

  async function start() {
    initialize();
    if (!window.apiFetch || !window.getAuthToken()) {
      reset();
      return;
    }

    try {
      const response = await window.apiFetch('/api/chats');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load saved chats.');
      state.chats = data.chats || [];
      renderChatList();
      window.renderDashboard?.(state.chats);
      if (state.chats.length) {
        await selectChat(state.chats[0].id, false);
      } else {
        state.activeChat = null;
        state.messages = [];
        clearChat();
        renderActiveChat();
      }
    } catch (error) {
      showError(error.message);
    }
  }

  function reset() {
    state.chats = [];
    state.activeChat = null;
    state.messages = [];
    state.selectedDocument = null;
    state.busy = false;
    if (elements.messages) clearChat();
    if (elements.historyList) renderChatList();
    window.renderDashboard?.([]);
  }

  async function refreshChatList() {
    const response = await window.apiFetch('/api/chats');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not refresh saved chats.');
    state.chats = data.chats || [];
    renderChatList();
    window.renderDashboard?.(state.chats);
  }

  async function createChat() {
    if (!window.getAuthToken()) {
      window.openAuthModal?.('login');
      return;
    }

    try {
      const response = await window.apiFetch('/api/chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not create a chat.');
      state.activeChat = data.chat;
      state.messages = [];
      state.selectedDocument = null;
      clearChat();
      renderActiveChat();
      await refreshChatList();
      window.switchView('simple-chat');
      elements.prompt.focus();
    } catch (error) {
      showError(error.message);
    }
  }

  async function selectChat(chatId, changeView = true) {
    if (!window.getAuthToken()) {
      window.openAuthModal?.('login');
      return;
    }

    state.selectedDocument = null;
    renderSelectedDocument();
    try {
      const response = await window.apiFetch(`/api/chats/${encodeURIComponent(chatId)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not open this chat.');
      state.activeChat = data.chat;
      state.messages = data.messages || [];
      state.selectedDocument = null;
      renderSelectedDocument();
      renderActiveChat();
      renderMessages();
      renderChatList();
      if (changeView) window.switchView('simple-chat');
    } catch (error) {
      showError(error.message);
    }
  }

  async function refreshActiveChat() {
    if (!state.activeChat) return;
    const response = await window.apiFetch(
      `/api/chats/${encodeURIComponent(state.activeChat.id)}`
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not refresh this chat.');
    state.activeChat = data.chat;
    state.messages = data.messages || [];
    renderActiveChat();
    renderMessages();
    renderChatList();
  }

  async function renameChat() {
    if (!state.activeChat) return;
    const title = window.prompt('Enter a new conversation name:', state.activeChat.title);
    if (title === null) return;
    if (!title.trim()) {
      showError('Conversation name cannot be empty.');
      return;
    }

    try {
      const response = await window.apiFetch(
        `/api/chats/${encodeURIComponent(state.activeChat.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: title.trim() })
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not rename this chat.');
      state.activeChat = data.chat;
      renderActiveChat();
      await refreshChatList();
    } catch (error) {
      showError(error.message);
    }
  }

  async function deleteChat() {
    if (!state.activeChat) return;
    if (!window.confirm(`Delete “${state.activeChat.title}”? This cannot be undone.`)) return;

    try {
      const response = await window.apiFetch(
        `/api/chats/${encodeURIComponent(state.activeChat.id)}`,
        { method: 'DELETE' }
      );
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Could not delete this chat.');
      }
      state.activeChat = null;
      state.messages = [];
      state.selectedDocument = null;
      await refreshChatList();
      if (state.chats.length) {
        await selectChat(state.chats[0].id, false);
      } else {
        clearChat();
        renderActiveChat();
      }
    } catch (error) {
      showError(error.message);
    }
  }

  async function sendMessage() {
    if (state.busy) return;
    const content = elements.prompt.value.trim();
    if (!content && !state.selectedDocument) return;
    if (!window.getAuthToken()) {
      window.openAuthModal?.('login');
      return;
    }

    try {
      if (!state.activeChat) {
        const response = await window.apiFetch('/api/chats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not create a chat.');
        state.activeChat = data.chat;
      }

      state.busy = true;
      elements.sendButton.disabled = true;
      const prompt = content || 'Please help me understand this selected document.';
      elements.prompt.value = '';
      elements.prompt.style.height = 'auto';
      elements.welcomeScreen.style.display = 'none';
      elements.chatFeed.classList.add('has-messages');
      const loader = appendTypingLoader();

      const response = await window.apiFetch(
        `/api/chats/${encodeURIComponent(state.activeChat.id)}/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: prompt,
            ...(state.selectedDocument ? { documentId: state.selectedDocument.id } : {})
          })
        }
      );
      const data = await response.json();
      loader.remove();
      if (!response.ok) {
        await refreshActiveChat();
        appendPlainMessage('assistant', data.error || 'The message could not be completed.');
        await refreshChatList();
        return;
      }

      state.activeChat = data.chat;
      state.messages.push(data.userMessage, data.assistantMessage);
      renderActiveChat();
      renderMessages();
      await refreshChatList();
      document.getElementById('backendStatus').classList.add('live');
      document.getElementById('backendStatus').innerHTML =
        '<span class="chip-dot"></span> Chat saved';
    } catch (error) {
      try {
        await refreshActiveChat();
      } catch {
        // Keep the original request error visible if refreshing also fails.
      }
      try {
        await refreshChatList();
      } catch {
        // Keep the original request error visible if refreshing also fails.
      }
      appendPlainMessage('assistant', error.message || 'The message could not be completed.');
    } finally {
      state.busy = false;
      elements.sendButton.disabled = false;
      elements.prompt.focus();
    }
  }

  async function uploadDocument(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!window.getAuthToken()) {
      elements.fileInput.value = '';
      window.openAuthModal?.('login');
      return;
    }

    try {
      if (!state.activeChat) {
        const response = await window.apiFetch('/api/chats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not create a chat.');
        state.activeChat = data.chat;
        renderActiveChat();
        await refreshChatList();
      }

      const formData = new FormData();
      formData.append('sessionId', state.activeChat.id);
      formData.append('notesFile', file);
      const response = await window.apiFetch(
        `/api/study/upload?sessionId=${encodeURIComponent(state.activeChat.id)}`,
        { method: 'POST', body: formData }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not upload this document.');

      state.selectedDocument = { id: data.documentId, name: data.fileName };
      renderSelectedDocument();
    } catch (error) {
      showError(error.message);
    } finally {
      elements.fileInput.value = '';
      elements.plusButton.classList.remove('active');
      elements.plusPopover.classList.remove('open');
    }
  }

  function renderChatList() {
    elements.historyList.replaceChildren();
    elements.chatSelect.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Select a conversation';
    elements.chatSelect.appendChild(placeholder);
    state.chats.forEach((chat) => {
      const option = document.createElement('option');
      option.value = chat.id;
      option.textContent = chat.title;
      elements.chatSelect.appendChild(option);
    });
    elements.chatSelect.value = state.activeChat?.id || '';

    if (!state.chats.length) {
      const empty = document.createElement('p');
      empty.className = 'history-empty';
      empty.textContent = window.getAuthToken()
        ? 'No saved chats yet.'
        : 'Sign in to view your saved chats.';
      elements.historyList.appendChild(empty);
      return;
    }

    state.chats.forEach((chat) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'history-item';
      button.classList.toggle('active', state.activeChat?.id === chat.id);
      button.title = chat.title;
      button.setAttribute('aria-label', `Open chat: ${chat.title}`);
      const icon = document.createElement('i');
      icon.className = 'fa-regular fa-message';
      const title = document.createElement('span');
      title.textContent = chat.title;
      button.append(icon, title);
      button.addEventListener('click', () => selectChat(chat.id));
      elements.historyList.appendChild(button);
    });
  }

  function renderActiveChat() {
    const hasChat = Boolean(state.activeChat);
    elements.title.textContent = state.activeChat?.title || 'Simple Chat';
    elements.renameButton.disabled = !hasChat;
    elements.deleteButton.disabled = !hasChat;
    renderChatList();
  }

  function renderMessages() {
    elements.messages.replaceChildren();
    const hasMessages = state.messages.length > 0;
    elements.welcomeScreen.style.display = hasMessages ? 'none' : 'block';
    elements.chatFeed.classList.toggle('has-messages', hasMessages);
    state.messages.forEach((message) => appendMessage(message.role, message.content));
    scrollToBottom();
  }

  function clearChat() {
    elements.messages.replaceChildren();
    elements.welcomeScreen.style.display = 'block';
    elements.chatFeed.classList.remove('has-messages');
    elements.title.textContent = 'Simple Chat';
    elements.renameButton.disabled = true;
    elements.deleteButton.disabled = true;
    elements.prompt.value = '';
    state.selectedDocument = null;
    renderSelectedDocument();
  }

  function appendMessage(role, content) {
    const row = document.createElement('div');
    row.className = `msg-row ${role === 'user' ? 'user' : 'ai'}`;
    if (role !== 'user') {
      const avatar = document.createElement('div');
      avatar.className = 'msg-avatar';
      avatar.innerHTML = '<i class="fa-solid fa-comment-dots"></i>';
      row.appendChild(avatar);
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    if (role === 'user') {
      bubble.textContent = content;
    } else {
      const formatted = document.createElement('div');
      formatted.className = 'ai-generated-content';
      renderMarkdown(content, formatted);
      bubble.appendChild(formatted);
    }
    row.appendChild(bubble);
    elements.messages.appendChild(row);
  }

  function appendPlainMessage(role, content) {
    appendMessage(role, content);
    scrollToBottom();
  }

  function renderMarkdown(markdown, container) {
    const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    let index = 0;

    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) {
        index++;
        continue;
      }

      const fence = line.match(/^```([a-zA-Z0-9_+#.-]*)\s*$/);
      if (fence) {
        const codeLines = [];
        index++;
        while (index < lines.length && !/^```\s*$/.test(lines[index])) {
          codeLines.push(lines[index++]);
        }
        if (index < lines.length) index++;
        container.appendChild(createCodeBlock(codeLines.join('\n'), fence[1]));
        continue;
      }

      const heading = line.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        const element = document.createElement(`h${heading[1].length}`);
        renderInline(heading[2], element);
        container.appendChild(element);
        index++;
        continue;
      }

      if (/^\s*[-*]\s+/.test(line)) {
        const list = document.createElement('ul');
        while (index < lines.length && /^\s*[-*]\s+/.test(lines[index])) {
          const item = document.createElement('li');
          renderInline(lines[index++].replace(/^\s*[-*]\s+/, ''), item);
          list.appendChild(item);
        }
        container.appendChild(list);
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const list = document.createElement('ol');
        while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
          const item = document.createElement('li');
          renderInline(lines[index++].replace(/^\s*\d+\.\s+/, ''), item);
          list.appendChild(item);
        }
        container.appendChild(list);
        continue;
      }

      if (/^>\s?/.test(line)) {
        const quote = document.createElement('blockquote');
        while (index < lines.length && /^>\s?/.test(lines[index])) {
          const paragraph = document.createElement('p');
          renderInline(lines[index++].replace(/^>\s?/, ''), paragraph);
          quote.appendChild(paragraph);
        }
        container.appendChild(quote);
        continue;
      }

      const paragraphLines = [];
      while (
        index < lines.length &&
        lines[index].trim() &&
        !/^(#{1,4})\s+/.test(lines[index]) &&
        !/^```/.test(lines[index]) &&
        !/^\s*[-*]\s+/.test(lines[index]) &&
        !/^\s*\d+\.\s+/.test(lines[index]) &&
        !/^>\s?/.test(lines[index])
      ) {
        paragraphLines.push(lines[index++]);
      }
      const paragraph = document.createElement('p');
      renderInline(paragraphLines.join(' '), paragraph);
      container.appendChild(paragraph);
    }
  }

  function renderInline(text, parent) {
    const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_)/g;
    let offset = 0;
    let match;
    while ((match = pattern.exec(text))) {
      parent.appendChild(document.createTextNode(text.slice(offset, match.index)));
      const token = match[0];
      let tagName = 'span';
      let value = token;
      if (token.startsWith('`')) {
        tagName = 'code';
        value = token.slice(1, -1);
      } else if (token.startsWith('**') || token.startsWith('__')) {
        tagName = 'strong';
        value = token.slice(2, -2);
      } else {
        tagName = 'em';
        value = token.slice(1, -1);
      }
      const element = document.createElement(tagName);
      element.textContent = value;
      parent.appendChild(element);
      offset = match.index + token.length;
    }
    parent.appendChild(document.createTextNode(text.slice(offset)));
  }

  function createCodeBlock(codeText, language) {
    const block = document.createElement('div');
    block.className = 'code-block';
    const header = document.createElement('div');
    header.className = 'code-block-header';
    const label = document.createElement('span');
    label.textContent = language || 'Code';
    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'code-copy-btn';
    copyButton.textContent = 'Copy';
    copyButton.setAttribute('aria-label', 'Copy code');
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = codeText;
    pre.appendChild(code);
    header.append(label, copyButton);
    block.append(header, pre);
    return block;
  }

  async function copyCode(event) {
    const button = event.target.closest('.code-copy-btn');
    if (!button) return;
    const code = button.closest('.code-block')?.querySelector('pre code');
    if (!code) return;

    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Unavailable';
    }
    window.setTimeout(() => {
      if (button.isConnected) button.textContent = 'Copy';
    }, 1400);
  }

  function appendTypingLoader() {
    const row = document.createElement('div');
    row.className = 'msg-row ai';
    row.innerHTML = `
      <div class="msg-avatar"><i class="fa-solid fa-comment-dots"></i></div>
      <div class="msg-bubble"><div class="typing-dots"><span></span><span></span><span></span></div></div>
    `;
    elements.messages.appendChild(row);
    scrollToBottom();
    return row;
  }

  function renderSelectedDocument() {
    elements.attachments.replaceChildren();
    elements.attachments.style.display = state.selectedDocument ? 'flex' : 'none';
    if (!state.selectedDocument) return;

    const pill = document.createElement('div');
    pill.className = 'file-pill';
    const icon = document.createElement('i');
    icon.className = 'fa-solid fa-file-lines';
    const name = document.createElement('span');
    name.textContent = `${state.selectedDocument.name} · selected as context`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.title = 'Remove document context';
    remove.setAttribute('aria-label', 'Remove document context');
    remove.innerHTML = '<i class="fa-solid fa-xmark"></i>';
    remove.addEventListener('click', () => {
      state.selectedDocument = null;
      renderSelectedDocument();
    });
    pill.append(icon, name, remove);
    elements.attachments.appendChild(pill);
  }

  function scrollToBottom() {
    elements.chatFeed.scrollTop = elements.chatFeed.scrollHeight;
  }

  function showError(message) {
    const feedback = document.createElement('p');
    feedback.className = 'chat-feedback-error';
    feedback.textContent = message;
    elements.messages.appendChild(feedback);
  }

  window.ChatModule = {
    initialize,
    start,
    reset,
    createChat,
    selectChat,
    getChats: () => state.chats
  };
})();
