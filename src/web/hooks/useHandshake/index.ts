"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import BRIDGE from "../../constants";
import getBridge from "../../core";

export interface UseHandshakeOptions {
  handshakeInterval?: number;
  maxHandshakeRetry?: number;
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
  const [isReady, setIsReady] = useState(() => Bridge.isOpen());

  const onHandshakeErrorRef = useRef(onHandshakeError);
  onHandshakeErrorRef.current = onHandshakeError;

  const onError = useCallback(
    (error: Error) => onHandshakeErrorRef.current?.(error),
    [],
  );

  useEffect(() => {
    const unsubscribe = Bridge.subscribe((state) =>
      setIsReady(state === "open"),
    );
    setIsReady(Bridge.isOpen());
    const forgetOnError = Bridge.connect({
      interval: handshakeInterval,
      maxRetry: maxHandshakeRetry,
      onError,
    });
    return () => {
      unsubscribe();
      forgetOnError();
    };
  }, [Bridge, handshakeInterval, maxHandshakeRetry, onError]);

  return { isReady };
};

export default useHandshake;
