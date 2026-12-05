"use client";

import { useEffect } from "react";

import getBridge from "../../core";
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
  useHandshake({
    handshakeInterval,
    maxHandshakeRetry,
    onHandshakeError,
  });

  // 앱이 보낸 요청을 처리한다. 반환값은 응답이 되고, 던진 예외는 에러 응답이 된다.
  useEffect(
    () =>
      Bridge.onRequest((body: RequestType) => {
        if (requestValidator && !requestValidator(body)) {
          throw new Error(
            "요청 메시지의 유효성 검사에 실패하였습니다. 요청 메시지를 확인해주세요.",
          );
        }

        const responseMessage = onRequest(body);

        if (strictMode && !responseMessage)
          throw new Error("응답 메시지가 정의되지 않았습니다.");

        return responseMessage;
      }),
    [Bridge, onRequest, requestValidator, strictMode],
  );

  return null;
}
