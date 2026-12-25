import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ChatRoom } from "./chat.js";

class MockSocket {
  constructor(attachment = {}) {
    this.attachment = attachment;
    this.readyState = 1;
    this.sent = [];
  }

  deserializeAttachment() {
    return this.attachment ? { ...this.attachment } : null;
  }

  serializeAttachment(attachment) {
    this.attachment = { ...attachment };
  }

  send(message) {
    this.sent.push(message);
  }

  close(code, reason) {
    this.readyState = 3;
    this.closeCode = code;
    this.closeReason = reason;
  }
}

class MockResponse {
  constructor(body, options) {
    this.body = body;
    this.status = options.status;
    this.webSocket = options.webSocket;
  }
}

const originalGlobals = {
  Response: globalThis.Response,
  WebSocket: globalThis.WebSocket,
  WebSocketPair: globalThis.WebSocketPair,
};

function installWorkerGlobals() {
  globalThis.Response = MockResponse;
  globalThis.WebSocket = { OPEN: 1 };
  globalThis.WebSocketPair = class {
    constructor() {
      return [new MockSocket(), new MockSocket()];
    }
  };
}

afterEach(() => {
  globalThis.Response = originalGlobals.Response;
  globalThis.WebSocket = originalGlobals.WebSocket;
  globalThis.WebSocketPair = originalGlobals.WebSocketPair;
});

test("pads duplicate nickname suffixes to six digits", () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ sessionNickname: "Alice" });
  const room = new ChatRoom({ getWebSockets: () => [activeSocket] });
  const originalRandom = Math.random;
  let sessionNickname;
  try {
    Math.random = () => 0.048291;
    sessionNickname = room.assignSessionNickname("Alice");
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(sessionNickname, "Alice-048291");
});

test("uses a six-digit suffix when a guest nickname is duplicated", () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ sessionNickname: "guest-157474" });
  const room = new ChatRoom({ getWebSockets: () => [activeSocket] });
  const sessionNickname = room.assignSessionNickname("guest-157474");

  assert.match(sessionNickname, /^guest-157474-\d{6}$/u);
});

test("preserves a user's original nickname even when it ends in six digits", async () => {
  installWorkerGlobals();
  const sockets = [];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  await room.fetch(new Request(
    `https://chat.example/api/chat?originalNickname=user-123456&clientId=${"a".repeat(32)}&sessionId=${"b".repeat(32)}`,
  ));
  const newSocket = sockets.at(-1);

  assert.equal(newSocket.attachment.sessionNickname, "user-123456");
  assert.equal(newSocket.attachment.originalNickname, "user-123456");
});

test("uses the original nickname when it is available", () => {
  installWorkerGlobals();
  const room = new ChatRoom({ getWebSockets: () => [] });

  assert.equal(room.assignSessionNickname("Alice"), "Alice");
});

test("generates a new suffix rather than reusing a previous suffix", () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ sessionNickname: "Alice" });
  const room = new ChatRoom({ getWebSockets: () => [activeSocket] });
  const originalRandom = Math.random;
  let sessionNickname;
  try {
    Math.random = () => 0.654321;
    sessionNickname = room.assignSessionNickname("Alice");
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(sessionNickname, "Alice-654321");
});

test("regenerates the suffix if that suffixed nickname is already active", () => {
  installWorkerGlobals();
  const activeSockets = [
    new MockSocket({ sessionNickname: "Alice" }),
    new MockSocket({ sessionNickname: "Alice-000001" }),
  ];
  const room = new ChatRoom({ getWebSockets: () => activeSockets });
  const originalRandom = Math.random;
  const values = [0.000001, 0.048291];
  let sessionNickname;
  try {
    Math.random = () => values.shift();
    sessionNickname = room.assignSessionNickname("Alice");
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(sessionNickname, "Alice-048291");
});

test("assigns unique nicknames across three joins and restores the base after disconnect", async () => {
  installWorkerGlobals();
  const sockets = [];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });
  const originalRandom = Math.random;
  const values = [0.111111, 0.222222, 0.222222, 0.333333];
  const join = async (clientId, sessionId) => {
    await room.fetch(new Request(
      `https://chat.example/api/chat?originalNickname=user&clientId=${clientId}&sessionId=${sessionId}`,
    ));
    return sockets.at(-1);
  };

  try {
    Math.random = () => values.shift();
    const first = await join("a".repeat(32), "1".repeat(32));
    const second = await join("b".repeat(32), "2".repeat(32));
    const third = await join("c".repeat(32), "3".repeat(32));
    const fourth = await join("d".repeat(32), "4".repeat(32));

    assert.equal(first.attachment.sessionNickname, "user");
    assert.match(second.attachment.sessionNickname, /^user-\d{6}$/u);
    assert.match(third.attachment.sessionNickname, /^user-\d{6}$/u);
    assert.equal(fourth.attachment.sessionNickname, "user-333333");
    assert.deepEqual(
      [first, second, third, fourth].map((socket) => socket.attachment.sessionNickname),
      ["user", "user-111111", "user-222222", "user-333333"],
    );
    assert.ok([first, second, third, fourth].every(
      (socket) => socket.attachment.originalNickname === "user",
    ));

    first.close(1000, "Disconnected");
    const rejoined = await join("a".repeat(32), "1".repeat(32));
    assert.equal(rejoined.attachment.sessionNickname, "user");
    assert.equal(rejoined.attachment.originalNickname, "user");
  } finally {
    Math.random = originalRandom;
  }
});

test("assigns distinct nicknames when duplicate users join concurrently", async () => {
  installWorkerGlobals();
  const sockets = [];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });
  const originalRandom = Math.random;
  try {
    Math.random = () => 0.123456;
    await Promise.all(["a", "b"].map((clientId) => room.fetch(new Request(
      `https://chat.example/api/chat?originalNickname=user&clientId=${clientId.repeat(32)}&sessionId=${clientId.toUpperCase().repeat(32)}`,
    ))));
  } finally {
    Math.random = originalRandom;
  }

  const nicknames = sockets.map((socket) => socket.attachment.sessionNickname);
  assert.equal(new Set(nicknames).size, 2);
  assert.equal(nicknames.filter((nickname) => nickname === "user").length, 1);
  assert.match(nicknames.find((nickname) => nickname !== "user"), /^user-\d{6}$/u);
  assert.ok(sockets.every((socket) => socket.attachment.originalNickname === "user"));
});

test("keeps a normal nickname's collision suffix temporary", async () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ clientId: "b".repeat(32), sessionNickname: "Alice" });
  const sockets = [activeSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  await room.fetch(new Request(
    `https://chat.example/api/chat?originalNickname=Alice&clientId=${"a".repeat(32)}&sessionId=${"c".repeat(32)}`,
  ));
  const newSocket = sockets.at(-1);
  const welcome = JSON.parse(newSocket.sent[0]);

  assert.match(newSocket.attachment.sessionNickname, /^Alice-\d{6}$/u);
  assert.equal(newSocket.attachment.originalNickname, "Alice");
  assert.equal(welcome.originalNickname, "Alice");
});

test("keeps the original guest nickname while assigning a temporary session name", async () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ clientId: "b".repeat(32), sessionNickname: "guest-157474" });
  const sockets = [activeSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  await room.fetch(new Request(
    `https://chat.example/api/chat?originalNickname=guest-157474&clientId=${"a".repeat(32)}&sessionId=${"c".repeat(32)}`,
  ));
  const newSocket = sockets.at(-1);

  assert.match(newSocket.attachment.sessionNickname, /^guest-157474-\d{6}$/u);
  assert.equal(newSocket.attachment.originalNickname, "guest-157474");
});

test("renaming updates original and session nicknames separately", () => {
  installWorkerGlobals();
  const observerSocket = new MockSocket({ sessionNickname: "user" });
  const userSocket = new MockSocket({
    sessionNickname: "old-name",
    originalNickname: "old-name",
    lastNicknameChangeAt: 0,
  });
  const room = new ChatRoom({ getWebSockets: () => [observerSocket, userSocket] });
  const originalRandom = Math.random;
  try {
    Math.random = () => 0.048291;
    room.renameSocket(userSocket, "user");
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(userSocket.attachment.originalNickname, "user");
  assert.equal(userSocket.attachment.sessionNickname, "user-048291");
  assert.deepEqual(JSON.parse(userSocket.sent[0]), {
    type: "renamed",
    sessionNickname: "user-048291",
    originalNickname: "user",
  });
  assert.equal(JSON.parse(observerSocket.sent[0]).sessionNickname, "user-048291");
});

test("renaming from a guest to a normal Korean nickname keeps the normal name", () => {
  installWorkerGlobals();
  const userSocket = new MockSocket({
    sessionNickname: "guest-123456",
    originalNickname: "guest-123456",
    lastNicknameChangeAt: 0,
  });
  const room = new ChatRoom({ getWebSockets: () => [userSocket] });

  room.renameSocket(userSocket, "개발자");

  assert.equal(userSocket.attachment.originalNickname, "개발자");
  assert.equal(userSocket.attachment.sessionNickname, "개발자");
  assert.deepEqual(JSON.parse(userSocket.sent[0]), {
    type: "renamed",
    sessionNickname: "개발자",
    originalNickname: "개발자",
  });
});

test("chat messages use the assigned session nickname", async () => {
  installWorkerGlobals();
  let storedMessages;
  const socket = new MockSocket({
    sessionNickname: "user-048291",
    originalNickname: "user",
    lastMessageAt: 0,
  });
  const room = new ChatRoom({
    getWebSockets: () => [socket],
    storage: {
      transaction: async (callback) => callback({
        get: async () => [],
        put: async (_key, messages) => { storedMessages = messages; },
      }),
    },
  });

  await room.webSocketMessage(socket, JSON.stringify({ type: "message", text: "hello" }));

  const broadcastMessage = JSON.parse(socket.sent[0]);
  assert.equal(broadcastMessage.sessionNickname, "user-048291");
  assert.equal("nickname" in broadcastMessage, false);
  assert.equal(storedMessages[0].sessionNickname, "user-048291");
});

test("does not broadcast a join notice to existing clients", async () => {
  installWorkerGlobals();
  const observerSocket = new MockSocket({ clientId: "b".repeat(32), sessionNickname: "guest-200000" });
  const sockets = [observerSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  const response = await room.fetch(new Request(
    `https://chat.example/api/chat?originalNickname=guest-157474&clientId=${"a".repeat(32)}&sessionId=${"c".repeat(32)}`,
  ));

  assert.equal(response.status, 101);
  assert.equal(observerSocket.sent.length, 0);
});

test("same-tab reconnection sends the original nickname without accumulating a suffix", async () => {
  installWorkerGlobals();
  const clientId = "a".repeat(32);
  const sessionId = "b".repeat(32);
  const oldSocket = new MockSocket({
    clientId,
    sessionId,
    sessionNickname: "user-123456",
    originalNickname: "user",
    lastMessageAt: 0,
  });
  const sockets = [oldSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  const response = await room.fetch(new Request(
    `https://chat.example/api/chat?originalNickname=user&clientId=${clientId}&sessionId=${sessionId}`,
  ));
  const newSocket = sockets.at(-1);
  assert.equal(response.status, 101);
  assert.equal(oldSocket.closeCode, 4001);
  assert.equal(newSocket.attachment.sessionNickname, "user");
  assert.equal(newSocket.attachment.originalNickname, "user");
  assert.equal(newSocket.attachment.clientId, clientId);
  assert.equal(newSocket.attachment.sessionId, sessionId);
  assert.deepEqual(JSON.parse(newSocket.sent[0]), {
    type: "welcome",
    sessionNickname: "user",
    originalNickname: "user",
  });
});

test("rejects a second browser tab with the same client id and reports it is already connected", async () => {
  installWorkerGlobals();
  const clientId = "a".repeat(32);
  const firstSessionId = "b".repeat(32);
  const secondSessionId = "c".repeat(32);
  const activeSocket = new MockSocket({
    clientId,
    sessionId: firstSessionId,
    sessionNickname: "user",
    originalNickname: "user",
    lastMessageAt: 0,
  });
  const sockets = [activeSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  const response = await room.fetch(new Request(
    `https://chat.example/api/chat?originalNickname=user&clientId=${clientId}&sessionId=${secondSessionId}`,
  ));
  const rejectedSocket = sockets.at(-1);

  assert.equal(response.status, 101);
  assert.equal(activeSocket.readyState, 1);
  assert.equal(rejectedSocket.closeCode, 4001);
  assert.equal(JSON.parse(rejectedSocket.sent[0]).message, "이미 접속 중입니다.");
});

test("rejects a simultaneous second tab after the first request registers", async () => {
  installWorkerGlobals();
  const sockets = [];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });
  const clientId = "a".repeat(32);
  const requests = ["b", "c"].map((sessionId) => room.fetch(new Request(
    `https://chat.example/api/chat?originalNickname=user&clientId=${clientId}&sessionId=${sessionId.repeat(32)}`,
  )));

  await Promise.all(requests);

  const activeSockets = sockets.filter((socket) => socket.readyState === WebSocket.OPEN);
  const rejectedSockets = sockets.filter((socket) => socket.closeCode === 4001);
  assert.equal(activeSockets.length, 1);
  assert.equal(activeSockets[0].attachment.sessionNickname, "user");
  assert.equal(activeSockets[0].attachment.originalNickname, "user");
  assert.equal(rejectedSockets.length, 1);
  assert.equal(JSON.parse(rejectedSockets[0].sent[0]).message, "이미 접속 중입니다.");
});
