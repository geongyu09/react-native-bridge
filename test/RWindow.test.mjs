import assert from "node:assert/strict";
import { test } from "node:test";

import NativeRWindow from "../src/native/core/RWindow.ts";
import WebRWindow from "../src/web/core/RWindow.ts";

// 웹과 네이티브 구현이 같은 동작을 하도록 같은 테스트를 양쪽에 실행한다.
for (const [side, RWindow] of [
  ["web", WebRWindow],
  ["native", NativeRWindow],
]) {
  test(`[${side}] popCallbacksById는 등록된 콜백을 등록한 순서대로 돌려준다`, () => {
    const rWindow = new RWindow();
    const first = () => {};
    const second = () => {};
    rWindow.addListener("id", first);
    rWindow.addListener("id", second);

    assert.deepEqual(rWindow.popCallbacksById("id"), [first, second]);
  });

  test(`[${side}] popCallbacksById는 꺼낸 콜백을 버퍼에서 지운다`, () => {
    const rWindow = new RWindow();
    for (let i = 0; i < 1000; i++) rWindow.addListener(`id${i}`, () => {});
    for (let i = 0; i < 1000; i++) rWindow.popCallbacksById(`id${i}`);

    assert.equal(rWindow.callbackBuffer.size, 0);
    assert.equal(rWindow.getListeners("id0"), undefined);
  });

  test(`[${side}] 같은 id로 다시 꺼내면 콜백이 또 실행되지 않는다`, () => {
    const rWindow = new RWindow();
    let calls = 0;
    rWindow.addListener("id", () => calls++);

    rWindow.popCallbacksById("id").forEach((callback) => callback());
    rWindow.popCallbacksById("id").forEach((callback) => callback());

    assert.equal(calls, 1);
  });

  test(`[${side}] clear는 콜백 버퍼도 비운다`, () => {
    const rWindow = new RWindow();
    rWindow.addListener("id", () => {});

    rWindow.clear();

    assert.equal(rWindow.getListeners("id"), undefined);
  });
}
