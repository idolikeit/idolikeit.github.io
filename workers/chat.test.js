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

test("increments an existing numeric suffix instead of appending another suffix", () => {
  installWorkerGlobals();
  const activeSocket = new MockSocket({ nickname: "guest-157474-2" });
  const room = new ChatRoom({ getWebSockets: () => [activeSocket] });

  assert.equal(room.getUniqueNickname("guest-157474-2"), "guest-157474-3");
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

test("reconnects the same client with its current nickname and replaces its old socket", async () => {
  installWorkerGlobals();
  const clientId = "a".repeat(32);
  const nickname = "guest-157474-2";
  const legacyNickname = "guest-157474-2-2-2";
  const oldSocket = new MockSocket({ clientId, nickname, lastMessageAt: 0 });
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
  assert.equal(newSocket.attachment.nickname, nickname);
  assert.equal(newSocket.attachment.clientId, clientId);
  assert.deepEqual(JSON.parse(newSocket.sent[0]), { type: "welcome", nickname });
  assert.equal(otherSocket.sent.length, 0);
});
