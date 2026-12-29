import Alpine from 'alpinejs';
import { linkifyChatMessage } from './chat-links.js';

window.Alpine = Alpine;

const THEME_STORAGE_KEY = 'theme';
const CHAT_LEGACY_NICKNAME_STORAGE_KEY = 'nerdy-chat:nickname';
const CHAT_LEGACY_PREFERRED_NICKNAME_STORAGE_KEY = 'nerdy-chat:preferred-nickname';
const CHAT_ORIGINAL_NICKNAME_STORAGE_KEY = 'nerdy-chat:original-nickname';
const CHAT_CLIENT_ID_STORAGE_KEY = 'nerdy-chat:client-id';
const CHAT_TAB_ID_STORAGE_KEY = 'nerdy-chat:tab-id';

function readStoredTheme() {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY);
  } catch (_) {
    return null;
  }
}

function writeStoredTheme(theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch (_) {
    // Ignore storage errors; the current page can still use the selected theme.
  }
}

function prefersDarkTheme() {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function applyTheme(dark) {
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

Alpine.data('themeToggle', () => ({
  dark: false,
  init() {
    const stored = readStoredTheme();
    this.dark = stored
      ? stored === 'dark'
      : prefersDarkTheme();
    this.apply();
  },
  toggle() {
    this.dark = !this.dark;
    writeStoredTheme(this.dark ? 'dark' : 'light');
    this.apply();
    window.dispatchEvent(new CustomEvent('theme-changed', { detail: { dark: this.dark } }));
  },
  apply() {
    applyTheme(this.dark);
  },
}));

Alpine.data('liveChat', (config = {}) => ({
  endpoint: '',
  clientId: '',
  tabId: '',
  originalNickname: '',
  nicknameInput: '',
  sessionNickname: '',
  nicknameStorageError: '',
  message: '',
  messages: [],
  errorMessage: '',
  connectionStatus: 'disconnected',
  statusMessage: '',
  socket: null,
  nextMessageId: 0,
  reconnectTimer: null,
  pendingOriginalNickname: '',
  isDestroyed: false,
  isRenameOpen: false,
  isFullscreen: false,
  maxMessageLength: 400,

  init() {
    const hostname = window.location.hostname;
    const isLocal = hostname === 'localhost'
      || hostname === '127.0.0.1'
      || hostname.endsWith('.localhost');
    this.endpoint = config.endpoint || (isLocal ? 'ws://127.0.0.1:8787/api/chat' : '');
    const savedNickname = this.readOriginalNickname();
    this.originalNickname = savedNickname || this.makeGuestName();
    this.sessionNickname = this.originalNickname;
    this.nicknameInput = this.originalNickname;
    if (!savedNickname) this.saveOriginalNickname();
    this.clientId = this.readClientId();
    this.tabId = this.readTabId();
    this.connectionStatus = this.endpoint ? 'disconnected' : 'unconfigured';
    this.statusMessage = this.endpoint
      ? '채팅 서버에 자동으로 연결하고 있습니다...'
      : '채팅 서버 주소가 아직 설정되지 않았습니다.';
    if (this.endpoint) this.join();
  },

  join() {
    if (!this.endpoint || this.connectionStatus === 'connecting' || this.socket || this.isDestroyed) return;

    this.connectionStatus = 'connecting';
    this.statusMessage = '채팅 서버에 연결하고 있습니다...';
    this.errorMessage = '';

    let socket;
    try {
      const url = new URL(this.endpoint);
      url.searchParams.set('originalNickname', this.originalNickname);
      url.searchParams.set('clientId', this.clientId);
      url.searchParams.set('sessionId', this.tabId);
      socket = new WebSocket(url);
    } catch {
      this.connectionStatus = 'error';
      this.statusMessage = '채팅 서버 주소를 확인할 수 없습니다.';
      return;
    }

    this.socket = socket;
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      this.connectionStatus = 'connected';
      this.statusMessage = '연결되었습니다. 메시지를 입력하세요.';
      this.focusInput();
    });
    socket.addEventListener('message', (event) => {
      if (this.socket === socket) this.receiveMessage(event.data);
    });
    socket.addEventListener('error', () => {
      if (this.socket !== socket) return;
      this.connectionStatus = 'error';
      this.statusMessage = '채팅 서버에 연결할 수 없습니다.';
    });
    socket.addEventListener('close', (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.pendingOriginalNickname) this.nicknameInput = this.originalNickname;
      this.pendingOriginalNickname = '';
      if (event.code === 4001) {
        this.connectionStatus = 'disconnected';
        this.statusMessage = '이미 접속 중입니다. 기존 채팅 창을 닫고 다시 시도하세요.';
        return;
      }
      this.connectionStatus = 'disconnected';
      this.statusMessage = '연결이 끊겼습니다. 다시 연결하고 있습니다...';
      if (!this.isDestroyed) {
        this.reconnectTimer = window.setTimeout(() => this.join(), 3000);
      }
    });
  },

  makeGuestName() {
    return `guest-${Math.floor(Math.random() * 1000000).toString().padStart(6, '0')}`;
  },

  isGeneratedGuestNickname(value) {
    return /^guest-\d{6}$/iu.test(this.sanitizeNickname(value));
  },

  readClientId() {
    try {
      const savedClientId = window.localStorage.getItem(CHAT_CLIENT_ID_STORAGE_KEY);
      if (/^[a-f\d]{32}$/iu.test(savedClientId || '')) return savedClientId.toLowerCase();

      const clientId = this.makeSecureId();
      window.localStorage.setItem(CHAT_CLIENT_ID_STORAGE_KEY, clientId);
      return clientId;
    } catch {
      return this.makeSecureId();
    }
  },

  readTabId() {
    try {
      const savedTabId = window.sessionStorage.getItem(CHAT_TAB_ID_STORAGE_KEY);
      if (/^[a-f\d]{32}$/iu.test(savedTabId || '')) return savedTabId.toLowerCase();

      const tabId = this.makeSecureId();
      window.sessionStorage.setItem(CHAT_TAB_ID_STORAGE_KEY, tabId);
      return tabId;
    } catch {
      return this.makeSecureId();
    }
  },

  makeSecureId() {
    const value = new Uint8Array(16);
    window.crypto.getRandomValues(value);
    return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('');
  },

  sanitizeNickname(value) {
    const nickname = Array.from(
      String(value || '')
        .replace(/[\u0000-\u001f\u007f]/gu, '')
        .trim(),
    )
      .slice(0, 24)
      .join('');
    return nickname;
  },

  readOriginalNickname() {
    try {
      const savedNickname = window.localStorage.getItem(CHAT_ORIGINAL_NICKNAME_STORAGE_KEY);
      if (savedNickname !== null) {
        const originalNickname = this.sanitizeNickname(savedNickname);
        if (!originalNickname || this.isGeneratedGuestNickname(originalNickname)) {
          window.localStorage.removeItem(CHAT_ORIGINAL_NICKNAME_STORAGE_KEY);
          window.localStorage.removeItem(CHAT_LEGACY_PREFERRED_NICKNAME_STORAGE_KEY);
          window.localStorage.removeItem(CHAT_LEGACY_NICKNAME_STORAGE_KEY);
          return '';
        }
        if (originalNickname !== savedNickname) {
          window.localStorage.setItem(CHAT_ORIGINAL_NICKNAME_STORAGE_KEY, originalNickname);
        }
        window.localStorage.removeItem(CHAT_LEGACY_PREFERRED_NICKNAME_STORAGE_KEY);
        window.localStorage.removeItem(CHAT_LEGACY_NICKNAME_STORAGE_KEY);
        return originalNickname;
      }

      const legacyPreferredNickname = window.localStorage.getItem(
        CHAT_LEGACY_PREFERRED_NICKNAME_STORAGE_KEY,
      );
      if (legacyPreferredNickname !== null) {
        const originalNickname = this.sanitizeNickname(legacyPreferredNickname);
        if (!originalNickname || this.isGeneratedGuestNickname(originalNickname)) {
          window.localStorage.removeItem(CHAT_ORIGINAL_NICKNAME_STORAGE_KEY);
          window.localStorage.removeItem(CHAT_LEGACY_PREFERRED_NICKNAME_STORAGE_KEY);
          window.localStorage.removeItem(CHAT_LEGACY_NICKNAME_STORAGE_KEY);
          return '';
        }
        window.localStorage.setItem(CHAT_ORIGINAL_NICKNAME_STORAGE_KEY, originalNickname);
        window.localStorage.removeItem(CHAT_LEGACY_PREFERRED_NICKNAME_STORAGE_KEY);
        window.localStorage.removeItem(CHAT_LEGACY_NICKNAME_STORAGE_KEY);
        return originalNickname;
      }

      window.localStorage.removeItem(CHAT_LEGACY_NICKNAME_STORAGE_KEY);
      return '';
    } catch {
      this.nicknameStorageError = '저장된 닉네임을 읽을 수 없습니다. 이번 방문에는 새 이름을 사용합니다.';
      return '';
    }
  },

  saveOriginalNickname() {
    try {
      window.localStorage.setItem(
        CHAT_ORIGINAL_NICKNAME_STORAGE_KEY,
        this.sanitizeNickname(this.originalNickname),
      );
      window.localStorage.removeItem(CHAT_LEGACY_PREFERRED_NICKNAME_STORAGE_KEY);
      window.localStorage.removeItem(CHAT_LEGACY_NICKNAME_STORAGE_KEY);
      this.nicknameStorageError = '';
    } catch {
      this.nicknameStorageError = '닉네임을 브라우저에 저장하지 못했습니다. 새로고침하면 이름이 바뀔 수 있습니다.';
    }
  },

  receiveMessage(rawMessage) {
    let payload;
    try {
      payload = JSON.parse(rawMessage);
    } catch {
      this.errorMessage = '서버 응답을 읽을 수 없습니다.';
      return;
    }

    if (this.isPresenceMessage(payload)) return;

    if (payload.type === 'welcome') {
      const sessionNickname = this.sanitizeNickname(payload.sessionNickname || payload.nickname);
      if (!sessionNickname) {
        this.errorMessage = '서버에서 유효한 닉네임을 받지 못했습니다.';
        return;
      }
      const pendingOriginalNickname = this.pendingOriginalNickname;
      const originalNickname = this.sanitizeNickname(payload.originalNickname) || this.originalNickname;
      this.sessionNickname = sessionNickname;
      this.originalNickname = originalNickname;
      this.nicknameInput = pendingOriginalNickname || originalNickname;
      this.saveOriginalNickname();
      if (pendingOriginalNickname) {
        try {
          this.socket.send(JSON.stringify({ type: 'rename', originalNickname: pendingOriginalNickname }));
        } catch {
          this.pendingOriginalNickname = '';
          this.nicknameInput = originalNickname;
          this.errorMessage = '닉네임을 변경하지 못했습니다. 연결 상태를 확인하세요.';
        }
        return;
      }
      return;
    }

    if (payload.type === 'renamed') {
      const sessionNickname = this.sanitizeNickname(payload.sessionNickname || payload.nickname);
      if (!sessionNickname) {
        this.errorMessage = '서버에서 유효한 닉네임을 받지 못했습니다.';
        return;
      }
      const originalNickname = this.sanitizeNickname(payload.originalNickname)
        || this.pendingOriginalNickname
        || this.originalNickname;
      this.pendingOriginalNickname = '';
      this.sessionNickname = sessionNickname;
      this.originalNickname = originalNickname;
      this.nicknameInput = originalNickname;
      this.saveOriginalNickname();
      this.isRenameOpen = false;
      this.statusMessage = `닉네임을 ${sessionNickname}(으)로 변경했습니다.`;
      return;
    }

    if (payload.type === 'history') {
      const history = Array.isArray(payload.messages) ? payload.messages.slice(-5) : [];
      this.messages = history.map((entry) => ({
        id: this.nextMessageId++,
        type: 'message',
        sessionNickname: this.sanitizeNickname(entry.sessionNickname || entry.nickname),
        text: String(entry.text || ''),
        time: this.formatTime(entry.time),
      }));
      this.scrollToBottom();
      return;
    }

    if (payload.type === 'error') {
      this.errorMessage = payload.message;
      if (this.pendingOriginalNickname) {
        this.pendingOriginalNickname = '';
        this.nicknameInput = this.originalNickname;
      }
      return;
    }

    if (payload.type === 'message' || payload.type === 'system') {
      this.messages.push({
        id: this.nextMessageId++,
        type: payload.type,
        event: payload.event,
        sessionNickname: this.sanitizeNickname(payload.sessionNickname || payload.nickname),
        text: payload.text,
        time: this.formatTime(payload.time),
      });
      this.scrollToBottom();
    }
  },

  isPresenceMessage(payload) {
    return payload.event === 'presence'
      || (payload.type === 'system' && ['채팅에 참여했습니다.', '채팅에서 나갔습니다.'].includes(payload.text));
  },

  openNicknameEditor() {
    this.nicknameInput = this.originalNickname;
    this.errorMessage = '';
    this.isRenameOpen = true;
    this.$nextTick(() => this.$refs.nicknameField?.focus());
  },

  changeNickname() {
    const sanitizedInput = this.sanitizeNickname(this.nicknameInput);
    const originalNickname = sanitizedInput
      ? sanitizedInput
      : this.makeGuestName();
    this.nicknameInput = originalNickname;
    this.errorMessage = '';

    if (this.connectionStatus === 'connecting' && this.socket) {
      this.pendingOriginalNickname = originalNickname;
      this.nicknameInput = originalNickname;
      this.isRenameOpen = false;
      return;
    }

    if (this.connectionStatus !== 'connected' || !this.socket) {
      this.originalNickname = originalNickname;
      this.sessionNickname = originalNickname;
      this.saveOriginalNickname();
      this.isRenameOpen = false;
      return;
    }

    this.pendingOriginalNickname = originalNickname;
    try {
      this.socket.send(JSON.stringify({
        type: 'rename',
        originalNickname,
        nickname: originalNickname,
      }));
    } catch {
      this.pendingOriginalNickname = '';
      this.nicknameInput = this.originalNickname;
      this.errorMessage = '닉네임을 변경하지 못했습니다. 연결 상태를 확인하세요.';
    }
  },

  cancelNicknameChange() {
    this.pendingOriginalNickname = '';
    this.nicknameInput = this.originalNickname;
    this.errorMessage = '';
    this.isRenameOpen = false;
  },

  formatTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  },

  linkifyMessage(text) {
    return linkifyChatMessage(text);
  },

  submitMessage() {
    const text = this.message.trim();
    if (!text || this.connectionStatus !== 'connected' || !this.socket) return;

    if (Array.from(text).length > this.maxMessageLength) {
      this.errorMessage = `메시지는 ${this.maxMessageLength}자까지 보낼 수 있습니다.`;
      return;
    }

    try {
      this.socket.send(JSON.stringify({ type: 'message', text }));
      this.message = '';
      this.errorMessage = '';
    } catch {
      this.errorMessage = '메시지를 보내지 못했습니다. 연결 상태를 확인하세요.';
    }
  },

  toggleFullscreen() {
    this.isFullscreen = !this.isFullscreen;
    document.body.classList.toggle('overflow-hidden', this.isFullscreen);
  },

  exitFullscreen() {
    if (!this.isFullscreen) return;
    this.isFullscreen = false;
    document.body.classList.remove('overflow-hidden');
  },

  scrollToBottom() {
    this.$nextTick(() => {
      if (this.$refs.container) this.$refs.container.scrollTop = this.$refs.container.scrollHeight;
    });
  },

  focusInput() {
    this.$nextTick(() => this.$refs.messageInput?.focus());
  },

  destroy() {
    this.isDestroyed = true;
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    if (this.socket) this.socket.close(1000, 'Page closed');
  },
}));

function initPostToc() {
  const tocLinks = Array.from(document.querySelectorAll('[data-toc-link]'));
  if (!tocLinks.length) return;

  const sections = tocLinks
    .map((link) => document.getElementById(link.dataset.target))
    .filter(Boolean);

  if (!sections.length) return;

  const activeOffset = 112;
  let ticking = false;

  const setActive = (id) => {
    tocLinks.forEach((link) => {
      link.classList.toggle('toc-active', link.dataset.target === id);
    });
  };

  const sectionTop = (section) => section.getBoundingClientRect().top + window.scrollY;

  const updateActive = () => {
    const scrollPosition = window.scrollY + activeOffset;
    let activeSection = sections[0];

    for (const section of sections) {
      if (sectionTop(section) <= scrollPosition) {
        activeSection = section;
      } else {
        break;
      }
    }

    setActive(activeSection.id);
    ticking = false;
  };

  const requestUpdate = () => {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(updateActive);
  };

  tocLinks.forEach((link) => {
    link.addEventListener('click', (event) => {
      const section = document.getElementById(link.dataset.target);
      if (!section) return;

      event.preventDefault();
      setActive(section.id);
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      window.history.pushState(null, '', `#${section.id}`);
    });
  });

  window.addEventListener('scroll', requestUpdate, { passive: true });
  window.addEventListener('resize', requestUpdate);
  updateActive();
}

function initPageShare() {
  const shareButton = document.querySelector('[data-share-page]');
  if (!shareButton) return;

  shareButton.addEventListener('click', async () => {
    const shareData = {
      title: document.title,
      url: window.location.href,
    };

    try {
      if (navigator.share) {
        await navigator.share(shareData);
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareData.url);
        shareButton.textContent = 'Copied_URL.sh';
        window.setTimeout(() => {
          shareButton.textContent = 'Share_Log.sh';
        }, 1600);
      }
    } catch (_error) {
      // Ignore cancelled native share dialogs.
    }
  });
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.opacity = '0';
  document.body.append(textarea);
  textarea.select();

  try {
    document.execCommand('copy');
  } finally {
    textarea.remove();
  }
}

function initCodeBlockCopy() {
  const codeBlocks = document.querySelectorAll('.nerdy-prose pre');
  if (!codeBlocks.length) return;

  codeBlocks.forEach((pre) => {
    if (pre.closest('.nerdy-code-block')) return;

    const wrapper = document.createElement('div');
    wrapper.className = 'nerdy-code-block';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'nerdy-code-copy-button';
    button.textContent = 'Copy';
    button.setAttribute('aria-label', 'Copy code to clipboard');

    pre.before(wrapper);
    wrapper.append(pre, button);

    button.addEventListener('click', async () => {
      try {
        const code = pre.querySelector('code')?.textContent ?? pre.textContent;
        await copyTextToClipboard(code.trimEnd());
        button.textContent = 'Copied';
        button.classList.add('nerdy-code-copy-button--copied');
      } catch (_error) {
        button.textContent = 'Failed';
      }

      window.setTimeout(() => {
        button.textContent = 'Copy';
        button.classList.remove('nerdy-code-copy-button--copied');
      }, 1600);
    });
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initPostToc();
  initPageShare();
  initCodeBlockCopy();
});

Alpine.start();
