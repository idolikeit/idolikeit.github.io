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
  const activeSocket = new MockSocket({ nickname: "Alice" });
  const room = new ChatRoom({ getWebSockets: () => [activeSocket] });
  const originalRandom = Math.random;
  let nickname;
  try {
    Math.random = () => 0.048291;
    nickname = room.getUniqueNickname("Alice");
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(nickname, "Alice-048291");
});

test("uses a six-digit suffix when a guest nickname is duplicated", () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ nickname: "guest-157474" });
  const room = new ChatRoom({ getWebSockets: () => [activeSocket] });
  const nickname = room.getUniqueNickname("guest-157474");

  assert.match(nickname, /^guest-157474-\d{6}$/u);
});

test("replaces legacy sequential guest suffixes with a random six-digit suffix", async () => {
  installWorkerGlobals();
  const sockets = [new MockSocket({ clientId: "d".repeat(32), nickname: "guest-223284" })];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  for (const [index, suffix] of ["-2", "-3", "-4"].entries()) {
    const clientId = ["a", "b", "c"][index].repeat(32);
    await room.fetch(new Request(
      `https://chat.example/api/chat?name=guest-223284${suffix}&clientId=${clientId}`,
    ));
    const newSocket = sockets.at(-1);

    assert.match(newSocket.attachment.nickname, /^guest-223284-\d{6}$/u);
    assert.equal(newSocket.attachment.preferredNickname, "guest-223284");
  }
});

test("adds a six-digit suffix to a legacy guest ID when its base is occupied", async () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ clientId: "b".repeat(32), nickname: "guest-223284" });
  const sockets = [activeSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  await room.fetch(new Request(
    `https://chat.example/api/chat?name=guest-223284-4&clientId=${"a".repeat(32)}`,
  ));
  const newSocket = sockets.at(-1);

  assert.match(newSocket.attachment.nickname, /^guest-223284-\d{6}$/u);
  assert.equal(newSocket.attachment.preferredNickname, "guest-223284");
});

test("uses the original nickname when it is available", () => {
  installWorkerGlobals();
  const room = new ChatRoom({ getWebSockets: () => [] });

  assert.equal(room.getUniqueNickname("Alice"), "Alice");
});

test("generates a new suffix rather than reusing a previous suffix", () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ nickname: "Alice" });
  const room = new ChatRoom({ getWebSockets: () => [activeSocket] });
  const originalRandom = Math.random;
  let nickname;
  try {
    Math.random = () => 0.654321;
    nickname = room.getUniqueNickname("Alice");
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(nickname, "Alice-654321");
});

test("regenerates the suffix if that suffixed nickname is already active", () => {
  installWorkerGlobals();
  const activeSockets = [
    new MockSocket({ nickname: "Alice" }),
    new MockSocket({ nickname: "Alice-000001" }),
  ];
  const room = new ChatRoom({ getWebSockets: () => activeSockets });
  const originalRandom = Math.random;
  const values = [0.000001, 0.048291];
  let nickname;
  try {
    Math.random = () => values.shift();
    nickname = room.getUniqueNickname("Alice");
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(nickname, "Alice-048291");
});

test("removes an old sequential suffix before assigning a random suffix", async () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ clientId: "b".repeat(32), nickname: "천재임" });
  const sockets = [activeSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  await room.fetch(new Request(
    `https://chat.example/api/chat?name=${encodeURIComponent("천재임-2")}&clientId=${"a".repeat(32)}`,
  ));
  const newSocket = sockets.at(-1);

  assert.match(newSocket.attachment.nickname, /^천재임-\d{6}$/u);
  assert.equal(newSocket.attachment.preferredNickname, "천재임");
});

test("keeps a normal nickname's collision suffix temporary", async () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ clientId: "b".repeat(32), nickname: "Alice" });
  const sockets = [activeSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  await room.fetch(new Request(
    `https://chat.example/api/chat?name=Alice&clientId=${"a".repeat(32)}`,
  ));
  const newSocket = sockets.at(-1);
  const welcome = JSON.parse(newSocket.sent[0]);

  assert.match(newSocket.attachment.nickname, /^Alice-\d{6}$/u);
  assert.equal(newSocket.attachment.preferredNickname, "Alice");
  assert.equal(welcome.preferredNickname, "Alice");
});

test("keeps the original guest nickname in preference while assigning a temporary suffix", async () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ clientId: "b".repeat(32), nickname: "guest-157474" });
  const sockets = [activeSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  await room.fetch(new Request(
    `https://chat.example/api/chat?name=guest-157474&clientId=${"a".repeat(32)}`,
  ));
  const newSocket = sockets.at(-1);

  assert.match(newSocket.attachment.nickname, /^guest-157474-\d{6}$/u);
  assert.equal(newSocket.attachment.preferredNickname, "guest-157474");
});

test("does not broadcast a join notice to existing clients", async () => {
  installWorkerGlobals();
  const observerSocket = new MockSocket({ clientId: "b".repeat(32), nickname: "guest-200000" });
  const sockets = [observerSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  const response = await room.fetch(new Request(
    `https://chat.example/api/chat?name=guest-157474&clientId=${"a".repeat(32)}`,
  ));

  assert.equal(response.status, 101);
  assert.equal(observerSocket.sent.length, 0);
});

test("restores the original guest nickname after removing legacy suffixes", async () => {
  installWorkerGlobals();
  const clientId = "a".repeat(32);
  const previousNickname = "guest-157474";
  const oldNickname = "guest-157474-2";
  const legacyNickname = "guest-157474-2-2-2";
  const oldSocket = new MockSocket({ clientId, nickname: oldNickname, lastMessageAt: 0 });
  const otherSocket = new MockSocket({ clientId: "b".repeat(32), nickname: "guest-200000" });
  const sockets = [oldSocket, otherSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  const response = await room.fetch(new Request(
    `https://chat.example/api/chat?name=${legacyNickname}&clientId=${clientId}`,
  ));
  const newSocket = sockets.at(-1);
  assert.equal(response.status, 101);
  assert.equal(oldSocket.closeCode, 4001);
  assert.equal(newSocket.attachment.nickname, previousNickname);
  assert.equal(newSocket.attachment.preferredNickname, previousNickname);
  assert.equal(newSocket.attachment.clientId, clientId);
  assert.deepEqual(JSON.parse(newSocket.sent[0]), {
    type: "welcome",
    nickname: previousNickname,
    preferredNickname: previousNickname,
  });
  assert.equal(otherSocket.sent.length, 0);
});

test("reconnect drops a temporary suffix when the preferred nickname is free", async () => {
  installWorkerGlobals();
  const clientId = "a".repeat(32);
  const oldSocket = new MockSocket({
    clientId,
    nickname: "Alice-123456",
    preferredNickname: "Alice",
    lastMessageAt: 0,
  });
  const sockets = [oldSocket];
  const room = new ChatRoom({
    getWebSockets: () => sockets,
    acceptWebSocket: (socket) => sockets.push(socket),
    storage: { get: async () => [] },
  });

  await room.fetch(new Request(`https://chat.example/api/chat?name=Alice&clientId=${clientId}`));
  const newSocket = sockets.at(-1);

  assert.equal(newSocket.attachment.nickname, "Alice");
  assert.equal(newSocket.attachment.preferredNickname, "Alice");
});
