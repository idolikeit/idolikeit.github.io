import Alpine from 'alpinejs';

window.Alpine = Alpine;

const THEME_STORAGE_KEY = 'theme';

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
  nicknameInput: '',
  nickname: '',
  message: '',
  messages: [],
  errorMessage: '',
  connectionStatus: 'disconnected',
  statusMessage: '',
  socket: null,
  nextMessageId: 0,
  isFullscreen: false,
  maxMessageLength: 400,

  init() {
    const hostname = window.location.hostname;
    const isLocal = hostname === 'localhost'
      || hostname === '127.0.0.1'
      || hostname.endsWith('.localhost');
    this.endpoint = config.endpoint || (isLocal ? 'ws://127.0.0.1:8787/api/chat' : '');
    this.connectionStatus = this.endpoint ? 'disconnected' : 'unconfigured';
    this.statusMessage = this.endpoint
      ? '닉네임을 입력하거나 비워 두고 참여하세요.'
      : '채팅 서버 주소가 아직 설정되지 않았습니다.';
  },

  join() {
    if (!this.endpoint || this.connectionStatus === 'connecting' || this.socket) return;

    this.connectionStatus = 'connecting';
    this.statusMessage = '채팅 서버에 연결하고 있습니다...';
    this.errorMessage = '';
    this.messages = [];

    let socket;
    try {
      const url = new URL(this.endpoint);
      url.searchParams.set('name', this.nicknameInput.trim());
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
    socket.addEventListener('close', () => {
      this.socket = null;
      if (this.connectionStatus !== 'error') {
        this.connectionStatus = 'disconnected';
        this.statusMessage = '연결이 종료되었습니다. 다시 참여할 수 있습니다.';
      }
    });
  },

  receiveMessage(rawMessage) {
    let payload;
    try {
      payload = JSON.parse(rawMessage);
    } catch {
      this.errorMessage = '서버 응답을 읽을 수 없습니다.';
      return;
    }

    if (payload.type === 'welcome') {
      this.nickname = payload.nickname;
      return;
    }

    if (payload.type === 'error') {
      this.errorMessage = payload.message;
      return;
    }

    if (payload.type === 'message' || payload.type === 'system') {
      this.messages.push({
        id: this.nextMessageId++,
        type: payload.type,
        nickname: payload.nickname,
        text: payload.text,
        time: this.formatTime(payload.time),
      });
      this.scrollToBottom();
    }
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

  leave() {
    if (!this.socket) return;
    this.statusMessage = '채팅에서 나가는 중입니다...';
    this.socket.close(1000, 'Participant left');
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
