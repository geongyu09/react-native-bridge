import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

import { BridgeConnection } from "../src/shared/BridgeConnection.ts";

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  mock.method(console, "warn", () => {});
  mock.method(console, "error", () => {});
});

// mock.timers.tick은 타이머 콜백 안에서 새로 건 타이머를 같은 호출에서 실행하지 않으므로 나눠서 진행한다.
const advance = (ms, step = 100) => {
  for (let elapsed = 0; elapsed < ms; elapsed += step)
    mock.timers.tick(Math.min(step, ms - elapsed));
};

// 핸들러의 Promise 체인이 끝날 때까지 기다린다.
const flush = () => new Promise((resolve) => setImmediate(resolve));

/**
 * 웹과 앱 연결을 서로 이어 붙인다. post는 상대의 receive를 동기로 호출한다.
 * drop.web(packet)이 true면 웹이 보낸 해당 메시지를 버린다 (drop.native도 같다).
 */
function pair(drop = {}) {
  const wire = [];
  const events = [];
  const link = (from, getPeer) => ({
    post: (raw) => {
      const packet = JSON.parse(raw);
      wire.push({ from, ...packet });
      if (!drop[from]?.(packet)) getPeer().receive(raw);
      return true;
    },
  });
  const record = (side) => (event) => events.push({ side, ...event });

  const native = new BridgeConnection("native", link("native", () => web), record("native"));
  let web = new BridgeConnection("web", link("web", () => native), record("web"));

  return {
    native,
    get web() {
      return web;
    },
    wire,
    events,
    drop,
    /** 웹 페이지가 다시 로드된 상황: 새 웹 연결이 같은 앱 연결에 붙는다 */
    reloadWeb() {
      web = new BridgeConnection("web", link("web", () => native), record("web"));
      return web;
    },
  };
}

function connected(drop) {
  const p = pair(drop);
  p.web.connect();
  return p;
}

const isRequest = (packet) =>
  packet.ack === null && packet.flag.syn === 0 && !packet.flag.ack;
const isReceipt = (packet) => packet.flag.ack === 1;
const isResponse = (packet) =>
  packet.ack !== null && packet.flag.syn === 0 && !packet.flag.ack && "body" in packet;

test("핸드셰이크가 끝나면 양쪽이 open이 되고 서로를 v2로 인식한다", () => {
  const { web, native } = connected();

  assert.equal(web.isOpen(), true);
  assert.equal(native.isOpen(), true);
  assert.equal(web.snapshot().peerVersion, 2);
  assert.equal(native.snapshot().peerVersion, 2);
});

test("요청에 응답이 오면 콜백이 한 번 실행되고 대기 항목이 모두 해제된다", async () => {
  const { web, native } = connected();
  native.onRequest((body) => ({ echo: body }));
  const responses = [];

  web.request("hi", { onResponse: (packet) => responses.push(packet.body) });
  await flush();

  assert.deepEqual(responses, [{ echo: "hi" }]);
  assert.equal(web.snapshot().pending.length, 0);
  assert.equal(native.snapshot().pending.length, 0);
});

test("1000개의 요청을 주고받아도 대기 항목이 쌓이지 않는다", async () => {
  const { web, native } = connected();
  native.onRequest((body) => body);
  let count = 0;

  for (let i = 0; i < 1000; i++)
    web.request(i, { onResponse: () => (count += 1) });
  await flush();

  assert.equal(count, 1000);
  assert.equal(web.snapshot().pending.length, 0);
  assert.equal(native.snapshot().pending.length, 0);
});

test("앱에서 웹으로 보내는 요청도 같은 방식으로 동작한다", async () => {
  const { web, native } = connected();
  web.onRequest(() => "from-web");
  const responses = [];

  native.request("ping", { onResponse: (packet) => responses.push(packet.body) });
  await flush();

  assert.deepEqual(responses, ["from-web"]);
});

test("요청이 사라지면 1초 간격으로 재전송하고, 핸들러는 한 번만 실행된다", async () => {
  let lost = 2;
  const p = connected({ web: (packet) => isRequest(packet) && lost-- > 0 });
  let handled = 0;
  p.native.onRequest(() => (handled += 1));
  const responses = [];

  p.web.request("x", { onResponse: (packet) => responses.push(packet.body) });
  assert.equal(handled, 0);
  mock.timers.tick(1000);
  assert.equal(handled, 0);
  mock.timers.tick(1000);
  await flush();

  assert.equal(handled, 1);
  assert.deepEqual(responses, [1]);
  assert.equal(p.wire.filter((m) => m.from === "web" && isRequest(m)).length, 3);
  assert.equal(p.events.filter((e) => e.type === "retransmit").length, 2);
});

test("수신 확인이 사라져 요청이 중복 도착해도 핸들러는 한 번만 실행된다", async () => {
  let lost = 2;
  const p = connected({
    // 응답도 막아야 요청이 수신 확인만으로 전달 완료 처리되는지 볼 수 있다.
    native: (packet) => (isReceipt(packet) && lost-- > 0) || isResponse(packet),
  });
  let handled = 0;
  p.native.onRequest(() => (handled += 1));

  p.web.request("x", { onResponse: () => {} });
  mock.timers.tick(1000);
  mock.timers.tick(1000);
  await flush();

  assert.equal(handled, 1);
  assert.equal(p.events.filter((e) => e.type === "duplicate").length, 2);
  assert.equal(p.web.snapshot().pending[0].delivered, true);
});

test("3번 보내도 수신 확인이 없으면 3초에 DELIVERY_FAILED로 끝나고 해제된다", () => {
  const p = connected({ web: isRequest });
  const errors = [];

  p.web.request("x", { onError: (error) => errors.push(error.code) });
  advance(2900);
  assert.deepEqual(errors, []);
  advance(100);

  assert.deepEqual(errors, ["DELIVERY_FAILED"]);
  assert.equal(p.web.snapshot().pending.length, 0);
  assert.equal(p.wire.filter((m) => m.from === "web" && isRequest(m)).length, 3);
});

test("응답 기한이 지나면 RESPONSE_TIMEOUT으로 끝나고, 늦게 온 응답은 버린다", async () => {
  const { web, native, events } = connected();
  let finish;
  native.onRequest(() => new Promise((resolve) => (finish = resolve)));
  const results = [];

  web.request(
    "slow",
    {
      onResponse: () => results.push("response"),
      onError: (error) => results.push(error.code),
    },
    { timeout: 5000 },
  );
  await flush();
  mock.timers.tick(5000);
  assert.deepEqual(results, ["RESPONSE_TIMEOUT"]);
  assert.equal(web.snapshot().pending.length, 0);

  finish("done");
  await flush();

  assert.deepEqual(results, ["RESPONSE_TIMEOUT"]);
  assert.equal(events.filter((e) => e.side === "web" && e.type === "late").length, 1);
});

test("기한 안에 응답이 오면 기한 타이머가 해제되어 에러가 발생하지 않는다", async () => {
  const { web, native } = connected();
  native.onRequest(() => "ok");
  const results = [];

  web.request(
    "x",
    {
      onResponse: () => results.push("response"),
      onError: (error) => results.push(error.code),
    },
    { timeout: 5000 },
  );
  await flush();
  mock.timers.tick(10000);

  assert.deepEqual(results, ["response"]);
});

test("핸들러가 예외를 던지거나 reject하면 HANDLER_ERROR가 바로 전달된다", async () => {
  const { web, native } = connected();
  const errors = [];
  const onError = (error) => errors.push([error.code, error.message]);

  native.onRequest(() => {
    throw new Error("동기 실패");
  });
  web.request("a", { onError });
  await flush();

  native.onRequest(() => Promise.reject(new Error("비동기 실패")));
  web.request("b", { onError });
  await flush();

  assert.deepEqual(errors, [
    ["HANDLER_ERROR", "동기 실패"],
    ["HANDLER_ERROR", "비동기 실패"],
  ]);
  assert.equal(web.snapshot().pending.length, 0);
});

test("핸들러가 등록되지 않은 상대에게 보낸 요청은 HANDLER_ERROR로 끝난다", async () => {
  const { web } = connected();
  const errors = [];

  web.request("x", { onError: (error) => errors.push(error.code) });
  await flush();

  assert.deepEqual(errors, ["HANDLER_ERROR"]);
});

test("연결 전에 보낸 요청은 전송하지 않고 NOT_CONNECTED로 끝난다", () => {
  const { web, wire } = pair();
  const errors = [];

  web.request("x", { onError: (error) => errors.push(error.code) });

  assert.deepEqual(errors, ["NOT_CONNECTED"]);
  assert.equal(wire.length, 0);
});

test("close하면 대기 중인 요청이 CONNECTION_CLOSED로 끝나고, 이전 연결의 핸들러 응답은 보내지 않는다", async () => {
  const { web, native, wire } = connected();
  let finish;
  native.onRequest(() => new Promise((resolve) => (finish = resolve)));
  web.onRequest(() => new Promise(() => {}));
  const errors = [];

  web.request("to-native");
  native.request("to-web", { onError: (error) => errors.push(error.code) });
  await flush();
  native.close("unmount");

  assert.deepEqual(errors, ["CONNECTION_CLOSED"]);
  assert.equal(native.snapshot().state, "closed");
  assert.equal(native.snapshot().pending.length, 0);

  const sentBefore = wire.filter((m) => m.from === "native").length;
  finish("late");
  await flush();
  assert.equal(wire.filter((m) => m.from === "native").length, sentBefore);
});

test("최종 ACK가 사라져도 웹의 첫 요청을 받으면 앱이 open이 된다", async () => {
  const p = pair({
    web: (packet) => packet.ack !== null && packet.flag.syn === 0 && !packet.flag.ack && !("body" in packet),
  });
  p.native.onRequest(() => "ok");
  p.web.connect();
  assert.equal(p.web.isOpen(), true);
  assert.equal(p.native.snapshot().state, "handshaking");

  const responses = [];
  p.web.request("x", { onResponse: (packet) => responses.push(packet.body) });
  await flush();

  assert.equal(p.native.isOpen(), true);
  assert.deepEqual(responses, ["ok"]);
});

test("SYN-ACK가 사라지면 같은 _id의 SYN을 다시 보내고, 앱은 같은 SYN-ACK로 답한다", () => {
  let lost = 1;
  const p = pair({ native: (packet) => packet.flag.syn === 1 && lost-- > 0 });

  p.web.connect();
  assert.equal(p.web.snapshot().state, "handshaking");
  mock.timers.tick(1000);

  assert.equal(p.web.isOpen(), true);
  assert.equal(p.native.isOpen(), true);
  const syns = p.wire.filter((m) => m.from === "web" && m.flag.syn === 1);
  const synAcks = p.wire.filter((m) => m.from === "native" && m.flag.syn === 1);
  assert.equal(syns.length, 2);
  assert.equal(syns[0]._id, syns[1]._id);
  assert.equal(synAcks[0]._id, synAcks[1]._id);
});

test("핸드셰이크가 최대 횟수만큼 실패하면 onError가 한 번 호출되고 closed가 된다", () => {
  const p = pair({ web: () => true });
  const errors = [];
  const onError = (error) => errors.push(error.message);

  p.web.connect({ interval: 500, maxRetry: 3, onError });
  p.web.connect({ onError }); // 다른 훅이 같은 콜백으로 다시 호출해도 한 번만 알린다
  advance(1500);

  assert.equal(errors.length, 1);
  assert.match(errors[0], /3회 시도/);
  assert.equal(p.web.snapshot().state, "closed");
  assert.equal(p.wire.filter((m) => m.flag.syn === 1).length, 3);
});

test("connect가 반환한 함수로 해제한 onError는 핸드셰이크가 실패해도 호출되지 않는다", () => {
  const p = pair({ web: () => true });
  const called = [];

  const forget = p.web.connect({ onError: () => called.push("unmounted") });
  p.web.connect({ onError: () => called.push("mounted") });
  forget();
  advance(3000);

  assert.deepEqual(called, ["mounted"]);
});

test("연결된 뒤 connect를 다시 호출해도 SYN을 보내지 않는다", () => {
  const p = connected();
  const before = p.wire.length;

  p.web.connect();

  assert.equal(p.wire.length, before);
});

test("웹 페이지가 다시 로드되면 앱은 대기 중인 요청을 정리하고 새 핸드셰이크를 한다", async () => {
  const p = connected();
  p.web.onRequest(() => new Promise(() => {}));
  const errors = [];
  p.native.request("x", { onError: (error) => errors.push(error.code) });
  await flush();

  const reloaded = p.reloadWeb();
  reloaded.onRequest(() => "new-page");
  reloaded.connect();

  assert.deepEqual(errors, ["CONNECTION_CLOSED"]);
  assert.equal(p.native.isOpen(), true);
  assert.equal(reloaded.isOpen(), true);

  const responses = [];
  p.native.request("y", { onResponse: (packet) => responses.push(packet.body) });
  await flush();
  assert.deepEqual(responses, ["new-page"]);
});

test("중복 기록은 보관 시간이 지나면 정리된다", async () => {
  const { web, native } = connected();
  native.onRequest(() => "ok");

  for (let i = 0; i < 100; i++) web.request(i);
  await flush();
  assert.equal(native.snapshot().seenSize, 100);

  mock.timers.tick(10000);
  web.request("after");
  await flush();

  assert.equal(native.snapshot().seenSize, 1);
});

// ---------------------------------------------------------------- 구버전(v1) 호환

/** v0.2.1 앱의 동작: v 없는 SYN-ACK로 답하고, 요청에는 body를 그대로 돌려준다 */
function legacyNative(web, wire) {
  let ready = false;
  let id = 0;
  const send = (packet) => web().receive(JSON.stringify({ _id: `n${id++}`, ...packet }));
  return {
    post: (raw) => {
      const packet = JSON.parse(raw);
      wire.push(packet);
      if (!ready && packet.flag.syn === 1 && packet.ack === null)
        send({ ack: packet._id, flag: { syn: 1 } });
      else if (packet.ack !== null && !packet.body) ready = true;
      else if (ready && packet.body) send({ ack: packet._id, flag: { syn: 0 }, body: packet.body });
      return true;
    },
  };
}

test("새 웹과 구버전 앱: 수신 확인을 보내지 않고, 응답이 없어도 재전송하지 않는다", async () => {
  const wire = [];
  const web = new BridgeConnection("web", legacyNative(() => web, wire));
  web.connect();
  assert.equal(web.isOpen(), true);
  assert.equal(web.snapshot().peerVersion, 1);

  const responses = [];
  web.request({ type: "echo" }, { onResponse: (packet) => responses.push(packet.body) });
  await flush();
  mock.timers.tick(10000);

  assert.deepEqual(responses, [{ type: "echo" }]);
  assert.equal(wire.filter((m) => m.flag.ack === 1).length, 0);
  assert.equal(wire.filter((m) => m.body).length, 1);
  assert.equal(web.snapshot().pending.length, 0);
});

test("구버전 웹과 새 앱: 수신 확인과 에러 응답을 보내지 않는다", async () => {
  const sent = [];
  const native = new BridgeConnection("native", {
    post: (raw) => sent.push(JSON.parse(raw)) > 0,
  });
  native.onRequest((body) => {
    if (body === "fail") throw new Error("실패");
    return "ok";
  });

  // 구버전 웹의 핸드셰이크: v 없는 SYN, body 없는 최종 ACK
  native.receive(JSON.stringify({ _id: "w1", ack: null, flag: { syn: 1 } }));
  native.receive(JSON.stringify({ _id: "w2", ack: sent[0]._id, flag: { syn: 0 } }));
  assert.equal(native.isOpen(), true);
  assert.equal(native.snapshot().peerVersion, 1);

  native.receive(JSON.stringify({ _id: "w3", ack: null, flag: { syn: 0 }, body: "hi" }));
  native.receive(JSON.stringify({ _id: "w4", ack: null, flag: { syn: 0 }, body: "fail" }));
  await flush();
  mock.timers.tick(10000);

  const afterHandshake = sent.slice(1);
  assert.deepEqual(
    afterHandshake.map(({ ack, body }) => ({ ack, body })),
    [{ ack: "w3", body: "ok" }],
  );
  assert.equal(native.snapshot().pending.length, 0);
});

test("구버전 웹의 다른 훅이 연결된 뒤에 보낸 SYN에도 SYN-ACK로 답하고 연결을 유지한다", () => {
  const sent = [];
  const native = new BridgeConnection("native", {
    post: (raw) => sent.push(JSON.parse(raw)) > 0,
  });
  native.receive(JSON.stringify({ _id: "w1", ack: null, flag: { syn: 1 } }));
  native.receive(JSON.stringify({ _id: "w2", ack: sent[0]._id, flag: { syn: 0 } }));

  native.receive(JSON.stringify({ _id: "w3", ack: null, flag: { syn: 1 } }));

  assert.equal(native.isOpen(), true);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].ack, "w3");
  assert.equal(sent[1].flag.syn, 1);
});

test("브리지 형식이 아닌 메시지는 무시한다", () => {
  const { native, events } = connected();
  const before = events.length;

  native.receive("not json");
  native.receive(JSON.stringify({ source: "react-devtools" }));
  native.receive(null);
  native.receive({ _id: "x", ack: 1, flag: { syn: 0 } });

  assert.deepEqual(
    events.slice(before).map((e) => e.type),
    ["drop:malformed"],
  );
});
