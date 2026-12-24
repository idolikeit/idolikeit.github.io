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

test("uses a six-digit suffix for duplicate non-guest nicknames", () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ nickname: "Alice" });
  const room = new ChatRoom({ getWebSockets: () => [activeSocket] });
  const nickname = room.getUniqueNickname("Alice");

  assert.match(nickname, /^Alice-\d{6}$/u);
});

test("rerolls a duplicate guest ID instead of appending a suffix", () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ nickname: "guest-157474" });
  const room = new ChatRoom({ getWebSockets: () => [activeSocket] });
  const nickname = room.getUniqueNickname("guest-157474");

  assert.match(nickname, /^guest-\d{6}$/u);
  assert.notEqual(nickname, "guest-157474");
});

test("replaces every legacy numeric suffix on a guest ID with a new six-digit ID", async () => {
  installWorkerGlobals();
  const sockets = [];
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

    assert.match(newSocket.attachment.nickname, /^guest-\d{6}$/u);
    assert.notEqual(newSocket.attachment.nickname, "guest-223284");
    assert.equal(newSocket.attachment.preferredNickname, newSocket.attachment.nickname);
  }
});

test("rerolls a legacy guest ID when its unsuffixed ID is occupied", async () => {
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

  assert.match(newSocket.attachment.nickname, /^guest-\d{6}$/u);
  assert.notEqual(newSocket.attachment.nickname, "guest-223284");
  assert.equal(newSocket.attachment.preferredNickname, newSocket.attachment.nickname);
});

test("removes a temporary suffix when the preferred nickname becomes available", () => {
  installWorkerGlobals();
  const room = new ChatRoom({ getWebSockets: () => [] });

  assert.equal(room.getUniqueNickname("Alice", [], "Alice-123456"), "Alice");
});

test("reuses a temporary suffix while the preferred nickname remains occupied", () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ nickname: "Alice" });
  const room = new ChatRoom({ getWebSockets: () => [activeSocket] });

  assert.equal(room.getUniqueNickname("Alice", [], "Alice-123456"), "Alice-123456");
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

test("persists a new random ID when a guest ID is already in use", async () => {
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

  assert.match(newSocket.attachment.nickname, /^guest-\d{6}$/u);
  assert.notEqual(newSocket.attachment.nickname, "guest-157474");
  assert.equal(newSocket.attachment.preferredNickname, newSocket.attachment.nickname);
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

test("reconnects the same client with a fresh ID for a legacy suffixed guest nickname", async () => {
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
  const nickname = newSocket.attachment.nickname;

  assert.equal(response.status, 101);
  assert.equal(oldSocket.closeCode, 4001);
  assert.match(nickname, /^guest-\d{6}$/u);
  assert.notEqual(nickname, previousNickname);
  assert.equal(newSocket.attachment.preferredNickname, nickname);
  assert.equal(newSocket.attachment.clientId, clientId);
  assert.deepEqual(JSON.parse(newSocket.sent[0]), {
    type: "welcome",
    nickname,
    preferredNickname: nickname,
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
