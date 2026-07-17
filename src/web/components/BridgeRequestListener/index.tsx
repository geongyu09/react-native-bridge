"use client";

import { useEffect } from "react";

import BRIDGE from "../../constants";
import getBridge from "../../core";
import type { WebviewBridgeMessage } from "../../types";
import Message from "../../core/Message";
import { inspector } from "../../debug/inspector";
import useHandshake, { type UseHandshakeOptions } from "../../hooks/useHandshake";

interface BridgeProps<RequestMessage, ResponseMessage>
  extends UseHandshakeOptions {
  strictMode?: boolean;
  onRequest: (reqMessage: RequestMessage) => ResponseMessage;
  requestValidator?: (reqMessage?: RequestMessage) => boolean;
}

export default function BridgeRequestListener<RequestType, ResponseType>({
  strictMode = false,
  onRequest,
  requestValidator,
  handshakeInterval,
  maxHandshakeRetry,
  onHandshakeError,
}: BridgeProps<RequestType, ResponseType>) {
  const Bridge = getBridge();
  const { isReady } = useHandshake({
    handshakeInterval,
    maxHandshakeRetry,
    onHandshakeError,
  });

  // 웹뷰의 응답을 처리하는 로직. 앱으로부터 요청을 받았을 때 실행된다.
  useEffect(() => {
    if (!isReady) return;

    const handleMessage = (event: Event) => {
      const messageEvent = event as MessageEvent;

      const { data } = messageEvent;
      try {
        const parsed =
          typeof data === "string"
            ? (JSON.parse(data) as WebviewBridgeMessage<RequestType>)
            : (data as WebviewBridgeMessage<RequestType>);

        // 응답(ack!=null)은 core/Message.send에서 이미 관찰되므로 요청만 emit(중복 방지)
        if (parsed.ack === null) inspector.emit("in", parsed);

        const {
          ack,
          _id,
          flag: { syn },
          body,
        } = parsed;

        if (ack !== null)
          throw new Error(
            "클라이언트에서 보낸 요청에 ack가 포함되어 있습니다.",
          );

        if (syn === 1)
          throw new Error(
            "핸드쉐이크가 끝난 시점에서 웹뷰 핸드쉐이크 메시지가 도착하였습니다.",
          );

        if (requestValidator && !requestValidator(body)) {
          throw new Error(
            "요청 메시지의 유효성 검사에 실패하였습니다. 요청 메시지를 확인해주세요.",
          );
        }

        if (body) {
          const responseMessage = onRequest(body);

          if (strictMode && !responseMessage)
            throw new Error("응답 메시지가 정의되지 않았습니다.");

          Bridge.createMessage({
            ack: _id,
            syn: BRIDGE.RESET,
            body: responseMessage,
          }).send();
        }
      } catch (error) {
        console.error("메시지 처리 중 오류 발생:", error);
      }
    };

    // 요청에 대한 응답을 처리하는 로직
    if (Message.checkIsAndroid()) {
      document.addEventListener("message", handleMessage as EventListener);
      return () =>
        document.removeEventListener("message", handleMessage as EventListener);
    } else {
      window.addEventListener("message", handleMessage);
      return () => window.removeEventListener("message", handleMessage);
    }
  }, [Bridge, isReady, onRequest, requestValidator, strictMode]);

  return null;
}
