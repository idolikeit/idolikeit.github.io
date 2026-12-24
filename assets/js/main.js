import Alpine from 'alpinejs';

window.Alpine = Alpine;

const THEME_STORAGE_KEY = 'theme';
const CHAT_LEGACY_NICKNAME_STORAGE_KEY = 'nerdy-chat:nickname';
const CHAT_PREFERRED_NICKNAME_STORAGE_KEY = 'nerdy-chat:preferred-nickname';
const CHAT_CLIENT_ID_STORAGE_KEY = 'nerdy-chat:client-id';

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
  preferredNickname: '',
  nicknameInput: '',
  nickname: '',
  nicknameStorageError: '',
  message: '',
  messages: [],
  errorMessage: '',
  connectionStatus: 'disconnected',
  statusMessage: '',
  socket: null,
  nextMessageId: 0,
  reconnectTimer: null,
  pendingNickname: '',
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
    const savedNickname = this.readSavedNickname();
    this.preferredNickname = savedNickname || this.makeGuestName();
    this.nickname = this.preferredNickname;
    this.nicknameInput = this.preferredNickname;
    if (!savedNickname) this.saveNickname(this.preferredNickname);
    this.clientId = this.readClientId();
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
      url.searchParams.set('name', this.preferredNickname);
      url.searchParams.set('clientId', this.clientId);
      socket = new WebSocket(url);
    } catch {
      this.connectionStatus = 'error';
      this.statusMessage = '채팅 서버 주소를 확인할 수 없습니다.';
      return;
    }

    this.socket = socket;
    socket.addEventListener('open', () => {
      this.connectionStatus = 'connected';
      this.statusMessage = '연결되었습니다. 메시지를 입력하세요.';
      this.focusInput();
    });
    socket.addEventListener('message', (event) => this.receiveMessage(event.data));
    socket.addEventListener('error', () => {
      this.connectionStatus = 'error';
      this.statusMessage = '채팅 서버에 연결할 수 없습니다.';
    });
    socket.addEventListener('close', (event) => {
      this.socket = null;
      if (this.pendingNickname) this.nicknameInput = this.preferredNickname;
      this.pendingNickname = '';
      if (event.code === 4001) {
        this.connectionStatus = 'disconnected';
        this.statusMessage = '다른 탭에서 채팅에 연결되어 현재 탭의 연결이 종료되었습니다.';
        return;
      }
      this.connectionStatus = 'disconnected';
      this.statusMessage = '연결이 끊겼습니다. 다시 연결하고 있습니다...';
      if (!this.isDestroyed) {
        this.reconnectTimer = window.setTimeout(() => this.join(), 3000);
      }
    });
  },

  makeGuestName(excludedName = '') {
    let nickname;
    do {
      const value = new Uint32Array(1);
      window.crypto.getRandomValues(value);
      nickname = `guest-${(value[0] % 900000) + 100000}`;
    } while (nickname === excludedName);
    return nickname;
  },

  readClientId() {
    try {
      const savedClientId = window.localStorage.getItem(CHAT_CLIENT_ID_STORAGE_KEY);
      if (/^[a-f\d]{32}$/iu.test(savedClientId || '')) return savedClientId.toLowerCase();

      const value = new Uint8Array(16);
      window.crypto.getRandomValues(value);
      const clientId = Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('');
      window.localStorage.setItem(CHAT_CLIENT_ID_STORAGE_KEY, clientId);
      return clientId;
    } catch {
      const value = new Uint8Array(16);
      window.crypto.getRandomValues(value);
      return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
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

  normalizePreferredNickname(value) {
    const nickname = this.sanitizeNickname(value);
    const legacyGuestNickname = nickname.match(/^(guest-\d{6})(?:-\d+)+$/u);
    return legacyGuestNickname ? this.makeGuestName(legacyGuestNickname[1]) : nickname;
  },

  readSavedNickname() {
    try {
      const savedNickname = window.localStorage.getItem(CHAT_PREFERRED_NICKNAME_STORAGE_KEY);
      if (savedNickname) {
        const preferredNickname = this.normalizePreferredNickname(savedNickname);
        if (preferredNickname !== savedNickname) {
          window.localStorage.setItem(CHAT_PREFERRED_NICKNAME_STORAGE_KEY, preferredNickname);
        }
        return preferredNickname;
      }

      const legacyNickname = this.sanitizeNickname(
        window.localStorage.getItem(CHAT_LEGACY_NICKNAME_STORAGE_KEY),
      );
      const legacyGuestNickname = legacyNickname.match(/^(guest-\d{6})(?:-\d+)+$/u);
      const preferredNickname = legacyGuestNickname
        ? this.makeGuestName(legacyGuestNickname[1])
        : legacyNickname.replace(/(?:-\d+)+$/u, '');
      if (preferredNickname) {
        window.localStorage.setItem(CHAT_PREFERRED_NICKNAME_STORAGE_KEY, preferredNickname);
        window.localStorage.removeItem(CHAT_LEGACY_NICKNAME_STORAGE_KEY);
      }
      return preferredNickname;
    } catch {
      this.nicknameStorageError = '저장된 닉네임을 읽을 수 없습니다. 이번 방문에는 새 이름을 사용합니다.';
      return '';
    }
  },

  saveNickname(nickname) {
    try {
      window.localStorage.setItem(CHAT_PREFERRED_NICKNAME_STORAGE_KEY, nickname);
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
      const nickname = this.sanitizeNickname(payload.nickname);
      if (!nickname) {
        this.errorMessage = '서버에서 유효한 닉네임을 받지 못했습니다.';
        return;
      }
      const pendingNickname = this.pendingNickname;
      const preferredNickname = this.normalizePreferredNickname(payload.preferredNickname)
        || this.preferredNickname
        || nickname;
      this.nickname = nickname;
      this.preferredNickname = preferredNickname;
      this.nicknameInput = pendingNickname || preferredNickname;
      this.saveNickname(preferredNickname);
      if (pendingNickname) {
        try {
          this.socket.send(JSON.stringify({ type: 'rename', nickname: pendingNickname }));
        } catch {
          this.pendingNickname = '';
          this.nicknameInput = preferredNickname;
          this.errorMessage = '닉네임을 변경하지 못했습니다. 연결 상태를 확인하세요.';
        }
        return;
      }
      return;
    }

    if (payload.type === 'renamed') {
      const nickname = this.sanitizeNickname(payload.nickname);
      if (!nickname) {
        this.errorMessage = '서버에서 유효한 닉네임을 받지 못했습니다.';
        return;
      }
      const preferredNickname = this.normalizePreferredNickname(payload.preferredNickname)
        || this.pendingNickname
        || this.preferredNickname
        || nickname;
      this.pendingNickname = '';
      this.nickname = nickname;
      this.preferredNickname = preferredNickname;
      this.nicknameInput = this.preferredNickname;
      this.saveNickname(this.preferredNickname);
      this.isRenameOpen = false;
      this.statusMessage = `닉네임을 ${nickname}(으)로 변경했습니다.`;
      return;
    }

    if (payload.type === 'history') {
      const history = Array.isArray(payload.messages) ? payload.messages.slice(-5) : [];
      this.messages = history.map((entry) => ({
        id: this.nextMessageId++,
        type: 'message',
        nickname: this.sanitizeNickname(entry.nickname),
        text: String(entry.text || ''),
        time: this.formatTime(entry.time),
      }));
      this.scrollToBottom();
      return;
    }

    if (payload.type === 'error') {
      this.errorMessage = payload.message;
      if (this.pendingNickname) {
        this.pendingNickname = '';
        this.nicknameInput = this.preferredNickname;
      }
      return;
    }

    if (payload.type === 'message' || payload.type === 'system') {
      this.messages.push({
        id: this.nextMessageId++,
        type: payload.type,
        event: payload.event,
        nickname: payload.nickname,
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
    this.nicknameInput = this.preferredNickname;
    this.errorMessage = '';
    this.isRenameOpen = true;
    this.$nextTick(() => this.$refs.nicknameField?.focus());
  },

  changeNickname() {
    const nickname = this.normalizePreferredNickname(this.nicknameInput) || this.makeGuestName();
    this.nicknameInput = nickname;
    this.errorMessage = '';

    if (this.connectionStatus === 'connecting' && this.socket) {
      this.pendingNickname = nickname;
      this.nicknameInput = nickname;
      this.isRenameOpen = false;
      return;
    }

    if (this.connectionStatus !== 'connected' || !this.socket) {
      this.preferredNickname = nickname;
      this.nickname = nickname;
      this.saveNickname(nickname);
      this.isRenameOpen = false;
      return;
    }

    this.pendingNickname = nickname;
    try {
      this.socket.send(JSON.stringify({ type: 'rename', nickname }));
    } catch {
      this.pendingNickname = '';
      this.nicknameInput = this.preferredNickname;
      this.errorMessage = '닉네임을 변경하지 못했습니다. 연결 상태를 확인하세요.';
    }
  },

  cancelNicknameChange() {
    this.pendingNickname = '';
    this.nicknameInput = this.preferredNickname;
    this.errorMessage = '';
    this.isRenameOpen = false;
  },

  formatTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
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
