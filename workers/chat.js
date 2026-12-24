const ALLOWED_ORIGINS = new Set([
  "https://idolikeit.github.io",
  "http://localhost:1313",
  "http://127.0.0.1:1313",
]);

const MAX_CONNECTIONS = 100;
const MAX_MESSAGE_LENGTH = 400;
const MAX_NICKNAME_LENGTH = 24;
const MAX_RECENT_MESSAGES = 5;
const MESSAGE_INTERVAL_MS = 700;
const RECENT_MESSAGES_KEY = "recent-messages";
const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/u;
const PROFANITY_PATTERNS = [
  /씨발/iu,
  /시발(?!점)/iu,
  /ㅅㅂ/iu,
  /좆/iu,
  /존나/iu,
  /개새끼/iu,
  /fuck/iu,
  /shit/iu,
  /bitch/iu,
  /asshole/iu,
];

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function sanitizeNickname(value) {
  return Array.from(
    String(value || "")
      .replace(/[\u0000-\u001f\u007f]/gu, "")
      .trim(),
  )
    .slice(0, MAX_NICKNAME_LENGTH)
    .join("");
}

function sanitizeId(value) {
  const id = String(value || "").trim().toLowerCase();
  return /^[a-f\d]{32}$/u.test(id) ? id : "";
}

function makeSixDigitId() {
  return Math.floor(Math.random() * 1000000).toString().padStart(6, "0");
}

function makeGuestName() {
  return `guest-${makeSixDigitId()}`;
}

function containsProfanity(value) {
  const normalized = String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}\p{Cf}]/gu, "");
  return PROFANITY_PATTERNS.some((pattern) => pattern.test(normalized));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname !== "/api/chat") {
      return new Response("Not found", { status: 404 });
    }

    if (request.method !== "GET" || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return jsonResponse({ error: "WebSocket upgrade required." }, 426);
    }

    const origin = request.headers.get("Origin");
    if (!origin || (!ALLOWED_ORIGINS.has(origin) && !LOCAL_ORIGIN.test(origin))) {
      return jsonResponse({ error: "This origin is not allowed." }, 403);
    }

    const roomId = env.CHAT_ROOM.idFromName("public");
    return env.CHAT_ROOM.get(roomId).fetch(request);
  },
};

export class ChatRoom {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const clientId = sanitizeId(url.searchParams.get("clientId"));
    const sessionId = sanitizeId(url.searchParams.get("sessionId"));
    const hasAnotherSession = (sockets) => Boolean(sessionId && sockets.some((socket) => {
      if (socket.readyState !== WebSocket.OPEN) return false;
      const attachment = socket.deserializeAttachment();
      return attachment?.clientId === clientId && attachment.sessionId !== sessionId;
    }));

    if (hasAnotherSession(this.ctx.getWebSockets())) {
      return this.rejectDuplicateSession(clientId, sessionId);
    }

    let recentMessages;
    try {
      const savedMessages = await this.ctx.storage.get(RECENT_MESSAGES_KEY);
      recentMessages = Array.isArray(savedMessages)
        ? savedMessages
          .filter((entry) => entry && typeof entry.text === "string" && !containsProfanity(entry.text))
          .slice(-MAX_RECENT_MESSAGES)
        : [];
    } catch (error) {
      console.error("Could not load recent chat messages.", error);
      return jsonResponse({ error: "Recent chat messages are unavailable." }, 503);
    }

    const sockets = this.ctx.getWebSockets();
    const sameClientSockets = clientId
      ? sockets.filter((socket) => socket.readyState === WebSocket.OPEN
        && socket.deserializeAttachment()?.clientId === clientId)
      : [];
    if (hasAnotherSession(sockets)) {
      return this.rejectDuplicateSession(clientId, sessionId);
    }

    const sameSessionSockets = sessionId
      ? sameClientSockets.filter((socket) => socket.deserializeAttachment()?.sessionId === sessionId)
      : sameClientSockets;
    if (sockets.length - sameSessionSockets.length >= MAX_CONNECTIONS) {
      return jsonResponse({ error: "The chat is full. Try again later." }, 503);
    }

    const originalNickname = sanitizeNickname(
      url.searchParams.get("originalNickname") ?? url.searchParams.get("name"),
    ) || makeGuestName();
    const sessionNickname = this.assignSessionNickname(originalNickname, sameSessionSockets);

    for (const socket of sameSessionSockets) {
      socket.close(4001, "Replaced by a newer connection.");
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    server.serializeAttachment({
      sessionNickname,
      originalNickname,
      clientId,
      sessionId,
      lastMessageAt: 0,
    });
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ type: "welcome", sessionNickname, originalNickname }));
    server.send(JSON.stringify({ type: "history", messages: recentMessages }));

    return new Response(null, { status: 101, webSocket: client });
  }

  rejectDuplicateSession(clientId, sessionId) {
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    server.serializeAttachment({ clientId, sessionId, rejected: true });
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ type: "error", message: "이미 접속 중입니다." }));
    server.close(4001, "This browser session is already connected.");

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, message) {
    if (typeof message !== "string") {
      this.sendError(socket, "텍스트 메시지만 보낼 수 있습니다.");
      return;
    }

    let payload;
    try {
      payload = JSON.parse(message);
    } catch {
      this.sendError(socket, "메시지 형식이 올바르지 않습니다.");
      return;
    }

    if (payload?.type === "rename") {
      this.renameSocket(socket, payload.originalNickname ?? payload.nickname);
      return;
    }

    if (payload?.type !== "message") {
      this.sendError(socket, "지원하지 않는 메시지 형식입니다.");
      return;
    }

    const text = String(payload.text || "")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, "")
      .replace(/\s+/gu, " ")
      .trim();

    if (!text) {
      this.sendError(socket, "빈 메시지는 보낼 수 없습니다.");
      return;
    }

    if (Array.from(text).length > MAX_MESSAGE_LENGTH) {
      this.sendError(socket, `메시지는 ${MAX_MESSAGE_LENGTH}자까지 보낼 수 있습니다.`);
      return;
    }

    const attachment = socket.deserializeAttachment();
    const now = Date.now();
    if (now - attachment.lastMessageAt < MESSAGE_INTERVAL_MS) {
      this.sendError(socket, "메시지를 너무 빠르게 보내고 있습니다.");
      return;
    }

    attachment.lastMessageAt = now;
    socket.serializeAttachment(attachment);
    if (containsProfanity(text)) {
      this.sendError(socket, "욕설이 포함된 메시지는 전송되지 않습니다.");
      return;
    }

    const chatMessage = {
      type: "message",
      sessionNickname: attachment.sessionNickname,
      text,
      time: new Date(now).toISOString(),
    };

    try {
      await this.ctx.storage.transaction(async (transaction) => {
        const savedMessages = await transaction.get(RECENT_MESSAGES_KEY);
        const recentMessages = Array.isArray(savedMessages)
          ? savedMessages.filter((entry) => entry && typeof entry.text === "string" && !containsProfanity(entry.text))
          : [];
        await transaction.put(
          RECENT_MESSAGES_KEY,
          [...recentMessages, chatMessage].slice(-MAX_RECENT_MESSAGES),
        );
      });
    } catch (error) {
      console.error("Could not save recent chat message.", error);
      this.sendError(socket, "메시지를 기록하지 못해 전송하지 않았습니다. 다시 시도하세요.");
      return;
    }

    this.broadcast(chatMessage);
  }

  renameSocket(socket, requestedName) {
    const originalNickname = sanitizeNickname(requestedName) || makeGuestName();
    const attachment = socket.deserializeAttachment();
    const now = Date.now();
    if (now - (attachment.lastNicknameChangeAt || 0) < 1000) {
      this.sendError(socket, "닉네임은 잠시 후 다시 변경할 수 있습니다.");
      return;
    }

    const sessionNickname = this.assignSessionNickname(originalNickname, socket);
    const previousNickname = attachment.sessionNickname;
    attachment.sessionNickname = sessionNickname;
    attachment.originalNickname = originalNickname;
    attachment.lastNicknameChangeAt = now;
    socket.serializeAttachment(attachment);
    socket.send(JSON.stringify({ type: "renamed", sessionNickname, originalNickname }));
    this.broadcast({
      type: "system",
      sessionNickname,
      text: `닉네임을 ${previousNickname}에서 변경했습니다.`,
      time: new Date(now).toISOString(),
    }, socket);
  }

  assignSessionNickname(originalNickname, excludedSockets = []) {
    const excluded = new Set(Array.isArray(excludedSockets) ? excludedSockets : [excludedSockets]);
    const activeNames = new Set();
    for (const socket of this.ctx.getWebSockets()) {
      if (excluded.has(socket) || socket.readyState !== WebSocket.OPEN) continue;
      const attachment = socket.deserializeAttachment();
      const nickname = attachment?.sessionNickname ?? attachment?.nickname;
      if (nickname) activeNames.add(nickname.toLowerCase());
    }

    if (!activeNames.has(originalNickname.toLowerCase())) return originalNickname;

    const prefix = Array.from(originalNickname)
      .slice(0, MAX_NICKNAME_LENGTH - 7)
      .join("");
    let sessionNickname;
    do {
      sessionNickname = `${prefix}-${makeSixDigitId()}`;
    } while (activeNames.has(sessionNickname.toLowerCase()));
    return sessionNickname;
  }

  sendError(socket, message) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "error", message }));
    }
  }

  broadcast(payload, excludedSocket = null) {
    const message = JSON.stringify(payload);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === excludedSocket || socket.readyState !== WebSocket.OPEN) continue;

      try {
        socket.send(message);
      } catch {
        socket.close(1011, "Message delivery failed.");
      }
    }
  }
}
