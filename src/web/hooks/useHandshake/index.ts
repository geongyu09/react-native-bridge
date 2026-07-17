"use client";

import { useEffect, useRef, useState } from "react";

import BRIDGE from "../../constants";
import getBridge from "../../core";

export interface UseHandshakeOptions {
  /** 핸드셰이크 재시도 간격(ms). 기본값 BRIDGE.TIMEOUT(1000) */
  handshakeInterval?: number;
  /** 핸드셰이크 최대 시도 횟수. 이 횟수만큼 실패하면 재시도를 멈추고 onHandshakeError를 호출한다. 기본값 BRIDGE.HANDSHAKE_MAX_RETRY(3) */
  maxHandshakeRetry?: number;
  /** 최대 시도 횟수를 모두 소진해도 핸드셰이크가 완료되지 않으면 호출되는 콜백 */
  onHandshakeError?: (error: Error) => void;
}

/**
 * 웹뷰 3-way Handshake를 시작하고, 완료될 때까지 일정 간격으로 재시도한다.
 *
 * - 마운트되면 SYN을 보내고 SYN-ACK을 기다린다.
 * - `handshakeInterval`(기본 1초) 안에 SYN-ACK을 받지 못하면 다시 SYN을 보낸다.
 * - `maxHandshakeRetry`(기본 3회)만큼 시도해도 실패하면 재시도를 멈추고 `onHandshakeError`를 호출한다.
 * - SYN-ACK을 받아 완료되면(`isReady=true`) 재시도 타이머를 정리한다.
 */
const useHandshake = ({
  handshakeInterval = BRIDGE.TIMEOUT,
  maxHandshakeRetry = BRIDGE.HANDSHAKE_MAX_RETRY,
  onHandshakeError,
}: UseHandshakeOptions = {}) => {
  const Bridge = getBridge();
  const [isReady, setIsReady] = useState(false);

  // 타이머/콜백 내부에서 최신 값을 참조하기 위한 ref들
  const isReadyRef = useRef(false);
  const attemptRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onHandshakeErrorRef = useRef(onHandshakeError);
  onHandshakeErrorRef.current = onHandshakeError;

  useEffect(() => {
    attemptRef.current = 0;

    const clearTimer = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const sendSyn = () => {
      Bridge.createMessage({
        syn: BRIDGE.SET,
        ack: null,
      }).send((message) => {
        // 완료된 뒤 뒤늦게 도착한 SYN-ACK(이전 재시도의 응답 등)은 무시한다.
        if (isReadyRef.current) return;

        const {
          _id,
          ack,
          flag: { syn },
        } = message;

        if (syn !== BRIDGE.SET)
          throw new Error(
            "웹뷰 핸드쉐이크 메시지의 syn 값이 올바르지 않습니다. syn 값은 1이어야 합니다.",
          );
        if (ack === null)
          throw new Error(
            "웹뷰 핸드쉐이크 메시지의 ack 값이 null입니다. 올바른 ack 값을 포함해야 합니다.",
          );

        isReadyRef.current = true;
        setIsReady(true);
        clearTimer();

        Bridge.createMessage({
          ack: _id,
          syn: BRIDGE.RESET,
        }).send();
      });
    };

    const tryHandshake = () => {
      if (isReadyRef.current) return;

      attemptRef.current += 1;
      sendSyn();

      timerRef.current = setTimeout(() => {
        if (isReadyRef.current) return;

        if (attemptRef.current >= maxHandshakeRetry) {
          onHandshakeErrorRef.current?.(
            new Error(
              `웹뷰 핸드쉐이크가 ${maxHandshakeRetry}회 시도 후에도 완료되지 않았습니다.`,
            ),
          );
          return;
        }

        tryHandshake();
      }, handshakeInterval);
    };

    tryHandshake();

    return () => clearTimer();
  }, [Bridge, handshakeInterval, maxHandshakeRetry]);

  return { isReady };
};

export default useHandshake;
