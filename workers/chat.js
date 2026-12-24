const ALLOWED_ORIGINS = new Set([
  "https://idolikeit.github.io",
  "http://localhost:1313",
  "http://127.0.0.1:1313",
]);

const MAX_CONNECTIONS = 100;
const MAX_MESSAGE_LENGTH = 400;
const MAX_NICKNAME_LENGTH = 24;
const MESSAGE_INTERVAL_MS = 700;
const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/u;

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

function makeGuestName() {
  const value = new Uint32Array(1);
  crypto.getRandomValues(value);
  return `guest-${(value[0] % 900000) + 100000}`;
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
    const sockets = this.ctx.getWebSockets();
    if (sockets.length >= MAX_CONNECTIONS) {
      return jsonResponse({ error: "The chat is full. Try again later." }, 503);
    }

    const requestedName = sanitizeNickname(new URL(request.url).searchParams.get("name"));
    const nickname = requestedName || makeGuestName();
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    server.serializeAttachment({ nickname, lastMessageAt: 0 });
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ type: "welcome", nickname }));
    this.broadcast({
      type: "system",
      nickname,
      text: "채팅에 참여했습니다.",
      time: new Date().toISOString(),
    }, server);

    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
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
      this.renameSocket(socket, payload.nickname);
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
    this.broadcast({
      type: "message",
      nickname: attachment.nickname,
      text,
      time: new Date(now).toISOString(),
    });
  }

  renameSocket(socket, requestedName) {
    const nickname = sanitizeNickname(requestedName) || makeGuestName();
    const attachment = socket.deserializeAttachment();
    const now = Date.now();
    if (now - (attachment.lastNicknameChangeAt || 0) < 1000) {
      this.sendError(socket, "닉네임은 잠시 후 다시 변경할 수 있습니다.");
      return;
    }

    const previousNickname = attachment.nickname;
    attachment.nickname = nickname;
    attachment.lastNicknameChangeAt = now;
    socket.serializeAttachment(attachment);
    socket.send(JSON.stringify({ type: "renamed", nickname }));
    this.broadcast({
      type: "system",
      nickname,
      text: `닉네임을 ${previousNickname}에서 변경했습니다.`,
      time: new Date(now).toISOString(),
    }, socket);
  }

  webSocketClose(socket) {
    const attachment = socket.deserializeAttachment();
    if (!attachment?.nickname) return;

    this.broadcast({
      type: "system",
      nickname: attachment.nickname,
      text: "채팅에서 나갔습니다.",
      time: new Date().toISOString(),
    }, socket);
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
